import {
  getDefaultDbPath,
  ManualDatabase,
  validateIdentifier,
} from "./db.js";
import { parseIndexHtml, parsePageHtml } from "./parser.js";
import type { ManualPage, SyncOptions, SyncStats } from "./types.js";

const USER_AGENT = "nikon-manual-cli/0.1.0 (+local-cache)";
const MAX_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 60_000;

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Math.min(Math.max(0, seconds * 1000), MAX_RETRY_WAIT_MS);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), MAX_RETRY_WAIT_MS);
  }
  return null;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

async function fetchWithRetry(
  url: string,
  headers: Record<string, string>,
  fetchFn: typeof fetch,
): Promise<Response> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const response = await fetchFn(url, {
        method: "GET",
        headers: {
          "User-Agent": USER_AGENT,
          ...headers,
        },
      });

      if (isRetryableStatus(response.status) && attempt < MAX_RETRIES) {
        const retryAfter = parseRetryAfterMs(
          response.headers.get("retry-after"),
        );
        const backoff = retryAfter ?? 500 * 2 ** attempt;
        await response.body?.cancel().catch(() => {});
        await sleep(backoff);
        continue;
      }

      return response;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_RETRIES) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(String(lastError ?? "Network request failed"));
}

export async function syncManual(options: SyncOptions): Promise<SyncStats> {
  const startTime = Date.now();
  const model = validateIdentifier(options.model, "model").toLowerCase();
  const lang = validateIdentifier(options.lang, "lang").toLowerCase();
  const dbPath = options.dbPath || getDefaultDbPath(model, lang);
  const force = Boolean(options.force);
  const concurrency = Math.max(
    1,
    Math.min(5, Math.floor(options.concurrency ?? 3)),
  );
  const delayMs = Math.max(0, Math.floor(options.delayMs ?? 250));
  const fetchFn = options.fetchFn ?? fetch;

  const baseUrl = `https://onlinemanual.nikonimglib.com/${model}/${lang}/`;
  const indexUrl = new URL("index.html", baseUrl).toString();

  options.onProgress?.({
    phase: "index",
    current: 0,
    total: 1,
    slug: "index.html",
  });

  const indexRes = await fetchWithRetry(indexUrl, {}, fetchFn);
  if (!indexRes.ok) {
    await indexRes.body?.cancel().catch(() => {});
    throw new Error(
      `Failed to fetch manual index (${indexUrl}): HTTP ${indexRes.status} ${indexRes.statusText}`,
    );
  }
  const indexHtml = await indexRes.text();
  const parsedIndex = parseIndexHtml(indexHtml, baseUrl);

  // Best-effort fetch of English index for bilingual title enrichment
  const enTitleMap = new Map<string, string>();
  let enIndexLoaded = false;
  if (lang !== "en") {
    const enBaseUrl = `https://onlinemanual.nikonimglib.com/${model}/en/`;
    const enIndexUrl = new URL("index.html", enBaseUrl).toString();
    try {
      const enRes = await fetchWithRetry(enIndexUrl, {}, fetchFn);
      if (enRes.ok) {
        const enHtml = await enRes.text();
        const enParsed = parseIndexHtml(enHtml, enBaseUrl);
        for (const entry of enParsed.entries) {
          enTitleMap.set(entry.slug, entry.title);
        }
        enIndexLoaded = true;
      } else {
        await enRes.body?.cancel().catch(() => {});
      }
    } catch {
      // Continue gracefully if EN index is unavailable
    }
  }

  const entries =
    options.limit !== undefined && options.limit > 0
      ? parsedIndex.entries.slice(0, Math.floor(options.limit))
      : parsedIndex.entries;

  const db = new ManualDatabase(dbPath, model, lang);
  try {
    const cachedValidators = db.getCachedValidators();
    const parsedPages: ManualPage[] = [];
    const errors: Array<{ slug: string; error: string }> = [];
    let fetched = 0;
    let skippedNotModified = 0;
    let failed = 0;
    let completed = 0;
    let cursor = 0;

    const worker = async (workerIndex: number): Promise<void> => {
      let workerRequests = 0;
      while (true) {
        const idx = cursor;
        cursor += 1;
        const entry = entries[idx];
        if (!entry) {
          return;
        }

        if (delayMs > 0 && (workerRequests > 0 || workerIndex > 0)) {
          await sleep(delayMs);
        }
        workerRequests += 1;

        const pageUrl = new URL(entry.slug, baseUrl).toString();
        const cached = cachedValidators.get(entry.slug);
        const titleEn =
          enTitleMap.get(entry.slug) ??
          (enIndexLoaded ? "" : (cached?.titleEn ?? ""));
        const reqHeaders: Record<string, string> = {};

        if (!force && cached) {
          if (cached.etag) {
            reqHeaders["If-None-Match"] = cached.etag;
          }
          if (cached.lastModified) {
            reqHeaders["If-Modified-Since"] = cached.lastModified;
          }
        }

        try {
          const res = await fetchWithRetry(pageUrl, reqHeaders, fetchFn);
          if (res.status === 304 && cached) {
            const nowIso = new Date().toISOString();
            if (
              cached.tocOrder !== entry.tocOrder ||
              cached.titleEn !== titleEn
            ) {
              db.updateUnmodifiedPageMeta(
                entry.slug,
                entry.tocOrder,
                titleEn,
                nowIso,
              );
            }
            skippedNotModified += 1;
            completed += 1;
            options.onProgress?.({
              phase: "page",
              current: completed,
              total: entries.length,
              slug: entry.slug,
              status: "not-modified",
            });
            continue;
          }

          if (!res.ok) {
            await res.body?.cancel().catch(() => {});
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
          }

          const html = await res.text();
          const page = parsePageHtml(html, entry.slug, baseUrl, titleEn);
          page.etag = res.headers.get("etag") ?? "";
          page.lastModified = res.headers.get("last-modified") ?? "";
          page.tocOrder = entry.tocOrder;
          page.updatedAt = new Date().toISOString();

          parsedPages.push(page);
          fetched += 1;
          completed += 1;
          options.onProgress?.({
            phase: "page",
            current: completed,
            total: entries.length,
            slug: entry.slug,
            status: "fetched",
          });
        } catch (err) {
          failed += 1;
          completed += 1;
          const message = err instanceof Error ? err.message : String(err);
          errors.push({ slug: entry.slug, error: message });
          options.onProgress?.({
            phase: "page",
            current: completed,
            total: entries.length,
            slug: entry.slug,
            status: "failed",
          });
        }
      }
    };

    const workerCount = Math.min(concurrency, Math.max(1, entries.length));
    await Promise.all(
      Array.from({ length: workerCount }, (_v, idx) => worker(idx)),
    );

    if (parsedPages.length > 0) {
      db.upsertPages(parsedPages);
    }

    const syncedAt = new Date().toISOString();
    db.setMeta("model", model);
    db.setMeta("lang", lang);
    db.setMeta("firmware_version", parsedIndex.firmwareVersion);
    db.setMeta("last_synced_at", syncedAt);

    options.onProgress?.({
      phase: "done",
      current: entries.length,
      total: entries.length,
    });

    return {
      model,
      lang,
      dbPath,
      firmwareVersion: parsedIndex.firmwareVersion,
      totalEntries: entries.length,
      fetched,
      skippedNotModified,
      failed,
      durationMs: Date.now() - startTime,
      errors,
    };
  } finally {
    db.close();
  }
}
