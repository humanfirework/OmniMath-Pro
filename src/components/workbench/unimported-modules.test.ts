/**
 * 「没有任何人引用的模块」回归锁。
 *
 * 起因（§39）：查蓝图曲线输出去向时，用模块图扫了一遍 `src/`，
 * 216 个非测试模块里恰好只有 1 个**没有任何非测试文件 import 它** ——
 * `plots/CurveSetCorrection.tsx`（图像提取曲线的「人工修正候选/重新拟合」面板）。
 * 它不是写得不好，是**整条入口在 V0.1.3(4cf8eda) 删掉蓝图→2D 画布桥接时变成了孤儿**：
 * 它读的 `candidates` / `originalPolylines` 现在根本不会随结果送到任何界面。
 *
 * 这类东西对用户的观感就是「软件很乱、功能找不到」，而它恰恰最难靠阅读发现：
 * 文件编译通过、类型正确、lint 全绿，只有「没人引用」这一个事实证明它是死的。
 * 所以做成可执行判据，而不是靠人记得去查。
 *
 * 双向 ratchet（与 `HIDDEN_KNOB_ALLOWLIST` 同一套做法）：
 *   - 新出现一个无人引用的模块 → 红；
 *   - 名单里的项被接上了（或删除了）→ 那条变陈旧 → 也红，逼你把它从名单里拿走。
 *
 * 判据只看**模块图**（静态 import / export-from / `import()` / `new URL()`），
 * 不做「符号名在别处出现过」这种弱匹配 —— 注释里提一句就把它算成活的，
 * 那正是本次要抓的那种假象。
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, posix } from 'node:path';

const ROOT = 'src';

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(p);
  }
  return out;
}

/** 把 Windows 路径变成 posix 模块键，并去掉扩展名。 */
function modKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/\.tsx?$/, '');
}

const SPEC_RE =
  /(?:import|export)[\s\S]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]|new\s+URL\(\s*['"]([^'"]+)['"]/g;

function specifiersOf(text: string): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  SPEC_RE.lastIndex = 0;
  while ((m = SPEC_RE.exec(text))) {
    const s = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (s) out.push(s);
  }
  return out;
}

/** 一个模块可被引用的键：自身、以及目录形式下的 index。 */
function keysOf(key: string): string[] {
  const k = key.replace(/\/index$/, '');
  return [k, `${k}/index`];
}

const ALL = walk(ROOT).map((f) => ({ file: f, key: modKey(f), text: readFileSync(f, 'utf8') }));
// 注意：key 已经**去掉扩展名**（modKey 做的），所以这里的正则结尾不能带 `\.tsx?$` ——
// 我第一版写成 `/\.(test|bench)\.tsx?$/`，于是所有 *.test.ts 都被当成源文件，
// 孤儿名单从 1 个暴涨到几十个。判据本身出错时它报的是"一堆新问题"，而不是"我坏了"。
const isTestish = (key: string) => /\.(test|bench)$/.test(key) || key.includes('/__tests__/');
/** 环境声明（`*.d.ts`）天生就该无人 import，不属于本判据的范畴。 */
const isAmbient = (key: string) => /\.d$/.test(key);

/**
 * 入口文件不该被算成「无人引用」：路由页由 Next 装载，
 * `src/app/**` 与 `src/pages/**` 整棵树都是入口性质的。
 */
const isEntry = (key: string) => /^src\/(app|pages)\//.test(key);

describe('模块图：不允许新增「没有任何非测试文件引用」的模块', () => {
  const sources = ALL.filter((m) => !isTestish(m.key) && !isAmbient(m.key));
  // 测试文件也在内：它们能证明「至少有人用过」，但**不**足以证明功能可达
  const importers = new Map<string, { nonTest: string[]; test: string[] }>();
  for (const m of ALL) {
    for (const spec of specifiersOf(m.text)) {
      let base: string | null = null;
      if (spec.startsWith('@/')) base = posix.join(ROOT, spec.slice(2));
      else if (spec.startsWith('.')) base = normalize(posix.join(posix.dirname(m.key), spec)).replace(/\\/g, '/');
      if (!base) continue;
      const target = ALL.find((c) => keysOf(c.key).includes(base!));
      if (!target) continue; // 指向 node_modules / 资源文件，与本次判据无关
      const rec = importers.get(target.key) ?? { nonTest: [], test: [] };
      (isTestish(m.key) ? rec.test : rec.nonTest).push(m.key);
      importers.set(target.key, rec);
    }
  }

  const unimported = sources.filter((m) => !isEntry(m.key) && !(importers.get(m.key)?.nonTest.length ?? 0));

  /**
   * 现存名单（每项一条**具体理由**，不是「先收着」）：
   *  - `CurveSetCorrection`：图像提取曲线的「切换候选/重新拟合」面板。
   *    它编译通过、类型正确、lint 全绿，只是**没有任何界面能打开它** ——
   *    V0.1.3 删掉蓝图→2D 画布桥接后，它读的 `candidates`/`originalPolylines` 不再随结果送达。
   *    保留是因为「接回来还是删掉」是产品决策（作者定），不是因为不敢动。
   *  - `ui/card.tsx`：shadcn 生成的卡片原语，全项目 0 个 import
   *    （`grep` 到的 28 处 "card" 全是 `bg-card` 这类 CSS 类名 —— 这正是本判据
   *     只看模块图、不看符号名字符串的原因）。删它安全，但它属于第三方模板，
   *     先钉住而不是顺手清掉。
   *  - `LinearAlgebraWorkbench.tsx`：全窗口版线性代数工作台（7 个标签 + 固定
   *    320px 网格）。V0.2.1 起工作室矩阵实验室的「完整工作台」入口改成跳转
   *    /classic/ —— 它被塞进工作室右侧 500 多像素时标签叠成一团、KaTeX 预览被截断。
   *    经典工作台里的 LinearAlgebraPanel 有同样的分解/方程组/向量功能，所以能力没丢；
   *    这个文件暂时无人 import，接回或删除留作产品决策。
   */
  const KNOWN_UNIMPORTED = [
    'src/components/workbench/plots/CurveSetCorrection.tsx',
    'src/components/ui/card.tsx',
    'src/components/workbench/panels/LinearAlgebraWorkbench.tsx',
  ];

  it('扫描本身要有效（模块数与名单长度都是信号）', () => {
    // 目录遍历一旦失效，unimported 会「恰好」等于名单而全绿 —— 先把地板钉住
    expect(sources.length).toBeGreaterThan(150);
    expect(unimported.length).toBeLessThanOrEqual(KNOWN_UNIMPORTED.length);
  });

  it('不得新增无人引用的模块，名单也不得留陈旧项', () => {
    const keys = unimported.map((m) => m.file.replace(/\\/g, '/'));
    const newly = keys.filter((k) => !KNOWN_UNIMPORTED.includes(k));
    expect(newly, `新增的孤儿模块：${newly.join(', ')}`).toEqual([]);
    const stale = KNOWN_UNIMPORTED.filter((k) => !keys.includes(k));
    expect(stale, `这些模块已被接上或删除，请从 KNOWN_UNIMPORTED 移除：${stale.join(', ')}`).toEqual([]);
  });

  it('孤儿模块必须真的没有引用（防止判据自己出错）', () => {
    // 反向自检：名单里的文件确实既无非测试引用、也无动态引用痕迹。
    // 如果哪天有人用 `React.lazy(() => import(...))` 之外的方式装载它，
    // 上面两条会因为扫描到而变红；这条则是抓「扫描误判它为孤儿」的情况。
    for (const k of KNOWN_UNIMPORTED) {
      const key = k.replace(/\\/g, '/').replace(/\.tsx?$/, '');
      const rec = importers.get(key);
      expect(rec?.nonTest ?? [], `${k} 其实有非测试引用者：${(rec?.nonTest ?? []).join(', ')}`).toEqual([]);
      expect(dirname(key), '孤儿名单只应包含具体文件').not.toBe(ROOT);
      expect(statSync(join(process.cwd(), k)).isFile(), `${k} 不存在`).toBe(true);
    }
  });

  it('图像曲线的「人工修正」所需字段现在确实到不了界面（把待办钉成事实）', () => {
    // CurveSetCorrection 读 candidates / originalPolylines；
    // 蓝图侧的 pushRunResults 目前不带这两个键 —— 这条测试就是那条缺口的现状锁：
    // 谁接好了（送到位）或者决定删了（字段不再存在），这条会红，逼着更新名单。
    const np = readFileSync(join(process.cwd(), 'src/components/workbench/nodes/NodePipeline.tsx'), 'utf8');
    // 取 pushRunResults 整个函数体。边界必须显式校验：
    // 一旦 `indexOf` 失配（重构、改注释），slice 会退化成空串，
    // 于是"没找到 candidates"这个结论会以**通过**的方式撒谎 —— 那是最坏的一种绿。
    const start = np.indexOf('const pushRunResults');
    expect(start, '找不到 pushRunResults，检测方式已失效').toBeGreaterThan(-1);
    const end = np.indexOf('const runPipeline', start);
    expect(end, '找不到 pushRunResults 的结束边界，检测方式已失效').toBeGreaterThan(start);
    const push = np.slice(start, end);
    expect(push.length, 'pushRunResults 函数体短得不正常，检测方式已失效').toBeGreaterThan(500);
    const carries = /candidates|originalPolylines/.test(push);
    expect(carries, 'pushRunResults 已开始转发 candidates/originalPolylines —— 请同时接回面板并从名单移除').toBe(false);
    // 该组件仍在读这两个字段（不是空壳），否则上面的断言毫无意义
    const cc = readFileSync(
      join(process.cwd(), 'src/components/workbench/plots/CurveSetCorrection.tsx'),
      'utf8',
    );
    expect(/candidates/.test(cc)).toBe(true);
  });
});
