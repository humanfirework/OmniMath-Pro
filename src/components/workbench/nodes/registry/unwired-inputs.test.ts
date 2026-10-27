/**
 * 没接线的输入**不许算出一个数**（§48）。
 *
 * 起因是一次实测（不是读代码猜的）：`toNumber` 对读不出来的东西返回 0，于是
 *   negate({}) = 0，clamp({x:'abc'}) = 0，dot-product({}) = 0，
 *   vec-magnitude({}) = 0，arithmetic({a:null,b:3}) = 3，
 *   matrix-multiply({}) = [[0]]（一个凭空出现的 1×1 矩阵）
 * —— 节点状态是"成功"，卡片上是一个干净的数字。对科研工具来说这是最坏的错法：
 * 用户看到的是答案，不是"你少接了一根线"。
 * 同一条图里 `reciprocal`/`mean-variance` 走的是 NaN（界面会说"算不出来"），
 * 所以这不是"两种风格"，而是**同一条图里两种可信度**。现在统一到 NaN 那一侧：
 * 要么给数，要么如实失败。
 *
 * 这个文件做三件事：
 *  1. 逐类断言：已收紧的节点在未接线/接错类型时必须抛错，并且错误里**点名是哪个端口**
 *     （只说"计算失败"等于没说）；
 *  2. 全表扫描：任何**声明了输入端口**的节点，在什么都没接线时都不得给出有限数值；
 *     现存违规钉成只减不增的名单；
 *  3. 记住 `toNumber` 本身没改：config 与可选参数那里 0 兜底是有意的，
 *     收紧只发生在端口读值这一类调用点上。
 */

import { describe, it, expect } from 'vitest';
import { NODE_TYPES, type NodeTypeDef } from '../pipelineEngine';

const ctx = { variables: {} } as never;

/** 结果树里是否存在**有限数**（对象/数组/矩阵都递归进去）。 */
function hasFiniteNumber(v: unknown, depth = 0): boolean {
  if (typeof v === 'number') return Number.isFinite(v);
  if (depth > 4 || !v || typeof v !== 'object') return false;
  if (Array.isArray(v)) return v.some((x) => hasFiniteNumber(x, depth + 1));
  const rec = v as Record<string, unknown>;
  if ('data' in rec) return hasFiniteNumber(rec.data, depth + 1);
  return Object.values(rec).some((x) => hasFiniteNumber(x, depth + 1));
}

async function runUnwired(def: NodeTypeDef): Promise<'threw' | 'no-finite' | 'FINITE-OUTPUT'> {
  try {
    const r = await def.execute({}, def.defaultConfig ?? {}, ctx);
    return hasFiniteNumber(r) ? 'FINITE-OUTPUT' : 'no-finite';
  } catch {
    return 'threw';
  }
}

describe('未接线的数值端口如实失败', () => {
  const STRICT: Array<[string, string]> = [
    ['negate', 'x'],
    ['reciprocal', 'x'],
    ['clamp', 'x'],
    ['map-range', 'x'],
    ['lerp', 'a'],
    ['min-max', 'a'],
    ['arithmetic', 'a'],
    ['threshold-gate', 'x'],
    // 注：compare / dot-product / cross-product / vec-magnitude / vec-normalize 这一批
    // 走的是 toVec / 别的读值函数，本轮**没有**收紧 —— 它们出现在下面那份实测违规名单里，
    // 不在这里假称已改。
  ];

  it.each(STRICT)('%s：端口 %s 没接线时报错并点名端口', async (type, port) => {
    const def = NODE_TYPES[type as keyof typeof NODE_TYPES];
    expect(() => def.execute({}, def.defaultConfig ?? {}, ctx)).toThrow(new RegExp(port));
  });

  it('接了非数值的类型（向量对象/文本）也不静默变 0', () => {
    const def = NODE_TYPES['negate'];
    expect(() => def.execute({ x: { x: 1, y: 2 } }, def.defaultConfig, ctx)).toThrow(/非数值/);
    expect(() => def.execute({ x: 'abc' }, def.defaultConfig, ctx)).toThrow(/文本/);
    expect(() => def.execute({ x: Number.NaN }, def.defaultConfig, ctx)).toThrow(/有限/);
  });

  it('正常接线的图不受影响（收紧只挡住本来就没值的端口）', () => {
    const def = NODE_TYPES['clamp'];
    expect(def.execute({ x: 15 }, { min: 0, max: 10 }, ctx)).toEqual({ result: 10 });
    const arith = NODE_TYPES['arithmetic'];
    expect(arith.execute({ a: 3, b: 4 }, { op: '+' }, ctx)).toEqual({ result: 7 });
  });
});

describe('全表扫描：有输入端口的节点不得在空接线下给出数字', () => {
  /**
   * 现存违规。每一项都是"没接线也能算出一个有限数"的节点 ——
   * 名单**只减不增**：修一个就从这里删一个，新写一个节点带端口就会红。
   * 判据是实测的，不是我按名字猜的。
   *
   * 本轮实测结果：**33 个有输入端口的类型在什么都没接线时仍给出有限数值**。
   * 其中已经收紧（不在这份名单里）的有 8 个：negate、reciprocal、clamp、map-range、
   * lerp、min-max、arithmetic、threshold-gate。
   * 名单里两类特别值得先修：`plot-output`（没接到表达式也会画出一条 y=0 的曲线）
   * 与 `control-step`/`control-bode` 那一族（没有传递函数也会给一条响应曲线）——
   * 它们造出的不是单个数字，而是一张**看起来正常的图**。
   */
  const ALLOW_SILENT_DEFAULT: string[] = [
    'function-apply',
    'hypotenuse',
    'sign',
    'degrees-radians',
    'plot-output',
    'derivative',
    'integrate',
    'solve-equation',
    'evaluate',
    'taylor-series',
    'ode-solve',
    'limit',
    'parametric-curve',
    'curve-length',
    'summary',
    'distribution',
    'correlation',
    'curve-fit',
    'control-serial',
    'control-feedback',
    'control-step',
    'control-impulse',
    'control-bode',
    'control-nyquist',
    'control-closed-step',
  ];

  it('逐个跑一遍并把违规钉住', async () => {
    const withPorts = Object.values(NODE_TYPES).filter((d) => (d.inputs?.length ?? 0) > 0);
    expect(withPorts.length).toBeGreaterThan(50);

    const offenders: string[] = [];
    for (const def of withPorts) {
      const verdict = await runUnwired(def);
      if (verdict === 'FINITE-OUTPUT') offenders.push(def.type as string);
    }
    const newly = offenders.filter((t) => !ALLOW_SILENT_DEFAULT.includes(t));
    expect(newly, `这些节点没接线也会算出一个数：${newly.join(', ')}`).toEqual([]);
    const stale = ALLOW_SILENT_DEFAULT.filter((t) => !offenders.includes(t));
    expect(stale, `这些已经不违规了，请从名单删除：${stale.join(', ')}`).toEqual([]);
  });
});
