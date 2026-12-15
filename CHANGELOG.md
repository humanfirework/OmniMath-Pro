# Changelog

OmniMath Pro 的逐轮变更记录。架构决策、模块边界与「不做什么」见
[docs/architecture.md](docs/architecture.md)；性能数字见
[docs/perf-baseline.md](docs/perf-baseline.md)；内核契约见
[docs/kernel-contract.md](docs/kernel-contract.md)。

## [Unreleased] — P0 基线固化 + P1 内核契约

这一轮**不改 UI**，目标是把重构的地基固定下来：先有可复现的基线与门禁，
再让新内核以「可切换、可回滚」的方式接进来。

### P0 —— 基线与质量门禁

- 计算基线脚本 `bench/compute.bench.ts`（vitest bench）：标量求值、
  2000 点 2D 采样、128×128 3D 网格、符号积分四个热点；
- Web 基线脚本 `scripts/measure-web-baseline.mjs`：冷启动 + 1000 笔迹
  缩放的 rAF 帧间隔（avg / P95 / max）；
- 包体预算门禁 `scripts/bundle-budget.mjs`：首屏 JS 与全量 JS 的
  raw / gzip 双口径，基线在 `scripts/budget-baseline.json`；
- 架构门禁 `scripts/arch-check.mjs`：mathjs 白名单、`lib → components`
  反向依赖、kernel 纯度、主线程安全入口不得静态触达实现层；
- 覆盖率门禁 `scripts/coverage-check.mjs`：读取
  `coverage/coverage-summary.json`，按 `scripts/coverage-baseline.json`
  做棘轮；
- Playwright 冒烟 `e2e/smoke.spec.ts` + `playwright.config.ts`：直接测
  `out/` 静态产物（`scripts/serve-out.mjs` 起服务），校验页面可加载、
  深链可直达、无未捕获异常；
- `golden corpus`：`bench/golden/corpus.json` 冻结 20 个关键用例的
  数值/点集指纹，`src/kernel/__tests__/golden.test.ts` 负责校验与再生成
  （`GENERATE_GOLDEN=1`）；
- 差分测试 `src/kernel/__tests__/differential.test.ts`：内核能力与旧
  引擎逐项对比（求值数值、化简字符串、采样点集、行列式）；
- CI（`.github/workflows/ci.yml`）新增 arch-check、覆盖率门禁、包体预算
  与 Playwright 冒烟；发布流水线 `release.yml` 未改动。

### P1 —— 统一数学内核（`src/kernel`）

- AST：`ast/types.ts`（num/sym/unary/binary/rel/call/index/array/object/
  lambda/block/raw）+ `walk` / `printExpr` / `fromMathjs`，不依赖 mathjs 运行时；
- 统一值类型：`values/types.ts` 的 `MathValue`（number / complex / bool /
  string / matrix / unit / interval / set / function / symbolic /
  distribution / dataset / table / curve2d / surface3d / error），
  矩阵与曲线一律 TypedArray，可直接结构化克隆跨 Worker；
- 结果信封：`KernelResult`（ok / value / display / diagnostics / steps /
  meta），错误只走 `Diagnostic`，不再 throw 到 UI；
- 能力注册表：`capabilities/registry.ts`（zod 输入校验、超时、取消、
  错误归一化、`describeForAI()` 自省）；
- 首批四个能力：`core.evaluate`、`core.simplify`、`plot.sample2d`、
  `linalg.det`（P1 复用旧引擎实现，先保证语义一致）；
- Worker：`worker/math.worker.ts` + `worker/protocol.ts`（请求/响应配对、
  cancel、progress）；
- 客户端：`src/kernel-client/client.ts`（懒创建 Worker、超时、取消、
  进度转发、Worker 不可用时**动态** import 回退同线程）+
  `hooks.ts`（`useKernel` / `useKernelStatus` / `useCapability`）；
- 旧引擎 facade：`src/lib/engine/legacy.ts` 保存原导出，
  `src/lib/engine/index.ts` 改为 `legacy + kernel-bridge`；开关
  `?kernel=1` / `localStorage['omnimath:kernel']` /
  `NEXT_PUBLIC_OMNIMATH_KERNEL`，默认关闭，随时可回滚；
- `sampleFunction` 新增可选第 5 个参数（`extraScope` / `signal` /
  `onProgress`），旧四参调用完全不变；
- 主线程不再新增 mathjs 依赖：首屏 JS 370.3KB gzip（+1.6KB），
  mathjs 与能力实现只出现在惰性 chunk（Worker 与回退块）。

---

## 历史记录（P0–P2 路线明细）

### P0（已完成）
  - Canvas 墨迹引擎、50 步撤销、套索/多选、三种笔刷、两种橡皮；
  - 紧凑活动栏 + 专注模式（F11 可把白板/蓝图扩展为全宽，再按 F11 返回原视图）+ 并排视图；
  - Studio 首页、紧凑矩阵实验室；新用户默认落在 Studio 首页而不是代码编辑器；
  - Math Notes MVP：手写 `2+3`、`y=x^3` → 计算/图像卡；
  - 个人字形库（高置信本地自适应）；
  - 修复并排视图高度为 0、3D 启动即建 WebGL、状态栏/编辑器重复信息；
  - 工作台先加载 + 短启动动画（可交互 5.9s → 0.95s）；
  - PWA 清单与图标、墨迹视口裁剪、傅里叶形状兜底；
  - 蓝图 `shape-classify` 节点：傅里叶形状特征（圆/椭圆/矩形/三角形）接入轮廓管线，结果面板标注图形类型；
  - 蓝图 `blueprint-parse` 节点：节点框（空心取内孔、去重边框环）+ 连线（两端吸附到两个节点），结果面板 N1/N2 标注，附「手绘蓝图识别」模板；
  - 手机端：首页标签 + 全宽工具视图（矩阵/蓝图/统计等可进入，返回键回到四标签工作台）；
  - 桌面全屏视图标题栏可一键隐藏编辑器，节点卡片默认折叠配置、保留结果摘要；
  - 全屏工具视图（白板/蓝图/矩阵/求解/统计/控制/学习）进入时自动收起代码编辑器、工具占满窗口，返回工作台时恢复；编辑器隐藏时状态栏不再显示「N 行 · 模式」；
  - 3D 视图按场景包围盒自动取景（之前固定相机距离，默认 [-5,5] 曲面边缘被裁掉），雾随取景距离缩放；
  - 编辑器工具栏容器查询自适应：面板变窄时模式切换收为下拉、隐藏统计与重置/清空，运行按钮保留；
  - 标题栏「文件/编辑/视图/帮助」改为真实下拉菜单：打开文件浏览器、运行/清空/符号面板、面板显隐与主题、命令面板/快捷键/关于；打开文件与运行脚本走现有 store 与事件，不新增耦合；
  - 手绘图形识别默认开启；修复矩形误差把框内点计为 0 导致圆/正方形被误判为矩形的问题，判定抽成 `src/lib/ink/shapeRecognize.ts` 并补单测（圆、正方形、长方形、三角形、直线）；
  - 「恢复默认设置」同时清除 `react-resizable-panels:*` 缓存的面板尺寸（之前重置后分栏仍停留在被拖坏的比例）；
  - 白板偏好跨会话保留：笔刷、颜色、线宽、形状识别开关、数学模式写入 settingsStore（刷新后自动恢复）；笔画落盘改为 350ms 防抖，并在卸载 / 页面隐藏前 flush，大画布连续书写不再每笔同步序列化；
  - Studio 首页在手机端预留底部空白，滚到底时卡片不会被悬浮计算器遮住；
  - 编辑器交互修正：Enter 正常换行、Ctrl/Cmd+Enter 运行（全局「运行」快捷键同步迁移）；Tab/Shift+Tab 缩进不再把焦点移出编辑器；清空内容后编辑器不再被「没有打开的文件」空状态替换，空编辑器显示占位示例；
  - 编辑器选区动作条：选中代码后在选区旁浮出「运行 / 解释 / 简化 / 画图」，运行只执行选中行（手机端执行后自动切到预览）；解释与简化把选区打包成 prompt 送入 AI 面板（自动切到 AI 标签并保证预览可见），画图在本地解析 `f(x)` / `y = f(x)` 直接生成 2D 曲线，不需要 API Key；动作条按编辑器容器边界定位，避开工具栏，点击外部自动收起；
  - 修复 2D 绘图与分面图空白：卸载（含 React StrictMode 的假卸载）取消 rAF 后没有复位「已排队」标记，重新挂载后再也不会调度重绘，canvas 停在默认 300×150；现在卸载时同时清空 raf id 并复位标记，曲线 / 网格恢复；
  - 修复 3D 曲面被拉成长带：脚本 `plot3d(...)` 之前把 2D 的 yRange `[-50,50]` 当成自变量 y 的定义域；现在 3D 的 x / y 使用同一范围（`buildPlotConfig` 收口并补单测），sin(x)cos(y) 恢复成正常的波浪曲面；
  - 手机端白板去重：顶部只保留「白板 / 数学模式 / 更多」，工具、颜色、线宽统一由底部浮动笔栏承担，窄屏不再出现两套重复控件、工具栏也不再折成两行；
  - 手机端侧边面板补上横向面板标签条（历史 / 变量 / 文件 / 公式库 / 线代 / 求解 / 统计）与关闭按钮，之前手机没有活动栏、只能停在单一面板；
  - 手机端从选区「画图 / 解释」会自动切到「预览」标签（解释还会切到 AI）；AI 标签激活时隐藏悬浮计算器，不再压住输入框与发送键；
  - 历史记录「载入编辑器」会确保编辑器真的可见：桌面端编辑器被隐藏时自动展开，手机端直接切到编辑器标签（之前内容写进去了，但用户还停在侧栏）；
  - 命令面板补齐「工具视图」分组（首页 / 工作台 / 白板 / 蓝图 / 线代 / 求解 / 统计 / 控制 / 学习），与活动栏使用同一套本地化名称，中文、英文都能直接搜到；移除硬编码的 Workbench / Pipeline 条目；
  - 手机端可进入设置：语言菜单新增「设置」，命令面板也新增「设置」命令（之前手机没有菜单栏，设置入口完全不可达）；设置 / 命令面板打开时悬浮计算器自动让位；
  - 「运行到独立浮窗」：脚本（或编辑器选区）可运行到可拖动的独立结果浮窗，而不是挤进预览面板；入口在标题栏「编辑」菜单与命令面板（中英文都可搜）；浮窗宿主 `RunResultsHost` 从蓝图视图提升到 Workbench 全局挂载，桌面 / 手机 / 手机全屏三个分支都能用，初始位置避开标题栏（手机上为 260px 宽，按屏幕左上角偏移层叠）；
  - 首屏不再加载 mathjs：`EditorPanel / PreviewPanel / SidePanel / SettingsPanel` 改为按需加载（`LazyPanels`），工作台 store 的变量恢复 / 删除 / 清空改用动态导入，采样默认值与结果精度拆到 mathjs-free 的 `plotDefaults.ts` / `formatDefaults.ts`；首屏 JS 由约 2.54 MB 降到约 0.98 MB（gzip 约 0.77 MB → 0.31 MB），Studio 首页、悬浮计算器、白板、手机五标签均不再等待 mathjs；首次进入工作台或第一次求值时才下载引擎；
  - Studio 首页底部新增「最近使用」：最近两个文件（名称 + 正文首条有效行）与最近两条计算记录（表达式 + 结果）按时间混排，最多 4 项；点击文件直接打开，点击记录把表达式载入编辑器并进入工作台（手机端自动切到编辑器标签），首页不再只有入口卡片、看不到上次做到哪；
  - 横屏手机（如 844×390）不再掉进桌面三栏布局：`useIsMobile` 除宽度外同时判断「矮屏 + 粗指针」，改走手机五标签；悬浮计算器在手机上按 JS 判定的 `isMobile` 抬高默认位置，不再压住底部「预览」标签；
  - 进入全屏工具视图（白板 / 蓝图 / 矩阵 / 求解 / 统计 / 控制 / 学习）时，首帧不再渲染编辑器：自动收起编辑器的 effect 在提交后才生效，若这一帧就渲染会白下载编辑器 + mathjs 的 chunk；现在先用空占位等 effect，用户之后手动再打开编辑器时正常加载（实测进入白板只下载约 395 KB JS，不再包含 1.5 MB 的 mathjs）；
  - 设置面板改为「打开时才挂载」，持久化设置改在 Workbench 启动时主动 `loadFromStorage()`（之前依赖设置面板常驻来触发，改成按需加载后字号 / 白板偏好会延迟生效）；store 恢复变量时先判断 `variables` / `plotParams` 是否非空，空对象不再触发 mathjs 预加载；
  - 编辑器行尾结果胶囊：运行后每行末尾直接显示结果摘要（图像 / 数值 / 错误），编辑或切换文件即清空；长结果截断并用悬停显示全文，选区运行按选区起始行回填到正确行；手机上胶囊自动换行到代码下方，不再需要每次切到预览确认结果；
  - 首次启动的示例脚本改由 store 在 `loadFromStorage` 阶段写入（`lib/editor/defaultScript.ts`）：编辑器改为按需加载后，原初始化逻辑会晚于 store 的自动保存，导致首次启动误判「已有存储」而显示空白；
  - PWA / 离线：生产 Web 端注册 app shell Service Worker（`public/sw.js`），导航 network-first、静态资源 stale-while-revalidate；首次访问用 Resource Timing 把实际加载的哈希 chunk 交给 SW 缓存（只靠 `script[src]` 会漏掉 Next 的 async 入口）。Tauri 与开发模式自动跳过；manifest 里的 `?view=whiteboard` / `?view=linalg` 快捷方式现在会在启动时直达对应工具并清理 query（实测离线重载后 JS 仍可交互）；
  - 白板数学卡片 / 识别面板改为按需加载：未写数学时白板不再下载 mathjs；识别文本先立即显示，解析错误等引擎加载后再补；手机默认画布首屏 JS 约 367 KB（此前会连带加载 mathjs 等约 1.5 MB+）；
  - 可选 GitHub Gist 云同步（BYO Token，私密 Gist）。
  - 编辑器当前行公式预览改为纯本地排版（`lib/editor/liteLatex.ts`，无 mathjs）：光标移进表达式行不再触发引擎下载，预览即时出现；预览从占据一整行高度、随光标出现 / 消失的横条改为编辑器右下角的浮动「公式镜头」，不再让代码上下跳动（实测进入工作台 + 移动光标均未请求 mathjs，运行默认脚本后才追加 7 个 chunk）；
  - 侧栏头部常驻四个高频面板图标（历史 / 变量 / 文件 / 公式库），打开侧栏即可一键切换，不必再去「全部工具」菜单里找；手机端仍使用可横向滑动的完整标签条；
  - 手机 PWA 快捷方式 `?view=home` / `?view=workbench` 真正落到首页 / 编辑器标签（之前手机固定打开画布）；Studio 首页的「代码画图 / 函数画图」卡片在手机上也会切到编辑器，不再出现「点了没反应」；
  - 手机白板隐藏冗余的底部状态条（工具 / 颜色 / 线宽已在底部笔栏），把高度还给画布；`SymbolPalette` 改为直接从纯符号表导入，避免侧栏面板把整个 mathjs 引擎图拖进工作台首屏。
  - 白板图形识别修复「写什么都会变直」：`recognizeShape` 之前把所有不闭合笔迹直接判为 `line`，手写字母、正弦曲线、圆弧都会被拉成一条直线。现在不闭合笔迹只有真正接近直线段（最大偏离 ≤ max(3px, 弦长 8%)）才吸附，其余保持原始笔迹；圆 / 矩形 / 三角形 / 直线的识别保持不变（已补回归测试与浏览器实测）。
  - Demos 绘图提交后自动切到「2D 绘图」并展开预览：之前曲线已写入 store，但右侧仍停在「公式 / 暂无结果」，用户按 Enter 后会以为绘图失败；手机端同时切到「预览」标签，面板无图像时新增引导空状态。
  - 3D 视图取景与轴向修复：默认改为数学惯例的 z 朝上（之前用 three.js 的 y 朝上，定义域的 y 被当成竖直方向）；相机距离改按「以 z 中点为观察目标 + 包围球半径」计算，`OrbitControls.maxDistance` 随场景放大（之前写死 40，x²+y² 这类 z 到 50 的曲面与 z 轴会被裁出视口）。实测 `sin(x)*cos(y)` 完整居中、`x²+y²` 整条 z 轴可见。
  - 桌面默认分栏从 50/50 改为「紧凑 58/42、放大 36/64」：写代码时编辑器拿到更多宽度，预览仍可一键放大；全屏工具（白板 / 蓝图 / 矩阵等）的容器标题条从 36px 压到 32px，去掉重复的「并排视图」与文字按钮，只保留视图名 + 编辑器 / 专注 / 关闭三个图标。
  - `package-lock.json` 重新同步（补齐 sharp 的 @emnapi 可选依赖），`npm ci` 在干净环境可直接安装；CI 仍使用 `npm ci`。
  - 矩阵实验室的「转置 / 逆矩阵」修复：mathjs 对普通数组入参返回普通 `number[][]`（没有 `toArray()`），之前无条件调用 `.toArray()` 导致两个按钮必然报 `e.toArray is not a function`；现在统一用 `toMatrixArray()` 兼容数组与 Matrix 两种返回。实测 3×3 单位阵的行列式 / 转置 / 逆 / 秩 / 特征值全部正确（1 / I / I / 3 / 1,1,1）。
  - 蓝图连线识别放宽吸附：手绘连线两端常与节点留 20–40px 空隙，而节点轮廓内缩 3px 后，旧的 `snapDistance = minNodeSize`（30px）刚好漏判成两个孤立节点。默认改为 `max(18, 1.5×minNodeSize)`，模板显式用 45px；补「33px 间隙仍能连成 N1→N2」回归测试。端到端实测：上传两矩形 + 一条留缝连线的 PNG，输出「节点 2 · 连线 1」、3 条曲线并在预览中画出连接线。
  - 首屏字体栈改为「Inter + 系统 CJK 优先（PingFang / 冬青黑体 / 微软雅黑 / Noto Sans CJK SC），自托管 Noto Sans SC 仅作最后回退」：中文不再强制下载按 unicode-range 拆分的 29 个 Noto 分片。实测首页传输 2.83 MB → 1.94 MB（字体 981 KB → 93 KB，请求数 46 → 17），工作台 3.40 MB → 2.51 MB（字体 1055 KB → 166 KB）。无 CJK 系统字体的精简 Linux / Tauri webview 仍会回退到自托管 Noto，不会出现方框。
  - 本轮端到端验收记录：手写「1 + 1」停笔 1 秒后识别并算出 2（置信度 70%）；手写「x」后在卡片中改为 `x²`，矢量图实时变成抛物线；手机 `?view=home` / `?view=workbench` 分别落到首页 / 编辑器，白板状态条已隐藏；统计描述（均值 3.3、中位数 3.25、样本标准差 1.1155）与求解器（x²−5x+6 的 Δ=1、根 2/3）结果正确。
### P1（进行中，历史条目）
  - 嵌套分数已落地（递归分母/分子，外包分数条去重）；单笔画根号已落地（V 形折线 + 顶部横杠 → `sqrt(...)`，被开方内容含分数 token）；多位指数已落地（x²³ → `x^(23)`，按基准字形判定）；下标已落地（x₂ → `x_2`，显示为 Unicode 下标 x₂，阈值严格避免把高低抖动误判）；同一基座的上下标组合已落地（x₁² / x²₁ 与笔顺无关，统一归一化为 `x_1^2`，上下标之后仍正确补乘号）；
  - 套索缩放旋转（已落地）；
  - 手写数学卡片的函数图像从「只能滚轮缩放」补齐为「拖动平移 + 滚轮缩放 + 双击复位」：平移按 rAF 节流（父组件每帧最多重采样一次），横向范围换算抽到 `src/lib/plots/plotRange.ts` 纯函数并补单测；卡片本身不会被误拖走（画布区域阻止冒泡）；
  - 手写结果字形统一：卡片结果优先回放用户自己的笔迹（`HandwritingText`），用户没写过的字符用本地手写字体 OmniHand（Caveat，约 50 KB）回退；Canvas 绘制前显式 `document.fonts.load`，避免首次渲染退到系统字体且之后不再重画；
  - AI 动作层：数学笔记解释、编辑器选区动作（解释 / 简化 / 画图）已落地；
  - AI 请求改为排队派发：全屏工具视图（蓝图 / 求解器 / 线代）里的就地输入会先回到工作台的 AI 标签，面板挂载后再消费队列；编辑器选区解释 / 简化与结果解释同样走队列，避免「事件在 AI 面板挂载前派发」导致请求丢失（StrictMode / 布局切换下的重挂载也不丢）；
  - 同步文件夹已落地；记录级合并已落地（历史/绘图/曲线集按 id 并集，变量按名称补全，冲突保留本机）；GitHub Gist 云同步已落地（BYO Token，私密 Gist）；
  - 云同步现在包含代码文件树：快照新增可选 `files`（旧快照兼容），文件正文从 IndexedDB 读出随快照上传；拉取时按节点 id + `updatedAt` 合并（本机较新则保留），文件夹保留本机展开状态，父节点缺失自动挂到根，失效的打开标签会被清理；Gist 与同步文件夹两条链路都已接入，合并结果在 toast 里给出「文件 +N / 更新 N」；
  - 启动时云检查（可选，默认关闭）：设置里开启后，启动 2.5s 后读取 Gist 的 `updated_at`，比上次检查新时弹一条带「合并」动作的提示，不会自动覆盖本机；用户点合并才拉取并按记录 + 文件树合并，成功后记录检查时间避免重复提示；网络 / Token 错误全程静默，离线启动不受影响；
  - 面板布局持久化已落地：每个 ResizablePanelGroup 用 autoSaveId 记录尺寸，拖动分栏后刷新仍保持；并排视图与专注模式负责不同密度的分屏形态。
### P2（计划）
  - Android 真机与手写延迟测量、原生笔插件（如需要）；
  - 更细粒度的记录级同步（跨设备实时推送、冲突可视化）；
  - 蓝图语义层：图结构规则已落地（连通块 / 孤立节点 / 闭环 / 叶子，进入 `blueprint-parse` 摘要，便于发现没画全的连线与被误识别的框）；文字标签 OCR 仍待做，在已落地的形状特征之上继续做。
