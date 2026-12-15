#!/usr/bin/env node
/**
 * OmniMath Pro — 覆盖率门禁（棘轮）
 *
 * `vitest run --coverage` 生成 coverage/coverage-summary.json 后运行本脚本。
 * 阈值写在 scripts/coverage-baseline.json：基线是「当前实测值」，只允许
 * 往上抬，不允许悄悄下滑。P1/P2 拆文件时如果覆盖率被稀释，CI 会提醒。
 *
 * 用法：node scripts/coverage-check.mjs
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const SUMMARY = resolve(ROOT, 'coverage/coverage-summary.json');
const BASELINE_PATH = resolve(ROOT, 'scripts/coverage-baseline.json');

if (!existsSync(SUMMARY)) {
  console.error('[coverage-check] 未找到 coverage/coverage-summary.json，请先运行 npm run test:coverage');
  process.exit(1);
}

const summary = JSON.parse(readFileSync(SUMMARY, 'utf8'));
const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
const total = summary.total;

const metrics = ['lines', 'statements', 'functions', 'branches'];
let failed = false;

console.log('[coverage-check] 阈值（%）');
console.log(`  ${'指标'.padEnd(12)} ${'实测'.padStart(8)} ${'阈值'.padStart(8)}  状态`);
for (const metric of metrics) {
  const actual = total?.[metric]?.pct ?? 0;
  const threshold = baseline[metric] ?? 0;
  const over = actual + 1e-9 < threshold;
  if (over) failed = true;
  console.log(
    `  ${metric.padEnd(12)} ${actual.toFixed(2).padStart(8)} ${threshold.toFixed(2).padStart(8)}  ${over ? '✗ 低于阈值' : '✓'}`,
  );
}

if (failed) {
  console.error(
    '\n[coverage-check] 失败：覆盖率低于基线。请补测试，或在有明确理由时下调 scripts/coverage-baseline.json（需在 PR 说明）。',
  );
  process.exit(1);
}

console.log('\n[coverage-check] 通过。');
