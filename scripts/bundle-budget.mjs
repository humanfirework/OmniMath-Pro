#!/usr/bin/env node
/**
 * OmniMath Pro — 包体预算门禁
 *
 * 两个数字最重要：
 *   1. 首屏 JS（out/index.html 里 <script src> 引到的 JS，gzip）——
 *      直接决定冷启动；P1/P2 任何改动都不允许它明显上涨。
 *   2. 全量 JS（out 下所有 .js，gzip）——决定安装包与 Tauri 体积。
 *
 * 预算以 `scripts/budget-baseline.json` 为基线，按比例比较；
 * 新增的懒加载 chunk 只影响全量预算，不影响首屏预算。
 *
 * 用法：node scripts/bundle-budget.mjs
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve, relative, extname } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = process.cwd();
const OUT = resolve(ROOT, 'out');
const BASELINE_PATH = resolve(ROOT, 'scripts/budget-baseline.json');

if (!existsSync(OUT)) {
  console.error('[bundle-budget] 未找到 out/，请先运行 npm run build');
  process.exit(1);
}

const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
const kb = (bytes) => Number((bytes / 1024).toFixed(1));
const gz = (buffer) => gzipSync(buffer, { level: 9 }).length;

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

const allFiles = walk(OUT);

/** out/index.html 的 <script src> 列表（= 首屏必须下载的 JS）。 */
const html = readFileSync(join(OUT, 'index.html'), 'utf8');
const initialSrcs = new Set();
for (const match of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
  const src = match[1].replace(/^\//, '');
  initialSrcs.add(join(OUT, src));
}

let initialRaw = 0;
let initialGzip = 0;
const missing = [];
for (const file of initialSrcs) {
  if (!existsSync(file)) {
    missing.push(relative(OUT, file));
    continue;
  }
  const buffer = readFileSync(file);
  initialRaw += buffer.length;
  initialGzip += gz(buffer);
}

const jsFiles = allFiles.filter((file) => extname(file) === '.js');
let totalRaw = 0;
let totalGzip = 0;
for (const file of jsFiles) {
  const buffer = readFileSync(file);
  totalRaw += buffer.length;
  totalGzip += gz(buffer);
}

const outSize = allFiles.reduce((sum, file) => sum + statSync(file).size, 0);

const rows = [
  {
    label: '首屏 JS',
    rawKB: initialRaw / 1024,
    gzipKB: initialGzip / 1024,
    budgetKB: baseline.initialJsGzipKB * baseline.maxInitialGzipRatio,
    unit: 'gzip',
  },
  {
    label: '全量 JS',
    rawKB: totalRaw / 1024,
    gzipKB: totalGzip / 1024,
    budgetKB: baseline.totalJsGzipKB * baseline.maxTotalGzipRatio,
    unit: 'gzip',
  },
  {
    label: 'out 目录',
    rawKB: outSize / 1024,
    gzipKB: null,
    budgetKB: baseline.outSizeKB * baseline.maxOutSizeRatio,
    unit: 'raw',
  },
];

console.log('[bundle-budget] 基线：', baseline.measuredAt ?? '(未标注)');
console.log(
  `  ${'项目'.padEnd(10)} ${'raw(KB)'.padStart(10)} ${'gzip(KB)'.padStart(10)} ${'预算(KB)'.padStart(10)}  状态`,
);
let failed = false;
for (const row of rows) {
  const current = row.unit === 'gzip' ? row.gzipKB : row.rawKB;
  const over = current > row.budgetKB;
  if (over) failed = true;
  console.log(
    `  ${row.label.padEnd(10)} ${row.rawKB.toFixed(1).padStart(10)} ${(row.gzipKB === null ? '-' : row.gzipKB.toFixed(1)).padStart(10)} ${row.budgetKB.toFixed(1).padStart(10)}  ${over ? '✗ 超预算' : '✓'}`,
  );
}

if (missing.length > 0) {
  console.error(`\n[bundle-budget] index.html 引用的脚本缺失：${missing.join(', ')}`);
  failed = true;
}

if (failed) {
  console.error(
    '\n[bundle-budget] 失败：包体超出预算。请检查是否有新的首屏静态 import（尤其 mathjs / 大型依赖），或说明理由后调整 scripts/budget-baseline.json。',
  );
  process.exit(1);
} else {
  console.log(
    `\n[bundle-budget] 通过：首屏 ${kb(initialGzip)}KB gzip / 全量 ${kb(totalGzip)}KB gzip / out ${kb(outSize)}KB`,
  );
}
