/**
 * OmniMath Pro — 品牌图标生成脚本
 *
 * 设计：一枚「函数花」——
 *   墨蓝圆角方片中，八瓣纸白花瓣沿玫瑰曲线放射；瓣间再嵌一轮浅色小瓣；
 *   花心是一点暖橙（原点）。远看是一朵花，近看是坐标系里的一朵玫瑰线。
 *   全矢量、无渐变、无阴影：16px 的浏览器标签页与 512px 的应用图标是同一朵花。
 *
 * 产出：
 *   public/icon.svg            应用图标（圆角方片，矢量主图）
 *   public/icon-mark.svg       单色花标（透明底，随文字颜色变化，用于界面）
 *   public/favicon.ico         16 / 32 / 48 多尺寸
 *   public/icon-192.png 等     PWA / 通用位图
 *   public/apple-touch-icon.png（180，不透明底）
 *   src-tauri/icons/*          npx tauri icon public/icon.svg -o src-tauri/icons
 *
 * 用法：node scripts/make-icons.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');

const INK = '#2B5A8C';
const PAPER = '#FAF9F6';
const BLUE_SOFT = '#7FA8D2';
const EMBER = '#C2673A';

const round = (n) => Math.round(n * 100) / 100;

/** 单片花瓣（沿 +x 轴，从 r0 到 tip，半宽 w 的叶形）。 */
function petalPath(r0, tip, w) {
  const c1 = round(r0 + (tip - r0) * 0.34);
  const c2 = round(tip - (tip - r0) * 0.3);
  return `M ${r0} 0 C ${c1} ${-w} ${c2} ${-w} ${tip} 0 C ${c2} ${w} ${c1} ${w} ${r0} 0 Z`;
}

/** 生成 n 瓣花环（居中于 (cx,cy)）。 */
function ring({ cx, cy, n, r0, tip, w, fill, opacity = 1, offset = 0 }) {
  const d = petalPath(r0, tip, w);
  const petals = Array.from({ length: n }, (_, i) => {
    const angle = offset + (360 / n) * i;
    return `<path d="${d}" transform="rotate(${round(angle)})"/>`;
  }).join('');
  return `<g transform="translate(${cx} ${cy})" fill="${fill}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ''}>${petals}</g>`;
}

/** 应用图标：墨蓝圆角方片 + 双层花 + 暖橙花心。512 坐标系。 */
export function tileSvg({ size = 512 } = {}) {
  const c = 256;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="${INK}"/>
  ${ring({ cx: c, cy: c, n: 8, r0: 66, tip: 200, w: 30, fill: PAPER, offset: 0 })}
  ${ring({ cx: c, cy: c, n: 8, r0: 48, tip: 122, w: 19, fill: BLUE_SOFT, offset: 22.5 })}
  <circle cx="${c}" cy="${c}" r="30" fill="${EMBER}"/>
  <circle cx="${c}" cy="${c}" r="11" fill="${PAPER}"/>
</svg>`;
}

/** 单色花标（透明底，currentColor）：用于顶栏 / 标题栏 / 起始页。 */
export function markSvg({ size = 24 } = {}) {
  const c = 256;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512" fill="currentColor" aria-hidden="true">
  ${ring({ cx: c, cy: c, n: 8, r0: 62, tip: 236, w: 36, fill: 'currentColor', offset: 0 })}
  ${ring({ cx: c, cy: c, n: 8, r0: 48, tip: 146, w: 23, fill: 'currentColor', opacity: 0.5, offset: 22.5 })}
  <circle cx="${c}" cy="${c}" r="34" fill="currentColor"/>
  <circle cx="${c}" cy="${c}" r="12" fill="none" stroke="var(--omni-mark-hole, #fff)" stroke-opacity="0" />
</svg>`;
}

/** 把多张 PNG 打包成 ICO（Vista+ 的 PNG 内嵌格式）。 */
function buildIco(entries) {
  const header = Buffer.alloc(6 + entries.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach(({ size, png }, i) => {
    const e = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(png.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...entries.map((x) => x.png)]);
}

async function png(svg, size, { opaque = false } = {}) {
  let img = sharp(Buffer.from(svg), { density: 384 }).resize(size, size);
  if (opaque) img = img.flatten({ background: INK });
  return img.png({ compressionLevel: 9 }).toBuffer();
}

async function main() {
  mkdirSync(pub, { recursive: true });

  const tile = tileSvg();
  writeFileSync(join(pub, 'icon.svg'), tile);
  writeFileSync(join(pub, 'icon-mark.svg'), markSvg());

  const outputs = [
    ['icon-48.png', 48, false],
    ['icon-96.png', 96, false],
    ['icon-192.png', 192, false],
    ['icon-512.png', 512, false],
    ['apple-touch-icon.png', 180, true],
  ];
  for (const [name, size, opaque] of outputs) {
    writeFileSync(join(pub, name), await png(tile, size, { opaque }));
  }

  const ico = buildIco(
    await Promise.all(
      [16, 32, 48].map(async (size) => ({ size, png: await png(tile, size, { opaque: true }) })),
    ),
  );
  writeFileSync(join(pub, 'favicon.ico'), ico);

  console.log('✓ icons written to public/: icon.svg, icon-mark.svg, favicon.ico, icon-{48,96,192,512}.png, apple-touch-icon.png');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});