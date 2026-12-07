---
name: nikon-manual
description: Search, inspect, and verify Nikon camera manual settings, restrictions, and menu paths from a local SQLite cache using the nikon-manual CLI.
---

# Nikon Manual Skill

Use the `nikon-manual` CLI to look up Nikon camera manual pages, Custom Settings (`a1`–`g19`), menu paths, and restriction/caution notes from a local SQLite index.

## When to Use

- Answering questions about Nikon camera menus, Custom Settings codes (`a1`, `d19`, `g4`), or button icons.
- Checking feature restrictions, incompatibilities, or caution notes (`無法`, `不能`, `僅`, `請勿`, `blocked shot`, `VR`).
- Verifying exact menu navigation paths or firmware-specific behavior for Nikon Z-series bodies (`z8`, `z9`, `z6_3`, `zf`, etc.).

## Sync Prerequisite

Query commands require a local SQLite cache. Check status first or sync when missing:

```bash
nikon-manual status --model z8 --lang zh-tw --json
nikon-manual sync --model z8 --lang zh-tw
```

If a query fails with `Manual index not found. Run: nikon-manual sync --model <model> --lang <lang>`, run the `sync` command before querying.

## Agent Workflow (`--json`)

Always pass `--json` when invoking `nikon-manual` programmatically so output is structured and unambiguous:

1. **Check cache status**
   ```bash
   nikon-manual status --model z8 --lang zh-tw --json
   ```
2. **Look up a known Custom Setting code directly**
   ```bash
   nikon-manual setting a3 --model z8 --lang zh-tw --json
   ```
3. **Search by concept, Taiwan/HK/EN synonym, or short keyword**
   ```bash
   nikon-manual search "觀景窗 遮擋" --model z8 --lang zh-tw --limit 10 --json
   nikon-manual search "EVF" --section csm --json
   ```
4. **Read a specific page or anchor section**
   ```bash
   nikon-manual page csma_a3.html --model z8 --lang zh-tw --json
   nikon-manual page csma_a3.html --anchor blocked-shot --json
   ```
5. **Check cautions and restriction rules**
   ```bash
   nikon-manual notes "連拍" --section csm --limit 15 --json
   ```
6. **Browse table of contents by section prefix**
   ```bash
   nikon-manual toc --section csma --model z8 --lang zh-tw --json
   ```

## Command Quick Reference

| Command | Purpose | Key Flags |
| --- | --- | --- |
| `sync` | Fetch & index manual HTML into SQLite | `--force`, `--limit <n>`, `--delay-ms <n>`, `--concurrency <n>` |
| `search <query...>` | FTS5 trigram + synonym + LIKE search | `--section <prefix>`, `--limit <n>`, `--json` |
| `setting <code>` | Exact Custom Setting lookup (`a1`, `d19`) | `--model`, `--lang`, `--json` |
| `page <slug-or-url>` | Read full Markdown or one section | `--anchor <id>`, `--json` |
| `toc` | List table of contents entries | `--section <prefix>`, `--json` |
| `notes <query...>` | Search cautions, notes, and restrictions | `--section <prefix>`, `--limit <n>`, `--json` |
| `status` | Show firmware version, counts, cache path | `--model`, `--lang`, `--json` |

## Multi-Model & Multi-Language Usage

Specify `--model` and `--lang` on any command to keep separate per-model/per-language caches in `~/.cache/nikon-manual/<model>-<lang>.sqlite`:

```bash
nikon-manual sync --model z6_3 --lang zh-tw
nikon-manual sync --model z8 --lang en
nikon-manual search "Subject detection" --model z8 --lang en --json
```
