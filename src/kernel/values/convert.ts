/**
 * OmniMath Kernel — 值转换与显示
 *
 * 在「内核 MathValue」与「宿主已有的普通 JS 值」之间做双向转换。
 * 这个文件不 import 任何引擎实现（只依赖 MathValue 定义），因此可以
 * 安全地在主线程、Worker、测试里使用。
 */

import type { MathValue, MatrixValue } from './types';
import { matrix, num, symbolic } from './types';

/** 数字显示：保留 12 位有效数字，去掉浮点尾巴（0.30000000000000004）。 */
export function formatNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? '∞' : '-∞';
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  const abs = Math.abs(value);
  if (abs !== 0 && (abs < 1e-4 || abs >= 1e12)) return value.toExponential(6).replace(/\.?0+e/, 'e');
  const rounded = Number(value.toPrecision(12));
  return String(rounded);
}

/** 把 MathValue 拉平成单个数字（不可数值化时返回 NaN）。 */
export function toNumber(value: MathValue): number {
  switch (value.kind) {
    case 'number':
      return value.value;
    case 'bool':
      return value.value ? 1 : 0;
    case 'complex':
      return value.im === 0 ? value.re : NaN;
    case 'matrix':
      return value.rows === 1 && value.cols === 1 ? value.data[0] : NaN;
    case 'unit':
      return value.value;
    default:
      return NaN;
  }
}

/** 矩阵 → 行数组（复数按实部取值，用于仅支持实数的旧接口）。 */
export function matrixToRows(m: MatrixValue): number[][] {
  const out: number[][] = [];
  for (let r = 0; r < m.rows; r++) {
    const row: number[] = [];
    for (let c = 0; c < m.cols; c++) {
      row.push(m.dtype === 'complex128' ? m.data[(r * m.cols + c) * 2] : m.data[r * m.cols + c]);
    }
    out.push(row);
  }
  return out;
}

/** 行数组 → 矩阵值（空数组得到 0×0 矩阵）。 */
export function rowsToMatrix(rows: number[][]): MatrixValue {
  const r = rows.length;
  const c = r > 0 ? Math.max(...rows.map((row) => row.length)) : 0;
  const data = new Float64Array(r * c);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) data[i * c + j] = Number(rows[i][j] ?? 0);
  }
  return matrix(r, c, data);
}

/**
 * 宿主 scope 快照 → 可结构化克隆的普通对象。
 * 只保留数字 / 数字数组 / 布尔 / 字符串；函数、类实例等无法跨线程
 * 传输的值直接丢弃（能力需要的变量应由调用方显式传入）。
 */
export function sanitizeScope(
  scope: Record<string, unknown> | undefined,
): Record<string, number | number[] | number[][] | boolean | string> {
  const out: Record<string, number | number[] | number[][] | boolean | string> = {};
  if (!scope) return out;
  for (const [key, raw] of Object.entries(scope)) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      out[key] = raw;
    } else if (typeof raw === 'boolean' || typeof raw === 'string') {
      out[key] = raw;
    } else if (Array.isArray(raw) && raw.every((v) => typeof v === 'number')) {
      out[key] = raw as number[];
    } else if (
      Array.isArray(raw) &&
      raw.length > 0 &&
      raw.every((row) => Array.isArray(row) && row.every((v) => typeof v === 'number'))
    ) {
      out[key] = raw as number[][];
    }
  }
  return out;
}

/** 单值显示文本（不负责 LaTeX —— LaTeX 由能力实现显式给出）。 */
export function displayText(value: MathValue): string {
  switch (value.kind) {
    case 'number':
      return formatNumber(value.value);
    case 'complex': {
      const re = value.re === 0 ? '' : formatNumber(value.re);
      const imAbs = formatNumber(Math.abs(value.im));
      const im = `${imAbs}i`;
      if (!re) return value.im < 0 ? `-${im}` : im;
      return `${re} ${value.im < 0 ? '-' : '+'} ${im}`;
    }
    case 'bool':
      return value.value ? 'true' : 'false';
    case 'string':
      return value.value;
    case 'matrix':
      return matrixToRows(value)
        .map((row) => row.map(formatNumber).join(', '))
        .join('\n');
    case 'unit':
      return `${formatNumber(value.value)} ${value.unit}`;
    case 'interval':
      return `${value.loOpen ? '(' : '['}${formatNumber(value.lo)}, ${formatNumber(value.hi)}${
        value.hiOpen ? ')' : ']'
      }`;
    case 'set':
      return `{${value.items.map(displayText).join(', ')}}`;
    case 'function':
      return `${value.name}(${value.params.join(', ')})`;
    case 'symbolic':
      return value.source;
    case 'distribution':
      return `${value.name}(${Object.entries(value.params)
        .map(([k, v]) => `${k}=${formatNumber(v)}`)
        .join(', ')})`;
    case 'dataset':
      return `dataset(${value.values.length})`;
    case 'table':
      return `table(${value.columns.join(', ')} × ${value.rows.length})`;
    case 'curve2d':
      return `curve2d(${value.count} pts, [${formatNumber(value.range[0])}, ${formatNumber(
        value.range[1],
      )}])`;
    case 'surface3d':
      return `surface3d(${value.resolution}×${value.resolution})`;
    case 'error':
      return value.message;
  }
}

/** 把任意宿主标量折成 NumberValue / SymbolicValue。 */
export function fromUnknown(value: unknown): MathValue {
  if (typeof value === 'number') return num(value);
  if (typeof value === 'boolean') return { kind: 'bool', value };
  if (typeof value === 'string') return symbolic(value);
  if (Array.isArray(value) && value.every((row) => typeof row === 'number')) {
    return rowsToMatrix([value as number[]]);
  }
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((row) => Array.isArray(row) && row.every((v) => typeof v === 'number'))
  ) {
    return rowsToMatrix(value as number[][]);
  }
  return symbolic(String(value));
}
