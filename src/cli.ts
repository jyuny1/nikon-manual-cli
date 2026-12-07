#!/usr/bin/env node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  getDefaultDbPath,
  ManualDatabase,
  validateIdentifier,
} from "./db.js";
import { syncManual } from "./sync.js";

export interface ParsedCliArgs {
  command: string;
  positionals: string[];
  model: string;
  lang: string;
  db?: string;
  json: boolean;
  help: boolean;
  force: boolean;
  limit?: number;
  delayMs?: number;
  concurrency?: number;
  section?: string;
  anchor?: string;
}

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const HELP_TEXT = `nikon-manual — Local cache and search CLI for Nikon online manuals

Usage:
  nikon-manual <command> [options]

Commands:
  sync                  Fetch and index manual pages into local SQLite cache
  search <query...>     Full-text search with bilingual photography synonyms
  setting <code>        Look up a Custom Setting by code (e.g. a1, d19, g4)
  page <slug-or-url>    Show full page Markdown (or a specific --anchor section)
  toc                   List table of contents entries
  notes <query...>      Search cautions, notes, and restriction rules
  status                Show cache status and page counts

Global Options:
  --model <name>        Camera model slug (default: z8)
  --lang <code>         Manual language code (default: zh-tw)
  --db <path>           Override SQLite database path
  --json                Output machine-readable JSON
  -h, --help            Show this help message

Command Options:
  --force               Ignore cached ETag/Last-Modified during sync
  --limit <n>           Maximum results (or max pages for sync)
  --delay-ms <n>        Delay between requests in ms during sync (default: 250)
  --concurrency <n>     Concurrent fetches during sync, 1-5 (default: 3)
  --section <prefix>    Filter by category prefix (e.g. csm, csma, vrm, psm)
  --anchor <id>         Extract a specific section anchor in "page" command
`;

function parseIntFlag(flag: string, raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "" || !/^-?\d+$/.test(raw.trim())) {
    throw new Error(`Invalid integer value for ${flag}: "${raw ?? ""}"`);
  }
  return Number(raw.trim());
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const parsed: ParsedCliArgs = {
    command: "",
    positionals: [],
    model: "z8",
    lang: "zh-tw",
    json: false,
    help: false,
    force: false,
  };

  let endOfFlags = false;
  const rawPositionals: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";

    if (!endOfFlags && arg === "--") {
      endOfFlags = true;
      continue;
    }

    if (!endOfFlags && (arg === "-h" || arg === "--help")) {
      parsed.help = true;
      continue;
    }

    if (!endOfFlags && arg === "--json") {
      parsed.json = true;
      continue;
    }

    if (!endOfFlags && arg === "--force") {
      parsed.force = true;
      continue;
    }

    if (!endOfFlags && arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      const flagName = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
      let flagValue: string | undefined;

      if (eqIdx >= 0) {
        flagValue = arg.slice(eqIdx + 1);
      } else {
        flagValue = argv[i + 1];
      }

      const consumeNextIfNeeded = (): string => {
        if (eqIdx < 0) {
          if (flagValue === undefined) {
            throw new Error(`Missing value for option ${flagName}`);
          }
          i += 1;
        }
        return flagValue ?? "";
      };

      switch (flagName) {
        case "--model":
          parsed.model = consumeNextIfNeeded();
          break;
        case "--lang":
          parsed.lang = consumeNextIfNeeded();
          break;
        case "--db":
          parsed.db = consumeNextIfNeeded();
          break;
        case "--section":
          parsed.section = consumeNextIfNeeded();
          break;
        case "--anchor":
          parsed.anchor = consumeNextIfNeeded();
          break;
        case "--limit": {
          const val = parseIntFlag(flagName, consumeNextIfNeeded());
          if (val < 1) {
            throw new Error(`Option --limit must be >= 1`);
          }
          parsed.limit = val;
          break;
        }
        case "--delay-ms": {
          const val = parseIntFlag(flagName, consumeNextIfNeeded());
          if (val < 0) {
            throw new Error(`Option --delay-ms must be >= 0`);
          }
          parsed.delayMs = val;
          break;
        }
        case "--concurrency": {
          const val = parseIntFlag(flagName, consumeNextIfNeeded());
          if (val < 1) {
            throw new Error(`Option --concurrency must be >= 1`);
          }
          parsed.concurrency = val;
          break;
        }
        default:
          throw new Error(`Unknown option: ${flagName}`);
      }
      continue;
    }

    if (!endOfFlags && arg.startsWith("-") && arg.length > 1) {
      throw new Error(`Unknown option: ${arg}`);
    }

    rawPositionals.push(arg);
  }

  parsed.command = rawPositionals[0] ?? "";
  parsed.positionals = rawPositionals.slice(1);
  return parsed;
}

function defaultIo(): CliIo {
  return {
    stdout: (text: string) => {
      process.stdout.write(text);
    },
    stderr: (text: string) => {
      process.stderr.write(text);
    },
  };
}

function missingDbMessage(model: string, lang: string): string {
  return `Manual index not found. Run: nikon-manual sync --model ${model} --lang ${lang}`;
}

export async function runCli(
  argv: string[],
  customIo?: Partial<CliIo>,
): Promise<number> {
  const io: CliIo = {
    stdout: customIo?.stdout ?? defaultIo().stdout,
    stderr: customIo?.stderr ?? defaultIo().stderr,
  };

  let parsed: ParsedCliArgs;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${msg}\n`);
    return 1;
  }

  if (parsed.help || !parsed.command) {
    io.stdout(HELP_TEXT);
    return 0;
  }

  let model: string;
  let lang: string;
  let dbPath: string;
  try {
    model = validateIdentifier(parsed.model, "model").toLowerCase();
    lang = validateIdentifier(parsed.lang, "lang").toLowerCase();
    dbPath = parsed.db || getDefaultDbPath(model, lang);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${msg}\n`);
    return 1;
  }

  if (parsed.command === "sync") {
    try {
      const stats = await syncManual({
        model,
        lang,
        dbPath,
        force: parsed.force,
        limit: parsed.limit,
        delayMs: parsed.delayMs,
        concurrency: parsed.concurrency,
        onProgress: (progress) => {
          if (parsed.json) {
            return;
          }
          if (progress.phase === "index") {
            io.stderr(`Fetching index for ${model}/${lang}...\n`);
          } else if (progress.phase === "page") {
            io.stderr(
              `[${progress.current}/${progress.total}] ${progress.status ?? "ok"}: ${progress.slug ?? ""}\n`,
            );
          }
        },
      });

      if (parsed.json) {
        io.stdout(`${JSON.stringify(stats, null, 2)}\n`);
      } else {
        io.stdout(
          [
            `Synced ${stats.model}/${stats.lang} (firmware: ${stats.firmwareVersion || "unknown"})`,
            `Database: ${stats.dbPath}`,
            `Total entries: ${stats.totalEntries}, Fetched: ${stats.fetched}, Not modified: ${stats.skippedNotModified}, Failed: ${stats.failed}`,
            `Duration: ${stats.durationMs} ms`,
          ].join("\n") + "\n",
        );
      }
      return stats.failed > 0 && stats.fetched === 0 && stats.skippedNotModified === 0
        ? 1
        : 0;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      io.stderr(`Sync failed: ${msg}\n`);
      return 1;
    }
  }

  const allowedCommands = new Set([
    "sync",
    "status",
    "search",
    "setting",
    "page",
    "toc",
    "notes",
  ]);
  if (!allowedCommands.has(parsed.command)) {
    io.stderr(`Unknown command: ${parsed.command}\n`);
    io.stderr(HELP_TEXT);
    return 1;
  }

  const dbFileExists = dbPath === ":memory:" || fs.existsSync(dbPath);
  if (!dbFileExists) {
    if (parsed.command === "status" && parsed.json) {
      io.stdout(
        `${JSON.stringify(
          {
            model,
            lang,
            dbPath,
            exists: false,
            firmwareVersion: "",
            pageCount: 0,
            lastSyncedAt: null,
            categories: {},
          },
          null,
          2,
        )}\n`,
      );
      return 0;
    }
    io.stderr(`${missingDbMessage(model, lang)}\n`);
    return 1;
  }

  const db = new ManualDatabase(dbPath, model, lang);
  try {
    switch (parsed.command) {
      case "status": {
        const status = db.getStatus();
        if (parsed.json) {
          io.stdout(`${JSON.stringify(status, null, 2)}\n`);
        } else {
          const catSummary = Object.entries(status.categories)
            .map(([k, v]) => `${k}: ${v}`)
            .join(", ");
          io.stdout(
            [
              `Model: ${status.model}`,
              `Language: ${status.lang}`,
              `Firmware: ${status.firmwareVersion || "unknown"}`,
              `Pages: ${status.pageCount}`,
              `Last synced: ${status.lastSyncedAt ?? "never"}`,
              `Database: ${status.dbPath}`,
              catSummary ? `Categories: ${catSummary}` : "",
            ]
              .filter(Boolean)
              .join("\n") + "\n",
          );
        }
        return 0;
      }

      case "search": {
        const query = parsed.positionals.join(" ").trim();
        if (!query) {
          io.stderr("Error: search requires a query.\n");
          return 1;
        }
        const results = db.searchPages(query, {
          section: parsed.section,
          limit: parsed.limit ?? 10,
        });
        if (parsed.json) {
          io.stdout(`${JSON.stringify(results, null, 2)}\n`);
        } else if (results.length === 0) {
          io.stdout("No matching pages found.\n");
        } else {
          for (const r of results) {
            const codeBadge = r.settingCode ? `[${r.settingCode}] ` : "";
            io.stdout(
              `${codeBadge}${r.title} (${r.slug}) [${r.category}]\n  ${r.url}\n  ${r.snippet}\n\n`,
            );
          }
        }
        return 0;
      }

      case "setting": {
        const code = parsed.positionals[0]?.trim() ?? "";
        if (!code) {
          io.stderr("Error: setting requires a code (e.g. a1, d19, g4).\n");
          return 1;
        }
        const page = db.getSetting(code);
        if (!page) {
          io.stderr(`Setting "${code}" not found.\n`);
          return 1;
        }
        if (parsed.json) {
          io.stdout(`${JSON.stringify(page, null, 2)}\n`);
        } else {
          const enLine = page.titleEn ? `\nEN: ${page.titleEn}` : "";
          io.stdout(
            `${page.title}${enLine}\nURL: ${page.url}\n\n${page.markdown}\n`,
          );
        }
        return 0;
      }

      case "page": {
        const slugOrUrl = parsed.positionals[0]?.trim() ?? "";
        if (!slugOrUrl) {
          io.stderr("Error: page requires a slug or URL.\n");
          return 1;
        }
        const page = db.getPage(slugOrUrl);
        if (!page) {
          io.stderr(`Page "${slugOrUrl}" not found.\n`);
          return 1;
        }
        if (parsed.anchor) {
          const anchorTarget = parsed.anchor.trim().toLowerCase();
          const section = page.sections.find(
            (s) => s.id.toLowerCase() === anchorTarget,
          );
          if (!section) {
            io.stderr(
              `Anchor "${parsed.anchor}" not found on page "${page.slug}".\n`,
            );
            return 1;
          }
          if (parsed.json) {
            io.stdout(
              `${JSON.stringify(
                {
                  slug: page.slug,
                  title: page.title,
                  titleEn: page.titleEn,
                  settingCode: page.settingCode,
                  category: page.category,
                  url: `${page.url}#${section.id}`,
                  section,
                },
                null,
                2,
              )}\n`,
            );
          } else {
            io.stdout(
              `${page.title} — #${section.id}\nURL: ${page.url}#${section.id}\n\n${section.markdown}\n`,
            );
          }
          return 0;
        }

        if (parsed.json) {
          io.stdout(`${JSON.stringify(page, null, 2)}\n`);
        } else {
          const enLine = page.titleEn ? `\nEN: ${page.titleEn}` : "";
          io.stdout(
            `${page.title}${enLine}\nURL: ${page.url}\n\n${page.markdown}\n`,
          );
        }
        return 0;
      }

      case "toc": {
        const entries = db.listToc({ section: parsed.section });
        if (parsed.json) {
          io.stdout(`${JSON.stringify(entries, null, 2)}\n`);
        } else if (entries.length === 0) {
          io.stdout("No table of contents entries found.\n");
        } else {
          for (const entry of entries) {
            const codePart = entry.settingCode ? `[${entry.settingCode}] ` : "";
            const enPart = entry.titleEn ? ` — ${entry.titleEn}` : "";
            io.stdout(
              `[${entry.category}] ${codePart}${entry.title}${enPart} (${entry.slug})\n`,
            );
          }
        }
        return 0;
      }

      case "notes": {
        const query = parsed.positionals.join(" ").trim();
        if (!query) {
          io.stderr("Error: notes requires a query.\n");
          return 1;
        }
        const results = db.searchNotes(query, {
          section: parsed.section,
          limit: parsed.limit ?? 15,
        });
        if (parsed.json) {
          io.stdout(`${JSON.stringify(results, null, 2)}\n`);
        } else if (results.length === 0) {
          io.stdout("No matching notes or restrictions found.\n");
        } else {
          for (const n of results) {
            const codePart = n.settingCode ? `${n.settingCode} / ` : "";
            const secPart = n.sectionHeading ? ` — ${n.sectionHeading}` : "";
            io.stdout(
              `[${n.kind}] ${n.title} (${codePart}${n.slug})${secPart}\n  ${n.text}\n\n`,
            );
          }
        }
        return 0;
      }

      default:
        io.stderr(`Unknown command: ${parsed.command}\n`);
        io.stderr(HELP_TEXT);
        return 1;
    }
  } finally {
    db.close();
  }
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return (
      fs.realpathSync(entry) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  runCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Fatal error: ${msg}\n`);
      process.exitCode = 1;
    },
  );
}
