[简体中文](README.md) | [繁體中文](README_zh-HK.md) | **English**

<!-- markdownlint-disable -->

<div align="center">

<img src="./public/icon.svg" width="96" alt="OmniMath Pro">

# OmniMath Pro

**A local-first math workbench — one expression per line, an answer as you type**<br>
Start from a single expression in the sheet and plot it, solve it, read the steps, run statistics — works offline, data stays on your machine

[Download](https://github.com/humanfirework/OmniMath-Pro/releases/latest) · [Report Issue](https://github.com/humanfirework/OmniMath-Pro/issues)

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

## Preview

> All screenshots below are real captures of the current version in the light "paper" theme (1600×1000).

### 48-second promo

[![Watch the OmniMath Pro promo](./assets/promo-cover.jpg)](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-16x9.mp4)

[▶ Landscape 16:9](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-16x9.mp4) · [▶ Portrait 9:16 (mobile)](https://github.com/humanfirework/OmniMath-Pro/releases/download/v0.2.1/OmniMath-Promo-48s-9x16.mp4)

### Splash & Start page

| Splash screen | A blank worksheet |
| :---: | :---: |
| ![Splash screen](./assets/screenshots/studio/splash-light.png) | ![Start page](./assets/screenshots/studio/start-light.png) |

The splash screen shares the same "paper" as the workbench and fades straight into a seeded workspace. Creating a new worksheet gives you a clean start page with a few examples you can click right away.

### Workbench

| Light · Paper | Dark · Warm ink |
| :---: | :---: |
| ![Workbench light](./assets/screenshots/studio/workbench-light.png) | ![Workbench dark](./assets/screenshots/studio/workbench-dark.png) |

The sheet is on the left (one expression per line); the tool stage is on the right. The top bar switches tools (Plot / 3D / Solver / Matrix / Stats / Whiteboard / More), with Assistant, theme and settings on the right.

### Plotting & Computing

| 2D function plot | 3D surface plot |
| :---: | :---: |
| ![2D function plot](./assets/screenshots/features/plot2d.png) | ![3D surface plot](./assets/screenshots/features/plot3d.png) |

`tan(x)` breaks cleanly at its asymptotes; `plot3d(sin(x)·cos(y))` lands on the ±5 default domain with the camera framing the surface automatically.

| Equation solver | Linear algebra |
| :---: | :---: |
| ![Equation solver](./assets/screenshots/features/solver.png) | ![Linear algebra](./assets/screenshots/features/linear-algebra.png) |

### Statistics & Whiteboard

| Descriptive statistics | Probability distributions |
| :---: | :---: |
| ![Descriptive statistics](./assets/screenshots/features/stats.png) | ![Probability distributions](./assets/screenshots/features/distribution.png) |

| Whiteboard |
| :---: |
| ![Whiteboard](./assets/screenshots/features/whiteboard.png) |

---

## Why OmniMath Pro?

A calculator only computes; full-blown CAS software is heavy. OmniMath Pro sits in between:

- **Type it, get it** — one expression per line in the sheet; anything with `x` plots automatically and results are typeset in LaTeX right under the line
- **See the steps** — derivatives, integrals, limits and equation solving come with step-by-step working, and every result carries a provenance badge (Exact / Numerical / Verified)
- **Plots that are right** — adaptive sampling and discontinuity detection: breaks at asymptotes, reaches domain edges, picks axis ranges from the actual data
- **One engine** — numeric, symbolic and plotting share a single evaluator instance, so the same expression gives the same answer everywhere
- **Local-first** — a Tauri desktop app; everything is computed on your machine, with no account and no network needed
- **A calm interface** — paper-light and warm-ink-dark themes, no decorative gradients or glow, comfortable for long sessions

---

## Features

### Sheet: one expression per line

- One statement per line; `plot(...)`, `plot3d(...)` or any expression with `x` plots automatically
- Results are typeset with KaTeX; solving, derivatives and integrals can expand **step-by-step working**
- Results carry a **provenance badge** (Exact / Numerical / Verified) with the full statement on hover
- The colored dot at the start of a line marks its figure: circles for 2D curves, squares for 3D surfaces — click to toggle visibility
- Keyboard-first: `Enter` adds a line below, `Shift + Enter` inserts a newline, `Ctrl/Cmd + Enter` runs explicitly and records history, `↑` `↓` jump between lines at line start/end, `Backspace` on an empty line deletes it
- Export the sheet to Markdown / CSV; built-in examples ("Calculus starter", "Equations & matrices") are reachable any time from New worksheet

### 2D / 3D plotting

- Cartesian, polar and parametric plots; multiple curves overlay by default and can switch to faceted comparison
- Adaptive sampling: denser where curves bend, sparser where they are flat
- **Asymptotes**: `tan(x)`, `1/x`, `sec(x)` break at their poles instead of drawing a vertical line across the canvas
- **Domain edges**: `sqrt(1-x^2)`, `ln(x)`, `sin(x)/x` run to the edge or up to the removable singularity instead of stopping halfway
- **Smart y-range**: quantiles over the x-span keep spikes near poles from blowing up the y-axis (`tan(x)` alone sits around ±8)
- Parameter sliders: letter parameters such as `a`, `b` in `a*x^2 + b` become sliders that redraw live
- Automatic intersections: find and label all pairwise intersections of visible curves
- **3D surfaces**: `plot3d(expr)` shares the ±5 default domain with the 3D panel; `plot3d(expr, a, b)` sets it explicitly. The camera frames the surface automatically and the z scale follows the data
- 3D appearance: wireframe / grid / axes / auto-rotate toggles, height colormap or single colour, isometric / top / front / side presets
- Wheel zoom, drag to pan, hover readout, box zoom, pop out into a separate window; export PNG / SVG / CSV and copy LaTeX

### Computing & symbolic math

- **mathjs** numeric engine + **Algebrite** symbolic engine; `log` is base-10, matching textbooks
- Variables, functions, matrices, complex numbers, calculus, equation and system solving
- Three input styles: Simple / Python / MATLAB (switch at the bottom-right)
- Variables panel for inspecting and managing the current calculation state

### Solver

- Equations / systems / derivatives / integrals / limits
- **Step-by-step**: derivatives annotate the rule used, linear systems show elimination and back-substitution, integrals show intermediate transforms
- Send a result to 2D plotting in one click

### Linear algebra

- Matrix input, editing and paste parsing (MATLAB / CSV / TSV)
- Determinant, inverse, rank, eigenvalues, Gaussian elimination, LU / QR decompositions
- Linear system solving with automatic unique / inconsistent / infinite detection

### Probability & statistics

- **Descriptive statistics**: paste or import data (space / comma / newline / tab separated) to get mean, median, standard deviation, quantiles, confidence intervals, skewness and kurtosis, with a data preview table
- **Probability distributions**: PDF / CDF / quantiles / random numbers for common distributions, plus an interactive explorer with live sliders
- **Distribution fitting**: MLE fits for multiple candidate distributions ranked by AIC / BIC, overlaid on a histogram
- **Hypothesis testing**: t-test and chi-square goodness-of-fit
- **Regression**: least-squares linear regression with a scatter plot
- Charts follow the paper / dark theme tokens, support pan, zoom, double-click reset, and can pop out into a standalone Figure window

### Whiteboard (BETA)

- Pen, eraser, lasso multi-select, shape tools (circle / rectangle / triangle / line); objects can be selected and moved
- Undo / redo, dot / grid / blank backgrounds, zoom and PNG export
- The "Recognize" toggle snaps rough sketches into clean circles, rectangles, triangles and lines

### More (the "More" menu on the top bar)

- **Control**: transfer functions, block diagrams and stability analysis
- **Blueprint**: a node-based workflow that wires calculations together with live values
- **Script**: the classic three-pane editor (sheet + results + variables/panels) for running line by line against history
- **Classic layout**: the previous three-pane workbench (`/classic`), feature-complete

### Assistant (optional)

The assistant is an **action layer**, not a chat box: it writes straight into the sheet.

- Plot 2D curves / 3D surfaces, compute, solve equations, differentiate, solve linear systems — all appear as new lines in the sheet, identical to typing them yourself
- Longer explanations can be saved as notes
- Answers are grounded in real tool return values; numbers and steps are not invented
- Works with any OpenAI-compatible endpoint; set the base URL, model and key in Assistant settings — stored only on this machine. Without configuration, nothing goes online

### Floating calculator

- `Ctrl/Cmd + Shift + C` to summon
- Basic, scientific, programmer, linear algebra and unit conversion modes
- Scratchpad and history recall; draggable and pinnable

### Interface & experience

- **Paper interface**: warm-paper / warm-ink token sets with decorative accent colours removed; the 2D canvas, statistics charts, whiteboard and panels share one surface colour
- **Splash screen**: same "paper" as the workbench, fades with no jump, click anywhere to skip
- **Vector petal mark**: one SVG source generates every platform icon (Windows / macOS / Linux / Web / mobile) and stays crisp at small sizes
- One-click dark / light theme and Chinese / English UI
- Command palette `Ctrl/Cmd + Shift + P`
- Self-hosted fonts (Inter / Noto Sans SC / STIX Two Math), fully offline
- `prefers-reduced-motion` respected

---

## Download & install

Head to [Releases](https://github.com/humanfirework/OmniMath-Pro/releases/latest) and pick the package for your platform:

| Platform | Package |
|---|---|
| Windows | `OmniMath-Pro_xxx_x64-setup.exe` / `OmniMath-Pro_xxx_x64_en-US.msi` |
| Linux | `OmniMath-Pro_xxx_amd64.deb` / `.rpm` / `.AppImage` |
| macOS (Apple Silicon / Intel) | Build targets are configured; if a release does not include a `.dmg`, build locally as described below |

> `xxx` is the version number. Every release also ships `SHA256SUMS` so you can verify file integrity.

---

## Privacy & offline

- Computing, plotting, statistics and the whiteboard all run locally — nothing is uploaded
- Documents, settings and theme live locally (WebView `localStorage`); clearing app data resets them
- Only when you configure and invoke the **Assistant** does the app call the OpenAI-compatible endpoint you entered

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (static export), React 19, TypeScript 5 |
| Styling & UI | Tailwind CSS v4, shadcn/ui, Framer Motion |
| State | Zustand |
| Compute engines | mathjs (numeric) + Algebrite (symbolic), one shared instance |
| Math typesetting | KaTeX |
| 3D rendering | Three.js, react-three-fiber |
| 2D / statistics charts | Custom Canvas renderer (adaptive sampling, discontinuity detection, theme-aware ink) |
| Node graph | Custom Canvas + SVG node engine |
| Desktop shell | Tauri 2 (Rust + wry / WebView2 / WebKitGTK) |
| Packaging | Tauri bundler (.msi / .exe / .dmg / .deb / .rpm / .AppImage) |
| Icons | Single SVG source → `scripts/make-icons.mjs` (sharp) → all sizes and platform icons |

---

## Project structure

```
OmniMath-Pro/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── page.tsx            # Workbench (/)
│   │   ├── classic/            # Classic layout (/classic)
│   │   └── studio.css          # Paper tokens and semantic classes
│   ├── components/
│   │   ├── studio/             # Shell: top bar, sheet, tool stage, status bar, assistant drawer
│   │   ├── workbench/          # Domain organs: plots, solver, linalg, stats, whiteboard, blueprint…
│   │   ├── BrandMark.tsx       # Vector petal mark (inherits currentColor)
│   │   └── ui/                 # shadcn/ui components
│   └── lib/
│       ├── engine/             # Shared evaluator, compile, evaluate, symbolic
│       ├── model/              # Document compile and line classification
│       ├── plots/              # 2D/3D sampling, discontinuity detection, smart ranges, camera framing
│       ├── probability/        # Distributions, fitting, tests and stat chart drawing
│       ├── run/                # Single mapping from run results to workbench state
│       ├── assistant/          # Assistant: tool definitions, a turn, session storage
│       ├── store/              # Zustand state (with persistence)
│       └── i18n/               # Chinese / English dictionaries
├── src-tauri/                  # Tauri shell (Rust) and all platform icons
├── public/                     # Vector icons, splash asset, self-hosted fonts
├── assets/screenshots/         # README screenshots (generated by script)
├── scripts/
│   ├── make-icons.mjs          # Generate favicon / PWA / desktop icons from SVG
│   └── capture-screenshots.mjs # Playwright captures of the real app for README
└── .github/workflows/          # CI and multi-platform release
```

---

## Development

### Prerequisites

- [Node.js](https://nodejs.org/) 24 (or [bun](https://bun.sh/))
- [Rust](https://rustup.rs/) stable

#### Linux extra dependencies

```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libgtk-3-dev
```

#### Windows

- [Microsoft Visual C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) (bundled with Windows 11)

#### macOS

- Xcode Command Line Tools: `xcode-select --install`

### Local development

```bash
npm install          # install dependencies

npm run dev          # web only (http://localhost:3000)
npm run tauri:dev    # Tauri desktop dev mode (opens a desktop window)
```

### Build a desktop installer (current platform)

```bash
npm run build          # static export to ./out/
npm run tauri:build    # output in src-tauri/target/release/bundle/
```

### Regenerate icons / README screenshots

```bash
node scripts/make-icons.mjs
npx tauri icon public/icon.svg -o src-tauri/icons

npm run build
node scripts/capture-screenshots.mjs   # needs a local Edge/Chrome (Playwright channel)
```

---

## Automated releases

Pushing a `v*` tag triggers GitHub Actions: type check, lint and unit tests first, then build and publish to Releases on Windows, macOS (Intel + Apple Silicon) and Linux.

```bash
git tag v0.2.2
git push origin v0.2.2
```

See [`.github/workflows/release.yml`](.github/workflows/release.yml).

---

## Common commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the Next.js dev server |
| `npm run build` | Static export to `out/` |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | Type check |
| `npx vitest run` | Unit tests (90+ files, 1400+ cases) |
| `npm run tauri:dev` | Tauri desktop dev mode |
| `npm run tauri:build` | Build a desktop installer for this platform |

---

## Known limitations

- The whiteboard is still marked BETA; sketch recognition has limited tolerance for very messy handwriting
- The assistant requires your own OpenAI-compatible endpoint; no online model is bundled
- The web build (`next dev` / static export) supports all core features; the desktop (Tauri) build is the reference experience

---

## License

[MIT](LICENSE)