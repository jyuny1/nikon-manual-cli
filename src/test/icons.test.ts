import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decodeIcon,
  decodeIconSpan,
  findIconClass,
  ICON_CLASSES,
  isIconClass,
} from "../icons.js";

describe("icons", () => {
  it("recognizes all 15 webfont icon classes plus see", () => {
    const expected = [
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
    ];
    for (const cls of expected) {
      assert.equal(isIconClass(cls), true, `expected ${cls} to be recognized`);
      assert.equal(ICON_CLASSES.has(cls), true);
    }
    assert.equal(isIconClass("btn-primary"), false);
  });

  it("decodes verified z19jaicn1, z19jaicn2, z19jaicn3, pletc, see, and xnb glyphs", () => {
    assert.equal(decodeIcon("z19jaicn1", "G"), "[MENU]");
    assert.equal(decodeIcon("z19jaicn1", "J"), "[OK]");
    assert.equal(decodeIcon("z19jaicn1", "i"), "[i]");
    assert.equal(decodeIcon("z19jaicn1", "W"), "[W]");
    assert.equal(decodeIcon("z19jaicn1", "Q"), "[?]");

    assert.equal(decodeIcon("z19jaicn2", "C"), "[相片拍攝選單]");
    assert.equal(decodeIcon("z19jaicn2", "A"), "[用戶設定選單]");
    assert.equal(decodeIcon("z19jaicn2", "D"), "[重播選單]");
    assert.equal(decodeIcon("z19jaicn2", "B"), "[設定選單]");
    assert.equal(decodeIcon("z19jaicn2", "F"), "[網路選單]");
    assert.equal(decodeIcon("z19jaicn2", "O"), "[我的選單]");
    assert.equal(decodeIcon("z19jaicn2", "d"), "[說明]");

    assert.equal(decodeIcon("z19jaicn3", "1"), "[短片記錄選單]");
    assert.equal(decodeIcon("z19jaicn3", "m"), "[最近的設定]");

    assert.equal(decodeIcon("pletc", "U"), "→");
    assert.equal(decodeIcon("see", "0"), "→");

    assert.equal(decodeIcon("xnb", "1"), "①");
    assert.equal(decodeIcon("xnb", "5"), "⑤");
    assert.equal(decodeIcon("xnb", "9"), "⑨");
  });

  it("renders unmapped glyphs as [icon:<class>:<text>] without leaking raw gibberish", () => {
    assert.equal(decodeIcon("z19jaicn1", "Z"), "[icon:z19jaicn1:Z]");
    assert.equal(decodeIcon("sguhround", "K"), "[icon:sguhround:K]");
    assert.equal(decodeIcon("z19jaicn12", "x"), "[icon:z19jaicn12:x]");
    assert.equal(decodeIcon("xnb", "0"), "[icon:xnb:0]");
  });

  it("handles multi-class span attributes, empty text, and prototype-property keys safely", () => {
    assert.equal(findIconClass("icon z19jaicn1 inline"), "z19jaicn1");
    assert.equal(decodeIconSpan("icon z19jaicn1", " G "), "[MENU]");
    assert.equal(decodeIconSpan("z19jaicn2", "   "), "");
    assert.equal(decodeIconSpan("normal-span", "hello"), null);
    assert.equal(decodeIconSpan(undefined, "hello"), null);
    assert.equal(decodeIcon("toString", "valueOf"), "[icon:toString:valueOf]");
    assert.equal(decodeIcon("z19jaicn1", "toString"), "[icon:z19jaicn1:toString]");
  });
});
