import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseIndexHtml, parsePageHtml } from "../parser.js";

const BASE_URL = "https://onlinemanual.nikonimglib.com/z8/zh-tw/";

describe("parser", () => {
  describe("parseIndexHtml", () => {
    it("extracts firmware version, unique local links, internal filename spaces, categories, and icon titles", () => {
      const html = `
        <html>
          <body>
            <header>Z 8 參考指南 韌體版本 2.01</header>
            <nav>
              <a href="index.html">首頁</a>
              <a href="https://example.com/external.html">External</a>
              <a href="mailto:support@example.com">Mail</a>
              <a href="javascript:void(0)">JS</a>
              <a href="#top">Top</a>
              <a href="../en/index.html">English</a>
              <a href="/portal/zh-tw/">Portal</a>
              <a href="csma_a3.html#section1?foo=1">a3：追蹤對焦連 Lock-on</a>
              <a href="csma_a3.html#section2">Duplicate a3 link</a>
              <a href=" vrm_menu_items_and_initial_setting _159.html ">
                <span class="z19jaicn3">1</span> 短片選單項目
              </a>
              <a href="psm_shooting.html">相片拍攝選單</a>
              <a href="csm_overview.html">用戶設定</a>
              <a href="intro.html">簡介</a>
            </nav>
          </body>
        </html>
      `;

      const result = parseIndexHtml(html, BASE_URL);
      assert.equal(result.firmwareVersion, "2.01");
      assert.equal(result.entries.length, 5);

      const a3 = result.entries[0]!;
      assert.equal(a3.slug, "csma_a3.html");
      assert.equal(a3.settingCode, "a3");
      assert.equal(a3.category, "csma");
      assert.equal(
        a3.url,
        "https://onlinemanual.nikonimglib.com/z8/zh-tw/csma_a3.html",
      );

      const vrm = result.entries[1]!;
      assert.equal(vrm.slug, "vrm_menu_items_and_initial_setting _159.html");
      assert.equal(vrm.category, "vrm");
      assert.equal(vrm.title, "[短片記錄選單] 短片選單項目");
      assert.equal(
        vrm.url,
        "https://onlinemanual.nikonimglib.com/z8/zh-tw/vrm_menu_items_and_initial_setting%20_159.html",
      );

      assert.equal(result.entries[2]!.category, "psm");
      assert.equal(result.entries[3]!.category, "csm");
      assert.equal(result.entries[4]!.category, "general");
    });

    it("extracts English firmware version formats", () => {
      const html = `<html><body><p>Firmware Ver. 3.00</p><a href="a.html">A</a></body></html>`;
      const parsed = parseIndexHtml(html, "https://onlinemanual.nikonimglib.com/z8/en/");
      assert.equal(parsed.firmwareVersion, "3.00");
    });
  });

  describe("parsePageHtml", () => {
    it("parses Nikon DOM with breadcrumbs, icons, tables, anchors, notes, cautions, and strips questionnaire", () => {
      const html = `
        <html>
          <head><title>a3：追蹤對焦連 Lock-on</title></head>
          <body>
            <header class="outside-header">外部頁首不應被納入</header>
            <aside class="sidebar">外部側邊欄不應被納入</aside>
            <div class="col-lg-8">
              <ol class="breadcrumb">
                <li><a href="index.html"><span class="glyphicon-home"></span></a></li>
                <li><a href="csm_menu.html"><span class="z19jaicn2">A</span> 用戶設定選單</a></li>
                <li>a3：追蹤對焦連 Lock-on</li>
              </ol>

              <p class="text-right">
                <span class="z19jaicn1">G</span>
                <span class="pletc">U</span>
                <span class="z19jaicn2">A</span>
                <span class="pletc">U</span> a3
              </p>

              <h1>a3：追蹤對焦連 Lock-on</h1>

              <nav class="anchor">
                <a href="#blocked-shot">被遮擋的反應</a>
              </nav>

              <p>設定對焦追蹤反應，按下 <span class="z19jaicn1">J</span> 確定，未知圖示 <span class="sguhround">X</span>，另見 <span class="see">0</span> 說明。</p>

              <section>
                <a class="anchor" id="blocked-shot"></a>
                <h2>被遮擋的反應</h2>
                <p>選擇主體被短暫遮擋時的對焦反應。</p>
                <img src="img/lockon_01.png" alt="Lock-on diagram" />
                <table>
                  <thead>
                    <tr><th>選項</th><th>說明 | 備註</th></tr>
                  </thead>
                  <tbody>
                    <tr><td><strong>5（延遲）</strong></td><td>等待較長時間</td></tr>
                    <tr><td>1（快速）</td><td>僅在主體穩定時有效</td></tr>
                  </tbody>
                </table>
                <ul>
                  <li>在手動對焦模式下無法使用此功能。</li>
                  <li>一般提示項目。</li>
                </ul>
                <div class="note">
                  <p>請參考 <a href="csma_a1.html#af-c">a1：AF-C 優先選擇</a>。</p>
                </div>
                <div class="note caution">
                  <p>警告：高速連拍時請勿關閉追蹤穩定度。</p>
                </div>
                <div class="caution">
                  <p>獨立警告區塊：請勿於低溫環境拆下電池。</p>
                </div>
              </section>

              <h3 id="subject-motion">主體移動</h3>
              <p>設定為平穩或不定時，不能保證對所有移動都有效。</p>

              <div id="questionnaire">問卷調查：此頁面有幫助嗎？</div>
              <div class="hidden-print">列印按鈕</div>
              <nav aria-label="Page navigation"><a href="csma_a4.html">下一頁</a></nav>
              <script>console.log("should be removed");</script>
            </div>
            <footer>外部頁尾不應被納入</footer>
          </body>
        </html>
      `;

      const page = parsePageHtml(
        html,
        "csma_a3.html",
        BASE_URL,
        "a3: Focus tracking with lock-on",
      );

      assert.equal(page.slug, "csma_a3.html");
      assert.equal(page.settingCode, "a3");
      assert.equal(page.category, "csma");
      assert.equal(page.titleEn, "a3: Focus tracking with lock-on");
      assert.deepEqual(page.breadcrumbs, [
        "[用戶設定選單] 用戶設定選單",
        "a3：追蹤對焦連 Lock-on",
      ]);

      // Content outside div.col-lg-8 is excluded
      assert.equal(page.plainText.includes("外部頁首不應被納入"), false);
      assert.equal(page.plainText.includes("外部側邊欄不應被納入"), false);
      assert.equal(page.plainText.includes("外部頁尾不應被納入"), false);
      assert.equal(page.markdown.includes("外部頁首不應被納入"), false);
      assert.equal(page.markdown.includes("外部側邊欄不應被納入"), false);
      assert.equal(page.markdown.includes("外部頁尾不應被納入"), false);

      // Questionnaire, hidden-print, page navigation, nav.anchor, and script are stripped
      assert.equal(page.plainText.includes("問卷調查"), false);
      assert.equal(page.plainText.includes("列印按鈕"), false);
      assert.equal(page.plainText.includes("下一頁"), false);
      assert.equal(page.plainText.includes("should be removed"), false);

      // Icons decoded in markdown and plainText
      assert.match(page.markdown, /\[MENU\] → \[用戶設定選單\] → a3/);
      assert.match(page.markdown, /按下 \[OK\] 確定/);
      assert.match(page.markdown, /\[icon:sguhround:X\]/);
      assert.match(page.markdown, /另見 → 說明/);
      assert.match(page.plainText, /另見 → 說明/);

      // Absolute image URLs
      assert.deepEqual(page.images, [
        "https://onlinemanual.nikonimglib.com/z8/zh-tw/img/lockon_01.png",
      ]);
      assert.match(
        page.markdown,
        /!\[Lock-on diagram\]\(https:\/\/onlinemanual\.nikonimglib\.com\/z8\/zh-tw\/img\/lockon_01\.png\)/,
      );

      // GFM table with escaped pipe
      assert.match(page.markdown, /\| 選項 \| 說明 \\\| 備註 \|/);
      assert.match(page.markdown, /\| \*\*5（延遲）\*\* \| 等待較長時間 \|/);

      // Blockquoted notes and cautions (including standalone div.caution)
      assert.match(page.markdown, /> 請參考 \[a1：AF-C 優先選擇\]\(csma_a1\.html#af-c\)\./);
      assert.match(page.markdown, /> 警告：高速連拍時請勿關閉追蹤穩定度。/);
      assert.match(page.markdown, /> 獨立警告區塊：請勿於低溫環境拆下電池。/);

      // Cross-links
      assert.equal(page.links.some((l) => l.slug === "csma_a1.html" && l.anchor === "af-c"), true);

      // Sections extracted
      assert.equal(page.sections.length, 2);
      assert.equal(page.sections[0]!.id, "blocked-shot");
      assert.equal(page.sections[0]!.level, 2);
      assert.equal(page.sections[0]!.heading, "被遮擋的反應");
      assert.equal(page.sections[1]!.id, "subject-motion");
      assert.equal(page.sections[1]!.level, 3);

      // Notes & restrictions extracted with parent section metadata
      const restrictionLi = page.notes.find((n) =>
        n.text.includes("手動對焦模式下無法使用"),
      );
      assert.ok(restrictionLi);
      assert.equal(restrictionLi.kind, "restriction");
      assert.equal(restrictionLi.sectionHeading, "被遮擋的反應");
      assert.equal(restrictionLi.sectionId, "blocked-shot");

      const cautionNote = page.notes.find((n) => n.kind === "caution");
      assert.ok(cautionNote);
      assert.match(cautionNote.text, /高速連拍時請勿關閉追蹤穩定度/);

      const standaloneCaution = page.notes.find((n) =>
        n.text.includes("獨立警告區塊"),
      );
      assert.ok(standaloneCaution);
      assert.equal(standaloneCaution.kind, "caution");
      assert.equal(standaloneCaution.sectionId, "blocked-shot");

      const subRestriction = page.notes.find((n) =>
        n.text.includes("不能保證對所有移動都有效"),
      );
      assert.ok(subRestriction);
      assert.equal(subRestriction.sectionId, "subject-motion");
    });
  });
});
