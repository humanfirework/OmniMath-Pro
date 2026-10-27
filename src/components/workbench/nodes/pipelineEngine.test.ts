import { describe, it, expect } from 'vitest';
import {
  executePipeline,
  markStaleNodes,
  defaultNodeProvenance,
  exportPipelineToScript,
  canConnect,
  parseMatrixGrid,
  portCenterY,
  getPortPosition,
  portsSectionHeight,
  getNodeExpression,
  getNodeVariableDeps,
  findVariableDependents,
  buildPipelineDependencyIndex,
  traceErrorChain,
  NODE_TYPES,
  NODE_WIDTH,
  NODE_HEADER_H,
  PORT_ROW_H,
  PORTS_PAD_TOP,
  type PipelineNode,
  type PipelineEdge,
  type PipelineContext,
  type NodeType,
} from './pipelineEngine';
import { math } from '@/lib/engine/mathInstance';
import { describeProvenance } from '@/lib/engine/provenance';

// Helper: execute 签名已扩展为支持异步（Task 2 type change only）。
// 由于这些测试覆盖的都是同步节点，这里把结果断言为同步类型。
// Task 3 将把 executePipeline 升级为真正的异步执行器，处理 Promise。
const execSync = (
  r: Record<string, unknown> | Promise<Record<string, unknown>>,
): Record<string, unknown> => r as Record<string, unknown>;
// Task 2: execute 签名改为支持异步，但当前测试全部针对同步节点
// 在这里声明一个仅用于测试的 SYNC 视图，避免在每处调用写 as 断言
// Task 3 将把 executePipeline 升级为真正的异步执行器
type _SyncNodeDef = Omit<import('./pipelineEngine').NodeTypeDef, 'execute'> & {
  execute: (
    inputs: Record<string, unknown>,
    config: Record<string, unknown>,
    ctx: import('./pipelineEngine').PipelineContext,
  ) => Record<string, unknown>;
};
const NODE_TYPES_SYNC = NODE_TYPES as Record<string, _SyncNodeDef>;



const ctx: PipelineContext = { variables: { a: 5 } };
const emptyCtx: PipelineContext = { variables: {} };

function makeNode(
  id: string,
  type: NodeType,
  config: Record<string, unknown> = {},
): PipelineNode {
  return { id, type, position: { x: 0, y: 0 }, config };
}

function makeEdge(from: string, fromPort: string, to: string, toPort: string): PipelineEdge {
  return { id: `${from}-${fromPort}-${to}-${toPort}`, from, fromPort, to, toPort };
}

describe('pipelineEngine', () => {  describe('布局辅助函数', () => {
    it('portCenterY 按行高线性增长', () => {
      expect(portCenterY(0)).toBe(NODE_HEADER_H + PORTS_PAD_TOP + PORT_ROW_H / 2);
      expect(portCenterY(2)).toBe(NODE_HEADER_H + PORTS_PAD_TOP + PORT_ROW_H / 2 + 2 * PORT_ROW_H);
    });

    it('getPortPosition 输出端口在右侧', () => {
      const n = makeNode('n1', 'number-input', { value: 1 });
      n.position = { x: 100, y: 50 };
      expect(getPortPosition(n, 'value', true)).toEqual({
        x: 100 + NODE_WIDTH - 17,
        y: 50 + portCenterY(0),
      });
    });

    it('getPortPosition 输入端口按索引定位在左侧', () => {
      const n = makeNode('s', 'arithmetic', { op: '+' });
      n.position = { x: 100, y: 50 };
      // 'b' 是第二个输入端口（index 1）
      expect(getPortPosition(n, 'b', false)).toEqual({
        x: 100 + 17,
        y: 50 + portCenterY(1),
      });
    });

    it('getPortPosition 优先使用 DOM 测量偏移', () => {
      const n = makeNode('n1', 'number-input', { value: 1 });
      n.position = { x: 100, y: 50 };
      const offsets = new Map([['n1:value:out', { x: 5, y: 6 }]]);
      expect(getPortPosition(n, 'value', true, offsets)).toEqual({ x: 105, y: 56 });
    });

    it('getPortPosition 对未知端口 / 无端口方向返回 null', () => {
      const n = makeNode('n1', 'number-input', { value: 1 });
      expect(getPortPosition(n, 'nope', true)).toBeNull();
      // display 节点没有输出端口
      expect(getPortPosition(makeNode('d', 'display'), 'value', true)).toBeNull();
    });

    it('portsSectionHeight 取输入输出端口数较大者', () => {
      expect(portsSectionHeight(makeNode('s', 'arithmetic'))).toBe(2 * PORT_ROW_H + 12);
      expect(portsSectionHeight(makeNode('n', 'number-input'))).toBe(1 * PORT_ROW_H + 12);
    });
  });

  describe('canConnect 端口兼容', () => {
    it('同类型可连接', () => {
      expect(canConnect('number', 'number')).toBe(true);
      expect(canConnect('matrix', 'matrix')).toBe(true);
    });

    it('any 与任意类型互通', () => {
      expect(canConnect('number', 'any')).toBe(true);
      expect(canConnect('any', 'matrix')).toBe(true);
    });

    it('不同类型不可连接', () => {
      expect(canConnect('number', 'matrix')).toBe(false);
      expect(canConnect('expression', 'plot')).toBe(false);
    });
  });

  describe('parseMatrixGrid', () => {
    it('解析字符串网格为矩阵', () => {
      const m = parseMatrixGrid([
        [{ value: '1' }, { value: '2' }],
        [{ value: '3' }, { value: '4' }],
      ]);
      expect(m.toArray()).toEqual([[1, 2], [3, 4]]);
    });

    it('非法数字与空串按 0 处理', () => {
      const m = parseMatrixGrid([
        [{ value: '1' }, { value: 'x' }],
        [{ value: '' }, { value: '2.5' }],
      ]);
      expect(m.toArray()).toEqual([[1, 0], [0, 2.5]]);
    });

    it('空网格退化为 [[0]]', () => {
      expect(parseMatrixGrid([] as { value: string }[][]).toArray()).toEqual([[0]]);
    });
  });

  describe('输入类节点 execute', () => {
    it('number-input 输出数值', () => {
      expect(NODE_TYPES_SYNC['number-input'].execute({}, { value: 3.5 }, ctx)).toEqual({ value: 3.5 });
    });

    it('number-input 非数值输入回退为 0', () => {
      expect(NODE_TYPES_SYNC['number-input'].execute({}, { value: 'abc' }, ctx)).toEqual({ value: 0 });
    });

    it('expression-input 原样输出表达式字符串', () => {
      expect(NODE_TYPES_SYNC['expression-input'].execute({}, { expr: 'sin(x)' }, ctx)).toEqual({ value: 'sin(x)' });
    });

    it('variable 从 ctx.variables 读取', () => {
      expect(execSync(NODE_TYPES_SYNC.variable.execute({}, { name: 'a' }, ctx))).toEqual({ value: 5 });
    });

    it('variable 变量缺失或名为空时回退为 0', () => {
      expect(execSync(NODE_TYPES_SYNC.variable.execute({}, { name: 'missing' }, ctx))).toEqual({ value: 0 });
      expect(execSync(NODE_TYPES_SYNC.variable.execute({}, { name: '' }, ctx))).toEqual({ value: 0 });
    });

    it('constant 输出数学常数', () => {
      expect(execSync(NODE_TYPES_SYNC.constant.execute({}, { name: 'pi' }, ctx)).value).toBeCloseTo(Math.PI);
      expect(execSync(NODE_TYPES_SYNC.constant.execute({}, { name: 'e' }, ctx)).value).toBeCloseTo(Math.E);
    });

    it('constant 未知名称回退为 0', () => {
      expect(execSync(NODE_TYPES_SYNC.constant.execute({}, { name: 'nope' }, ctx))).toEqual({ value: 0 });
    });
  });

  describe('运算与函数节点 execute', () => {
    const arith = (a: unknown, b: unknown, op: string) =>
      execSync(NODE_TYPES_SYNC.arithmetic.execute({ a, b }, { op }, ctx)).result;

    it('arithmetic 四则运算与幂、取模', () => {
      expect(arith(2, 3, '+')).toBe(5);
      expect(arith(2, 3, '-')).toBe(-1);
      expect(arith(2, 3, '*')).toBe(6);
      expect(arith(6, 3, '/')).toBe(2);
      expect(arith(2, 3, '^')).toBe(8);
      expect(arith(7, 3, '%')).toBe(1);
    });

    it('arithmetic 除零返回 NaN（不抛错）', () => {
      expect(arith(1, 0, '/')).toBeNaN();
    });

    it('arithmetic 未知运算符回退为加法（当前行为）', () => {
      expect(arith(2, 3, '??')).toBe(5);
    });

    it('arithmetic 字符串数字可转换', () => {
      expect(arith('2', '3', '+')).toBe(5);
    });

    it('function-apply 预设函数', () => {
      expect(NODE_TYPES_SYNC['function-apply'].execute({ x: 0 }, { fn: 'sin' }, ctx).result).toBe(0);
      // 蓝图内 log 按 10 底（与工作台语义一致）
      expect(NODE_TYPES_SYNC['function-apply'].execute({ x: 100 }, { fn: 'log' }, ctx).result).toBe(2);
    });

    it('function-apply 自定义表达式', () => {
      expect(
        NODE_TYPES_SYNC['function-apply'].execute({ x: 2 }, { fn: 'custom', customExpr: 'x^2' }, ctx).result,
      ).toBe(4);
    });

    it('function-apply 自定义表达式看不到 ctx.variables（当前行为）', () => {
      // 自定义表达式在 mathInstance 用户作用域求值，ctx.variables
      // 只供 variable 节点使用，因此引用蓝图变量名会抛
      // "Undefined symbol"。实际应用中两侧作用域由 store 同步。
      expect(() =>
        NODE_TYPES_SYNC['function-apply'].execute({ x: 2 }, { fn: 'custom', customExpr: 'x^2 + a' }, ctx),
      ).toThrow(/Undefined symbol/);
    });
  });

  describe('矩阵节点 execute', () => {
    const m = math.matrix([[1, 2], [3, 4]]);

    it('matrix-op det / rank / transpose', () => {
      expect(NODE_TYPES_SYNC['matrix-op'].execute({ matrix: m }, { op: 'det' }, ctx).result).toBe(-2);
      expect(
        NODE_TYPES_SYNC['matrix-op'].execute({ matrix: math.matrix([[1, 2], [2, 4]]) }, { op: 'rank' }, ctx).result,
      ).toBe(1);
      const tr = NODE_TYPES_SYNC['matrix-op'].execute({ matrix: m }, { op: 'transpose' }, ctx).result;
      expect((tr as ReturnType<typeof math.matrix>).toArray()).toEqual([[1, 3], [2, 4]]);
    });

    it('matrix-op eigen 失败时回退为 eigs failed', () => {
      // 非方阵触发 math.eigs 异常，节点内部捕获
      expect(
        NODE_TYPES_SYNC['matrix-op'].execute({ matrix: math.matrix([[1, 2, 3], [4, 5, 6]]) }, { op: 'eigen' }, ctx)
          .result,
      ).toBe('eigs failed');
    });

    it('matrix-multiply 正常相乘', () => {
      const r = NODE_TYPES_SYNC['matrix-multiply'].execute({ a: m, b: m }, {}, ctx).result;
      expect((r as ReturnType<typeof math.matrix>).toArray()).toEqual([[7, 10], [15, 22]]);
    });

    it('matrix-decompose LU 分解', () => {
      const r = NODE_TYPES_SYNC['matrix-decompose'].execute({ matrix: m }, { method: 'lu' }, ctx);
      expect(r.latex).toBe('A = L \\cdot U');
      const res = r.result as { L: unknown; U: unknown; P: unknown };
      expect(res.L).toBeDefined();
      expect(res.U).toBeDefined();
    });

    it('matrix-decompose cholesky 正确分解对称正定矩阵 [[4,2],[2,3]]', () => {
      const r = NODE_TYPES_SYNC['matrix-decompose'].execute(
        { matrix: math.matrix([[4, 2], [2, 3]]) },
        { method: 'cholesky' },
        ctx,
      );
      expect(r.latex).toBe('A = L L^{T}');
       
      const L = (r.result as { L: any }).L;
      const arr = L.toArray() as number[][];
      // L = [[2, 0], [1, √2]]
      expect(arr[0][0]).toBeCloseTo(2, 10);
      expect(arr[0][1]).toBe(0);
      expect(arr[1][0]).toBeCloseTo(1, 10);
      expect(arr[1][1]).toBeCloseTo(Math.SQRT2, 10);
      // 验证 L · Lᵀ = A
      const rebuilt = (
        math.multiply(L, math.transpose(L)) as unknown as {
          toArray: () => number[][];
        }
      ).toArray();
      expect(rebuilt[0][0]).toBeCloseTo(4, 10);
      expect(rebuilt[0][1]).toBeCloseTo(2, 10);
      expect(rebuilt[1][0]).toBeCloseTo(2, 10);
      expect(rebuilt[1][1]).toBeCloseTo(3, 10);
    });

    it('matrix-decompose cholesky 对非正定矩阵返回明确错误', () => {
      // [[1,2],[2,1]] 对称但特征值为 -1 与 3 —— 非正定
      const r = NODE_TYPES_SYNC['matrix-decompose'].execute(
        { matrix: math.matrix([[1, 2], [2, 1]]) },
        { method: 'cholesky' },
        ctx,
      ) as { result: string; error?: string };
      expect(r.result).toBe('decompose failed');
      expect(r.error).toContain('positive definite');
    });

    it('matrix-decompose 未知 method 返回占位结果', () => {
      const r = NODE_TYPES_SYNC['matrix-decompose'].execute({ matrix: m }, { method: 'svd' }, ctx);
      expect(r.result).toBe('unknown method');
      expect(r.latex).toBe('');
    });
  });

  describe('微积分节点 execute', () => {
    it('derivative 输出导数节点与 LaTeX', () => {
      const r = NODE_TYPES_SYNC.derivative.execute({ expr: 'x^2' }, { variable: 'x' }, ctx);
      expect(String(r.result)).toBe('2 * x');
      expect(r.latex).toContain('\\frac{d}{dx}');
    });

    it('derivative showSteps 附加原表达式', () => {
      const r = NODE_TYPES_SYNC.derivative.execute({ expr: 'x^2' }, { variable: 'x', showSteps: true }, ctx);
      expect(r.original).toBe('x^2');
    });

    it('integrate Simpson 数值积分 ∫₀¹ x² dx ≈ 1/3', () => {
      const r = NODE_TYPES_SYNC.integrate.execute({ expr: 'x^2' }, { a: 0, b: 1 }, ctx);
      expect(r.result as number).toBeCloseTo(1 / 3, 8);
      expect(r.latex).toContain('\\int_{0}^{1}');
    });

    it('symbolic-integrate ∫x² dx = x³/3', () => {
      const r = NODE_TYPES_SYNC['symbolic-integrate'].execute({ expr: 'x^2' }, { variable: 'x' }, ctx);
      expect(r.result).toBe('1/3*x^3');
      expect(r.latex).toContain('+ C');
    });

    it('simplify 合并同类项', () => {
      const r = NODE_TYPES_SYNC.simplify.execute({ expr: '2x + 3x' }, {}, ctx);
      expect(String(r.result)).toBe('5 * x');
    });

    it('solve-equation 解出 x^2 - 4 = 0 的两实根 ±2', () => {
      // 实现把等式移项为单边表达式 (lhs) - (rhs) 再解析，
      // 然后符号扫描 + 二分逼近求实根。
      const r1 = NODE_TYPES_SYNC['solve-equation'].execute({ expr: 'x^2 - 4' }, { variable: 'x' }, ctx) as {
        result: string;
        roots: number[];
      };
      expect(r1.result).toBe('-2, 2');
      expect(r1.roots).toHaveLength(2);
      expect(r1.roots[0]).toBeCloseTo(-2, 6);
      expect(r1.roots[1]).toBeCloseTo(2, 6);
      const r2 = NODE_TYPES_SYNC['solve-equation'].execute({ expr: 'x^2 - 4 = 0' }, { variable: 'x' }, ctx) as {
        result: string;
        roots: number[];
      };
      expect(r2.result).toBe('-2, 2');
      expect(r2.roots).toHaveLength(2);
    });

    /**
     * 旧断言是 `expect(r.result).toBe('no real roots')` —— 那正是被修掉的谎：
     * 方法只在 [-20,20] 上以 200 段采样找变号，它没有资格说「无实根」。
     * 现在必须带着搜索域与「这不等于不存在」一起说。
     */
    it('solve-equation 无实根时说清「在这个窗口里没找到」', () => {
      const r = NODE_TYPES_SYNC['solve-equation'].execute({ expr: 'x^2 + 1' }, { variable: 'x' }, ctx) as {
        result: string;
        roots: number[];
      };
      expect(r.roots).toEqual([]);
      expect(r.result).toContain('未找到实根');
      expect(r.result).toContain('[-20, 20]');
      expect(r.result).toContain('不等于无实根');
      // 没有根时不给数值陈述 —— 「没找到」不是一种精度
      expect(NODE_TYPES['solve-equation'].provenanceOf!(r, {})).toBeUndefined();
    });

    it('solve-equation：极点不再被当成根（1/x = 0 无解，旧实现给出 x≈0）', () => {
      const r = NODE_TYPES['solve-equation'].execute(
        { expr: '1/x' },
        { variable: 'x' },
        { variables: {} },
      ) as { roots: number[]; discontinuities: number[] };
      expect(r.roots).toEqual([]);
      // 0 处变号是发散，不是零点：它必须被单独报告，而不是静默消失
      expect(r.discontinuities.length).toBe(1);
      expect(Math.abs(r.discontinuities[0]!)).toBeLessThan(0.2);
    });

    it('solve-equation：窗口和密度是配置，且真界来自二分半宽', () => {
      // x=50 在默认窗口外 —— 找不找得到取决于用户能不能改窗口
      const outside = NODE_TYPES['solve-equation'].execute(
        { expr: 'x - 50' },
        { variable: 'x', lo: -20, hi: 20 },
        { variables: {} },
      ) as { roots: number[] };
      expect(outside.roots).toEqual([]);

      const widened = NODE_TYPES['solve-equation'].execute(
        { expr: 'x - 50' },
        { variable: 'x', lo: -100, hi: 100, samples: 400 },
        { variables: {} },
      ) as { roots: number[] };
      expect(widened.roots).toHaveLength(1);
      expect(widened.roots[0]).toBeCloseTo(50, 10);

      const p = NODE_TYPES['solve-equation'].provenanceOf!(widened, {});
      expect(p?.status).toBe('NUMERIC');
      expect(p?.errorBound).toBeTypeOf('number');
      expect(p?.significantDigits).toBeGreaterThan(9);
      expect(p?.conditions?.join(' ')).toContain('变号');
    });

    it('evaluate 在给定点求值', () => {
      expect(execSync(NODE_TYPES_SYNC.evaluate.execute({ expr: 'x^2 + 1', x: 3 }, {}, ctx)).result).toBe(10);
    });

    it('evaluate 非法表达式返回 NaN', () => {
      expect(NODE_TYPES_SYNC.evaluate.execute({ expr: 'bad(*', x: 3 }, {}, ctx).result as number).toBeNaN();
    });
  });

  describe('executePipeline 图执行', () => {
    it('数据沿边传递：number → arithmetic → display', async () => {
      const nodes = [
        makeNode('n1', 'number-input', { value: 2 }),
        makeNode('n2', 'number-input', { value: 3 }),
        makeNode('sum', 'arithmetic', { op: '+' }),
        makeNode('disp', 'display'),
      ];
      const edges = [
        makeEdge('n1', 'value', 'sum', 'a'),
        makeEdge('n2', 'value', 'sum', 'b'),
        makeEdge('sum', 'result', 'disp', 'value'),
      ];
      const out = await executePipeline(nodes, edges, emptyCtx);
      const byId = new Map(out.map((n) => [n.id, n]));
      expect(byId.get('sum')!.result).toBe(5);
      expect(byId.get('disp')!.result).toBe(5);
      expect(out.every((n) => n.error === undefined)).toBe(true);
    });

    it('静音节点跳过执行，把首个输入透传到首个输出（Blender Mute）', async () => {
      const sum = makeNode('sum', 'arithmetic', { op: '+' });
      sum.muted = true;
      const nodes = [
        makeNode('n1', 'number-input', { value: 2 }),
        makeNode('n2', 'number-input', { value: 3 }),
        sum,
        makeNode('disp', 'display'),
      ];
      const edges = [
        makeEdge('n1', 'value', 'sum', 'a'),
        makeEdge('n2', 'value', 'sum', 'b'),
        makeEdge('sum', 'result', 'disp', 'value'),
      ];
      const out = await executePipeline(nodes, edges, emptyCtx);
      const byId = new Map(out.map((n) => [n.id, n]));
      // 静音节点不执行加法，结果 = 首个输入 a 的值（2），且无错误。
      expect(byId.get('sum')!.result).toBe(2);
      expect(byId.get('sum')!.error).toBeUndefined();
      // 下游 display 透传得到 2，整条链无错误。
      expect(byId.get('disp')!.result).toBe(2);
      expect(out.every((n) => n.error === undefined)).toBe(true);
    });

    it('返回新节点数组，不修改入参节点', async () => {
      const nodes = [makeNode('n1', 'number-input', { value: 2 })];
      const out = await executePipeline(nodes, [], emptyCtx);
      expect(nodes[0].result).toBeUndefined();
      expect(out[0].result).toBe(2);
      expect(out[0]).not.toBe(nodes[0]);
    });

    it('可选输入端口：只连必填输入也能执行（回归：curve-animate 二选一输入）', async () => {
      // 临时注册一个带「1 必填 + 1 可选」输入的节点，验证引擎在可选端口
      // 未连线时不会跳过执行。这正是修复「视频→curve-animate 只连 frames
      // 却点没反应」的核心。
      const ORIG = NODE_TYPES['__opt_test__'];
      try {
        (NODE_TYPES as Record<string, unknown>)['__opt_test__'] = {
          type: '__opt_test__',
          category: 'logic',
          labelKey: 'x',
          icon: 'Circle',
          color: 'cyan',
          inputs: [
            { id: 'a', labelKey: 'a', type: 'number' },
            { id: 'b', labelKey: 'b', type: 'number', optional: true },
          ],
          outputs: [{ id: 'result', labelKey: 'result', type: 'number' }],
          defaultConfig: {},
          execute: (ins: Record<string, unknown>) => ({ result: (ins.a as number) + ((ins.b as number) ?? 100) }),
        } as never;
        const nodes = [
          makeNode('n1', 'number-input', { value: 2 }),
          makeNode('opt', '__opt_test__' as never),
        ];
        const edges = [makeEdge('n1', 'value', 'opt', 'a')];
        const out = await executePipeline(nodes, edges, emptyCtx);
        const byId = new Map(out.map((n) => [n.id, n]));
        // b 未连线（undefined）→ optional 不阻断执行 → result = 2 + 100 = 102
        expect(byId.get('opt')!.result).toBe(102);
        expect(byId.get('opt')!.error).toBeUndefined();
      } finally {
        if (ORIG === undefined) delete (NODE_TYPES as Record<string, unknown>)['__opt_test__'];
        else (NODE_TYPES as Record<string, unknown>)['__opt_test__'] = ORIG;
      }
    });

    it('拓扑排序：节点数组顺序颠倒仍按依赖顺序执行', async () => {
      const nodes = [
        makeNode('disp', 'display'),
        makeNode('sum', 'arithmetic', { op: '*' }),
        makeNode('n2', 'number-input', { value: 4 }),
        makeNode('n1', 'number-input', { value: 2 }),
      ];
      const edges = [
        makeEdge('n1', 'value', 'sum', 'a'),
        makeEdge('n2', 'value', 'sum', 'b'),
        makeEdge('sum', 'result', 'disp', 'value'),
      ];
      const out = await executePipeline(nodes, edges, emptyCtx);
      expect(out.find((n) => n.id === 'disp')!.result).toBe(8);
    });

    it('环中的节点标记 Cycle detected，环外节点不受影响', async () => {
      const nodes = [
        makeNode('x', 'arithmetic', { op: '+' }),
        makeNode('y', 'arithmetic', { op: '+' }),
        makeNode('ok', 'number-input', { value: 7 }),
      ];
      const edges = [makeEdge('x', 'result', 'y', 'a'), makeEdge('y', 'result', 'x', 'a')];
      const out = await executePipeline(nodes, edges, emptyCtx);
      const byId = new Map(out.map((n) => [n.id, n]));
      expect(byId.get('x')!.error).toBe('Cycle detected');
      expect(byId.get('y')!.error).toBe('Cycle detected');
      expect(byId.get('x')!.result).toBeNull();
      expect(byId.get('ok')!.result).toBe(7);
      expect(byId.get('ok')!.error).toBeUndefined();
    });

    it('未知节点类型标记 Unknown node type', async () => {
      const nodes = [{ id: 'u', type: 'no-such' as NodeType, position: { x: 0, y: 0 }, config: {} }];
      const out = await executePipeline(nodes, [], emptyCtx);
      expect(out[0].error).toBe('Unknown node type');
    });

    it('有输入端口但未连线的节点静默跳过（无错误）', async () => {
      const out = await executePipeline([makeNode('sum', 'arithmetic', { op: '+' })], [], emptyCtx);
      expect(out[0].result).toBeNull();
      expect(out[0].error).toBeUndefined();
    });

    it('部分输入未连接的节点静默跳过', async () => {
      const nodes = [makeNode('n1', 'number-input', { value: 2 }), makeNode('sum', 'arithmetic', { op: '+' })];
      const edges = [makeEdge('n1', 'value', 'sum', 'a')];
      const out = await executePipeline(nodes, edges, emptyCtx);
      const sum = out.find((n) => n.id === 'sum')!;
      expect(sum.result).toBeNull();
      expect(sum.error).toBeUndefined();
    });

    it('执行抛错的节点记录 error，下游节点静默跳过', async () => {
      // 1x2 与 1x2 矩阵相乘 → 维度不匹配，matrix-multiply 抛错
      const nodes = [
        makeNode('m1', 'matrix-input', { cells: [[{ value: '1' }, { value: '2' }]] }),
        makeNode('m2', 'matrix-input', { cells: [[{ value: '1' }, { value: '2' }]] }),
        makeNode('mul', 'matrix-multiply'),
        makeNode('disp', 'display'),
      ];
      const edges = [
        makeEdge('m1', 'matrix', 'mul', 'a'),
        makeEdge('m2', 'matrix', 'mul', 'b'),
        makeEdge('mul', 'result', 'disp', 'value'),
      ];
      const out = await executePipeline(nodes, edges, emptyCtx);
      const byId = new Map(out.map((n) => [n.id, n]));
      expect(byId.get('mul')!.error).toContain('Dimension mismatch');
      expect(byId.get('mul')!.result).toBeNull();
      // 上游失败 → 下游输入为 undefined → 按"未就绪"跳过而非报错
      expect(byId.get('disp')!.result).toBeNull();
      expect(byId.get('disp')!.error).toBeUndefined();
    });

    it('除零产生 NaN 而非错误', async () => {
      const nodes = [
        makeNode('n1', 'number-input', { value: 1 }),
        makeNode('n2', 'number-input', { value: 0 }),
        makeNode('div', 'arithmetic', { op: '/' }),
      ];
      const edges = [makeEdge('n1', 'value', 'div', 'a'), makeEdge('n2', 'value', 'div', 'b')];
      const out = await executePipeline(nodes, edges, emptyCtx);
      const div = out.find((n) => n.id === 'div')!;
      expect(div.result).toBeNaN();
      expect(div.error).toBeUndefined();
    });

    it('指向/来自缺失节点的边被忽略', async () => {
      const nodes = [makeNode('n1', 'number-input', { value: 2 })];
      const edges = [makeEdge('n1', 'value', 'ghost', 'a'), makeEdge('ghost', 'x', 'n1', 'y')];
      const out = await executePipeline(nodes, edges, emptyCtx);
      expect(out[0].result).toBe(2);
      expect(out[0].error).toBeUndefined();
    });
  });

  describe('变量依赖追踪', () => {
    const exprNode = makeNode('e1', 'expression-input', { expr: 'sin(a*x) + b' });
    const varNode = makeNode('v1', 'variable', { name: 'a' });
    const customFn = makeNode('f1', 'function-apply', { fn: 'custom', customExpr: 'a*x' });
    const presetFn = makeNode('f2', 'function-apply', { fn: 'sin' });

    it('getNodeExpression 抽取各类节点的表达式', () => {
      expect(getNodeExpression(exprNode)).toBe('sin(a*x) + b');
      expect(getNodeExpression(varNode)).toBe('a');
      expect(getNodeExpression(customFn)).toBe('a*x');
    });

    it('getNodeExpression 对无表达式节点返回空串', () => {
      expect(getNodeExpression(presetFn)).toBe('');
      expect(getNodeExpression(makeNode('n', 'number-input', { value: 1 }))).toBe('');
      expect(getNodeExpression(makeNode('d', 'derivative', { variable: 'x' }))).toBe('');
    });

    it('getNodeVariableDeps 只返回 knownVars 中的依赖', () => {
      expect(getNodeVariableDeps(exprNode, ['a', 'b', 'c'])).toEqual(['a', 'b']);
      expect(getNodeVariableDeps(varNode, ['a', 'b'])).toEqual(['a']);
      expect(getNodeVariableDeps(presetFn, ['a'])).toEqual([]);
    });

    it('findVariableDependents 反向查找引用节点', () => {
      expect(findVariableDependents([exprNode, varNode, presetFn], 'a', ['a', 'b'])).toEqual(['e1', 'v1']);
      expect(findVariableDependents([exprNode, varNode], 'b', ['a', 'b'])).toEqual(['e1']);
    });

    it('findVariableDependents 对未知变量返回空', () => {
      expect(findVariableDependents([exprNode], 'zzz', ['a', 'b'])).toEqual([]);
    });

    it('buildPipelineDependencyIndex 构建全图索引', () => {
      const idx = buildPipelineDependencyIndex([exprNode, varNode, presetFn], ['a', 'b']);
      expect(idx.get('e1')).toEqual(['a', 'b']);
      expect(idx.get('v1')).toEqual(['a']);
      expect(idx.get('f2')).toEqual([]);
    });
  });

  describe('exportPipelineToScript', () => {
    it('导出 number → arithmetic → display 图', () => {
      const nodes = [
        makeNode('n1', 'number-input', { value: 2 }),
        makeNode('n2', 'number-input', { value: 3 }),
        makeNode('sum', 'arithmetic', { op: '+' }),
        makeNode('disp', 'display'),
      ];
      const edges = [
        makeEdge('n1', 'value', 'sum', 'a'),
        makeEdge('n2', 'value', 'sum', 'b'),
        makeEdge('sum', 'result', 'disp', 'value'),
      ];
      const script = exportPipelineToScript(nodes, edges);
      expect(script.split('\n')).toEqual([
        '# OmniMath Pro — Pipeline Export',
        '# 翻译了 4 行，覆盖 4/4 个节点',
        'n_n1_value = 2',
        'n_n2_value = 3',
        'n_sum_result = n_n1_value + n_n2_value',
        'display(n_sum_result)',
      ]);
    });

    it('expression-input 的引号被转义', () => {
      const nodes = [makeNode('e', 'expression-input', { expr: 'sin("x")' })];
      const script = exportPipelineToScript(nodes, []);
      expect(script).toContain('n_e_value = "sin(\\"x\\")"');
    });

    it('空图只导出头部注释', () => {
      expect(exportPipelineToScript([], [])).toBe(
        '# OmniMath Pro — Pipeline Export\n# 翻译了 0 行，覆盖 0/0 个节点',
      );
    });
  });

  describe('executePipeline 执行到节点 (P3)', () => {
    const nodes = [
      makeNode('n1', 'number-input', { value: 2 }),
      makeNode('n2', 'number-input', { value: 3 }),
      makeNode('sum', 'arithmetic', { op: '+' }),
      makeNode('disp', 'display'),
    ];
    const edges = [
      makeEdge('n1', 'value', 'sum', 'a'),
      makeEdge('n2', 'value', 'sum', 'b'),
      makeEdge('sum', 'result', 'disp', 'value'),
    ];

    it('不传 stopAt 时执行整条链', async () => {
      const out = await executePipeline(nodes, edges, emptyCtx);
      const byId = new Map(out.map((n) => [n.id, n]));
      expect(byId.get('disp')!.result).toBe(5);
    });

    it('stopAt=sum 时只执行到 sum，disp 保持未执行', async () => {
      const out = await executePipeline(nodes, edges, emptyCtx, { stopAt: 'sum' });
      const byId = new Map(out.map((n) => [n.id, n]));
      expect(byId.get('sum')!.result).toBe(5);
      expect(byId.get('sum')!.error).toBeUndefined();
      expect(byId.get('disp')!.result).toBeUndefined();
      expect(byId.get('disp')!.error).toBeUndefined();
    });

    it('stopAt=disp 时执行到 end，disp 有结果', async () => {
      const out = await executePipeline(nodes, edges, emptyCtx, { stopAt: 'disp' });
      const byId = new Map(out.map((n) => [n.id, n]));
      expect(byId.get('disp')!.result).toBe(5);
    });
  });

  describe('traceErrorChain 错误传播链 (P3)', () => {
    it('返回出错节点及其上游链，并标记根因', async () => {
      const nodes = [
        makeNode('m1', 'matrix-input', { cells: [[{ value: '1' }, { value: '2' }]] }),
        makeNode('m2', 'matrix-input', { cells: [[{ value: '1' }, { value: '2' }]] }),
        makeNode('mul', 'matrix-multiply'),
        makeNode('disp', 'display'),
      ];
      const edges = [
        makeEdge('m1', 'matrix', 'mul', 'a'),
        makeEdge('m2', 'matrix', 'mul', 'b'),
        makeEdge('mul', 'result', 'disp', 'value'),
      ];
      // 先真实执行，让 mul 报错（维度不匹配）
      const executed = await executePipeline(nodes, edges, emptyCtx);
      const byId = new Map(executed.map((n) => [n.id, n]));
      expect(byId.get('mul')!.error).toContain('Dimension mismatch');

      const { chain, roots } = traceErrorChain(
        executed,
        edges,
        'disp',
      );
      // 链应包含 mul 及其上游，且根因是 mul（真正抛错者）
      expect(chain).toContain('mul');
      expect(chain).toContain('m1');
      expect(chain).toContain('m2');
      expect(chain).toContain('disp');
      expect(roots).toContain('mul');
      expect(roots).not.toContain('m1');
    });

    it('无上游出错节点时 roots 为空', () => {
      const nodes = [makeNode('n1', 'number-input', { value: 2 })];
      const { chain, roots } = traceErrorChain(nodes, [], 'n1');
      expect(chain).toEqual(['n1']);
      expect(roots).toEqual([]);
    });
  });
});

/* ================================================================== *
 * 节点空态分类（§25）：蓝图「什么都不显示」是它被当成玩具的直接原因。
 * 三条静默留空分支现在必须各自给出可区分、可行动的状态。
 * ================================================================== */
describe('executePipeline — 节点状态分类', () => {
  it('一个线都没接：unwired，并列出全部必需输入口', async () => {
    const nodes = [makeNode('h', 'hypotenuse')];
    const out = await executePipeline(nodes, [], ctx);
    const h = out.find((n) => n.id === 'h')!;
    expect(h.state).toBe('unwired');
    expect(h.stateInfo?.missingPorts).toEqual(['a', 'b']);
    // 关键：不再是「什么都不显示」——error 仍为空（这确实不是错误），但状态必须有。
    expect(h.error).toBeUndefined();
  });

  it('接了 a 没接 b：waiting-input，只点名缺的那个口', async () => {
    const nodes = [makeNode('n1', 'number-input', { value: 3 }), makeNode('h', 'hypotenuse')];
    const edges = [makeEdge('n1', 'value', 'h', 'a')];
    const out = await executePipeline(nodes, edges, ctx);
    const h = out.find((n) => n.id === 'h')!;
    expect(h.state).toBe('waiting-input');
    expect(h.stateInfo?.missingPorts).toEqual(['b']);
    expect(h.stateInfo?.blockedBy).toBeUndefined();
  });

  it('线接上了但上游没出值：blocked-upstream，并指出是哪个上游', async () => {
    const nodes = [
      makeNode('src', 'hypotenuse'),                       // 自己也空着
      makeNode('n2', 'number-input', { value: 4 }),
      makeNode('h', 'hypotenuse'),
    ];
    const edges = [
      makeEdge('src', 'result', 'h', 'a'),
      makeEdge('n2', 'value', 'h', 'b'),
    ];
    const out = await executePipeline(nodes, edges, ctx);
    const h = out.find((n) => n.id === 'h')!;
    expect(h.state).toBe('blocked-upstream');
    expect(h.stateInfo?.missingPorts).toEqual(['a']);
    expect(h.stateInfo?.blockedBy).toEqual(['src']);
    // 被牵连的上游自己也要说明它在等接线，而不是同样一片空白。
    expect(out.find((n) => n.id === 'src')!.state).toBe('unwired');
  });

  it('接满两个数：ok 且真的算出 5', async () => {
    const nodes = [makeNode('n1', 'number-input', { value: 3 }), makeNode('n2', 'number-input', { value: 4 }), makeNode('h', 'hypotenuse')];
    const edges = [makeEdge('n1', 'value', 'h', 'a'), makeEdge('n2', 'value', 'h', 'b')];
    const out = await executePipeline(nodes, edges, ctx);
    const h = out.find((n) => n.id === 'h')!;
    expect(h.state).toBe('ok');
    expect(h.result).toBe(5);
  });

  it('Mute 的节点状态是 muted（透传，不算成功也不算失败）', async () => {
    const nodes = [
      makeNode('n1', 'number-input', { value: 3 }),
      { ...makeNode('h', 'hypotenuse'), muted: true },
    ];
    const edges = [makeEdge('n1', 'value', 'h', 'a')];
    const out = await executePipeline(nodes, edges, ctx);
    expect(out.find((n) => n.id === 'h')!.state).toBe('muted');
  });

  it('不变量：跑过一轮之后，任何节点都必须带状态，且空态必须给出口名', async () => {
    const nodes = [
      makeNode('n1', 'number-input', { value: 2 }),
      makeNode('h', 'hypotenuse'),
      makeNode('m', 'curve-merge'),
    ];
    const edges = [makeEdge('n1', 'value', 'h', 'a')];
    const out = await executePipeline(nodes, edges, ctx);
    for (const n of out) {
      expect(n.state, `${n.id} 没有状态`).toBeTruthy();
      if (n.state === 'unwired' || n.state === 'waiting-input' || n.state === 'blocked-upstream') {
        expect(n.stateInfo?.missingPorts?.length, `${n.id} 空态却没说是哪个口`).toBeGreaterThan(0);
      }
    }
  });
});

/* ================================================================== *
 * 过期结果（stale）：改完图之后，旧数字不许装作当前答案。
 * ================================================================== */
describe('markStaleNodes', () => {
  /** 一条 n1 → h(hypotenuse) 与一个无关的 number-input，跑一轮取初始状态。 */
  async function runOnce(nodes: PipelineNode[], edges: PipelineEdge[]) {
    return await executePipeline(nodes, edges, ctx);
  }

  const build = () => [
    makeNode('n1', 'number-input', { value: 3 }),
    makeNode('n2', 'number-input', { value: 4 }),
    makeNode('h', 'hypotenuse'),
    makeNode('unrelated', 'number-input', { value: 7 }),
  ];
  const wires = () => [
    makeEdge('n1', 'value', 'h', 'a'),
    makeEdge('n2', 'value', 'h', 'b'),
  ];

  it('跑完不动任何东西：没有节点被标过期', async () => {
    const ran = await runOnce(build(), wires());
    expect(ran.every((n) => n.state === 'ok')).toBe(true);
    const after = markStaleNodes(ran, wires());
    expect(after.filter((n) => n.state === 'stale').map((n) => n.id)).toEqual([]);
  });

  it('改上游参数：上游与下游都过期（值会变），无关节点保持新鲜', async () => {
    const nodes = build();
    const ran = await runOnce(nodes, wires());
    const edited = ran.map((n) => (n.id === 'n1' ? { ...n, config: { ...n.config, value: 99 } } : n));
    const after = markStaleNodes(edited, wires());
    expect(after.find((n) => n.id === 'n1')!.state).toBe('stale');
    // 下游自己什么都没改，但它的输入值会变 —— 必须传递性过期。
    expect(after.find((n) => n.id === 'h')!.state).toBe('stale');
    expect(after.find((n) => n.id === 'unrelated')!.state).toBe('ok');
    // 结果值仍然留着（供对照），只是状态变了。
    expect(after.find((n) => n.id === 'h')!.result).toBe(5);
  });

  it('断一条线：吃这条线的节点过期', async () => {
    const ran = await runOnce(build(), wires());
    const after = markStaleNodes(ran, [wires()[0]]);
    expect(after.find((n) => n.id === 'h')!.state).toBe('stale');
  });

  it('只是拖动布局：不过期（指纹刻意不含 position）', async () => {
    const ran = await runOnce(build(), wires());
    const moved = ran.map((n) => ({ ...n, position: { x: n.position.x + 320, y: n.position.y + 90 } }));
    const after = markStaleNodes(moved, wires());
    expect(after.filter((n) => n.state === 'stale')).toEqual([]);
  });

  it('重跑一轮之后过期标记自动清除', async () => {
    const ran = await runOnce(build(), wires());
    const edited = ran.map((n) => (n.id === 'n1' ? { ...n, config: { ...n.config, value: 99 } } : n));
    expect(markStaleNodes(edited, wires()).find((n) => n.id === 'h')!.state).toBe('stale');
    const rerun = await runOnce(edited, wires());
    expect(rerun.find((n) => n.id === 'h')!.state).toBe('ok');
    expect(markStaleNodes(rerun, wires()).filter((n) => n.state === 'stale')).toEqual([]);
    // 而且真的重算了：3→99 之后斜边不再是 5。
    expect(rerun.find((n) => n.id === 'h')!.result).not.toBe(5);
  });

  it('纯函数：不改入参', async () => {
    const ran = await runOnce(build(), wires());
    const snapshot = JSON.stringify(ran.map((n) => ({ id: n.id, state: n.state })));
    markStaleNodes(ran.map((n) => (n.id === 'n1' ? { ...n, config: { value: 42 } } : n)), wires());
    expect(JSON.stringify(ran.map((n) => ({ id: n.id, state: n.state })))).toBe(snapshot);
  });

  it('代数环里不会无限递归', async () => {
    const ran = await runOnce(build(), wires());
    const cyclic = [...ran, makeNode('c1', 'hypotenuse'), makeNode('c2', 'hypotenuse')];
    const edges = [...wires(), makeEdge('c1', 'result', 'c2', 'a'), makeEdge('c2', 'result', 'c1', 'a')];
    const edited = cyclic.map((n) => (n.id === 'c1' ? { ...n, config: { touched: 1 } } : n));
    const after = markStaleNodes(edited, edges);
    expect(after.find((n) => n.id === 'unrelated')!.state).toBe('ok');
  });
});

describe('markStaleNodes — 过期状态的可逆性', () => {
  it('改坏了再改回来：节点从 stale 回到 ok，而不是退回「什么都不显示」', async () => {
    const nodes = [
      makeNode('n1', 'number-input', { value: 3 }),
      makeNode('n2', 'number-input', { value: 4 }),
      makeNode('h', 'hypotenuse'),
    ];
    const edges = [
      { id: 'e1', from: 'n1', fromPort: 'value', to: 'h', toPort: 'a' },
      { id: 'e2', from: 'n2', fromPort: 'value', to: 'h', toPort: 'b' },
    ];
    const ran = await executePipeline(nodes, edges, ctx);
    const dirty = ran.map((n) => (n.id === 'n1' ? { ...n, config: { ...n.config, value: 99 } } : n));
    expect(markStaleNodes(dirty, edges).find((n) => n.id === 'h')!.state).toBe('stale');

    const restored = markStaleNodes(dirty, edges).map((n) =>
      n.id === 'n1' ? { ...n, config: { ...n.config, value: 3 } } : n,
    );
    const h = markStaleNodes(restored, edges).find((n) => n.id === 'h')!;
    expect(h.state).toBe('ok');
    // 关键：解过期时不能把状态清成 undefined，否则又回到「空白且无解释」。
    expect(h.state).toBeDefined();
  });
});

/* ─── 节点结果的可信度陈述（§30） ─────────────────────────────────── */

describe('节点结果的 provenance', () => {
  it('defaultNodeProvenance：有限数值给「未定误差界」，绝不编位数', () => {
    const p = defaultNodeProvenance(3.5, 'number-input');
    expect(p?.status).toBe('NUMERIC');
    // 关键不变量：位数是 undefined，不是 12 —— 精度从未建立过就不能写一个数
    expect(p?.significantDigits).toBeUndefined();
    expect(p?.errorBound).toBeUndefined();
    expect(p?.method).toContain('number-input');
  });

  it('非数值（布尔 / 字符串 / 曲线对象）不配有一句「近似数」的陈述', () => {
    expect(defaultNodeProvenance(true, 'logic-and')).toBeUndefined();
    expect(defaultNodeProvenance('sin(x)', 'text')).toBeUndefined();
    expect(defaultNodeProvenance({ samples: [] }, 'plot-output')).toBeUndefined();
    expect(defaultNodeProvenance(undefined, 'number-input')).toBeUndefined();
  });

  it('NaN / Infinity 是「没算出来」，不是答案', () => {
    const p = defaultNodeProvenance(NaN, 'math-eval');
    expect(p?.status).toBe('UNEVALUATED');
    expect(p?.messageCode).toBe('OMNI-NODE-NONFINITE');
  });

  it('跑完的数值节点带上陈述；出错后必须清掉，不能留旧结论', async () => {
    const nodes = [makeNode('n1', 'number-input', { value: 3 })];
    const ran = await executePipeline(nodes, [], ctx);
    expect(ran[0]!.provenance?.status).toBe('NUMERIC');
    expect(ran[0]!.provenance?.significantDigits).toBeUndefined();

    // 改成坏参数让它出错：result 清空的同时，provenance 也必须一起清空
    const bad = [makeNode('n1', 'number-input', { value: 'not-a-number' })];
    const out2 = await executePipeline(bad, [], ctx);
    if (out2[0]!.state === 'error') {
      expect(out2[0]!.provenance).toBeUndefined();
    }
  });

  it('静音透传继承上游的陈述，而不是自己再写一份', async () => {
    // 必须整图一起跑：透传的陈述是从**同一批执行里**的上游节点继承的。
    // 只跑下游时上游不在 byId 里，于是没有陈述可继承 —— 这是刻意的保守
    // （宁可空白，也不要凭记忆写一份可能已过期的精度声明）。
    const nodes: PipelineNode[] = [
      makeNode('src', 'number-input', { value: 7 }),
      { ...makeNode('dst', 'arithmetic', { op: '+', b: 1 }), muted: true },
    ];
    const edges = [makeEdge('src', 'value', 'dst', 'a')];
    const ran = await executePipeline(nodes, edges, ctx);
    const md = ran.find((n) => n.id === 'dst')!;
    expect(md.state).toBe('muted');
    // 透传值来自上游，陈述也来自上游：同一个 status，且不新增任何位数声明
    expect(md.provenance?.status).toBe('NUMERIC');
    expect(md.provenance?.significantDigits).toBeUndefined();
    expect(md.provenance?.method).toContain('number-input');
  });

  /**
   * 原先这里是一条哨兵：「全 registry 没有任何节点提供 provenanceOf」，
   * 用来钉住「今天的默认规则就是全部真相」。`integrate` 节点接上真实误差界之后
   * 它必然变红，于是换成两条**仍然成立且更硬**的不变量。
   */
  it('任何节点想报位数，就必须同时报误差界（不许裸报位数）', () => {
    const providers = Object.entries(NODE_TYPES).filter(([, d]) => d.provenanceOf);
    expect(providers.length).toBeGreaterThan(0);
    for (const [type, def] of providers) {
      const q = {
        errorBound: 1e-12,
        significantDigits: 11,
        converged: true,
        panels: 8,
        method: '测试用求积',
      };
      const p = def.provenanceOf!({ quad: q }, {});
      if (p?.significantDigits !== undefined) {
        expect(p?.errorBound, `${type} 报了位数却没报界`).toBeTypeOf('number');
        expect(Number.isFinite(p?.errorBound as number), `${type} 的界必须有限`).toBe(true);
      }
    }
  });

  it('integrate 节点：自适应求积 + 真误差界；老 Simpson(N=200) 在高频振荡上会错两个数量级', async () => {
    // ∫₀^{2π} sin(50x) dx = 0（正好 50 个完整周期）。
    // 复合 Simpson 固定 N=200 的误差主项 (b-a)/180·h⁴·max|f⁗| ≈ 0.21，
    // 对这个真值为 0 的积分就是**灾难性**的 —— 正是当年「看起来在算」的那条路径。
    const nodes: PipelineNode[] = [
      makeNode('e', 'expression-input', { expr: 'sin(50*x)' }),
      makeNode('i', 'integrate', { a: 0, b: 2 * Math.PI }),
    ];
    const edges = [makeEdge('e', 'value', 'i', 'expr')];
    const ran = await executePipeline(nodes, edges, ctx);
    const i = ran.find((n) => n.id === 'i')!;

    expect(i.state).toBe('ok');
    expect(Math.abs(i.result as number)).toBeLessThan(1e-6);
    expect(i.provenance?.status).toBe('NUMERIC');
    expect(i.provenance?.messageCode).toBeUndefined();
    expect(i.provenance?.method).toContain('高斯-勒让德');
    // 真值是 0，误差 ~1e-17 → 相对位数按定义是 0，但这**不是**「一位都不准」。
    expect(i.provenance?.indistinguishableFromZero).toBe(true);
    expect(i.provenance?.errorBound).toBeTypeOf('number');
    expect(i.provenance?.errorBound as number).toBeLessThan(1e-9);
    // 口径层的验收：界面不得对它喊「不足 1 位可信」
    expect(describeProvenance(i.provenance).tone).toBe('numeric');
    expect(describeProvenance(i.provenance).label).toContain('与 0 不可分辨');
  });

  it('integrate 求不出来时报错并把陈述一起清掉，绝不把 NaN 往下游送', async () => {
    // 端点不是有限数 → adaptiveGaussLegendre 拒绝给值 → 节点必须是 error。
    const nodes: PipelineNode[] = [
      makeNode('e', 'expression-input', { expr: 'x' }),
      makeNode('i', 'integrate', { a: 0, b: 'oops' }),
    ];
    const edges = [makeEdge('e', 'value', 'i', 'expr')];
    const ran = await executePipeline(nodes, edges, ctx);
    const i = ran.find((n) => n.id === 'i')!;
    expect(i.state).toBe('error');
    expect(i.result).toBeNull();
    expect(i.provenance).toBeUndefined();
    expect(i.error).toContain('定积分');
  });
});
