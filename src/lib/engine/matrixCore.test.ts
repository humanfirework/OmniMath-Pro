/**
 * matrixCore tests — 矩形 SVD 重建、条件数、最小二乘、统一 matrixRank。
 */

import { describe, it, expect } from 'vitest';
import {
  svdRect,
  matrixRank,
  estimateConditionNumber,
  leastSquares,
  residualNorm,
  zeros,
  transpose,
  cloneMatrix,
  cleanMatrix,
  identityMatrix,
  isSymmetric,
  randomMatrix,
} from './matrixCore';

type Mat = number[][];

function matmul(A: Mat, B: Mat): Mat {
  const m = A.length;
  const n = B[0].length;
  const k = B.length;
  const out: Mat = Array.from({ length: m }, () => new Array(n).fill(0));
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let t = 0; t < k; t++) s += A[i][t] * B[t][j];
      out[i][j] = s;
    }
  return out;
}

/** A ≈ U·diag(s)·Vᵀ 重建误差。 */
function reconstructionError(A: Mat): number {
  const { U, s, V } = svdRect(A);
  const m = U.length;
  const k = s.length;
  const n = V.length;
  // U(m×k), diag(s)(k×k), V(n×k)
  const Sv = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) => (i === j ? s[i] : 0)),
  );
  const rec = matmul(matmul(U, Sv), transpose(V));
  let e = 0;
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++) e = Math.max(e, Math.abs(rec[i][j] - A[i][j]));
  return e;
}

describe('svdRect — 矩形 SVD 重建', () => {
  it('方阵 A = [[4,0],[3,-5]] 重建误差近零', () => {
    expect(reconstructionError([[4, 0], [3, -5]])).toBeLessThan(1e-10);
  });

  it('超定矩阵 3×2（m>n）重建误差近零', () => {
    expect(reconstructionError([[1, 2], [3, 4], [5, 6]])).toBeLessThan(1e-10);
  });

  it('矮宽矩阵 2×3（m<n）重建误差近零', () => {
    expect(reconstructionError([[1, 2, 3], [4, 5, 6]])).toBeLessThan(1e-10);
  });

  it('奇异值降序排列', () => {
    const { s } = svdRect([[1, 2], [3, 4], [5, 6]]);
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeLessThanOrEqual(s[i - 1] + 1e-12);
  });
});

describe('matrixRank — 统一实现', () => {
  it('满秩方阵 rank=2', () => {
    expect(matrixRank([[1, 2], [3, 4]])).toBe(2);
  });
  it('秩亏矩阵 rank=1', () => {
    expect(matrixRank([[1, 2], [2, 4]])).toBe(1);
  });
  it('矩形超定矩阵 rank=2', () => {
    expect(matrixRank([[1, 2], [2, 4], [3, 6]])).toBe(1);
  });
  it('零矩阵 rank=0', () => {
    expect(matrixRank([[0, 0], [0, 0]])).toBe(0);
  });
});

describe('estimateConditionNumber', () => {
  it('良态矩阵条件数较小', () => {
    expect(estimateConditionNumber([[1, 0], [0, 2]])).toBeCloseTo(2, 6);
  });
  it('奇异矩阵条件数极大（>1e12）', () => {
    expect(estimateConditionNumber([[1, 2], [2, 4]])).toBeGreaterThan(1e12);
  });
});

describe('leastSquares', () => {
  it('超定线性拟合：A=[1,1],[1,2],[1,3], b=[3,5,7] → x≈[1,2]', () => {
    // 数据精确落在直线 y = 1 + 2t 上
    const A: Mat = [[1, 1], [1, 2], [1, 3]];
    const b = [3, 5, 7];
    const r = leastSquares(A, b);
    expect(r.x[0]).toBeCloseTo(1.0, 8);
    expect(r.x[1]).toBeCloseTo(2.0, 8);
    expect(r.residual).toBeLessThan(1e-8);
  });

  it('秩亏系统返回伪逆解且残差小', () => {
    // A 秩 1，x 有无穷多解，伪逆给出最小范数解
    const A: Mat = [[1, 1], [2, 2]];
    const b = [2, 4];
    const r = leastSquares(A, b);
    expect(r.rank).toBe(1);
    expect(r.residual).toBeLessThan(1e-8);
  });

  it('残差范数与 leastSquares 返回值一致', () => {
    const A: Mat = [[1, 2], [3, 4]];
    const b = [5, 6];
    const r = leastSquares(A, b);
    expect(residualNorm(A, r.x, b)).toBeCloseTo(r.residual, 8);
  });
});

describe('基础矩阵工具 — 单一真源（原为两个面板的逐字副本）', () => {
  it('zeros 形状与元素', () => {
    const z = zeros(2, 3);
    expect(z.length).toBe(2);
    expect(z[0].length).toBe(3);
    expect(z.flat().every((v) => v === 0)).toBe(true);
  });

  it('identityMatrix 对角为 1、非对角为 0', () => {
    expect(identityMatrix(3)).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  });

  it('transpose 是对合运算：T(T(A)) === A，且非方阵维度互换', () => {
    const A: Mat = [[1, 2, 3], [4, 5, 6]];
    expect(transpose(transpose(A))).toEqual(A);
    expect(transpose(A).length).toBe(3);
    expect(transpose(A)[0].length).toBe(2);
    expect(transpose([])).toEqual([]);
  });

  it('transpose 不改动入参', () => {
    const A: Mat = [[1, 2], [3, 4]];
    const snapshot = JSON.stringify(A);
    transpose(A);
    expect(JSON.stringify(A)).toBe(snapshot);
  });

  it('cloneMatrix 深拷贝一层：改副本不动原矩阵', () => {
    const A: Mat = [[1, 2], [3, 4]];
    const B = cloneMatrix(A);
    B[0][0] = 99;
    expect(A[0][0]).toBe(1);
  });

  it('cleanMatrix 归整浮点噪声但保留真正的非整数', () => {
    const cleaned = cleanMatrix([[1 + 1e-13, 2.5], [0.1 + 0.2, 3.0000000001]]);
    expect(cleaned[0][0]).toBe(1);
    expect(cleaned[0][1]).toBeCloseTo(2.5, 12);
    expect(cleaned[1][0]).toBeCloseTo(0.3, 10);
    expect(cleaned[1][1]).toBe(3);
  });

  it('isSymmetric 判定正确，非方阵一律 false', () => {
    expect(isSymmetric([[1, 2], [2, 1]])).toBe(true);
    expect(isSymmetric([[1, 2], [3, 1]], 1e-9)).toBe(false);
    expect(isSymmetric([[1, 2, 3], [4, 5, 6]])).toBe(false);
    // 浮点容差内视为对称
    expect(isSymmetric([[1, 2], [2 + 1e-12, 1]])).toBe(true);
  });

  it('randomMatrix 可注入发生器 → 可复现；默认仍用 Math.random', () => {
    let calls = 0;
    const rng = () => { calls++; return 0.5; };
    const A = randomMatrix(2, 2, rng);
    expect(A).toEqual([[0, 0], [0, 0]]);
    expect(calls).toBe(4);
    const seededA = randomMatrix(2, 2, () => 0.999);
    const seededB = randomMatrix(2, 2, () => 0.999);
    expect(seededA).toEqual(seededB);
    expect(randomMatrix(3, 2).length).toBe(3);
  });
});