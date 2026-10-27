/**
 * Function category node definitions.
 * 从 pipelineEngine.ts 拆分而来，行为保持完全一致。
 */

import { math, getEvalScope } from '@/lib/engine/mathInstance';
import type { NodeTypeDef } from '../pipelineEngine';
import { toNumber } from './helpers';

/**
 * 函数名 → 实现。**这份表就是唯一的一份白名单**：
 * execute 与导出脚本都从这里取名字，所以不存在"面板上有、脚本里没有"或
 * "脚本写出、图上算不出"的两套清单。
 */
export const FN_IMPLS: Record<string, (v: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  exp: Math.exp, log: (v) => Math.log10(v),
  ln: (v) => Math.log(v), sqrt: Math.sqrt,
  abs: Math.abs, cbrt: Math.cbrt, sinh: Math.sinh,
  cosh: Math.cosh, tanh: Math.tanh, floor: Math.floor,
  ceil: Math.ceil, round: Math.round,
};

export const FN_NAMES = Object.keys(FN_IMPLS);

/**
 * 脚本语言里**确实存在**的那部分名字。刻意不等于 FN_NAMES：
 *  - `ln` 只是这个节点自己的标签（execute 里映射到 Math.log），脚本里没有 `ln`；
 *  - `log` 两边都存在，但本项目的共享 scope 把 `log` 覆盖成 10 为底 ——
 *    这一点由对分测试实测，而不是靠我记着覆盖过。
 * 不在这里名字一律不翻译（进未覆盖清单），因为写出一个语言里没有的函数名
 * 就是 §46 那条规矩要防的"看起来像代码的一句话"。
 */
export const FN_SCRIPT_SAFE: ReadonlySet<string> = new Set<string>(FN_NAMES.filter((n) => n !== 'ln'));

export const functionNodes = {
  'function-apply': {
    type: 'function-apply',
    category: 'function',
    labelKey: 'npFunctionApply',
    icon: 'FunctionSquare',
    color: 'rose',
    inputs: [{ id: 'x', labelKey: 'npPortX', type: 'number' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { fn: 'sin', customExpr: '' },
    execute: (inputs, config) => {
      const x = toNumber(inputs.x);
      const fn = String(config.fn ?? 'sin');
      let r: number;
      if (fn === 'custom') {
        const expr = String(config.customExpr ?? 'x');
        r = Number(math.evaluate(expr, getEvalScope({ x })));
      } else {
        // 以前这里是 `fnMap[fn] ?? Math.sin`：**不认识的名字静默算正弦**。
        // 一个写错的函数名（旧存档里改过名、AI 建图时给了 `sqrt2`、面板选项换过法）
        // 不会报错、不会有任何提示，只会给出一个看起来完全合理的错数 ——
        // 这就是 §32 那一类里最坏的一种。改成如实失败：节点进 error 并带上名字与可选清单。
        const f = FN_IMPLS[fn];
        if (!f) {
          throw new Error(
            `未知函数 "${fn}"。可选：${FN_NAMES.join(', ')}，或 custom + 表达式`,
          );
        }
        r = f(x);
      }
      return { result: r };
    },
    /**
     * 脚本侧只翻译**白名单里的名字**，且名字直接取自 execute 用的那一份表。
     * `custom` 拒绝翻译：把 `customExpr` 文本塞进脚本不是同一件事
     * （表达式里的 `x` 靠运行期 scope 绑定，脚本里没有那个绑定）。
     * 未知名字在 execute 里现在会抛错，这里也一律 null —— 两处不各写一套判断。
     */
    toScript: (c) => {
      if (!c.wired('x')) return null;
      const fn = c.str('fn', 'sin');
      if (!FN_SCRIPT_SAFE.has(fn)) return null;
      return `${c.out('result')} = ${fn}(${c.in.x})`;
    },
  },

  'log-base': {
    type: 'log-base',
    category: 'function',
    labelKey: 'npLogBase',
    icon: 'LogIn',
    color: 'rose',
    inputs: [
      { id: 'x', labelKey: 'npPortX', type: 'number' },
      { id: 'base', labelKey: 'npPortBase', type: 'number' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { base: 2 },
    /**
     * 底数此前只能在表达式里写 `log(x, b)` 或改全局 `log` 语义 —— 节点有 `base`
     * 输入端口，但没接面板时只能用默认值 2。0 与 1 是非法底数，min/max 挡不住 1，
     * 所以 execute 里的取值处理才是真相；这里把范围收到正数以免明显误填。
     */
    configSchema: [
      { key: 'base', label: '对数底数（>0 且 ≠1）', type: 'number', min: -1e6, max: 1e6, step: 0.5, default: 2 },
    ],
    execute: (inputs, config) => {
      const x = toNumber(inputs.x);
      // base 优先取输入端口，回退到 config.base（默认 2）。
      const baseRaw = inputs.base;
      const base = baseRaw !== undefined ? toNumber(baseRaw) : Number(config.base ?? 2);
      if (x <= 0 || base <= 0 || base === 1) return { result: NaN };
      return { result: Math.log(x) / Math.log(base) };
    },
  },

  hypotenuse: {
    type: 'hypotenuse',
    category: 'function',
    labelKey: 'npHypotenuse',
    icon: 'Triangle',
    color: 'rose',
    inputs: [
      { id: 'a', labelKey: 'npPortA', type: 'number' },
      { id: 'b', labelKey: 'npPortB', type: 'number' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      const a = toNumber(inputs.a);
      const b = toNumber(inputs.b);
      return { result: Math.hypot(a, b) };
    },
  },

  sign: {
    type: 'sign',
    category: 'function',
    labelKey: 'npSign',
    icon: 'PlusMinus',
    color: 'rose',
    inputs: [{ id: 'x', labelKey: 'npPortX', type: 'number' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      const x = toNumber(inputs.x);
      return { result: Math.sign(x) };
    },
  },

  'degrees-radians': {
    type: 'degrees-radians',
    category: 'function',
    labelKey: 'npDegreesRadians',
    icon: 'RefreshCw',
    color: 'rose',
    inputs: [{ id: 'x', labelKey: 'npPortX', type: 'number' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { direction: 'to-rad' },
    // 取值与 execute 的 `direction === 'to-deg'` 分支一致：只有这两向。
    configSchema: [
      {
        key: 'direction',
        label: '换算方向',
        type: 'select',
        options: [
          { value: 'to-rad', label: '角度 → 弧度' },
          { value: 'to-deg', label: '弧度 → 角度' },
        ],
        default: 'to-rad',
      },
    ],
    execute: (inputs, config) => {
      const x = toNumber(inputs.x);
      const direction = String(config.direction ?? 'to-rad');
      if (direction === 'to-deg') {
        return { result: (x * 180) / Math.PI };
      }
      return { result: (x * Math.PI) / 180 };
    },
  },
} satisfies Record<string, NodeTypeDef>;
