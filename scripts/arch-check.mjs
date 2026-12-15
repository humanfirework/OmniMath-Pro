#!/usr/bin/env node
/**
 * OmniMath Pro — 架构依赖检查（arch-check）
 *
 * 为什么要这个脚本：P1 引入 `src/kernel` 之后，最容易被破坏的不是功能，
 * 而是「依赖方向」——只要有人在主线程 import 了 mathjs，首屏包体就会
 * 悄悄回退到 6MB 级别。这个脚本把四条边界固化成可执行门禁：
 *
 *   1. mathjs 白名单：只有历史遗留文件与新内核的 engines/worker 可以 import；
 *   2. lib 不得反向依赖 components（历史 2 处已知违规在白名单里）；
 *   3. kernel 必须与 React / Next / store 无关（纯计算层）；
 *   4. kernel 的「主线程安全入口」不得静态触达 mathjs 实现
 *      （`src/kernel/index.ts` 及其依赖链不能 import engines/ 与具体能力）。
 *
 * 用法：node scripts/arch-check.mjs [--json]
 * 退出码：0 = 通过，1 = 有违规。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const ROOT = process.cwd();
const BASELINE_PATH = resolve(ROOT, 'scripts/arch-baseline.json');
const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];
const SKIP_DIRS = new Set(['node_modules', '.next', 'out', '.git', 'coverage', '.e2e-out']);

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, files);
    else if (SOURCE_EXTENSIONS.some((ext) => entry.endsWith(ext))) files.push(full);
  }
  return files;
}

function toPosix(path) {
  return path.split(sep).join('/');
}

function rel(path) {
  return toPosix(relative(ROOT, path));
}

/** 提取文件里的所有模块说明符（静态 import / re-export / 动态 import / require）。 */
function extractSpecifiers(source) {
  const specs = new Set();
  const patterns = [
    /\bimport\s+[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bexport\s+[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(source)) !== null) specs.add(match[1]);
  }
  return [...specs];
}

/** 静态 import（不含 `import()`）——用于判断是否会进入首屏静态依赖图。 */
function extractStaticSpecifiers(source) {
  const specs = new Set();
  const patterns = [
    /\bimport\s+[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bexport\s+[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(source)) !== null) specs.add(match[1]);
  }
  return [...specs];
}

function resolveSpecifier(fromFile, spec) {
  if (spec.startsWith('@/')) {
    return resolve(ROOT, 'src', spec.slice(2));
  }
  if (spec.startsWith('.')) {
    return resolve(dirname(fromFile), spec);
  }
  return null;
}

function matchesPattern(path, patterns) {
  return patterns.some((pattern) => {
    if (pattern.endsWith('*')) return path.startsWith(pattern.slice(0, -1));
    if (pattern.includes('*')) {
      const regex = new RegExp(
        `^${pattern
          .split('*')
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('.*')}$`,
      );
      return regex.test(path);
    }
    return path === pattern;
  });
}

const violations = [];
function addViolation(rule, file, message, detail) {
  violations.push({ rule, file, message, detail });
}

const files = walk(resolve(ROOT, 'src'));

for (const file of files) {
  const fileRel = rel(file);
  const source = readFileSync(file, 'utf8');
  const allSpecs = extractSpecifiers(source);
  const staticSpecs = extractStaticSpecifiers(source);

  for (const spec of allSpecs) {
    // ── 规则 1：mathjs 白名单 ──────────────────────────────────
    if (spec === 'mathjs' || spec.startsWith('mathjs/')) {
      if (!matchesPattern(fileRel, baseline.mathjsAllowlist)) {
        addViolation(
          'mathjs-allowlist',
          fileRel,
          `非法 import mathjs（${spec}）`,
          'mathjs 只能出现在 src/lib/engine/**、src/kernel/engines/**、src/kernel/worker/** 与基线白名单文件；新代码请走内核能力。',
        );
      }
    }

    const target = resolveSpecifier(file, spec);
    const targetRel = target ? rel(target) : null;

    // ── 规则 2：lib 不得依赖 components ────────────────────────
    if (
      fileRel.startsWith('src/lib/') &&
      taskTargetsComponents(spec, targetRel) &&
      !matchesPattern(fileRel, baseline.libToComponentsAllowlist)
    ) {
      addViolation(
        'lib-to-components',
        fileRel,
        `src/lib 反向 import 组件层（${spec}）`,
        '纯逻辑层不能依赖 React 组件；把共享逻辑下沉到 src/lib。',
      );
    }

    // ── 规则 3：kernel 与 UI / 状态层无关 ──────────────────────
    if (fileRel.startsWith('src/kernel/')) {
      const forbidden = baseline.kernelForbiddenSpecifiers.find(
        (prefix) => spec === prefix || spec.startsWith(prefix),
      );
      if (forbidden) {
        addViolation(
          'kernel-purity',
          fileRel,
          `kernel 依赖了禁止的模块（${spec}）`,
          `内核必须保持纯计算：禁止 ${baseline.kernelForbiddenSpecifiers.join(' / ')}。`,
        );
      }
      // kernel 只能通过具体模块引用旧引擎，不能 import 索引（避免循环）。
      if (targetRel === 'src/lib/engine/index.ts' || targetRel === 'src/lib/engine') {
        addViolation(
          'kernel-engine-index',
          fileRel,
          'kernel 不得 import @/lib/engine 索引',
          '请直接 import 具体模块（例如 @/lib/engine/evaluator），否则会与 facade 形成循环依赖。',
        );
      }
    }

    // ── 规则 4：主线程安全入口不得静态触达 mathjs 实现 ─────────
    if (isKernelCoreFile(fileRel)) {
      if (
        targetRel &&
        baseline.kernelCoreForbiddenTargets.some((prefix) => targetRel.startsWith(prefix))
      ) {
        addViolation(
          'kernel-core-static',
          fileRel,
          `主线程安全内核入口静态依赖了实现层（${spec}）`,
          '能力实现只能被 Worker 或 kernel-client 动态 import，否则 mathjs 会进入首屏包体。',
        );
      }
    }

    // ── 规则 5：kernel-client 只能动态加载能力实现 ──────────────
    if (fileRel.startsWith('src/kernel-client/') && targetRel) {
      const isCapabilityImpl =
        targetRel.startsWith('src/kernel/capabilities/index') ||
        targetRel.startsWith('src/kernel/capabilities/core/') ||
        targetRel.startsWith('src/kernel/capabilities/plot/') ||
        targetRel.startsWith('src/kernel/capabilities/linalg/') ||
        targetRel.startsWith('src/kernel/engines/');
      if (isCapabilityImpl && staticSpecs.includes(spec)) {
        addViolation(
          'kernel-client-static-impl',
          fileRel,
          `kernel-client 静态 import 了能力实现（${spec}）`,
          '必须使用 import() 动态加载，保证 mathjs 不进入首屏。',
        );
      }
    }
  }
}

function taskTargetsComponents(spec, targetRel) {
  if (spec.startsWith('@/components')) return true;
  if (!targetRel) return false;
  return targetRel.startsWith('src/components/');
}

function isKernelCoreFile(fileRel) {
  if (!fileRel.startsWith('src/kernel/')) return false;
  if (fileRel.startsWith('src/kernel/engines/')) return false;
  if (fileRel.startsWith('src/kernel/worker/')) return false;
  if (fileRel.startsWith('src/kernel/capabilities/core/')) return false;
  if (fileRel.startsWith('src/kernel/capabilities/plot/')) return false;
  if (fileRel.startsWith('src/kernel/capabilities/linalg/')) return false;
  // 能力聚合入口本身就是实现层的一部分（只被 Worker / 动态 import 引用）。
  if (fileRel === 'src/kernel/capabilities/index.ts') return false;
  if (fileRel.includes('.test.')) return false;
  return true;
}

const asJson = process.argv.includes('--json');
if (asJson) {
  console.log(JSON.stringify({ ok: violations.length === 0, violations }, null, 2));
} else if (violations.length === 0) {
  console.log(`[arch-check] 通过：扫描 ${files.length} 个文件，未发现依赖方向违规。`);
  console.log(
    `[arch-check] 白名单：mathjs ${baseline.mathjsAllowlist.length} 项 / lib→components ${baseline.libToComponentsAllowlist.length} 项`,
  );
} else {
  console.error(`[arch-check] 失败：发现 ${violations.length} 处违规\n`);
  for (const v of violations) {
    console.error(`  • [${v.rule}] ${v.file}\n    ${v.message}\n    ${v.detail}\n`);
  }
  process.exitCode = 1;
}
