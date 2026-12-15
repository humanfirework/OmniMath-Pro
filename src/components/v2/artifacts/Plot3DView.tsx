'use client';

import { useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { all, create } from 'mathjs';
import { seriesColor } from '@/lib/theme/series';
import type { Plot3DArtifact } from '@/lib/v2/types';
import { useThemeTick } from '../useThemeTick';

const math = create(all, {});
const N = 64;

/** 采样 z = f(x, y)，返回居中后的几何数据。 */
function buildSurface(expression: string, xRange: [number, number], yRange: [number, number]) {
  let compiled: { evaluate: (s: Record<string, unknown>) => unknown } | null = null;
  try {
    compiled = math.compile(expression) as unknown as { evaluate: (s: Record<string, unknown>) => unknown };
  } catch {
    compiled = null;
  }

  const [x0, x1] = xRange;
  const [y0, y1] = yRange;
  const zs = new Float32Array(N * N);
  let zmin = Infinity;
  let zmax = -Infinity;

  for (let j = 0; j < N; j++) {
    const y = y0 + ((y1 - y0) * j) / (N - 1);
    for (let i = 0; i < N; i++) {
      const x = x0 + ((x1 - x0) * i) / (N - 1);
      let z = NaN;
      if (compiled) {
        try {
          const v = compiled.evaluate({ x, y }) as unknown;
          z = typeof v === 'number' ? v : Number(v);
        } catch {
          z = NaN;
        }
      }
      zs[j * N + i] = z;
      if (Number.isFinite(z)) {
        if (z < zmin) zmin = z;
        if (z > zmax) zmax = z;
      }
    }
  }
  if (!Number.isFinite(zmin) || !Number.isFinite(zmax)) {
    zmin = -1;
    zmax = 1;
  }
  if (zmax - zmin < 1e-6) {
    zmin -= 0.5;
    zmax += 0.5;
  }
  // 夹住极端值，避免渐近线把网格撕成乱刺
  const span = zmax - zmin;
  const zLo = zmin - span * 0.1;
  const zHi = zmax + span * 0.1;

  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const cz = (zmin + zmax) / 2;

  const positions = new Float32Array(N * N * 3);
  for (let j = 0; j < N; j++) {
    const y = y0 + ((y1 - y0) * j) / (N - 1);
    for (let i = 0; i < N; i++) {
      const x = x0 + ((x1 - x0) * i) / (N - 1);
      let z = zs[j * N + i];
      if (!Number.isFinite(z)) z = zLo;
      z = Math.max(zLo, Math.min(zHi, z));
      const idx = (j * N + i) * 3;
      positions[idx] = x - cx;
      positions[idx + 1] = y - cy;
      positions[idx + 2] = z - cz;
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < N - 1; j++) {
    for (let i = 0; i < N - 1; i++) {
      const a = j * N + i;
      const b = a + 1;
      const c = a + N;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const extent = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), zmax - zmin);
  return { geometry, extent, zRange: [zmin, zmax] as [number, number] };
}

export function Plot3DView({ artifact }: { artifact: Plot3DArtifact }) {
  useThemeTick();
  const data = useMemo(
    () => buildSurface(artifact.expression, artifact.xRange, artifact.yRange),
    [artifact.expression, artifact.xRange, artifact.yRange],
  );

  // 几何体在依赖变化时重建；旧的在卸载时释放
  const camPos: [number, number, number] = [
    data.extent * 0.9,
    -data.extent * 0.9,
    data.extent * 0.7,
  ];

  return (
    <div className="h-full w-full" style={{ background: 'transparent' }}>
      <Canvas
        dpr={[1, 2]}
        camera={{ position: camPos, up: [0, 0, 1], fov: 45 }}
        gl={{ alpha: true, antialias: true }}
        style={{ background: 'transparent' }}
      >
        <ambientLight intensity={0.55} />
        <directionalLight position={[6, -8, 10]} intensity={1.1} />
        <directionalLight position={[-6, 6, -4]} intensity={0.3} />
        <mesh geometry={data.geometry}>
          <meshStandardMaterial
            color={seriesColor(0)}
            roughness={0.55}
            metalness={0.08}
            side={THREE.DoubleSide}
          />
        </mesh>
        <OrbitControls makeDefault enableDamping dampingFactor={0.12} />
      </Canvas>
    </div>
  );
}
