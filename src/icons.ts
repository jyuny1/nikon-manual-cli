export const ICON_CLASSES = new Set<string>([
  "pletc",
  "xnb",
  "sguhround",
  "see",
  "z19jaicn1",
  "z19jaicn2",
  "z19jaicn3",
  "z19jaicn4",
  "z19jaicn5",
  "z19jaicn6",
  "z19jaicn7",
  "z19jaicn8",
  "z19jaicn9",
  "z19jaicn10",
  "z19jaicn11",
  "z19jaicn12",
]);

const ICON_GLYPH_MAP: Record<string, Record<string, string>> = {
  z19jaicn1: {
    G: "[MENU]",
    J: "[OK]",
    i: "[i]",
    W: "[W]",
    Q: "[?]",
  },
  z19jaicn2: {
    C: "[相片拍攝選單]",
    A: "[用戶設定選單]",
    D: "[重播選單]",
    B: "[設定選單]",
    F: "[網路選單]",
    O: "[我的選單]",
    d: "[說明]",
  },
  z19jaicn3: {
    "1": "[短片記錄選單]",
    m: "[最近的設定]",
  },
  pletc: {
    U: "→",
  },
  see: {
    "0": "→",
  },
  xnb: {
    "1": "①",
    "2": "②",
    "3": "③",
    "4": "④",
    "5": "⑤",
    "6": "⑥",
    "7": "⑦",
    "8": "⑧",
    "9": "⑨",
  },
};

export function isIconClass(className: string): boolean {
  return ICON_CLASSES.has(className);
}

export function findIconClass(classAttr: string | undefined): string | null {
  if (!classAttr) {
    return null;
  }
  const tokens = classAttr.trim().split(/\s+/);
  for (const token of tokens) {
    if (ICON_CLASSES.has(token)) {
      return token;
    }
  }
  return null;
}

export function decodeIcon(iconClass: string, text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return "";
  }

  const classMap = Object.hasOwn(ICON_GLYPH_MAP, iconClass)
    ? ICON_GLYPH_MAP[iconClass]
    : undefined;
  if (classMap !== undefined && Object.hasOwn(classMap, trimmed)) {
    const mapped = classMap[trimmed];
    if (mapped !== undefined) {
      return mapped;
    }
  }

  return `[icon:${iconClass}:${trimmed}]`;
}

export function decodeIconSpan(
  classAttr: string | undefined,
  text: string,
): string | null {
  const iconClass = findIconClass(classAttr);
  if (!iconClass) {
    return null;
  }
  return decodeIcon(iconClass, text);
}
