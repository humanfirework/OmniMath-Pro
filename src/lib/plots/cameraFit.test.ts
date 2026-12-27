import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { fitDistance, unit, type Vec3 } from './cameraFit';

/**
 * 用真实的 PerspectiveCamera 验证取景距离：相机放在 dir·d 看向原点，
 * 包围盒的 8 个角点必须都落进归一化设备坐标 [-1, 1]，而且要贴得够紧
 * （否则留一大圈空白，曲面看着像缩在中间）。
 */

const FOV = 50;

function corners(half: Vec3): Vector3[] {
  const out: Vector3[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) out.push(new Vector3(sx * half[0], sy * half[1], sz * half[2]));
    }
  }
  return out;
}

function projectAll(dir: Vec3, d: number, half: Vec3, aspect: number, up: Vec3 = [0, 1, 0]) {
  const camera = new PerspectiveCamera(FOV, aspect, 0.01, 1e6);
  // 应用里传给相机的方向向量是单位向量：距离 d 是沿它量的。
  const u = unit(dir);
  camera.position.set(u[0] * d, u[1] * d, u[2] * d);
  camera.up.set(up[0], up[1], up[2]);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return corners(half).map((c) => c.clone().project(camera));
}

function expectFits(name: string, dir: Vec3, half: Vec3, aspect: number, up?: Vec3) {
  const d = fitDistance(dir, half, FOV, aspect, up);
  const ndc = projectAll(dir, d, half, aspect, up);
  for (const p of ndc) {
    expect(Math.abs(p.x), `${name}: x=${p.x}`).toBeLessThanOrEqual(1);
    expect(Math.abs(p.y), `${name}: y=${p.y}`).toBeLessThanOrEqual(1);
  }
  const tightness = Math.max(...ndc.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));
  // 6% 边距作用在含深度项的距离上，投影后略宽（正视 / 侧视时约 0.89）。
  expect(tightness, `${name}: 应贴边`).toBeGreaterThan(0.85);
}

describe('fitDistance', () => {
  const DIRS: Record<string, Vec3> = {
    'Y 向上默认视角': [0.55, 0.46, 0.55],
    'Z 向上默认视角': [0.55, 0.55, 0.46],
    俯视: [0.001, 1, 0.001],
    正视: [0, 0, 1],
    侧视: [1, 0, 0],
  };

  for (const [name, raw] of Object.entries(DIRS)) {
    const dir: Vec3 = [raw[0], raw[1], raw[2]];
    const up: Vec3 | undefined = name === 'Z 向上默认视角' ? [0, 0, 1] : undefined;
    for (const aspect of [0.75, 1.6, 2.2]) {
      it(`${name}，宽高比 ${aspect}：sin(x)·cos(y) 在 [-5,5]² 的包围盒完整入镜且贴边`, () => {
        // X/Y 半轴 5.5，z 范围 ±1
        expectFits(name, dir, [5.5, 1, 5.5], aspect, up);
      });
    }
  }

  it('俯视一个长宽不等的区域（x ∈ [-10,10]、y ∈ [-2,2]）也完整入镜', () => {
    // 这一条专门检验取景用的相机基与 three 的 lookAt 一致：基的滚转角不同，
    // 长边会落到另一个屏幕轴上，结果就不准。
    expectFits('俯视长方形', [0.001, 1, 0.001], [10.5, 1, 2], 1.6);
    expectFits('俯视长方形（Z 向上）', [0.001, 0.001, 1], [10.5, 2, 1], 1.6, [0, 0, 1]);
  });

  it('默认距离不再固定在 10：10×10 的定义域要退到更远处', () => {
    // 修复前相机写死在 [6,5,6]，到原点约 9.9
    const d = fitDistance([0.55, 0.46, 0.55], [5.5, 1, 5.5], FOV, 2);
    expect(d).toBeGreaterThan(10);
    const old = projectAll([0.55, 0.46, 0.55], 9.9, [5.5, 1, 5.5], 2);
    expect(old.some((p) => Math.abs(p.x) > 1 || Math.abs(p.y) > 1)).toBe(true);
  });

  it('距离与包围盒大小成正比：定义域放大一倍，相机退远一倍', () => {
    const dir: Vec3 = [0.55, 0.46, 0.55];
    const small = fitDistance(dir, [2, 0.5, 2], FOV, 1.6);
    const big = fitDistance(dir, [4, 1, 4], FOV, 1.6);
    expect(big / small).toBeCloseTo(2, 9);
  });

  it('竖直方向很扁的曲面（z = 常数）也完整入镜', () => {
    const dir: Vec3 = [0.55, 0.46, 0.55];
    const half: Vec3 = [5.5, 0.001, 5.5];
    const d = fitDistance(dir, half, FOV, 1.6);
    for (const p of projectAll(dir, d, half, 1.6)) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(1);
    }
  });
});
