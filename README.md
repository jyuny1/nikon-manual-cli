# nikon-manual-cli

**繁體中文** | [English](README_en.md)

將 Nikon 官方線上參考指南（`onlinemanual.nikonimglib.com`）同步至本機 SQLite（`node:sqlite` + FTS5 trigram）的獨立 TypeScript CLI 工具與 Pi Skill，提供快速離線全文檢索、用戶設定（Custom Settings）代碼精準查詢、專屬字型圖示解碼，以及注意／限制條件檢索。

## 主要功能

- **本機離線快取與多機型／多語系隔離**：依 `--model` 與 `--lang` 分別建立本機 SQLite 快取（支援如 `z8`、`z9`、`z6_3`、`zf` 與 `zh-tw`、`en` 等機型語系），同步時支援 `ETag`／`Last-Modified` 條件式更新與並行請求節流。
- **中英雙語與台港攝影同義詞檢索**：結合 SQLite FTS5 `trigram` 全文檢索、1–2 字短詞 `LIKE` 回退與內建攝影同義詞展開（例如 `觀景窗`／`觀景器`／`EVF`、`防手震`／`減震`／`VR`、`阻擋`／`遮擋`／`blocked shot`），同步非英文手冊時亦自動對照擷取英文標題輔助雙語查詢。
- **用戶設定與限制條目精準查詢**：可用代碼（如 `a3`、`d19`、`g4`）直接查詢用戶設定說明頁，或以 `notes` 指令專門篩選注意事項、警告與功能互斥限制。
- **Nikon 專屬字型圖示解碼**：自動將說明書 HTML 內的專用 webfont 字元（如 `z19jaicn1`–`z19jaicn12` 等）轉譯為可讀標記（如 `[MENU]`、`[OK]`、`[用戶設定選單]`），未收錄字元則保留 `[icon:<class>:<char>]` 避免資訊遺失。
- **結構化輸出與 Pi Skill 整合**：所有查詢指令均支援 `--json` 輸出，並隨附 [`skills/nikon-manual/SKILL.md`](skills/nikon-manual/SKILL.md) 供 Pi coding agent 直接呼叫。

## 系統需求

- Node.js `>=22.5.0`（使用內建 `node:sqlite`、原生 `fetch` 與 `node:test`，執行時期僅相依 `cheerio`）

## 安裝與建置

```bash
git clone https://github.com/jyuny1/nikon-manual-cli.git
cd nikon-manual-cli
npm install
npm run build
```

建置完成後，可直接執行或安裝至 `PATH`：

```bash
# 直接執行
node dist/cli.js --help

# 方式 A：使用 npm link 全域連結
npm link
nikon-manual --help

# 方式 B：建立符號連結至 ~/.local/bin
ln -sfn "$(pwd)/dist/cli.js" ~/.local/bin/nikon-manual
nikon-manual --help
```

### 整合至 Pi Skill（選用）

將內附 Skill 目錄連結至 Pi 的全域 skills 目錄：

```bash
ln -sfn "$(pwd)/skills/nikon-manual" ~/.pi/agent/skills/nikon-manual
```

### 型別檢查與測試

```bash
npm run typecheck
npm test
```

## 指令一覽

| 指令 | 用途 | 常用選項 |
| --- | --- | --- |
| `sync` | 抓取並建立本機 SQLite 說明書索引 | `--force`, `--limit <n>`, `--delay-ms <n>`, `--concurrency <n>` |
| `search <query...>` | 全文檢索（FTS5 trigram + 同義詞展開 + 短詞回退） | `--section <prefix>`, `--limit <n>`, `--json` |
| `setting <code>` | 依代碼精準查詢用戶設定（例如 `a1`、`a3`、`d19`） | `--model`, `--lang`, `--json` |
| `page <slug-or-url>` | 檢視整頁 Markdown 或指定錨點段落 | `--anchor <id>`, `--json` |
| `toc` | 瀏覽目錄結構 | `--section <prefix>`, `--json` |
| `notes <query...>` | 檢索注意事項、警告與功能限制條目 | `--section <prefix>`, `--limit <n>`, `--json` |
| `status` | 檢視快取路徑、韌體版本、頁數與分類統計 | `--model`, `--lang`, `--json` |

**全域選項**：`--model <name>`（預設 `z8`）、`--lang <code>`（預設 `zh-tw`）、`--db <path>`、`--json`、`-h, --help`。

## 使用範例

```bash
# 1. 同步 Nikon Z 8 繁體中文參考指南至本機 SQLite
nikon-manual sync --model z8 --lang zh-tw

# 2. 查看快取狀態、韌體版本與各分類頁數
nikon-manual status --model z8 --lang zh-tw

# 3. 以台港／中英攝影同義詞全文搜尋
nikon-manual search "觀景窗 遮擋" --model z8 --lang zh-tw
nikon-manual search "blocked shot" --model z8 --lang zh-tw
nikon-manual search "VR" --section psm --limit 5 --json

# 4. 依用戶設定代碼直接查詢
nikon-manual setting a3 --model z8 --lang zh-tw

# 5. 閱讀指定頁面或單一章節錨點
nikon-manual page csma_focus_tracking_with_lock-on_206.html --model z8 --lang zh-tw
nikon-manual page csma_focus_tracking_with_lock-on_206.html --anchor topic_blocked_shot_af_response

# 6. 專查注意事項與功能限制條目
nikon-manual notes "追蹤對焦" --section csm --limit 15

# 7. 依分類前綴瀏覽目錄（如 csma、psm、vrm、sum）
nikon-manual toc --section csma

# 8. 同步並查詢其他機型或英文版說明書
nikon-manual sync --model z6_3 --lang zh-tw
nikon-manual sync --model z8 --lang en
nikon-manual search "Subject detection" --model z8 --lang en --json
```

## 快取路徑

本機 SQLite 索引預設存放於專案目錄之外，不會混入 Git 版本控制：

- 預設路徑：`~/.cache/nikon-manual/<model>-<lang>.sqlite`（若已設定 `XDG_CACHE_HOME`，則為 `$XDG_CACHE_HOME/nikon-manual/<model>-<lang>.sqlite`）
- 自訂路徑：可設定環境變數 `NIKON_MANUAL_CACHE_DIR`，或於單次指令加上 `--db <path>` 指定檔案位置。

## 專案結構

```text
.
├── src/
│   ├── cli.ts        # CLI 參數解析與各子指令輸出
│   ├── sync.ts       # 目錄解析、節流下載、雙語標題對照與寫入快取
│   ├── parser.ts     # Nikon 說明書 HTML 轉 Markdown、章節錨點與注意條目擷取
│   ├── db.ts         # SQLite schema、FTS5 trigram 與查詢邏輯
│   ├── icons.ts      # Nikon 專用 webfont 圖示字元對應表
│   ├── synonyms.ts   # 台港／中英攝影術語同義詞展開
│   ├── types.ts      # 共用型別定義
│   └── test/         # node:test 單元測試
├── skills/
│   └── nikon-manual/
│       └── SKILL.md  # Pi coding agent Skill 定義
├── LICENSE
├── README.md
└── README_en.md
```

## Nikon 版權聲明

所有 Nikon 相機說明書文字、插圖、版面與 HTML 內容之著作權皆歸 Nikon Corporation 所有。本工具僅用於使用者本機個人快取與離線檢索；本儲存庫不收錄、亦不散佈任何下載自 Nikon 網站的說明書檔案或 SQLite 快取資料。

## 授權條款

本專案程式碼以 [MIT License](LICENSE) 授權釋出。
