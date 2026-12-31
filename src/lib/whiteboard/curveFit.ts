/**
 * 白板「智能曲线拟合」——把手绘曲线变成可绘制的函数表达式。
 *
 * 思路：
 *   1. 把画布像素点「居中 + 等比缩放 + 翻转 y 轴」映射到数学坐标 [-5, 5]；
 *   2. 用最小二乘拟合 1~3 次多项式（正规方程 + 高斯消元）；
 *   3. 按 R² 与复杂度惩罚选最合适的阶数；
 *   4. 输出可直接丢给引擎的 `plot(...)` 表达式。
 * 纯函数、零依赖、可单测。
 */

export interface FitPoint {
  x: number;
  y: number;
}

export interface CurveFitResult {
  /** 多项式阶数（1=直线，2=抛物线，3=三次曲线） */
  degree: number;
  /** 升幂系数：coefficients[0] + coefficients[1]·x + … */
  coefficients: number[];
  /** 决定系数 R²（越接近 1 越贴合） */
  r2: number;
  /** 引擎可直接解析的表达式，如 `0.5*x^2 - 1.2*x + 0.3` */
  expression: string;
  /** 最大绝对误差（归一化坐标系） */
  maxError: number;
}

/** 把像素笔迹映射到数学坐标系：居中、等比、y 轴向上，范围大约 [-5, 5]。 */
export function pixelsToMathPoints(points: FitPoint[], halfRange = 5): FitPoint[] {
  if (points.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const scale = (halfRange * 2) / span;
  return points.map((p) => ({
    x: (p.x - cx) * scale,
    y: -(p.y - cy) * scale,
  }));
}

/** 解线性方程组 A·x = b（高斯消元 + 部分主元）。奇异时返回 null。 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

/** 用最小二乘拟合指定阶数的多项式（升幂系数）。 */
export function fitPolynomial(points: FitPoint[], degree: number): Omit<CurveFitResult, 'expression'> | null {
  if (points.length < degree + 1 || degree < 1) return null;
  // 正规方程：(XᵀX) c = Xᵀy
  const size = degree + 1;
  const A: number[][] = Array.from({ length: size }, () => Array(size).fill(0));
  const b: number[] = Array(size).fill(0);
  for (const p of points) {
    const powers = Array(size).fill(1);
    for (let k = 1; k < size; k++) powers[k] = powers[k - 1] * p.x;
    for (let i = 0; i < size; i++) {
      b[i] += powers[i] * p.y;
      for (let j = 0; j < size; j++) A[i][j] += powers[i] * powers[j];
    }
  }
  const coefficients = solveLinearSystem(A, b);
  if (!coefficients || coefficients.some((c) => !Number.isFinite(c))) return null;

  const meanY = points.reduce((s, p) => s + p.y, 0) / points.length;
  let ssRes = 0;
  let ssTot = 0;
  let maxError = 0;
  for (const p of points) {
    let pred = 0;
    for (let k = 0; k < size; k++) pred += coefficients[k] * p.x ** k;
    const err = pred - p.y;
    ssRes += err * err;
    ssTot += (p.y - meanY) ** 2;
    maxError = Math.max(maxError, Math.abs(err));
  }
  const r2 = ssTot < 1e-12 ? (ssRes < 1e-12 ? 1 : 0) : 1 - ssRes / ssTot;
  return { degree, coefficients, r2, maxError };
}

/** 数字格式化：最多 3 位小数，去掉多余的 0 与 -0。 */
function fmt(n: number): string {
  const rounded = Math.round(n * 1000) / 1000;
  if (Object.is(rounded, -0) || Math.abs(rounded) < 0.0005) return '0';
  return String(rounded);
}

/** 系数 → 引擎语法表达式，如 `0.5*x^2 - 1.2*x + 0.3`。 */
export function polynomialToExpression(coefficients: number[]): string {
  const parts: string[] = [];
  for (let k = coefficients.length - 1; k >= 0; k--) {
    const c = Math.round(coefficients[k] * 1000) / 1000;
    if (Math.abs(c) < 0.0005) continue;
    const abs = Math.abs(c);
    const sign = c < 0 ? '-' : '+';
    let term: string;
    if (k === 0) term = fmt(abs);
    else if (k === 1) term = `${abs === 1 ? '' : `${fmt(abs)}*`}x`;
    else term = `${abs === 1 ? '' : `${fmt(abs)}*`}x^${k}`;
    parts.push(parts.length === 0 ? (c < 0 ? `-${term}` : term) : ` ${sign} ${term}`);
  }
  return parts.length > 0 ? parts.join('') : '0';
}

/**
 * 尝试 1~3 次多项式，选出最合适的拟合结果。
 * 低阶能贴合就不升阶：R² 增益不足 0.01 时优先低阶，避免过拟合。
 */
export function fitBestCurve(points: FitPoint[]): CurveFitResult | null {
  if (points.length < 4) return null;
  // x 方向必须足够分散（至少 8% 的归一化跨度），否则是竖线/涂鸦，不适合 y=f(x)。
  const xs = points.map((p) => p.x);
  const spanX = Math.max(...xs) - Math.min(...xs);
  if (spanX < 0.8) return null;

  const maxDegree = points.length >= 20 ? 3 : points.length >= 10 ? 2 : 1;
  const candidates: CurveFitResult[] = [];
  for (let d = 1; d <= maxDegree; d++) {
    const fit = fitPolynomial(points, d);
    if (fit) candidates.push({ ...fit, expression: polynomialToExpression(fit.coefficients) });
  }
  if (candidates.length === 0) return null;

  // 复杂度惩罚：每升一阶，等效 R² 门槛 +0.012。
  let best = candidates[0];
  let bestScore = best.r2 - best.degree * 0.012;
  for (const c of candidates.slice(1)) {
    const score = c.r2 - c.degree * 0.012;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  if (best.r2 < 0.75) return null;
  return best;
}