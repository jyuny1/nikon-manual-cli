import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  expandQueryGroups,
  extractSettingCode,
  normalizeQuery,
} from "./synonyms.js";
import type {
  CrossLink,
  ManualPage,
  ManualStatus,
  NoteEntry,
  NoteSearchResult,
  SearchResult,
  SectionAnchor,
  TocEntry,
} from "./types.js";

const VALID_ID_REGEX = /^[a-z0-9_-]+$/i;

export function validateIdentifier(value: string, label = "identifier"): string {
  const trimmed = value.trim();
  if (!VALID_ID_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid ${label} "${value}": only letters, digits, "_", and "-" are allowed.`,
    );
  }
  return trimmed;
}

export function getDefaultDbPath(model: string, lang: string): string {
  const safeModel = validateIdentifier(model, "model").toLowerCase();
  const safeLang = validateIdentifier(lang, "lang").toLowerCase();
  const cacheRoot =
    process.env.NIKON_MANUAL_CACHE_DIR ||
    path.join(
      process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"),
      "nikon-manual",
    );
  return path.join(cacheRoot, `${safeModel}-${safeLang}.sqlite`);
}

export function escapeFts5Term(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

export function escapeLike(term: string): string {
  return term
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_");
}

function codePointLength(str: string): number {
  return Array.from(str).length;
}

function parseJsonField<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || raw.length === 0) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToManualPage(row: Record<string, unknown>): ManualPage {
  return {
    slug: String(row.slug ?? ""),
    title: String(row.title ?? ""),
    titleEn: String(row.title_en ?? ""),
    settingCode: String(row.setting_code ?? ""),
    category: String(row.category ?? ""),
    breadcrumbs: parseJsonField<string[]>(row.breadcrumbs_json, []),
    url: String(row.url ?? ""),
    markdown: String(row.markdown ?? ""),
    plainText: String(row.plain_text ?? ""),
    sections: parseJsonField<SectionAnchor[]>(row.sections_json, []),
    notes: parseJsonField<NoteEntry[]>(row.notes_json, []),
    images: parseJsonField<string[]>(row.images_json, []),
    links: parseJsonField<CrossLink[]>(row.links_json, []),
    etag: String(row.etag ?? ""),
    lastModified: String(row.last_modified ?? ""),
    tocOrder: Number(row.toc_order ?? 0),
    updatedAt: String(row.updated_at ?? ""),
  };
}

function buildSnippet(plainText: string, terms: string[], maxLen = 180): string {
  const clean = plainText.replace(/\s+/g, " ").trim();
  if (!clean) {
    return "";
  }
  const lower = clean.toLowerCase();
  let bestIdx = -1;

  for (const term of terms) {
    const tLower = term.toLowerCase();
    if (!tLower) {
      continue;
    }
    const idx = lower.indexOf(tLower);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }

  if (bestIdx === -1) {
    return clean.length <= maxLen
      ? clean
      : `${clean.slice(0, maxLen).trimEnd()}...`;
  }

  const contextBefore = Math.floor(maxLen / 3);
  const start = Math.max(0, bestIdx - contextBefore);
  const end = Math.min(clean.length, start + maxLen);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < clean.length ? "..." : "";
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

export interface CachedValidator {
  etag: string;
  lastModified: string;
  titleEn: string;
  tocOrder: number;
}

export class ManualDatabase {
  private readonly db: DatabaseSync;
  public readonly dbPath: string;
  private readonly model: string;
  private readonly lang: string;

  constructor(dbPath: string, model = "z8", lang = "zh-tw") {
    this.dbPath = dbPath;
    this.model = validateIdentifier(model, "model").toLowerCase();
    this.lang = validateIdentifier(lang, "lang").toLowerCase();

    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    if (this.dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pages (
        slug TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        title_en TEXT NOT NULL DEFAULT '',
        setting_code TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        breadcrumbs_json TEXT NOT NULL,
        url TEXT NOT NULL,
        markdown TEXT NOT NULL,
        plain_text TEXT NOT NULL,
        sections_json TEXT NOT NULL,
        notes_json TEXT NOT NULL,
        images_json TEXT NOT NULL,
        links_json TEXT NOT NULL,
        etag TEXT NOT NULL DEFAULT '',
        last_modified TEXT NOT NULL DEFAULT '',
        toc_order INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
        slug UNINDEXED,
        setting_code,
        title,
        title_en,
        plain_text,
        tokenize='trigram'
      );
    `);
  }

  public setMeta(key: string, value: string): void {
    const stmt = this.db.prepare(
      `INSERT INTO meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
    stmt.run(key, value);
  }

  public getMeta(key: string): string | null {
    const stmt = this.db.prepare("SELECT value FROM meta WHERE key = ?");
    const row = stmt.get(key) as Record<string, unknown> | undefined;
    if (!row || typeof row.value !== "string") {
      return null;
    }
    return row.value;
  }

  public upsertPages(pages: ManualPage[]): void {
    if (pages.length === 0) {
      return;
    }

    const upsertPageStmt = this.db.prepare(`
      INSERT INTO pages (
        slug, title, title_en, setting_code, category,
        breadcrumbs_json, url, markdown, plain_text,
        sections_json, notes_json, images_json, links_json,
        etag, last_modified, toc_order, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET
        title = excluded.title,
        title_en = excluded.title_en,
        setting_code = excluded.setting_code,
        category = excluded.category,
        breadcrumbs_json = excluded.breadcrumbs_json,
        url = excluded.url,
        markdown = excluded.markdown,
        plain_text = excluded.plain_text,
        sections_json = excluded.sections_json,
        notes_json = excluded.notes_json,
        images_json = excluded.images_json,
        links_json = excluded.links_json,
        etag = excluded.etag,
        last_modified = excluded.last_modified,
        toc_order = excluded.toc_order,
        updated_at = excluded.updated_at
    `);

    const deleteFtsStmt = this.db.prepare(
      "DELETE FROM pages_fts WHERE slug = ?",
    );
    const insertFtsStmt = this.db.prepare(`
      INSERT INTO pages_fts (slug, setting_code, title, title_en, plain_text)
      VALUES (?, ?, ?, ?, ?)
    `);

    this.db.exec("BEGIN");
    try {
      for (const page of pages) {
        upsertPageStmt.run(
          page.slug,
          page.title,
          page.titleEn,
          page.settingCode,
          page.category,
          JSON.stringify(page.breadcrumbs),
          page.url,
          page.markdown,
          page.plainText,
          JSON.stringify(page.sections),
          JSON.stringify(page.notes),
          JSON.stringify(page.images),
          JSON.stringify(page.links),
          page.etag,
          page.lastModified,
          page.tocOrder,
          page.updatedAt,
        );
        deleteFtsStmt.run(page.slug);
        insertFtsStmt.run(
          page.slug,
          page.settingCode,
          page.title,
          page.titleEn,
          page.plainText,
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  public updateUnmodifiedPageMeta(
    slug: string,
    tocOrder: number,
    titleEn: string,
    updatedAt: string,
  ): void {
    const existingRow = this.db
      .prepare(
        "SELECT setting_code, title, title_en, plain_text FROM pages WHERE slug = ?",
      )
      .get(slug) as Record<string, unknown> | undefined;
    if (!existingRow) {
      return;
    }

    const prevTitleEn = String(existingRow.title_en ?? "");
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          "UPDATE pages SET toc_order = ?, title_en = ?, updated_at = ? WHERE slug = ?",
        )
        .run(tocOrder, titleEn, updatedAt, slug);

      if (prevTitleEn !== titleEn) {
        this.db.prepare("DELETE FROM pages_fts WHERE slug = ?").run(slug);
        this.db
          .prepare(
            "INSERT INTO pages_fts (slug, setting_code, title, title_en, plain_text) VALUES (?, ?, ?, ?, ?)",
          )
          .run(
            slug,
            String(existingRow.setting_code ?? ""),
            String(existingRow.title ?? ""),
            titleEn,
            String(existingRow.plain_text ?? ""),
          );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  public getCachedValidators(): Map<string, CachedValidator> {
    const rows = this.db
      .prepare(
        "SELECT slug, etag, last_modified, title_en, toc_order FROM pages",
      )
      .all() as Array<Record<string, unknown>>;

    const map = new Map<string, CachedValidator>();
    for (const row of rows) {
      const slug = String(row.slug ?? "");
      if (!slug) {
        continue;
      }
      map.set(slug, {
        etag: String(row.etag ?? ""),
        lastModified: String(row.last_modified ?? ""),
        titleEn: String(row.title_en ?? ""),
        tocOrder: Number(row.toc_order ?? 0),
      });
    }
    return map;
  }

  public getStatus(): ManualStatus {
    const countRow = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM pages")
      .get() as Record<string, unknown> | undefined;
    const pageCount = Number(countRow?.cnt ?? 0);

    const catRows = this.db
      .prepare(
        "SELECT category, COUNT(*) AS cnt FROM pages GROUP BY category ORDER BY category ASC",
      )
      .all() as Array<Record<string, unknown>>;

    const categories: Record<string, number> = {};
    for (const row of catRows) {
      const cat = String(row.category ?? "general");
      categories[cat] = Number(row.cnt ?? 0);
    }

    return {
      model: this.getMeta("model") ?? this.model,
      lang: this.getMeta("lang") ?? this.lang,
      dbPath: this.dbPath,
      exists: true,
      firmwareVersion: this.getMeta("firmware_version") ?? "",
      pageCount,
      lastSyncedAt: this.getMeta("last_synced_at"),
      categories,
    };
  }

  public getSetting(code: string): ManualPage | null {
    const normalized = normalizeQuery(code)
      .replace(/[：:]$/, "")
      .toLowerCase();
    if (!normalized) {
      return null;
    }
    const row = this.db
      .prepare(
        "SELECT * FROM pages WHERE LOWER(setting_code) = ? ORDER BY toc_order ASC LIMIT 1",
      )
      .get(normalized) as Record<string, unknown> | undefined;
    return row ? rowToManualPage(row) : null;
  }

  public getPage(slugOrUrl: string): ManualPage | null {
    const trimmed = slugOrUrl.trim();
    if (!trimmed) {
      return null;
    }

    let candidate = trimmed;
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        const segments = parsed.pathname.split("/").filter(Boolean);
        const last = segments[segments.length - 1] ?? "";
        candidate = decodeURIComponent(last);
      } catch {
        candidate = trimmed;
      }
    }

    candidate = candidate
      .split("#")[0]
      ?.split("?")[0]
      ?.trim()
      .replace(/^\.\//, "") ?? "";
    if (!candidate) {
      return null;
    }

    const exactRow = this.db
      .prepare("SELECT * FROM pages WHERE slug = ? LIMIT 1")
      .get(candidate) as Record<string, unknown> | undefined;
    if (exactRow) {
      return rowToManualPage(exactRow);
    }

    if (!candidate.toLowerCase().endsWith(".html")) {
      const withHtmlRow = this.db
        .prepare("SELECT * FROM pages WHERE slug = ? LIMIT 1")
        .get(`${candidate}.html`) as Record<string, unknown> | undefined;
      if (withHtmlRow) {
        return rowToManualPage(withHtmlRow);
      }
    }

    const ciRow = this.db
      .prepare(
        "SELECT * FROM pages WHERE LOWER(slug) = LOWER(?) OR url = ? LIMIT 1",
      )
      .get(candidate, trimmed) as Record<string, unknown> | undefined;
    return ciRow ? rowToManualPage(ciRow) : null;
  }

  public listToc(options?: { section?: string }): TocEntry[] {
    const sectionPrefix = options?.section?.trim().toLowerCase() ?? "";
    let rows: Array<Record<string, unknown>>;

    if (sectionPrefix) {
      rows = this.db
        .prepare(
          `SELECT slug, title, title_en, setting_code, category, url, toc_order
           FROM pages
           WHERE LOWER(category) LIKE ? ESCAPE '\\'
           ORDER BY toc_order ASC`,
        )
        .all(`${escapeLike(sectionPrefix)}%`) as Array<Record<string, unknown>>;
    } else {
      rows = this.db
        .prepare(
          `SELECT slug, title, title_en, setting_code, category, url, toc_order
           FROM pages
           ORDER BY toc_order ASC`,
        )
        .all() as Array<Record<string, unknown>>;
    }

    return rows.map((row) => {
      const entry: TocEntry = {
        slug: String(row.slug ?? ""),
        title: String(row.title ?? ""),
        category: String(row.category ?? ""),
        url: String(row.url ?? ""),
        tocOrder: Number(row.toc_order ?? 0),
      };
      const titleEn = String(row.title_en ?? "");
      if (titleEn) {
        entry.titleEn = titleEn;
      }
      const settingCode = String(row.setting_code ?? "");
      if (settingCode) {
        entry.settingCode = settingCode;
      }
      return entry;
    });
  }

  public searchPages(
    query: string,
    options?: { section?: string; limit?: number },
  ): SearchResult[] {
    const normalized = normalizeQuery(query);
    if (!normalized) {
      return [];
    }

    const limit = Math.max(1, Math.floor(options?.limit ?? 10));
    const sectionPrefix = options?.section?.trim().toLowerCase() ?? "";
    const sectionLike = sectionPrefix
      ? `${escapeLike(sectionPrefix)}%`
      : null;

    const groups = expandQueryGroups(normalized);
    const allTerms = groups.flat();

    const bySlug = new Map<string, SearchResult & { tocOrder: number }>();

    // 1. Prioritize exact setting_code match
    const exactCode = extractSettingCode(normalized);
    if (exactCode) {
      const sql = sectionLike
        ? `SELECT slug, title, title_en, setting_code, category, url, plain_text, toc_order
           FROM pages
           WHERE LOWER(setting_code) = ? AND LOWER(category) LIKE ? ESCAPE '\\'
           ORDER BY toc_order ASC
           LIMIT ?`
        : `SELECT slug, title, title_en, setting_code, category, url, plain_text, toc_order
           FROM pages
           WHERE LOWER(setting_code) = ?
           ORDER BY toc_order ASC
           LIMIT ?`;
      const rows = (
        sectionLike
          ? this.db.prepare(sql).all(exactCode, sectionLike, limit)
          : this.db.prepare(sql).all(exactCode, limit)
      ) as Array<Record<string, unknown>>;

      for (const row of rows) {
        const slug = String(row.slug ?? "");
        bySlug.set(slug, {
          slug,
          title: String(row.title ?? ""),
          titleEn: String(row.title_en ?? ""),
          settingCode: String(row.setting_code ?? ""),
          category: String(row.category ?? ""),
          url: String(row.url ?? ""),
          snippet: buildSnippet(String(row.plain_text ?? ""), [
            exactCode,
            ...allTerms,
          ]),
          score: 1000,
          matchedBy: "setting_code",
          tocOrder: Number(row.toc_order ?? 0),
        });
      }
    }

    // 2. FTS5 trigram search (for groups with >= 3-char variants)
    const ftsGroups: string[][] = [];
    let allGroupsHaveTrigram = groups.length > 0;
    let anyGroupHasShortTerm = false;

    for (const group of groups) {
      const longTerms = group.filter((t) => codePointLength(t) >= 3);
      const hasShort = group.some((t) => codePointLength(t) < 3);
      if (hasShort) {
        anyGroupHasShortTerm = true;
      }
      if (longTerms.length === 0) {
        allGroupsHaveTrigram = false;
      } else {
        ftsGroups.push(longTerms);
      }
    }

    if (allGroupsHaveTrigram && ftsGroups.length > 0) {
      const ftsExpr = ftsGroups
        .map((g) => `(${g.map(escapeFts5Term).join(" OR ")})`)
        .join(" AND ");
      const fetchLimit = Math.max(limit * 2, 20);
      const sql = sectionLike
        ? `SELECT p.slug, p.title, p.title_en, p.setting_code, p.category, p.url, p.plain_text, p.toc_order,
                  bm25(pages_fts, 0.0, 10.0, 5.0, 3.0, 1.0) AS rank
           FROM pages_fts
           JOIN pages p ON p.slug = pages_fts.slug
           WHERE pages_fts MATCH ? AND LOWER(p.category) LIKE ? ESCAPE '\\'
           ORDER BY rank ASC
           LIMIT ?`
        : `SELECT p.slug, p.title, p.title_en, p.setting_code, p.category, p.url, p.plain_text, p.toc_order,
                  bm25(pages_fts, 0.0, 10.0, 5.0, 3.0, 1.0) AS rank
           FROM pages_fts
           JOIN pages p ON p.slug = pages_fts.slug
           WHERE pages_fts MATCH ?
           ORDER BY rank ASC
           LIMIT ?`;

      const ftsRows = (
        sectionLike
          ? this.db.prepare(sql).all(ftsExpr, sectionLike, fetchLimit)
          : this.db.prepare(sql).all(ftsExpr, fetchLimit)
      ) as Array<Record<string, unknown>>;

      for (const row of ftsRows) {
        const slug = String(row.slug ?? "");
        const ftsScore = Math.max(0.01, -Number(row.rank ?? 0));
        const existing = bySlug.get(slug);
        if (!existing) {
          bySlug.set(slug, {
            slug,
            title: String(row.title ?? ""),
            titleEn: String(row.title_en ?? ""),
            settingCode: String(row.setting_code ?? ""),
            category: String(row.category ?? ""),
            url: String(row.url ?? ""),
            snippet: buildSnippet(String(row.plain_text ?? ""), allTerms),
            score: ftsScore,
            matchedBy: "fts5",
            tocOrder: Number(row.toc_order ?? 0),
          });
        }
      }
    }

    // 3. Parameterized LIKE fallback when short (<3 char) terms exist or FTS5 returned fewer than limit
    const needsLikeFallback =
      groups.length > 0 &&
      (!allGroupsHaveTrigram || anyGroupHasShortTerm || bySlug.size < limit);

    if (needsLikeFallback) {
      const groupClauses: string[] = [];
      const params: string[] = [];

      for (const group of groups) {
        const termClauses: string[] = [];
        for (const variant of group) {
          const pattern = `%${escapeLike(variant.toLowerCase())}%`;
          termClauses.push(
            `(LOWER(setting_code) LIKE ? ESCAPE '\\' OR LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(title_en) LIKE ? ESCAPE '\\' OR LOWER(plain_text) LIKE ? ESCAPE '\\')`,
          );
          params.push(pattern, pattern, pattern, pattern);
        }
        if (termClauses.length > 0) {
          groupClauses.push(`(${termClauses.join(" OR ")})`);
        }
      }

      if (groupClauses.length > 0) {
        if (sectionLike) {
          groupClauses.push(`LOWER(category) LIKE ? ESCAPE '\\'`);
          params.push(sectionLike);
        }

        const likeSql = `
          SELECT slug, title, title_en, setting_code, category, url, plain_text, toc_order
          FROM pages
          WHERE ${groupClauses.join(" AND ")}
          ORDER BY toc_order ASC
        `;
        const likeRows = this.db.prepare(likeSql).all(...params) as Array<
          Record<string, unknown>
        >;

        for (const row of likeRows) {
          const slug = String(row.slug ?? "");
          const title = String(row.title ?? "");
          const titleEn = String(row.title_en ?? "");
          const settingCode = String(row.setting_code ?? "");
          const plainText = String(row.plain_text ?? "");

          const titleLower = title.toLowerCase();
          const titleEnLower = titleEn.toLowerCase();
          const codeLower = settingCode.toLowerCase();
          const textLower = plainText.toLowerCase();

          let likeScore = 0;
          for (const group of groups) {
            let groupScore = 0;
            for (const variant of group) {
              const vLower = variant.toLowerCase();
              if (codeLower && codeLower === vLower) {
                groupScore = Math.max(groupScore, 20);
              } else if (titleLower.includes(vLower)) {
                groupScore = Math.max(groupScore, 10);
              } else if (titleEnLower.includes(vLower)) {
                groupScore = Math.max(groupScore, 6);
              } else if (textLower.includes(vLower)) {
                groupScore = Math.max(groupScore, 2);
              }
            }
            likeScore += groupScore;
          }

          const existing = bySlug.get(slug);
          if (!existing) {
            bySlug.set(slug, {
              slug,
              title,
              titleEn,
              settingCode,
              category: String(row.category ?? ""),
              url: String(row.url ?? ""),
              snippet: buildSnippet(plainText, allTerms),
              score: likeScore,
              matchedBy: "like",
              tocOrder: Number(row.toc_order ?? 0),
            });
          } else if (
            existing.matchedBy === "fts5" &&
            likeScore > existing.score
          ) {
            existing.score = likeScore;
          }
        }
      }
    }

    const sorted = Array.from(bySlug.values()).sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.tocOrder - b.tocOrder;
    });

    return sorted.slice(0, limit).map(({ tocOrder: _tocOrder, ...rest }) => rest);
  }

  public searchNotes(
    query: string,
    options?: { section?: string; limit?: number },
  ): NoteSearchResult[] {
    const normalized = normalizeQuery(query);
    if (!normalized) {
      return [];
    }

    const limit = Math.max(1, Math.floor(options?.limit ?? 15));
    const sectionPrefix = options?.section?.trim().toLowerCase() ?? "";
    const rows = (
      sectionPrefix
        ? this.db
            .prepare(
              `SELECT slug, title, title_en, setting_code, category, url, notes_json, toc_order
               FROM pages
               WHERE LOWER(category) LIKE ? ESCAPE '\\'
               ORDER BY toc_order ASC`,
            )
            .all(`${escapeLike(sectionPrefix)}%`)
        : this.db
            .prepare(
              `SELECT slug, title, title_en, setting_code, category, url, notes_json, toc_order
               FROM pages
               ORDER BY toc_order ASC`,
            )
            .all()
    ) as Array<Record<string, unknown>>;

    const groups = expandQueryGroups(normalized);
    if (groups.length === 0) {
      return [];
    }

    interface ScoredNote {
      result: NoteSearchResult;
      score: number;
      tocOrder: number;
    }

    const scored: ScoredNote[] = [];

    for (const row of rows) {
      const notes = parseJsonField<NoteEntry[]>(row.notes_json, []);
      if (notes.length === 0) {
        continue;
      }
      const slug = String(row.slug ?? "");
      const title = String(row.title ?? "");
      const titleEn = String(row.title_en ?? "");
      const settingCode = String(row.setting_code ?? "");
      const category = String(row.category ?? "");
      const url = String(row.url ?? "");
      const tocOrder = Number(row.toc_order ?? 0);

      for (const note of notes) {
        const noteLower = note.text.normalize("NFKC").toLowerCase();
        const combinedLower = `${note.text} ${note.sectionHeading ?? ""} ${title} ${titleEn} ${settingCode}`
          .normalize("NFKC")
          .toLowerCase();

        let allMatched = true;
        let directNoteHits = 0;

        for (const group of groups) {
          const matchesCombined = group.some((v) =>
            combinedLower.includes(v.toLowerCase()),
          );
          if (!matchesCombined) {
            allMatched = false;
            break;
          }
          if (group.some((v) => noteLower.includes(v.toLowerCase()))) {
            directNoteHits += 1;
          }
        }

        if (!allMatched || directNoteHits === 0) {
          continue;
        }

        const kindBonus =
          note.kind === "caution" ? 3 : note.kind === "restriction" ? 2 : 1;
        const score = directNoteHits * 10 + kindBonus;

        const item: NoteSearchResult = {
          slug,
          title,
          titleEn,
          settingCode,
          category,
          url,
          kind: note.kind,
          text: note.text,
        };
        if (note.sectionHeading) {
          item.sectionHeading = note.sectionHeading;
        }
        if (note.sectionId) {
          item.sectionId = note.sectionId;
        }

        scored.push({ result: item, score, tocOrder });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.tocOrder - b.tocOrder;
    });

    return scored.slice(0, limit).map((s) => s.result);
  }

  public close(): void {
    this.db.close();
  }
}
