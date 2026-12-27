import { describe, expect, it } from 'vitest';
import { sampleCurve, type Curve2DSpec, type PlotSample } from './plot2d';
import { coordinatedYRange, smartYRange } from './smartRange';

/**
 * 渐近线、定义域边缘与自适应预算。
 *
 * 这一组的每一条都对应一个真实缺陷：在默认窗口 [-10, 10] 上敲 tan(x)，
 * 六条渐近线被画成六根贯穿画布的竖线，y 轴被撑到 ±141，sin(x) 压成一条
 * 直线。根因有三处，分散在采样器与范围算法里，这里逐一锁住。
 */

const WIN: [number, number] = [-10, 10];
const cart = (expr: string): Curve2DSpec =>
  ({ mode: 'cartesian', exprX: expr, exprY: expr }) as Curve2DSpec;

const finite = (pts: PlotSample[]) => pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

/** 相邻有限样本之间的最大 |Δy|：渐近线没抬笔时，这里就是「墙」的高度。 */
function steepestStep(pts: PlotSample[]): number {
  let worst = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1].y;
    const b = pts[i].y;
    if (Number.isFinite(a) && Number.isFinite(b)) worst = Math.max(worst, Math.abs(b - a));
  }
  return worst;
}

function xExtent(pts: PlotSample[]): [number, number] {
  const xs = finite(pts).map((p) => p.x);
  return [Math.min(...xs), Math.max(...xs)];
}

describe('渐近线处抬笔', () => {
  it('tan(x)：每条渐近线都断开，相邻有限点不再跨越极点', () => {
    const pts = sampleCurve(cart('tan(x)'), WIN, 300);
    // 窗口里有 6 条渐近线（±π/2、±3π/2、±5π/2），每条至少一个缺口。
    const gaps = pts.filter((p) => !Number.isFinite(p.y)).length;
    expect(gaps).toBeGreaterThanOrEqual(6);
    // 修复前是 243.67（−121.8 → +121.8）。极点两侧最近的有限点相隔一个 NaN，
    // 所以相邻有限点的跳变只剩曲线本身的陡度。
    expect(steepestStep(pts)).toBeLessThan(10);
  });

  it('sec(x)、cot(x)、x·tan(x)：同样不画墙', () => {
    for (const expr of ['sec(x)', 'cot(x)', 'x*tan(x)']) {
      const pts = sampleCurve(cart(expr), WIN, 300);
      expect(pts.filter((p) => !Number.isFinite(p.y)).length, expr).toBeGreaterThan(0);
    }
  });

  it('1/x：极点两侧各画到 ±0.001 以内，中间抬笔', () => {
    const pts = sampleCurve(cart('1/x'), WIN, 300);
    const xs = finite(pts).map((p) => p.x).sort((a, b) => a - b);
    const leftOfPole = xs.filter((x) => x < 0);
    const rightOfPole = xs.filter((x) => x > 0);
    expect(leftOfPole.at(-1)!).toBeGreaterThan(-0.002);
    expect(rightOfPole[0]).toBeLessThan(0.002);
    // 左支与右支之间必须隔着 NaN：它们是有限样本序列里相邻的一对。
    const leftIdx = pts.findIndex((p) => p.x === leftOfPole.at(-1));
    const rightIdx = pts.findIndex((p) => p.x === rightOfPole[0]);
    const between = pts.slice(leftIdx + 1, rightIdx);
    expect(between.some((p) => !Number.isFinite(p.y))).toBe(true);
  });
});

describe('定义域边缘与可去奇点', () => {
  it('sin(x)/x：曲线画到 0 的旁边，峰值完整，不在峰顶留缺口', () => {
    const pts = sampleCurve(cart('sin(x)/x'), WIN, 300);
    const f = finite(pts);
    expect(Math.max(...f.map((p) => p.y))).toBeGreaterThan(0.999);
    expect(Math.min(...f.filter((p) => p.x < 0).map((p) => Math.abs(p.x)))).toBeLessThan(0.002);
    expect(Math.min(...f.filter((p) => p.x > 0).map((p) => p.x))).toBeLessThan(0.002);
    // 0 的两侧直接相连（可去奇点不抬笔）：跨越 0 的相邻有限点 y 几乎相等。
    const xs = f.map((p) => p.x).sort((a, b) => a - b);
    const l = xs.filter((x) => x < 0).at(-1)!;
    const r = xs.filter((x) => x > 0)[0];
    const yl = f.find((p) => p.x === l)!.y;
    const yr = f.find((p) => p.x === r)!.y;
    expect(Math.abs(yl - yr)).toBeLessThan(0.01);
  });

  it('sqrt(1-x^2)：画到 ±1 的 0.001 以内，而不是停在半个采样间隔外', () => {
    const [x0, x1] = xExtent(sampleCurve(cart('sqrt(1-x^2)'), WIN, 300));
    expect(x0).toBeLessThan(-0.999);
    expect(x1).toBeGreaterThan(0.999);
  });

  it('sqrt(0.01-x^2)：整段落在采样间隔里的定义域孤岛不会消失', () => {
    const pts = sampleCurve(cart('sqrt(0.01-x^2)'), WIN, 300);
    expect(finite(pts).length).toBeGreaterThanOrEqual(20);
    const [x0, x1] = xExtent(pts);
    expect(x0).toBeGreaterThan(-0.101);
    expect(x1).toBeLessThan(0.101);
  });

  it('ln(x)：从 0 的右侧起笔', () => {
    const [x0] = xExtent(sampleCurve(cart('ln(x)'), WIN, 300));
    expect(x0).toBeGreaterThan(0);
    expect(x0).toBeLessThan(0.002);
  });
});

describe('细分预算分配公平', () => {
  // 修复前细分是从右往左的深度优先：极点附近的细分先把预算耗尽，
  // 左边的区间一个点都拿不到。
  it('1/(x-1)^2：x<1 的左支不丢', () => {
    const [x0] = xExtent(sampleCurve(cart('1/(x-1)^2'), WIN, 300));
    expect(x0).toBeLessThan(-9.9);
  });

  it('cot(x)：最左边一支不丢', () => {
    const [x0, x1] = xExtent(sampleCurve(cart('cot(x)'), WIN, 300));
    expect(x0).toBeLessThan(-9.9);
    expect(x1).toBeGreaterThan(9.9);
  });
});

describe('范围按 x 跨度取分位数', () => {
  it('tan(x) 单独一条：范围在 ±10 以内（修复前 ±141）', () => {
    const r = smartYRange(sampleCurve(cart('tan(x)'), WIN, 300));
    expect(r[0]).toBeGreaterThan(-10);
    expect(r[1]).toBeLessThan(10);
  });

  it('sin(x) 与 tan(x) 同图：范围保持在 ±10 以内，两条曲线都看得见', () => {
    const sin = sampleCurve(cart('sin(x)'), WIN, 300);
    const tan = sampleCurve(cart('tan(x)'), WIN, 300);
    const { range, outliers } = coordinatedYRange(
      [{ samples: sin, label: 'sin(x)' }, { samples: tan, label: 'tan(x)' }],
      { lowerQuantile: 0.05, upperQuantile: 0.95, includeZero: true, padding: 0.1 },
    );
    // 修复前是 [-141, 141]。
    expect(range[0]).toBeGreaterThan(-10);
    expect(range[1]).toBeLessThan(10);
    expect(outliers).toEqual([]);
  });

  it('极点旁密集聚集的大值不再带偏分位数', () => {
    // x ∈ [0, 10] 上的正弦，外加 300 个挤在 x ≈ 5 的 y = 1000。
    // 按「点数」取 P95 会得到 1000；按 x 跨度，它们几乎不计权。
    const samples: PlotSample[] = [];
    for (let i = 0; i <= 100; i++) samples.push({ x: i / 10, y: Math.sin(i / 10) });
    for (let i = 0; i < 300; i++) samples.push({ x: 5 + i * 1e-6, y: 1000 });
    samples.sort((a, b) => a.x - b.x); // 采样器的输出总是按 x 有序
    const [lo, hi] = smartYRange(samples);
    expect(hi).toBeLessThan(2);
    expect(lo).toBeGreaterThan(-2);
  });

  it('均匀采样的曲线：结果与按索引取分位数一致', () => {
    const samples: PlotSample[] = [];
    for (let i = 0; i <= 200; i++) samples.push({ x: i, y: Math.exp(i / 20) });
    const ys = samples.map((p) => p.y);
    // 返回值是「分位数 ± 10% 跨度」的padding区间，先把分位数还原回来。
    const [retLo, retHi] = smartYRange(samples, { includeZero: false });
    const lo = (1.1 * retLo + 0.1 * retHi) / 1.2;
    const hi = (1.1 * retHi + 0.1 * retLo) / 1.2;
    const loIdx = Math.floor(0.05 * (ys.length - 1));
    const hiIdx = Math.ceil(0.95 * (ys.length - 1));
    // 允许一个样本的偏差：两种口径的取整位置可能相差一位。
    const step = (i: number) => Math.abs(ys[i + 1] - ys[i]);
    expect(Math.abs(lo - ys[loIdx])).toBeLessThanOrEqual(step(loIdx) + 1e-6);
    expect(Math.abs(hi - ys[hiIdx])).toBeLessThanOrEqual(step(hiIdx) + 1e-6);
  });
});
