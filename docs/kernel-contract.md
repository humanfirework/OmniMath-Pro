# 内核契约（P1）

`src/kernel` 是 OmniMath 的统一数学内核。UI、Agent、测试都只通过能力 id
调用它，不再直接依赖 mathjs、求解器或绘图采样实现。

## 1. 分层与依赖方向

```
components / hooks
        │  （只认能力 id 与 MathValue）
        ▼
src/kernel-client        Worker 客户端（懒启动 / 超时 / 取消 / 回退）
        │
        ├─ Worker ──► src/kernel/worker ──► capabilities（实现）
        │                                      │
        └─ 回退线程（动态 import）─────────────┘
                                               ▼
                                      src/kernel/engines/legacy
                                               │
                                               ▼
                                        src/lib/engine（旧实现）
```

硬约束（`npm run arch:check` 可执行校验）：

1. `src/kernel` 不得 import React / Next / components / store；
2. `src/kernel/index.ts` 及其依赖链不得静态触达 `engines/` 与具体能力实现
   （否则 mathjs 会进首屏）；
3. `src/lib` 不得反向 import `src/components`（历史 2 处白名单）；
4. mathjs 只允许出现在 `src/lib/engine/**`、`src/kernel/engines/**`、
   `src/kernel/worker/**` 与基线的历史白名单文件。

## 2. 表达式（AST）

```ts
type ExprNode =
  | { kind: 'num'; value: number; raw: string }
  | { kind: 'sym'; name: string }
  | { kind: 'unary'; op: '+' | '-'; arg: ExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '^' | '%' | 'and' | 'or' | 'xor'; left; right }
  | { kind: 'rel'; op: '=' | '==' | '<' | '<=' | '>' | '>=' | '!='; left; right }
  | { kind: 'call'; callee: ExprNode; args: ExprNode[] }
  | { kind: 'index'; object: ExprNode; index: ExprNode[] }
  | { kind: 'array'; rows: ExprNode[][] }
  | { kind: 'object'; props: Array<{ key: string; value: ExprNode }> }
  | { kind: 'lambda'; params: string[]; body: ExprNode }
  | { kind: 'block'; body: ExprNode[] }
  | { kind: 'raw'; source: string }; // 兜底，保证任何输入都可遍历
```

`Expr = { root, source, dialect }`，`source` 是唯一真相，AST 可随时重建。
`fromMathjs(node)` 做 mathjs 节点 → 内核 AST 的翻译（鸭子类型，不 import
mathjs 运行时）；`printExpr(node)` 反向打印。

## 3. 值（MathValue）

| kind | 关键字段 | 说明 |
| --- | --- | --- |
| `number` | `value` | IEEE754 双精度 |
| `complex` | `re`, `im` | 不用 mathjs Complex 对象，便于克隆 |
| `bool` / `string` | `value` | |
| `matrix` | `rows`, `cols`, `data: Float64Array`, `dtype` | `complex128` 时 `[re,im]` 交错 |
| `unit` | `value`, `unit` | |
| `interval` | `lo`, `hi`, `loOpen?`, `hiOpen?` | |
| `set` | `items: MathValue[]` | 解集 |
| `function` | `name`, `params`, `source?` | 用户函数 |
| `symbolic` | `source`, `latex?`, `ast?` | 积分原函数、化简式 |
| `distribution` | `name`, `params` | 概率分布 |
| `dataset` | `values: Float64Array` | 统计样本 |
| `table` | `columns`, `rows` | 表格型结果 |
| `curve2d` | `mode`, `points: Float64Array`, `count`, `range`, `expression?` | 点按 `[x0,y0,x1,y1,…]`，NaN = 断点 |
| `surface3d` | `vertices: Float32Array`, `resolution`, 范围 | |
| `error` | `code`, `message` | 失败值 |

所有值都可结构化克隆，跨 Worker 不需要 JSON 序列化。

## 4. 结果信封

```ts
interface KernelResult<V extends MathValue = MathValue> {
  ok: boolean;
  value: V | null;
  display: { text: string; latex?: string };
  diagnostics: Diagnostic[];   // { code, severity, message, hint?, span? }
  steps?: Step[];              // { id, title, latex, detail? }
  meta: {
    capability: string;
    capabilityVersion: string;
    durationMs: number;
    engine: 'worker' | 'thread' | 'unknown';
    aborted?: boolean;
    timedOut?: boolean;
    truncated?: boolean;
  };
}
```

约定：能力**永不 throw**。解析错误、超时、取消、内部异常都以
`ok: false` + `diagnostics` 返回，UI 只根据 `code` 决定文案。

## 5. 能力（capability）

```ts
interface KernelCapability<I, O extends MathValue> {
  id: string;                 // 稳定契约，例如 'plot.sample2d'
  version: string;
  title: string;
  description: string;        // 给 AI 的能力说明
  inputSchema: ZodType<I>;    // 输入校验
  outputKinds: MathValueKind[];
  workerSafe: boolean;
  timeoutMs: number;
  examples: Array<{ input: unknown; note?: string }>;
  run(input: I, ctx: KernelContext): Promise<KernelResult<O>> | KernelResult<O>;
}

interface KernelContext {
  scope: Record<string, unknown>;
  profile: { dialect: 'omnimath' | 'python' | 'matlab'; logBase: 10 | 'e'; angleUnit: 'rad' | 'deg' };
  signal?: AbortSignal;
  onProgress?: (p: { capability: string; phase: string; done: number; total: number }) => void;
}
```

注册表负责：zod 校验 → 超时/取消 → 错误归一化 → 结果 meta 补全，
并提供 `list()` / `describeForAI()` 供 UI 与 Agent 自省。

### P1 已实现能力

| id | 输入 | 输出 | 说明 |
| --- | --- | --- | --- |
| `core.evaluate` | `{ input, mode?, scopeSnapshot?, wantSteps? }` | number / complex / matrix / symbolic / curve2d | P1 复用旧 `evaluateExpressionAsync`，保留赋值、绘图分发、微积分动词语义 |
| `core.simplify` | `{ input, wantSteps? }` | symbolic | 使用保持 `log = ln` 的独立 mathjs 实例，避免符号系数被产品语义污染 |
| `plot.sample2d` | `{ expression, range, mode?, count?, extraScope? }` | curve2d | 复用 `sampleFunction`，支持进度与取消，NaN = 断点 |
| `linalg.det` | `{ matrix: number[][] }` | number | zod 校验方阵，输出非有限值时返回 `E_NON_FINITE` |

## 6. Worker 协议

```ts
type WorkerRequest =
  | { type: 'invoke'; id; capability; input; timeoutMs?; scope? }
  | { type: 'cancel'; id }
  | { type: 'ping'; id }
  | { type: 'describe'; id }
  | { type: 'reset' };

type WorkerResponse =
  | { type: 'ready'; capabilities: string[] }
  | { type: 'result'; id; result: KernelResult }
  | { type: 'progress'; id; progress }
  | { type: 'pong'; id }
  | { type: 'described'; id; text }
  | { type: 'fatal'; id; diagnostic };
```

客户端行为：

- 懒创建 Worker（`new Worker(new URL('../kernel/worker/math.worker.ts', import.meta.url), { name: 'omnimath-kernel' })`）；
- 每次调用独立超时，超时先发 `cancel` 再返回 `E_TIMEOUT`；
- `AbortSignal` 取消返回 `meta.aborted = true`；
- Worker 不可用 / 崩溃 / 创建失败时，**动态 import** 能力实现并回退同线程，
  结果 `meta.engine = 'thread'`；回退不影响首屏包体。

## 7. 开关与回滚

| 开关 | 取值 | 优先级 |
| --- | --- | --- |
| URL | `?kernel=1` / `?kernel=0` | 最高 |
| localStorage | `omnimath:kernel = '1' \| '0'` | 中 |
| 环境变量 | `NEXT_PUBLIC_OMNIMATH_KERNEL=1` | 低 |
| 默认 | 关闭（旧引擎） | — |

`src/lib/engine/index.ts` 同时导出旧 API 与 `*ViaKernel` 异步入口；
关闭开关时后者直接调用旧实现，行为与 P0 完全一致。
