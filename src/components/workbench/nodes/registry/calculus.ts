/**
 * Calculus category node definitions.
 * 从 pipelineEngine.ts 拆分而来，行为保持完全一致。
 */

import type { MathNode } from 'mathjs';
import { math, getEvalScope } from '@/lib/engine/mathInstance';
import {
  adaptiveGaussLegendre,
  extrapolatedLimit,
  numericQuality,
} from '@/lib/engine/numericAnalysis';
import type { NodeTypeDef } from '../pipelineEngine';
import { formatNumTex, toNumber, toExprString } from './helpers';

// 打包器（webpack/Turbopack）在客户端 bundle 中支持 CommonJS require；
// 这里仅补充类型声明，不改变运行时行为。
declare const require: (id: string) => unknown;

export const calculusNodes = {
  derivative: {
    type: 'derivative',
    category: 'calculus',
    labelKey: 'npDerivative',
    icon: 'Sigma',
    color: 'orange',
    inputs: [{ id: 'expr', labelKey: 'npPortExpr', type: 'expression' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'expression' }],
    defaultConfig: { variable: 'x', showSteps: false },
    configSchema: [
      { key: 'variable', label: '积分变量', type: 'text', default: 'x' },
      { key: 'showSteps', label: '显示推导步骤', type: 'boolean', default: false },
    ],
    execute: (inputs, config) => {
      const expr = toExprString(inputs.expr) || 'x';
      const variable = String(config.variable ?? 'x');
      const d = math.derivative(expr, variable) as MathNode;
      // Build a LaTeX representation so the node footer can render the
      // result as a proper formula instead of a raw mathjs node string.
      let latex = '';
      try {
        const exprTex = math.parse(expr).toTex({ implicit: 'hide' });
        const derivTex = d.toTex({ implicit: 'hide' });
        latex = `\\frac{d}{d${variable}}\\left[${exprTex}\\right] = ${derivTex}`;
      } catch {
        latex = '';
      }
      // When showSteps is true, also attach the original expression so
      // downstream display nodes can show "f(x) → f'(x)".
      return config.showSteps
        ? { result: d, latex, original: expr }
        : { result: d, latex };
    },
  },

  integrate: {
    type: 'integrate',
    category: 'calculus',
    labelKey: 'npIntegrate',
    icon: 'Activity',
    color: 'orange',
    inputs: [{ id: 'expr', labelKey: 'npPortExpr', type: 'expression' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { variable: 'x', a: -1, b: 1 },
    configSchema: [
      { key: 'variable', label: '积分变量', type: 'text', default: 'x' },
      { key: 'a', label: '下限 a', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: -1 },
      { key: 'b', label: '上限 b', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 1 },
    ],
    /**
     * 以前这里自带一份**固定 N=200 的 Simpson**：无误差界、无自适应、无跨法则校验，
     * 而且求值失败时把 `NaN` 直接写进 number 端口往下游送（下游拿到一个看着像数
     * 据的 NaN）。现在与文本计算共用同一套已自检的自适应高斯-勒让德（§8/§21）——
     * 同一个动词在同一条软件里只能有一个质量。
     *
     * 求积拒绝给值时**抛错**，让节点进入 error 状态并把原因写在卡片上：
     * 这比给一个 NaN 结果诚实，也让下游节点不会拿到假数据。
     */
    execute: (inputs, config) => {
      const expr = toExprString(inputs.expr) || 'x';
      const v = String(config.variable ?? 'x');
      const a = Number(config.a ?? -1);
      const b = Number(config.b ?? 1);
      // 解析失败让它抛出去 —— executePipeline 会把它变成节点错误 + 原文，正是应有行为。
      const parsed: MathNode = math.parse(expr);
      const f = (x: number) => {
        try {
          const val = parsed.evaluate(getEvalScope({ [v]: x }));
          return typeof val === 'number' ? val : Number(val);
        } catch {
          return NaN;
        }
      };
      const q = adaptiveGaussLegendre(f, a, b);
      if (q.value === null) {
        throw new Error(`定积分未能求值：${q.reason ?? '未知原因'}`);
      }
      let latex = '';
      try {
        latex = `\\int_{${formatNumTex(a)}}^{${formatNumTex(b)}} ${parsed.toTex({ implicit: 'hide' })} \\, d${v} \\approx ${formatNumTex(q.value)}`;
      } catch {
        latex = '';
      }
      // `quad` 不是端口，是给 provenanceOf 看的诊断 —— 端口只按 def.outputs 取键。
      return {
        result: q.value,
        latex,
        quad: {
          errorBound: q.errorBound,
          significantDigits: q.significantDigits,
          indistinguishableFromZero: q.indistinguishableFromZero,
          converged: q.converged,
          panels: q.panels,
          badPanels: q.badPanels,
          method: q.method,
          reason: q.reason,
        },
      };
    },
    /**
     * 这是第一个**真的有资格**报误差界的节点：数字直接来自求积器自己的
     * 事后误差估计，不是我替它编的位数。未收敛时不删掉结论，而是带着
     * `messageCode` + 原因说出来。
     */
    provenanceOf: (outputs) => {
      const q = outputs.quad as
        | {
            errorBound: number;
            significantDigits: number;
            indistinguishableFromZero?: boolean;
            converged: boolean;
            panels: number;
            method: string;
            reason?: string;
          }
        | undefined;
      if (!q) return undefined;
      return {
        status: 'NUMERIC',
        errorBound: Number.isFinite(q.errorBound) ? q.errorBound : undefined,
        significantDigits: q.significantDigits,
        indistinguishableFromZero: q.indistinguishableFromZero,
        method: `${q.method}（面板 ${q.panels}）`,
        messageCode: q.converged ? undefined : 'OMNI-NODE-DEFINT-NOTCONVERGED',
        conditions: q.converged
          ? undefined
          : [q.reason ?? '自适应求积未在预算内收敛，数值仅供参考'],
      };
    },
  },

  'symbolic-integrate': {
    type: 'symbolic-integrate',
    category: 'calculus',
    labelKey: 'npSymbolicIntegrate',
    icon: 'Activity',
    color: 'orange',
    inputs: [{ id: 'expr', labelKey: 'npPortExpr', type: 'expression' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'expression' }],
    defaultConfig: { variable: 'x' },
    configSchema: [{ key: 'variable', label: '积分变量', type: 'text', default: 'x' }],
    execute: (inputs, config) => {
      const expr = toExprString(inputs.expr) || 'x';
      const variable = String(config.variable ?? 'x');
      // Use algebrite for symbolic integration (already a dependency).
      // algebrite.integral returns the antiderivative as a string.
      let integralStr = '';
      let latex = '';
      try {
        // Lazy import to avoid loading algebrite until first use.
        // algebrite 运行时通过动态循环导出 integral，allowJs 推断不出该属性，断言补充。
        const algebrite = require('algebrite') as typeof import('algebrite') & {
          integral: (expr: string, variable: string) => unknown;
        };
        integralStr = String(algebrite.integral(expr, variable));
        // Convert to LaTeX via mathjs parse (algebrite's toLatex can be flaky).
        try {
          const tex = math.parse(integralStr).toTex({ implicit: 'hide' });
          const exprTex = math.parse(expr).toTex({ implicit: 'hide' });
          latex = `\\int ${exprTex} \\, d${variable} = ${tex} + C`;
        } catch {
          latex = `\\int ${expr} \\, d${variable} = ${integralStr} + C`;
        }
      } catch (err) {
        return { result: 'integral failed', latex: '' , error: (err as Error).message };
      }
      return { result: integralStr, latex };
    },
  },

  simplify: {
    type: 'simplify',
    category: 'calculus',
    labelKey: 'npSimplify',
    icon: 'Sigma',
    color: 'orange',
    inputs: [{ id: 'expr', labelKey: 'npPortExpr', type: 'expression' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'expression' }],
    defaultConfig: {},
    execute: (inputs) => {
      const expr = toExprString(inputs.expr) || 'x';
      try {
        const node = math.simplify(expr);
        const latex = node.toTex({ implicit: 'hide' });
        return { result: node, latex };
      } catch (err) {
        return { result: expr, latex: '', error: (err as Error).message };
      }
    },
  },

  'solve-equation': {
    type: 'solve-equation',
    category: 'calculus',
    labelKey: 'npSolveEquation',
    icon: 'Equal',
    color: 'orange',
    inputs: [
      { id: 'expr', labelKey: 'npPortExpr', type: 'expression' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'any' }],
    defaultConfig: { variable: 'x', lo: -20, hi: 20, samples: 200 },
    /**
     * 搜索域以前是硬编码的 `[-20, 20]` + 200 段采样：窗口外的根被静默漏掉，
     * 而节点照样输出「no real roots」——那是把**没找到**说成**不存在**。
     * 现在窗口和密度是用户可见、可改的配置，并被写进结论本身。
     */
    configSchema: [
      { key: 'lo', label: '搜索下界', type: 'number', min: -1e6, max: 1e6, step: 1, default: -20 },
      { key: 'hi', label: '搜索上界', type: 'number', min: -1e6, max: 1e6, step: 1, default: 20 },
      { key: 'samples', label: '采样段数', type: 'number', min: 20, max: 20000, step: 20, default: 200 },
    ],
    execute: (inputs, config) => {
      const expr = toExprString(inputs.expr) || 'x';
      const variable = String(config.variable ?? 'x');
      // 等式移项成单边表达式
      let fExpr: string;
      if (expr.includes('=')) {
        const parts = expr.split('=');
        const lhs = (parts[0] ?? '').trim();
        const rhs = (parts[1] ?? '0').trim();
        fExpr = lhs && parts.length === 2 ? `(${lhs}) - (${rhs})` : lhs || expr;
      } else {
        fExpr = expr;
      }
      // 解析失败让它抛出去，节点进 error —— 原先 `catch` 之后返回
      // `{ result: 'solve failed' }`，于是「求解失败」成为一个看起来像答案的字符串，
      // 下游端口拿到的还是「数据」（§7 那一类）。
      const parsed: MathNode = math.parse(fExpr);
      const f = (xv: number) => {
        const v = parsed.evaluate(getEvalScope({ [variable]: xv }));
        return typeof v === 'number' ? v : Number(v);
      };

      const lo = Number(config.lo ?? -20);
      const hi = Number(config.hi ?? 20);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo)) {
        throw new Error(`搜索域无效：[${lo}, ${hi}] 需要是 hi > lo 的有限区间`);
      }
      const N = Math.max(20, Math.min(20000, Math.round(Number(config.samples ?? 200))));
      const step = (hi - lo) / N;

      const roots: number[] = [];
      /** 变号但残差不消失的点 —— 不连续点（极点），不是根。 */
      const discontinuities: number[] = [];
      let worstHalfBracket = 0;

      const pushUnique = (arr: number[], r: number, tol = 1e-6) => {
        if (!Number.isFinite(r)) return;
        if (!arr.some((v) => Math.abs(v - r) < tol)) arr.push(r);
      };

      /**
       * 关键修正：变号 **不等于** 有根。`1/x = 0` 在 0 两侧变号，二分会收敛到 0 附近，
       * 而 |f| 在那里是发散而不是消失 —— 旧实现没有任何残差检验，于是把这个方程
       * 解成了「x = 0」。区分二者的尺度无关判据：
       *   真根：区间收窄时中点残差比两端函数值小得多；
       *   极点：中点残差与两端同量级甚至更大。
       */
      const bisect = (a0: number, b0: number) => {
        let a = a0;
        let b = b0;
        let fa = f(a);
        for (let k = 0; k < 80; k++) {
          const m = (a + b) / 2;
          const fm = f(m);
          if (!Number.isFinite(fm)) break;
          if (fa * fm < 0) {
            b = m;
          } else {
            a = m;
            fa = fm;
          }
          if (Math.abs(b - a) < 1e-14 * Math.max(1, Math.abs(a))) break;
        }
        const r = (a + b) / 2;
        const fr = f(r);
        const scale = Math.max(Math.abs(f(a)), Math.abs(f(b)), 1);
        const half = Math.abs(b - a) / 2;
        return { r, ok: Number.isFinite(fr) && Math.abs(fr) <= 1e-8 * scale, half };
      };

      let prev = f(lo);
      if (Number.isFinite(prev) && Math.abs(prev) < 1e-12) pushUnique(roots, lo);
      /**
       * 先把整段采样取出来，因为「采样点正好落在奇点上」这件事**只看当前点是看不出来的**：
       * `1/x` 在 [-20,20] 上第 100 个点恰好是 0，`f` 给 Infinity，
       * 于是既不是根也不是变号 —— 旧实现直接跳过它，极点于是**隐身**。
       * 现在拿左右两个有限值判断：异号就说明中间有个不连续点，必须报告。
       */
      const samples = new Array<number>(N + 1);
      for (let i = 0; i <= N; i++) {
        samples[i] = f(lo + i * step);
      }
      for (let i = 1; i <= N; i++) {
        const xv = lo + i * step;
        const cur = samples[i];
        if (Number.isFinite(cur) && Math.abs(cur) < 1e-12) {
          pushUnique(roots, xv);
        } else if (!Number.isFinite(cur)) {
          const next = i < N ? samples[i + 1] : NaN;
          if (Number.isFinite(prev) && Number.isFinite(next) && prev * next < 0) {
            pushUnique(discontinuities, xv);
          }
        } else if (Number.isFinite(prev) && prev * cur < 0) {
          const found = bisect(xv - step, xv);
          if (found.ok) {
            pushUnique(roots, found.r);
            worstHalfBracket = Math.max(worstHalfBracket, found.half);
          } else {
            pushUnique(discontinuities, found.r);
          }
        }
        prev = cur;
      }

      const sorted = [...roots].sort((a, b) => a - b);
      const scanNote = `在 [${lo}, ${hi}] 上以 ${N} 段采样找变号`;
      const caveat =
        `这不等于无实根：${scanNote}，窗口外的根与不变号的偶数重根（如 (x−a)²）都可能漏检`;
      const result =
        sorted.length > 0
          ? sorted.map((r) => math.format(r)).join(', ')
          : `未找到实根（${scanNote}）—— 注意：${caveat}`;
      const latex =
        sorted.length > 0
          ? `${variable} \\in \\{ ${sorted.map((r) => formatNumTex(r)).join(', ')} \\}`
          : `\\text{未找到实根（}${scanNote}\\text{，}${caveat}\\text{）}`;
      return {
        result,
        latex,
        roots: sorted,
        // 极点单独报告：它既是对「为什么这里变号」的解释，也是用户真正需要知道的事
        discontinuities: discontinuities.sort((a, b) => a - b),
        scan: { lo, hi, samples: N, worstHalfBracket, caveat },
      };
    },
    /**
     * 根是二分收敛到的数，所以这里能给**真**误差界：最终区间半宽就是 |根−真值| 的上界。
     * 多位根取最坏的一个（位数最小、界最大）；没有根时不给数值陈述 ——
     * 「没找到」不是一种精度，不该伪装成 0 ± 界。
     */
    provenanceOf: (outputs) => {
      const scan = outputs.scan as
        | { lo: number; hi: number; samples: number; worstHalfBracket: number; caveat: string }
        | undefined;
      const roots = (outputs.roots as number[] | undefined) ?? [];
      if (!scan || roots.length === 0) return undefined;
      const qualities = roots.map((r) => numericQuality(r, Math.max(scan.worstHalfBracket, 1e-16)));
      const digits = Math.min(...qualities.map((q) => q.significantDigits));
      const bound = Math.max(...qualities.map((q) => q.errorBound));
      return {
        status: 'NUMERIC',
        errorBound: bound,
        significantDigits: digits,
        indistinguishableFromZero: qualities.every((q) => q.indistinguishableFromZero),
        method: `符号扫描 + 二分（${scan.samples} 段，窗口 [${scan.lo}, ${scan.hi}]）`,
        conditions: [
          `区间半宽给出界 ±${bound.toExponential(2)}`,
          `只覆盖变号根：${scan.caveat}`,
        ],
      };
    },
  },

  evaluate: {
    type: 'evaluate',
    category: 'calculus',
    labelKey: 'npEvaluate',
    icon: 'Equal',
    color: 'orange',
    inputs: [
      { id: 'expr', labelKey: 'npPortExpr', type: 'expression' },
      { id: 'x', labelKey: 'npPortX', type: 'number' },
    ],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: {},
    execute: (inputs) => {
      const expr = toExprString(inputs.expr) || 'x';
      const x = toNumber(inputs.x);
      try {
        const r = Number(math.evaluate(expr, getEvalScope({ x })));
        return { result: r };
      } catch {
        return { result: NaN };
      }
    },
  },

  'taylor-series': {
    type: 'taylor-series',
    category: 'calculus',
    labelKey: 'npTaylorSeries',
    icon: 'Sigma',
    color: 'orange',
    inputs: [{ id: 'expr', labelKey: 'npPortExpr', type: 'expression' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'expression' }],
    defaultConfig: { variable: 'x', order: 5, center: 0, point: 0 },
    configSchema: [
      { key: 'variable', label: '变量', type: 'text', default: 'x' },
      { key: 'order', label: '阶数', type: 'number', min: 0, max: 20, step: 1, default: 5 },
      { key: 'center', label: '展开中心', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 0 },
      { key: 'point', label: '代入点（留 0 只展示多项式）', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 0 },
    ],
    execute: (inputs, config) => {
      const expr = toExprString(inputs.expr) || 'x';
      const variable = String(config.variable ?? 'x');
      const order = Math.max(0, Math.floor(Number(config.order ?? 5)));
      const center = Number(config.center ?? 0);
      const point = Number(config.point ?? 0);

      // 阶乘表（order 一般 ≤ 20，预先计算）。
      const factorial = (n: number): number => {
        let f = 1;
        for (let i = 2; i <= n; i++) f *= i;
        return f;
      };

      // 逐阶符号求导，求 f^(n)(center) / n!。
      const coeffs: number[] = [];
      let currentExpr = expr;
      for (let n = 0; n <= order; n++) {
        let val = NaN;
        try {
          val = Number(math.evaluate(currentExpr, getEvalScope({ [variable]: center })));
        } catch {
          val = NaN;
        }
        coeffs.push(Number.isFinite(val) ? val / factorial(n) : 0);
        if (n < order) {
          try {
            const d = math.derivative(currentExpr, variable) as MathNode;
            currentExpr = d.toString();
          } catch {
            // 无法继续求导：剩余高阶系数置 0。
            for (let k = n + 1; k <= order; k++) coeffs.push(0);
            break;
          }
        }
      }

      // 在 point 处求值：Σ coeffs[n] * (point - center)^n
      let value = 0;
      for (let n = 0; n <= order; n++) {
        value += coeffs[n] * Math.pow(point - center, n);
      }

      // 构造多项式表达式字符串（围绕 center 展开）。
      const offset = center === 0 ? variable : `(${variable} - ${formatNumTex(center)})`;
      const terms: string[] = [];
      for (let n = 0; n <= order; n++) {
        if (coeffs[n] === 0) continue;
        const c = formatNumTex(coeffs[n]);
        if (n === 0) terms.push(c);
        else if (n === 1) terms.push(`${c}*${offset}`);
        else terms.push(`${c}*${offset}^${n}`);
      }
      const polyStr = terms.length > 0 ? terms.join(' + ') : '0';

      let latex = '';
      try {
        const exprTex = math.parse(expr).toTex({ implicit: 'hide' });
        const polyTex = math.parse(polyStr).toTex({ implicit: 'hide' });
        latex = `${exprTex} \\approx ${polyTex}`;
      } catch {
        latex = '';
      }
      return { result: polyStr, value, latex };
    },
  },

  'ode-solve': {
    type: 'ode-solve',
    category: 'calculus',
    labelKey: 'npOdeSolve',
    icon: 'TrendingUp',
    color: 'orange',
    inputs: [
      { id: 'expr', labelKey: 'npPortExpr', type: 'expression' },
      { id: 'x0', labelKey: 'npPortX0', type: 'number' },
      { id: 'y0', labelKey: 'npPortY0', type: 'number' },
      { id: 'xEnd', labelKey: 'npPortXEnd', type: 'number' },
    ],
    outputs: [{ id: 'curve', labelKey: 'npPortCurve', type: 'curve' }],
    defaultConfig: { method: 'rk4', stepSize: 0.1 },
    /**
     * `method` 的选项**只列这个节点真实现的两种**：`execute` 里是
     * `method === 'euler' ? 欧拉 : RK4`，并没有 rkf45（自适应 RKF45 在
     * `simulationEngine` 那边）。把 rkf45 写成选项会造出一个
     * 「选了也只会静默按 RK4 跑」的假控件 —— 正是 §33.4 那一类。
     */
    configSchema: [
      {
        key: 'method',
        label: '积分方法（本节点为定步长，无误差控制）',
        type: 'select',
        options: [
          { value: 'euler', label: '欧拉（一阶）' },
          { value: 'rk4', label: 'Runge–Kutta 4（四阶）' },
        ],
        default: 'rk4',
      },
      { key: 'stepSize', label: '步长 h', type: 'number', min: 1e-4, max: 1, step: 1e-3, default: 0.1 },
    ],
    execute: (inputs, config) => {
      const expr = toExprString(inputs.expr) || '0';
      const x0 = toNumber(inputs.x0);
      const y0 = toNumber(inputs.y0);
      const xEnd = toNumber(inputs.xEnd);
      const method = String(config.method ?? 'rk4');
      const h = Number(config.stepSize ?? 0.1);

      // f(x, y) = 右端函数（expr 表示 y'）。
      //
      // 原先这里 `catch { return 0 }` —— 表达式打错一个字母，节点就**对 y'=0 积分**，
      // 画出一条平滑、连贯、完全虚构的曲线。比 NaN 更糟：NaN 至少看起来坏掉，
      // 而这是一张看起来很正常的假图（§7「错误被当成数据」这一类里最坏的一例）。
      //
      // 现在：表达式先解析（解析不了就是节点错误）；运行中一旦右端函数不可求值，
      // **立刻停止并报出停在哪**，绝不把 0 当作导数继续走。
      // 理想行为是「保留已算出的部分曲线 + 明确标出截断点」，但那要在曲线端口上
      // 加截断标记并让绘图节点识别，属于可见窗口里才能验的活；先按「不虚构」收口。
      const parsed: MathNode = math.parse(expr);
      const f = (x: number, y: number): number => {
        const v = Number(parsed.evaluate(getEvalScope({ x, y })));
        if (!Number.isFinite(v)) {
          throw new Error(`右端函数在 x=${x.toPrecision(6)} 处不可求值（超出定义域或已溢出），积分在此停止`);
        }
        return v;
      };

      // 步长可以设到 1e-9，于是曲线会有千万个点送进画布 —— §19 里 paint 域最贵的
      // 那种输入。这里给硬上限，并且**说明怎么改**，而不是静默截断成半条曲线。
      const MAX_POINTS = 20000;

      const points: Array<{ x: number; y: number }> = [{ x: x0, y: y0 }];
      let x = x0;
      let y = y0;
      const direction = xEnd >= x0 ? 1 : -1;
      const absStep = Math.abs(h) || 0.1;
      const sign = h === 0 ? direction : Math.sign(h);
      const neededSteps = Math.ceil(Math.abs(xEnd - x0) / absStep) + 1;
      if (neededSteps > MAX_POINTS) {
        throw new Error(
          `步长 ${absStep} 在区间 [${x0}, ${xEnd}] 上需要约 ${neededSteps} 个点，超过上限 ${MAX_POINTS}：请增大 stepSize`,
        );
      }
      // 逐步积分到 xEnd（最后一步可能缩短以恰好到达 xEnd）。
      for (let i = 0; i < MAX_POINTS; i++) {
        if ((direction > 0 && x >= xEnd) || (direction < 0 && x <= xEnd)) break;
        let step = sign * absStep;
        // 防止越过 xEnd。
        const nextX = x + step;
        if ((direction > 0 && nextX > xEnd) || (direction < 0 && nextX < xEnd)) {
          step = xEnd - x;
        }
        if (method === 'euler') {
          y = y + step * f(x, y);
        } else {
          // RK4。
          const k1 = f(x, y);
          const k2 = f(x + step / 2, y + (step * k1) / 2);
          const k3 = f(x + step / 2, y + (step * k2) / 2);
          const k4 = f(x + step, y + step * k3);
          y = y + (step / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
        }
        if (!Number.isFinite(y)) {
          throw new Error(
            `解在 x=${(x + step).toPrecision(6)} 处发散（y 不再是有限数）：定步长 ${method} 无法继续，请改用更小步长或有界区间`,
          );
        }
        x = x + step;
        points.push({ x, y });
      }
      return { curve: { points, closed: false } };
    },
  },

  limit: {
    type: 'limit',
    category: 'calculus',
    labelKey: 'npLimit',
    icon: 'Infinity',
    color: 'orange',
    inputs: [{ id: 'expr', labelKey: 'npPortExpr', type: 'expression' }],
    outputs: [{ id: 'result', labelKey: 'npPortResult', type: 'number' }],
    defaultConfig: { variable: 'x', point: 0, at: 'finite' },
    configSchema: [
      { key: 'variable', label: '变量', type: 'text', default: 'x' },
      { key: 'point', label: '趋近点', type: 'number', min: -1e6, max: 1e6, step: 0.1, default: 0 },
      {
        key: 'at',
        label: '趋近方向',
        type: 'select',
        options: [
          { value: 'finite', label: '有限点' },
          { value: 'inf', label: '+∞' },
          { value: '-inf', label: '−∞' },
        ],
        default: 'finite',
      },
    ],
    execute: (inputs, config) => {
      const expr = toExprString(inputs.expr) || 'x';
      const variable = String(config.variable ?? 'x');
      /**
       * `extrapolatedLimit` 一直支持 `point = ±Infinity`（它换成 1/t 参数处理无穷远），
       * 但这个节点原先只能传有限数 —— 于是「x→∞」这类最常见的极限在蓝图里**做不到**，
       * 只能在文本输入里写。参数在引擎里，界面上没有（§33.4 同一类的第二个方向）。
       */
      const at = String(config.at ?? 'finite');
      const point =
        at === 'inf' ? Infinity : at === '-inf' ? -Infinity : Number(config.point ?? 0);
      /**
       * 以前这里是一份**自己的 epsList 数值极限**（1e-3…1e-9，取末两点），
       * 而两侧不一致时**默认返回右侧值**（`if (Number.isFinite(lastRight)) return right`）——
       * 用户问的是双侧极限，拿到的是一个没有任何说明的单侧答案；两侧都不可求值时
       * 返回 `NaN` 让它顺着 number 端口往下游流。
       * 引擎里已经有带存在性判据、幅值趋势与误差界的 `extrapolatedLimit`（§22），
       * 同一个动词不能有第二条质量更差的路径（§21/§31 同一形状）。
       */
      const parsed: MathNode = math.parse(expr);
      const f = (x: number) => {
        try {
          const val = parsed.evaluate(getEvalScope({ [variable]: x }));
          return typeof val === 'number' ? val : Number(val);
        } catch {
          return NaN;
        }
      };
      const r = extrapolatedLimit(f, point);
      if (r.value === null) {
        // 「不存在」是一个**结论**，但数值端口拿不出数：让它成为一条写着答案的错误，
        // 而不是把 NaN 传给下游（§22.4 同一条原则，措辞要说清这不是用户输错了）。
        throw new Error(
          `极限${r.exists === 'no' ? '不存在' : '无法判定'}：${r.reason ?? '采样点不足'} —— 这是计算给出的结论，不是求值失败`,
        );
      }
      return {
        result: r.value,
        lim: {
          errorBound: r.errorBound,
          significantDigits: r.significantDigits,
          indistinguishableFromZero: r.indistinguishableFromZero,
          converged: r.converged,
          exists: r.exists,
          method: r.method,
          reason: r.reason,
        },
      };
    },
    /** 第二个真有资格报界的节点：数直接来自外推法的自带误差估计。 */
    provenanceOf: (outputs) => {
      const l = outputs.lim as
        | {
            errorBound: number;
            significantDigits: number;
            indistinguishableFromZero?: boolean;
            converged: boolean;
            exists: string;
            method: string;
            reason?: string;
          }
        | undefined;
      if (!l) return undefined;
      const conditions: string[] = [];
      if (l.exists === 'one-sided') {
        conditions.push('只有单侧可求值（另一侧超出定义域）：这个数只代表那一侧，双侧极限按定义不成立');
      }
      if (!l.converged) {
        conditions.push(l.reason ?? '外推未达到请求精度，数值仅供参考');
      }
      return {
        status: 'NUMERIC',
        errorBound: Number.isFinite(l.errorBound) ? l.errorBound : undefined,
        significantDigits: l.significantDigits,
        indistinguishableFromZero: l.indistinguishableFromZero,
        method: l.method,
        messageCode:
          l.exists === 'one-sided'
            ? 'OMNI-NODE-LIMIT-ONE-SIDED'
            : l.converged
              ? undefined
              : 'OMNI-NODE-LIMIT-NOTCONVERGED',
        conditions: conditions.length > 0 ? conditions : undefined,
      };
    },
  },
} satisfies Record<string, NodeTypeDef>;
