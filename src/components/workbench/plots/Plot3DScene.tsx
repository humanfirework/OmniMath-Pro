'use client';

/**
 * OmniMath Pro — 3D Plot Scene (react-three-fiber).
 *
 * The interactive 3D viewport. Wraps `<Canvas>` from `@react-three/fiber`
 * with `<OrbitControls>` from drei so the user can freely orbit, zoom,
 * and pan the surface — addressing the user complaint that 3D plots were
 * "just a static image" and "not observable".
 *
 * Props:
 *   - surfaces: Surface3DData[]   — one or more sampled surfaces to render.
 *   - theme: 'dark' | 'light'     — drives background + grid + label colors.
 *   - showAxes: boolean           — X / Y / Z axis lines with labels and ticks.
 *   - showGrid: boolean           — ground grid plane.
 *   - wireframe: boolean          — render surfaces as wireframe instead of solid.
 *   - autoRotate: boolean         — OrbitControls auto-rotate.
 *   - colorMode: 'height' | 'solid' — height-based gradient vs solid per-surface color.
 *   - resetSignal: number         — increment to force the camera back to default.
 *
 * Architecture:
 *   - `<Canvas>` mounts the WebGLRenderer. `frameloop="demand"` when not
 *     auto-rotating so the GPU sleeps between user interactions.
 *   - `<OrbitControls>` from drei wires up mouse / touch interaction. We
 *     stash a ref so the "reset camera" button can call `.reset()`.
 *   - Each surface is a `<SurfaceMesh>` — a memoized `<mesh>` that builds
 *     its `BufferGeometry` from the `Surface3DData` Float32Arrays.
 *   - `<Axes3D>` builds labeled axis lines + ticks via drei `<Text>`
 *     (troika text) — X axis teal, Y axis amber, Z axis rose to match the
 *     design system. NO pure-RGB primary colors.
 *   - `<Grid3D>` uses drei `<Grid>` for a subtle floor grid.
 *   - Lighting: ambient + directional + colored point lights for a
 *     teal/rose rim that gives surfaces a premium feel.
 *
 * Robustness:
 *   - WebGL availability is probed ONCE at module load. If the browser
 *     cannot create a WebGL2 (or WebGL1) context, we render a friendly
 *     fallback instead of mounting `<Canvas>` (which would throw and
 *     crash the whole app — previously the top cause of "绘图即崩溃").
 *   - SurfaceMesh validates Float32Array lengths before handing them to
 *     three.js BufferAttribute, so a malformed Surface3DData cannot
 *     trigger a WebGL error.
 */

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { Canvas, useThree, useFrame, invalidate } from '@react-three/fiber';
import { OrbitControls, Grid, Text, Line, Billboard } from '@react-three/drei';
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

export interface Plot3DSceneProps {
  surfaces: Surface3DData[];
  theme: 'dark' | 'light';
  showAxes: boolean;
  showGrid: boolean;
  wireframe: boolean;
  autoRotate?: boolean;
  colorMode?: 'height' | 'solid';
  /** Camera up axis — `y` matches three.js default; `z` gives the math-style z-up view. */
  upAxis?: 'y' | 'z';
  /** Bump this number to force the camera back to its default position. */
  resetSignal?: number;
  /** 在曲面之上叠加四边形网格线（默认开，数学软件的经典外观）。 */
  showMeshLines?: boolean;
  /** 视角预设：等轴测 / 俯视 / 正视 / 侧视。改变时把相机移到对应方位。 */
  cameraPreset?: 'iso' | 'top' | 'front' | 'side' | null;
  /** T6: 命令式截图 ref — 调用 captureRef.current() 会强制渲染一帧并返回
   * PNG data URL。用于绕过 `preserveDrawingBuffer:false` 导致的黑屏导出。 */
  captureRef?: MutableRefObject<CaptureFn | null>;
}

/* ------------------------------------------------------------------ */
/*  Theme palette                                                      */
/* ------------------------------------------------------------------ */

const THEME = {
  dark: {
    bg: '#1e1e1e',
    gridColor: '#4a4a52',
    gridSection: '#33333a',
    axisLabel: '#e2e0dc',
    tickLabel: '#a8a8b0',
    fogColor: '#1e1e1e',
    fogNear: 14,
    fogFar: 40,
    axisX: '#60a5fa',
    axisY: '#4ade80',
    axisZ: '#f87171',
  },
  light: {
    bg: '#fafafa',
    gridColor: '#b9b9c2',
    gridSection: '#d7d7de',
    axisLabel: '#2f2f36',
    tickLabel: '#61616b',
    fogColor: '#fafafa',
    fogNear: 16,
    fogFar: 44,
    axisX: '#2563eb',
    axisY: '#16a34a',
    axisZ: '#dc2626',
  },
};

/* ------------------------------------------------------------------ */
/*  SurfaceMesh                                                        */
/* ------------------------------------------------------------------ */

interface SurfaceMeshProps {
  data: Surface3DData;
  wireframe: boolean;
  colorMode: 'height' | 'solid';
  /** 在曲面之上叠加四边形网格线（数学软件的经典外观）。 */
  showMeshLines: boolean;
  meshLineColor: string;
  /**
   * z 轴视觉缩放：把数学上的 z 值压/拉到合适的显示高度（类似
   * Mathematica 的自适应 BoxRatios），避免 z 范围远大于 x/y 时曲面被
   * 拉成一根细柱、或 z 很小的时候被压成薄片。刻度标签仍显示真实 z 值。
   */
  zScale?: number;
}

/** Build an empty (non-rendering) geometry — used as a fallback. */
function emptyGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(3), 3));
  return g;
}

/**
 * 从曲面顶点网格生成「网格线」几何。
 *
 * 不用 `wireframe: true`：那会把每个三角形的对角线也画出来，看起来像
 * 三角网；数学软件的经典外观是**四边形网格**（行线 + 列线）。这里按
 * 顶点排布（N×N）抽行/列，并按 stride 抽样把线数控制在 ~24 条/方向。
 */
function buildMeshLineGeometry(data: Surface3DData, zScale = 1): THREE.BufferGeometry | null {
  const count = data.vertices.length / 3;
  const n = Math.round(Math.sqrt(count));
  if (n < 2 || n * n !== count) return null;
  const stride = Math.max(1, Math.ceil(n / 24));
  const v = data.vertices;
  const pts: number[] = [];
  const idx = (ix: number, iy: number) => (iy * n + ix) * 3;
  const push = (a: number, b: number) => {
    pts.push(v[a], v[a + 1], v[a + 2] * zScale, v[b], v[b + 1], v[b + 2] * zScale);
  };
  for (let iy = 0; iy < n; iy += stride) {
    for (let ix = 0; ix < n - 1; ix++) push(idx(ix, iy), idx(ix + 1, iy));
  }
  for (let ix = 0; ix < n; ix += stride) {
    for (let iy = 0; iy < n - 1; iy++) push(idx(ix, iy), idx(ix, iy + 1));
  }
  if (pts.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

function SurfaceMesh({ data, wireframe, colorMode, showMeshLines, meshLineColor, zScale = 1 }: SurfaceMeshProps) {
  // Build the BufferGeometry attributes. Memoized so we don't recreate
  // Float32Arrays / Uint32Arrays on every render — only when the surface
  // data or color mode actually changes.
  const geometry = useMemo(() => {
    try {
      // Defensive: validate lengths so a malformed Surface3DData cannot
      // trigger a three.js error that would bubble up and crash the app.
      if (
        !data || !data.vertices || data.vertices.length < 3 ||
        data.vertices.length % 3 !== 0 ||
        !data.normals || data.normals.length !== data.vertices.length ||
        !data.indices || data.indices.length === 0
      ) {
        // Return an empty geometry — the mesh will simply not render.
        return emptyGeometry();
      }
      const g = new THREE.BufferGeometry();
      if (zScale !== 1) {
        // 视觉缩放 z：位置 z × zScale；法线按逆转置变换 (nx, ny, nz/zScale)
        // 再归一化，保证非均匀缩放后的光照方向仍然正确。
        const scaledPos = new Float32Array(data.vertices.length);
        const scaledNor = new Float32Array(data.normals.length);
        for (let i = 0; i < data.vertices.length; i += 3) {
          scaledPos[i] = data.vertices[i];
          scaledPos[i + 1] = data.vertices[i + 1];
          scaledPos[i + 2] = data.vertices[i + 2] * zScale;
          const nx = data.normals[i];
          const ny = data.normals[i + 1];
          const nz = data.normals[i + 2] / zScale;
          const len = Math.hypot(nx, ny, nz) || 1;
          scaledNor[i] = nx / len;
          scaledNor[i + 1] = ny / len;
          scaledNor[i + 2] = nz / len;
        }
        g.setAttribute('position', new THREE.BufferAttribute(scaledPos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(scaledNor, 3));
      } else {
        g.setAttribute('position', new THREE.BufferAttribute(data.vertices, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      }
      const colorAttr =
        colorMode === 'solid'
          ? solidColorArray(data.vertices.length / 3, data.color)
          : data.colors;
      g.setAttribute('color', new THREE.BufferAttribute(
        colorAttr && colorAttr.length === data.vertices.length
          ? colorAttr
          : solidColorArray(data.vertices.length / 3, data.color),
        3,
      ));
      g.setIndex(new THREE.BufferAttribute(data.indices, 1));
      g.computeBoundingSphere();
      return g;
    } catch (err) {
      // Never let a geometry-building failure unmount the whole Canvas.
      console.error('[Plot3DScene] surface geometry build failed', err);
      return emptyGeometry();
    }
  }, [data, colorMode, zScale]);

  // Dispose of the old geometry when it changes to avoid GPU memory leaks.
  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  // 网格线几何：只在「曲面」模式下叠加，线框模式本身已经是线。
  const meshLines = useMemo(
    () => (showMeshLines && !wireframe ? buildMeshLineGeometry(data, zScale) : null),
    [data, showMeshLines, wireframe, zScale],
  );
  useEffect(() => {
    return () => {
      meshLines?.dispose();
    };
  }, [meshLines]);

  return (
    <>
      <mesh geometry={geometry}>
        <meshStandardMaterial
          vertexColors
          side={THREE.DoubleSide}
          wireframe={wireframe}
          flatShading={false}
          metalness={0.0}
          roughness={0.72}
          transparent
          opacity={0.98}
        />
      </mesh>
      {meshLines && (
        <lineSegments geometry={meshLines}>
          <lineBasicMaterial
            color={meshLineColor}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </lineSegments>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  AxisLine — thick colored line via drei <Line>                     */
/* ------------------------------------------------------------------ */

interface AxisLineProps {
  from: [number, number, number];
  to: [number, number, number];
  color: string;
  lineWidth?: number;
}

function AxisLine({ from, to, color, lineWidth = 2 }: AxisLineProps) {
  return (
    <Line
      points={[from, to]}
      color={color}
      lineWidth={lineWidth}
      transparent
      opacity={0.95}
    />
  );
}

/* ------------------------------------------------------------------ */
/*  TickMark — small perpendicular tick at an axis position           */
/* ------------------------------------------------------------------ */

interface TickMarkProps {
  position: [number, number, number];
  axis: 'x' | 'y' | 'z';
  color: string;
  length?: number;
}

function TickMark({ position, axis, color, length = 0.14 }: TickMarkProps) {
  const from: [number, number, number] = [...position] as [number, number, number];
  const to: [number, number, number] = [...position] as [number, number, number];
  if (axis === 'x') {
    from[2] -= length;
    to[2] += length;
  } else if (axis === 'y') {
    from[0] -= length;
    to[0] += length;
  } else {
    from[0] -= length;
    to[0] += length;
  }
  return <AxisLine from={from} to={to} color={color} lineWidth={1.5} />;
}

/* ------------------------------------------------------------------ */
/*  BillboardLabel — text that always faces the camera with           */
/*  screen-space constant size (independent of zoom level)            */
/* ------------------------------------------------------------------ */

interface BillboardLabelProps {
  position: [number, number, number];
  text: string;
  color: string;
  outlineColor: string;
  /** Desired font size in screen pixels (will be scaled by camera distance). */
  pixelSize?: number;
  outlineWidth?: number;
}

function BillboardLabel({
  position,
  text,
  color,
  outlineColor,
  pixelSize = 14,
  outlineWidth = 0.04,
}: BillboardLabelProps) {
  const { camera } = useThree();
  const textRef = useRef<any>(null);
  const posVec = useMemo(() => new THREE.Vector3(...position), [position]);
  const lastDistanceRef = useRef(0);

  // Update fontSize based on camera distance — but only when distance
  // changes by >5%, to avoid updating 24 labels × 60fps unnecessarily.
  // Guarded: a throw inside a useFrame callback propagates through the
  // fiber render loop and can unmount the whole Canvas (blank panel).
  useFrame(() => {
    try {
      if (!textRef.current) return;
      const distance = camera.position.distanceTo(posVec);
      if (lastDistanceRef.current > 0) {
        const ratio = distance / lastDistanceRef.current;
        if (ratio > 0.95 && ratio < 1.05) return; // skip — barely changed
      }
      lastDistanceRef.current = distance;
      const worldSize = (pixelSize * distance) / 280;
      textRef.current.fontSize = worldSize;
    } catch (err) {
      // Never let a label-sizing failure kill the render loop.
      console.error('[Plot3DScene] BillboardLabel frame error', err);
    }
  });

  return (
    <Billboard position={position}>
      <Text
        ref={textRef}
        font="/fonts/inter-latin-600-normal.ttf"
        fontSize={0.3}
        color={color}
        anchorX="center"
        anchorY="middle"
        outlineWidth={outlineWidth}
        outlineColor={outlineColor}
        // 刻度/轴名永远画在曲面之上：否则曲面一大就把轴端文字挡住，
        // 3D 图会变得难以判读。
        material-depthTest={false}
        material-depthWrite={false}
        renderOrder={20}
      >
        {text}
      </Text>
    </Billboard>
  );
}

/* ------------------------------------------------------------------ */
/*  Axes3D — labeled X / Y / Z lines with tick marks                  */
/* ------------------------------------------------------------------ */

interface Axes3DProps {
  /** Half-extent of the X axis (axis runs from -sizeX to +sizeX). */
  sizeX: number;
  /** Half-extent of the Y axis. */
  sizeY: number;
  /** T5: Half-extent of the Z axis — derived from actual surface zRange. */
  sizeZ: number;
  /** 视觉缩放系数：z 坐标 × zScale 后进入场景（刻度标签仍是真实值）。 */
  zScale: number;
  theme: 'dark' | 'light';
}

/** Compute a "nice" tick step + tick values for a symmetric [-size, +size] axis. */
function niceTicks(size: number, targetCount = 6): { step: number; values: number[] } {
  const rawStep = (2 * size) / targetCount;
  if (!Number.isFinite(rawStep) || rawStep <= 0) return { step: 1, values: [0] };
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = -Math.floor(size / step) * step; v <= size + 1e-9; v += step) {
    if (Math.abs(v) > size + 1e-9) continue;
    out.push(Math.abs(v) < 1e-9 ? 0 : v);
  }
  return { step, values: out };
}

function Axes3D({ sizeX, sizeY, sizeZ, zScale, theme }: Axes3DProps) {
  const palette = THEME[theme];
  const zHalf = sizeZ * zScale;

  // 各轴独立计算刻度，避免共用 size 导致 Z 轴刻度与数据脱节。
  const tx = useMemo(() => niceTicks(sizeX, 6), [sizeX]);
  const ty = useMemo(() => niceTicks(sizeY, 6), [sizeY]);
  const tz = useMemo(() => niceTicks(sizeZ, 3), [sizeZ]);

  // Tick label offset — based on the largest visual axis so labels stay readable.
  const tickOffset = Math.max(0.28, Math.max(sizeX, sizeY, zHalf) * 0.045);
  const labelZ = tickOffset * 0.45;

  return (
    <group>
      {/* X axis line */}
      <AxisLine from={[-sizeX, 0, 0]} to={[sizeX, 0, 0]} color={palette.axisX} lineWidth={2.4} />
      {/* Y axis line */}
      <AxisLine from={[0, -sizeY, 0]} to={[0, sizeY, 0]} color={palette.axisY} lineWidth={2.4} />
      {/* Z axis line (visual length is zHalf; ticks show true z values) */}
      <AxisLine from={[0, 0, -zHalf]} to={[0, 0, zHalf]} color={palette.axisZ} lineWidth={2.4} />

      {/* X ticks */}
      {tx.values.map((v, i) => (
        <group key={`tx-${i}`}>
          <TickMark position={[v, 0, 0]} axis="x" color={palette.axisX} />
          {Math.abs(v) > 1e-9 && (
            <BillboardLabel
              position={[v, -tickOffset, labelZ]}
              text={fmtTick(v, tx.step)}
              color={palette.tickLabel}
              outlineColor={palette.bg}
              pixelSize={10.5}
            />
          )}
        </group>
      ))}
      {/* Y ticks */}
      {ty.values.map((v, i) => (
        <group key={`ty-${i}`}>
          <TickMark position={[0, v, 0]} axis="y" color={palette.axisY} />
          {Math.abs(v) > 1e-9 && (
            <BillboardLabel
              position={[tickOffset, v, labelZ]}
              text={fmtTick(v, ty.step)}
              color={palette.tickLabel}
              outlineColor={palette.bg}
              pixelSize={10.5}
            />
          )}
        </group>
      ))}
      {/* Z ticks — positions scaled visually, labels show true values */}
      {tz.values.map((v, i) => (
        <group key={`tz-${i}`}>
          <TickMark position={[0, 0, v * zScale]} axis="z" color={palette.axisZ} />
          {Math.abs(v) > 1e-9 && (
            <BillboardLabel
              position={[tickOffset, 0, v * zScale]}
              text={fmtTick(v, tz.step)}
              color={palette.tickLabel}
              outlineColor={palette.bg}
              pixelSize={10.5}
            />
          )}
        </group>
      ))}

      {/* Axis end labels — larger, bolder */}
      <BillboardLabel
        position={[sizeX + tickOffset * 1.5, 0, 0]}
        text="x"
        color={palette.axisLabel}
        outlineColor={palette.bg}
        pixelSize={15}
        outlineWidth={0.05}
      />
      <BillboardLabel
        position={[0, sizeY + tickOffset * 1.5, 0]}
        text="y"
        color={palette.axisLabel}
        outlineColor={palette.bg}
        pixelSize={15}
        outlineWidth={0.05}
      />
      <BillboardLabel
        position={[0, 0, zHalf + tickOffset * 1.5]}
        text="z"
        color={palette.axisLabel}
        outlineColor={palette.bg}
        pixelSize={15}
        outlineWidth={0.05}
      />

      {/* Origin label (single, when no tick sits at 0) */}
      {tx.values.every((v) => Math.abs(v) > 1e-9) && (
        <BillboardLabel
          position={[-tickOffset, -tickOffset, labelZ]}
          text="0"
          color={palette.tickLabel}
          outlineColor={palette.bg}
          pixelSize={10.5}
        />
      )}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/*  Grid3D — floor grid using drei <Grid>                             */
/* ------------------------------------------------------------------ */

function Grid3D({
  sizeX,
  sizeY,
  theme,
  upAxis,
  floor = 0,
  fadeDistance = 60,
}: {
  sizeX: number;
  sizeY: number;
  theme: 'dark' | 'light';
  upAxis: 'y' | 'z';
  /** 网格平面的高度（z-up 时是场景 z 坐标）。默认 0，落到底面后不再穿过曲面。 */
  floor?: number;
  /** 网格淡出距离：必须 ≥ 相机到场景的距离，否则整张网格会被雾化隐藏。 */
  fadeDistance?: number;
}) {
  const palette = THEME[theme];
  const maxXY = Math.max(sizeX, sizeY);
  return (
    <Grid
      position={upAxis === 'z' ? [0, 0, floor] : [0, 0, floor]}
      rotation={upAxis === 'z' ? [-Math.PI / 2, 0, 0] : [0, 0, 0]}
      args={[2 * sizeX, 2 * sizeY]}
      cellSize={Math.max(0.25, maxXY / 10)}
      cellThickness={0.55}
      cellColor={palette.gridSection}
      sectionSize={Math.max(1, maxXY / 2)}
      sectionThickness={1.0}
      sectionColor={palette.gridColor}
      fadeDistance={fadeDistance}
      fadeStrength={0.6}
      followCamera={false}
      infiniteGrid={false}
      side={THREE.DoubleSide}
    />
  );
}

/* ------------------------------------------------------------------ */
/*  CaptureBridge — T6: 暴露命令式截图 API                            */
/* ------------------------------------------------------------------ */
/**
 * 因为 Plot3DScene 用 `preserveDrawingBuffer: false` 以提升性能，导出
 * `canvas.toDataURL()` 会得到黑屏（缓冲区在合成后已被清空）。
 *
 * 此组件在 Canvas 内部用 `useThree` 拿到 gl/scene/camera，把一个
 * "渲染一帧 → 返回 canvas"的函数注册到外部 ref。导出按钮调用它拿到
 * 刚渲染好的 canvas，再立即交给 saveCanvasToFile 转 blob —— 整个流程
 * 同步执行，避免浏览器在中间清空缓冲区。
 */
export type CaptureFn = () => HTMLCanvasElement | null;

function CaptureBridge({
  captureRef,
}: {
  captureRef: MutableRefObject<CaptureFn | null>;
}) {
  const { gl, scene, camera } = useThree();

  useEffect(() => {
    captureRef.current = () => {
      try {
        // 强制渲染一帧，把当前场景写入 drawing buffer。
        // 调用方必须紧接着同步读取（toBlob/drawImage），否则缓冲区
        // 会在下一次合成后被清空。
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

/* ------------------------------------------------------------------ */
/*  CameraReset — keeps camera.up in sync with the up axis             */
/* ------------------------------------------------------------------ */

function CameraReset({
  controlsRef,
  upAxis,
}: {
  controlsRef: MutableRefObject<{ update?: () => void } | null>;
  upAxis: 'y' | 'z';
}) {
  const { camera } = useThree();

  // upAxis 变化时总是同步 camera.up 向量 + controls。
  // 这修复了"切换 Y/Z 轴有时失效"的问题：之前 upAxis 变化被 resetSignal===0
  // 守卫跳过，导致 camera.up 未更新，OrbitControls 行为异常。
  // 相机位置不在这里设：由 CameraFit 按场景尺寸取景。
  useEffect(() => {
    camera.up.set(0, upAxis === 'z' ? 0 : 1, upAxis === 'z' ? 1 : 0);
    camera.lookAt(0, 0, 0);
    controlsRef.current?.update?.();
  }, [upAxis, camera, controlsRef]);
  return null;
}

/* ------------------------------------------------------------------ */
/*  CameraFit — frame the scene's bounding box                        */
/* ------------------------------------------------------------------ */

// 默认视线：方位 45°、仰角 35° 的 3/4 视角。比经典的 30° 略高一点：
// 宽画布上一张方形曲面在 30° 下的投影只有画布高度的一半，上下空着。
const DEFAULT_VIEW_DIR: Record<'y' | 'z', Vec3> = { y: [0.58, 0.574, 0.58], z: [0.58, 0.58, 0.574] };
/** 透视相机的垂直视场角（度）。取景计算与 <Canvas> 共用同一个值。 */
const CAMERA_FOV = 50;

/** 裁剪面随取景距离缩放：固定值在很小或很大的定义域里会把曲面整个裁掉。 */
function setClipping(camera: THREE.Camera, near: number, far: number): void {
  (camera as THREE.PerspectiveCamera).near = near;
  (camera as THREE.PerspectiveCamera).far = far;
}

/**
 * 自动取景：换函数、重置视角、切换上轴时把相机放到能看全包围盒的位置。
 *
 * 不随范围滑块实时抢镜头：用户调 x/y 范围时视角保持不动（想看全貌按
 * 重置即可），否则拖动过程中相机会不停跳动。
 */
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
    camera.up.set(up[0], up[1], up[2]);
    camera.position.set(dir[0] * d, dir[1] * d, dir[2] * d);
    setClipping(camera, Math.max(0.01, d / 200), Math.max(100, d * 6));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    controls?.target.set(0, 0, 0);
    controls?.update?.();
    invalidate();
  }, [sceneKey, resetSignal, dir, half, up, camera, size.width, size.height, controls]);

  return null;
}

/* ------------------------------------------------------------------ */
/*  WebGLContextGuard — handle context loss / restore                 */
/* ------------------------------------------------------------------ */

function WebGLContextGuard() {
  const { gl } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const handleLost = (e: Event) => {
      e.preventDefault();
      console.warn('[Plot3DScene] WebGL context lost');
    };
    const handleRestored = () => {
      console.log('[Plot3DScene] WebGL context restored');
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
/*  Scene contents (inside <Canvas>)                                  */
/* ------------------------------------------------------------------ */

/**
 * 视角预设（等轴测 / 俯视 / 正视 / 侧视），同样按包围盒取景。
 *
 * 移动相机后必须调用 `controls.update()`，否则 OrbitControls 内部记录的
 * 仍是旧位置，用户第一次拖动时会「跳回去」。
 */
function CameraPreset({
  preset,
  dir,
  half,
  up,
}: {
  preset: 'iso' | 'top' | 'front' | 'side' | null;
  dir: Vec3;
  half: Vec3;
  up: Vec3;
}) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as { update?: () => void } | null;

  useEffect(() => {
    if (!preset || size.width === 0 || size.height === 0) return;
    const d = fitDistance(dir, half, CAMERA_FOV, size.width / size.height, up);
    camera.up.set(up[0], up[1], up[2]);
    camera.position.set(dir[0] * d, dir[1] * d, dir[2] * d);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    controls?.update?.();
    invalidate();
  }, [preset, dir, half, up, camera, size.width, size.height, controls]);

  return null;
}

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
  cameraPreset,
  captureRef,
}: SceneContentsProps) {
  const palette = THEME[theme];
  const controlsRef = useRef<{ update?: () => void } | null>(null);
  const viewSize = useThree((s) => s.size);

  // 强制在场景内容/尺寸变化后至少请求一帧。
  // `frameloop="demand"` 下，某些挂载时序（懒加载 + 首次 commit 早于
  // 相机取景 / canvas 尺寸就绪）会让初始帧停在空画面，直到用户交互
  // 才重绘。这里在每次相关依赖变化时显式 invalidate，并补一帧 rAF 与
  // 延迟兜底，确保首屏一定画出来。
  useEffect(() => {
    invalidate();
    const raf = requestAnimationFrame(() => invalidate());
    const timer = window.setTimeout(() => invalidate(), 180);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [surfaces, theme, showAxes, showGrid, wireframe, colorMode, upAxis, resetSignal, showMeshLines, cameraPreset, viewSize.width, viewSize.height]);

  // T5: 各轴独立计算半轴长度。X/Y 来自曲面域，Z 来自实际采样到的 zRange，
  // 这样高曲率曲面（如 e^x）的 Z 轴不再被压扁成 X/Y 的尺度。
  const { sizeX, sizeY, sizeZ } = useMemo(() => {
    if (surfaces.length === 0) {
      return { sizeX: 5, sizeY: 5, sizeZ: 5 };
    }
    let mx = 5, my = 5, mz = 1;
    for (const s of surfaces) {
      mx = Math.max(mx, Math.abs(s.xRange[0]), Math.abs(s.xRange[1]));
      my = Math.max(my, Math.abs(s.yRange[0]), Math.abs(s.yRange[1]));
      // Z 用实际数据范围（已含正负），取绝对值最大者作为对称半轴。
      if (s.validTriangleCount > 0) {
        mz = Math.max(mz, Math.abs(s.zRange[0]), Math.abs(s.zRange[1]));
      }
    }
    // Add ~8% margin, snap to next 0.5
    const snap = (v: number) => Math.ceil(v * 1.08 * 2) / 2;
    return { sizeX: snap(mx), sizeY: snap(my), sizeZ: snap(mz) };
  }, [surfaces]);

  /**
   * z 轴视觉缩放（类似 Mathematica 的 BoxRatios → Automatic）。
   *
   * 之前 z 轴按真实数值范围直接当几何尺寸：x²−y² 在 [-5,5]² 上 z 达 ±25，
   * 曲面被拉成两根细长叶子、几乎看不出鞍面；sin·cos 的 z 只有 ±1，
   * 又被压成薄片。这里把 z 的视觉半高统一到 x/y 半轴的 62% 左右，
   * 刻度标签仍显示真实 z 值（Axes3D 里用 sizeZ / zScale 计算文字）。
   */
  const zScale = useMemo(() => {
    const xyHalf = Math.max(sizeX, sizeY);
    const targetHalfZ = Math.max(1, xyHalf * 0.62);
    return Math.max(0.02, Math.min(8, targetHalfZ / Math.max(sizeZ, 1e-6)));
  }, [sizeX, sizeY, sizeZ]);
  const zHalf = sizeZ * zScale;

  // 网格托到曲面**下方**，而不是贴在原点（网格横穿曲面会像插在一块玻璃里）。
  const gridFloorActual = useMemo(() => {
    if (upAxis !== 'z' || surfaces.length === 0) return 0;
    let lo = Number.POSITIVE_INFINITY;
    for (const s of surfaces) {
      if (s.validTriangleCount > 0) lo = Math.min(lo, s.zRange[0]);
    }
    if (!Number.isFinite(lo)) return 0;
    // 留 2% 轴长的间隙，避免与曲面共面产生 z-fighting。
    return lo - Math.max(0.2, sizeZ * 0.02);
  }, [surfaces, upAxis, sizeZ]);
  const gridFloor = gridFloorActual * zScale;

  // 取景相关的量。包围盒半轴按场景坐标给：曲面数据里的 z 轴在 Y 向上时
  // 映射到场景的 y。默认距离用来看雾平面与最远视距该放多远。
  const sceneKey = useMemo(
    () => `${surfaces.map((s) => s.expression).join('\u0000')}|z${zScale.toFixed(4)}`,
    [surfaces, zScale],
  );
  const upVec = useMemo<Vec3>(() => (upAxis === 'z' ? [0, 0, 1] : [0, 1, 0]), [upAxis]);
  const viewDir = useMemo<Vec3>(() => unit(DEFAULT_VIEW_DIR[upAxis]), [upAxis]);
  // 额外留 ~15% 余量：刻度标签、轴端 x/y/z 字样都在包围盒外一点，
// 贴边取景会把它们裁到画布外。
  const halfExtents = useMemo<Vec3>(() => {
    const mx = sizeX * 1.15;
    const my = sizeY * 1.15;
    const mz = zHalf * 1.15 + 0.3;
    return upAxis === 'z' ? [mx, my, mz] : [mx, mz, my];
  }, [upAxis, sizeX, sizeY, zHalf]);
  const aspect = viewSize.width / Math.max(1, viewSize.height);
  const fitD = fitDistance(viewDir, halfExtents, CAMERA_FOV, aspect, upVec);
  const presetDir = useMemo<Vec3 | null>(() => {
    const e = 0.001;
    if (cameraPreset === 'iso') return viewDir;
    if (cameraPreset === 'top') return unit(upAxis === 'z' ? [e, e, 1] : [e, 1, e]);
    if (cameraPreset === 'front') return unit(upAxis === 'z' ? [0, 1, 0] : [0, 0, 1]);
    if (cameraPreset === 'side') return [1, 0, 0];
    return null;
  }, [cameraPreset, upAxis, viewDir]);

  return (
    <>
      <color attach="background" args={[palette.bg]} />
      {/*
        雾：只用来给远处的网格收边，不能盖住曲面本身。
        雾的起止随取景距离缩放 —— 固定值在放大的场景里会把整个曲面一起褪成背景色。 */}
      <fog attach="fog" args={[palette.fogColor, fitD * 3.4, fitD * 7]} />

      {/* Lighting — soft natural lighting like math software */}
      <ambientLight intensity={theme === 'dark' ? 0.7 : 0.8} />
      <directionalLight
        position={[10, 15, 8]}
        intensity={theme === 'dark' ? 0.7 : 0.8}
        color="#ffffff"
      />
      <directionalLight
        position={[-8, -5, -6]}
        intensity={theme === 'dark' ? 0.25 : 0.2}
        color="#ffffff"
      />
      <hemisphereLight
        color="#ffffff"
        groundColor={theme === 'dark' ? '#2a2a2a' : '#e8e8e8'}
        intensity={theme === 'dark' ? 0.3 : 0.35}
      />

      {/* Surfaces */}
      {surfaces.map((s, i) => (
        <SurfaceMesh
          key={`surf-${i}-${s.expression}`}
          data={s}
          wireframe={wireframe}
          colorMode={colorMode}
          showMeshLines={showMeshLines}
          meshLineColor={theme === 'dark' ? '#12332e' : '#334155'}
          zScale={zScale}
        />
      ))}

      {/* 空场景兜底：surfaces=[] 且用户关闭 showAxes 时也显示最小参考线，避免画面纯黑/纯白 */}
      {surfaces.length === 0 && showAxes === false && (
        <group>
          <AxisLine from={[-2, 0, 0]} to={[2, 0, 0]} color="#888" lineWidth={1} />
          <AxisLine from={[0, -2, 0]} to={[0, 2, 0]} color="#888" lineWidth={1} />
          <AxisLine from={[0, 0, -2]} to={[0, 0, 2]} color="#888" lineWidth={1} />
        </group>
      )}

      {/* Axes */}
      {showAxes && <Axes3D sizeX={sizeX} sizeY={sizeY} sizeZ={sizeZ} zScale={zScale} theme={theme} />}

      {/* Grid */}
      {showGrid && (
        <Grid3D
          sizeX={sizeX}
          sizeY={sizeY}
          theme={theme}
          upAxis={upAxis}
          floor={gridFloor}
          fadeDistance={Math.max(80, fitD * 2.4)}
        />
      )}

      {/* Camera controls — fully orbit / zoom / pan enabled */}
      <OrbitControls
        ref={(r) => {
          controlsRef.current = (r as unknown as { update?: () => void } | null);
        }}
        enableZoom
        enablePan
        enableRotate
        autoRotate={autoRotate}
        autoRotateSpeed={1.2}
        minDistance={Math.max(0.5, fitD * 0.05)}
        maxDistance={Math.max(40, fitD * 2.5)}
        target={[0, 0, 0]}
        makeDefault
      />

      <CameraReset controlsRef={controlsRef} upAxis={upAxis} />

      {/* 自动取景：换函数 / 重置视角 / 切换上轴时看全包围盒 */}
      <CameraFit sceneKey={sceneKey} resetSignal={resetSignal} dir={viewDir} half={halfExtents} up={upVec} />

      {/* 视角预设（等轴测 / 俯视 / 正视 / 侧视） */}
      {presetDir && <CameraPreset preset={cameraPreset} dir={presetDir} half={halfExtents} up={upVec} />}

      {/* T6: 命令式截图桥接 — 把 gl.render + toDataURL 注册到外部 ref */}
      {captureRef && <CaptureBridge captureRef={captureRef} />}

      {/* WebGL context loss / restore handling */}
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
  upAxis = 'y',
  resetSignal = 0,
  showMeshLines = true,
  cameraPreset = null,
  captureRef,
}: Plot3DSceneProps) {
  // 静态渲染时用 `demand` 省电；自动旋转时切到 `always`。
  // SceneContents 在场景/尺寸变化后会显式 invalidate（见 SceneInvalidator）。
  const frameloop = autoRotate ? 'always' : 'demand';

  // Probe WebGL after mount (SSR 与首次客户端渲染输出同一占位，避免
// hydration mismatch；服务端不会创建 WebGL 上下文)。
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
          <div className="text-2xl"> WebGL 不可用</div>
          <p className="max-w-sm text-sm text-muted-foreground">
            当前环境无法创建 WebGL 上下文，3D 绘图不可用。请检查显卡驱动是否正常、浏览器是否禁用了硬件加速。作为替代方案，可使用 2D 绘图或查看公式预览。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="plot-3d-scene-root h-full w-full">
      <Canvas
        camera={{
          position: upAxis === 'z' ? [6, 6, 5] : [6, 5, 6],
          up: upAxis === 'z' ? [0, 0, 1] : [0, 1, 0],
          fov: CAMERA_FOV,
          near: 0.1,
          far: 100,
        }}
        dpr={[1, 2]}
        frameloop={frameloop}
        gl={{ antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }}
        style={{ width: '100%', height: '100%', touchAction: 'none' }}
      >
        {/* 文字标签会 suspend 等待字体加载；必须就在 Canvas 内兜住，
            否则 Suspense 会冒泡到外层把整个 3D 面板替换成「加载中」，
            再重挂 Canvas（导致 WebGL 上下文重建/丢失）。 */}
        <Suspense fallback={null}>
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
            cameraPreset={cameraPreset}
            captureRef={captureRef}
          />
        </Suspense>
      </Canvas>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

function fmtTick(v: number, step: number): string {
  // For step >= 1, show integer. For step < 1, show with as many decimals as step.
  if (step >= 1) return Math.round(v).toString();
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  return v.toFixed(decimals);
}
