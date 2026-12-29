**简体中文** | [繁體中文](README_zh-HK.md) | [English](README_en-US.md)

<!-- markdownlint-disable -->

<div align="center">

<img src="./public/icon.svg" width="96" alt="OmniMath Pro">

# OmniMath Pro

**一行一条、输入即算的本地数学工作台**<br>
从草稿栏里的一个式子出发，画图、求解、看步骤、做统计——离线可用，数据留在本机

[下载安装](https://github.com/humanfirework/OmniMath-Pro/releases/latest) · [问题反馈](https://github.com/humanfirework/OmniMath-Pro/issues)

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

## 预览

> 以下画面均为当前版本在浅色纸面主题下的真实运行截图（1600×1000）。

### 48 秒宣传片

[![观看 OmniMath Pro 宣传片](./assets/promo-cover.jpg)](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-16x9.mp4)

[▶ 横版 16:9](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-16x9.mp4) · [▶ 竖版 9:16（手机）](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-9x16.mp4)

### 启动与起始页

| 启动画面 | 开始一张空白工作表 |
| :---: | :---: |
| ![启动画面](./assets/screenshots/studio/splash-light.png) | ![起始页](./assets/screenshots/studio/start-light.png) |

启动画面与工作台共用同一张「纸」，淡出后直接进入自带示例的工作台；新建工作表后是一张干净的起始页，上面只放几行能立刻点开的例子。

### 工作台

| 浅色 · 纸面 | 深色 · 暖墨 |
| :---: | :---: |
| ![工作台浅色](./assets/screenshots/studio/workbench-light.png) | ![工作台深色](./assets/screenshots/studio/workbench-dark.png) |

左边是草稿栏，一行一条；右边是工具舞台。顶栏中间是工具切换（绘图 / 3D / 求解 / 矩阵 / 统计 / 白板 / 更多），右侧是助手、主题与设置。

### 绘图与计算

| 2D 函数绘图 | 3D 曲面绘图 |
| :---: | :---: |
| ![2D 函数绘图](./assets/screenshots/features/plot2d.png) | ![3D 曲面绘图](./assets/screenshots/features/plot3d.png) |

`tan(x)` 在渐近线处断笔；`plot3d(sin(x)·cos(y))` 默认落在 ±5 的定义域上，相机自动取景。

| 方程求解 | 线性代数 |
| :---: | :---: |
| ![方程求解](./assets/screenshots/features/solver.png) | ![线性代数](./assets/screenshots/features/linear-algebra.png) |

### 概率统计与白板

| 描述统计 | 概率分布 |
| :---: | :---: |
| ![描述统计](./assets/screenshots/features/stats.png) | ![概率分布](./assets/screenshots/features/distribution.png) |

| 白板 |
| :---: |
| ![白板](./assets/screenshots/features/whiteboard.png) |

---

## 为什么是 OmniMath Pro？

普通计算器只能算数，专业数学软件又过于笨重。OmniMath Pro 取其中间态：

- **输入即所得** — 草稿栏一行一条，敲完就算；含 `x` 的表达式自动成图，结果以 LaTeX 排在行下
- **看得到过程** — 求导、积分、极限、解方程都带分步过程，结果附「精确 / 数值近似 / 已复核」来源徽章
- **画得准** — 自适应采样与断点检测：渐近线处断笔、定义域边缘画到边、坐标范围按曲线实际分布取
- **一个引擎** — 数值、符号、绘图共用同一套求值实例，同一个表达式在任何面板答案一致
- **本地优先** — 基于 Tauri 的桌面应用，全部计算在本机完成；不登录、不联网也能用完整功能
- **耐看的界面** — 纸感浅色 / 暖墨深色两套主题，去掉装饰性渐变与发光，长时间盯着不累

---

## 核心功能

### 草稿栏：一行一条，输入即算

- 一行一条语句；`plot(...)`、`plot3d(...)` 或任何含 `x` 的表达式自动成图
- 结果以 KaTeX 排版；求解、求导、积分可展开**分步过程**
- 结果带**来源徽章**（精确 / 数值近似 / 已复核），悬停可见完整陈述
- 行首色点即图形标记：圆点是 2D 曲线、方点是 3D 曲面，点击显隐
- 键盘优先：`Enter` 在下方新建一行，`Shift + Enter` 换行，`Ctrl/Cmd + Enter` 显式运行并记入历史，行首/行尾 `↑` `↓` 跨行，空行 `Backspace` 删行
- 起草稿支持导出 Markdown / CSV；内置「微积分初探」「方程与矩阵」等示例文档，随时从「新建工作表」重新进入

### 2D / 3D 绘图

- 直角坐标、极坐标与参数方程；多曲线默认叠加，可切换分面对比
- 自适应采样：曲线弯曲处自动加密，平缓处保持稀疏
- **渐近线处理**：`tan(x)`、`1/x`、`sec(x)` 一类函数在极点处断笔，不再画出贯穿画布的竖线
- **定义域边缘**：`sqrt(1-x^2)`、`ln(x)`、`sin(x)/x` 画到边缘或可去奇点旁，不停在半路
- **智能纵轴范围**：按 x 跨度取分位数，极点旁的巨值不再把 y 轴撑开（`tan(x)` 单独绘制时约 ±8）
- 参数滑块：表达式里的字母参数（如 `a*x^2 + b` 中的 `a`、`b`）自动生成滑块，拖动实时重绘
- 自动交点：一键计算可见曲线两两交点并在图上标注
- **3D 曲面**：`plot3d(expr)` 与 3D 面板共用 ±5 默认定义域，也可写 `plot3d(expr, a, b)` 显式指定；相机按曲面范围自动取景，z 轴尺度跟随数据
- 3D 外观：线框 / 网格 / 坐标轴 / 自动旋转开关，高度配色或单色，等轴测 / 俯视 / 正视 / 侧视预设
- 滚轮缩放、拖拽平移、悬停读数、框选放大、放大到独立窗口；导出 PNG / SVG / CSV，复制 LaTeX

### 计算与符号运算

- **mathjs** 数值引擎 + **Algebrite** 符号引擎；`log` 以 10 为底，与教科书一致
- 变量、函数、矩阵、复数、微积分、方程求解、方程组
- 三种输入风格：简洁模式 / Python 风格 / MATLAB 风格（右下角一键切换）
- 变量面板实时查看与管理当前计算状态

### 求解器

- 方程 / 方程组 / 求导 / 积分 / 极限
- **分步展示**：求导步骤标注所用法则，线性方程组逐步消元与回代，积分输出中间变换
- 结果可一键发送到 2D 绘图继续可视化

### 线性代数

- 矩阵输入、编辑与粘贴解析（支持 MATLAB / CSV / TSV 格式）
- 行列式、逆矩阵、秩、特征值、高斯消元、LU / QR 分解
- 线性方程组求解，自动判断唯一解 / 无解 / 无穷解

### 概率统计

- **描述统计**：粘贴或导入数据（空格 / 逗号 / 换行 / 制表符分隔），给出均值、中位数、标准差、分位数、置信区间、偏度峰度等完整结果，附数据预览表
- **概率分布**：常见分布的 PDF / CDF / 分位数 / 随机数，交互式探索器可拖滑块实时重绘
- **分布拟合**：多候选分布 MLE 拟合，按 AIC / BIC 排序对比，直方图叠加各分布曲线
- **假设检验**：t 检验、卡方拟合优度
- **回归分析**：最小二乘线性回归与散点图
- 图表统一跟随纸面 / 深色主题配色，可平移、缩放、双击复位；可一键弹出为「独立 Figure」窗口

### 白板（BETA）

- 钢笔、橡皮、套圈多选，圆形 / 矩形 / 三角形 / 直线等形状工具，对象可选中、拖动
- 支持撤销 / 重做、点阵 / 方格 / 空白背景、缩放与 PNG 导出
- 工具栏的「识别」开关可把草图识别为干净的圆、矩形、三角形与直线

### 更多（顶栏右侧「更多」菜单）

- **控制（Control）**：传递函数、方框图与稳定性分析
- **蓝图（Blueprint）**：节点式工作流，把计算连成图，节点之间实时传值
- **脚本（Script）**：经典三栏编辑器（草稿 + 结果 + 变量/面板），适合逐行运行、对照历史结果
- **经典界面（Classic）**：旧版三栏工作台（`/classic`），功能与新版一致

### 助手（可选）

助手是**动作层**，不是聊天框：它把内容直接写进草稿。

- 画 2D 曲线 / 3D 曲面、精确计算、解方程、求导、解线性方程组 —— 都以草稿里的新行呈现，结果与你自己输入的完全一致
- 较长的讲解可以整理成笔记保存
- 回答基于工具的真实返回值，不编造数值与步骤
- 使用 OpenAI 兼容接口，在「助手设置」里填写 API 地址、模型与密钥，配置只保存在本机；不配置就不联网

### 浮动计算器

- `Ctrl/Cmd + Shift + C` 快速调出
- 基础计算、科学计算、程序员模式、线性代数、单位换算五种模式
- 便签面板与历史回填，可拖拽、可固定

### 界面与体验

- **纸感界面**：暖白纸 / 暖墨两套令牌，去掉装饰性强调色；2D 画布、统计图表、白板与面板同一套底色
- **启动画面**：与工作台同一张「纸」，淡出无跳变，点击任意位置可跳过
- **矢量花瓣标识**：一套从同一个 SVG 源生成的全平台图标（Windows / macOS / Linux / Web / 移动端），小尺寸下依然清晰
- 深色 / 浅色主题一键切换；中英文界面一键切换
- 命令面板 `Ctrl/Cmd + Shift + P`
- **经典界面**：旧版三栏工作台保留在「经典界面」入口（`/classic`）
- 自托管字体（Inter / Noto Sans SC / STIX Two Math），完全离线可用
- 支持 `prefers-reduced-motion`

---

## 下载安装

前往 [Releases](https://github.com/humanfirework/OmniMath-Pro/releases/latest) 页面，选择对应平台安装包：

| 平台 | 安装包 |
|---|---|
| Windows | `OmniMath-Pro_xxx_x64-setup.exe` / `OmniMath-Pro_xxx_x64_en-US.msi` |
| Linux | `OmniMath-Pro_xxx_amd64.deb` / `.rpm` / `.AppImage` |
| macOS（Apple Silicon / Intel） | 构建配置已包含；若当前 Release 未附带 `.dmg`，可按下方「本地构建」在 macOS 上自行打包 |

> 文件名中的 `xxx` 为版本号。每个 Release 同时附 `SHA256SUMS`，下载后可用于校验文件完整性。

---

## 隐私与离线

- 计算、绘图、统计、白板全部在本机完成，不上传任何数据
- 文档、设置与主题保存在本地（WebView 的 `localStorage`），清除应用数据即可重置
- 只有在你主动配置并调用「助手」时，才会向你填写的 OpenAI 兼容接口发起请求

---

## 技术栈

| 层级 | 技术 |
|---|---|
| 前端框架 | Next.js 16（静态导出）、React 19、TypeScript 5 |
| 样式与组件 | Tailwind CSS v4、shadcn/ui、Framer Motion |
| 状态管理 | Zustand |
| 计算引擎 | mathjs（数值）+ Algebrite（符号），单一共享实例 |
| 公式渲染 | KaTeX |
| 3D 渲染 | Three.js、react-three-fiber |
| 2D / 统计图表 | 自研 Canvas 渲染（自适应采样、断点检测、主题墨色） |
| 节点图 | 自研 Canvas + SVG 节点引擎 |
| 桌面壳 | Tauri 2（Rust + wry / WebView2 / WebKitGTK） |
| 打包 | Tauri bundler（.msi / .exe / .dmg / .deb / .rpm / .AppImage） |
| 图标 | 单一 SVG 源 → `scripts/make-icons.mjs`（sharp）→ 全部尺寸与平台图标 |

---

## 项目结构

```
OmniMath-Pro/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── page.tsx            # 工作台（/）
│   │   ├── classic/            # 经典界面（/classic）
│   │   └── studio.css          # 工作台纸感令牌与语义类
│   ├── components/
│   │   ├── studio/             # 工作台外壳：顶栏、草稿栏、工具舞台、状态栏、助手抽屉
│   │   ├── workbench/          # 各领域「器官」：绘图、求解、线代、统计、白板、蓝图…
│   │   ├── BrandMark.tsx       # 矢量花瓣标识（随文字颜色变化）
│   │   └── ui/                 # shadcn/ui 组件库
│   └── lib/
│       ├── engine/             # 共享求值实例、编译、求值、符号运算
│       ├── model/              # 文档编译与行分类
│       ├── plots/              # 2D/3D 采样、断点检测、智能范围、相机取景
│       ├── probability/        # 分布、拟合、检验与统计图表绘制
│       ├── run/                # 运行结果 → 工作台状态的唯一映射
│       ├── assistant/          # 助手：工具定义、一轮对话、会话存储
│       ├── store/              # Zustand 状态（含持久化）
│       └── i18n/               # 中英文翻译字典
├── src-tauri/                  # Tauri 桌面壳（Rust）与全平台图标
├── public/                     # 矢量图标、启动资源、自托管字体
├── assets/screenshots/         # README 截图（由脚本生成）
├── scripts/
│   ├── make-icons.mjs          # 从 SVG 生成 favicon / PWA / 桌面图标
│   └── capture-screenshots.mjs # Playwright 实机截图（供 README 使用）
└── .github/workflows/          # CI 与多平台自动发布
```

---

## 开发环境

### 前置依赖

- [Node.js](https://nodejs.org/) 24（或 [bun](https://bun.sh/)）
- [Rust](https://rustup.rs/) stable

#### Linux 额外依赖

```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libgtk-3-dev
```

#### Windows

- [Microsoft Visual C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)（Win11 已自带）

#### macOS

- Xcode Command Line Tools：`xcode-select --install`

### 本地开发

```bash
npm install          # 安装依赖

npm run dev          # 纯 Web 开发（浏览器访问 http://localhost:3000）
npm run tauri:dev    # Tauri 桌面开发模式（自动打开桌面窗口）
```

### 构建桌面安装包（当前平台）

```bash
npm run build          # 静态导出到 ./out/
npm run tauri:build    # 产物位于 src-tauri/target/release/bundle/
```

### 重新生成图标 / README 截图

```bash
node scripts/make-icons.mjs
npx tauri icon public/icon.svg -o src-tauri/icons

npm run build
node scripts/capture-screenshots.mjs   # 需要本机 Edge/Chrome（Playwright channel）
```

---

## 自动发布

推送 `v*` 标签会触发 GitHub Actions：先跑类型检查、Lint 与单元测试，全部通过后在 Windows、macOS（Intel + Apple Silicon）、Linux 上构建并发布到 Release。

```bash
git tag v0.2.2
git push origin v0.2.2
```

详见 [`.github/workflows/release.yml`](.github/workflows/release.yml)。

---

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 启动 Next.js 开发服务器 |
| `npm run build` | 静态导出到 `out/` |
| `npm run lint` | 运行 ESLint 代码检查 |
| `npx tsc --noEmit` | 类型检查 |
| `npx vitest run` | 单元测试（90+ 测试文件，1400+ 用例） |
| `npm run tauri:dev` | Tauri 桌面开发模式 |
| `npm run tauri:build` | 构建当前平台桌面安装包 |

---

## 已知限制

- 白板仍标记为 BETA，手写识别对潦草笔迹的容错有限
- 助手需要自备 OpenAI 兼容接口，不内置任何在线模型
- 网页版（`next dev` / 静态导出）可用全部核心功能；安装包体验以 Tauri 桌面版为准

---

## 许可证

[MIT](LICENSE)