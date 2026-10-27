/**
 * 静态守卫：桌面应用不得从远端加载**可执行代码**。
 *
 * 背景：`getPoseLandmarker` 曾有一条「本地 import 失败 → 从 jsdelivr import ESM」
 * 的兜底。本应用带有文件写权限，那条路径等于把「谁能在这台机器上执行代码」
 * 交给 CDN / DNS / 上游包；而离线时它又必然失败，属于既不安全也不可用的兜底。
 * 现在已改为只从随包依赖加载，wasm/模型经 `scripts/fetch-vision-assets.mjs`
 * 本地化（wasm 同样是可执行代码，所以也要本地）。
 *
 * 这条用例是**回归锁**：以后任何人再把远端代码/wasm 地址写进 src/ 就会失败。
 * 字体数据这类非代码的远端拉取不在本锁范围内（另见报告 §24 的 troika 条目）。
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '../../');

/** 递归列出 src 下的 .ts/.tsx（跳过测试与快照）。 */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      out.push(...sources(p));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|bench)\.(ts|tsx)$/.test(name) && !name.includes('.snap')) {
      out.push(p);
    }
  }
  return out;
}

describe('不允许从远端加载可执行代码', () => {
  const offenders: string[] = [];
  const files = sources(SRC);

  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    const rel = f.replace(SRC + '/', '');
    // 注释里提到 CDN 是允许的（解释「为什么不用它」），所以只看非注释行。
    const code = text
      .split('\n')
      .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
      .join('\n');

    if (/import\s*\(\s*['"`]https?:/.test(code)) {
      offenders.push(`${rel}: 远端动态 import`);
    }
    if (/from\s+['"`]https?:/.test(code)) {
      offenders.push(`${rel}: 从 URL 静态 import`);
    }
    // wasm / 模型这类「可执行代码或二进制」必须是本地路径。
    const remoteData = code.match(/https?:\/\/[^\s'"`)]+?\.(?:wasm|task|binary)/g);
    if (remoteData) {
      offenders.push(`${rel}: 远端 wasm/模型 ${remoteData[0].slice(0, 60)}`);
    }
  }

  it(`src/ 下 ${files.length} 个源文件里没有远端可执行代码地址`, () => {
    expect(offenders).toEqual([]);
  });

  it('tasks-vision 是声明依赖，而不是被动带进来的 phantom dependency', async () => {
    // 若只靠 node_modules 里碰巧存在，`npm ci` 之后图像转函数会安静消失。
    const pkg = JSON.parse(readFileSync(resolve(SRC, '../package.json'), 'utf8'));
    expect(pkg.dependencies?.['@mediapipe/tasks-vision']).toBeTruthy();
    // 同一个包不得同时在 dependencies 与 optionalDependencies/devDependencies 里出现：
    // 两处版本范围可以互相矛盾，而 optional 的语义是"装不上也不报错" ——
    // 对一个运行时必需的可执行模块来说，那等于允许一次静默的降级安装。
    for (const field of ['optionalDependencies', 'devDependencies'] as const) {
      expect(pkg[field]?.['@mediapipe/tasks-vision'], `tasks-vision 也被声明在 ${field}`).toBeUndefined();
    }
    // 声明的范围必须真的覆盖装上的版本，否则 CI 与本机会解析出不同的代码。
    const installed = JSON.parse(
      readFileSync(join(process.cwd(), 'node_modules/@mediapipe/tasks-vision/package.json'), 'utf8'),
    ) as { version: string };
    expect(installed.version, `已装 ${installed.version} 与声明不一致`).toBe(
      pkg.dependencies['@mediapipe/tasks-vision'].replace(/^\^/, ''),
    );
  });
});
