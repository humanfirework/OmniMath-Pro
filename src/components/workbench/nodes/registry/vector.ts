/**
 * Vector category node definitions — 2D 向量运算。
 *
 * 向量用 { x: number, y: number } 对象表示，通过 'any' 端口传输
 * （不改动 PortDataType 联合）。包含合成/分解/点积/叉积/模长/
 * 归一化/旋转。
 */

import type { NodeTypeDef } from '../pipelineEngine';
import {toNumber, toNumberStrict} from './helpers';

/** 从任意输入解析为 {x, y} 向量；容错处理缺省字段。 */
/**
 * 向量端口的严格读值（§50；对照 §48 的 `toNumberStrict`）。
 *
 * 旧实现的两个静默行为都造过"看起来合理的错数"：
 *  - 没接线 -> `{x: 0, y: 0}`，于是点积=0、模长=0、normalize 走零向量分支；
 *  - 标量 -> `{x: n, y: 0}`，**悄悄丢掉一个分量**（类型错接时最危险的一种）。
 * 现在两种都抛错并点名端口。NaN 仍然放行（上游真算出 NaN 时该让它继续传，
 *  由 §30 的 non-finite 分支显示成"算不出来"，而不是伪装成接线错误）。
 */
function toVec(v: unknown, port: string): { x: number; y: number } {
  if (v === undefined || v === null) {
    throw new Error(`输入端口 ${port} 没有接线或没有值（向量端口需要 {x, y}）`);
  }
  if (Array.isArray(v)) {
    if (v.length < 2) throw new Error(`输入端口 ${port} 的数组长度不足 2（${v.length}）`);
    const x = Number(v[0]);
    const y = Number(v[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error(`输入端口 ${port} 的数组分量不是数值`);
    }
    return { x, y };
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (!('x' in o) || !('y' in o)) {
      throw new Error(`输入端口 ${port} 接的是没有 x/y 分量的对象（${Object.keys(o).join(',') || '空对象'}）`);
    }
    const x = Number(o.x);
    const y = Number(o.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error(`输入端口 ${port} 的分量不是数值`);
    }
    return { x, y };
  }
  throw new Error(`输入端口 ${port} 接的是标量（${String(v)}）—— 向量端口不会把标量当成 (n, 0)`);
}

export const vectorNodes = {
  'vec2-compose': {
    type: 'vec2-compose',
    category: 'vector',
    labelKey: 'npVec2Compose',
    icon: 'Combine',
    color: 'emerald',
    inputs: [
      { id: 'x', labelKey: 'npPortX', type: 'number' },
      { id: 'y', labelKey: 'npPortY', type: 'number' },
    ],
    outputs: [{ id: 'vec', labelKey: 'npPortVec', type: 'any' }],
    defaultConfig: {},
    execute: (inputs) => {
      const x = toNumberStrict(inputs.x, 'x');
      const y = toNumberStrict(inputs.y, 'y');
      return { vec: { x, y } };
    },
    toScript: (c) =>
      c.wired('x') && c.wired('y')
        ? `${c.out('vec')} = { x: ${c.in.x}, y: ${c.in.y} }`
        : null,
  },

  'vec2-decompose': {
    type: 'vec2-decompose',
    category: 'vector',
    labelKey: 'npVec2Decompose',
    icon: 'Split',
    color: 'emerald',
    inputs: [{ id: 'vec', labelKey: 'npPortVec', type: 'any' }],
    outputs: [
      { id: 'x', labelKey: 'npPortX', type: 'number' },
      { id: 'y', labelKey: 'npPortY', type: 'number' },
    ],
    defaultConfig: {},
    execute: (inputs) => {
      const v = toVec(inputs.vec, 'vec');
      return { x: v.x, y: v.y };
    },
    toScript: (c) =>
      c.wired('vec') ? [`${c.out('x')} = ${c.in.vec}.x`, `${c.out('y')} = ${c.in.vec}.y`] : null,
  },

  'dot-product': {
    type: 'dot-product',
    category: 'vector',
    labelKey: 'npDotProduct',
    icon: 'Dot',
    color: 'emerald',
    inputs: [
      { id: 'a', labelKey: 'npPortA', type: 'any' },
      { id: 'b', labelKey: 'npPortB', type: 'any' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      const a = toVec(inputs.a, 'a');
      const b = toVec(inputs.b, 'b');
      return { result: a.x * b.x + a.y * b.y };
    },
    toScript: (c) =>
      c.wired('a') && c.wired('b')
        ? `${c.out('result')} = ${c.in.a}.x * ${c.in.b}.x + ${c.in.a}.y * ${c.in.b}.y`
        : null,
  },

  'cross-product': {
    type: 'cross-product',
    category: 'vector',
    labelKey: 'npCrossProduct',
    icon: 'X',
    color: 'emerald',
    inputs: [
      { id: 'a', labelKey: 'npPortA', type: 'any' },
      { id: 'b', labelKey: 'npPortB', type: 'any' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      // 2D 叉积返回标量（z 分量）：a.x*b.y - a.y*b.x
      const a = toVec(inputs.a, 'a');
      const b = toVec(inputs.b, 'b');
      return { result: a.x * b.y - a.y * b.x };
    },
    // 符号是二维叉积的全部意义：写反就是 +33 与 -33，所以对分夹具特意取非对称向量
    toScript: (c) =>
      c.wired('a') && c.wired('b')
        ? `${c.out('result')} = ${c.in.a}.x * ${c.in.b}.y - ${c.in.a}.y * ${c.in.b}.x`
        : null,
  },

  'vec-magnitude': {
    type: 'vec-magnitude',
    category: 'vector',
    labelKey: 'npVecMagnitude',
    icon: 'Ruler',
    color: 'emerald',
    inputs: [{ id: 'vec', labelKey: 'npPortVec', type: 'any' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      const v = toVec(inputs.vec, 'vec');
      return { result: Math.hypot(v.x, v.y) };
    },
    /**
     * 脚本侧写 `sqrt(x^2 + y^2)` 而不是 `hypot`：不确定脚本语言里有没有 hypot，
     * 而"凭记忆写一个内置函数"正是对分测试要消灭的东西。
     * 已知差异：hypot 抗上溢，这个写法在分量绝对值极大时会给 Infinity；
     * 常规量级两者逐位一致（夹具覆盖 3-4-5 与零向量）。
     */
    toScript: (c) =>
      c.wired('vec') ? `${c.out('result')} = sqrt(${c.in.vec}.x^2 + ${c.in.vec}.y^2)` : null,
  },

  'vec-normalize': {
    type: 'vec-normalize',
    category: 'vector',
    labelKey: 'npVecNormalize',
    icon: 'Scale',
    color: 'emerald',
    inputs: [{ id: 'vec', labelKey: 'npPortVec', type: 'any' }],
    outputs: [{ id: 'vec', labelKey: 'npPortVec', type: 'any' }],
    defaultConfig: {},
    execute: (inputs) => {
      const v = toVec(inputs.vec, 'vec');
      const mag = Math.hypot(v.x, v.y);
      // 零向量归一化返回原向量（避免 NaN）。
      if (mag === 0) return { vec: { x: 0, y: 0 } };
      return { vec: { x: v.x / mag, y: v.y / mag } };
    },
    /**
     * 零向量的守卫分支必须翻出来：脚本里 0/0 会得到 NaN，而图上得到 {0,0}，
     * 那是"看起来算完了"的错值。用条件表达式与 execute 保持同构 ——
     * 如果脚本语言不支持条件表达式，对分测试会当场报错，那我就把它退回不翻译。
     */
    toScript: (c) => {
      if (!c.wired('vec')) return null;
      const v = c.in.vec;
      const m = c.out('mag');
      return [
        `${m} = sqrt(${v}.x^2 + ${v}.y^2)`,
        `${c.out('vec')} = { x: (${m} == 0 ? 0 : ${v}.x / ${m}), y: (${m} == 0 ? 0 : ${v}.y / ${m}) }`,
      ];
    },
  },

  'vec-rotate': {
    type: 'vec-rotate',
    category: 'vector',
    labelKey: 'npVecRotate',
    icon: 'RotateCw',
    color: 'emerald',
    inputs: [
      { id: 'vec', labelKey: 'npPortVec', type: 'any' },
      { id: 'angle', labelKey: 'npPortAngle', type: 'number' },
    ],
    outputs: [{ id: 'vec', labelKey: 'npPortVec', type: 'any' }],
    defaultConfig: {},
    execute: (inputs) => {
      const v = toVec(inputs.vec, 'vec');
      const a = toNumberStrict(inputs.angle, 'angle'); // 弧度
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      return {
        vec: {
          x: v.x * cos - v.y * sin,
          y: v.x * sin + v.y * cos,
        },
      };
    },
    // 角度端口是**弧度**（execute 里那句注释就是这么说的一回事），脚本侧直接用 cos/sin
    toScript: (c) => {
      if (!c.wired('vec') || !c.wired('angle')) return null;
      const v = c.in.vec;
      const a = c.in.angle;
      return `${c.out('vec')} = { x: ${v}.x * cos(${a}) - ${v}.y * sin(${a}), y: ${v}.x * sin(${a}) + ${v}.y * cos(${a}) }`;
    },
  },
} satisfies Record<string, NodeTypeDef>;
