#!/usr/bin/env node
/**
 * OmniMath Pro — 静态产物服务器（e2e / 基线测量用）
 *
 * `next build` 的 output: "export" 产物是纯静态文件，Tauri 里走 file://，
 * 浏览器里需要一个最小的静态服务器。这里只用 node 内置 http/fs，
 * 不引入额外依赖，保证 CI 与本地行为一致。
 *
 * 用法：node scripts/serve-out.mjs [--port 4173]
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const ROOT = resolve(process.cwd(), 'out');
const portArgIndex = process.argv.indexOf('--port');
const PORT = Number(
  portArgIndex > -1 ? process.argv[portArgIndex + 1] : process.env.PORT ?? 4173,
);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
};

if (!existsSync(ROOT)) {
  console.error('[serve-out] 未找到 out/，请先运行 npm run build');
  process.exit(1);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    // 目录穿越保护
    const target = normalize(join(ROOT, pathname));
    if (!target.startsWith(ROOT)) {
      res.writeHead(403).end('Forbidden');
      return;
    }

    let filePath = target;
    if (existsSync(filePath) && (await stat(filePath)).isDirectory()) {
      filePath = join(filePath, 'index.html');
    } else if (!existsSync(filePath) && existsSync(`${filePath}.html`)) {
      filePath = `${filePath}.html`;
    }

    if (!existsSync(filePath)) {
      const notFound = join(ROOT, '404.html');
      if (existsSync(notFound)) {
        res.writeHead(404, { 'content-type': MIME['.html'] });
        res.end(await readFile(notFound));
      } else {
        res.writeHead(404).end('Not Found');
      }
      return;
    }

    const body = await readFile(filePath);
    // 静态资源带 hash，可长缓存；HTML 必须每次校验，避免 e2e 命中旧页面。
    const isHtml = extname(filePath) === '.html';
    res.writeHead(200, {
      'content-type': MIME[extname(filePath)] ?? 'application/octet-stream',
      'cache-control': isHtml ? 'no-store' : 'public, max-age=31536000, immutable',
    });
    res.end(body);
  } catch (error) {
    res.writeHead(500).end(`Internal Error: ${error instanceof Error ? error.message : error}`);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[serve-out] http://127.0.0.1:${PORT} -> ${ROOT}`);
});
