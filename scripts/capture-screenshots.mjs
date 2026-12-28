/**
 * README 截图采集脚本（Playwright + 本机 Edge，无需额外下载浏览器）
 *
 * 先 `npm run build`，再 `node scripts/capture-screenshots.mjs`。
 * 用途：把当前版本的真实运行画面截到 assets/screenshots/，供 README 三语版本引用。
 * 截图统一为浅色纸面主题、1600×1000 视口、1.5× 像素密度（2400×1500）。
 */
import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'out');
const outDir = join(root, 'assets', 'screenshots');
const PORT = 4173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.webm': 'video/webm',
  '.task': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
};

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    let file = normalize(join(dist, url));
    if (!file.startsWith(dist)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (statSync(file).isDirectory()) file = join(file, 'index.html');
    } catch {
      /* 404 below */
    }
    if (!existsSync(file)) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

async function main() {
  if (!existsSync(join(dist, 'index.html'))) {
    throw new Error('out/index.html 不存在，请先运行 npm run build');
  }
  mkdirSync(outDir, { recursive: true });
  const server = await serve();
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1.5,
    colorScheme: 'light',
    locale: 'zh-CN',
  });
  const page = await context.newPage();
  // 首次启动默认深色；README 用「纸感」浅色主题，所以预置主题偏好（与界面里点「切换主题」等价）
  await context.addInitScript(() => {
    try {
      localStorage.setItem('omnimath-pro-v2', JSON.stringify({ theme: 'light' }));
    } catch {
      /* ignore */
    }
  });
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error: ${m.text().slice(0, 200)}`);
  });

  const shot = async (name) => {
    const file = join(outDir, name);
    mkdirSync(dirname(file), { recursive: true });
    await page.screenshot({ path: file });
    console.log(`  ✓ ${name}`);
  };
  const tool = async (label) => {
    await page.locator('.omni-seg button', { hasText: new RegExp(`^${label}$`) }).first().click();
    await page.waitForTimeout(900);
  };

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

  // 1) 启动画面（曼陀罗 WebM 播放中）
  await page.waitForTimeout(1900);
  await shot('studio/splash-light.png');
  await page.waitForSelector('.omni-splash', { state: 'detached', timeout: 12000 });

  // 2) 工作台：首次启动自带的「入门.omni」示例草稿（矩阵、求解、积分 + sin(x) 曲线）
  await page.waitForTimeout(1800);
  await shot('studio/workbench-light.png');

  // 3) 起始页（空画布）：新建一张工作表
  await page.locator('header button[title="新建工作表"], header button[aria-label="新建工作表"]').first().click();
  await page.waitForSelector('.omni-start');
  await page.waitForTimeout(700);
  await shot('studio/start-light.png');

  // 4) 载入「微积分初探」示例文档，看草稿与 2D 曲线
  await page.locator('.omni-start-doc', { hasText: '微积分初探' }).click();
  await page.waitForTimeout(2200);

  // 4) 2D 绘图：再接一行 tan(x)，看渐近线断笔
  const editor = page.locator('.omni-line-editor').last();
  await editor.click();
  await page.keyboard.type('tan(x)', { delay: 25 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1600);
  await shot('features/plot2d.png');

  // 5) 3D 曲面：3D 页起始页点例子 plot3d(sin(x) * cos(y))
  await tool('3D');
  await page.locator('.omni-start-item', { hasText: 'plot3d(sin(x) * cos(y))' }).click();
  await page.waitForTimeout(3200);
  await shot('features/plot3d.png');

  // 6) 求解器：默认方程就是 x² − 5x + 6 = 0，直接点「求解」
  await tool('求解');
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /^求解$/ }).last().click();
  await page.waitForTimeout(1800);
  await shot('features/solver.png');

  // 7) 矩阵实验室：随机 → 行列式 / 逆矩阵 / 秩 / 特征值
  await tool('矩阵');
  await page.locator('button', { hasText: /^随机$/ }).first().click();
  await page.waitForTimeout(300);
  for (const op of ['行列式', '逆矩阵', '秩', '特征值']) {
    await page.locator('button', { hasText: new RegExp(`^${op}$`) }).first().click();
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(500);
  await shot('features/linear-algebra.png');

  // 8) 统计：示例数据 → 描述统计；再切「概率分布」
  await tool('统计');
  await page.locator('button', { hasText: '示例数据' }).first().click();
  await page.waitForTimeout(300);
  await page.locator('[role="menuitem"]', { hasText: '身高数据' }).first().click();
  await page.waitForTimeout(4600); // 等「已载入」提示自动消失，截图不被遮挡
  // 载入示例后页面可能被滚动过，截图前把所有滚动区拉回顶部
  await page.evaluate(() => {
    document.querySelectorAll('[data-radix-scroll-area-viewport]').forEach((el) => el.scrollTo({ top: 0 }));
  });
  await page.waitForTimeout(300);
  await shot('features/stats.png');
  await page.locator('button:visible', { hasText: '概率分布' }).first().click();
  await page.waitForTimeout(1400);
  await shot('features/distribution.png');

  // 9) 白板：用默认画笔随手画一条正弦波（否则 README 里是一张空白板）
  await tool('白板');
  await page.waitForTimeout(1400);
  const board = await page.locator('[data-ink-surface]').first().boundingBox();
  if (board) {
    const pts = Array.from({ length: 61 }, (_, i) => {
      const t = i / 60;
      return [board.x + board.width * (0.22 + 0.56 * t), board.y + board.height * (0.54 - Math.sin(t * Math.PI * 2) * 0.17)];
    });
    await page.mouse.move(pts[0][0], pts[0][1]);
    await page.mouse.down();
    for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 2 });
    await page.mouse.up();
    await page.waitForTimeout(400);
  }
  await shot('features/whiteboard.png');

  // 10) 深色主题（回到 2D 绘图页）
  await tool('绘图');
  await page.waitForTimeout(1200);
  await page.locator('header button[aria-label="切换主题"], header button[title="切换主题"]').first().click();
  await page.waitForTimeout(900);
  await shot('studio/workbench-dark.png');

  await browser.close();
  server.close();

  if (problems.length) {
    console.log('\n运行期间捕获到的问题：');
    for (const p of [...new Set(problems)].slice(0, 20)) console.log('  -', p);
  } else {
    console.log('\n运行期间无 console.error / pageerror。');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});