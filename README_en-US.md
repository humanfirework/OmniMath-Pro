> [简体中文](README.md) | [繁體中文](README_zh-HK.md) | **English**

<!-- markdownlint-disable -->

<div align="center">

<img src="./public/logo.png" width="120" alt="OmniMath Pro Logo">

# OmniMath Pro

A **math workbench where one line is one statement — type it and it computes**<br>
Built with Tauri 2 + Next.js 16 + React 19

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

## Preview

### Workbench (V0.2.0)

One statement per line in the sheet — type it and it computes. Any expression containing x is plotted automatically, and results are typeset in LaTeX right below the line.

![Workbench](./public/screenshots/studio/workbench-light.png)

### Splash Screen

![Splash screen](./public/screenshots/studio/splash-light.png)

### 2D / 3D Plotting

| 2D Function Plotting | 3D Surface Plotting |
| :---: | :---: |
| ![2D function plotting](./public/screenshots/features/plot2d.png) | ![3D surface plotting](./public/screenshots/features/plot3d.png) |

### Linear Algebra · Solver · Blueprint

| Linear Algebra | Solver | Node-based Blueprint |
| :---: | :---: | :---: |
| ![Linear algebra](./public/screenshots/features/linear-algebra.png) | ![Solver](./public/screenshots/features/solver.png) | ![Blueprint](./public/screenshots/features/pipeline.png) |

---

## Why OmniMath Pro?

Ordinary calculators are limited; professional math software is heavy. OmniMath Pro sits in between:

- **Fast and offline** — a local desktop app built on Tauri; the core works without a network
- **Type it, get it** — one statement per line in the sheet; type it and it computes, anything with x is plotted, and results sit right below the expression
- **Plots you can trust** — adaptive sampling and discontinuity detection: strokes break at asymptotes, domain edges are drawn all the way to the edge, and axis ranges follow the actual distribution of the curve
- **One engine** — numeric, symbolic and plotting share a single evaluation instance, so the same expression gives the same answer everywhere
- **Deeply customizable** — theme, layout, panel visibility and shortcuts are all remembered

---

## Core Features

### Sheet

- One statement per line; type it and it computes. `plot(...)`, `plot3d(...)`, or any expression containing `x` is plotted automatically
- Results are typeset with KaTeX; solutions, derivatives and integrals can expand into **step-by-step** working
- Results carry a **provenance badge** (exact / numeric approximation / verified) — hover for the full statement
- The colour dot at the start of a line is its curve: a round dot for a 2D curve, a square for a 3D surface; click to show or hide
- Keyboard: `Enter` starts a new line below, `Shift + Enter` breaks the line, `Ctrl/Cmd + Enter` runs explicitly and records history; `↑` `↓` move across lines at the start/end of a line; `Backspace` on an empty line deletes it

### 2D / 3D Plotting

- Cartesian, polar and parametric coordinates; multiple curves overlay by default, with a facet toggle for side-by-side comparison
- Adaptive sampling: dense where the curve bends, sparse where it is flat
- **Asymptote handling**: `tan(x)`, `1/x`, `sec(x)` and the like break at poles instead of drawing a vertical line across the canvas
- **Domain edges**: `sqrt(1-x^2)`, `ln(x)`, `sin(x)/x` are drawn all the way to the edge or right up to a removable singularity — they never stop halfway
- **Smart axis ranges**: x-span based quantiles keep huge values near poles from stretching the y axis (`tan(x)` alone plots within about ±8)
- Parameter sliders: letter parameters in an expression (like `a`, `b` in `a*x^2 + b`) get sliders automatically; drag to redraw in real time
- Auto intersections: one click to compute and label every pairwise intersection of visible curves
- 3D surfaces: the camera **frames the surface automatically**, and the z-axis scale follows the data; wireframe / grid / axes / auto-rotate toggles, height colouring or single colour, and isometric / top / front / side presets
- Mouse-wheel zoom, drag to pan, hover readout, box zoom; export PNG / SVG / CSV, copy LaTeX

### Computation & Symbolic Math

- **mathjs** numeric engine + **Algebrite** symbolic engine; `log` is base 10, matching textbooks
- Variables, functions, matrices, complex numbers, calculus, equation solving, systems of equations
- Multiple input styles: concise / Python-style / MATLAB-style
- A variable panel for inspecting and managing the computation state in real time

### Linear Algebra

- Matrix input, editing and paste parsing (MATLAB / CSV / TSV)
- Gaussian elimination, LU / QR decomposition, eigenvalue computation
- Linear system solving with automatic detection of unique / no / infinite solutions

### Solver

- Equations / systems / derivatives / integrals / limits
- **Step-by-step display**: derivative steps name the rule used; linear systems show elimination and back-substitution step by step; integrals show intermediate transformations
- Send results to 2D plotting with one click for further visualization

### Statistics · Control Theory · Whiteboard · Blueprint

- **Probability & statistics**: data, distributions, fitting — results shown as tables
- **Control theory**: transfer functions, block diagrams and stability analysis
- **Handwriting whiteboard**: brushes, eraser, lasso multi-select; objects can be selected and dragged, with undo
- **Node-based blueprint**: wire computations into a graph; values propagate between nodes in real time

### Assistant

The assistant is an **action layer**, not a chat box: it writes straight into the sheet.

- Plot 2D curves / 3D surfaces, compute exactly, solve equations, differentiate, solve linear systems — all appear as new lines in the sheet, with results identical to typing them yourself
- Longer explanations can be saved as notes
- Answers are grounded in real tool return values — no made-up numbers or steps
- Works with any OpenAI-compatible API; enter endpoint, model and key in "Assistant settings" — stored on this device

### Floating Calculator

- `Ctrl/Cmd + Shift + C` to summon
- Five modes: basic, scientific, programmer, linear algebra, unit conversion
- Notepad panel and history recall; draggable and pinnable

### UI & Experience

- **Paper feel**: warm-white paper / warm-ink token sets with decorative accent colours removed; the 2D canvas, facet grid and whiteboard share the same ground as the panels
- **Splash screen**: the same "paper" as the workbench, fades out without jumps; click anywhere to skip
- **Dark / Light theme** toggle; **Chinese / English UI** toggle
- Command palette `Ctrl/Cmd + Shift + P`
- **Classic layout**: the old three-pane workbench stays available under the "Classic layout" entry — nothing is lost
- Self-hosted fonts (Inter / Noto Sans SC / STIX Two Math) — works fully offline
- Supports `prefers-reduced-motion`

---

## Download & Install

Go to the [Releases](https://github.com/humanfirework/OmniMath-Pro/releases) page and choose the installer for your platform:

| Platform | Recommended Installer |
|---|---|
| Windows | `OmniMath-Pro_xxx_x64-setup.exe` / `.msi` |
| macOS (Apple Silicon / M series) | `OmniMath-Pro_xxx_aarch64.dmg` |
| macOS (Intel) | `OmniMath-Pro_xxx_x64.dmg` |
| Linux | `OmniMath-Pro_xxx_amd64.deb` / `.AppImage` |

> `xxx` in the filename is the version number. Download the build matching your system architecture.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend framework | Next.js 16 (static export), React 19, TypeScript 5 |
| Styling & components | Tailwind CSS v4, shadcn/ui, Framer Motion |
| State management | Zustand |
| Computation engine | mathjs (numeric) + Algebrite (symbolic), single shared instance |
| Formula rendering | KaTeX |
| 3D rendering | Three.js, react-three-fiber |
| Node graph | Custom Canvas + SVG node engine |
| Desktop shell | Tauri 2 (Rust + wry/WebKit) |
| Bundling | Tauri bundler (.msi / .exe / .dmg / .deb / .AppImage) |

---

## Project Structure

```
omnimath-pro/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── page.tsx            # Workbench (/)
│   │   ├── classic/            # Classic layout (/classic)
│   │   └── studio.css          # Studio paper tokens and semantic classes
│   ├── components/
│   │   ├── studio/             # Studio shell: top bar, sheet, tool stage, status bar, assistant drawer
│   │   ├── workbench/          # Domain "organs": plots, solver, linear algebra, statistics, whiteboard, blueprint…
│   │   └── ui/                 # shadcn/ui component library
│   ├── lib/
│   │   ├── engine/             # Shared evaluation instance, compile, evaluate, symbolic
│   │   ├── model/              # Document compilation and line classification
│   │   ├── plots/              # 2D/3D sampling, discontinuity detection, smart range, camera framing
│   │   ├── run/                # The single mapping from run results → workbench state
│   │   ├── assistant/          # Assistant: tool definitions, one conversation turn, session storage
│   │   ├── store/              # Zustand state (with persistence)
│   │   └── i18n/               # Chinese / English translation dictionaries
│   └── hooks/                  # Custom React Hooks
├── src-tauri/                  # Tauri desktop shell (Rust)
├── public/                     # Static assets (logo, screenshots, self-hosted fonts)
└── .github/workflows/          # CI and multi-platform auto release
```

---

## Development

### Prerequisites

- [Node.js](https://nodejs.org/) 24 (or [bun](https://bun.sh/))
- [Rust](https://rustup.rs/) stable

#### Linux Extra Dependencies

```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libgtk-3-dev
```

#### Windows

- [Microsoft Visual C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) (included in Windows 11)

#### macOS

- Xcode Command Line Tools: `xcode-select --install`

### Local Development

```bash
# Install dependencies
npm install

# Pure web development (browser at http://localhost:3000)
npm run dev

# Tauri desktop development mode (opens the desktop window automatically)
npm run tauri:dev
```

### Build Desktop Installer (Current Platform)

```bash
npm run build          # Static export to ./out/
npm run tauri:build    # Output in src-tauri/target/release/bundle/
```

---

## Automated Releases

Pushing a `v*` tag triggers GitHub Actions: type check, lint and unit tests run first, and only after all pass are installers built and published to Releases for Windows, macOS (Intel + Apple Silicon) and Linux.

```bash
git tag v0.2.0
git push origin v0.2.0
```

See [`.github/workflows/release.yml`](.github/workflows/release.yml) for details.

---

## Common Commands

| Command | Description |
|---|---|
| `npm run dev` | Start the Next.js dev server |
| `npm run build` | Static export to `out/` |
| `npm run lint` | Run ESLint |
| `npx tsc --noEmit` | Type check |
| `npx vitest run` | Unit tests |
| `npm run tauri:dev` | Tauri desktop development mode |
| `npm run tauri:build` | Build the desktop installer for the current platform |

---

## License

[MIT](LICENSE)