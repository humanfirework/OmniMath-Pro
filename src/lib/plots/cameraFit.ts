/**
 * OmniMath Pro — 3D 相机取景
 *
 * 给定视线方向、相机 up、场景包围盒的半轴、视场角与宽高比，算出让包围盒
 * 恰好落进视锥的相机距离。纯数学，不依赖 React / DOM，可用真实的
 * PerspectiveCamera 做单元测试。
 *
 * 此前 3D 相机固定在 [6,5,6]（距原点约 10），与曲面范围无关：10×10 的定义域
 * 四角全在画面外，定义域再大一点，曲面就只剩中间一块。
 */

export type Vec3 = [number, number, number];

export function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/**
 * three.js `Matrix4.lookAt` 的相机基：z 指向相机，x = up × z，
 * up 与 z 平行时给 z 加一个微小扰动再算。取景必须用这同一组基，
 * 否则俯视、侧视这类预设下会差一个滚转角，包围盒长宽不等时就不准。
 */
export function cameraBasis(dir: Vec3, up: Vec3): { x: Vec3; y: Vec3 } {
  const z: Vec3 = unit(dir);
  let x = cross(up, z);
  if (Math.hypot(x[0], x[1], x[2]) === 0) {
    const perturbed: Vec3 = Math.abs(up[2]) === 1 ? [z[0] + 0.0001, z[1], z[2]] : [z[0], z[1], z[2] + 0.0001];
    const z2 = unit(perturbed);
    x = cross(up, z2);
    return { x: unit(x), y: cross(z2, unit(x)) };
  }
  const xu = unit(x);
  return { x: xu, y: cross(z, xu) };
}

/**
 * 让以原点为中心、半轴为 `half` 的包围盒落进视锥所需的相机距离。
 *
 * 相机位于 `dir * d`、以 `up` 为上方向看向原点。角点 c 到相机的深度是
 * `d − dot(c, dir)`（朝向相机一侧的角点更近、张角更大），所以它进入视场
 * 要求 `d ≥ |x| / tan(hFov/2) + dot(c, dir)`（水平）与
 * `d ≥ |y| / tan(vFov/2) + dot(c, dir)`（垂直）。对 8 个角点取最大值再留 6% 边距。
 */
export function fitDistance(
  dir: Vec3,
  half: Vec3,
  fovDeg: number,
  aspect: number,
  up: Vec3 = [0, 1, 0],
): number {
  const { x, y } = cameraBasis(dir, up);
  const z = unit(dir);
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  const tanH = tanV * (Number.isFinite(aspect) && aspect > 0 ? aspect : 1.6);
  let d = 0;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const c: Vec3 = [sx * half[0], sy * half[1], sz * half[2]];
        const xc = Math.abs(dot(c, x));
        const yc = Math.abs(dot(c, y));
        const zc = dot(c, z);
        d = Math.max(d, xc / tanH + zc, yc / tanV + zc);
      }
    }
  }
  return d * 1.06;
}
