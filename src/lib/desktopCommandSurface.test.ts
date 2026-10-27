/**
 * 桌面命令面（§52）。
 *
 * `compute_advanced` 现在是 Rust 侧的**纯回显桩**，但它已经注册进 `invoke_handler`，
 * 而注释写着将来要 spawn python sidecar 执行符号/数值计算。
 * 那等于在应用里预先埋了一个任意执行落点：一旦实现，前端任何一处把用户或 AI 的
 * 文本递进去，就是"输入 → 子进程解释执行"。
 *
 * 所以这里钉三条，而不是等实现那天再想起来：
 *  1. 目前**没有任何 UI 路径**调用它（只有 tauri.ts 自己的定义）；
 *  2. 将来要接入时，必须显式改这两处（测试会红），并且必须先做参数校验/显式开关；
 *  3. 浏览器环境必须降级，不能在 web 里假装成功。
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

const SRC = join(process.cwd(), 'src');
const TAURI_WRAPPER = join(SRC, 'lib', 'tauri.ts');

describe('桌面命令 compute_advanced 的暴露面', () => {
  it('除 lib/tauri.ts 外无人引用它（接入 UI 前这条会红）', () => {
    const users = walk(SRC)
      .filter((f) => !/\.(test|bench)\.tsx?$/.test(f) && !f.includes('__tests__'))
      .filter((f) => f !== TAURI_WRAPPER)
      .filter((f) => /computeAdvanced|compute_advanced/.test(readFileSync(f, 'utf8')))
      .map((f) => f.replace(SRC, 'src').split(/[\/]/).join('/'));
    expect(
      users,
      `有人把回显桩接到了 UI 上，却没过参数校验/开关这道门：${users.join(', ')}`,
    ).toEqual([]);
  });

  it('wrapper 必须保留浏览器降级（web 里不许假装成功）', () => {
    const text = readFileSync(TAURI_WRAPPER, 'utf8');
    const body = text.slice(text.indexOf('export async function computeAdvanced'));
    expect(body).toContain('inTauri()');
    expect(body).toContain('web-fallback');
    expect(body.slice(0, 900), 'ok 不能默认 true').toContain('ok: false');
  });

  it('Rust 侧仍是无副作用桩（真接 sidecar 时要连同本判据一起改）', () => {
    const rs = readFileSync(join(process.cwd(), 'src-tauri', 'src', 'lib.rs'), 'utf8');
    const i = rs.indexOf('fn compute_advanced');
    expect(i).toBeGreaterThan(-1);
    const body = rs.slice(i, rs.indexOf('\n}', i) + 2);
    // 先剥行注释再扫。上一版直接扫原文，把注释里那句"后续将 spawn python-engine sidecar"
    // 当成了代码 —— 于是**一句计划**让判据变红。这是今天第三次栽在"用正则扫文本"上
    // （前两次是幽灵依赖解析与 import 抓取）。判据必须落在代码上，不落在散文上。
    const code = body
      .split('\n')
      .map((l) => l.replace(/\/\/.*$/, ''))
      .join('\n');
    expect(code, '桩里出现了进程/文件系统调用，必须先补校验与开关判据').not.toMatch(
      /Command::|std::process|process::|spawn|File::|fs::write/,
    );
    // 计划本身仍然要能查到：说明这个桩的意图就是执行外部引擎，
    // 上面那条"接到 UI 上就会红"的判据是这条线的门，不是装饰。
    expect(body).toContain('sidecar');
    expect(rs).toContain('compute_advanced,'); // 仍在 invoke_handler 里注册
  });

  it('能力面仍然是"只写不读"的窄集合（改动需显式评审）', () => {
    const caps = JSON.parse(
      readFileSync(join(process.cwd(), 'src-tauri', 'capabilities', 'default.json'), 'utf8'),
    ) as { permissions: unknown[]; windows: string[] };
    const flat = JSON.stringify(caps.permissions);
    expect(caps.windows, '新窗口会继承同一套权限，必须显式评审').toEqual(['main']);
    expect(flat).toContain('fs:allow-write-text-file');
    for (const forbidden of ['fs:allow-read', 'fs:allow-remove', 'shell', 'http', 'fs:allow-read-dir']) {
      expect(flat, `能力面里出现了 ${forbidden}`).not.toContain(forbidden);
    }
  });
});
