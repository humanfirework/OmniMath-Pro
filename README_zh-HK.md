> [简体中文](README.md) | **繁體中文** | [English](README_en-US.md)

<!-- markdownlint-disable -->

<div align="center">

<img src="./public/logo.png" width="120" alt="OmniMath Pro Logo">

# OmniMath Pro

一款 **一行一條、輸入即算的數學工作台**<br>
基於 Tauri 2 + Next.js 16 + React 19 構建

[回報問題](https://github.com/humanfirework/OmniMath-Pro/issues) · [下載](https://github.com/humanfirework/OmniMath-Pro/releases)

[![Release](https://img.shields.io/github/v/release/humanfirework/OmniMath-Pro)](https://github.com/humanfirework/OmniMath-Pro/releases/latest)
[![License](https://img.shields.io/github/license/humanfirework/OmniMath-Pro)](LICENSE)
[![Build](https://img.shields.io/github/actions/workflow/status/humanfirework/OmniMath-Pro/release.yml?logo=github&label=release%20build)](https://github.com/humanfirework/OmniMath-Pro/actions)
<br>
![Tauri](https://img.shields.io/badge/Tauri-v2-%2324C8D8?logo=tauri)
![React](https://img.shields.io/badge/React-19-blue?logo=react)
![Rust](https://img.shields.io/badge/Rust-2021-%23000000?logo=rust)

</div>

<!-- markdownlint-restore -->

---

## 預覽

### 工作台（V0.2.0）

草稿欄一行一條，輸入即算；含 x 的表達式自動成圖，結果以 LaTeX 排在行下。

![工作台](./public/screenshots/studio/workbench-light.png)

### 啟動畫面

![啟動畫面](./public/screenshots/studio/splash-light.png)

### 2D / 3D 繪圖

| 2D 函數繪圖 | 3D 曲面繪圖 |
| :---: | :---: |
| ![2D 函數繪圖](./public/screenshots/features/plot2d.png) | ![3D 曲面繪圖](./public/screenshots/features/plot3d.png) |

### 線性代數 · 求解器 · 藍圖

| 線性代數 | 求解器 | 節點式藍圖 |
| :---: | :---: | :---: |
| ![線性代數](./public/screenshots/features/linear-algebra.png) | ![求解器](./public/screenshots/features/solver.png) | ![藍圖](./public/screenshots/features/pipeline.png) |

---

## 為什麼是 OmniMath Pro？

普通計算器功能有限，專業數學軟件又過於笨重。OmniMath Pro 取其中間態：

- **啟動快、離線用** — 基於 Tauri 的本地桌面應用，核心功能無需網絡
- **輸入即所得** — 草稿欄一行一條，敲完就算、含 x 即畫，結果直接排在表達式下方
- **畫得準** — 自適應採樣與斷點檢測：漸近線處斷筆、定義域邊緣畫到邊、坐標範圍按曲線實際分布取
- **一個引擎** — 數值、符號、繪圖共用同一套求值實例，同一個表達式在任何地方答案一致
- **深度可定制** — 主題、佈局、面板顯隱、快捷鍵均可記憶

---

## 核心功能

### 草稿欄

- 一行一條語句，輸入即算；`plot(...)`、`plot3d(...)` 或任何含 `x` 的表達式自動成圖
- 結果以 KaTeX 排版；求解、求導、積分可展開**分步過程**
- 結果帶**來源徽章**（精確 / 數值近似 / 已覆核），懸停可見完整陳述
- 行首色點即曲線：圓點是 2D 曲線、方點是 3D 曲面，點擊顯隱
- 鍵盤：`Enter` 在下方新建一行，`Shift + Enter` 換行，`Ctrl/Cmd + Enter` 顯式運行並記入歷史，行首/行尾 `↑` `↓` 跨行，空行 `Backspace` 刪行

### 2D / 3D 繪圖

- 直角坐標、極坐標與參數方程；多曲線預設疊加，可切換分面對比
- 自適應採樣：曲線彎曲處自動加密，平緩處保持稀疏
- **漸近線處理**：`tan(x)`、`1/x`、`sec(x)` 一類函數在極點處斷筆，不再畫出貫穿畫布的豎線
- **定義域邊緣**：`sqrt(1-x^2)`、`ln(x)`、`sin(x)/x` 畫到邊緣或可去奇點旁，不停在半路
- **智能坐標範圍**：按 x 跨度取分位數，極點旁的巨值不再把 y 軸撐開（`tan(x)` 單獨繪製時範圍約 ±8）
- 參數滑塊：表達式裏的字母參數（如 `a*x^2 + b` 中的 `a`、`b`）自動生成滑塊，拖動實時重繪
- 自動交點：一鍵計算可見曲線兩兩交點並在圖上標註
- 3D 曲面：相機按曲面範圍**自動取景**，z 軸尺度跟隨數據；線框 / 網格 / 坐標軸 / 自動旋轉開關，高度配色或單色，等軸測 / 俯視 / 正視 / 側視預設
- 滾輪縮放、拖拽平移、懸停讀數、框選放大；導出 PNG / SVG / CSV，複製 LaTeX

### 計算與符號運算

- **mathjs** 數值引擎 + **Algebrite** 符號引擎；`log` 以 10 為底，與教科書一致
- 變量、函數、矩陣、複數、微積分、方程求解、方程組
- 多種輸入風格：簡潔模式 / Python 風格 / MATLAB 風格
- 變量面板實時查看與管理計算狀態

### 線性代數

- 矩陣輸入、編輯與貼上解析（支援 MATLAB / CSV / TSV 格式）
- 高斯消元、LU / QR 分解、特徵值計算
- 線性方程組求解，自動判斷唯一解 / 無解 / 無窮解

### 求解器

- 方程 / 方程組 / 求導 / 積分 / 極限
- **分步展示**：求導步驟標註所用法則，線性方程組逐步消元與回代，積分輸出中間變換
- 結果可一鍵發送到 2D 繪圖繼續可視化

### 統計 · 控制理論 · 白板 · 藍圖

- **概率統計**：數據、分布、擬合，結果用表格呈現
- **控制理論**：傳遞函數、方框圖與穩定性分析
- **手寫白板**：筆刷、橡皮、套圈多選，可選中、可拖動，支援撤銷
- **節點式藍圖**：把計算連成圖，節點之間實時傳值

### 助手

助手是**動作層**，不是聊天框：它把內容直接寫進草稿。

- 畫 2D 曲線 / 3D 曲面、精確計算、解方程、求導、解線性方程組 —— 都以草稿裏的新行呈現，結果與你自己輸入的完全一致
- 較長的講解可以整理成筆記保存
- 回答基於工具的真實返回值，不編造數值與步驟
- 使用 OpenAI 兼容接口，在「助手設置」裏填寫 API 地址、模型與密鑰，保存在本機

### 浮動計算器

- `Ctrl/Cmd + Shift + C` 快速調出
- 基礎計算、科學計算、程式設計師模式、線性代數、單位換算五種模式
- 便簽面板與歷史回填，可拖拽、可固定

### 界面與體驗

- **紙感界面**：暖白紙 / 暖墨兩套令牌，去掉裝飾性強調色；2D 畫布、分面圖與白板與面板同一套底色
- **啟動畫面**：與工作台同一張「紙」，淡出無跳變，點擊任意位置可跳過
- **深色 / 淺色主題**一鍵切換；**中英文界面**一鍵切換
- 命令面板 `Ctrl/Cmd + Shift + P`
- **經典界面**：舊版三欄工作台保留在「經典界面」入口，所有能力不丟
- 自託管字體（Inter / Noto Sans SC / STIX Two Math），完全離線可用
- 支援 `prefers-reduced-motion`

---

## 下載安裝

前往 [Releases](https://github.com/humanfirework/OmniMath-Pro/releases) 頁面，選擇對應平台安裝包：

| 平台 | 推薦安裝包 |
|---|---|
| Windows | `OmniMath-Pro_xxx_x64-setup.exe` / `.msi` |
| macOS (Apple Silicon / M 系列) | `OmniMath-Pro_xxx_aarch64.dmg` |
| macOS (Intel) | `OmniMath-Pro_xxx_x64.dmg` |
| Linux | `OmniMath-Pro_xxx_amd64.deb` / `.AppImage` |

> 文件名中的 `xxx` 為版本號，請下載與你的系統架構匹配的版本。

---

## 技術棧

| 層級 | 技術 |
|---|---|
| 前端框架 | Next.js 16（靜態導出）、React 19、TypeScript 5 |
| 樣式與組件 | Tailwind CSS v4、shadcn/ui、Framer Motion |
| 狀態管理 | Zustand |
| 計算引擎 | mathjs（數值）+ Algebrite（符號），單一共享實例 |
| 公式渲染 | KaTeX |
| 3D 渲染 | Three.js、react-three-fiber |
| 節點圖 | 自研 Canvas + SVG 節點引擎 |
| 桌面殼 | Tauri 2（Rust + wry/WebKit） |
| 打包 | Tauri bundler（.msi / .exe / .dmg / .deb / .AppImage） |

---

## 項目結構

```
omnimath-pro/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── page.tsx            # 工作台（/）
│   │   ├── classic/            # 經典界面（/classic）
│   │   └── studio.css          # 工作台紙感令牌與語義類
│   ├── components/
│   │   ├── studio/             # 工作台外殼：頂欄、草稿欄、工具舞台、狀態欄、助手抽屜
│   │   ├── workbench/          # 各領域「器官」：繪圖、求解、線代、統計、白板、藍圖…
│   │   └── ui/                 # shadcn/ui 組件庫
│   ├── lib/
│   │   ├── engine/             # 共享求值實例、編譯、求值、符號運算
│   │   ├── model/              # 文檔編譯與行分類
│   │   ├── plots/              # 2D/3D 採樣、斷點檢測、智能範圍、相機取景
│   │   ├── run/                # 運行結果 → 工作台狀態的唯一映射
│   │   ├── assistant/          # 助手：工具定義、一輪對話、會話存儲
│   │   ├── store/              # Zustand 狀態（含持久化）
│   │   └── i18n/               # 中英文翻譯字典
│   └── hooks/                  # 自定義 React Hooks
├── src-tauri/                  # Tauri 桌面殼（Rust）
├── public/                     # 靜態資源（logo、截圖、自託管字體）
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
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)（Win11 已自帶）

#### macOS

- Xcode Command Line Tools：`xcode-select --install`

### 本地開發

```bash
# 安裝依賴
npm install

# 純 Web 開發（瀏覽器訪問 http://localhost:3000）
npm run dev

# Tauri 桌面開發模式（自動打開桌面窗口）
npm run tauri:dev
```

### 構建桌面安裝包（當前平台）

```bash
npm run build          # 靜態導出到 ./out/
npm run tauri:build    # 產物位於 src-tauri/target/release/bundle/
```

---

## 自動發佈

推送 `v*` 標籤會觸發 GitHub Actions：先跑類型檢查、Lint 與單元測試，全部通過後在 Windows、macOS（Intel + Apple Silicon）、Linux 上構建並發佈到 Release。

```bash
git tag v0.2.0
git push origin v0.2.0
```

詳見 [`.github/workflows/release.yml`](.github/workflows/release.yml)。

---

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 啟動 Next.js 開發伺服器 |
| `npm run build` | 靜態導出到 `out/` |
| `npm run lint` | 執行 ESLint 代碼檢查 |
| `npx tsc --noEmit` | 類型檢查 |
| `npx vitest run` | 單元測試 |
| `npm run tauri:dev` | Tauri 桌面開發模式 |
| `npm run tauri:build` | 構建當前平台桌面安裝包 |

---

## 許可證

[MIT](LICENSE)