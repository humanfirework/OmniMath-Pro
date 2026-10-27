import { describe, it, expect, beforeEach } from 'vitest';
import {
  evaluateExpression,
  evaluateExpressionAsync,
  resetScope,
  getScope,
} from './evaluator';
import { preprocessForMode } from './parser';
import { normalizeSymbols } from './symbols';

describe('evaluator', () => {
  // evaluator 使用全局共享 scope，每个用例前重置避免相互污染
  beforeEach(() => {
    resetScope();
  });

  describe('基础求值', () => {
    it('计算简单算术表达式', () => {
      const r = evaluateExpression('2+3');
      expect(r.success).toBe(true);
      expect(r.type).toBe('number');
      expect(r.result).toBe('5');
      expect(r.latex).toBe('5');
    });

    it('消除浮点噪声（0.1 + 0.2 → 0.3）', () => {
      const r = evaluateExpression('0.1 + 0.2');
      expect(r.success).toBe(true);
      expect(r.result).toBe('0.3');
    });

    it('复数结果（sqrt(-1) → i）', () => {
      const r = evaluateExpression('sqrt(-1)');
      expect(r.success).toBe(true);
      expect(r.type).toBe('number');
      expect(r.result).toBe('i');
      expect(r.latex).toBe('i');
    });

    it('布尔比较结果（2 == 2 → true）', () => {
      const r = evaluateExpression('2 == 2');
      expect(r.success).toBe(true);
      expect(r.result).toBe('true');
      expect(r.latex).toBe('\\text{true}');
    });

    it('除零返回 ∞ 而非报错（mathjs 语义：1/0 = Infinity）', () => {
      const r = evaluateExpression('1/0');
      expect(r.success).toBe(true);
      expect(r.result).toBe('\\infty');
    });
  });

  describe('空输入与注释', () => {
    it('空字符串返回错误', () => {
      const r = evaluateExpression('');
      expect(r.success).toBe(false);
      expect(r.type).toBe('error');
      expect(r.error).toBe('Expression is empty.');
      expect(r.hint).toContain('2 + 2');
    });

    it('纯空白返回错误', () => {
      const r = evaluateExpression('   \n  ');
      expect(r.success).toBe(false);
      expect(r.error).toBe('Expression is empty.');
    });

    it('纯注释行视为空输入', () => {
      const r = evaluateExpression('# just a comment');
      expect(r.success).toBe(false);
      expect(r.error).toBe('Expression is empty.');
    });

    it('剥离行尾 # 注释', () => {
      const r = evaluateExpression('2 + 3  # trailing');
      expect(r.success).toBe(true);
      expect(r.result).toBe('5');
    });

    it('剥离 // 注释行', () => {
      const r = evaluateExpression('// header\n2+3');
      expect(r.success).toBe(true);
      expect(r.result).toBe('5');
    });
  });

  describe('赋值与作用域', () => {
    it('变量赋值并写入共享 scope', () => {
      const r = evaluateExpression('a = 5');
      expect(r.success).toBe(true);
      expect(r.type).toBe('assignment');
      expect(r.result).toBe('a = 5');
      expect(r.variables).toMatchObject({ a: 5 });
      expect(getScope().a).toBe(5);
    });

    it('赋值后的变量可被后续表达式引用', () => {
      evaluateExpression('a = 5');
      const r = evaluateExpression('a * 2');
      expect(r.success).toBe(true);
      expect(r.result).toBe('10');
    });

    it('函数定义（f(x) = x^2）', () => {
      const r = evaluateExpression('f(x) = x^2');
      expect(r.success).toBe(true);
      expect(r.type).toBe('assignment');
      expect(r.result).toBe('f(x) = x^2');
      // 函数在 variables 快照中被折叠为占位符，避免 UI JSON 序列化
      expect(r.variables).toMatchObject({ f: '<function>' });
    });

    it('用户函数可被调用', () => {
      evaluateExpression('f(x) = x^2');
      const r = evaluateExpression('f(3)');
      expect(r.success).toBe(true);
      expect(r.result).toBe('9');
    });

    it('赋值右端非法时返回错误且不写 scope', () => {
      const r = evaluateExpression('x = sin(');
      expect(r.success).toBe(false);
      expect(r.error).toContain('Failed to evaluate');
      expect(getScope().x).toBeUndefined();
    });

    it('多字母变量名被隐式乘法拆开后按非法变量名拒绝', () => {
      // simple 模式的隐式乘法预处理把 'bad' 拆成 'b*a*d'，
      // 赋值处理器的变量名校验随即拒绝（当前行为：错误信息
      // 不直接指向右端的语法错误，但同样不污染 scope）。
      const r = evaluateExpression('bad = sin(');
      expect(r.success).toBe(false);
      expect(r.error).toBe('Invalid variable name: "b*a*d".');
      expect(getScope().bad).toBeUndefined();
    });

    it('== 不被误判为赋值', () => {
      const r = evaluateExpression('3 == 3');
      expect(r.success).toBe(true);
      expect(r.type).toBe('number');
      expect(r.result).toBe('true');
    });
  });

  describe('矩阵', () => {
    it('矩阵字面量返回 matrix 类型与二维数组', () => {
      const r = evaluateExpression('[1,2;3,4]');
      expect(r.success).toBe(true);
      expect(r.type).toBe('matrix');
      expect(r.isMatrix).toBe(true);
      expect(r.matrix).toEqual([
        [1, 2],
        [3, 4],
      ]);
      expect(r.latex).toContain('bmatrix');
    });

    it('矩阵运算（det）', () => {
      const r = evaluateExpression('det([1,2;3,4])');
      expect(r.success).toBe(true);
      expect(r.type).toBe('number');
      expect(r.result).toBe('-2');
    });
  });

  describe('错误处理与提示', () => {
    it('未定义符号给出 Define it first 提示', () => {
      const r = evaluateExpression('z + 1');
      expect(r.success).toBe(false);
      expect(r.error).toBe('Undefined symbol "z".');
      expect(r.hint).toBe('Define it first: z = ...');
    });

    it('未定义函数返回错误（failWithHint 只匹配 Undefined symbol，函数无 hint）', () => {
      const r = evaluateExpression('qqq(2)');
      expect(r.success).toBe(false);
      expect(r.error).toBe('Undefined function qqq');
      expect(r.hint).toBeUndefined();
    });

    it('括号不闭合给出括号提示', () => {
      const r = evaluateExpression('sin(1');
      expect(r.success).toBe(false);
      expect(r.error).toContain('Parenthesis');
      expect(r.hint).toContain('matching');
    });
  });

  describe('绘图分发', () => {
    it('plot(sin(x)) 使用默认笛卡尔范围', () => {
      const r = evaluateExpression('plot(sin(x))');
      expect(r.success).toBe(true);
      expect(r.type).toBe('plot');
      expect(r.plotExpression).toBe('sin(x)');
      expect(r.plotRange).toEqual([-10, 10]);
      expect(r.plotType).toBe('cartesian');
    });

    it('plot 支持显式范围参数', () => {
      const r = evaluateExpression('plot(sin(x), -3, 3)');
      expect(r.success).toBe(true);
      expect(r.plotRange).toEqual([-3, 3]);
    });

    it('polar(...) 使用极坐标默认范围 [0, 2π]', () => {
      const r = evaluateExpression('polar(1 + cos(t))');
      expect(r.success).toBe(true);
      expect(r.type).toBe('polar');
      expect(r.plotType).toBe('polar');
      expect(r.plotRange?.[0]).toBe(0);
      expect(r.plotRange?.[1]).toBeCloseTo(2 * Math.PI, 10);
    });

    it('plot3d(...) 返回 surface3d 类型', () => {
      const r = evaluateExpression('plot3d(sin(x)*cos(y))');
      expect(r.success).toBe(true);
      // CalcType 联合类型未声明 'surface3d'，但运行时返回该值（源码内有断言注释）
      expect(r.type).toBe('surface3d');
      expect(r.plotType).toBe('surface3d');
    });

    it('simple 模式下含自由变量 x 的表达式自动转绘图', () => {
      const r = evaluateExpression('sin(x)');
      expect(r.success).toBe(true);
      expect(r.type).toBe('plot');
      expect(r.plotExpression).toBe('sin(x)');
    });
  });

  describe('solve 分发', () => {
    it('求解多项式方程 solve(x^2 - 4, x)', () => {
      const r = evaluateExpression('solve(x^2 - 4, x)');
      expect(r.success).toBe(true);
      expect(r.type).toBe('equation');
      expect(r.result).toBe('x = -2, 2');
      expect(r.steps?.join('\n')).toContain('2 \\text{ real root(s)');
    });

    it('支持 lhs = rhs 等式形式', () => {
      const r = evaluateExpression('solve(x^2 = 4, x)');
      expect(r.success).toBe(true);
      expect(r.result).toBe('x = -2, 2');
    });

    it('无实根时返回提示（仍为 success）', () => {
      const r = evaluateExpression('solve(x^2 + 1, x)');
      expect(r.success).toBe(true);
      expect(r.type).toBe('equation');
      expect(r.result).toBe('No real roots found for x in [-100, 100].');
    });

    it('线性方程组形式 solve(A, b)', () => {
      const r = evaluateExpression('solve([2,1;1,3], [5;10])');
      expect(r.success).toBe(true);
      expect(r.type).toBe('equation');
      expect(r.isMatrix).toBe(true);
      expect(r.matrix).toEqual([[1], [3]]);
    });
  });

  describe('微积分分发', () => {
    it('derivative(x^2, x) 返回 2*x 并带法则步骤', () => {
      const r = evaluateExpression('derivative(x^2, x)');
      expect(r.success).toBe(true);
      expect(r.type).toBe('symbolic');
      expect(r.result).toBe('d/dx [x^2] = 2 * x');
      expect(r.steps?.join('\n')).toContain('幂法则');
    });

    it('diff 是 derivative 的别名', () => {
      const r = evaluateExpression('diff(x^2, x)');
      expect(r.success).toBe(true);
      expect(r.result).toBe('d/dx [x^2] = 2 * x');
    });

    it('diff(ln(x), x) 成功：ln 在求导前规范化为 log', () => {
      // 引擎为求值覆盖了 ln，mathjs 求导表不认识它；求导路径
      // 先把 ln 规范化为内置 log，d/dx ln(x) = 1/x。
      const r = evaluateExpression('diff(ln(x), x)');
      expect(r.success).toBe(true);
      expect(r.type).toBe('symbolic');
      expect(r.result).toBe('d/dx [ln(x)] = 1 / x');
    });

    it('diff(2^x, x) 的系数为 ln 2（不受共享实例 log10 覆盖影响）', () => {
      const r = evaluateExpression('diff(2^x, x)');
      expect(r.success).toBe(true);
      expect(r.result).toBe('d/dx [2^x] = 0.6931471805599453 * 2 ^ x');
    });

    it('integrate 四参数走自适应高斯-勒让德（带误差界，不再是固定 n=1000 Simpson）', () => {
      const r = evaluateExpression('integrate(x^2, x, 0, 1)');
      expect(r.success).toBe(true);
      expect(r.type).toBe('symbolic');
      expect(Number(r.result.match(/≈\s*([\d.]+)/)?.[1])).toBeCloseTo(1 / 3, 10);
      const steps = r.steps?.join('\n') ?? '';
      expect(steps).toContain('Gauss–Legendre');
      // 删掉固定步长 Simpson 之后，误差界是这条路径唯一的正确性证据，必须在。
      expect(steps).toContain('误差界');
      expect(r.provenance?.status).toBe('NUMERIC');
      expect(r.provenance?.significantDigits ?? 0).toBeGreaterThan(0);
    });

    it('integrate 两参数在同步路径报错并给出提示', () => {
      const r = evaluateExpression('integrate(x^2, x)');
      expect(r.success).toBe(false);
      expect(r.error).toContain('Symbolic integration is not supported yet');
      expect(r.hint).toBe('Example: integrate(x^2, x, 0, 1)');
    });

    it('limit(sin(x)/x, x, 0) = 1，并披露误差界与可信位数', () => {
      const r = evaluateExpression('limit(sin(x)/x, x, 0)');
      expect(r.success).toBe(true);
      expect(r.result).toContain('1');
      // 结果不再是一句裸的「= 1」：数值外推必须自带不确定度陈述。
      expect(r.result).toContain('数值外推');
      expect(r.result).toMatch(/可信 \d+ 位/);
      expect(r.steps?.join(' ')).toContain('误差界');
    });

    /**
     * 同步入口（快速计算条 / 状态栏）与异步入口（编辑器）**必须给同一个结论**。
     * 过去它们用的是两套极限算法：`x*ln(x)` 在编辑器里得到 ≈0（单侧、带界），
     * 在快速计算条里却得到「不存在」—— 同一输入两个答案。
     */
    it('同步与异步入口对同一极限给一致结论', async () => {
      const { evaluateExpressionAsync } = await import('./evaluator');
      for (const e of ['limit(sin(x)/x, x, 0)', 'limit(1/x, x, 0)', 'limit(x*ln(x), x, 0)']) {
        const sync = evaluateExpression(e);
        const async_ = await evaluateExpressionAsync(e);
        expect(sync.success, e).toBe(async_.success);
        const dne = (s: string) => /does not exist|DNE/.test(s);
        expect(dne(sync.result), e).toBe(dne(async_.result));
      }
      // x·ln x 在 0 是单侧存在：两侧都不许说「不存在」。
      const s1 = evaluateExpression('limit(x*ln(x), x, 0)');
      expect(s1.success).toBe(true);
      expect(s1.result).not.toContain('does not exist');
    });

    it('limit(1/x, x, 0) 左右不等判 DNE', () => {
      const r = evaluateExpression('limit(1/x, x, 0)');
      expect(r.success).toBe(true);
      expect(r.result).toContain('Limit does not exist');
      expect(r.latex).toContain('DNE');
    });

    /**
     * 实测抓到的静默错误答案：本软件把 `log` 定义为以 10 为底（`log(100)=2`），
     * 而 mathjs 的符号求导按自然对数算，于是 `diff(log(x)/x, x)` 给出
     * `(1 − ln x)/x²`，与本机求值语义下的数值导数**相差 ln(10) = 2.302585093 倍**，
     * 且以前毫无提示。现在必须被数值复核挡住并说明原因。
     */
    it('含 log 的求导不再静默给出错误系数，必须报数值复核不通过', () => {
      const r = evaluateExpression('diff(log(x)/x, x)');
      expect(r.result).toContain('未通过数值复核');
      expect(r.hint).toContain('log');
      expect(r.steps?.join(' ')).toContain('数值复核未通过');
    });

    it('常规求导通过数值复核，不加警告', () => {
      for (const e of ['diff(x^2*sin(x), x)', 'diff(sin(x^2), x)', 'diff(exp(-x^2), x)']) {
        const r = evaluateExpression(e);
        expect(r.success, e).toBe(true);
        expect(r.result, e).not.toContain('未通过数值复核');
      }
    });

    it('taylor(sin(x), x, 3) 展开到三阶', () => {
      const r = evaluateExpression('taylor(sin(x), x, 3)');
      expect(r.success).toBe(true);
      expect(r.result).toBe('T3(x) ≈ (1) * (x)^1 + (-0.1666666667) * (x)^3');
    });

    /**
     * §22.1：同步入口是**精简引擎**（mathjs only），`integrate(expr, var)` 这类
     * 符号运算是它不支持而异步入口（编辑器 / 三个计算器 / AI 工具）支持的。
     * 把这条差异写成断言，是为了防止任何人再把计算器接口接回同步入口 ——
     * 那会让用户在顶栏输入 `integrate(x^2, x)` 得到「不支持」，
     * 而在编辑器里输入同一句却有答案。
     */
    it('符号积分只在完整引擎里可得（计算器必须走完整引擎）', async () => {
      const { evaluateExpressionAsync } = await import('./evaluator');
      const sync = evaluateExpression('integrate(x^2, x)');
      const async_ = await evaluateExpressionAsync('integrate(x^2, x)', 'simple');
      expect(sync.success).toBe(false);
      expect(async_.success).toBe(true);
      expect(async_.result.length).toBeGreaterThan(0);
    });

    it('taylor 负阶数报错', () => {
      const r = evaluateExpression('taylor(sin(x), x, -1)');
      expect(r.success).toBe(false);
      expect(r.error).toBe('Taylor order must be a non-negative integer.');
    });

    it('taylor 阶数超过 50 报错（DoS 防护）', () => {
      const r = evaluateExpression('taylor(sin(x), x, 99)');
      expect(r.success).toBe(false);
      expect(r.error).toBe('Taylor order too large (max 50).');
    });

    it('eigenvectors 对角矩阵返回特征值', () => {
      const r = evaluateExpression('eigenvectors([2,0;0,3])');
      expect(r.success).toBe(true);
      expect(r.type).toBe('symbolic');
      expect(r.result).toBe('Eigenvalues: 2, 3');
    });
  });

  describe('概率分布函数（distpdf/distcdf/distinv/distsample）', () => {
    it('distpdf 标准正态在 0 处的密度 ≈ 0.3989', () => {
      const r = evaluateExpression("distpdf('normal', 0, { mu: 0, sigma: 1 })");
      expect(r.success).toBe(true);
      expect(parseFloat(r.result as string)).toBeCloseTo(0.3989, 4);
    });

    it('normcdf 便捷函数：normcdf(0) = 0.5', () => {
      const r = evaluateExpression('normcdf(0)');
      expect(r.success).toBe(true);
      expect(parseFloat(r.result as string)).toBeCloseTo(0.5, 4);
    });

    it('norminv 便捷函数：norminv(0.975) ≈ 1.96', () => {
      const r = evaluateExpression('norminv(0.975)');
      expect(r.success).toBe(true);
      expect(parseFloat(r.result as string)).toBeCloseTo(1.96, 2);
    });

    it('distsample 支持中文分布名 + seed 可复现', () => {
      const expr = "distsample('正态', 5, { mu: 0, sigma: 1 }, 42)";
      const a = evaluateExpression(expr);
      const b = evaluateExpression(expr);
      expect(a.success).toBe(true);
      expect(a.result).toBe(b.result);
      expect((a.result as string).startsWith('[')).toBe(true);
    });
  });

  describe('evaluateExpressionAsync（Algebrite 符号路径）', () => {
    it('空输入返回错误', async () => {
      const r = await evaluateExpressionAsync('   ');
      expect(r.success).toBe(false);
      expect(r.error).toBe('Expression is empty.');
    });

    it('integrate(expr, var) 走符号不定积分', async () => {
      const r = await evaluateExpressionAsync('integrate(x^2, x)');
      expect(r.success).toBe(true);
      expect(r.type).toBe('symbolic');
      expect(r.result).toBe('∫ x^2 dx = 1/3*x^3');
      expect(r.latex).toBe('\\frac{x^3}{3}');
    });

    it('integrate 带数值边界时走同步求积路径（自适应 GL）', async () => {
      const r = await evaluateExpressionAsync('integrate(x^2, x, 0, 1)');
      expect(r.success).toBe(true);
      expect(Number(r.result.match(/≈\s*([\d.]+)/)?.[1])).toBeCloseTo(1 / 3, 10);
      expect(r.provenance?.status).toBe('NUMERIC');
    });

    /**
     * 这条用例原先**两条路径都能通过**（同步求积也给 0.3333），所以它既证明不了
     * 五参数分支被触发，也就让「分支不可达」这个判断在报告里活了很久。
     * 实测：§23.4 修好字面量之后该分支已经能进；现在把「进了哪条路」钉成断言 ——
     * 只有符号路径会给 EXACT + Algebrite 方法名。
     */
    it("五参数 'symbolic' 走符号定积分（闭式 + 独立复核），不是同步求积", async () => {
      const src = "integrate(x^2, x, 0, 1, 'symbolic')";
      expect(preprocessForMode(normalizeSymbols(src), 'simple')).toBe(src);
      const r = await evaluateExpressionAsync(src);
      expect(r.success).toBe(true);
      expect(r.result).toContain('= 1/3');
      expect(r.provenance?.status).toBe('EXACT');
      expect(r.provenance?.method).toContain('Algebrite');
      expect(r.provenance?.verification?.passed).toBe(true);
    });

    /**
     * 回归：函数头的注释写的是 `integrate(expr, var, a, b, 'sym')`，
     * 而分支只认 `'symbolic'` —— 照文档写的用户会静默拿到数值结果。
     */
    it("简写 'sym' 与 'symbolic' 等价", async () => {
      const full = await evaluateExpressionAsync("integrate(x^2, x, 0, 1, 'symbolic')");
      const abbr = await evaluateExpressionAsync("integrate(x^2, x, 0, 1, 'sym')");
      expect(abbr.provenance?.status).toBe('EXACT');
      expect(abbr.result).toBe(full.result);
    });

    /**
     * 回归：闭式 `1/2*sqrt(pi)*erf(1)` 是正确的，但 `evaluateClosedForm` 一度把
     * 函数名当自由变量拒掉，于是退回 Algebrite 的 6 位 `float()`，再拿 1e-7 容差
     * 去比 1e-12 的独立求积 —— 正确闭式被判成「与独立求积不一致」并整条丢掉。
     */
    it("erf 型闭式不得因 CAS 低精度 float 被误判为不一致", async () => {
      const r = await evaluateExpressionAsync("integrate(exp(-x^2), x, 0, 1, 'symbolic')");
      expect(r.success).toBe(true);
      expect(r.provenance?.messageCode).toBeUndefined();
      expect(r.result).toContain('erf');
      expect(Number(r.result.match(/≈\s*([\d.]+)/)?.[1])).toBeCloseTo(0.7468241328124271, 10);
    });

    it('limit 符号路径对 sin(x)/x → 0 给出数值结果 1', async () => {
      const r = await evaluateExpressionAsync('limit(sin(x)/x, x, 0)');
      expect(r.success).toBe(true);
      expect(r.result).toContain('= 1');
    });

    it('taylor 符号路径返回 Algebrite 展开式', async () => {
      const r = await evaluateExpressionAsync('taylor(sin(x), x, 3)');
      expect(r.success).toBe(true);
      expect(r.result).toBe('T3(x) = -1/6*x^3+x');
    });

    it('普通表达式回退到同步求值', async () => {
      const r = await evaluateExpressionAsync('2+3');
      expect(r.success).toBe(true);
      expect(r.type).toBe('number');
      expect(r.result).toBe('5');
    });
  });
});
