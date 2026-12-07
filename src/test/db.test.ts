import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { escapeFts5Term, escapeLike, ManualDatabase, validateIdentifier } from "../db.js";
import type { ManualPage } from "../types.js";

function makePage(overrides: Partial<ManualPage> & { slug: string; title: string }): ManualPage {
  return {
    titleEn: "",
    settingCode: "",
    category: "general",
    breadcrumbs: [],
    url: `https://onlinemanual.nikonimglib.com/z8/zh-tw/${overrides.slug}`,
    markdown: overrides.plainText ?? overrides.title,
    plainText: overrides.plainText ?? overrides.title,
    sections: [],
    notes: [],
    images: [],
    links: [],
    etag: "",
    lastModified: "",
    tocOrder: 0,
    updatedAt: "2026-12-07T00:00:00.000Z",
    ...overrides,
  };
}

describe("db", () => {
  it("validates model and lang identifiers against path traversal", () => {
    assert.equal(validateIdentifier("z8", "model"), "z8");
    assert.equal(validateIdentifier("zh-tw", "lang"), "zh-tw");
    assert.equal(validateIdentifier("z6_3", "model"), "z6_3");
    assert.throws(() => validateIdentifier("../etc", "model"));
    assert.throws(() => validateIdentifier("z8/en", "model"));
    assert.throws(() => validateIdentifier("", "lang"));
  });

  it("escapes FTS5 terms and LIKE wildcards safely", () => {
    assert.equal(escapeFts5Term('foo"bar*OR'), '"foo""bar*OR"');
    assert.equal(escapeLike("100%_\\test"), "100\\%\\_\\\\test");
  });

  it("supports FTS5 trigram, 1-2 char LIKE fallback, synonyms, bilingual EN titles, exact setting codes, and section filtering", () => {
    const db = new ManualDatabase(":memory:", "z8", "zh-tw");
    try {
      db.upsertPages([
        makePage({
          slug: "csma_a1.html",
          title: "a1：AF-C 優先選擇",
          titleEn: "a1: AF-C priority selection",
          settingCode: "a1",
          category: "csma",
          tocOrder: 1,
          plainText: "選擇連續對焦時優先釋放快門或對焦。僅在 AF-C 模式下有效。",
          notes: [
            {
              kind: "restriction",
              text: "僅在 AF-C 模式下有效，無法用於單次對焦。",
              sectionHeading: "AF-C 優先",
              sectionId: "afc-priority",
            },
          ],
        }),
        makePage({
          slug: "csma_a3.html",
          title: "a3：追蹤對焦連 Lock-on",
          titleEn: "a3: Focus tracking with lock-on",
          settingCode: "a3",
          category: "csma",
          tocOrder: 2,
          plainText: "設定主體被遮擋時的追蹤反應，適用於鳥類與動物拍攝。",
          notes: [
            {
              kind: "caution",
              text: "當觀景窗前方被遮擋時，延遲設定可防止失焦。",
              sectionHeading: "被遮擋的反應",
              sectionId: "blocked-shot",
            },
          ],
        }),
        makePage({
          slug: "psm_vr.html",
          title: "減震",
          titleEn: "Vibration reduction",
          settingCode: "",
          category: "psm",
          tocOrder: 3,
          plainText: "開啟防手震以減少相機震動，支援標準與運動模式。高速連拍時有效。",
        }),
        makePage({
          slug: "vrm_menu_items_and_initial_setting _159.html",
          title: "短片拍攝選單設定",
          titleEn: "Video recording menu settings",
          settingCode: "",
          category: "vrm",
          tocOrder: 4,
          plainText: "電子觀景器顯示設定與峰值對焦選項，支援 100% 檢視。",
        }),
      ]);

      db.setMeta("firmware_version", "2.01");
      db.setMeta("last_synced_at", "2026-12-07T00:00:00.000Z");

      // Exact setting code search
      const a1Results = db.searchPages("A1");
      assert.equal(a1Results[0]?.slug, "csma_a1.html");
      assert.equal(a1Results[0]?.matchedBy, "setting_code");

      // Direct setting lookup
      const setting = db.getSetting("a3");
      assert.equal(setting?.slug, "csma_a3.html");

      // 2-char CJK LIKE fallback + synonym expansion ("鳥類" matches page with "鳥類" even if trigram is <3 chars)
      const birdResults = db.searchPages("鳥類");
      assert.equal(birdResults.some((r) => r.slug === "csma_a3.html"), true);

      // 2-char ASCII "VR" expands to 防手震/減震/Vibration reduction
      const vrResults = db.searchPages("VR");
      assert.equal(vrResults.some((r) => r.slug === "psm_vr.html"), true);

      // 2-char CJK "連拍" matches page with "連拍"
      const burstResults = db.searchPages("連拍");
      assert.equal(burstResults.some((r) => r.slug === "psm_vr.html"), true);

      // Synonym cross-script: "EVF" -> 觀景器/觀景窗
      const evfResults = db.searchPages("EVF");
      assert.equal(
        evfResults.some(
          (r) => r.slug === "vrm_menu_items_and_initial_setting _159.html",
        ),
        true,
      );

      // Bilingual EN title match via FTS5 trigram
      const enResults = db.searchPages("Focus tracking");
      assert.equal(enResults[0]?.slug, "csma_a3.html");
      assert.equal(enResults[0]?.matchedBy, "fts5");

      // Section prefix filtering: "csm" matches csma, "psm" excludes csma
      const csmOnly = db.searchPages("追蹤", { section: "csm" });
      assert.equal(csmOnly.length, 1);
      assert.equal(csmOnly[0]?.slug, "csma_a3.html");

      const psmOnly = db.searchPages("追蹤", { section: "psm" });
      assert.equal(psmOnly.length, 0);

      // Special FTS5 characters never throw syntax errors
      for (const dangerous of [
        'a*b',
        '"unclosed',
        "OR AND NEAR",
        "(foo:bar) -baz",
        "100%",
        "foo_bar",
      ]) {
        assert.doesNotThrow(() => db.searchPages(dangerous));
      }

      // Literal % in LIKE does not match unrelated pages
      const pctResults = db.searchPages("100%");
      assert.equal(pctResults.length, 1);
      assert.equal(
        pctResults[0]?.slug,
        "vrm_menu_items_and_initial_setting _159.html",
      );

      // getPage by URL with %20 encoded space
      const vrmPage = db.getPage(
        "https://onlinemanual.nikonimglib.com/z8/zh-tw/vrm_menu_items_and_initial_setting%20_159.html#top",
      );
      assert.equal(
        vrmPage?.slug,
        "vrm_menu_items_and_initial_setting _159.html",
      );

      // searchNotes with synonym ("blocked shot" -> "遮擋")
      const noteHits = db.searchNotes("blocked shot");
      assert.equal(noteHits.length, 1);
      assert.equal(noteHits[0]?.kind, "caution");
      assert.equal(noteHits[0]?.sectionId, "blocked-shot");

      // searchNotes matches setting code and page title even when not repeated in note text
      const a3NoteHits = db.searchNotes("a3");
      assert.equal(a3NoteHits.length, 1);
      assert.equal(a3NoteHits[0]?.slug, "csma_a3.html");

      const lockOnNoteHits = db.searchNotes("Lock-on");
      assert.equal(lockOnNoteHits.length, 1);
      assert.equal(lockOnNoteHits[0]?.slug, "csma_a3.html");

      // listToc & getStatus
      assert.equal(db.listToc({ section: "csm" }).length, 2);
      const status = db.getStatus();
      assert.equal(status.pageCount, 4);
      assert.equal(status.firmwareVersion, "2.01");
      assert.equal(status.categories.csma, 2);
    } finally {
      db.close();
    }
  });
});
