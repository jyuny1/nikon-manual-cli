import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ManualDatabase } from "../db.js";
import { syncManual } from "../sync.js";

const ZH_INDEX_HTML = `
<html>
  <body>
    <header>Z 8 參考指南 韌體版本 2.01</header>
    <nav>
      <a href="csma_a3.html">a3：追蹤對焦連 Lock-on</a>
      <a href="vrm_menu_items_and_initial_setting _159.html">短片拍攝選單設定</a>
    </nav>
  </body>
</html>
`;

const EN_INDEX_HTML = `
<html>
  <body>
    <header>Z 8 Reference Guide Firmware Ver. 2.01</header>
    <nav>
      <a href="csma_a3.html">a3: Focus tracking with lock-on</a>
      <a href="vrm_menu_items_and_initial_setting _159.html">Video recording menu settings</a>
    </nav>
  </body>
</html>
`;

function makePageHtml(title: string, bodyText: string): string {
  return `
    <html>
      <head><title>${title}</title></head>
      <body>
        <div class="col-lg-8">
          <h1>${title}</h1>
          <p>${bodyText}</p>
        </div>
      </body>
    </html>
  `;
}

function getHeader(
  init: RequestInit | undefined,
  name: string,
): string | undefined {
  if (!init?.headers) {
    return undefined;
  }
  const headers = new Headers(init.headers);
  return headers.get(name) ?? undefined;
}

describe("sync", () => {
  it("syncs index, bilingual EN titles, space-encoded URLs, conditional 304, EN failure fallback, and --force", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nikon-sync-test-"));
    const dbPath = path.join(tmpDir, "z8-zh-tw.sqlite");

    try {
      const requestedUrls: string[] = [];
      const initialFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);

        if (url === "https://onlinemanual.nikonimglib.com/z8/zh-tw/index.html") {
          return new Response(ZH_INDEX_HTML, { status: 200 });
        }
        if (url === "https://onlinemanual.nikonimglib.com/z8/en/index.html") {
          return new Response(EN_INDEX_HTML, { status: 200 });
        }
        if (url === "https://onlinemanual.nikonimglib.com/z8/zh-tw/csma_a3.html") {
          return new Response(
            makePageHtml("a3：追蹤對焦連 Lock-on", "初次內容"),
            {
              status: 200,
              headers: {
                ETag: '"etag-a3-v1"',
                "Last-Modified": "Mon, 01 Dec 2025 00:00:00 GMT",
              },
            },
          );
        }
        if (
          url ===
          "https://onlinemanual.nikonimglib.com/z8/zh-tw/vrm_menu_items_and_initial_setting%20_159.html"
        ) {
          return new Response(
            makePageHtml("短片拍攝選單設定", "短片選單初始內容"),
            {
              status: 200,
              headers: {
                ETag: '"etag-vrm-v1"',
                "Last-Modified": "Tue, 02 Dec 2025 00:00:00 GMT",
              },
            },
          );
        }
        return new Response("Not Found", { status: 404, statusText: "Not Found" });
      };

      const stats1 = await syncManual({
        model: "z8",
        lang: "zh-tw",
        dbPath,
        delayMs: 0,
        concurrency: 2,
        fetchFn: initialFetch,
      });

      assert.equal(stats1.totalEntries, 2);
      assert.equal(stats1.fetched, 2);
      assert.equal(stats1.skippedNotModified, 0);
      assert.equal(stats1.failed, 0);
      assert.equal(stats1.firmwareVersion, "2.01");
      assert.equal(
        requestedUrls.includes(
          "https://onlinemanual.nikonimglib.com/z8/zh-tw/vrm_menu_items_and_initial_setting%20_159.html",
        ),
        true,
      );

      {
        const db = new ManualDatabase(dbPath, "z8", "zh-tw");
        try {
          const a3 = db.getPage("csma_a3.html");
          const vrm = db.getPage("vrm_menu_items_and_initial_setting _159.html");
          assert.equal(a3?.titleEn, "a3: Focus tracking with lock-on");
          assert.equal(a3?.etag, '"etag-a3-v1"');
          assert.equal(vrm?.titleEn, "Video recording menu settings");
        } finally {
          db.close();
        }
      }

      // Second sync: EN index fails, a3 returns 304 Not Modified, vrm returns 200 OK
      // Verify conditional headers are sent and cached titleEn is preserved for both 304 and 200
      const seenHeaders = new Map<
        string,
        { ifNoneMatch?: string; ifModifiedSince?: string }
      >();

      const incrementalFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url === "https://onlinemanual.nikonimglib.com/z8/zh-tw/index.html") {
          return new Response(ZH_INDEX_HTML, { status: 200 });
        }
        if (url === "https://onlinemanual.nikonimglib.com/z8/en/index.html") {
          throw new Error("EN index temporarily unreachable");
        }

        seenHeaders.set(url, {
          ifNoneMatch: getHeader(init, "If-None-Match"),
          ifModifiedSince: getHeader(init, "If-Modified-Since"),
        });

        if (url === "https://onlinemanual.nikonimglib.com/z8/zh-tw/csma_a3.html") {
          return new Response(null, { status: 304 });
        }
        if (
          url ===
          "https://onlinemanual.nikonimglib.com/z8/zh-tw/vrm_menu_items_and_initial_setting%20_159.html"
        ) {
          return new Response(
            makePageHtml("短片拍攝選單設定", "更新後內容"),
            {
              status: 200,
              headers: {
                ETag: '"etag-vrm-v2"',
                "Last-Modified": "Wed, 03 Dec 2025 00:00:00 GMT",
              },
            },
          );
        }
        return new Response("Not Found", { status: 404 });
      };

      const stats2 = await syncManual({
        model: "z8",
        lang: "zh-tw",
        dbPath,
        delayMs: 0,
        concurrency: 2,
        fetchFn: incrementalFetch,
      });

      assert.equal(stats2.fetched, 1);
      assert.equal(stats2.skippedNotModified, 1);
      assert.equal(stats2.failed, 0);

      assert.deepEqual(
        seenHeaders.get("https://onlinemanual.nikonimglib.com/z8/zh-tw/csma_a3.html"),
        {
          ifNoneMatch: '"etag-a3-v1"',
          ifModifiedSince: "Mon, 01 Dec 2025 00:00:00 GMT",
        },
      );

      {
        const db = new ManualDatabase(dbPath, "z8", "zh-tw");
        try {
          const a3 = db.getPage("csma_a3.html");
          const vrm = db.getPage("vrm_menu_items_and_initial_setting _159.html");
          assert.equal(a3?.titleEn, "a3: Focus tracking with lock-on");
          assert.equal(vrm?.titleEn, "Video recording menu settings");
          assert.match(vrm?.plainText ?? "", /更新後內容/);
        } finally {
          db.close();
        }
      }

      // Third sync with force=true: omits conditional headers and re-fetches
      const forceHeaders: Array<{ ifNoneMatch?: string; ifModifiedSince?: string }> = [];
      const forceFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url === "https://onlinemanual.nikonimglib.com/z8/zh-tw/index.html") {
          return new Response(ZH_INDEX_HTML, { status: 200 });
        }
        if (url === "https://onlinemanual.nikonimglib.com/z8/en/index.html") {
          return new Response(EN_INDEX_HTML, { status: 200 });
        }
        forceHeaders.push({
          ifNoneMatch: getHeader(init, "If-None-Match"),
          ifModifiedSince: getHeader(init, "If-Modified-Since"),
        });
        return new Response(makePageHtml("Forced Page", "強制更新內容"), {
          status: 200,
        });
      };

      const stats3 = await syncManual({
        model: "z8",
        lang: "zh-tw",
        dbPath,
        force: true,
        delayMs: 0,
        concurrency: 1,
        fetchFn: forceFetch,
      });

      assert.equal(stats3.fetched, 2);
      assert.equal(stats3.skippedNotModified, 0);
      assert.equal(
        forceHeaders.every(
          (h) => h.ifNoneMatch === undefined && h.ifModifiedSince === undefined,
        ),
        true,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("retries 429 and 5xx responses using Retry-After, cancels retryable bodies, and records permanent page failures", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nikon-sync-retry-"));
    const dbPath = path.join(tmpDir, "z8-zh-tw.sqlite");

    try {
      const attempts = new Map<string, number>();
      let canceledRetryBodies = 0;

      const retryFetch: typeof fetch = async (input) => {
        const url = String(input);
        const count = (attempts.get(url) ?? 0) + 1;
        attempts.set(url, count);

        if (url === "https://onlinemanual.nikonimglib.com/z8/zh-tw/index.html") {
          if (count === 1) {
            const res = new Response("Rate limited", {
              status: 429,
              headers: { "Retry-After": "0" },
            });
            const origCancel = res.body?.cancel.bind(res.body);
            if (res.body && origCancel) {
              res.body.cancel = async (reason?: unknown) => {
                canceledRetryBodies += 1;
                return origCancel(reason);
              };
            }
            return res;
          }
          return new Response(ZH_INDEX_HTML, { status: 200 });
        }

        if (url === "https://onlinemanual.nikonimglib.com/z8/en/index.html") {
          return new Response(EN_INDEX_HTML, { status: 200 });
        }

        if (url === "https://onlinemanual.nikonimglib.com/z8/zh-tw/csma_a3.html") {
          if (count <= 2) {
            const res = new Response("Server Busy", {
              status: 503,
              headers: { "Retry-After": "0" },
            });
            const origCancel = res.body?.cancel.bind(res.body);
            if (res.body && origCancel) {
              res.body.cancel = async (reason?: unknown) => {
                canceledRetryBodies += 1;
                return origCancel(reason);
              };
            }
            return res;
          }
          return new Response(makePageHtml("a3：追蹤對焦連 Lock-on", "重試成功"), {
            status: 200,
          });
        }

        return new Response("Not Found", {
          status: 404,
          statusText: "Not Found",
        });
      };

      const stats = await syncManual({
        model: "z8",
        lang: "zh-tw",
        dbPath,
        delayMs: 0,
        concurrency: 1,
        fetchFn: retryFetch,
      });

      assert.equal(attempts.get("https://onlinemanual.nikonimglib.com/z8/zh-tw/index.html"), 2);
      assert.equal(attempts.get("https://onlinemanual.nikonimglib.com/z8/zh-tw/csma_a3.html"), 3);
      assert.equal(canceledRetryBodies, 3);
      assert.equal(stats.fetched, 1);
      assert.equal(stats.failed, 1);
      assert.equal(stats.errors.length, 1);
      assert.equal(
        stats.errors[0]?.slug,
        "vrm_menu_items_and_initial_setting _159.html",
      );
      assert.match(stats.errors[0]?.error ?? "", /404/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
