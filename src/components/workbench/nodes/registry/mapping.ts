/**
 * Mapping category node definitions — 标量数学映射变换。
 *
 * 取负 / 倒数 / 钳制 / 区间映射 / 线性插值 / 最值 / 比较。
 * 全部为纯函数节点，输入输出均为 number（compare 输出 0/1）。
 */

import type { NodeTypeDef } from '../pipelineEngine';
import {toNumber, toNumberStrict} from './helpers';

export const mappingNodes = {
  negate: {
    type: 'negate',
    category: 'mapping',
    labelKey: 'npNegate',
    icon: 'Minus',
    color: 'amber',
    inputs: [{ id: 'x', labelKey: 'npPortX', type: 'number' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      const x = toNumberStrict(inputs.x, 'x');
      return { result: -x };
    },
    // 没接线的 x 在脚本里没有对应的值，硬写 0 会让脚本算出一个图上并不存在的数
    toScript: (c) => (c.wired('x') ? `${c.out('result')} = -(${c.in.x})` : null),
  },

  reciprocal: {
    type: 'reciprocal',
    category: 'mapping',
    labelKey: 'npReciprocal',
    icon: 'Divide',
    color: 'amber',
    inputs: [{ id: 'x', labelKey: 'npPortX', type: 'number' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      const x = toNumberStrict(inputs.x, 'x');
      return { result: x === 0 ? NaN : 1 / x };
    },
    toScript: (c) => (c.wired('x') ? `${c.out('result')} = 1 / (${c.in.x})` : null),
  },

  clamp: {
    type: 'clamp',
    category: 'mapping',
    labelKey: 'npClamp',
    icon: 'Shrink',
    color: 'amber',
    inputs: [{ id: 'x', labelKey: 'npPortX', type: 'number' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { min: 0, max: 1 },
    configSchema: [
      { key: 'min', label: '下限', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 0 },
      { key: 'max', label: '上限', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 1 },
    ],
    execute: (inputs, config) => {
      const x = toNumberStrict(inputs.x, 'x');
      const min = Number(config.min ?? 0);
      const max = Number(config.max ?? 1);
      return { result: Math.min(Math.max(x, min), max) };
    },
    toScript: (c) =>
      c.wired('x')
        ? `${c.out('result')} = min(max(${c.in.x}, ${c.num('min', 0)}), ${c.num('max', 1)})`
        : null,
  },

  'map-range': {
    type: 'map-range',
    category: 'mapping',
    labelKey: 'npMapRange',
    icon: 'ArrowRightLeft',
    color: 'amber',
    inputs: [{ id: 'x', labelKey: 'npPortX', type: 'number' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { inMin: 0, inMax: 100, outMin: 0, outMax: 1 },
    configSchema: [
      { key: 'inMin', label: '输入下界', type: 'number', min: -1e6, max: 1e6, step: 1, default: 0 },
      { key: 'inMax', label: '输入上界', type: 'number', min: -1e6, max: 1e6, step: 1, default: 100 },
      { key: 'outMin', label: '输出下界', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 0 },
      { key: 'outMax', label: '输出上界', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 1 },
    ],
    execute: (inputs, config) => {
      const x = toNumberStrict(inputs.x, 'x');
      const inMin = Number(config.inMin ?? 0);
      const inMax = Number(config.inMax ?? 100);
      const outMin = Number(config.outMin ?? 0);
      const outMax = Number(config.outMax ?? 1);
      const span = inMax - inMin;
      // 防止 inMin==inMax 时除零；退化到 outMin。
      const t = span === 0 ? 0 : (x - inMin) / span;
      return { result: outMin + t * (outMax - outMin) };
    },
    toScript: (c) => {
      if (!c.wired('x')) return null;
      const inMin = c.num('inMin', 0);
      const inMax = c.num('inMax', 100);
      const outMin = c.num('outMin', 0);
      const outMax = c.num('outMax', 1);
      // 退化区间与 execute 同构：结果就是 outMin，不写出一条会除零的表达式
      if (inMax - inMin === 0) return `${c.out('result')} = ${outMin}`;
      return (
        `${c.out('result')} = ${outMin} + (${c.in.x} - ${inMin}) * ` +
        `(${outMax} - ${outMin}) / (${inMax} - ${inMin})`
      );
    },
  },

  lerp: {
    type: 'lerp',
    category: 'mapping',
    labelKey: 'npLerp',
    icon: 'Blend',
    color: 'amber',
    inputs: [
      { id: 'a', labelKey: 'npPortA', type: 'number' },
      { id: 'b', labelKey: 'npPortB', type: 'number' },
      { id: 't', labelKey: 'npPortT', type: 'number' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      const a = toNumberStrict(inputs.a, 'a');
      const b = toNumberStrict(inputs.b, 'b');
      const t = toNumberStrict(inputs.t, 't');
      return { result: a + (b - a) * t };
    },
    toScript: (c) =>
      c.wired('a') && c.wired('b') && c.wired('t')
        ? `${c.out('result')} = ${c.in.a} + (${c.in.b} - ${c.in.a}) * ${c.in.t}`
        : null,
  },

  'min-max': {
    type: 'min-max',
    category: 'mapping',
    labelKey: 'npMinMax',
    icon: 'ChevronsUpDown',
    color: 'amber',
    inputs: [
      { id: 'a', labelKey: 'npPortA', type: 'number' },
      { id: 'b', labelKey: 'npPortB', type: 'number' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { op: 'min' },
    // 取值域来自 execute 的真分支：`op === 'max' ? Math.max : Math.min`，
    // 所以只有这两个值有意义（列第三个就是假选项）。
    configSchema: [
      {
        key: 'op',
        label: '运算',
        type: 'select',
        options: [
          { value: 'min', label: '最小值 min' },
          { value: 'max', label: '最大值 max' },
        ],
        default: 'min',
      },
    ],
    execute: (inputs, config) => {
      const a = toNumberStrict(inputs.a, 'a');
      const b = toNumberStrict(inputs.b, 'b');
      const op = String(config.op ?? 'min');
      return { result: op === 'max' ? Math.max(a, b) : Math.min(a, b) };
    },
  },

  compare: {
    type: 'compare',
    category: 'mapping',
    labelKey: 'npCompare',
    icon: 'GitCompare',
    color: 'amber',
    inputs: [
      { id: 'a', labelKey: 'npPortA', type: 'number' },
      { id: 'b', labelKey: 'npPortB', type: 'number' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { op: '<' },
    // 六个取值与 execute 的 switch 分支逐一对应（default 按 '<' 处理，故不列第七项）。
    configSchema: [
      {
        key: 'op',
        label: '比较',
        type: 'select',
        options: [
          { value: '<', label: '小于 <' },
          { value: '>', label: '大于 >' },
          { value: '<=', label: '小于等于 ≤' },
          { value: '>=', label: '大于等于 ≥' },
          { value: '==', label: '等于 =' },
          { value: '!=', label: '不等于 ≠' },
        ],
        default: '<',
      },
    ],
    execute: (inputs, config) => {
      const a = toNumberStrict(inputs.a, 'a');
      const b = toNumberStrict(inputs.b, 'b');
      const op = String(config.op ?? '<');
      let r: boolean;
      switch (op) {
        case '<': r = a < b; break;
        case '>': r = a > b; break;
        case '<=': r = a <= b; break;
        case '>=': r = a >= b; break;
        case '==': r = a === b; break;
        case '!=': r = a !== b; break;
        default: r = a < b;
      }
      return { result: r ? 1 : 0 };
    },
  },
} satisfies Record<string, NodeTypeDef>;
