import { defineConfig, devices } from '@playwright/test';

/**
 * OmniMath Pro — Playwright 冒烟配置
 *
 * 测的是「静态导出的真实产物」：先 npm run build，再由
 * scripts/serve-out.mjs 起一个纯静态服务器（与 Tauri 加载 out/ 的
 * 方式最接近），避免用 next dev 掩盖产物问题。
 */

const PORT = Number(process.env.E2E_PORT ?? 4173);

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]]
    : [['list']],
  outputDir: '.e2e-out',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1440, height: 900 },
    // 受限环境（无法下载 Playwright 浏览器）可用系统 Chrome 验证：
    //   PW_CHROME_PATH=/usr/bin/google-chrome npm run e2e
    launchOptions: process.env.PW_CHROME_PATH
      ? { executablePath: process.env.PW_CHROME_PATH }
      : undefined,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `node scripts/serve-out.mjs --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
