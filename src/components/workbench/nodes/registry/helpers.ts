/**
 * OmniMath Pro — Node registry shared helpers (pure logic, no React)
 *
 * 从 pipelineEngine.ts 抽出的公共工具函数，供 registry 下各分类节点
 * 模块复用。独立成文件是为了避免 registry 模块与 pipelineEngine 之间
 * 产生运行时循环依赖（pipelineEngine → registry → 各分类模块）。
 */

import { math } from '@/lib/engine/mathInstance';

/** Format a number as a LaTeX-safe string (for building integral/derivative LaTeX). */
export function formatNumTex(v: number): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    return Number.isNaN(v) ? '\\text{NaN}' : String(v);
  }
  const rounded = Math.round(v);
  if (Math.abs(v - rounded) < 1e-9) return String(rounded);
  return parseFloat(v.toPrecision(8)).toString();
}

export function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  if (v && typeof v === 'object' && 're' in (v as object)) {
    return (v as { re: number }).re;
  }
  return 0;
}

/**
 * 端口读值的**严格**版本：没接线、接了非数值、接了字符串'abc' 都如实失败。
 *
 * 为什么需要它（实测，不是推测）：`toNumber` 对一切读不出来的东西**返回 0**，
 * 于是探测这批节点在未接线时的行为是 ——
 *   negate({}) = 0、clamp({x:'abc'}) = 0、dot-product({}) = 0、
 *   vec-magnitude({}) = 0、arithmetic({a:null,b:3}) = 3。
 * 一条没接线的图会算出一个干净的 0，节点状态还是"成功"。
 * 对科研工具来说这是最坏的一种错：用户看见的是数字，不是"缺输入"。
 * 对比 `reciprocal`/`mean-variance` 走的是 NaN（界面会说"算不出来"），
 * 那才是可接受的行为 —— 所以本项目的口径统一成 NaN 一侧：**要么给数，要么如实失败**。
 *
 * 没有直接改 `toNumber` 的默认 0：config 读值、可选参数那些地方 0 是有意的兜底。
 * 只在**输入端口**这一类调用点上换成严格版。
 */
export function toNumberStrict(v: unknown, port: string): number {
  if (v === undefined || v === null) {
    throw new Error(`输入端口 ${port} 没有接线或没有值`);
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`输入端口 ${port} 不是有限数（${String(v)}）`);
    return v;
  }
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isNaN(n)) throw new Error(`输入端口 ${port} 是读不出数值的文本 "${v}"`);
    return n;
  }
  if (v && typeof v === 'object' && 're' in (v as object)) {
    const re = (v as { re: number }).re;
    if (!Number.isFinite(re)) throw new Error(`输入端口 ${port} 的复数实部不是有限数`);
    return re;
  }
  throw new Error(`输入端口 ${port} 接的是非数值（${Object.prototype.toString.call(v)}）`);
}

export function toExprString(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'toString' in (v as object)) {
    return String((v as { toString: () => string }).toString());
  }
  return String(v ?? '');
}

export function toMatrix(v: unknown): any {
  if (v == null) return math.matrix([[0]]);
  if (math.isMatrix(v)) return v;
  if (Array.isArray(v)) return math.matrix(v);
  return math.matrix([[Number(v) || 0]]);
}

/**
 * 矩阵端口的**严格**读值（对照 `toNumberStrict`，见 §48/§50）。
 *
 * 宽松版 `toMatrix` 在 `v == null` 时返回 `math.matrix([[0]])` ——
 * 实测：`matrix-multiply` 两根线都不接，得到 `[[0]]`，一个凭空出现的 1×1 矩阵，
 * 节点状态是"成功"。这比给 0 更糟，因为它造出了一个**新的形状**。
 * 所以这里对 没接线 / 标量 / 非矩阵非数组 一律抛错并点名端口。
 *
 * NaN **照样放行**：上游真的算出 NaN 时应让 NaN 往下传（§30 会把那个结果显示成
 * "算不出来"），在这里抛错会把"上游没算出来"伪装成"下游接线错误"，反而更难诊断。
 */
export function toMatrixStrict(v: unknown, port: string): any {
  if (v === undefined || v === null) {
    throw new Error(`输入端口 ${port} 没有接线或没有值（矩阵端口需要矩阵或二维数组）`);
  }
  if (math.isMatrix(v)) return v;
  if (Array.isArray(v)) return math.matrix(v);
  throw new Error(`输入端口 ${port} 接的是标量或非矩阵值（${Object.prototype.toString.call(v)}）`);
}

/** Parse a 2D string grid (from the matrix-input editor) into a mathjs matrix. */
export function parseMatrixGrid(cells: { value: string }[][]): any {
  const rows = cells.length || 1;
  const cols = cells[0]?.length || 1;
  const data: number[][] = [];
  for (let i = 0; i < rows; i++) {
    const row: number[] = [];
    for (let j = 0; j < cols; j++) {
      const raw = cells[i]?.[j]?.value ?? '0';
      const n = Number(raw);
      row.push(Number.isNaN(n) ? 0 : n);
    }
    data.push(row);
  }
  return math.matrix(data);
}

/* ------------------------------------------------------------------ *
 * matrixRank — 统一实现（matrixCore.ts），避免与 linearSystem 重复
 * ------------------------------------------------------------------ */
export { matrixRank } from '@/lib/engine/matrixCore';
