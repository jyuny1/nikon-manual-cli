# nikon-manual-cli

A standalone TypeScript CLI and Pi Skill that caches Nikon online reference manuals locally into SQLite (`node:sqlite` + FTS5 trigram) for fast offline search, Custom Setting lookup, icon decoding, and restriction-note inspection.

## Requirements

- Node.js `>=22.5.0` (uses built-in `node:sqlite`, `fetch`, and `node:test`; target runtime: Node.js `>=22.5.0`)

## Installation & Build

```bash
npm install
npm run build
```

Run directly or link globally:

```bash
node dist/cli.js --help
# or install binary into PATH
npm link
nikon-manual --help
```

Run type-checking and tests:

```bash
npm run typecheck
npm test
```

## CLI Examples

```bash
# 1. Sync Nikon Z 8 (Traditional Chinese) manual into local SQLite cache
nikon-manual sync --model z8 --lang zh-tw

# 2. Check cache status and firmware version
nikon-manual status --model z8 --lang zh-tw

# 3. Search with bilingual Taiwan/HK/EN photography synonyms
nikon-manual search "觀景窗 遮擋" --model z8 --lang zh-tw
nikon-manual search "VR" --section psm --limit 5 --json

# 4. Look up a Custom Setting directly by code
nikon-manual setting a3 --model z8 --lang zh-tw

# 5. Inspect a full page or a specific section anchor
nikon-manual page csma_a3.html --anchor blocked-shot

# 6. Search cautions and restriction rules
nikon-manual notes "連拍" --section csm --limit 15

# 7. Browse table of contents by section prefix
nikon-manual toc --section csma
```

## Cache Location

By default, cached SQLite databases are stored outside the repository at:

- `~/.cache/nikon-manual/<model>-<lang>.sqlite` (or `$XDG_CACHE_HOME/nikon-manual/<model>-<lang>.sqlite`)
- Override the cache directory with `NIKON_MANUAL_CACHE_DIR` or specify an explicit file with `--db <path>`.

## Nikon Copyright Notice

All Nikon camera manual text, diagrams, and HTML content remain the copyright of Nikon Corporation. This tool fetches pages solely for local personal caching and offline reference; downloaded HTML and SQLite cache files are never committed to Git.
