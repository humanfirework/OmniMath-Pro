import { expect, test } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** 在构建产物里定位 Worker chunk（`omnimath-kernel.<hash>.js`）。 */
function findKernelWorkerChunk(): string | null {
  const dir = resolve(process.cwd(), 'out/_next/static/chunks');
  const file = readdirSync(dir).find((name) => /^omnimath-kernel\..*\.js$/.test(name));
  return file ? `/_next/static/chunks/${file}` : null;
}

/**
 * 静态产物冒烟：只验证「打包后的应用能起来」这一件事。
 *
 * 刻意不做视觉断言/选择器断言：P1 不碰 UI，任何依赖具体 DOM 结构的
 * 断言都会在下一次 UI 重构时变成噪音。这里只保证：
 *   1. HTML 能加载、标题正确（静态导出路由没坏）；
 *   2. React 真的挂载了（body 有可见文本）；
 *   3. 首屏没有未捕获异常（Worker / 动态 import 没把页面打崩）。
 */
test('工作台首屏可加载且无未捕获异常', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveTitle(/OmniMath/);
  await page.waitForFunction(() => document.body.innerText.trim().length > 40, undefined, {
    timeout: 30_000,
  });
  await expect(page.locator('body')).toBeVisible();

  expect(pageErrors).toEqual([]);
});

test('深链 ?view=whiteboard 可直达白板', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/?view=whiteboard', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.innerText.trim().length > 20, undefined, {
    timeout: 30_000,
  });

  expect(pageErrors).toEqual([]);
});

test('内核 Worker 在静态导出产物中可启动并返回结果', async ({ page }) => {
  const workerUrl = findKernelWorkerChunk();
  expect(workerUrl).not.toBeNull();
  if (!workerUrl) throw new Error('未找到 omnimath-kernel.*.js，请先 npm run build');

  await page.goto('/', { waitUntil: 'domcontentloaded' });

  const result = await page.evaluate(
    (url) =>
      new Promise<Record<string, unknown>>((resolvePromise) => {
        const timer = setTimeout(() => resolvePromise({ error: 'worker timeout' }), 15_000);
        try {
          const worker = new Worker(url);
          worker.onerror = (event) => {
            clearTimeout(timer);
            resolvePromise({ error: event.message || 'worker error' });
          };
          worker.onmessage = (event) => {
            const data = event.data as { type?: string; result?: Record<string, unknown> };
            if (data?.type === 'ready') {
              worker.postMessage({
                type: 'invoke',
                id: 'e2e-det',
                capability: 'linalg.det',
                input: { matrix: [[1, 2], [3, 4]] },
              });
              return;
            }
            if (data?.type === 'result') {
              clearTimeout(timer);
              worker.terminate();
              resolvePromise(data.result ?? { error: 'empty result' });
            }
          };
        } catch (error) {
          clearTimeout(timer);
          resolvePromise({ error: String(error) });
        }
      }),
    workerUrl,
  );

  expect(result.error).toBeUndefined();
  expect(result.ok).toBe(true);
  expect((result.value as { kind?: string; value?: number })?.kind).toBe('number');
  expect((result.value as { value?: number })?.value).toBe(-2);
  expect((result.meta as { engine?: string })?.engine).toBe('worker');
});
