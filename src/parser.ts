import * as cheerio from "cheerio";
import type { Cheerio, CheerioAPI } from "cheerio";
import { decodeIconSpan } from "./icons.js";
import type {
  CrossLink,
  ManualPage,
  NoteEntry,
  SectionAnchor,
  TocEntry,
} from "./types.js";

type CheerioRoot = CheerioAPI;
type DomNode =
  | ReturnType<ReturnType<CheerioAPI>["contents"]>[number]
  | ReturnType<CheerioAPI["root"]>[number];
type DomElement = Extract<DomNode, { tagName: string }>;
type CheerioSelection = Cheerio<DomNode>;

export interface ParsedIndex {
  firmwareVersion: string;
  entries: TocEntry[];
}

const CATEGORY_PREFIXES = [
  "csma",
  "csmb",
  "csmd",
  "csme",
  "csmf",
  "csmg",
  "csm",
  "psm",
  "vrm",
  "pbm",
  "sum",
  "nwm",
  "mym",
] as const;

const RESTRICTION_REGEX =
  /(注意|警告|無法|不能|不會|無論|僅|不可|限制|請勿|不得|必須|只能|不支援|無效)/;

const SETTING_CODE_REGEX = /^([a-g]\d+)[：:]/i;

function ensureTrailingSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function inferCategory(slug: string): string {
  const lower = slug.toLowerCase();
  for (const prefix of CATEGORY_PREFIXES) {
    const pattern = new RegExp(`^${prefix}(?:[_.-\\d]|$)`);
    if (pattern.test(lower)) {
      return prefix;
    }
  }
  return "general";
}

export function extractSettingCodeFromTitle(
  title: string,
  titleEn?: string,
): string {
  const matchLocal = SETTING_CODE_REGEX.exec(title.trim());
  if (matchLocal?.[1]) {
    return matchLocal[1].toLowerCase();
  }
  if (titleEn) {
    const matchEn = SETTING_CODE_REGEX.exec(titleEn.trim());
    if (matchEn?.[1]) {
      return matchEn[1].toLowerCase();
    }
  }
  return "";
}

interface ParsedLocalHref {
  slug: string;
  anchor?: string;
}

function parseLocalHtmlHref(rawHref: string | undefined): ParsedLocalHref | null {
  if (!rawHref) {
    return null;
  }
  const trimmedRaw = rawHref.trim();
  if (trimmedRaw.length === 0) {
    return null;
  }
  if (
    /^(?:https?:|mailto:|javascript:|data:|tel:|\/\/)/i.test(trimmedRaw) ||
    trimmedRaw.startsWith("#") ||
    trimmedRaw.includes("../") ||
    trimmedRaw.startsWith("/portal/") ||
    trimmedRaw.startsWith("/")
  ) {
    return null;
  }

  const hashIdx = trimmedRaw.indexOf("#");
  const anchor =
    hashIdx >= 0 ? trimmedRaw.slice(hashIdx + 1).trim() || undefined : undefined;
  const beforeHash =
    hashIdx >= 0 ? trimmedRaw.slice(0, hashIdx) : trimmedRaw;
  const queryIdx = beforeHash.indexOf("?");
  const beforeQuery =
    queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash;

  // Trim leading/trailing whitespace while preserving internal spaces in filenames
  const cleanSlug = beforeQuery.trim().replace(/^\.\//, "");
  if (cleanSlug.length === 0) {
    return null;
  }
  if (!cleanSlug.toLowerCase().endsWith(".html")) {
    return null;
  }
  if (cleanSlug.toLowerCase() === "index.html") {
    return null;
  }

  return anchor ? { slug: cleanSlug, anchor } : { slug: cleanSlug };
}

function replaceIconSpans($: CheerioRoot, $scope: CheerioSelection): void {
  const spans = $scope.find("span").toArray();
  // Reverse order handles nested spans safely from deepest outward
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const el = spans[i];
    if (!el) {
      continue;
    }
    const $span = $(el);
    const decoded = decodeIconSpan($span.attr("class"), $span.text());
    if (decoded !== null) {
      $span.text(decoded);
      $span.replaceWith($span.contents());
    }
  }
}

function extractFirmwareVersion(text: string): string {
  const patterns = [
    /韌體版本\s*([0-9]+(?:\.[0-9]+)*)/,
    /Firmware\s+(?:Ver\.?|Version)\s*([0-9]+(?:\.[0-9]+)*)/i,
    /Ver\.\s*([0-9]+(?:\.[0-9]+)*)/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1]) {
      return match[1];
    }
  }
  return "";
}

function resolveUrlSafe(relativeOrUrl: string, baseUrl: string): string {
  try {
    return new URL(relativeOrUrl, ensureTrailingSlash(baseUrl)).toString();
  } catch {
    return relativeOrUrl;
  }
}

export function parseIndexHtml(html: string, baseUrl: string): ParsedIndex {
  const $ = cheerio.load(html);
  const normalizedBase = ensureTrailingSlash(baseUrl);
  const fullText = collapseSpaces($("body").text() || $.text());
  const firmwareVersion = extractFirmwareVersion(fullText);

  replaceIconSpans($, $.root());

  const seenSlugs = new Set<string>();
  const entries: TocEntry[] = [];

  $("a[href]").each((_idx, el) => {
    const $a = $(el);
    const parsedHref = parseLocalHtmlHref($a.attr("href"));
    if (!parsedHref) {
      return;
    }
    if (seenSlugs.has(parsedHref.slug)) {
      return;
    }
    seenSlugs.add(parsedHref.slug);

    const title = collapseSpaces($a.text()) || parsedHref.slug;
    const settingCode = extractSettingCodeFromTitle(title);
    const category = inferCategory(parsedHref.slug);
    const url = resolveUrlSafe(parsedHref.slug, normalizedBase);

    const entry: TocEntry = {
      slug: parsedHref.slug,
      title,
      category,
      url,
      tocOrder: entries.length,
    };
    if (settingCode) {
      entry.settingCode = settingCode;
    }
    entries.push(entry);
  });

  return {
    firmwareVersion,
    entries,
  };
}

function isElementNode(node: DomNode): node is DomElement {
  return "tagName" in node && typeof node.tagName === "string";
}

function isTextNode(
  node: DomNode,
): node is Extract<DomNode, { data: string }> {
  return String(node.type) === "text";
}

function renderInlineNodes($: CheerioRoot, nodes: DomNode[]): string {
  let out = "";
  for (const node of nodes) {
    if (isTextNode(node)) {
      out += node.data.replace(/\s+/g, " ");
      continue;
    }
    if (!isElementNode(node)) {
      continue;
    }
    const tag = node.tagName.toLowerCase();
    const $el = $(node);

    if (tag === "br") {
      out += "\n";
      continue;
    }
    if (tag === "img") {
      const src = ($el.attr("src") ?? "").trim();
      const alt = collapseSpaces($el.attr("alt") ?? "");
      if (src) {
        out += `![${alt}](${src})`;
      }
      continue;
    }
    if (tag === "strong" || tag === "b") {
      const inner = renderInlineNodes($, $el.contents().toArray()).trim();
      if (inner) {
        out += `**${inner}**`;
      }
      continue;
    }
    if (tag === "em" || tag === "i") {
      const inner = renderInlineNodes($, $el.contents().toArray()).trim();
      if (inner) {
        out += `*${inner}*`;
      }
      continue;
    }
    if (tag === "code" || tag === "kbd" || tag === "samp") {
      const inner = collapseSpaces($el.text());
      if (inner) {
        out += `\`${inner}\``;
      }
      continue;
    }
    if (tag === "a") {
      const cls = $el.attr("class") ?? "";
      const href = ($el.attr("href") ?? "").trim();
      const inner = renderInlineNodes($, $el.contents().toArray()).trim();
      if (cls.split(/\s+/).includes("anchor") && !inner) {
        continue;
      }
      if (!inner) {
        continue;
      }
      if (href && !/^javascript:/i.test(href)) {
        out += `[${inner}](${href})`;
      } else {
        out += inner;
      }
      continue;
    }
    out += renderInlineNodes($, $el.contents().toArray());
  }
  return out;
}

function renderTable($: CheerioRoot, $table: CheerioSelection): string {
  const rows: string[][] = [];
  $table.find("tr").each((_idx, tr) => {
    const cells: string[] = [];
    $(tr)
      .children("th, td")
      .each((_cIdx, cell) => {
        const $cell = $(cell);
        const cellBlocks = renderBlockChildren($, $cell.contents().toArray());
        const rawText = cellBlocks
          ? cellBlocks.replace(/\n+/g, " ")
          : renderInlineNodes($, $cell.contents().toArray());
        const normalized = collapseSpaces(rawText).replace(/\|/g, "\\|");
        cells.push(normalized);
      });
    if (cells.length > 0) {
      rows.push(cells);
    }
  });

  if (rows.length === 0) {
    return "";
  }

  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount === 0) {
    return "";
  }

  const padRow = (row: string[]): string[] => {
    const padded = [...row];
    while (padded.length < colCount) {
      padded.push("");
    }
    return padded;
  };

  const header = padRow(rows[0] ?? []);
  const separator = Array.from({ length: colCount }, () => "---");
  const lines: string[] = [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
  ];

  for (let i = 1; i < rows.length; i += 1) {
    const row = padRow(rows[i] ?? []);
    lines.push(`| ${row.join(" | ")} |`);
  }

  return lines.join("\n");
}

function renderList(
  $: CheerioRoot,
  $list: CheerioSelection,
  ordered: boolean,
  depth: number,
): string {
  const indent = "  ".repeat(depth);
  const lines: string[] = [];
  let itemNum = 1;

  $list.children("li").each((_idx, li) => {
    const $li = $(li);
    const prefix = ordered ? `${itemNum}. ` : "- ";
    itemNum += 1;

    const inlineNodes: DomNode[] = [];
    const subBlocks: string[] = [];

    for (const child of $li.contents().toArray()) {
      if (isElementNode(child)) {
        const childTag = child.tagName.toLowerCase();
        if (childTag === "ul" || childTag === "ol") {
          const nested = renderList(
            $,
            $(child),
            childTag === "ol",
            depth + 1,
          );
          if (nested) {
            subBlocks.push(nested);
          }
          continue;
        }
        if (
          childTag === "div" ||
          childTag === "table" ||
          childTag === "blockquote"
        ) {
          const renderedBlock = renderElementBlock($, $(child), depth + 1);
          if (renderedBlock) {
            subBlocks.push(
              renderedBlock
                .split("\n")
                .map((l) => (l ? `${indent}  ${l}` : ""))
                .join("\n"),
            );
          }
          continue;
        }
      }
      inlineNodes.push(child);
    }

    const headText = renderInlineNodes($, inlineNodes)
      .split("\n")
      .map((line) => collapseSpaces(line))
      .filter((line) => line.length > 0)
      .join(" ");

    if (headText) {
      lines.push(`${indent}${prefix}${headText}`);
    } else if (subBlocks.length > 0) {
      lines.push(`${indent}${prefix.trimEnd()}`);
    }

    for (const sub of subBlocks) {
      lines.push(sub);
    }
  });

  return lines.join("\n");
}

const BLOCK_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "div",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "main",
  "nav",
  "ul",
  "ol",
  "table",
  "blockquote",
  "pre",
  "hr",
  "figure",
  "figcaption",
  "dl",
  "dt",
  "dd",
]);

function renderElementBlock(
  $: CheerioRoot,
  $el: CheerioSelection,
  listDepth = 0,
): string {
  const rawEl = $el.get(0);
  if (!rawEl || !isElementNode(rawEl)) {
    return "";
  }
  const tag = rawEl.tagName.toLowerCase();

  if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6") {
    const level = Number(tag.slice(1));
    const text = collapseSpaces(renderInlineNodes($, $el.contents().toArray()));
    if (!text) {
      return "";
    }
    return `${"#".repeat(level)} ${text}`;
  }

  if (tag === "hr") {
    return "---";
  }

  if (tag === "pre") {
    const codeText = $el.text().replace(/\n+$/, "");
    return `\`\`\`\n${codeText}\n\`\`\``;
  }

  if (tag === "ul") {
    return renderList($, $el, false, listDepth);
  }

  if (tag === "ol") {
    return renderList($, $el, true, listDepth);
  }

  if (tag === "table") {
    return renderTable($, $el);
  }

  if (
    tag === "blockquote" ||
    (tag === "div" && ($el.hasClass("note") || $el.hasClass("caution")))
  ) {
    const inner = renderBlockChildren($, $el.contents().toArray());
    if (!inner) {
      return "";
    }
    return inner
      .split("\n")
      .map((line) => (line.trim().length > 0 ? `> ${line}` : ">"))
      .join("\n");
  }

  if (tag === "p") {
    const inline = renderInlineNodes($, $el.contents().toArray())
      .split("\n")
      .map((l) => collapseSpaces(l))
      .filter((l) => l.length > 0)
      .join("\n");
    return inline;
  }

  if (tag === "dt") {
    const text = collapseSpaces(renderInlineNodes($, $el.contents().toArray()));
    return text ? `**${text}**` : "";
  }

  if (tag === "dd") {
    return renderBlockChildren($, $el.contents().toArray());
  }

  return renderBlockChildren($, $el.contents().toArray());
}

function renderBlockChildren($: CheerioRoot, nodes: DomNode[]): string {
  const blocks: string[] = [];
  let inlineBuffer: DomNode[] = [];

  const flushInline = (): void => {
    if (inlineBuffer.length === 0) {
      return;
    }
    const text = renderInlineNodes($, inlineBuffer)
      .split("\n")
      .map((l) => collapseSpaces(l))
      .filter((l) => l.length > 0)
      .join("\n");
    inlineBuffer = [];
    if (text) {
      blocks.push(text);
    }
  };

  for (const node of nodes) {
    if (isElementNode(node)) {
      const tag = node.tagName.toLowerCase();
      if (BLOCK_TAGS.has(tag)) {
        flushInline();
        const block = renderElementBlock($, $(node));
        if (block) {
          blocks.push(block);
        }
        continue;
      }
    }
    inlineBuffer.push(node);
  }

  flushInline();
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

function findHeadingAnchorId(
  $: CheerioRoot,
  $heading: CheerioSelection,
): string {
  const innerAnchor =
    $heading.find("a.anchor[id]").first().attr("id") ||
    $heading.find("a[id]").first().attr("id");
  if (innerAnchor) {
    return innerAnchor.trim();
  }

  const ownId = $heading.attr("id");
  if (ownId) {
    return ownId.trim();
  }

  const $prev = $heading.prev();
  if ($prev.length > 0 && $prev.is("a.anchor[id], a[id]")) {
    const prevId = $prev.attr("id");
    if (prevId) {
      return prevId.trim();
    }
  }

  const $parent = $heading.parent();
  if ($parent.is("section")) {
    const firstHeading = $parent.find("h2, h3").first();
    if (firstHeading.get(0) === $heading.get(0)) {
      const secAnchor = $parent.children("a.anchor[id]").first().attr("id");
      if (secAnchor) {
        return secAnchor.trim();
      }
      const secId = $parent.attr("id");
      if (secId) {
        return secId.trim();
      }
    }
  }

  return "";
}

function extractSections(
  $: CheerioRoot,
  $main: CheerioSelection,
): SectionAnchor[] {
  const sections: SectionAnchor[] = [];
  const recordedSectionEls = new Set<DomNode>();

  $main.find("h2, h3").each((_idx, el) => {
    const $h = $(el);
    const level = el.tagName.toLowerCase() === "h2" ? 2 : 3;
    const heading = collapseSpaces($h.text());
    const id = findHeadingAnchorId($, $h);
    if (!id) {
      return;
    }

    let markdown = "";
    const $parent = $h.parent();
    if (
      $parent.is("section") &&
      $parent.find("h2, h3").length === 1
    ) {
      const parentRaw = $parent.get(0);
      if (parentRaw) {
        recordedSectionEls.add(parentRaw);
      }
      markdown = renderElementBlock($, $parent);
    } else {
      const collected: DomNode[] = [el];
      let $cursor = $h.next();
      while ($cursor.length > 0) {
        const cursorEl = $cursor.get(0);
        if (!cursorEl || !isElementNode(cursorEl)) {
          break;
        }
        const tag = cursorEl.tagName.toLowerCase();
        if (tag === "h1" || tag === "h2") {
          break;
        }
        if (tag === "h3" && level === 3) {
          break;
        }
        if (tag === "section") {
          const hasBreakingHeading =
            level === 2
              ? $cursor.find("h2").length > 0
              : $cursor.find("h2, h3").length > 0;
          if (hasBreakingHeading) {
            break;
          }
        }
        collected.push(cursorEl);
        $cursor = $cursor.next();
      }
      markdown = renderBlockChildren($, collected);
    }

    sections.push({
      id,
      level,
      heading,
      markdown,
    });
  });

  // Also capture standalone <section> elements that have an anchor/id without h2/h3
  $main.find("section").each((_idx, secEl) => {
    if (recordedSectionEls.has(secEl)) {
      return;
    }
    const $sec = $(secEl);
    if ($sec.find("h2, h3").length > 0) {
      return;
    }
    const id =
      $sec.children("a.anchor[id]").first().attr("id")?.trim() ||
      $sec.attr("id")?.trim() ||
      "";
    if (!id) {
      return;
    }
    const $subHeading = $sec.find("h4, h5, h6").first();
    const heading = $subHeading.length > 0 ? collapseSpaces($subHeading.text()) : "";
    const markdown = renderElementBlock($, $sec);
    sections.push({
      id,
      level: 2,
      heading,
      markdown,
    });
  });

  return sections;
}

function getOwnListItemText($: CheerioRoot, $li: CheerioSelection): string {
  const $clone = $li.clone();
  $clone.children("ul, ol").remove();
  return collapseSpaces($clone.text());
}

function extractNotes($: CheerioRoot, $main: CheerioSelection): NoteEntry[] {
  const notes: NoteEntry[] = [];
  const seenText = new Set<string>();

  let currentHeading: string | undefined;
  let currentId: string | undefined;

  const pushNote = (entry: NoteEntry): void => {
    const normalized = collapseSpaces(entry.text);
    if (!normalized || seenText.has(normalized)) {
      return;
    }
    seenText.add(normalized);
    const out: NoteEntry = {
      kind: entry.kind,
      text: normalized,
    };
    if (entry.sectionHeading) {
      out.sectionHeading = entry.sectionHeading;
    }
    if (entry.sectionId) {
      out.sectionId = entry.sectionId;
    }
    notes.push(out);
  };

  const walk = (nodes: DomNode[]): void => {
    for (const node of nodes) {
      if (!isElementNode(node)) {
        continue;
      }
      const tag = node.tagName.toLowerCase();
      const $el = $(node);

      if (tag === "h2" || tag === "h3") {
        const headingText = collapseSpaces($el.text());
        const anchorId = findHeadingAnchorId($, $el);
        if (headingText) {
          currentHeading = headingText;
        }
        if (anchorId) {
          currentId = anchorId;
        } else if (tag === "h2") {
          currentId = undefined;
        }
        continue;
      }

      if (tag === "section") {
        const secId =
          $el.children("a.anchor[id]").first().attr("id")?.trim() ||
          $el.attr("id")?.trim();
        if (secId) {
          currentId = secId;
        }
        walk($el.contents().toArray());
        continue;
      }

      if (tag === "div" && ($el.hasClass("note") || $el.hasClass("caution"))) {
        const kind = $el.hasClass("caution") ? "caution" : "note";
        const text = collapseSpaces($el.text());
        pushNote({
          kind,
          text,
          sectionHeading: currentHeading,
          sectionId: currentId,
        });
        continue;
      }

      if (tag === "li") {
        const ownText = getOwnListItemText($, $el);
        if (ownText && RESTRICTION_REGEX.test(ownText)) {
          pushNote({
            kind: "restriction",
            text: ownText,
            sectionHeading: currentHeading,
            sectionId: currentId,
          });
        }
        // Still recurse into nested lists or nested note divs, but skip direct <p>
        // if its text duplicates ownText
        for (const child of $el.contents().toArray()) {
          if (!isElementNode(child)) {
            continue;
          }
          const childTag = child.tagName.toLowerCase();
          if (childTag === "p") {
            const pText = collapseSpaces($(child).text());
            if (pText && pText !== ownText && RESTRICTION_REGEX.test(pText)) {
              pushNote({
                kind: "restriction",
                text: pText,
                sectionHeading: currentHeading,
                sectionId: currentId,
              });
            }
          } else {
            walk([child]);
          }
        }
        continue;
      }

      if (tag === "p") {
        const text = collapseSpaces($el.text());
        if (text && RESTRICTION_REGEX.test(text)) {
          pushNote({
            kind: "restriction",
            text,
            sectionHeading: currentHeading,
            sectionId: currentId,
          });
        }
        continue;
      }

      walk($el.contents().toArray());
    }
  };

  walk($main.contents().toArray());
  return notes;
}

function extractPlainText($: CheerioRoot, $main: CheerioSelection): string {
  const parts: string[] = [];

  const walk = (nodes: DomNode[]): void => {
    for (const node of nodes) {
      if (isTextNode(node)) {
        const text = collapseSpaces(node.data);
        if (text) {
          parts.push(text);
        }
        continue;
      }
      if (!isElementNode(node)) {
        continue;
      }
      const tag = node.tagName.toLowerCase();
      if (tag === "br") {
        parts.push(" ");
        continue;
      }
      if (tag === "img") {
        const alt = collapseSpaces($(node).attr("alt") ?? "");
        if (alt) {
          parts.push(alt);
        }
        continue;
      }
      walk($(node).contents().toArray());
      if (BLOCK_TAGS.has(tag) || tag === "li" || tag === "tr" || tag === "td" || tag === "th") {
        parts.push(" ");
      }
    }
  };

  walk($main.contents().toArray());
  return collapseSpaces(parts.join(" "));
}

export function parsePageHtml(
  html: string,
  slug: string,
  baseUrl: string,
  titleEn = "",
): ManualPage {
  const $ = cheerio.load(html);
  const normalizedBase = ensureTrailingSlash(baseUrl);
  const docTitle = collapseSpaces($("title").first().text());

  let $main: Cheerio<DomNode> = $("div.col-lg-8").first();
  if ($main.length === 0) {
    $main = $("main").first();
  }
  if ($main.length === 0) {
    $main = $("body").first();
  }
  if ($main.length === 0) {
    $main = $.root();
  }

  $main
    .find(
      '#questionnaire, .hidden-print, script, style, iframe, nav[aria-label="Page navigation"]',
    )
    .remove();

  // Replace icon spans in breadcrumbs (even if outside $main) and inside $main
  replaceIconSpans($, $("ol.breadcrumb"));
  replaceIconSpans($, $main);

  // Extract breadcrumbs ignoring empty home-icon items
  const breadcrumbs: string[] = [];
  const $breadcrumbItems =
    $main.find("ol.breadcrumb li").length > 0
      ? $main.find("ol.breadcrumb li")
      : $("ol.breadcrumb li");

  $breadcrumbItems.each((_idx, li) => {
    const text = collapseSpaces($(li).text());
    if (text.length > 0) {
      breadcrumbs.push(text);
    }
  });
  $main.find("ol.breadcrumb").remove();

  const h1Text = collapseSpaces($main.find("h1").first().text());
  const lastBreadcrumb = breadcrumbs[breadcrumbs.length - 1] ?? "";
  const title = h1Text || lastBreadcrumb || docTitle || slug;
  const settingCode = extractSettingCodeFromTitle(title, titleEn);
  const category = inferCategory(slug);

  // Resolve images to absolute URLs
  const imageSet = new Set<string>();
  const images: string[] = [];
  $main.find("img[src]").each((_idx, img) => {
    const $img = $(img);
    const rawSrc = ($img.attr("src") ?? "").trim();
    if (!rawSrc) {
      return;
    }
    const resolved = resolveUrlSafe(rawSrc, normalizedBase);
    $img.attr("src", resolved);
    if (!imageSet.has(resolved)) {
      imageSet.add(resolved);
      images.push(resolved);
    }
  });

  // Collect internal .html cross-reference links
  const linkKeys = new Set<string>();
  const links: CrossLink[] = [];
  $main.find("a[href]").each((_idx, a) => {
    const $a = $(a);
    const parsed = parseLocalHtmlHref($a.attr("href"));
    if (!parsed) {
      return;
    }
    const key = `${parsed.slug}#${parsed.anchor ?? ""}`;
    if (linkKeys.has(key)) {
      return;
    }
    linkKeys.add(key);
    const text = collapseSpaces($a.text()) || parsed.slug;
    const link: CrossLink = {
      slug: parsed.slug,
      text,
    };
    if (parsed.anchor) {
      link.anchor = parsed.anchor;
    }
    links.push(link);
  });

  // Remove floating anchor nav before extracting sections/markdown/notes
  $main.find("nav.anchor").remove();

  const sections = extractSections($, $main);
  const notes = extractNotes($, $main);
  const markdown = renderBlockChildren($, $main.contents().toArray());
  const plainText = extractPlainText($, $main);

  return {
    slug,
    title,
    titleEn,
    settingCode,
    category,
    breadcrumbs,
    url: resolveUrlSafe(slug, normalizedBase),
    markdown,
    plainText,
    sections,
    notes,
    images,
    links,
    etag: "",
    lastModified: "",
    tocOrder: 0,
    updatedAt: new Date().toISOString(),
  };
}
