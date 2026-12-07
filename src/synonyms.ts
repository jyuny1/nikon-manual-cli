export const SYNONYM_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ["觀景窗", "觀景器", "EVF", "viewfinder"],
  ["遮擋", "阻擋", "blocked shot"],
  ["防手震", "減震", "VR", "vibration reduction"],
  ["微距", "近拍", "macro"],
  ["連拍", "高速畫面擷取", "高速連拍", "連續拍攝", "burst"],
  ["鎖定追蹤", "追蹤對焦連 Lock-on", "追蹤對焦", "Lock-on", "focus tracking"],
  ["主體偵測", "AF 主體偵測", "subject detection"],
  ["螢幕", "顯示螢幕", "monitor", "LCD"],
  ["人眼", "眼部", "人物", "eye-detection"],
  ["光圈優先", "光圈先決"],
  ["快門優先", "快門先決"],
  ["手動對焦", "MF", "峰值"],
  ["鳥類", "飛鳥", "bird"],
  ["動物", "animal"],
  ["3D追蹤", "3D 追蹤", "3D-tracking"],
  ["自訂按鍵", "自訂控制", "custom controls"],
  ["白平衡", "WB", "white balance"],
  ["感光度", "ISO"],
  ["記憶卡", "CFexpress", "SD"],
];

interface PhraseEntry {
  phrase: string;
  lower: string;
  group: ReadonlyArray<string>;
}

const PHRASE_ENTRIES: PhraseEntry[] = (() => {
  const entries: PhraseEntry[] = [];
  for (const group of SYNONYM_GROUPS) {
    for (const phrase of group) {
      entries.push({
        phrase,
        lower: phrase.toLowerCase(),
        group,
      });
    }
  }
  entries.sort((a, b) => b.lower.length - a.lower.length);
  return entries;
})();

const EXACT_GROUP_MAP = new Map<string, ReadonlyArray<string>>();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    const key = term.normalize("NFKC").toLowerCase();
    if (!EXACT_GROUP_MAP.has(key)) {
      EXACT_GROUP_MAP.set(key, group);
    }
  }
}

export function normalizeQuery(input: string): string {
  return input.normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function extractSettingCode(query: string): string | null {
  const normalized = normalizeQuery(query);
  const match = /^([a-g]\d+)[：:]?$/i.exec(normalized);
  if (!match || !match[1]) {
    return null;
  }
  return match[1].toLowerCase();
}

function isAsciiWordChar(ch: string | undefined): boolean {
  if (!ch) {
    return false;
  }
  return /[a-z0-9]/i.test(ch);
}

function matchesAtBoundary(
  haystackLower: string,
  pos: number,
  needleLower: string,
): boolean {
  if (!haystackLower.startsWith(needleLower, pos)) {
    return false;
  }
  const firstChar = needleLower[0];
  const lastChar = needleLower[needleLower.length - 1];
  if (isAsciiWordChar(firstChar) && isAsciiWordChar(haystackLower[pos - 1])) {
    return false;
  }
  const endPos = pos + needleLower.length;
  if (isAsciiWordChar(lastChar) && isAsciiWordChar(haystackLower[endPos])) {
    return false;
  }
  return true;
}

function deduplicateGroup(
  primary: string,
  group: ReadonlyArray<string>,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const candidates = [primary, ...group];
  for (const item of candidates) {
    const normalized = normalizeQuery(item);
    const key = normalized.toLowerCase();
    if (normalized.length > 0 && !seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

export function expandQueryGroups(query: string): string[][] {
  const normalized = normalizeQuery(query);
  if (normalized.length === 0) {
    return [];
  }

  const lower = normalized.toLowerCase();
  const groups: string[][] = [];
  let cursor = 0;
  let plainBuffer = "";

  const flushBuffer = (): void => {
    const trimmed = plainBuffer.trim();
    plainBuffer = "";
    if (trimmed.length === 0) {
      return;
    }
    const tokens = trimmed.split(/\s+/);
    for (const token of tokens) {
      if (token.length === 0) {
        continue;
      }
      const matchedGroup = EXACT_GROUP_MAP.get(token.toLowerCase());
      if (matchedGroup) {
        groups.push(deduplicateGroup(token, matchedGroup));
      } else {
        groups.push([token]);
      }
    }
  };

  while (cursor < normalized.length) {
    let matched: PhraseEntry | null = null;
    for (const entry of PHRASE_ENTRIES) {
      // Only match multi-word phrases or exact whole tokens greedily here;
      // single CJK compounds like "連拍速度" are preserved unless "連拍" is space-separated.
      if (!entry.phrase.includes(" ") && !entry.phrase.includes("-")) {
        continue;
      }
      if (matchesAtBoundary(lower, cursor, entry.lower)) {
        matched = entry;
        break;
      }
    }

    if (matched) {
      flushBuffer();
      const surface = normalized.slice(cursor, cursor + matched.lower.length);
      groups.push(deduplicateGroup(surface, matched.group));
      cursor += matched.lower.length;
    } else {
      plainBuffer += normalized[cursor] ?? "";
      cursor += 1;
    }
  }

  flushBuffer();
  return groups;
}

export function expandQueryTerms(query: string): string[] {
  const groups = expandQueryGroups(query);
  const seen = new Set<string>();
  const flat: string[] = [];
  for (const group of groups) {
    for (const term of group) {
      const key = term.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        flat.push(term);
      }
    }
  }
  return flat;
}
