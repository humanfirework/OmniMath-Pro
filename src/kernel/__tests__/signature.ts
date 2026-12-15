/**
 * golden corpus 的「指纹」定义
 *
 * 直接把完整曲线（2000 点）写进 JSON 会让基准文件膨胀且难以 review，
 * 所以用「点数 + 有限值校验和 + 前 4 个点 + NaN 数量」做指纹；任何
 * 采样语义变化都会让它变化，同时保持基准文件可读。
 */

import type { KernelResult } from '../result';
import type { MathValue } from '../values/types';

export interface GoldenSignature {
  ok: boolean;
  kind: string;
  display: string;
  /** 数值 / 行列式结果（保留 12 位有效数字）。 */
  number?: number;
  /** 复数的虚部（`number` 存实部）。 */
  im?: number;
  /** 符号结果源码。 */
  source?: string;
  latex?: string;
  /** 矩阵行数×列数。 */
  shape?: [number, number];
  /** curve2d 指纹。 */
  curve?: {
    count: number;
    finite: number;
    nan: number;
    checksum: number;
    head: Array<[number, number]>;
  };
}

function round(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Number(value.toPrecision(12));
}

function curveSignature(value: Extract<MathValue, { kind: 'curve2d' }>): NonNullable<GoldenSignature['curve']> {
  let finite = 0;
  let nan = 0;
  let checksum = 0;
  const head: Array<[number, number]> = [];
  for (let i = 0; i < value.count; i++) {
    const x = value.points[i * 2];
    const y = value.points[i * 2 + 1];
    if (Number.isFinite(x) && Number.isFinite(y)) {
      finite++;
      checksum += x + y;
      if (head.length < 4) head.push([round(x), round(y)]);
    } else {
      nan++;
    }
  }
  return { count: value.count, finite, nan, checksum: round(checksum), head };
}

/** 把一个内核结果压成可比较的指纹。 */
export function signatureOf(result: KernelResult): GoldenSignature {
  const value = result.value;
  const base: GoldenSignature = {
    ok: result.ok,
    kind: value?.kind ?? 'none',
    display: result.display.text,
  };
  if (result.display.latex) base.latex = result.display.latex;
  if (!value) return base;

  switch (value.kind) {
    case 'number':
      return { ...base, number: round(value.value) };
    case 'complex': {
      const re = round(value.re);
      const im = round(value.im);
      const text = re === 0 ? `${im}i` : `${re}${im < 0 ? '-' : '+'}${Math.abs(im)}i`;
      return { ...base, number: re, im, source: text };
    }
    case 'matrix':
      return { ...base, shape: [value.rows, value.cols] };
    case 'symbolic':
      return { ...base, source: value.source, latex: value.latex ?? base.latex };
    case 'curve2d':
      return { ...base, curve: curveSignature(value) };
    default:
      return base;
  }
}

/** 数值比较：允许 1e-9 的相对误差（浮点求和顺序可能不同）。 */
export function nearlyEqual(a: number, b: number, tolerance = 1e-9): boolean {
  if (Number.isNaN(a) && Number.isNaN(b)) return true;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Object.is(a, b);
  if (a === b) return true;
  const scale = Math.max(1, Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= tolerance * scale;
}
