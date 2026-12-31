/**
 * OmniMath Pro — 3D surface sampling & helpers
 *
 * Builds triangle-mesh data for `z = f(x, y)` surfaces that
 * `Plot3DScene` renders via three.js BufferGeometry. Pure math — no
 * React, no three.js imports (the Float32Arrays / Uint32Arrays are
 * handed off to the renderer).
 *
 * Public surface:
 *   - Surface3DData            — mesh + metadata consumed by Plot3DScene
 *   - solidColorArray(n, hex)  — flat RGB Float32Array for solid mode
 *   - sampleSurface(...)       — sample z = f(x, y) into a mesh (throws)
 *   - trySampleSurface(...)    — safe wrapper → { data: Surface3DData | null; error: string | null }
 *
 * Evaluation uses the shared configured mathjs instance and merges the
 * live user scope, so surfaces see console variables and slider changes
 * (e.g. `plot3d(sin(a*x)*cos(y))` follows the `a` slider).
 */

import { getEvalScope } from '@/lib/engine/mathInstance';
import { compileCached } from '@/lib/engine/compileCache';
import { normalizeSymbols } from '@/lib/engine/symbols';
import { preprocessForMode } from '@/lib/engine/parser';

/* ------------------------------------------------------------------ */
/*  Types                                                             */
/* ------------------------------------------------------------------ */

/**
 * Module-level default 3D mesh resolution.
 *
 * Pure library file (no React) so it cannot read the settingsStore directly.
 * Workbench mounts a `useEffect` that calls `setDefault3DResolution(...)`
 * with the value of `advancedPlot3dResolution` whenever that setting
 * changes, keeping the 3D grid density in sync with the user's
 * "高级 → 3D 曲面网格分辨率".
 */
let default3DResolution = 60;

/** Update the module-level default 3D mesh resolution used by
 * `sampleSurface` / `trySampleSurface` when no explicit resolution is
 * passed. Called from a React effect in Workbench. */
export function setDefault3DResolution(n: number): void {
  if (!Number.isFinite(n)) return;
  default3DResolution = Math.max(2, Math.min(200, Math.round(n)));
}

/**
 * A sampled triangle mesh for a 3D surface, ready to feed into a
 * three.js `BufferGeometry`.
 *
 * Field layout (verified against Plot3DScene usage):
 *   - `vertices`  — Float32Array, length N*3: [x0,y0,z0, x1,y1,z1, …]
 *                   (used as the `position` attribute, itemSize 3)
 *   - `normals`   — Float32Array, length N*3: per-vertex unit normals
 *                   (`normal` attribute, itemSize 3)
 *   - `colors`    — Float32Array, length N*3: per-vertex RGB in [0,1]
 *                   (`color` attribute, itemSize 3, height gradient)
 *   - `indices`   — Uint32Array of triangle indices (only valid
 *                   triangles — cells with a non-finite corner are
 *                   skipped, so the mesh has gaps over asymptotes)
 *   - `color`     — hex color string (e.g. '#2dd4bf') used for solid mode
 *   - `xRange`    — domain X bounds [xMin, xMax]
 *   - `yRange`    — domain Y bounds [yMin, yMax]
 *   - `expression`— the source expression (used as a React key)
 *   - `validTriangleCount` — number of rendered triangles
 *                   (indices.length / 3); 0 means the expression
 *                   produced no plottable geometry.
 */
export interface Surface3DData {
  vertices: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  color: string;
  xRange: [number, number];
  yRange: [number, number];
  /** 实际采样到的 z 值范围 [zMin, zMax]（仅含有限值）。
   * 当 validTriangleCount === 0 时为 [0, 0]。 */
  zRange: [number, number];
  /** 抗异常值后的推荐显示 z 范围（P2/P98，避免奇点如 1/(x²+y²) 压扁整体曲面）。 */
  zDisplayRange?: [number, number];
  /** 显式网格每轴采样点数 N（若为 N×N 规整网格），供绘制平滑四边形网格线。 */
  gridSize?: number;
  expression: string;
  validTriangleCount: number;
}

/**
 * 计算抗异常值的 Z 范围（类似 Desmos / Mathematica 的默认裁剪盒）。
 *
 * 对于普通曲面（sin·cos、x²-y²、x²+y²），完整范围与分位数范围几乎一致，
 * 因此保留完整范围；对于含奇点/渐近线的曲面（1/(x²+y²)、tan(x)），
 * 仅裁剪掉最极端的 2% 尖峰，避免整张曲面被压成一条薄片。
 */
export function computeSmartZRange(values: ArrayLike<number>, valid?: Uint8Array): [number, number] {
  const sample: number[] = [];
  const total = values.length;
  const stride = Math.max(1, Math.floor(total / 4096));
  let rawMin = Infinity;
  let rawMax = -Infinity;
  for (let i = 0; i < total; i += stride) {
    if (valid && !valid[i]) continue;
    const z = values[i];
    if (!Number.isFinite(z)) continue;
    sample.push(z);
    if (z < rawMin) rawMin = z;
    if (z > rawMax) rawMax = z;
  }
  if (sample.length === 0) return [0, 0];
  if (sample.length < 40) return [rawMin, rawMax];
  sample.sort((a, b) => a - b);
  const q = (p: number) => sample[Math.min(sample.length - 1, Math.max(0, Math.floor(p * (sample.length - 1))))];
  const p02 = q(0.02);
  const p10 = q(0.10);
  const p90 = q(0.90);
  const p98 = q(0.98);
  const coreSpan = Math.max(1e-6, p90 - p10);
  const rawSpan = rawMax - rawMin;
  // 若全范围远大于主体跨度（存在尖峰/奇点），使用 P02/P98 + 少量余量
  if (rawSpan > coreSpan * 4.5) {
    const lo = Math.max(rawMin, p02 - coreSpan * 0.18);
    const hi = Math.min(rawMax, p98 + coreSpan * 0.18);
    if (hi > lo + 1e-9) return [lo, hi];
  }
  return [rawMin, rawMax];
}

/* ------------------------------------------------------------------ */
/*  Color helpers                                                     */
/* ------------------------------------------------------------------ */

/**
 * Parse a hex color string into normalized [r, g, b] in [0, 1].
 * Supports `#rgb`, `#rrggbb`. Falls back to teal on parse failure.
 */
function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) {
    h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  }
  const num = parseInt(h, 16);
  if (!Number.isFinite(num)) return [0.176, 0.831, 0.749]; // teal fallback
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

/**
 * 高度色带的控制点。
 *
 * 必须与 `heightColor()` **同源**：图例（colorbar）和曲面用同一组色标，
 * 否则「颜色对应哪个 z」就有两个答案 —— 这类「同一事实两处定义」正是
 * 上一轮清理过的问题。
 */
export const HEIGHT_COLOR_STOPS: ReadonlyArray<readonly [number, readonly [number, number, number]]> = [
  [0.0, [0.20, 0.35, 0.65]], // deep blue
  [0.25, [0.25, 0.55, 0.70]], // blue-teal
  [0.5, [0.30, 0.65, 0.55]], // teal-green
  [0.75, [0.55, 0.70, 0.35]], // green-yellow
  [1.0, [0.85, 0.75, 0.25]], // warm yellow
];

function rgbToCss(r: number, g: number, b: number): string {
  const to255 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${to255(r)}, ${to255(g)}, ${to255(b)})`;
}

/**
 * 色带的 CSS 渐变（横向：左 = z 最小值，右 = z 最大值）。
 * 供 3D 面板底部的图例使用。
 */
export function heightColorGradient(): string {
  const stops = HEIGHT_COLOR_STOPS.map(
    ([t, c]) => `${rgbToCss(c[0], c[1], c[2])} ${(t * 100).toFixed(1)}%`,
  );
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/**
 * Map a height ratio `t` ∈ [0, 1] to an RGB triple using a professional
 * color map similar to GeoGebra/Matplotlib — subtle blue-to-yellow gradient.
 */
function heightColor(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  const stops = HEIGHT_COLOR_STOPS;
  for (let i = 1; i < stops.length; i++) {
    if (clamped <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = t1 === t0 ? 0 : (clamped - t0) / (t1 - t0);
      return [
        c0[0] + (c1[0] - c0[0]) * f,
        c0[1] + (c1[1] - c0[1]) * f,
        c0[2] + (c1[2] - c0[2]) * f,
      ];
    }
  }
  return [...stops[stops.length - 1][1]] as [number, number, number];
}

/**
 * Build a flat per-vertex RGB `Float32Array` of length `vertexCount * 3`
 * filled with the color parsed from `hexColor`. Used by Plot3DScene when
 * `colorMode === 'solid'`.
 */
export function solidColorArray(vertexCount: number, hexColor: string): Float32Array {
  const [r, g, b] = hexToRgb(hexColor);
  const arr = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    arr[i * 3] = r;
    arr[i * 3 + 1] = g;
    arr[i * 3 + 2] = b;
  }
  return arr;
}

/* ------------------------------------------------------------------ */
/*  Input parsing — explicit z = f(x, y) vs implicit F(x, y, z) = 0   */
/* ------------------------------------------------------------------ */

export interface ParsedSurfaceInput {
  kind: 'explicit' | 'implicit';
  /** explicit：等号右侧（或裸表达式）f(x, y)；implicit 时为空串。 */
  expr: string;
  lhs: string;
  rhs: string;
}

/** 找单个等号（排除 == / <= / >= / != / ===），找不到返回 -1。 */
function findSingleEq(text: string): number {
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '=') continue;
    const prev = text[i - 1];
    const next = text[i + 1];
    if (next === '=' || prev === '=' || prev === '<' || prev === '>' || prev === '!') continue;
    return i;
  }
  return -1;
}

/** 拆顶层逗号参数（跳过嵌套括号）。 */
function splitTopLevelArgs(input: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      out.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * 解析 3D 输入，支持四种写法：
 *   - `sin(x)*cos(y)`            → 显式曲面 z = f(x, y)
 *   - `z = sin(x)*cos(y)`        → 显式曲面
 *   - `x + y + z = 1`            → 隐式曲面 F(x, y, z) = 0
 *   - `plot3d(sin(x)*cos(y))`    → 显式曲面（去掉外壳）
 */
export function parseSurfaceExpression(input: string): ParsedSurfaceInput {
  let text = input.trim();
  const wrap = /^(?:plot3d|surface|surf)\s*\(([\s\S]*)\)\s*$/i.exec(text);
  if (wrap) {
    const args = splitTopLevelArgs(wrap[1]);
    if (args.length > 0) text = args[0].trim();
  }
  const eqIdx = findSingleEq(text);
  if (eqIdx > 0) {
    const lhs = text.slice(0, eqIdx).trim();
    const rhs = text.slice(eqIdx + 1).trim();
    if (lhs && rhs) {
      const compactLhs = lhs.replace(/\s+/g, '');
      const rhsHasZ = /(?<![A-Za-z0-9_])z(?![A-Za-z0-9_])/.test(rhs);
      if (/^z$/i.test(compactLhs) && !rhsHasZ) {
        return { kind: 'explicit', expr: rhs, lhs: 'z', rhs };
      }
      return { kind: 'implicit', expr: '', lhs, rhs };
    }
  }
  return { kind: 'explicit', expr: text, lhs: 'z', rhs: text };
}

/* ------------------------------------------------------------------ */
/*  Implicit surface sampling — marching tetrahedra                   */
/* ------------------------------------------------------------------ */

/**
 * 采样隐式曲面 F(x, y, z) = lhs - rhs = 0（在 xRange × yRange × [-R, R] 的
 * 立方体上）。用 marching tetrahedra：每个立方体切成 6 个四面体，逐四面体
 * 按顶点符号求交，无需 256 项查找表，拓扑也不会出现裂缝。
 */
function sampleImplicitSurface(
  lhs: string,
  rhs: string,
  xRange: [number, number],
  yRange: [number, number],
  resolution: number,
  color: string,
  originalExpr: string,
): Surface3DData {
  const lhsNorm = preprocessForMode(normalizeSymbols(lhs), 'simple');
  const rhsNorm = preprocessForMode(normalizeSymbols(rhs), 'simple');
  const compiled = compileCached(`(${lhsNorm}) - (${rhsNorm})`);

  // 隐式采样比显式贵（N³ 次求值），适度提升上限让球面/圆锥更平滑，默认 80 → 44。
  const N = Math.max(16, Math.min(56, Math.round(resolution * 0.65)));
  const [xMin, xMax] = xRange;
  const [yMin, yMax] = yRange;
  const R = Math.max(Math.abs(xMin), Math.abs(xMax), Math.abs(yMin), Math.abs(yMax), 1);
  const zMin = -R;
  const zMax = R;
  const dx = (xMax - xMin) / (N - 1);
  const dy = (yMax - yMin) / (N - 1);
  const dz = (zMax - zMin) / (N - 1);

  // 1) 在 N³ 网格上求 F 的值（NaN 标记求值失败/定义域外）
  const field = new Float32Array(N * N * N);
  const scope = getEvalScope();
  const at = (i: number, j: number, k: number) => (k * N + j) * N + i;
  for (let k = 0; k < N; k++) {
    const z = zMin + k * dz;
    scope.z = z;
    for (let j = 0; j < N; j++) {
      const y = yMin + j * dy;
      scope.y = y;
      for (let i = 0; i < N; i++) {
        scope.x = xMin + i * dx;
        let v: number;
        try {
          v = toNumber(compiled.evaluate(scope));
        } catch {
          v = NaN;
        }
        field[at(i, j, k)] = v;
      }
    }
  }

  // 2) marching tetrahedra：顶点去重 + 法线按三角面累加
  const positions: number[] = [];
  const indices: number[] = [];
  const vertexMap = new Map<string, number>();
  const addVertex = (x: number, y: number, z: number): number => {
    const key = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
    const hit = vertexMap.get(key);
    if (hit !== undefined) return hit;
    const idx = positions.length / 3;
    positions.push(x, y, z);
    vertexMap.set(key, idx);
    return idx;
  };

  const tmpP: Array<[number, number, number]> = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const tmpV = [0, 0, 0, 0];

  // 立方体 6 个四面体（共享对角线 000–111，保证相邻立方体一致）
  const TETS: ReadonlyArray<readonly [number, number, number, number]> = [
    [0, 1, 3, 7],
    [0, 3, 2, 7],
    [0, 2, 6, 7],
    [0, 6, 4, 7],
    [0, 4, 5, 7],
    [0, 5, 1, 7],
  ];
  // 立方体局部角点偏移（bit0=x, bit1=y, bit2=z）
  const CORNER_OFF: ReadonlyArray<readonly [number, number, number]> = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];

  const tri = (
    a: [number, number, number], b: [number, number, number], c: [number, number, number],
  ) => {
    const ia = addVertex(a[0], a[1], a[2]);
    const ib = addVertex(b[0], b[1], b[2]);
    const ic = addVertex(c[0], c[1], c[2]);
    if (ia === ib || ib === ic || ia === ic) return;
    indices.push(ia, ib, ic);
  };

  for (let k = 0; k < N - 1; k++) {
    for (let j = 0; j < N - 1; j++) {
      for (let i = 0; i < N - 1; i++) {
        // 读取 8 个角点值；含 NaN 的立方体跳过（定义域边界不生成破面）
        let hasNaN = false;
        for (let c = 0; c < 8; c++) {
          const off = CORNER_OFF[c];
          const v = field[at(i + off[0], j + off[1], k + off[2])];
          if (!Number.isFinite(v)) { hasNaN = true; break; }
          tmpV[c] = v;
        }
        if (hasNaN) continue;
        // 整格同号：快速跳过（绝大多数单元格）
        let anyNeg = false;
        let anyPos = false;
        for (let c = 0; c < 8; c++) {
          if (tmpV[c] < 0) anyNeg = true;
          else anyPos = true;
        }
        if (!anyNeg || !anyPos) continue;

        for (const tet of TETS) {
          for (let q = 0; q < 4; q++) {
            const c = tet[q];
            tmpP[q] = [
              xMin + (i + CORNER_OFF[c][0]) * dx,
              yMin + (j + CORNER_OFF[c][1]) * dy,
              zMin + (k + CORNER_OFF[c][2]) * dz,
            ];
          }
          const v = [tmpV[tet[0]], tmpV[tet[1]], tmpV[tet[2]], tmpV[tet[3]]];

          const inside: number[] = [];
          const outside: number[] = [];
          for (let q = 0; q < 4; q++) (v[q] < 0 ? inside : outside).push(q);
          if (inside.length === 0 || outside.length === 0) continue;

          const interp = (a: number, b: number): [number, number, number] => {
            const va = v[a];
            const vb = v[b];
            const denom = va - vb;
            const t = Math.abs(denom) < 1e-12 ? 0.5 : va / denom;
            const pa = tmpP[a];
            const pb = tmpP[b];
            return [
              pa[0] + t * (pb[0] - pa[0]),
              pa[1] + t * (pb[1] - pa[1]),
              pa[2] + t * (pb[2] - pa[2]),
            ];
          };

          // 朝向：法线从「内部」指向「外部」（F 增大方向），避免相邻面翻转
          const mid = (arr: number[]): [number, number, number] => {
            let sx = 0, sy = 0, sz = 0;
            for (const q of arr) {
              sx += tmpP[q][0]; sy += tmpP[q][1]; sz += tmpP[q][2];
            }
            const n = arr.length || 1;
            return [sx / n, sy / n, sz / n];
          };
          const dirOut = (): [number, number, number] => {
            const a = mid(inside);
            const b = mid(outside);
            return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          };
          const orient = (
            a: [number, number, number], b: [number, number, number], c: [number, number, number],
          ): [[number, number, number], [number, number, number], [number, number, number]] => {
            const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
            const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
            const nx = uy * vz - uz * vy;
            const ny = uz * vx - ux * vz;
            const nz = ux * vy - uy * vx;
            const d = dirOut();
            return nx * d[0] + ny * d[1] + nz * d[2] < 0 ? [a, c, b] : [a, b, c];
          };

          if (inside.length === 1) {
            const a = inside[0];
            const [a1, b1, c1] = orient(
              interp(a, outside[0]),
              interp(a, outside[1]),
              interp(a, outside[2]),
            );
            tri(a1, b1, c1);
          } else if (inside.length === 3) {
            const o = outside[0];
            const [a1, b1, c1] = orient(
              interp(inside[0], o),
              interp(inside[1], o),
              interp(inside[2], o),
            );
            tri(a1, b1, c1);
          } else {
            // 2 内 2 外 → 四边形 → 两个三角形
            const [i0, i1] = inside;
            const [o0, o1] = outside;
            const p1 = interp(i0, o0);
            const p2 = interp(i0, o1);
            const p3 = interp(i1, o1);
            const p4 = interp(i1, o0);
            const [a1, b1, c1] = orient(p1, p2, p3);
            tri(a1, b1, c1);
            const [a2, b2, c2] = orient(p1, p3, p4);
            tri(a2, b2, c2);
          }
        }
      }
    }
  }

  const vertexCount = positions.length / 3;
  const vertices = new Float32Array(positions);
  const indicesArr = new Uint32Array(indices);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);

  let zMinSeen = Infinity;
  let zMaxSeen = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const z = vertices[i * 3 + 2];
    if (z < zMinSeen) zMinSeen = z;
    if (z > zMaxSeen) zMaxSeen = z;
  }
  if (!Number.isFinite(zMinSeen)) {
    zMinSeen = 0;
    zMaxSeen = 0;
  }
  const zSpan = zMaxSeen - zMinSeen;

  for (let k = 0; k < indicesArr.length; k += 3) {
    const a = indicesArr[k];
    const b = indicesArr[k + 1];
    const c = indicesArr[k + 2];
    const ax = vertices[a * 3], ay = vertices[a * 3 + 1], az = vertices[a * 3 + 2];
    const bx = vertices[b * 3], by = vertices[b * 3 + 1], bz = vertices[b * 3 + 2];
    const cx = vertices[c * 3], cy = vertices[c * 3 + 1], cz = vertices[c * 3 + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    normals[a * 3] += nx; normals[a * 3 + 1] += ny; normals[a * 3 + 2] += nz;
    normals[b * 3] += nx; normals[b * 3 + 1] += ny; normals[b * 3 + 2] += nz;
    normals[c * 3] += nx; normals[c * 3 + 1] += ny; normals[c * 3 + 2] += nz;
  }
  // 优先用中心差分计算标量场梯度法线，使球面/圆锥/环面等隐式曲面光照丝滑无块状棱角；
  // 梯度退化处回退到面法线累加结果。
  const eps = Math.max(1e-4, Math.min(dx, dy, dz) * 0.25);
  const evalField = (x: number, y: number, z: number): number => {
    try {
      return toNumber(compiled.evaluate(getEvalScope({ x, y, z })));
    } catch {
      return NaN;
    }
  };
  for (let i = 0; i < vertexCount; i++) {
    const vx = vertices[i * 3];
    const vy = vertices[i * 3 + 1];
    const vz = vertices[i * 3 + 2];
    const gx = evalField(vx + eps, vy, vz) - evalField(vx - eps, vy, vz);
    const gy = evalField(vx, vy + eps, vz) - evalField(vx, vy - eps, vz);
    const gz = evalField(vx, vy, vz + eps) - evalField(vx, vy, vz - eps);
    const gLen = Math.hypot(gx, gy, gz);
    if (Number.isFinite(gLen) && gLen > 1e-10) {
      // 确保梯度法线与面法线同向，避免正负号翻转导致背面发暗
      const fnx = normals[i * 3], fny = normals[i * 3 + 1], fnz = normals[i * 3 + 2];
      const sign = gx * fnx + gy * fny + gz * fnz < 0 ? -1 : 1;
      normals[i * 3] = (sign * gx) / gLen;
      normals[i * 3 + 1] = (sign * gy) / gLen;
      normals[i * 3 + 2] = (sign * gz) / gLen;
    } else {
      const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (len > 1e-12) {
        normals[i * 3] = nx / len;
        normals[i * 3 + 1] = ny / len;
        normals[i * 3 + 2] = nz / len;
      } else {
        normals[i * 3 + 2] = 1;
      }
    }
    const t = zSpan > 1e-12 ? (vz - zMinSeen) / zSpan : 0.5;
    const [r, g, b] = heightColor(t);
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  return {
    vertices,
    normals,
    colors,
    indices: indicesArr,
    color,
    xRange,
    yRange,
    zRange: [zMinSeen, zMaxSeen],
    zDisplayRange: [zMinSeen, zMaxSeen],
    expression: originalExpr,
    validTriangleCount: Math.floor(indicesArr.length / 3),
  };
}

/* ------------------------------------------------------------------ */
/*  Sampling                                                          */
/* ------------------------------------------------------------------ */

/**
 * Sample a surface `z = f(x, y)` over a regular grid and build a
 * triangle mesh.
 *
 * @param expr       Math expression with variables `x` and `y`.
 * @param xRange     Domain X bounds.
 * @param yRange     Domain Y bounds.
 * @param resolution Grid resolution per axis (clamped to [2, 200]);
 *                    total vertices = resolution².
 * @param color      Hex color for solid mode + used as `data.color`.
 * @returns          A populated `Surface3DData`.
 * @throws           If the expression cannot be compiled by mathjs.
 */
export function sampleSurface(
  expr: string,
  xRange: [number, number],
  yRange: [number, number],
  resolution = default3DResolution,
  color = '#2dd4bf',
): Surface3DData {
  // Defensive: reject malformed ranges so we never produce NaN vertices
  // that would later blow up WebGL (GL_INVALID_OPERATION) in three.js.
  if (
    !Array.isArray(xRange) || xRange.length !== 2 ||
    !Number.isFinite(xRange[0]) || !Number.isFinite(xRange[1]) ||
    xRange[0] === xRange[1] ||
    !Array.isArray(yRange) || yRange.length !== 2 ||
    !Number.isFinite(yRange[0]) || !Number.isFinite(yRange[1]) ||
    yRange[0] === yRange[1]
  ) {
    throw new Error('Invalid sampling range');
  }

  // Parse & route: `z = f(x,y)` / `f(x,y)` → explicit; `x + y + z = 1` → implicit.
  const parsed = parseSurfaceExpression(expr);
  if (parsed.kind === 'implicit') {
    return sampleImplicitSurface(
      parsed.lhs,
      parsed.rhs,
      xRange,
      yRange,
      resolution,
      color,
      expr,
    );
  }

  // Compile via the LRU cache so re-sampling the same surface (slider
  // drags, resolution changes) reuses the parsed expression.
  // Throws on a parse error — let trySampleSurface catch it.
  const normalizedExpr = preprocessForMode(normalizeSymbols(parsed.expr), 'simple');
  const compiled = compileCached(normalizedExpr);

  const N = Math.max(2, Math.min(200, Math.floor(resolution)));
  const [xMin, xMax] = xRange;
  const [yMin, yMax] = yRange;
  const dx = (xMax - xMin) / (N - 1);
  const dy = (yMax - yMin) / (N - 1);
  const vertexCount = N * N;

  const vertices = new Float32Array(vertexCount * 3);
  const zValues = new Float32Array(vertexCount); // raw z (NaN = eval failure)
  const valid = new Uint8Array(vertexCount); // 1 if z is finite

  /* ---------- Pass 1: evaluate z = f(x, y) over the grid ---------- */
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let i = 0; i < N; i++) {
    const x = xMin + i * dx;
    for (let j = 0; j < N; j++) {
      const y = yMin + j * dy;
      const idx = i * N + j;
      let z: number;
      try {
        z = toNumber(compiled.evaluate(getEvalScope({ x, y })));
      } catch {
        z = NaN;
      }
      vertices[idx * 3] = x;
      vertices[idx * 3 + 1] = y;
      if (Number.isFinite(z)) {
        zValues[idx] = z;
        vertices[idx * 3 + 2] = z;
        valid[idx] = 1;
        if (z < zMin) zMin = z;
        if (z > zMax) zMax = z;
      } else {
        // Sanitize to 0 so computeBoundingSphere doesn't hit NaN.
        // The vertex won't be referenced by any index (see Pass 2).
        vertices[idx * 3 + 2] = 0;
        valid[idx] = 0;
      }
    }
  }

  /* ---------- Pass 2: build triangle indices (valid cells only) --- */
  // 抗奇点跳变：若一个单元的四个角点 z 跨度极大（例如 tan / 1/r），
  // 说明跨越了渐近线/不连续面，跳过该单元避免竖直撕裂“墙面”。
  const smartZRange = computeSmartZRange(zValues, valid);
  const smartSpan = Math.max(1e-6, smartZRange[1] - smartZRange[0]);
  const jumpLimit = smartSpan * 3.5;
  const indexList: number[] = [];
  for (let i = 0; i < N - 1; i++) {
    for (let j = 0; j < N - 1; j++) {
      const v00 = i * N + j;
      const v10 = (i + 1) * N + j;
      const v01 = i * N + (j + 1);
      const v11 = (i + 1) * N + (j + 1);
      if (valid[v00] && valid[v10] && valid[v01] && valid[v11]) {
        const z0 = zValues[v00], z1 = zValues[v10], z2 = zValues[v01], z3 = zValues[v11];
        const cellMin = Math.min(z0, z1, z2, z3);
        const cellMax = Math.max(z0, z1, z2, z3);
        if (smartSpan > 1e-4 && cellMax - cellMin > jumpLimit && (cellMax > smartZRange[1] * 1.6 || cellMin < smartZRange[0] * 1.6)) {
          continue;
        }
        // Two triangles per cell. Winding chosen so face normals point
        // in +z (cross product of edges yields upward normals).
        indexList.push(v00, v10, v11, v00, v11, v01);
      }
    }
  }
  const indices = new Uint32Array(indexList);
  const validTriangleCount = Math.floor(indexList.length / 3);

  /* ---------- Pass 3: per-vertex normals (smooth, face-averaged) -- */
  const normals = new Float32Array(vertexCount * 3);
  for (let k = 0; k < indexList.length; k += 3) {
    const a = indexList[k];
    const b = indexList[k + 1];
    const c = indexList[k + 2];
    const ax = vertices[a * 3], ay = vertices[a * 3 + 1], az = vertices[a * 3 + 2];
    const bx = vertices[b * 3], by = vertices[b * 3 + 1], bz = vertices[b * 3 + 2];
    const cx = vertices[c * 3], cy = vertices[c * 3 + 1], cz = vertices[c * 3 + 2];
    // edge1 = b - a, edge2 = c - a; normal ∝ edge1 × edge2
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    normals[a * 3] += nx; normals[a * 3 + 1] += ny; normals[a * 3 + 2] += nz;
    normals[b * 3] += nx; normals[b * 3 + 1] += ny; normals[b * 3 + 2] += nz;
    normals[c * 3] += nx; normals[c * 3 + 1] += ny; normals[c * 3 + 2] += nz;
  }
  for (let i = 0; i < vertexCount; i++) {
    const nx = normals[i * 3];
    const ny = normals[i * 3 + 1];
    const nz = normals[i * 3 + 2];
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-12) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    } else {
      // Degenerate (e.g. unreferenced vertex) — point up.
      normals[i * 3] = 0;
      normals[i * 3 + 1] = 0;
      normals[i * 3 + 2] = 1;
    }
  }

  /* ---------- Pass 4: height-based vertex colors ----------------- */
  // 按 smartZRange 映射高度色带，奇点尖峰不会把主体压成单一颜色。
  const colors = new Float32Array(vertexCount * 3);
  const cLo = smartZRange[0];
  const cSpan = smartZRange[1] - cLo;
  for (let i = 0; i < vertexCount; i++) {
    const t = valid[i] && cSpan > 1e-12 ? (zValues[i] - cLo) / cSpan : 0;
    const [r, g, b] = heightColor(t);
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  // 若没有任何有效 z 值（表达式全部求值失败），归一化为 [0, 0]。
  const finalZRange: [number, number] =
    Number.isFinite(zMin) && Number.isFinite(zMax) ? [zMin, zMax] : [0, 0];

  return {
    vertices,
    normals,
    colors,
    indices,
    color,
    xRange,
    yRange,
    zRange: finalZRange,
    zDisplayRange: smartZRange,
    gridSize: N,
    expression: expr,
    validTriangleCount,
  };
}

/**
 * Safe wrapper around `sampleSurface`. Returns `{ data, error }`:
 *   - on success → `{ data: Surface3DData, error: null }`
 *   - on failure (compile error / sampling throw) → `{ data: null, error: <message> }`
 *
 * Previously this returned `Surface3DData | null` and silently swallowed
 * the thrown error, which made sampling failures look like "no surfaces"
 * and hid the real cause from the UI. The error string is now surfaced
 * so Plot3DPanel can show a concrete message instead of an empty canvas.
 *
 * Callers use `data.validTriangleCount === 0` (on a non-null `data`) to
 * detect expressions that compile but produce no plottable geometry
 * (e.g. wrong variable names).
 */
export function trySampleSurface(
  expr: string,
  xRange: [number, number],
  yRange: [number, number],
  resolution = default3DResolution,
  color = '#2dd4bf',
): { data: Surface3DData | null; error: string | null } {
  try {
    const data = sampleSurface(expr, xRange, yRange, resolution, color);
    if (data.validTriangleCount === 0) {
      const isImplicit = parseSurfaceExpression(expr).kind === 'implicit';
      return {
        data,
        error: isImplicit
          ? '方程在当前范围内没有找到曲面：可以换一种写法（如 z = f(x, y)）或调整 x / y 范围、分辨率'
          : '表达式未生成可绘制几何：请确认使用 x、y 作为自变量',
      };
    }
    return { data, error: null };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);

    if (rawMsg.includes('Invalid sampling range')) {
      return {
        data: null,
        error: '采样范围错误：请确保 x、y 范围为有效数字且 min < max',
      };
    }

    const undefinedMatch =
      rawMsg.match(/Undefined symbol ['"]([^'"]+)['"]/i) ||
      rawMsg.match(/['"]([^'"]+)['"]\s+is\s+not\s+defined/i) ||
      rawMsg.match(/Undefined\s+['"]?([^'"\s]+)['"]?/i);
    if (
      rawMsg.includes('Undefined symbol') ||
      rawMsg.includes('Undefined') ||
      rawMsg.includes('not defined')
    ) {
      const varName = undefinedMatch ? undefinedMatch[1] : null;
      return {
        data: null,
        error: varName
          ? `变量未定义：${varName}`
          : '表达式包含未定义的变量，请检查是否为 x、y 或已声明的变量',
      };
    }

    const exprLower = expr.toLowerCase();
    const hasDomainFn =
      exprLower.includes('log') ||
      exprLower.includes('sqrt') ||
      exprLower.includes('ln') ||
      exprLower.includes('asin') ||
      exprLower.includes('acos') ||
      exprLower.includes('asec') ||
      exprLower.includes('acsc');
    if (hasDomainFn && (
      rawMsg.includes('non-positive') ||
      rawMsg.includes('out of range') ||
      rawMsg.includes('domain') ||
      rawMsg.includes('complex')
    )) {
      return {
        data: null,
        error: '定义域错误：log / sqrt 等函数的参数可能包含非正值或复数',
      };
    }

    const truncated = rawMsg.length > 60 ? rawMsg.slice(0, 60) + '…' : rawMsg;
    return {
      data: null,
      error: `表达式解析错误：${truncated}`,
    };
  }
}

/* ------------------------------------------------------------------ */
/*  Internal helpers                                                  */
/* ------------------------------------------------------------------ */

/**
 * Coerce a mathjs evaluation result to a plain number.
 * - numbers pass through (Infinity / NaN preserved),
 * - complex numbers with a non-zero imaginary part → NaN,
 * - booleans → 0 / 1,
 * - anything else → NaN.
 */
function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v && typeof v === 'object') {
    const obj = v as { re?: unknown; im?: unknown };
    if (typeof obj.re === 'number' && typeof obj.im === 'number') {
      return obj.im === 0 ? obj.re : NaN;
    }
  }
  return NaN;
}
