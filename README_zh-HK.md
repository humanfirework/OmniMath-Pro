[简体中文](README.md) | **繁體中文** | [English](README_en-US.md)

<!-- markdownlint-disable -->

<div align="center">

<img src="./public/icon.svg" width="96" alt="OmniMath Pro">

# OmniMath Pro

**一行一條、輸入即算的本機數學工作台**<br>
從草稿欄的一條式子出發，畫圖、求解、看步驟、做統計——離線可用，資料留在本機

[下載安裝](https://github.com/humanfirework/OmniMath-Pro/releases/latest) · [問題回報](https://github.com/humanfirework/OmniMath-Pro/issues)

[![Release](https://img.shields.io/github/v/release/humanfirework/OmniMath-Pro)](https://github.com/humanfirework/OmniMath-Pro/releases/latest)
[![License](https://img.shields.io/github/license/humanfirework/OmniMath-Pro)](LICENSE)
[![Build](https://img.shields.io/github/actions/workflow/status/humanfirework/OmniMath-Pro/release.yml?logo=github&label=release%20build)](https://github.com/humanfirework/OmniMath-Pro/actions)
<br>
![Tauri](https://img.shields.io/badge/Tauri-v2-%2324C8D8?logo=tauri)
![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-blue?logo=react)
![Rust](https://img.shields.io/badge/Rust-stable-%23000000?logo=rust)

</div>

<!-- markdownlint-restore -->

---

## 預覽

> 以下畫面均為目前版本在淺色紙面主題下的真實運行截圖（1600×1000）。

### 48 秒宣傳片

[![觀看 OmniMath Pro 宣傳片](./assets/promo-cover.jpg)](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-16x9.mp4)

[▶ 橫版 16:9](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-16x9.mp4) · [▶ 直版 9:16（手機）](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-9x16.mp4)

### 啟動與起始頁

| 啟動畫面 | 開始一張空白工作表 |
| :---: | :---: |
| ![啟動畫面](./assets/screenshots/studio/splash-light.png) | ![起始頁](./assets/screenshots/studio/start-light.png) |

啟動畫面與工作台共用同一張「紙」，淡出後直接進入自帶範例的工作台；新增工作表後是一張乾淨的起始頁，上面只放幾行可以立刻點開的例子。

### 工作台

| 淺色 · 紙面 | 深色 · 暖墨 |
| :---: | :---: |
| ![工作台淺色](./assets/screenshots/studio/workbench-light.png) | ![工作台深色](./assets/screenshots/studio/workbench-dark.png) |

左邊是草稿欄，一行一條；右邊是工具舞台。頂欄中間是工具切換（繪圖 / 3D / 求解 / 矩陣 / 統計 / 白板 / 更多），右側是助手、主題與設定。

### 繪圖與計算

| 2D 函數繪圖 | 3D 曲面繪圖 |
| :---: | :---: |
| ![2D 函數繪圖](./assets/screenshots/features/plot2d.png) | ![3D 曲面繪圖](./assets/screenshots/features/plot3d.png) |

`tan(x)` 在漸近線處斷筆；`plot3d(sin(x)·cos(y))` 預設落在 ±5 的定義域上，鏡頭自動取景。

| 方程求解 | 線性代數 |
| :---: | :---: |
| ![方程求解](./assets/screenshots/features/solver.png) | ![線性代數](./assets/screenshots/features/linear-algebra.png) |

### 機率統計與白板

| 描述統計 | 機率分佈 |
| :---: | :---: |
| ![描述統計](./assets/screenshots/features/stats.png) | ![機率分佈](./assets/screenshots/features/distribution.png) |

| 白板 |
| :---: |
| ![白板](./assets/screenshots/features/whiteboard.png) |

---

## 為何是 OmniMath Pro？

普通計算機只能算數，專業數學軟件又過於笨重。OmniMath Pro 取其中間路線：

- **輸入即所得** — 草稿欄一行一條，輸入完就算；含 `x` 的式子自動成圖，結果以 LaTeX 排在行下
- **看得到過程** — 求導、積分、極限、解方程都附分步過程，結果帶「精確 / 數值近似 / 已覆核」來源徽章
- **畫得準** — 自適應取樣與斷點偵測：漸近線處斷筆、定義域邊緣畫到邊、座標範圍按曲線實際分佈取
- **同一個引擎** — 數值、符號、繪圖共用同一套求值實例，同一條式子在任何面板答案一致
- **本機優先** — 基於 Tauri 的桌面應用，全部計算在本機完成；不登入、不連網也能用完整功能
- **耐看的介面** — 紙感淺色 / 暖墨深色兩套主題，去掉裝飾性漸變與發光，長時間使用也不累眼

---

## 核心功能

### 草稿欄：一行一條，輸入即算

- 一行一條語句；`plot(...)`、`plot3d(...)` 或任何含 `x` 的式子自動成圖
- 結果以 KaTeX 排版；求解、求導、積分可展開**分步過程**
- 結果帶**來源徽章**（精確 / 數值近似 / 已覆核），懸停可見完整陳述
- 行首色點即圖形標記：圓點是 2D 曲線、方點是 3D 曲面，點擊顯示或隱藏
- 鍵盤優先：`Enter` 在下方新增一行，`Shift + Enter` 換行，`Ctrl/Cmd + Enter` 明確運行並記入歷史，行首/行尾 `↑` `↓` 跨行，空行 `Backspace` 刪行
- 草稿可匯出 Markdown / CSV；內建「微積分初探」「方程與矩陣」等範例文件，隨時可從「新增工作表」重新進入

### 2D / 3D 繪圖

- 直角座標、極座標與參數方程；多條曲線預設疊加，可切換分面對比
- 自適應取樣：曲線彎曲處自動加密，平緩處保持稀疏
- **漸近線處理**：`tan(x)`、`1/x`、`sec(x)` 一類函數在極點處斷筆，不再畫出貫穿畫布的豎線
- **定義域邊緣**：`sqrt(1-x^2)`、`ln(x)`、`sin(x)/x` 畫到邊緣或可去奇點旁，不會停在中途
- **智慧縱軸範圍**：按 x 跨度取分位數，極點旁的巨大值不再把 y 軸撐開（`tan(x)` 單獨繪製時約 ±8）
- 參數滑桿：式子裡的字母參數（如 `a*x^2 + b` 中的 `a`、`b`）自動產生滑桿，拖動即時重繪
- 自動交點：一鍵計算可見曲線兩兩交點並在圖上標註
- **3D 曲面**：`plot3d(expr)` 與 3D 面板共用 ±5 預設定義域，也可寫 `plot3d(expr, a, b)` 明確指定；鏡頭按曲面範圍自動取景，z 軸尺度跟隨資料
- 3D 外觀：線框 / 網格 / 座標軸 / 自動旋轉開關，高度配色或單色，等軸測 / 俯視 / 正視 / 側視預設
- 滾輪縮放、拖曳平移、懸停讀數、框選放大、放大到獨立視窗；匯出 PNG / SVG / CSV，複製 LaTeX

### 計算與符號運算

- **mathjs** 數值引擎 + **Algebrite** 符號引擎；`log` 以 10 為底，與教科書一致
- 變數、函數、矩陣、複數、微積分、方程求解、方程組
- 三種輸入風格：簡潔模式 / Python 風格 / MATLAB 風格（右下角一鍵切換）
- 變數面板即時查看與管理目前計算狀態

### 求解器

- 方程 / 方程組 / 求導 / 積分 / 極限
- **分步展示**：求導步驟標註所用法則，線性方程組逐步消元與回代，積分輸出中間變換
- 結果可一鍵傳送到 2D 繪圖繼續視覺化

### 線性代數

- 矩陣輸入、編輯與貼上解析（支援 MATLAB / CSV / TSV 格式）
- 行列式、逆矩陣、秩、特徵值、高斯消元、LU / QR 分解
- 線性方程組求解，自動判斷唯一解 / 無解 / 無窮解

### 機率統計

- **描述統計**：貼上或匯入資料（空格 / 逗號 / 換行 / 定位字元分隔），給出平均值、中位數、標準差、分位數、信賴區間、偏度峰度等完整結果，附資料預覽表
- **機率分佈**：常見分佈的 PDF / CDF / 分位數 / 隨機數，互動式探索器可拖動滑桿即時重繪
- **分佈擬合**：多候選分佈 MLE 擬合，按 AIC / BIC 排序對比，直方圖疊加各分佈曲線
- **假設檢定**：t 檢定、卡方擬合優度
- **迴歸分析**：最小平方線性迴歸與散點圖
- 圖表統一跟隨紙面 / 深色主題配色，可平移、縮放、雙擊還原；可一鍵彈出為「獨立 Figure」視窗

### 白板（BETA）

- 鋼筆、橡皮擦、套索多選，圓形 / 矩形 / 三角形 / 直線等形狀工具，物件可選取、拖動
- 支援復原 / 重做、點陣 / 方格 / 空白背景、縮放與 PNG 匯出
- 工具列的「識別」開關可把草圖識別為乾淨的圓、矩形、三角形與直線

### 更多（頂欄右側「更多」選單）

- **控制（Control）**：傳遞函數、方塊圖與穩定性分析
- **藍圖（Blueprint）**：節點式工作流，把計算連成圖，節點之間即時傳值
- **腳本（Script）**：經典三欄編輯器（草稿 + 結果 + 變數/面板），適合逐行運行、對照歷史結果
- **經典介面（Classic）**：舊版三欄工作台（`/classic`），功能與新版一致

### 助手（可選）

助手是**動作層**，不是聊天框：它把內容直接寫進草稿。

- 畫 2D 曲線 / 3D 曲面、精確計算、解方程、求導、解線性方程組 —— 都以草稿裡的新行呈現，結果與你自己輸入的完全一致
- 較長的講解可以整理成筆記儲存
- 回答基於工具的真實回傳值，不編造數值與步驟
- 使用 OpenAI 相容介面，在「助手設定」裡填寫 API 位址、模型與金鑰，設定只儲存在本機；不設定就不連網

### 浮動計算機

- `Ctrl/Cmd + Shift + C` 快速叫出
- 基礎計算、科學計算、程式員模式、線性代數、單位換算五種模式
- 便籤面板與歷史回填，可拖曳、可固定

### 介面與體驗

- **紙感介面**：暖白紙 / 暖墨兩套令牌，去掉裝飾性強調色；2D 畫布、統計圖表、白板與面板用同一套底色
- **啟動畫面**：與工作台同一張「紙」，淡出無跳變，點擊任意位置可略過
- **向量花瓣標誌**：一套從同一個 SVG 來源產生的全平台圖示（Windows / macOS / Linux / Web / 行動端），小尺寸下依然清晰
- 深色 / 淺色主題一鍵切換；中英文介面一鍵切換
- 命令面板 `Ctrl/Cmd + Shift + P`
- **經典介面**：舊版三欄工作台保留在「經典介面」入口（`/classic`）
- 自託管字型（Inter / Noto Sans SC / STIX Two Math），完全離線可用
- 支援 `prefers-reduced-motion`

---

## 下載安裝

前往 [Releases](https://github.com/humanfirework/OmniMath-Pro/releases/latest) 頁面，選擇對應平台安裝檔：

| 平台 | 安裝檔 |
|---|---|
| Windows | `OmniMath-Pro_xxx_x64-setup.exe` / `OmniMath-Pro_xxx_x64_en-US.msi` |
| Linux | `OmniMath-Pro_xxx_amd64.deb` / `.rpm` / `.AppImage` |
| macOS（Apple Silicon / Intel） | 建置設定已包含；若目前 Release 未附 `.dmg`，可按下方「本機建置」在 macOS 上自行打包 |

> 檔案名稱中的 `xxx` 為版本號。每個 Release 同時附 `SHA256SUMS`，下載後可用於校驗檔案完整性。

---

## 私隱與離線

- 計算、繪圖、統計、白板全部在本機完成，不上傳任何資料
- 文件、設定與主題儲存在本機（WebView 的 `localStorage`），清除應用程式資料即可重設
- 只有在你主動設定並呼叫「助手」時，才會向你填寫的 OpenAI 相容介面發起請求

---

## 技術堆疊

| 層級 | 技術 |
|---|---|
| 前端框架 | Next.js 16（靜態匯出）、React 19、TypeScript 5 |
| 樣式與元件 | Tailwind CSS v4、shadcn/ui、Framer Motion |
| 狀態管理 | Zustand |
| 計算引擎 | mathjs（數值）+ Algebrite（符號），單一共用實例 |
| 公式排版 | KaTeX |
| 3D 渲染 | Three.js、react-three-fiber |
| 2D / 統計圖表 | 自研 Canvas 渲染（自適應取樣、斷點偵測、主題墨色） |
| 節點圖 | 自研 Canvas + SVG 節點引擎 |
| 桌面外殼 | Tauri 2（Rust + wry / WebView2 / WebKitGTK） |
| 打包 | Tauri bundler（.msi / .exe / .dmg / .deb / .rpm / .AppImage） |
| 圖示 | 單一 SVG 來源 → `scripts/make-icons.mjs`（sharp）→ 全部尺寸與平台圖示 |

---

## 專案結構

```
OmniMath-Pro/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── page.tsx            # 工作台（/）
│   │   ├── classic/            # 經典介面（/classic）
│   │   └── studio.css          # 工作台紙感令牌與語意類別
│   ├── components/
│   │   ├── studio/             # 工作台外殼：頂欄、草稿欄、工具舞台、狀態列、助手抽屜
│   │   ├── workbench/          # 各領域「器官」：繪圖、求解、線代、統計、白板、藍圖…
│   │   ├── BrandMark.tsx       # 向量花瓣標誌（隨文字顏色變化）
│   │   └── ui/                 # shadcn/ui 元件庫
│   └── lib/
│       ├── engine/             # 共用求值實例、編譯、求值、符號運算
│       ├── model/              # 文件編譯與行分類
│       ├── plots/              # 2D/3D 取樣、斷點偵測、智慧範圍、鏡頭取景
│       ├── probability/        # 分佈、擬合、檢定與統計圖表繪製
│       ├── run/                # 運行結果 → 工作台狀態的唯一對映
│       ├── assistant/          # 助手：工具定義、一輪對話、會話儲存
│       ├── store/              # Zustand 狀態（含持久化）
│       └── i18n/               # 中英文翻譯字典
├── src-tauri/                  # Tauri 桌面外殼（Rust）與全平台圖示
├── public/                     # 向量圖示、啟動資源、自託管字型
├── assets/screenshots/         # README 截圖（由腳本產生）
├── scripts/
│   ├── make-icons.mjs          # 從 SVG 產生 favicon / PWA / 桌面圖示
│   └── capture-screenshots.mjs # Playwright 實機截圖（供 README 使用）
└── .github/workflows/          # CI 與多平台自動發佈
```

---

## 開發環境

### 前置依賴

- [Node.js](https://nodejs.org/) 24（或 [bun](https://bun.sh/)）
- [Rust](https://rustup.rs/) stable

#### Linux 額外依賴

```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libgtk-3-dev
```

#### Windows

- [Microsoft Visual C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)（Win11 已內建）

#### macOS

- Xcode Command Line Tools：`xcode-select --install`

### 本機開發

```bash
npm install          # 安裝依賴

npm run dev          # 純 Web 開發（瀏覽器存取 http://localhost:3000）
npm run tauri:dev    # Tauri 桌面開發模式（自動開啟桌面視窗）
```

### 建置桌面安裝檔（目前平台）

```bash
npm run build          # 靜態匯出到 ./out/
npm run tauri:build    # 產物位於 src-tauri/target/release/bundle/
```

### 重新產生圖示 / README 截圖

```bash
node scripts/make-icons.mjs
npx tauri icon public/icon.svg -o src-tauri/icons

npm run build
node scripts/capture-screenshots.mjs   # 需要本機 Edge/Chrome（Playwright channel）
```

---

## 自動發佈

推送 `v*` 標籤會觸發 GitHub Actions：先跑型別檢查、Lint 與單元測試，全部通過後在 Windows、macOS（Intel + Apple Silicon）、Linux 上建置並發佈到 Release。

```bash
git tag v0.2.2
git push origin v0.2.2
```

詳見 [`.github/workflows/release.yml`](.github/workflows/release.yml)。

---

## 常用指令

| 指令 | 作用 |
|---|---|
| `npm run dev` | 啟動 Next.js 開發伺服器 |
| `npm run build` | 靜態匯出到 `out/` |
| `npm run lint` | 執行 ESLint 程式碼檢查 |
| `npx tsc --noEmit` | 型別檢查 |
| `npx vitest run` | 單元測試（90+ 測試檔，1400+ 案例） |
| `npm run tauri:dev` | Tauri 桌面開發模式 |
| `npm run tauri:build` | 建置目前平台桌面安裝檔 |

---

## 已知限制

- 白板仍標記為 BETA，手寫識別對潦草筆跡的容錯有限
- 助手需要自備 OpenAI 相容介面，不內建任何線上模型
- 網頁版（`next dev` / 靜態匯出）可用全部核心功能；安裝檔體驗以 Tauri 桌面版為準

---

## 授權

[MIT](LICENSE)