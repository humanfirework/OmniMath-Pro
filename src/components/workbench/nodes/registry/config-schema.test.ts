/**
 * 声明式 configSchema —— 蓝图 P0 可用性。
 *
 * 覆盖：
 *   - 每个声明了 configSchema 的节点，schema 结构合法（key/label/type 齐全，
 *     number 字段 min<max，select 字段有非空 options）
 *   - schema 字段的 key 与 defaultConfig 对齐（避免「写了 schema 但读不到默认值」）
 *   - 端口类型色盘覆盖全部 PortDataType（供端口颜色编码使用）
 */

import { describe, it, expect } from 'vitest';
import { NODE_TYPES, type NodeConfigField, type PortDataType } from '../pipelineEngine';

/** 节点类型 → 端口类型色盘（需与 NodePipeline 的端口颜色编码保持一致）。 */
const PORT_TYPE_COLORS: Record<PortDataType, string> = {
  number: 'emerald',
  expression: 'blue',
  matrix: 'violet',
  curve: 'orange',
  curves: 'orange',
  image: 'rose',
  animation: 'cyan',
  plot: 'sky',
  any: 'gray',
};

/**
 * 活性探针用的可比快照。
 * 不能直接拿 `JSON.stringify` 比：它把 `Infinity` / `-Infinity` / `NaN` 一律写成 `null`，
 * 于是 `inv(0) = -∞` 与 `inv(1) = +∞` 看起来「输出一样」—— 那是探针瞎了，不是旋钮是假的。
 * 我第一版就是这样把 `distribution.quantile` 误判成装饰字段的。
 */
function snapshot(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    typeof val === 'number' && !Number.isFinite(val) ? `#${String(val)}` : val,
  );
}

describe('蓝图 configSchema 完整性', () => {
  const schemaNodes = Object.values(NODE_TYPES).filter(
    (def) => def.configSchema && def.configSchema.length > 0,
  );

  it('至少有一个节点接入声明式 configSchema', () => {
    expect(schemaNodes.length).toBeGreaterThan(0);
  });

  it('每个 schema 字段结构合法', () => {
    const problems: string[] = [];
    for (const def of schemaNodes) {
      def.configSchema!.forEach((field: NodeConfigField, idx: number) => {
        const pos = `${def.type}.configSchema[${idx}]`;
        if (!field.key) problems.push(`${pos}: 缺少 key`);
        if (!field.label) problems.push(`${pos}: 缺少 label`);
        if (field.type === 'number') {
          const min = field.min ?? 0;
          const max = field.max ?? 1;
          if (min >= max) problems.push(`${pos}: number min>=max (${min}>=${max})`);
          if (!Number.isFinite(field.step ?? 1)) problems.push(`${pos}: step 非法`);
        }
        if (field.type === 'select') {
          if (!field.options || field.options.length === 0) {
            problems.push(`${pos}: select 缺少 options`);
          } else {
            for (const o of field.options) {
              if (!o.value) problems.push(`${pos}: option 缺少 value`);
              if (!o.label) problems.push(`${pos}: option 缺少 label`);
            }
          }
        }
      });
    }
    expect(problems).toEqual([]);
  });

  it('schema 字段的 key 与 defaultConfig 对齐（有默认值的字段应存在）', () => {
    const missing: string[] = [];
    for (const def of schemaNodes) {
      def.configSchema!.forEach((field) => {
        // 仅校验「在 defaultConfig 中声明了默认值」的字段 —— 这类字段运行期会
        // 读取 config[field.key]，若 schema 用了别名 key 就会读不到默认值。
        if (
          Object.prototype.hasOwnProperty.call(def.defaultConfig, field.key) &&
          def.defaultConfig[field.key] === undefined
        ) {
          missing.push(`${def.type}.${field.key}: defaultConfig 中缺默认值`);
        }
      });
    }
    expect(missing).toEqual([]);
  });

  it('仿真块全覆盖：有可调默认参数者必须暴露 configSchema', () => {
    // 回归锁：仿真节点此前只写 defaultConfig、不写 configSchema，
    // 于是「搭好了闭环却改不了增益/时间常数」——参数在代码里，界面上没有。
    const offenders: string[] = [];
    for (const def of Object.values(NODE_TYPES)) {
      if (def.category !== 'simulation') continue;
      if (Object.keys(def.defaultConfig ?? {}).length === 0) continue;
      if (!def.configSchema || def.configSchema.length === 0) offenders.push(def.type as string);
    }
    expect(offenders).toEqual([]);
  });

  /**
   * 同一条不变量**扩到微积分块**（§33.4 的教训）。
   * 这里刻意用「已迁移类别白名单 + 只减不增」而不是假装全项目都覆盖了：
   * 其余类别（matrix/vector/statistics/plot…）多数还是手写面板，
   * 一刀切会造出假绿。名单每迁一类就短一项。
   */
  const MIGRATED_CATEGORIES = ['simulation', 'calculus', 'statistics'] as const;
  it('已迁移类别全覆盖：有可调默认参数者必须暴露 configSchema', () => {
    const offenders: string[] = [];
    for (const def of Object.values(NODE_TYPES)) {
      if (!MIGRATED_CATEGORIES.includes(def.category as (typeof MIGRATED_CATEGORIES)[number])) continue;
      if (Object.keys(def.defaultConfig ?? {}).length === 0) continue;
      if (!def.configSchema || def.configSchema.length === 0) offenders.push(def.type as string);
    }
    expect(offenders).toEqual([]);
  });

  it('schema 键必须是 defaultConfig 里真实存在的键（所有类别，防装饰性控件）', () => {
    // 原来这条只对 simulation 生效。solve-equation 的手写面板写的
    // xMin/xMax 引擎根本不读，就是同一族问题的反面：控件存在但没人读。
    const bad: string[] = [];
    for (const def of Object.values(NODE_TYPES)) {
      if (!def.configSchema) continue;
      for (const field of def.configSchema) {
        if (!Object.prototype.hasOwnProperty.call(def.defaultConfig, field.key)) {
          bad.push(`${def.type}.${field.key} 不在 defaultConfig 中`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('仿真块的 schema 字段必须是 defaultConfig 里真实存在的键（防拼错键名静默失效）', () => {
    // 已由上面「所有类别」那条同名单断言取代；保留此名是因为回归记录里引用过它。
    const bad: string[] = [];
    for (const def of Object.values(NODE_TYPES)) {
      if (def.category !== 'simulation' || !def.configSchema) continue;
      for (const field of def.configSchema) {
        if (!Object.prototype.hasOwnProperty.call(def.defaultConfig, field.key)) {
          bad.push(`${def.type}.${field.key} 不在 defaultConfig 中`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  /**
   * 「参数在代码里、界面上没有」的**存量名单**（实测：95 种节点里 15 种有可调默认值
   * 却既无 configSchema 也无手写面板）。
   *
   * 为什么要名单而不是直接要求归零：这些节点里很多还需要正确的 select 取值域
   * （distribution 的名字、op 的取值），得逐个读 execute 才能写对，
   * 瞎填选项就是造新的假控件。名单的作用是把现状**钉成上界**：
   *   - 谁新加一个「有默认值、没面板」的节点 → 这条红；
   *   - 谁把名单里的某项迁好 → 名单里那条变陈旧 → 这条也红，逼你删掉它。
   * 两个方向都只会让名单变短，不会变长（同 eslint ratchet 的做法）。
   */
  const HIDDEN_KNOB_ALLOWLIST: string[] = [];

  it('无面板节点不得超过存量名单，且名单不得含已迁移的项（只减不增）', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const ui = readFileSync(
      join(process.cwd(), 'src/components/workbench/nodes/NodePipeline.tsx'),
      'utf8',
    );
    // 配置面板那个 switch（`configSchema` 在它之前就被短路，见 NodePipeline.tsx:3792）
    const switchStart = ui.indexOf('  switch (node.type) {');
    expect(switchStart, '找不到配置面板的 switch，检测方式已失效').toBeGreaterThan(-1);
    const caseTypes = new Set(
      [...ui.slice(switchStart).matchAll(/^\s{4}case '([a-z0-9-]+)':/gm)].map((m) => m[1]),
    );

    const offenders: string[] = [];
    for (const def of Object.values(NODE_TYPES)) {
      if (Object.keys(def.defaultConfig ?? {}).length === 0) continue;
      if (def.configSchema && def.configSchema.length > 0) continue;
      if (caseTypes.has(def.type as string)) continue;
      offenders.push(`${def.category}/${def.type}`);
    }

    // 1) 现状不得比名单更差
    const newlyBlind = offenders.filter((o) => !HIDDEN_KNOB_ALLOWLIST.includes(o));
    expect(newlyBlind, `新增的「参数在代码里、界面上没有」节点：${newlyBlind.join(', ')}`).toEqual([]);
    // 2) 名单不得虚高（迁完了就删掉，否则名单会撒谎）
    const stale = HIDDEN_KNOB_ALLOWLIST.filter((o) => !offenders.includes(o));
    expect(stale, `名单里的节点已经有面板了，请从 HIDDEN_KNOB_ALLOWLIST 删除：${stale.join(', ')}`).toEqual([]);
  });

  /**
   * 「旋钮必须真的动得出结果」。§33.4 那一类缺陷的两个方向都在这里被抓：
   * 控件写了引擎不读的键（假控件），以及引擎读了控件不写的键（藏起来的参数）。
   * 做法：每个字段取两个取值跑同一组输入，断言输出不同。
   *
   * 探针的第三个元素是**基准配置补丁**，处理「参数只对某几种取值生效」的条件性：
   * `min/max` 只在 `distribution: 'uniform'` 下改变结果，不给补丁就会把真旋钮误判成假的
   * （上一轮我就是这么误判的，所以才错误地「跳过了 text 字段」）。
   *
   * text 字段这次也纳入探针：上一轮我以「同一表达式无法判活」为由跳过它，
   * 那是构造方式的问题而不是限制 —— 把表达式写成同时含 x 与 y，
   * 「积分变量」这个字段立刻就活了。**写下「无法测试」之前先换现场。**
   */
  /**
   * 第二批迁移的节点：取值与接线都用**通用规则**推导，避免我凭印象编现场。
   *
   * 两条关键规则：
   *  - 探针取值来自 schema 自己（number 取 [min,max]，select 取前两个 option，
   *    boolean 取 false/true）—— 所以测的是「这个字段有没有作用范围」，
   *    而不是我手挑的两个数；
   *  - **与被测字段同名的输入端口要先断开**：`log-base` 有 `base` 输入端口，
   *    而 execute 里端口值优先于 `config.base`；若同时接线又拨旋钮，
   *    端口会赢，探针就会把一个真旋钮误判成假的。
   */
  const GENERIC_TYPES = [
    'random-sample',
    'distribution',
    'parametric-curve',
    'curve-resample',
    'curve-transform',
    'clamp',
    'map-range',
    'min-max',
    'compare',
    'log-base',
    'degrees-radians',
    'threshold-gate',
    'svg-export',
  ];

  /**
   * 通用取值的**例外名单**（不是放宽规则，而是给规则补上它推不出来的现场）。
   *
   * `clamp` 的两个界只在**跨越接入数据**时才看得出差别：schema 给的区间是 ±1e6，
   * 通用规则取「default 与 default+span/4」会得到 0 与 500000 —— 对 x=0.5 而言
   * 前者不裁剪、后者被 max=1 拦住，两个结果都是 0.5/1 里的那个，于是真旋钮被判成假的。
   * 这里手写一对把 x 夹在中间的取值（min 一项 0<0.5<0.8，max 一项 0.2<0.5<1），
   * 并保留「每个字段都必须有探针」这条硬约束。
   */
  const GENERIC_PROBE_OVERRIDES: Record<string, Record<string, [unknown, unknown]>> = {
    clamp: { min: [0, 0.8], max: [1, 0.2] },
  };
  const GENERIC_INPUTS: Record<string, Record<string, unknown>> = {
    'parametric-curve': { xExpr: 'cos(t)', yExpr: 'sin(t)', tMin: 0, tMax: 6 },
    'curve-resample': { curve: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 4 }], closed: false } },
    'curve-transform': { curve: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 4 }], closed: false } },
    clamp: { x: 0.5 },
    'map-range': { x: 0.5 },
    'min-max': { a: 4, b: 9 },
    compare: { a: 4, b: 9 },
    'log-base': { x: 8 },
    'degrees-radians': { x: 90 },
    'threshold-gate': { x: 0.5 },
    'svg-export': { curves: [{ name: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 2 }], closed: false }] },
  };

  for (const type of GENERIC_TYPES) {
    const def = NODE_TYPES[type];
    it(`${type}：schema 里每个字段的取值范围都能改变结果`, () => {
      const fields = def.configSchema ?? [];
      expect(fields.length, `${type} 没有 configSchema`).toBeGreaterThan(0);
      for (const field of fields) {
        const overridden = GENERIC_PROBE_OVERRIDES[type]?.[field.key];
        let pair: [unknown, unknown] | null = overridden ?? null;
        if (!overridden) {
          if (field.type === 'select') {
            pair = field.options.length >= 2 ? [field.options[0]!.value, field.options[1]!.value] : null;
          } else if (field.type === 'boolean') {
            pair = [false, true];
          } else if (field.type === 'number') {
            const lo = field.min ?? 0;
            const hi = field.max ?? 100;
            const d = Number(field.default ?? (lo + hi) / 2);
            // **不要用 [min, max] 当探针**：概率类字段的两端都是退化点
            // （p=0 与 p=1 都能让几何分布整串结果变 NaN/∞），那样两个"不同"取值
            // 其实同样无效，探针就会把真旋钮读成假的。
            // 这里取 default 与「区间内另一个点」，两端退化不触发。
            const alt = d + (hi - lo) / 4 > hi ? lo + (hi - lo) * 0.75 : d + (hi - lo) / 4;
            pair = alt !== d ? [d, alt] : null;
          }
        }
        expect(pair, `${type}.${field.key} 无法自动取一对不同值，请补显式探针`).toBeTruthy();

        const run = (value: unknown) => {
          const inputs: Record<string, unknown> = { ...(GENERIC_INPUTS[type] ?? {}) };
          delete inputs[field.key]; // 同名的输入端口会盖掉 config，必须断开
          // 条件字段要先让条件成立，否则测的是「被隐藏的字段」而不是「无效的参数」
          const cond = field.showIf;
          const base = {
            ...def.defaultConfig,
            ...(cond ? { [cond.key]: Array.isArray(cond.equals) ? cond.equals[0] : cond.equals } : {}),
            [field.key]: value,
          };
          try {
            const out = def.execute(inputs, base, {
              variables: {},
            } as never);
            return snapshot(out ?? null);
          } catch (err) {
            return `THROWN:${(err as Error).message.slice(0, 40)}`;
          }
        };
        expect(
          run(pair![0]) !== run(pair![1]),
          `${type}.${field.key}：取 ${JSON.stringify(pair![0])} 与 ${JSON.stringify(pair![1])} 输出一样`,
        ).toBe(true);
      }
    });
  }

  it('通用探针的例外名单不得留陈旧项（每项必须指向真实字段）', () => {
    const stale: string[] = [];
    for (const [type, probes] of Object.entries(GENERIC_PROBE_OVERRIDES)) {
      expect(GENERIC_TYPES, `${type} 有探针例外但不在通用批次里`).toContain(type);
      const keys = new Set((NODE_TYPES[type]?.configSchema ?? []).map((f) => f.key));
      for (const key of Object.keys(probes)) {
        if (!keys.has(key)) stale.push(`${type}.${key}`);
      }
    }
    expect(stale, `这些手工探针已无对应字段，请删除：${stale.join(', ')}`).toEqual([]);
  });

  describe('已迁移类别的每个字段都真的影响结果', () => {
    type Probe = [unknown, unknown, Record<string, unknown>?];
    type Fixture = {
      type: string;
      inputs: Record<string, unknown>;
      /** 字段键 → 两个应当产生不同结果的取值（可带基准配置补丁） */
      probes: Record<string, Probe>;
    };
    const fixtures: Fixture[] = [
      {
        type: 'derivative',
        inputs: { expr: 'x^2 + y^2' },
        probes: { variable: ['x', 'y'], showSteps: [false, true] },
      },
      {
        type: 'integrate',
        inputs: { expr: 'x^2' },
        // variable 这一对是**活性证明**而不是语义证明：改成 z 之后表达式里的 x
        // 没人绑定，求积拿不到值 → 节点抛错，与对 x 积分必然不同。
        // （想用「同时含 x 与 y 的表达式」判活需要另一个符号在全局 scope 里有值 ——
        //  蓝图节点的求值域是 `getEvalScope()` 那个共享引擎 scope，不是图内 ctx，
        //  所以这里不依赖测试去改全局状态。）
        probes: { variable: ['x', 'z'], a: [-1, 3], b: [1, 5] },
      },
      {
        type: 'symbolic-integrate',
        inputs: { expr: 'x^2 + y^2' },
        probes: { variable: ['x', 'y'] },
      },
      {
        type: 'solve-equation',
        inputs: { expr: 'x - 50' },
        probes: { variable: ['x', 'y'], lo: [-20, -100], hi: [20, 100], samples: [20, 400] },
      },
      {
        type: 'taylor-series',
        inputs: { expr: 'exp(x)' },
        probes: { variable: ['x', 'y'], order: [2, 6], center: [0, 1], point: [0, 1] },
      },
      {
        type: 'ode-solve',
        inputs: { expr: 'y', x0: 0, y0: 1, xEnd: 1 },
        probes: { method: ['euler', 'rk4'], stepSize: [0.5, 0.05] },
      },
      {
        type: 'limit',
        inputs: { expr: '1/x' },
        probes: { variable: ['x', 'y'], point: [2, 4], at: ['finite', 'inf'] },
      },
      {
        type: 'histogram',
        inputs: { data: [1, 2, 2, 3, 3, 3, 4, 9] },
        probes: { binCount: [3, 12] },
      },
      {
        type: 'data-input',
        inputs: {},
        probes: { data: ['[1, 2, 3, 4, 5]', '1, 5, 9'] },
      },
    ];

    for (const fx of fixtures) {
      const def = NODE_TYPES[fx.type];
      it(`${fx.type}：每个字段拨动都有反应`, () => {
        const fields = def.configSchema ?? [];
        expect(fields.length, `${fx.type} 没有 configSchema`).toBeGreaterThan(0);
        for (const field of fields) {
          const probe = fx.probes[field.key];
          // 新加字段没配探针 → 这条先红，避免出现「加了个没人验证的旋钮」
          expect(probe, `${fx.type}.${field.key} 没有活性探针`).toBeTruthy();
          const run = (value: unknown) => {
            const config = { ...def.defaultConfig, ...(probe[2] ?? {}), [field.key]: value };
            try {
              const out = def.execute(fx.inputs, config, { variables: {} } as never) as Record<
                string,
                unknown
              >;
              return snapshot(out ?? null);
            } catch (err) {
              return `THROWN:${(err as Error).message.slice(0, 40)}`;
            }
          };
          expect(
            run(probe[0]) !== run(probe[1]),
            `${fx.type}.${field.key}：取 ${JSON.stringify(probe[0])} 与 ${JSON.stringify(probe[1])} 输出一样 —— 这个旋钮是假的`,
          ).toBe(true);
        }
      });
    }
  });

  /**
   * 「把参数暴露出来」这件事本身不得改变任何已有图形的数值。
   *
   * 判据不是我去读代码比默认值，而是拿引擎自己的回退当参照系：
   * 只给 `distribution`（其余参数一律不传）时，`makeDist` 用的是它内部的 `?? 值`；
   * 传上 `defaultConfig` 时用的是表里的 `def`。两者必须逐位相同 ——
   * 只要表里任何一个 `def` 与引擎回退不一致（例如为了迁就 gamma 把 β 从 2 写成 1），
   * 这条就红。上一轮我把 `alpha` 写成共享一个字段而没有分别核对 gamma/beta 的回退，
   * 是这条测试把它兜住的。
   */
  it('暴露分布参数不改变旧图形的数值（表默认 == 引擎回退）', async () => {
    const { DIST_OPTIONS } = await import('@/lib/probability/distributions');
    // 遍历全部分布，所以名单空转/漏项都会让这条变弱 —— 先钉住数量。
    expect(DIST_OPTIONS.length).toBeGreaterThanOrEqual(14);
    const diffs: string[] = [];
    for (const type of ['random-sample', 'distribution']) {
      const def = NODE_TYPES[type];
      // random-sample 必须给种子，否则「不传参数」那条每次抽到的样本都不一样，
      // 比较就退化成比较随机数。distribution 无随机性，空探针即可。
      const probe: Record<string, unknown> =
        type === 'random-sample' ? { seed: 7, count: 5 } : {};
      for (const opt of DIST_OPTIONS) {
        const bare = snapshot(def.execute({}, { distribution: opt.value, ...probe }, { variables: {} } as never));
        const withDefaults = snapshot(
          def.execute({}, { ...def.defaultConfig, distribution: opt.value, ...probe }, { variables: {} } as never),
        );
        if (bare !== withDefaults) diffs.push(`${type}/${opt.value}`);
      }
    }
    expect(diffs, `这些分布的表默认值与引擎回退不一致：${diffs.join(', ')}`).toEqual([]);
  });

  /**
   * 改名 `p` → `quantile` 的迁移垫片：老图形里存的是 `p`，且**没有** `quantile` 键
   * （新建节点才会铺满 defaultConfig）。没有垫片的话，改名会在用户不知情的情况下
   * 把旧图形的 inv 从 `inv(0.9)` 变回 `inv(0.5)`。
   */
  it('distribution 节点仍认老图形里的 p（quantile 改名不破坏已存图形）', () => {
    const def = NODE_TYPES['distribution'];
    const legacy = def.execute({}, { distribution: 'normal', mu: 0, sigma: 1, p: 0.9 }, { variables: {} } as never) as {
      inv: number;
    };
    const modern = def.execute({}, { ...def.defaultConfig, distribution: 'normal', quantile: 0.9 }, {
      variables: {},
    } as never) as { inv: number };
    expect(legacy.inv).toBeCloseTo(modern.inv, 10);
    // 反向确认这条断言不是空的：不带 p 时走的是默认分位点 0.5。
    // 精度取 6 位与 distributions.test.ts 里既有的 normInv 精度门槛一致 ——
    // 实测 inv(0.5) = -1.25e-9（Acklam 有理近似在中位点的偏差），不是 0，
    // 我一开始按 10 位断言就是把引擎没承诺过的精度当成契约了。
    const untouched = def.execute({}, { distribution: 'normal' }, { variables: {} } as never) as { inv: number };
    expect(untouched.inv).toBeCloseTo(0, 6);
    expect(Math.abs(legacy.inv - untouched.inv)).toBeGreaterThan(0.5);
  });

  it('showIf 的驱动键必须是同一 schema 里真实存在的字段', async () => {
    const { isFieldVisible } = await import('../pipelineEngine');
    const problems: string[] = [];
    const conditional: string[] = [];
    for (const def of Object.values(NODE_TYPES)) {
      const schema = def.configSchema ?? [];
      for (const field of schema) {
        if (!field.showIf) continue;
        conditional.push(`${def.type}.${field.key}←${field.showIf.key}`);
        if (!schema.some((f) => f.key === field.showIf!.key)) {
          problems.push(`${def.type}.${field.key} 的驱动键 ${field.showIf.key} 不存在`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(conditional.length, '没有任何条件字段，这条测试就成了空的').toBeGreaterThan(0);

    const distNode = NODE_TYPES['random-sample'];
    const schema = distNode.configSchema!;
    const mu = schema.find((f) => f.key === 'mu')!;
    expect(isFieldVisible(mu, schema, { distribution: 'normal' })).toBe(true);
    expect(isFieldVisible(mu, schema, { distribution: 'poisson' })).toBe(false);
    // 驱动项没被用户碰过时按驱动字段自己的 default 判定，而不是永远隐藏
    expect(isFieldVisible(mu, schema, {})).toBe(true);
    const minField = schema.find((f) => f.key === 'min')!;
    expect(isFieldVisible(minField, schema, { distribution: 'uniform' })).toBe(true);
    expect(isFieldVisible(minField, schema, { distribution: 'normal' })).toBe(false);
  });

  /**
   * 带 showIf 的字段必须在**条件满足**时是真旋钮 —— 否则条件只是把假旋钮藏起来了。
   */
  it('带 showIf 的字段在条件满足时确实改变结果', () => {
    for (const type of ['random-sample', 'distribution']) {
      const def = NODE_TYPES[type];
      const schema = def.configSchema ?? [];
      const conditional = schema.filter((f) => f.showIf);
      expect(conditional.length, `${type} 没有条件字段`).toBeGreaterThan(0);
      for (const field of conditional) {
        const cond = field.showIf!;
        const wanted = Array.isArray(cond.equals) ? cond.equals[0]! : cond.equals;
        const base = { ...def.defaultConfig, [cond.key]: wanted };
        const current = Number((base as Record<string, unknown>)[field.key]);
        // 只有 number 字段有 min/max：先窄化再取，别假定联合的每个分支都有
        const alt = field.type === 'number' ? field.min : undefined;
        const other = alt !== undefined && alt !== current ? alt : (
          field.type === 'number' ? (field.max as number) : current
        );
        expect(other, `${type}.${field.key} 找不到不同的取值`).not.toBe(current);
        const run = (v: unknown) =>
          snapshot(def.execute({}, { ...base, [field.key]: v }, { variables: {} } as never));
        expect(
          run(current) !== run(other),
          `${type}.${field.key} 在 ${cond.key}=${wanted} 下改了也没反应`,
        ).toBe(true);
      }
    }
  });

  /**
   * 分布参数覆盖率的存量名单：每种分布实际需要的参数（`DIST_PARAMS`，已用 makeDist 源码校验）
   * 减去面板当前暴露的参数（节点用 `min/max` 表达 uniform 的 `a/b`）。
   *
   * 现状是：normal / uniform / lognormal 齐了，其余 11 种分布的专属参数
   * （rate / alpha / beta / df / d1 / d2 / scale / shape / n / p / lambda / r）
   * **在蓝图里根本没有入口** —— 选「指数分布」只能拿到 rate=1。
   * 名单双向：缺口变大会红；补齐了没删也会红。
   */
  const DIST_PARAM_GAPS: Record<string, string[]> = {};

  it('每种分布需要的参数都必须在面板上有对应字段（缺口名单双向只减不增）', async () => {
    const { DIST_PARAMS } = await import('@/lib/probability/distributions');
    const { DIST_FIELDS } = await import('./statistics');
    const gaps: Record<string, string[]> = {};
    for (const [kind, params] of Object.entries(DIST_PARAMS)) {
      const missing = params.filter(
        (p) => !DIST_FIELDS.some(
          (f) => f.engine === p && (f.kinds as string[]).includes(kind),
        ),
      );
      if (missing.length > 0) gaps[kind] = missing;
    }
    const extra = Object.entries(gaps).filter(
      ([kind, missing]) => !missing.every((p) => (DIST_PARAM_GAPS[kind] ?? []).includes(p)),
    );
    expect(extra, `新出现的参数缺口：${JSON.stringify(Object.fromEntries(extra))}`).toEqual([]);
    const stale = Object.entries(DIST_PARAM_GAPS).filter(
      ([kind, listed]) => !listed.every((p) => (gaps[kind] ?? []).includes(p)),
    );
    expect(stale, `这些缺口已补齐，请从 DIST_PARAM_GAPS 删除：${JSON.stringify(stale)}`).toEqual([]);
  });

  /**
   * 反向一致性：字段**宣称**对某个分布有效，那个分布就必须真的读这个参数。
   * 这是「假旋钮」的生成点 —— 表里写错 kinds 或 engine，面板就会摆一个改了没反应的滑块。
   */
  it('DIST_FIELDS 宣称适用的每个分布都真的读那个参数', async () => {
    const { DIST_PARAMS } = await import('@/lib/probability/distributions');
    const { DIST_FIELDS } = await import('./statistics');
    const problems: string[] = [];
    for (const f of DIST_FIELDS) {
      for (const kind of f.kinds) {
        const needed = DIST_PARAMS[kind as keyof typeof DIST_PARAMS] ?? [];
        if (!needed.includes(f.engine)) {
          problems.push(`${f.key}(→${f.engine}) 宣称对 ${kind} 有效，但该分布不读它`);
        }
      }
    }
    expect(problems).toEqual([]);
    // 表必须真的被两个节点用上，否则这整张表是装饰（面板不会生成任何字段）
    for (const type of ['random-sample', 'distribution']) {
      const keys = new Set((NODE_TYPES[type].configSchema ?? []).map((x) => x.key));
      for (const f of DIST_FIELDS) {
        expect(keys.has(f.key), `${type} 的面板缺字段 ${f.key}`).toBe(true);
      }
    }
  });
});

describe('端口类型色盘覆盖', () => {
  it('覆盖全部 PortDataType，且颜色互不冲突（curve/curves 同属曲线族、any 灰色除外）', () => {
    const used = new Set<string>();
    const conflicts: string[] = [];
    for (const type of Object.keys(PORT_TYPE_COLORS) as PortDataType[]) {
      if (type === 'any') continue;
      const color = PORT_TYPE_COLORS[type];
      if (used.has(color)) conflicts.push(`${type} -> ${color}`);
      used.add(color);
    }
    // curve 与 curves 共享橙色是有意设计（同一数据族），不视为冲突。
    expect(conflicts).toEqual(['curves -> orange']);
    expect(used.size).toBeGreaterThanOrEqual(6);
  });
});