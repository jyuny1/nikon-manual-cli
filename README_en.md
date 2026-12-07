# nikon-manual-cli

[繁體中文](README.md) | **English**

A standalone TypeScript CLI and Pi Skill that caches Nikon official online reference manuals (`onlinemanual.nikonimglib.com`) locally into SQLite (`node:sqlite` + FTS5 trigram) for fast offline full-text search, exact Custom Setting lookup, proprietary webfont icon decoding, and caution/restriction note inspection.

## Features

- **Local offline cache with multi-model & multi-language isolation**: Stores separate SQLite indexes per `--model` and `--lang` (e.g., `z8`, `z9`, `z6_3`, `zf`; `zh-tw`, `en`, etc.), supporting conditional sync via `ETag`/`Last-Modified` headers and configurable request throttling.
- **Bilingual & photography-synonym search**: Combines SQLite FTS5 `trigram` full-text search, short-query (1–2 char) `LIKE` fallback, and built-in TW/HK/EN photography synonym expansion (such as `觀景窗`/`觀景器`/`EVF`/`viewfinder`, `防手震`/`減震`/`VR`, `阻擋`/`遮擋`/`blocked shot`). Automatically fetches matching English page titles when syncing non-English manuals.
- **Exact Custom Setting & restriction lookup**: Look up Custom Settings directly by code (e.g., `a3`, `d19`, `g4`) or search specifically across caution, warning, and incompatibility rules via `notes`.
- **Nikon webfont icon decoding**: Translates Nikon manual icon glyphs (`z19jaicn1`–`z19jaicn12`, etc.) into readable tokens such as `[MENU]`, `[OK]`, and `[用戶設定選單]`, preserving unmapped glyphs as `[icon:<class>:<char>]` so no information is silently dropped.
- **Machine-readable JSON & Pi Skill ready**: Every command supports `--json` output, and [`skills/nikon-manual/SKILL.md`](skills/nikon-manual/SKILL.md) is included for direct integration with the Pi coding agent.

## Requirements

- Node.js `>=22.5.0` (uses built-in `node:sqlite`, native `fetch`, and `node:test`; only `cheerio` is required at runtime)

## Installation & Build

```bash
git clone https://github.com/jyuny1/nikon-manual-cli.git
cd nikon-manual-cli
npm install
npm run build
```

Run directly or install into your `PATH`:

```bash
# Run directly
node dist/cli.js --help

# Option A: Link globally via npm
npm link
nikon-manual --help

# Option B: Symlink into ~/.local/bin
ln -sfn "$(pwd)/dist/cli.js" ~/.local/bin/nikon-manual
nikon-manual --help
```

### Pi Skill Integration (Optional)

Symlink the bundled skill into your Pi global skills directory:

```bash
ln -sfn "$(pwd)/skills/nikon-manual" ~/.pi/agent/skills/nikon-manual
```

### Type-Checking & Tests

```bash
npm run typecheck
npm test
```

## Command Reference

| Command | Purpose | Key Options |
| --- | --- | --- |
| `sync` | Fetch and index manual pages into local SQLite | `--force`, `--limit <n>`, `--delay-ms <n>`, `--concurrency <n>` |
| `search <query...>` | Full-text search (FTS5 trigram + synonyms + short-term fallback) | `--section <prefix>`, `--limit <n>`, `--json` |
| `setting <code>` | Exact Custom Setting lookup (e.g., `a1`, `a3`, `d19`) | `--model`, `--lang`, `--json` |
| `page <slug-or-url>` | Read full page Markdown or a specific anchor section | `--anchor <id>`, `--json` |
| `toc` | Browse table of contents entries | `--section <prefix>`, `--json` |
| `notes <query...>` | Search cautions, notes, and restriction rules | `--section <prefix>`, `--limit <n>`, `--json` |
| `status` | Show cache path, firmware version, page count, and categories | `--model`, `--lang`, `--json` |

**Global options**: `--model <name>` (default: `z8`), `--lang <code>` (default: `zh-tw`), `--db <path>`, `--json`, `-h, --help`.

## CLI Examples

```bash
# 1. Sync Nikon Z 8 (Traditional Chinese) manual into local SQLite cache
nikon-manual sync --model z8 --lang zh-tw

# 2. Check cache status, firmware version, and category counts
nikon-manual status --model z8 --lang zh-tw

# 3. Search with bilingual Taiwan/HK/EN photography synonyms
nikon-manual search "觀景窗 遮擋" --model z8 --lang zh-tw
nikon-manual search "blocked shot" --model z8 --lang zh-tw
nikon-manual search "VR" --section psm --limit 5 --json

# 4. Look up a Custom Setting directly by code
nikon-manual setting a3 --model z8 --lang zh-tw

# 5. Inspect a full page or a specific section anchor
nikon-manual page csma_focus_tracking_with_lock-on_206.html --model z8 --lang zh-tw
nikon-manual page csma_focus_tracking_with_lock-on_206.html --anchor topic_blocked_shot_af_response

# 6. Search cautions and restriction rules
nikon-manual notes "追蹤對焦" --section csm --limit 15

# 7. Browse table of contents by section prefix (e.g. csma, psm, vrm, sum)
nikon-manual toc --section csma

# 8. Sync and query other models or English manuals
nikon-manual sync --model z6_3 --lang zh-tw
nikon-manual sync --model z8 --lang en
nikon-manual search "Subject detection" --model z8 --lang en --json
```

## Cache Location

Cached SQLite databases are stored outside the repository by default and never committed to Git:

- Default path: `~/.cache/nikon-manual/<model>-<lang>.sqlite` (or `$XDG_CACHE_HOME/nikon-manual/<model>-<lang>.sqlite` when `XDG_CACHE_HOME` is set)
- Override with the `NIKON_MANUAL_CACHE_DIR` environment variable or pass `--db <path>` per command.

## Project Structure

```text
.
├── src/
│   ├── cli.ts        # CLI argument parsing and command formatting
│   ├── sync.ts       # TOC crawling, throttled fetching, bilingual title alignment
│   ├── parser.ts     # Nikon manual HTML-to-Markdown, anchor & restriction extraction
│   ├── db.ts         # SQLite schema, FTS5 trigram index, and query engine
│   ├── icons.ts      # Nikon webfont icon glyph map
│   ├── synonyms.ts   # TW/HK/EN photography synonym expansion
│   ├── types.ts      # Shared TypeScript interfaces
│   └── test/         # node:test unit tests
├── skills/
│   └── nikon-manual/
│       └── SKILL.md  # Pi coding agent skill definition
├── LICENSE
├── README.md
└── README_en.md
```

## Nikon Copyright Notice

All Nikon camera manual text, diagrams, layouts, and HTML content remain the copyright of Nikon Corporation. This tool fetches pages solely for local personal caching and offline reference; no downloaded Nikon manual content or SQLite cache files are included in or committed to this repository.

## License

This project's source code is licensed under the [MIT License](LICENSE).
