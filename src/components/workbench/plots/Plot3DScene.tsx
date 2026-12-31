'use client';

/**
 * OmniMath Pro — 3D Plot Scene (react-three-fiber).
 *
 * Interactive 3D mathematical viewport inspired by Desmos 3D / GeoGebra 3D:
 *   - Synchronous HiDPI CanvasTexture sprite labels (NO Suspense, NO troika
 *     worker, NO network font fetch — completely eliminates the V0.2.2 black
 *     screen bug and works 100% offline / in Tauri webviews).
 *   - True Z-up <-> Y-up rotation applied to the entire math world group so
 *     surfaces, axes, bounding box, grid, and slice planes always agree.
 *   - Opaque smooth-shaded surfaces with polygonOffset (eliminates "格挡"
 *     self-occlusion transparency sorting glitches and mesh-line z-fighting).
 *   - Bounded viewing box with outer-edge ticks & hardware clippingPlanes so
 *     singularities (tan, 1/r, x^2-y^2) are cleanly clipped to the box walls.
 *   - Interactive X/Y/Z cross-section slice plane with exact triangle-plane
 *     intersection contour lines for visual math education.
 */

import { Component, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject, ReactNode } from 'react';
import { Canvas, useThree, invalidate } from '@react-three/fiber';
import { OrbitControls, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { Surface3DData } from '@/lib/plots/plot3d';
import { solidColorArray } from '@/lib/plots/plot3d';
import { fitDistance, unit, type Vec3 } from '@/lib/plots/cameraFit';

/* ------------------------------------------------------------------ */
/*  WebGL availability probe                                          */
/* ------------------------------------------------------------------ */

function probeWebGL(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'));
  } catch {
    return false;
  }
}

let webglAvailable: boolean | null = null;
function isWebGLAvailable(): boolean {
  if (webglAvailable === null) webglAvailable = probeWebGL();
  return webglAvailable;
}

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

export type SliceAxis = 'none' | 'x' | 'y' | 'z';
export type CaptureFn = () => HTMLCanvasElement | null;

export interface Plot3DSceneProps {
  surfaces: Surface3DData[];
  theme: 'dark' | 'light';
  showAxes: boolean;
  showGrid: boolean;
  wireframe: boolean;
  autoRotate?: boolean;
  colorMode?: 'height' | 'solid';
  /** Camera up axis — 'z' (math default) or 'y' (graphics default). */
  upAxis?: 'y' | 'z';
  /** Bump this number to force the camera back to its default position. */
  resetSignal?: number;
  /** Overlay clean quad grid lines on top of the surface. */
  showMeshLines?: boolean;
  /** Show Desmos-style outer bounding box wireframe + edge ticks. */
  showBox?: boolean;
  /** Optional explicit Z clipping bounds [zMin, zMax]. When omitted, uses smart auto bounds. */
  zBounds?: [number, number] | null;
  /** Optional cross-section slice plane axis. */
  sliceAxis?: SliceAxis;
  /** Slice plane coordinate in math units (for sliceAxis !== 'none'). */
  sliceValue?: number;
  /** Camera preset: iso / top / front / side. */
  cameraPreset?: 'iso' | 'top' | 'front' | 'side' | null;
  /** Imperative screenshot bridge ref (renders one frame & returns canvas). */
  captureRef?: MutableRefObject<CaptureFn | null>;
}

/* ------------------------------------------------------------------ */
/*  Theme palette                                                      */
/* ------------------------------------------------------------------ */

const THEME = {
  dark: {
    bg: '#1c1b19',
    boxEdge: '#524e47',
    floorGridMinor: '#2e2c28',
    floorGridMajor: '#423f39',
    axisLabel: '#ebe7de',
    tickLabel: '#a8a296',
    labelOutline: 'rgba(28, 27, 25, 0.9)',
    axisX: '#60a5fa',
    axisY: '#4ade80',
    axisZ: '#f87171',
    slicePlane: '#86b3e0',
    sliceContour: '#fbbf24',
    meshLine: '#0e2421',
  },
  light: {
    bg: '#faf9f6',
    boxEdge: '#c8c2b6',
    floorGridMinor: '#eae6dc',
    floorGridMajor: '#d4cec2',
    axisLabel: '#1f1d1a',
    tickLabel: '#5e584e',
    labelOutline: 'rgba(250, 249, 246, 0.92)',
    axisX: '#2563eb',
    axisY: '#16a34a',
    axisZ: '#dc2626',
    slicePlane: '#2b5a8c',
    sliceContour: '#e11d48',
    meshLine: '#1e293b',
  },
};

const CAMERA_FOV = 42;
const DEFAULT_VIEW_DIR: Record<'y' | 'z', Vec3> = {
  // Classic math-textbook 3/4 view (front-right, slightly elevated)
  z: [0.68, -0.78, 0.56],
  y: [0.68, 0.56, 0.78],
};

/* ------------------------------------------------------------------ */
/*  Scene error boundary                                               */
/* ------------------------------------------------------------------ */

class SceneErrorBoundary extends Component<
  { children: ReactNode; onRetry: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[Plot3DScene] render error', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="grid h-full w-full place-items-center bg-background p-6 text-center">
          <div className="max-w-sm space-y-2.5">
            <div className="text-sm font-medium text-foreground">3D 渲染遇到异常</div>
            <p className="break-words font-mono text-xs text-muted-foreground">
              {this.state.error.message || 'WebGL 初始化失败'}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null });
                this.props.onRetry();
              }}
              className="rounded-md border border-border bg-secondary px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent"
            >
              重新加载 3D 视图
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/*  SpriteLabel — synchronous HiDPI CanvasTexture label (no Suspense!) */
/* ------------------------------------------------------------------ */

interface SpriteLabelProps {
  position: [number, number, number];
  text: string;
  color: string;
  outlineColor: string;
  fontSizePx?: number;
  scaleFactor?: number;
  bold?: boolean;
}

function SpriteLabel({
  position,
  text,
  color,
  outlineColor,
  fontSizePx = 28,
  scaleFactor = 0.036,
  bold = false,
}: SpriteLabelProps) {
  const { texture, aspect } = useMemo(() => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const empty = new THREE.CanvasTexture(canvas);
      return { texture: empty, aspect: 1 };
    }
    const font = `${bold ? 700 : 500} ${fontSizePx}px Inter, "Noto Sans SC", system-ui, sans-serif`;
    ctx.font = font;
    const metrics = ctx.measureText(text);
    const padX = Math.ceil(fontSizePx * 0.4);
    const padY = Math.ceil(fontSizePx * 0.35);
    const w = Math.max(16, Math.ceil(metrics.width + padX * 2));
    const h = Math.max(16, Math.ceil(fontSizePx * 1.25 + padY * 2));
    canvas.width = w;
    canvas.height = h;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = Math.max(3, fontSizePx * 0.22);
    ctx.strokeText(text, w / 2, h / 2);
    ctx.fillStyle = color;
    ctx.fillText(text, w / 2, h / 2);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return { texture: tex, aspect: w / h };
  }, [text, color, outlineColor, fontSizePx, bold]);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  // sizeAttenuation={false} keeps text crisp and readable at any zoom level.
  const sy = scaleFactor;
  const sx = sy * aspect;

  return (
    <sprite position={position} scale={[sx, sy, 1]} renderOrder={30}>
      <spriteMaterial
        map={texture}
        transparent
        depthTest={false}
        depthWrite={false}
        sizeAttenuation={false}
      />
    </sprite>
  );
}

/* ------------------------------------------------------------------ */
/*  Coordinate transform helper                                        */
/* ------------------------------------------------------------------ */

interface BoxBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
  cx: number;
  cy: number;
  cz: number;
  sx: number;
  sy: number;
  sz: number;
  zScale: number;
  /** Visual half-extents centered at origin in math Z-up coordinates. */
  halfX: number;
  halfY: number;
  halfZ: number;
}

/** Map a math coordinate (x, y, z) into the centered visual box space. */
function toBoxCoords(x: number, y: number, z: number, b: BoxBounds): [number, number, number] {
  return [x - b.cx, y - b.cy, (z - b.cz) * b.zScale];
}

/* ------------------------------------------------------------------ */
/*  Geometry builders                                                  */
/* ------------------------------------------------------------------ */

function emptyGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(3), 3));
  return g;
}

/**
 * Clean quad-grid lines overlaid on explicit N x N surfaces.
 * Skips lines spanning NaN/extreme jumps so asymptotes don't draw vertical walls.
 */
function buildMeshLineGeometry(data: Surface3DData, box: BoxBounds): THREE.BufferGeometry | null {
  const count = data.vertices.length / 3;
  const n = data.gridSize ?? Math.round(Math.sqrt(count));
  if (n < 2 || n * n !== count) return null;
  const stride = Math.max(1, Math.ceil(n / 22));
  const v = data.vertices;
  const jumpLimit = Math.max(1e-3, (box.zMax - box.zMin) * 2.2);
  const pts: number[] = [];
  const idx = (ix: number, iy: number) => (ix * n + iy) * 3;
  const push = (a: number, b: number) => {
    const za = v[a + 2];
    const zb = v[b + 2];
    if (!Number.isFinite(za) || !Number.isFinite(zb)) return;
    if (Math.abs(za - zb) > jumpLimit) return;
    const pa = toBoxCoords(v[a], v[a + 1], za, box);
    const pb = toBoxCoords(v[b], v[b + 1], zb, box);
    pts.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2]);
  };
  for (let ix = 0; ix < n; ix += stride) {
    for (let iy = 0; iy < n - 1; iy++) push(idx(ix, iy), idx(ix, iy + 1));
  }
  for (let iy = 0; iy < n; iy += stride) {
    for (let ix = 0; ix < n - 1; ix++) push(idx(ix, iy), idx(ix + 1, iy));
  }
  if (pts.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

/**
 * Exact triangle-plane intersection segments for cross-section teaching demos.
 */
function buildSliceContourGeometry(
  surfaces: Surface3DData[],
  sliceAxis: SliceAxis,
  sliceValue: number,
  box: BoxBounds,
): THREE.BufferGeometry | null {
  if (sliceAxis === 'none' || !Number.isFinite(sliceValue)) return null;
  const axisIdx = sliceAxis === 'x' ? 0 : sliceAxis === 'y' ? 1 : 2;
  const pts: number[] = [];
  const eps = 1e-9;

  for (const s of surfaces) {
    const v = s.vertices;
    const idx = s.indices;
    for (let k = 0; k < idx.length; k += 3) {
      const i0 = idx[k] * 3;
      const i1 = idx[k + 1] * 3;
      const i2 = idx[k + 2] * 3;
      const tri: [number, number, number][] = [
        [v[i0], v[i0 + 1], v[i0 + 2]],
        [v[i1], v[i1 + 1], v[i1 + 2]],
        [v[i2], v[i2 + 1], v[i2 + 2]],
      ];
      const d = [
        tri[0][axisIdx] - sliceValue,
        tri[1][axisIdx] - sliceValue,
        tri[2][axisIdx] - sliceValue,
      ];
      const hits: [number, number, number][] = [];
      const edges: [number, number][] = [[0, 1], [1, 2], [2, 0]];
      for (const [a, b] of edges) {
        const da = d[a];
        const db = d[b];
        if (Math.abs(da) <= eps && Math.abs(db) <= eps) continue;
        if ((da <= 0 && db >= 0) || (da >= 0 && db <= 0)) {
          const denom = da - db;
          if (Math.abs(denom) < eps) continue;
          const t = da / denom;
          if (t < -eps || t > 1 + eps) continue;
          const pa = tri[a];
          const pb = tri[b];
          const hx = pa[0] + t * (pb[0] - pa[0]);
          const hy = pa[1] + t * (pb[1] - pa[1]);
          const hz = pa[2] + t * (pb[2] - pa[2]);
          if (
            hx >= box.xMin - 1e-4 && hx <= box.xMax + 1e-4 &&
            hy >= box.yMin - 1e-4 && hy <= box.yMax + 1e-4 &&
            hz >= box.zMin - 1e-4 && hz <= box.zMax + 1e-4
          ) {
            hits.push([hx, hy, hz]);
          }
        }
      }
      if (hits.length >= 2) {
        const p0 = toBoxCoords(hits[0][0], hits[0][1], hits[0][2], box);
        const p1 = toBoxCoords(hits[1][0], hits[1][1], hits[1][2], box);
        pts.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
      }
    }
  }

  if (pts.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

/* ------------------------------------------------------------------ */
/*  SurfaceMesh                                                        */
/* ------------------------------------------------------------------ */

interface SurfaceMeshProps {
  data: Surface3DData;
  wireframe: boolean;
  colorMode: 'height' | 'solid';
  showMeshLines: boolean;
  meshLineColor: string;
  box: BoxBounds;
  clippingPlanes: THREE.Plane[];
  surfaceCount: number;
}

function SurfaceMesh({
  data,
  wireframe,
  colorMode,
  showMeshLines,
  meshLineColor,
  box,
  clippingPlanes,
  surfaceCount,
}: SurfaceMeshProps) {
  const geometry = useMemo(() => {
    try {
      if (
        !data || !data.vertices || data.vertices.length < 3 ||
        data.vertices.length % 3 !== 0 ||
        !data.normals || data.normals.length !== data.vertices.length ||
        !data.indices || data.indices.length === 0
      ) {
        return emptyGeometry();
      }
      const g = new THREE.BufferGeometry();
      const v = data.vertices;
      const n = data.normals;
      const pos = new Float32Array(v.length);
      const nor = new Float32Array(n.length);
      for (let i = 0; i < v.length; i += 3) {
        pos[i] = v[i] - box.cx;
        pos[i + 1] = v[i + 1] - box.cy;
        pos[i + 2] = (v[i + 2] - box.cz) * box.zScale;
        const nx = n[i];
        const ny = n[i + 1];
        const nz = n[i + 2] / box.zScale;
        const len = Math.hypot(nx, ny, nz) || 1;
        nor[i] = nx / len;
        nor[i + 1] = ny / len;
        nor[i + 2] = nz / len;
      }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));

      // Color by height inside the visible box range when in height mode
      let colorAttr: Float32Array;
      if (colorMode === 'solid') {
        colorAttr = solidColorArray(v.length / 3, data.color);
      } else if (data.colors && data.colors.length === v.length) {
        colorAttr = data.colors;
      } else {
        colorAttr = solidColorArray(v.length / 3, data.color);
      }
      g.setAttribute('color', new THREE.BufferAttribute(colorAttr, 3));
      g.setIndex(new THREE.BufferAttribute(data.indices, 1));
      g.computeBoundingSphere();
      return g;
    } catch (err) {
      console.error('[Plot3DScene] surface geometry build failed', err);
      return emptyGeometry();
    }
  }, [data, colorMode, box]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  const meshLines = useMemo(
    () => (showMeshLines && !wireframe ? buildMeshLineGeometry(data, box) : null),
    [data, showMeshLines, wireframe, box],
  );
  useEffect(() => () => meshLines?.dispose(), [meshLines]);

  // Keep single surfaces 100% opaque so WebGL depth buffer eliminates ALL
  // self-occlusion / "格挡" transparency-sorting artifacts!
  const isTransparent = surfaceCount > 1;

  return (
    <>
      <mesh geometry={geometry}>
        <meshStandardMaterial
          vertexColors
          side={THREE.DoubleSide}
          wireframe={wireframe}
          flatShading={false}
          metalness={0.05}
          roughness={0.58}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
          clippingPlanes={clippingPlanes}
          clipShadows={false}
          transparent={isTransparent}
          opacity={isTransparent ? 0.88 : 1.0}
          depthWrite={!isTransparent}
        />
      </mesh>
      {meshLines && (
        <lineSegments geometry={meshLines}>
          <lineBasicMaterial
            color={meshLineColor}
            transparent
            opacity={0.32}
            depthWrite={false}
            clippingPlanes={clippingPlanes}
          />
        </lineSegments>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Nice tick helper                                                   */
/* ------------------------------------------------------------------ */

function niceTicksForRange(lo: number, hi: number, targetCount = 5): { step: number; values: number[] } {
  const span = hi - lo;
  if (!Number.isFinite(span) || span <= 1e-12) return { step: 1, values: [lo] };
  const rawStep = span / targetCount;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out: number[] = [];
  const start = Math.ceil(lo / step - 1e-9) * step;
  for (let v = start; v <= hi + 1e-9; v += step) {
    out.push(Math.abs(v) < 1e-9 ? 0 : v);
  }
  return { step, values: out };
}

function fmtTick(v: number, step: number): string {
  if (Math.abs(v) < 1e-9) return '0';
  if (step >= 1) return Math.round(v).toString();
  const decimals = Math.max(0, Math.min(3, -Math.floor(Math.log10(step))));
  return v.toFixed(decimals);
}

/* ------------------------------------------------------------------ */
/*  BoundingBox3D — Desmos/Mathematica outer box + edge ticks          */
/* ------------------------------------------------------------------ */

function BoundingBox3D({
  box,
  theme,
  showGrid,
  showAxes,
  showBox,
}: {
  box: BoxBounds;
  theme: 'dark' | 'light';
  showGrid: boolean;
  showAxes: boolean;
  showBox: boolean;
}) {
  const palette = THEME[theme];
  const { halfX: hx, halfY: hy, halfZ: hz } = box;

  const tx = useMemo(() => niceTicksForRange(box.xMin, box.xMax, 5), [box.xMin, box.xMax]);
  const ty = useMemo(() => niceTicksForRange(box.yMin, box.yMax, 5), [box.yMin, box.yMax]);
  const tz = useMemo(() => niceTicksForRange(box.zMin, box.zMax, 4), [box.zMin, box.zMax]);

  // Subtle floor grid geometry on the bottom plane (z = -hz)
  const floorMinorGeo = useMemo(() => {
    const pts: number[] = [];
    const nx = Math.max(4, Math.min(16, tx.values.length * 2));
    const ny = Math.max(4, Math.min(16, ty.values.length * 2));
    for (let i = 0; i <= nx; i++) {
      const x = -hx + (2 * hx * i) / nx;
      pts.push(x, -hy, -hz, x, hy, -hz);
    }
    for (let j = 0; j <= ny; j++) {
      const y = -hy + (2 * hy * j) / ny;
      pts.push(-hx, y, -hz, hx, y, -hz);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [hx, hy, hz, tx.values.length, ty.values.length]);
  useEffect(() => () => floorMinorGeo.dispose(), [floorMinorGeo]);

  // Outer wireframe cube (12 edges)
  const boxGeo = useMemo(() => {
    const corners: [number, number, number][] = [
      [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
      [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
    ];
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    const pts: number[] = [];
    for (const [a, b] of edges) pts.push(...corners[a], ...corners[b]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [hx, hy, hz]);
  useEffect(() => () => boxGeo.dispose(), [boxGeo]);

  const pad = Math.max(0.28, Math.max(hx, hy, hz) * 0.1);
  // Check if origin (0,0,0) lies inside the box for subtle interior reference axes
  const hasOriginX = box.yMin <= 0 && box.yMax >= 0 && box.zMin <= 0 && box.zMax >= 0;
  const hasOriginY = box.xMin <= 0 && box.xMax >= 0 && box.zMin <= 0 && box.zMax >= 0;
  const hasOriginZ = box.xMin <= 0 && box.xMax >= 0 && box.yMin <= 0 && box.yMax >= 0;
  const o = toBoxCoords(0, 0, 0, box);

  return (
    <group>
      {/* Floor grid at bottom face z = -hz */}
      {showGrid && (
        <lineSegments geometry={floorMinorGeo}>
          <lineBasicMaterial color={palette.floorGridMinor} transparent opacity={0.85} />
        </lineSegments>
      )}

      {/* Outer bounding box wireframe */}
      {showBox && (
        <lineSegments geometry={boxGeo}>
          <lineBasicMaterial color={palette.boxEdge} transparent opacity={0.75} />
        </lineSegments>
      )}

      {/* Colored origin axes inside box when enabled */}
      {showAxes && (
        <group>
          {hasOriginX && (
            <Line points={[[-hx, o[1], o[2]], [hx, o[1], o[2]]]} color={palette.axisX} lineWidth={1.6} transparent opacity={0.8} />
          )}
          {hasOriginY && (
            <Line points={[[o[0], -hy, o[2]], [o[0], hy, o[2]]]} color={palette.axisY} lineWidth={1.6} transparent opacity={0.8} />
          )}
          {hasOriginZ && (
            <Line points={[[o[0], o[1], -hz], [o[0], o[1], hz]]} color={palette.axisZ} lineWidth={1.6} transparent opacity={0.8} />
          )}
        </group>
      )}

      {/* Outer-edge ticks & labels (clean, zero overlap with surface!) */}
      {showAxes && (
        <group>
          {/* X ticks along bottom front edge (y = -hy, z = -hz) */}
          {tx.values.map((v, i) => {
            const x = v - box.cx;
            return (
              <SpriteLabel
                key={`tx-${i}`}
                position={[x, -hy - pad * 0.9, -hz - pad * 0.25]}
                text={fmtTick(v, tx.step)}
                color={palette.tickLabel}
                outlineColor={palette.labelOutline}
                fontSizePx={24}
                scaleFactor={0.028}
              />
            );
          })}
          <SpriteLabel
            position={[0, -hy - pad * 2.1, -hz - pad * 0.35]}
            text="x"
            color={palette.axisX}
            outlineColor={palette.labelOutline}
            fontSizePx={30}
            scaleFactor={0.036}
            bold
          />

          {/* Y ticks along bottom right edge (x = +hx, z = -hz) */}
          {ty.values.map((v, i) => {
            const y = v - box.cy;
            return (
              <SpriteLabel
                key={`ty-${i}`}
                position={[hx + pad * 0.9, y, -hz - pad * 0.25]}
                text={fmtTick(v, ty.step)}
                color={palette.tickLabel}
                outlineColor={palette.labelOutline}
                fontSizePx={24}
                scaleFactor={0.028}
              />
            );
          })}
          <SpriteLabel
            position={[hx + pad * 2.1, 0, -hz - pad * 0.35]}
            text="y"
            color={palette.axisY}
            outlineColor={palette.labelOutline}
            fontSizePx={30}
            scaleFactor={0.036}
            bold
          />

          {/* Z ticks along front-left vertical edge (x = -hx, y = -hy) */}
          {tz.values.map((v, i) => {
            const z = (v - box.cz) * box.zScale;
            return (
              <SpriteLabel
                key={`tz-${i}`}
                position={[-hx - pad * 0.95, -hy - pad * 0.25, z]}
                text={fmtTick(v, tz.step)}
                color={palette.tickLabel}
                outlineColor={palette.labelOutline}
                fontSizePx={24}
                scaleFactor={0.028}
              />
            );
          })}
          <SpriteLabel
            position={[-hx - pad * 1.9, -hy - pad * 0.35, 0]}
            text="z"
            color={palette.axisZ}
            outlineColor={palette.labelOutline}
            fontSizePx={30}
            scaleFactor={0.036}
            bold
          />
        </group>
      )}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/*  SlicePlane3D — interactive cross-section plane + intersection line */
/* ------------------------------------------------------------------ */

function SlicePlane3D({
  surfaces,
  sliceAxis,
  sliceValue,
  box,
  theme,
}: {
  surfaces: Surface3DData[];
  sliceAxis: SliceAxis;
  sliceValue: number;
  box: BoxBounds;
  theme: 'dark' | 'light';
}) {
  const palette = THEME[theme];

  const contourGeo = useMemo(
    () => buildSliceContourGeometry(surfaces, sliceAxis, sliceValue, box),
    [surfaces, sliceAxis, sliceValue, box],
  );
  useEffect(() => () => contourGeo?.dispose(), [contourGeo]);

  if (sliceAxis === 'none') return null;

  const clamped =
    sliceAxis === 'x'
      ? Math.max(box.xMin, Math.min(box.xMax, sliceValue))
      : sliceAxis === 'y'
        ? Math.max(box.yMin, Math.min(box.yMax, sliceValue))
        : Math.max(box.zMin, Math.min(box.zMax, sliceValue));

  const { halfX: hx, halfY: hy, halfZ: hz } = box;
  let pos: [number, number, number] = [0, 0, 0];
  let rot: [number, number, number] = [0, 0, 0];
  let planeArgs: [number, number] = [2 * hx, 2 * hy];

  if (sliceAxis === 'x') {
    pos = [clamped - box.cx, 0, 0];
    rot = [0, Math.PI / 2, 0];
    planeArgs = [2 * hz, 2 * hy];
  } else if (sliceAxis === 'y') {
    pos = [0, clamped - box.cy, 0];
    rot = [Math.PI / 2, 0, 0];
    planeArgs = [2 * hx, 2 * hz];
  } else {
    pos = [0, 0, (clamped - box.cz) * box.zScale];
    rot = [0, 0, 0];
    planeArgs = [2 * hx, 2 * hy];
  }

  return (
    <group>
      <mesh position={pos} rotation={rot} renderOrder={5}>
        <planeGeometry args={planeArgs} />
        <meshBasicMaterial
          color={palette.slicePlane}
          side={THREE.DoubleSide}
          transparent
          opacity={0.18}
          depthWrite={false}
        />
      </mesh>
      {contourGeo && (
        <lineSegments geometry={contourGeo} renderOrder={15}>
          <lineBasicMaterial
            color={palette.sliceContour}
            depthTest={false}
            depthWrite={false}
          />
        </lineSegments>
      )}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/*  CaptureBridge & Camera controllers                                 */
/* ------------------------------------------------------------------ */

function CaptureBridge({ captureRef }: { captureRef: MutableRefObject<CaptureFn | null> }) {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    captureRef.current = () => {
      try {
        gl.render(scene, camera);
        return gl.domElement;
      } catch (err) {
        console.error('[Plot3DScene] capture failed', err);
        return null;
      }
    };
    return () => {
      captureRef.current = null;
    };
  }, [gl, scene, camera, captureRef]);
  return null;
}

/**
 * 相机与渲染器属于 three.js 的命令式对象，只能在 effect 里改它们的属性。
 * 抽到组件外做 helper，避免 React Compiler 的 immutability 规则把
 * 「修改 hook 返回对象」误判成渲染期状态变更。
 */
function applyCameraFit(
  camera: THREE.PerspectiveCamera,
  dir: Vec3,
  d: number,
  up: Vec3,
): void {
  camera.up.set(up[0], up[1], up[2]);
  camera.position.set(dir[0] * d, dir[1] * d, dir[2] * d);
  camera.near = Math.max(0.01, d / 200);
  camera.far = Math.max(100, d * 8);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
}

function configureRenderer(gl: THREE.WebGLRenderer, bg: string): void {
  gl.localClippingEnabled = true;
  gl.setClearColor(new THREE.Color(bg), 1);
}

function CameraFit({
  sceneKey,
  resetSignal,
  dir,
  half,
  up,
}: {
  sceneKey: string;
  resetSignal: number;
  dir: Vec3;
  half: Vec3;
  up: Vec3;
}) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as
    | { target: { set: (x: number, y: number, z: number) => void }; update?: () => void }
    | null;
  const lastKey = useRef<string>('');

  useEffect(() => {
    if (size.width === 0 || size.height === 0) return;
    const key = `${sceneKey}\u0000${resetSignal}\u0000${up.join(',')}`;
    if (key === lastKey.current) return;
    lastKey.current = key;
    const d = fitDistance(dir, half, CAMERA_FOV, size.width / size.height, up);
    applyCameraFit(camera as THREE.PerspectiveCamera, dir, d, up);
    controls?.target.set(0, 0, 0);
    controls?.update?.();
    invalidate();
  }, [sceneKey, resetSignal, dir, half, up, camera, size.width, size.height, controls]);

  return null;
}

function CameraPreset({
  preset,
  presetSignal,
  dir,
  half,
  up,
}: {
  preset: 'iso' | 'top' | 'front' | 'side' | null;
  presetSignal: number;
  dir: Vec3;
  half: Vec3;
  up: Vec3;
}) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as
    | { target: { set: (x: number, y: number, z: number) => void }; update?: () => void }
    | null;

  useEffect(() => {
    if (!preset || size.width === 0 || size.height === 0) return;
    const d = fitDistance(dir, half, CAMERA_FOV, size.width / size.height, up);
    camera.up.set(up[0], up[1], up[2]);
    camera.position.set(dir[0] * d, dir[1] * d, dir[2] * d);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    controls?.target.set(0, 0, 0);
    controls?.update?.();
    invalidate();
  }, [preset, presetSignal, dir, half, up, camera, size.width, size.height, controls]);

  return null;
}

function WebGLContextGuard() {
  const { gl } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const handleLost = (e: Event) => {
      e.preventDefault();
      console.warn('[Plot3DScene] WebGL context lost');
    };
    const handleRestored = () => {
      gl.resetState();
      invalidate();
    };
    canvas.addEventListener('webglcontextlost', handleLost);
    canvas.addEventListener('webglcontextrestored', handleRestored);
    return () => {
      canvas.removeEventListener('webglcontextlost', handleLost);
      canvas.removeEventListener('webglcontextrestored', handleRestored);
    };
  }, [gl]);
  return null;
}

/* ------------------------------------------------------------------ */
/*  Scene contents                                                     */
/* ------------------------------------------------------------------ */

interface SceneContentsProps {
  surfaces: Surface3DData[];
  theme: 'dark' | 'light';
  showAxes: boolean;
  showGrid: boolean;
  wireframe: boolean;
  autoRotate: boolean;
  colorMode: 'height' | 'solid';
  upAxis: 'y' | 'z';
  resetSignal: number;
  showMeshLines: boolean;
  showBox: boolean;
  zBounds?: [number, number] | null;
  sliceAxis: SliceAxis;
  sliceValue: number;
  cameraPreset: 'iso' | 'top' | 'front' | 'side' | null;
  captureRef?: MutableRefObject<CaptureFn | null>;
}

function SceneContents({
  surfaces,
  theme,
  showAxes,
  showGrid,
  wireframe,
  autoRotate,
  colorMode,
  upAxis,
  resetSignal,
  showMeshLines,
  showBox,
  zBounds,
  sliceAxis,
  sliceValue,
  cameraPreset,
  captureRef,
}: SceneContentsProps) {
  const palette = THEME[theme];
  const { gl, size: viewSize } = useThree();
  const controlsRef = useRef<{ update?: () => void } | null>(null);

  // Ensure background & local clipping stay enabled immediately.
  useEffect(() => {
    configureRenderer(gl, palette.bg);
    invalidate();
    const raf = requestAnimationFrame(() => invalidate());
    return () => cancelAnimationFrame(raf);
  }, [
    gl,
    palette.bg,
    surfaces,
    theme,
    showAxes,
    showGrid,
    showBox,
    wireframe,
    colorMode,
    upAxis,
    resetSignal,
    showMeshLines,
    zBounds,
    sliceAxis,
    sliceValue,
    cameraPreset,
    viewSize.width,
    viewSize.height,
  ]);

  // Compute centered bounding box covering all visible surfaces.
  const box = useMemo<BoxBounds>(() => {
    let xMin = Infinity, xMax = -Infinity;
    let yMin = Infinity, yMax = -Infinity;
    let zMin = Infinity, zMax = -Infinity;
    for (const s of surfaces) {
      xMin = Math.min(xMin, s.xRange[0], s.xRange[1]);
      xMax = Math.max(xMax, s.xRange[0], s.xRange[1]);
      yMin = Math.min(yMin, s.yRange[0], s.yRange[1]);
      yMax = Math.max(yMax, s.yRange[0], s.yRange[1]);
      if (s.validTriangleCount > 0) {
        const zr = s.zDisplayRange ?? s.zRange;
        zMin = Math.min(zMin, zr[0]);
        zMax = Math.max(zMax, zr[1]);
      }
    }
    if (!Number.isFinite(xMin) || xMax <= xMin) { xMin = -5; xMax = 5; }
    if (!Number.isFinite(yMin) || yMax <= yMin) { yMin = -5; yMax = 5; }
    if (zBounds && Number.isFinite(zBounds[0]) && Number.isFinite(zBounds[1]) && zBounds[1] > zBounds[0]) {
      zMin = zBounds[0];
      zMax = zBounds[1];
    } else if (!Number.isFinite(zMin) || zMax <= zMin) {
      zMin = -1;
      zMax = 1;
    } else {
      // Small vertical padding so peaks/troughs never kiss the box wall
      const pad = Math.max(0.05, (zMax - zMin) * 0.06);
      zMin -= pad;
      zMax += pad;
    }
    const sx = xMax - xMin;
    const sy = yMax - yMin;
    const sz = zMax - zMin;
    const maxXY = Math.max(sx, sy);
    // Mathematica-style automatic box ratio (z height ≈ 0.65 × max(x, y) span)
    const targetSZ = Math.max(0.5, maxXY * 0.65);
    const zScale = Math.max(0.01, Math.min(12, targetSZ / Math.max(sz, 1e-6)));
    return {
      xMin, xMax, yMin, yMax, zMin, zMax,
      cx: (xMin + xMax) / 2,
      cy: (yMin + yMax) / 2,
      cz: (zMin + zMax) / 2,
      sx, sy, sz, zScale,
      halfX: sx / 2,
      halfY: sy / 2,
      halfZ: (sz * zScale) / 2,
    };
  }, [surfaces, zBounds]);

  // Hardware clipping planes matching the centered box — transformed into WORLD space
  // so Y-up mode (`rotation=[-PI/2, 0, 0]`) clips accurately along the rotated walls!
  const clippingPlanes = useMemo(() => {
    const eps = 0.02;
    const planes = [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), box.halfX + eps),
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), box.halfX + eps),
      new THREE.Plane(new THREE.Vector3(0, 1, 0), box.halfY + eps),
      new THREE.Plane(new THREE.Vector3(0, -1, 0), box.halfY + eps),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), box.halfZ + eps),
      new THREE.Plane(new THREE.Vector3(0, 0, -1), box.halfZ + eps),
    ];
    if (upAxis === 'y') {
      const m = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
      for (const p of planes) p.applyMatrix4(m);
    }
    return planes;
  }, [box.halfX, box.halfY, box.halfZ, upAxis]);

  const sceneKey = useMemo(
    () => surfaces.map((s) => `${s.expression}|${s.xRange.join(',')}|${s.yRange.join(',')}`).join('\u0000'),
    [surfaces],
  );

  const upVec = useMemo<Vec3>(() => (upAxis === 'z' ? [0, 0, 1] : [0, 1, 0]), [upAxis]);
  const viewDir = useMemo<Vec3>(() => unit(DEFAULT_VIEW_DIR[upAxis]), [upAxis]);
  const halfExtents = useMemo<Vec3>(() => {
    const mx = box.halfX * 1.24;
    const my = box.halfY * 1.24;
    const mz = box.halfZ * 1.24;
    return upAxis === 'z' ? [mx, my, mz] : [mx, mz, my];
  }, [upAxis, box.halfX, box.halfY, box.halfZ]);
  const aspect = viewSize.width / Math.max(1, viewSize.height);
  const fitD = fitDistance(viewDir, halfExtents, CAMERA_FOV, aspect, upVec);

  const presetDir = useMemo<Vec3 | null>(() => {
    const e = 0.001;
    if (cameraPreset === 'iso') return viewDir;
    if (cameraPreset === 'top') return unit(upAxis === 'z' ? [e, e, 1] : [e, 1, e]);
    if (cameraPreset === 'front') return unit(upAxis === 'z' ? [0, -1, 0] : [0, 0, 1]);
    if (cameraPreset === 'side') return [1, 0, 0];
    return null;
  }, [cameraPreset, upAxis, viewDir]);

  // Apply real coordinate rotation so math +Z points up along scene +Y in Y-up mode.
  const worldRotation: [number, number, number] = upAxis === 'y' ? [-Math.PI / 2, 0, 0] : [0, 0, 0];

  return (
    <>
      <color attach="background" args={[palette.bg]} />

      {/* Crisp, balanced studio lighting for clear surface curvature */}
      <ambientLight intensity={theme === 'dark' ? 0.58 : 0.68} />
      <hemisphereLight
        color="#ffffff"
        groundColor={theme === 'dark' ? '#3a3630' : '#d6d1c6'}
        intensity={theme === 'dark' ? 0.35 : 0.42}
      />
      <directionalLight
        position={[fitD * 1.2, -fitD * 0.8, fitD * 1.4]}
        intensity={theme === 'dark' ? 0.9 : 0.78}
        color="#fffdf8"
      />
      <directionalLight
        position={[-fitD * 1.1, fitD * 0.9, fitD * 0.5]}
        intensity={0.32}
        color="#dbeafe"
      />

      {/* Math world group — Z-up internally, rotated when upAxis === 'y' */}
      <group rotation={worldRotation}>
        {surfaces.map((s, i) => (
          <SurfaceMesh
            key={`surf-${i}-${s.expression}`}
            data={s}
            wireframe={wireframe}
            colorMode={colorMode}
            showMeshLines={showMeshLines}
            meshLineColor={palette.meshLine}
            box={box}
            clippingPlanes={clippingPlanes}
            surfaceCount={surfaces.length}
          />
        ))}

        <BoundingBox3D
          box={box}
          theme={theme}
          showGrid={showGrid}
          showAxes={showAxes}
          showBox={showBox}
        />

        <SlicePlane3D
          surfaces={surfaces}
          sliceAxis={sliceAxis}
          sliceValue={sliceValue}
          box={box}
          theme={theme}
        />
      </group>

      <OrbitControls
        ref={(r) => {
          controlsRef.current = r as unknown as { update?: () => void } | null;
        }}
        enableZoom
        enablePan
        enableRotate
        enableDamping
        dampingFactor={0.08}
        autoRotate={autoRotate}
        autoRotateSpeed={1.2}
        minDistance={Math.max(0.5, fitD * 0.12)}
        maxDistance={Math.max(40, fitD * 3.5)}
        target={[0, 0, 0]}
        makeDefault
      />

      <CameraFit sceneKey={sceneKey} resetSignal={resetSignal} dir={viewDir} half={halfExtents} up={upVec} />
      {presetDir && (
        <CameraPreset preset={cameraPreset} presetSignal={resetSignal} dir={presetDir} half={halfExtents} up={upVec} />
      )}
      {captureRef && <CaptureBridge captureRef={captureRef} />}
      <WebGLContextGuard />
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Exported Canvas wrapper                                           */
/* ------------------------------------------------------------------ */

export function Plot3DScene({
  surfaces,
  theme,
  showAxes,
  showGrid,
  wireframe,
  autoRotate = false,
  colorMode = 'height',
  upAxis = 'z',
  resetSignal = 0,
  showMeshLines = true,
  showBox = true,
  zBounds = null,
  sliceAxis = 'none',
  sliceValue = 0,
  cameraPreset = null,
  captureRef,
}: Plot3DSceneProps) {
  const frameloop = autoRotate ? 'always' : 'demand';
  const [mountKey, setMountKey] = useState(0);
  const [webglOk, setWebglOk] = useState<boolean | null>(null);

  useEffect(() => {
    setWebglOk(isWebGLAvailable());
  }, []);

  if (webglOk === null) {
    return <div className="h-full w-full bg-background/40" aria-hidden />;
  }

  if (!webglOk) {
    return (
      <div className="grid h-full w-full place-items-center bg-background p-6 text-center">
        <div className="space-y-2">
          <div className="text-sm font-medium text-foreground">WebGL 不可用</div>
          <p className="max-w-sm text-xs text-muted-foreground">
            当前环境无法创建 WebGL 上下文，3D 绘图不可用。请检查显卡驱动是否正常、浏览器是否禁用了硬件加速。
          </p>
        </div>
      </div>
    );
  }

  return (
    <SceneErrorBoundary onRetry={() => setMountKey((k) => k + 1)}>
      <div className="plot-3d-scene-root h-full w-full">
        <Canvas
          key={mountKey}
          camera={{
            position: upAxis === 'z' ? [12, -14, 10] : [12, 10, 14],
            up: upAxis === 'z' ? [0, 0, 1] : [0, 1, 0],
            fov: CAMERA_FOV,
            near: 0.1,
            far: 200,
          }}
          dpr={[1, 2]}
          frameloop={frameloop}
          gl={{
            antialias: true,
            alpha: false,
            preserveDrawingBuffer: true,
          }}
          onCreated={({ gl }) => {
            gl.localClippingEnabled = true;
            gl.setClearColor(new THREE.Color(THEME[theme].bg), 1);
          }}
          style={{ width: '100%', height: '100%', touchAction: 'none' }}
        >
          <SceneContents
            surfaces={surfaces}
            theme={theme}
            showAxes={showAxes}
            showGrid={showGrid}
            wireframe={wireframe}
            autoRotate={autoRotate}
            colorMode={colorMode}
            upAxis={upAxis}
            resetSignal={resetSignal}
            showMeshLines={showMeshLines}
            showBox={showBox}
            zBounds={zBounds}
            sliceAxis={sliceAxis}
            sliceValue={sliceValue}
            cameraPreset={cameraPreset}
            captureRef={captureRef}
          />
        </Canvas>
      </div>
    </SceneErrorBoundary>
  );
}
