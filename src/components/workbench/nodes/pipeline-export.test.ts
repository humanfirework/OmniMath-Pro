/**
 * 蓝图 → 脚本导出的**忠实性**（§43–§44）。
 *
 * 这个文件要防的是两件不同的事：
 *  1. **静默丢节点**。`exportPipelineToScript` 的手写 switch 只有 14 个 case 且没有 default，
 *     于是 95 种节点里其余的在导出时被**默默跳过** —— 用户拿到一段看起来完整的脚本，
 *     里面却缺了大半计算。这是 §32「失败被当成数据」在导出方向上的复现。
 *  2. **翻译得不忠实**。一条能在引擎里跑通的表达式，不等于和节点算的是同一个数。
 *     所以判据是**图 vs 脚本对分**：同一组输入，分别走 `execute()` 和走导出的脚本
 *     （逐行喂给同一个共享引擎真求值），比较每个输出口的数值。
 *     写错语义（clamp 的 min/max 顺序、map-range 的除零分支、把总体方差当成样本方差）
 *     都会直接红；**我凭记忆发明一个不存在的内置函数**也会红，因为过不了 `math.compile`。
 *
 * 上一轮突变验证量出的一件事留在这里当提醒：把 clamp 写错时 4 例夹具只有 2 例红 ——
 * 另外两例的取值让对错表达式给出同一个数。夹具必须能区分，否则"全绿"没有意义。
 */

import { describe, it, expect } from 'vitest';
import {
  NODE_TYPES,
  exportPipelineToScript,
  pipelineExportCoverage,
  LEGACY_SCRIPT_TYPES,
  type NodeScriptCtx,
  type PipelineNode,
} from './pipelineEngine';
import { math, getEvalScope } from '@/lib/engine/mathInstance';
import { FN_NAMES } from './registry/function';

function node(type: string, config: Record<string, unknown> = {}, id = 'n1'): PipelineNode {
  const def = NODE_TYPES[type as keyof typeof NODE_TYPES];
  return {
    id,
    type: type as never,
    position: { x: 0, y: 0 },
    config: { ...def.defaultConfig, ...config },
  };
}

/** 执行一条 `name = expr`，返回被赋的值（没有赋值号就只求值）。 */
function evalLine(scope: Record<string, unknown>, line: string): unknown {
  const idx = line.indexOf(' = ');
  if (idx < 0) return math.compile(line).evaluate(scope) as unknown;
  const name = line.slice(0, idx);
  const value = math.compile(line.slice(idx + 3)).evaluate(scope) as unknown;
  scope[name] = value;
  return value;
}

/**
 * 把接进端口的值写成脚本字面量。
 * 刻意用**不带引号的键**（`{ x: 3, y: 4 }`）而不是 JSON.stringify 的
 * `{\"x\":3}` —— 脚本语言的对象字面量是否接受带引号的键我没有依据，
 * 而对分测试会当场告诉我答案；写不出可靠字面量的类型（字符串以外的奇怪结构）
 * 一律先不映射。
 */
function toLiteral(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(toLiteral).join(', ')}]`;
  if (v && typeof v === 'object') {
    const parts = Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${toLiteral(x)}`);
    return `{ ${parts.join(', ')} }`;
  }
  if (typeof v === 'string') return JSON.stringify(v);
  return String(v);
}

/**
 * mathjs 把 `[1,2,3]` 读成 Matrix，而且会**嵌在对象里**（曲线对象就是
 * `{ points: DenseMatrix }`）。所以递归要走到数组元素和对象的每个值上，
 * 不能只把最外层剥掉 —— curve-merge 那次比较失败就是这么来的。
 */
function plain(v: unknown): unknown {
  if (v && typeof v === 'object' && 'toArray' in v) {
    return plain((v as { toArray: () => unknown[] }).toArray());
  }
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = plain(x);
    return out;
  }
  return v;
}

/**
 * 图 vs 脚本：同一个输入，两条路线必须给出同一个数。
 * `values` 是接进各输入端口的值（标量或数组），`ports` 是要逐个比对的输出口。
 */
type Fixture = {
  type: string;
  values: Record<string, unknown>;
  config?: Record<string, unknown>;
  ports?: string[];
};

const FIDELITY: Fixture[] = [
  { type: 'negate', values: { x: 0.5 } },
  { type: 'negate', values: { x: -3.25 } },
  { type: 'reciprocal', values: { x: 4 } },
  { type: 'reciprocal', values: { x: 0.125 } },
  // 分别落在窗口内 / 上界外 / 下界外：只有后两种能区分 min 与 max 写反
  { type: 'clamp', values: { x: 0.5 } },
  { type: 'clamp', values: { x: 5 }, config: { min: 0, max: 1 } },
  { type: 'clamp', values: { x: -3 }, config: { min: 0, max: 10 } },
  { type: 'clamp', values: { x: 7 }, config: { min: 2, max: 6 } },
  { type: 'map-range', values: { x: 25 } },
  { type: 'map-range', values: { x: 0.5 }, config: { inMin: 0, inMax: 1, outMin: -1, outMax: 1 } },
  // 退化输入区间：execute 走 span===0 分支，脚本也必须写出同一个数而不是除零表达式
  { type: 'map-range', values: { x: 9 }, config: { inMin: 3, inMax: 3, outMin: -2, outMax: 5 } },
  { type: 'lerp', values: { a: 4, b: 9, t: 0.25 } },
  { type: 'lerp', values: { a: -1, b: 1, t: 0.5 } },
  // 一个节点展开成三条语句：三个口都比，才同时验到 mean / variance / stddev 的语义
  {
    type: 'mean-variance',
    values: { data: [2, 4, 4, 4, 5, 5, 7, 9] },
    ports: ['mean', 'variance', 'stddev'],
  },
  { type: 'mean-variance', values: { data: [1, 2, 3, 4] }, ports: ['mean', 'variance', 'stddev'] },
  { type: 'mean-variance', values: { data: [7, 7, 7] }, ports: ['mean', 'variance', 'stddev'] },
  // ── 向量族：全部取**非对称**分量，这样 x/y 写反、符号写反都会分开
  { type: 'vec2-compose', values: { x: 2, y: 7 }, ports: ['vec'] },
  { type: 'vec2-decompose', values: { vec: { x: 2, y: 7 } }, ports: ['x', 'y'] },
  { type: 'dot-product', values: { a: { x: 2, y: 7 }, b: { x: 5, y: 1 } } },
  { type: 'cross-product', values: { a: { x: 2, y: 7 }, b: { x: 5, y: 1 } } },
  { type: 'vec-magnitude', values: { vec: { x: 3, y: 4 } } },
  // 零向量：守卫分支。没有它，脚本里 0/0 得到 NaN 而图上得到 {0,0}，两者都会"看起来算完了"
  { type: 'vec-magnitude', values: { vec: { x: 0, y: 0 } } },
  { type: 'vec-normalize', values: { vec: { x: 3, y: 4 } }, ports: ['vec'] },
  { type: 'vec-normalize', values: { vec: { x: 0, y: 0 } }, ports: ['vec'] },
  // 旋转取**非直角**角度：90° 的整数倍会让写反 sin/cos 的两个版本给出同样的分量，不判别
  { type: 'vec-rotate', values: { vec: { x: 2, y: 7 }, angle: 0.7 }, ports: ['vec'] },
  { type: 'vec-rotate', values: { vec: { x: -1.5, y: 4 }, angle: -2.2 }, ports: ['vec'] },
  // ── 矩阵算子：4 个有忠实写法（取对角阵，让逆的元素在二进制下精确可表示）
  { type: 'matrix-op', values: { matrix: [[1, 2], [3, 4]] }, config: { op: 'det' } },
  { type: 'matrix-op', values: { matrix: [[1, 2], [3, 4]] }, config: { op: 'trace' } },
  { type: 'matrix-op', values: { matrix: [[1, 2], [3, 4]] }, config: { op: 'transpose' } },
  { type: 'matrix-op', values: { matrix: [[2, 0], [0, 4]] }, config: { op: 'inv' } },
  // 曲线合并：脚本里就是两个曲线对象的数组字面量
  {
    type: 'curve-merge',
    values: {
      a: { points: [{ x: 0, y: 1 }, { x: 1, y: 3 }], closed: false },
      b: { points: [{ x: 2, y: 0 }], closed: true },
    },
    ports: ['curves'],
  },
  // 数据节点：脚本里写的是**解析后的**数列，不是原始文本（三种写法都要一致）
  { type: 'data-input', values: {}, config: { data: '[1, 2, 3, 4, 5]' }, ports: ['data'] },
  { type: 'data-input', values: {}, config: { data: '1, 5, 9' }, ports: ['data'] },
  { type: 'data-input', values: {}, config: { data: '4 5 6' }, ports: ['data'] },
];

function ctxFor(n: PipelineNode, fx: Fixture): { ctx: NodeScriptCtx; scope: Record<string, unknown> } {
  const scope = getEvalScope() as Record<string, unknown>;
  for (const [port, v] of Object.entries(fx.values)) {
    evalLine(scope, `v_${port} = ${toLiteral(v)}`);
  }
  const ctx: NodeScriptCtx = {
    config: n.config,
    in: Object.fromEntries(Object.keys(fx.values).map((k) => [k, `v_${k}`])),
    out: (p) => `v_out_${p}`,
    num: (k, f) => {
      const v = Number(n.config[k]);
      return Number.isFinite(v) ? v : f;
    },
    str: (k, f = '') => String(n.config[k] ?? f),
    wired: (p) => p in fx.values,
  };
  return { ctx, scope };
}

describe('蓝图导出的脚本与图算的是同一个数', () => {
  it('忠实性样本不为空（否则这一整批断言是空的）', () => {
    expect(FIDELITY.length).toBeGreaterThanOrEqual(34);
  });

  for (const fx of FIDELITY) {
    const label = `${fx.type} @ ${JSON.stringify(fx.values)}${fx.config ? ` cfg=${JSON.stringify(fx.config)}` : ''}`;
    it(label, () => {
      const def = NODE_TYPES[fx.type as keyof typeof NODE_TYPES];
      expect(typeof def.toScript, `${fx.type} 没有声明 toScript`).toBe('function');

      const n = node(fx.type, fx.config ?? {}, 'u1');
      const expected = def.execute(fx.values, n.config, { variables: {} } as never) as Record<
        string,
        unknown
      >;

      const { ctx, scope } = ctxFor(n, fx);
      const produced = def.toScript!(ctx);
      const lines = Array.isArray(produced) ? produced : produced ? [produced] : [];
      expect(lines.length, `${fx.type} 拒绝翻译（返回 null）`).toBeGreaterThan(0);

      const ports = fx.ports ?? ['result'];
      expect(lines.length).toBeGreaterThanOrEqual(ports.length);
      for (const line of lines) evalLine(scope, line);

      for (const port of ports) {
        const got = plain(scope[`v_out_${port}`]);
        const want = plain(expected[port]);
        if (Array.isArray(want)) {
          expect(got, `${fx.type}.${port} 数列不一致`).toEqual(want);
        } else if (want && typeof want === 'object') {
          // 向量这类结构：逐字段按数值容差比，而不是整块 toEqual（浮点位级相等是巧合）
          const g = got as Record<string, number>;
          const w = want as Record<string, number>;
          expect(Object.keys(g).sort(), `${fx.type}.${port} 字段集合不同`).toEqual(Object.keys(w).sort());
          for (const k of Object.keys(w)) {
            expect(Math.abs(g[k] - w[k]), `${fx.type}.${port}.${k}`).toBeLessThanOrEqual(
              Math.max(1e-12, Math.abs(w[k]) * 1e-12),
            );
          }
        } else {
          expect(Number.isFinite(got as number), `${fx.type}.${port} 不是有限数`).toBe(true);
          expect(Math.abs((got as number) - (want as number))).toBeLessThanOrEqual(
            Math.max(1e-12, Math.abs(want as number) * 1e-12),
          );
        }
      }
    });
  }

  /**
   * 有些算子脚本语言里**根本没有**（rank / cond / svd / eigen）。
   * legacy 映射以前的做法是把 op 名字原样当函数名输出，于是产出
   * `n_x_result = rank(n_a_matrix)` 这种跑不通、却看起来像代码的一句。
   * 现在要求它明确拒绝，并且脚本里不能出现那个函数名。
   */
  /**
   * 函数名逐个对分：节点表里的每一个名字，脚本要么算出同一个数，要么明确不翻译。
   * 这一批的价值在于它同时验两件我不可能靠记忆确认的事：
   *  - mathjs 里到底有没有 `cbrt` / `sinh` 这些名字（没有就会红）；
   *  - 本项目把 `log` 覆盖成 10 为底之后，脚本里的 `log(x)` 与节点算的是不是同一个数。
   */
  it.each(FN_NAMES.filter((n) => n !== 'custom'))('function-apply 的 %s 与节点同值或明确拒绝', (name) => {
    const def = NODE_TYPES['function-apply'];
    const n = node('function-apply', { fn: name }, 'f1');
    const x = 0.7;
    const ctx: NodeScriptCtx = {
      config: n.config,
      in: { x: 'v_x' },
      out: (p) => `v_out_${p}`,
      num: (k, f) => Number(n.config[k] ?? f),
      str: (k, f = '') => String(n.config[k] ?? f),
      wired: () => true,
    };
    const produced = def.toScript!(ctx);
    const lines = Array.isArray(produced) ? produced : produced ? [produced] : [];
    if (lines.length === 0) {
      // 拒绝翻译的名字：节点自己也不能因为"不认识"就静默算 sin（见下一条测试）
      expect(['ln', 'custom']).toContain(name);
      return;
    }
    const scope = getEvalScope() as Record<string, unknown>;
    evalLine(scope, `v_x = ${x}`);
    for (const l of lines) evalLine(scope, l);
    const expected = def.execute({ x }, n.config, { variables: {} } as never) as { result: number };
    const got = scope['v_out_result'] as number;
    expect(Number.isFinite(got), `脚本侧 ${name}(${x}) 没给出数`).toBe(true);
    expect(Math.abs(got - expected.result)).toBeLessThanOrEqual(
      Math.max(1e-12, Math.abs(expected.result) * 1e-12),
    );
  });

  it('函数名不认识时：脚本拒绝翻译，图上如实报错（不再静默算 sin）', () => {
    const def = NODE_TYPES['function-apply'];
    const n = node('function-apply', { fn: 'sqrt2' }, 'f2');
    const ctx: NodeScriptCtx = {
      config: n.config,
      in: { x: 'v_x' },
      out: (p) => `v_out_${p}`,
      num: (k, f) => Number(n.config[k] ?? f),
      str: (k, f = '') => String(n.config[k] ?? f),
      wired: () => true,
    };
    expect(def.toScript!(ctx)).toBeNull();
    // 这里锁的是 execute 的旧行为：`fnMap[fn] ?? Math.sin` —— 不认识的名字给出正弦，
    // 一个错字会变成一个看起来完全合理的错数。
    expect(() => def.execute({ x: 0.7 }, n.config, { variables: {} } as never)).toThrow(/未知函数/);
    // custom 也不翻译：表达式里的 x 靠运行期 scope 绑定，脚本里没有那个绑定
    const custom = node('function-apply', { fn: 'custom', customExpr: 'x^2+1' }, 'f3');
    expect(def.toScript!({ ...ctx, config: custom.config })).toBeNull();
  });

  it.each(['rank', 'cond', 'svd', 'eigen'])('matrix-op 的 %s 不硬凑翻译，且脚本里不出现假函数名', (op) => {
    const def = NODE_TYPES['matrix-op'];
    const n = node('matrix-op', { op }, 'm1');
    const ctx: NodeScriptCtx = {
      config: n.config,
      in: { matrix: 'v_m' },
      out: (p) => `v_out_${p}`,
      num: (k, f) => Number(n.config[k] ?? f),
      str: (k, f = '') => String(n.config[k] ?? f),
      wired: () => true,
    };
    expect(def.toScript!(ctx)).toBeNull();
    const script = exportPipelineToScript(
      [n],
      [{ id: 'e', from: 'src', fromPort: 'matrix', to: 'm1', toPort: 'matrix' }] as never,
    );
    expect(script).not.toContain(`${op}(`);
    expect(script).toContain('matrix/matrix-op ×1');
  });

  it('没接线的端口不硬翻译成 0', () => {
    const base: NodeScriptCtx = {
      config: {},
      in: {},
      out: (p) => `v_out_${p}`,
      num: (_k, f) => f,
      str: (_k, f = '') => f ?? '',
      wired: () => false,
    };
    expect(NODE_TYPES['negate'].toScript!(base)).toBeNull();
    // mean-variance 同理：data 口没接线时必须拒绝翻译，而不是写出 mean(0)
    expect(NODE_TYPES['mean-variance'].toScript!(base)).toBeNull();
  });
});

describe('导出不得静默丢节点', () => {
  const unmapped = Object.entries(NODE_TYPES).find(
    ([, def]) => !def.toScript && !LEGACY_SCRIPT_TYPES.has(def.type as string),
  );

  it('至少存在一种未覆盖节点，否则这条回归锁本身是空的', () => {
    expect(unmapped, '所有节点都已覆盖？请把名单收紧').toBeTruthy();
  });

  it('未覆盖的节点在脚本里被点名，而不是被省略', () => {
    const [type, def] = unmapped!;
    const script = exportPipelineToScript([node(type, {}, 'x1')], []);
    expect(script).toContain('没有翻译进这段脚本');
    expect(script).toContain(`${def.category}/${type}`);
    // 而且只出现一条：不能把已翻译的也说成缺失
    expect((script.match(/×/g) ?? []).length).toBe(1);
  });

  it('覆盖率口径与脚本正文同源', () => {
    const [type] = unmapped!;
    const nodes = [node('number-input', { value: 2 }, 'a'), node(type, {}, 'b')];
    const cov = pipelineExportCoverage(nodes);
    expect(cov.total).toBe(2);
    expect(cov.untranslated).toEqual([expect.stringContaining(type)]);
    expect(exportPipelineToScript(nodes, [])).toContain('覆盖 1/2 个节点');
  });

  it('一个节点展开多条语句时，行数与节点数分别如实报', () => {
    const nodes = [node('data-input', { data: '[1, 2, 3]' }, 'd'), node('mean-variance', {}, 'm')];
    const edges = [{ id: 'e1', from: 'd', fromPort: 'data', to: 'm', toPort: 'data' }] as never;
    const script = exportPipelineToScript(nodes, edges);
    const body = script.split('\n').filter((l) => l && !l.trim().startsWith('#'));
    // data-input 1 行 + mean-variance 3 行 = 4 行，但只有 2 个节点
    expect(body).toHaveLength(4);
    expect(script).toContain('覆盖 2/2 个节点');
  });

  it('legacy 名单不腐烂：每项都还是真实节点类型', () => {
    const stale = [...LEGACY_SCRIPT_TYPES].filter((t) => !(t in NODE_TYPES));
    expect(stale, `这些类型已不存在，legacy 名单要删：${stale.join(', ')}`).toEqual([]);
  });

  it('声明式映射只增不减（每迁一类就把地板抬高）', () => {
    const declared = Object.values(NODE_TYPES).filter((d) => d.toScript).map((d) => d.type as string);
    const REQUIRED = [
      'negate',
      'reciprocal',
      'clamp',
      'map-range',
      'lerp',
      'mean-variance',
      'data-input',
      'vec2-compose',
      'vec2-decompose',
      'dot-product',
      'cross-product',
      'vec-magnitude',
      'vec-normalize',
      'vec-rotate',
      'matrix-op',
      'curve-merge',
    ];
    for (const t of REQUIRED) expect(declared, `声明式映射里少了 ${t}`).toContain(t);
    expect(declared.length, `toScript 覆盖数掉到 ${declared.length}`).toBeGreaterThanOrEqual(
      REQUIRED.length,
    );
  });
});
