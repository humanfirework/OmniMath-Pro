# 性能基线（P0 / P1）

本文件记录可复现的性能数字与测量方法。后续阶段（P2/P3）的改动以此为
对照：**首屏与计算路径不允许明显退化**，超过 15% 需要在 PR 里给出解释。

测量环境（本文件所有数字）：

- 机器：Trae 云端沙箱，Linux，Node v22.23.4 / npm 10.9.9；
- 浏览器：Headless Chrome（`/opt/google/chrome/chrome`，SwiftShader 软渲染，
  无 GPU 加速）；
- 产物：`npm run build`（Next 16.3.0 + webpack，`output: "export"`），
  由 `scripts/serve-out.mjs` 以静态文件方式提供（与 Tauri 加载 `out/` 最接近）；
- 2026-12-15 测。

> 说明：headless 软渲染下的白板帧时间会明显差于真实 GPU 桌面环境，
> 因此**这些绝对值只用于同环境对照**，不能与产品宣传数字直接比较。

## 1. 包体

| 项目 | raw (KB) | gzip (KB) | 说明 |
| --- | --- | --- | --- |
| 首屏 JS（index.html 引用） | 1176.6 | 370.3 | 9 个 script，P1 之前为 1176.2 / 368.7 |
| 全量 JS | 6373.2 | 1901.9 | P1 之前为 6211.3 / 1843.3 |
| out 目录 | 25206.5 | — | 含字体、图标、静态资源 |

P1 的增量：

- 首屏 **+1.6KB gzip**（`kernel-bridge` + Worker 协议类型 + facade 拆分）；
- 全量 **+58.5KB gzip**，全部是惰性 chunk：`omnimath-kernel.<hash>.js`
  （Worker）与回退用的能力实现块。mathjs 仍不在首屏静态依赖图里。

预算门禁（`npm run bundle:check`）：

| 预算 | 基线 | 上限比例 | 当前 |
| --- | --- | --- | --- |
| 首屏 JS gzip | 368.7 KB | 1.02× = 376.1 KB | 370.3 KB ✓ |
| 全量 JS gzip | 1843.3 KB | 1.15× = 2119.8 KB | 1901.9 KB ✓ |
| out 目录 | 25206.2 KB | 1.15× | 25206.5 KB ✓ |

## 2. 计算（vitest bench，Node，单线程）

运行：`npm run baseline:compute`

| 场景 | hz | mean | p75 | p99 |
| --- | --- | --- | --- | --- |
| 标量求值 `2 + 3 * 4` | 9,611 | **0.104 ms** | 0.0997 ms | 0.197 ms |
| 2D 采样 `sin(x)` × 2000 点 | 1,375 | **0.727 ms** | 0.686 ms | 1.629 ms |
| 3D 采样 `sin(x)*cos(y)` × 128² | 60.8 | **16.45 ms** | 16.15 ms | 24.40 ms |
| 符号积分 `integrate(x^2, x)` | 96.5 | **10.36 ms** | 10.87 ms | 14.34 ms |

注：符号积分包含 Algebrite 的动态加载（首次调用更慢），bench 在预热后
测量的是稳定态。

## 3. Web 运行时

运行：`npm run build && node scripts/serve-out.mjs` 然后
`PW_CHROME_PATH=/opt/google/chrome/chrome npm run baseline:web`

### 冷启动（新上下文、无缓存）

| 轮次 | 就绪时间 | TTFB | DOMContentLoaded | load |
| --- | --- | --- | --- | --- |
| 1 | 284 ms | 12 ms | 52 ms | 251 ms |
| 2 | 217 ms | 6 ms | 39 ms | 204 ms |
| 3 | 212 ms | 3 ms | 31 ms | 189 ms |

中位数：**217 ms**（判定标准：body 出现 >40 字符文本）。
这是纯本地静态服务器 + 已构建产物的数字；Tauri 冷启动还包括进程启动与
webview 初始化，不在本口径内。

### 1000 笔迹缩放（白板）

注入 1000 条 4 点笔迹到 `localStorage['omnimath-whiteboard-v1']`，
进入 `?view=whiteboard`，连续 60 帧每帧派发一次 wheel（zoom in），
统计 rAF 帧间隔（丢弃前 5 帧）：

| 指标 | 数值 |
| --- | --- |
| avg | **32.14 ms** |
| p95 | **66.70 ms** |
| max | **83.30 ms** |
| 样本帧数 | 56 |

同时确认：页面显示「1000 笔」，5 个 1402×792 canvas 均已挂载，说明笔迹
确实参与渲染（不是空画布）。

⚠️ 与 `docs/architecture.md` 里历史记录的 16.6ms / 20.1ms 不可直接比较：
那份数据来自有 GPU 的桌面环境，这里是 SwiftShader 软渲染。

## 4. 复现命令

```bash
npm ci
npm run build                 # 产出 out/
node scripts/serve-out.mjs &  # 静态服务器 :4173

npm run baseline:compute      # 计算基线
PW_CHROME_PATH=/opt/google/chrome/chrome npm run baseline:web   # Web 基线
npm run bundle:check          # 包体门禁
npm run e2e                   # Playwright 冒烟（含 Worker 启动验证）
```

> 沙箱/CI 无法下载 Playwright 浏览器时，可用 `PW_CHROME_PATH` 指向系统
> Chrome；CI 里仍走 `npx playwright install --with-deps chromium`。
