**简体中文** | [繁體中文](README_zh-HK.md) | [English](README_en-US.md)

<!-- markdownlint-disable -->

<div align="center">

<img src="./public/logo.png" width="120" alt="OmniMath Pro Logo">

# OmniMath Pro

一款 **一行一条、输入即算的数学工作台**<br>
基于 Tauri 2 + Next.js 16 + React 19 构建

[Report Issue](https://github.com/humanfirework/OmniMath-Pro/issues) · [Download](https://github.com/humanfirework/OmniMath-Pro/releases)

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

## 预览

### 工作台（V0.2.0）

草稿栏一行一条，输入即算；含 x 的表达式自动成图，结果以 LaTeX 排在行下。

![工作台](./public/screenshots/studio/workbench-light.png)

### 启动画面

![启动画面](./public/screenshots/studio/splash-light.png)

### 2D / 3D 绘图

| 2D 函数绘图 | 3D 曲面绘图 |
| :---: | :---: |
| ![2D 函数绘图](./public/screenshots/features/plot2d.png) | ![3D 曲面绘图](./public/screenshots/features/plot3d.png) |

### 线性代数 · 求解器 · 蓝图

| 线性代数 | 求解器 | 节点式蓝图 |
| :---: | :---: | :---: |
| ![线性代数](./public/screenshots/features/linear-algebra.png) | ![求解器](./public/screenshots/features/solver.png) | ![蓝图](./public/screenshots/features/pipeline.png) |

---

## 为什么是 OmniMath Pro？

普通计算器功能有限，专业数学软件又过于笨重。OmniMath Pro 取其中间态：

- **启动快、离线用** — 基于 Tauri 的本地桌面应用，核心功能无需网络
- **输入即所得** — 草稿栏一行一条，敲完就算、含 x 即画，结果直接排在表达式下方
- **画得准** — 自适应采样与断点检测：渐近线处断笔、定义域边缘画到边、坐标范围按曲线实际分布取
- **一个引擎** — 数值、符号、绘图共用同一套求值实例，同一个表达式在任何地方答案一致
- **深度可定制** — 主题、布局、面板显隐、快捷键均可记忆

---

## 核心功能

### 草稿栏

- 一行一条语句，输入即算；`plot(...)`、`plot3d(...)` 或任何含 `x` 的表达式自动成图
- 结果以 KaTeX 排版；求解、求导、积分可展开**分步过程**
- 结果带**来源徽章**（精确 / 数值近似 / 已复核），悬停可见完整陈述
- 行首色点即曲线：圆点是 2D 曲线、方点是 3D 曲面，点击显隐
- 键盘：`Enter` 在下方新建一行，`Shift + Enter` 换行，`Ctrl/Cmd + Enter` 显式运行并记入历史，行首/行尾 `↑` `↓` 跨行，空行 `Backspace` 删行

### 2D / 3D 绘图

- 直角坐标、极坐标与参数方程；多曲线默认叠加，可切换分面对比
- 自适应采样：曲线弯曲处自动加密，平缓处保持稀疏
- **渐近线处理**：`tan(x)`、`1/x`、`sec(x)` 一类函数在极点处断笔，不再画出贯穿画布的竖线
- **定义域边缘**：`sqrt(1-x^2)`、`ln(x)`、`sin(x)/x` 画到边缘或可去奇点旁，不停在半路
- **智能坐标范围**：按 x 跨度取分位数，极点旁的巨值不再把 y 轴撑开（`tan(x)` 单独绘制时范围约 ±8）
- 参数滑块：表达式里的字母参数（如 `a*x^2 + b` 中的 `a`、`b`）自动生成滑块，拖动实时重绘
- 自动交点：一键计算可见曲线两两交点并在图上标注
- 3D 曲面：相机按曲面范围**自动取景**，z 轴尺度跟随数据；线框 / 网格 / 坐标轴 / 自动旋转开关，高度配色或单色，等轴测 / 俯视 / 正视 / 侧视预设
- 滚轮缩放、拖拽平移、悬停读数、框选放大；导出 PNG / SVG / CSV，复制 LaTeX

### 计算与符号运算

- **mathjs** 数值引擎 + **Algebrite** 符号引擎；`log` 以 10 为底，与教科书一致
- 变量、函数、矩阵、复数、微积分、方程求解、方程组
- 多种输入风格：简洁模式 / Python 风格 / MATLAB 风格
- 变量面板实时查看与管理计算状态

### 线性代数

- 矩阵输入、编辑与粘贴解析（支持 MATLAB / CSV / TSV 格式）
- 高斯消元、LU / QR 分解、特征值计算
- 线性方程组求解，自动判断唯一解 / 无解 / 无穷解

### 求解器

- 方程 / 方程组 / 求导 / 积分 / 极限
- **分步展示**：求导步骤标注所用法则，线性方程组逐步消元与回代，积分输出中间变换
- 结果可一键发送到 2D 绘图继续可视化

### 统计 · 控制理论 · 白板 · 蓝图

- **概率统计**：数据、分布、拟合，结果用表格呈现
- **控制理论**：传递函数、方框图与稳定性分析
- **手写白板**：笔刷、橡皮、套圈多选，可选中、可拖动，支持撤销
- **节点式蓝图**：把计算连成图，节点之间实时传值

### 助手

助手是**动作层**，不是聊天框：它把内容直接写进草稿。

- 画 2D 曲线 / 3D 曲面、精确计算、解方程、求导、解线性方程组 —— 都以草稿里的新行呈现，结果与你自己输入的完全一致
- 较长的讲解可以整理成笔记保存
- 回答基于工具的真实返回值，不编造数值与步骤
- 使用 OpenAI 兼容接口，在「助手设置」里填写 API 地址、模型与密钥，保存在本机

### 浮动计算器

- `Ctrl/Cmd + Shift + C` 快速调出
- 基础计算、科学计算、程序员模式、线性代数、单位换算五种模式
- 便签面板与历史回填，可拖拽、可固定

### 界面与体验

- **纸感界面**：暖白纸 / 暖墨两套令牌，去掉装饰性强调色；2D 画布、分面图与白板与面板同一套底色
- **启动画面**：与工作台同一张「纸」，淡出无跳变，点击任意位置可跳过
- **深色 / 浅色主题**一键切换；**中英文界面**一键切换
- 命令面板 `Ctrl/Cmd + Shift + P`
- **经典界面**：旧版三栏工作台保留在「经典界面」入口，所有能力不丢
- 自托管字体（Inter / Noto Sans SC / STIX Two Math），完全离线可用
- 支持 `prefers-reduced-motion`

---

## 下载安装

前往 [Releases](https://github.com/humanfirework/OmniMath-Pro/releases) 页面，选择对应平台安装包：

| 平台 | 推荐安装包 |
|---|---|
| Windows | `OmniMath-Pro_xxx_x64-setup.exe` / `.msi` |
| macOS (Apple Silicon / M 系列) | `OmniMath-Pro_xxx_aarch64.dmg` |
| macOS (Intel) | `OmniMath-Pro_xxx_x64.dmg` |
| Linux | `OmniMath-Pro_xxx_amd64.deb` / `.AppImage` |

> 文件名中的 `xxx` 为版本号，请下载与你的系统架构匹配的版本。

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
| 节点图 | 自研 Canvas + SVG 节点引擎 |
| 桌面壳 | Tauri 2（Rust + wry/WebKit） |
| 打包 | Tauri bundler（.msi / .exe / .dmg / .deb / .AppImage） |

---

## 项目结构

```
omnimath-pro/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── page.tsx            # 工作台（/）
│   │   ├── classic/            # 经典界面（/classic）
│   │   └── studio.css          # 工作台纸感令牌与语义类
│   ├── components/
│   │   ├── studio/             # 工作台外壳：顶栏、草稿栏、工具舞台、状态栏、助手抽屉
│   │   ├── workbench/          # 各领域「器官」：绘图、求解、线代、统计、白板、蓝图…
│   │   └── ui/                 # shadcn/ui 组件库
│   ├── lib/
│   │   ├── engine/             # 共享求值实例、编译、求值、符号运算
│   │   ├── model/              # 文档编译与行分类
│   │   ├── plots/              # 2D/3D 采样、断点检测、智能范围、相机取景
│   │   ├── run/                # 运行结果 → 工作台状态的唯一映射
│   │   ├── assistant/          # 助手：工具定义、一轮对话、会话存储
│   │   ├── store/              # Zustand 状态（含持久化）
│   │   └── i18n/               # 中英文翻译字典
│   └── hooks/                  # 自定义 React Hooks
├── src-tauri/                  # Tauri 桌面壳（Rust）
├── public/                     # 静态资源（logo、截图、自托管字体）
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
# 安装依赖
npm install

# 纯 Web 开发（浏览器访问 http://localhost:3000）
npm run dev

# Tauri 桌面开发模式（自动打开桌面窗口）
npm run tauri:dev
```

### 构建桌面安装包（当前平台）

```bash
npm run build          # 静态导出到 ./out/
npm run tauri:build    # 产物位于 src-tauri/target/release/bundle/
```

---

## 自动发布

推送 `v*` 标签会触发 GitHub Actions：先跑类型检查、Lint 与单元测试，全部通过后在 Windows、macOS（Intel + Apple Silicon）、Linux 上构建并发布到 Release。

```bash
git tag v0.2.0
git push origin v0.2.0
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
| `npx vitest run` | 单元测试 |
| `npm run tauri:dev` | Tauri 桌面开发模式 |
| `npm run tauri:build` | 构建当前平台桌面安装包 |

---

## 许可证

[MIT](LICENSE)
