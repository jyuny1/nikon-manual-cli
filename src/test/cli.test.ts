import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parseCliArgs, runCli } from "../cli.js";
import { ManualDatabase } from "../db.js";

function createCaptureIo(): {
  stdout: string[];
  stderr: string[];
  io: { stdout: (t: string) => void; stderr: (t: string) => void };
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    io: {
      stdout: (t: string) => stdout.push(t),
      stderr: (t: string) => stderr.push(t),
    },
  };
}

describe("cli", () => {
  it("parses global and subcommand flags in any position", () => {
    const parsed = parseCliArgs([
      "--model",
      "z9",
      "search",
      "EVF",
      "遮擋",
      "--lang=en",
      "--section",
      "csm",
      "--limit",
      "5",
      "--json",
    ]);

    assert.equal(parsed.command, "search");
    assert.deepEqual(parsed.positionals, ["EVF", "遮擋"]);
    assert.equal(parsed.model, "z9");
    assert.equal(parsed.lang, "en");
    assert.equal(parsed.section, "csm");
    assert.equal(parsed.limit, 5);
    assert.equal(parsed.json, true);
  });

  it("parses sync flags and rejects invalid options", () => {
    const parsed = parseCliArgs([
      "sync",
      "--force",
      "--delay-ms",
      "0",
      "--concurrency",
      "4",
      "--limit=20",
    ]);
    assert.equal(parsed.command, "sync");
    assert.equal(parsed.force, true);
    assert.equal(parsed.delayMs, 0);
    assert.equal(parsed.concurrency, 4);
    assert.equal(parsed.limit, 20);

    assert.throws(() => parseCliArgs(["search", "--limit", "abc", "AF"]));
    assert.throws(() => parseCliArgs(["search", "--unknown-flag", "AF"]));
  });

  it("prints help and exits 0", async () => {
    const cap = createCaptureIo();
    const code = await runCli(["--help"], cap.io);
    assert.equal(code, 0);
    assert.match(cap.stdout.join(""), /nikon-manual/);
  });

  it("prints clear sync guidance to stderr when DB does not exist, returns Unknown command for invalid commands, and reports status --json", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nikon-cli-missing-"));
    try {
      const missingDb = path.join(tmpDir, "missing.sqlite");
      const cap = createCaptureIo();
      const code = await runCli(
        ["search", "AF", "--model", "z8", "--lang", "zh-tw", "--db", missingDb],
        cap.io,
      );
      assert.equal(code, 1);
      assert.match(
        cap.stderr.join(""),
        /Manual index not found\. Run: nikon-manual sync --model z8 --lang zh-tw/,
      );

      const unknownCap = createCaptureIo();
      const unknownCode = await runCli(
        ["bogus-command", "--model", "z8", "--lang", "zh-tw", "--db", missingDb],
        unknownCap.io,
      );
      assert.equal(unknownCode, 1);
      assert.match(unknownCap.stderr.join(""), /Unknown command: bogus-command/);
      assert.equal(unknownCap.stderr.join("").includes("Manual index not found"), false);

      const statusCap = createCaptureIo();
      const statusCode = await runCli(
        ["status", "--model", "z8", "--lang", "zh-tw", "--db", missingDb, "--json"],
        statusCap.io,
      );
      assert.equal(statusCode, 0);
      const statusJson = JSON.parse(statusCap.stdout.join(""));
      assert.equal(statusJson.exists, false);
      assert.equal(statusJson.pageCount, 0);
      assert.equal(statusJson.model, "z8");
      assert.equal(statusJson.lang, "zh-tw");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("executes query subcommands against a populated DB in JSON mode", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nikon-cli-test-"));
    const dbPath = path.join(tmpDir, "z8-zh-tw.sqlite");
    try {
      const db = new ManualDatabase(dbPath, "z8", "zh-tw");
      db.upsertPages([
        {
          slug: "csma_a1.html",
          title: "a1：AF-C 優先選擇",
          titleEn: "a1: AF-C priority selection",
          settingCode: "a1",
          category: "csma",
          breadcrumbs: ["用戶設定選單", "a1：AF-C 優先選擇"],
          url: "https://onlinemanual.nikonimglib.com/z8/zh-tw/csma_a1.html",
          markdown: "# a1：AF-C 優先選擇\n\n## 對焦優先\n\n僅在對焦完成後釋放快門。",
          plainText: "a1 AF-C 優先選擇 對焦優先 僅在對焦完成後釋放快門",
          sections: [
            {
              id: "focus-priority",
              level: 2,
              heading: "對焦優先",
              markdown: "## 對焦優先\n\n僅在對焦完成後釋放快門。",
            },
          ],
          notes: [
            {
              kind: "restriction",
              text: "僅在 AF-C 模式下有效。",
              sectionHeading: "對焦優先",
              sectionId: "focus-priority",
            },
          ],
          images: [],
          links: [],
          etag: '"abc"',
          lastModified: "",
          tocOrder: 0,
          updatedAt: "2026-12-07T00:00:00.000Z",
        },
      ]);
      db.setMeta("firmware_version", "2.01");
      db.close();

      // status --json
      const statusCap = createCaptureIo();
      assert.equal(
        await runCli(["status", "--db", dbPath, "--json"], statusCap.io),
        0,
      );
      const statusJson = JSON.parse(statusCap.stdout.join(""));
      assert.equal(statusJson.pageCount, 1);

      // search --json
      const searchCap = createCaptureIo();
      assert.equal(
        await runCli(["search", "a1", "--db", dbPath, "--json"], searchCap.io),
        0,
      );
      const searchJson = JSON.parse(searchCap.stdout.join(""));
      assert.equal(searchJson[0].slug, "csma_a1.html");

      // setting --json
      const settingCap = createCaptureIo();
      assert.equal(
        await runCli(["setting", "a1", "--db", dbPath, "--json"], settingCap.io),
        0,
      );
      assert.equal(JSON.parse(settingCap.stdout.join("")).settingCode, "a1");

      // page --anchor --json
      const pageCap = createCaptureIo();
      assert.equal(
        await runCli(
          ["page", "csma_a1.html", "--anchor", "focus-priority", "--db", dbPath, "--json"],
          pageCap.io,
        ),
        0,
      );
      assert.equal(
        JSON.parse(pageCap.stdout.join("")).section.id,
        "focus-priority",
      );

      // notes --json
      const notesCap = createCaptureIo();
      assert.equal(
        await runCli(["notes", "AF-C", "--db", dbPath, "--json"], notesCap.io),
        0,
      );
      assert.equal(JSON.parse(notesCap.stdout.join("")).length, 1);

      // toc --json
      const tocCap = createCaptureIo();
      assert.equal(
        await runCli(["toc", "--db", dbPath, "--json"], tocCap.io),
        0,
      );
      assert.equal(JSON.parse(tocCap.stdout.join("")).length, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
