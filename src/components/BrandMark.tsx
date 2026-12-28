/**
 * 品牌花标（OmniMath Pro）
 *
 * 与 `public/icon.svg` 同一套几何：外圈八瓣 + 错位内圈八瓣 + 花心。
 * 用 `currentColor` 跟随所在位置的文字颜色，因此在浅色 / 深色主题、顶栏、
 * 标题栏里都能直接用，不必为每个位置单独切图（图标不会再忽大忽小）。
 */

const petal = (r0: number, tip: number, w: number) => {
  const c1 = +(r0 + (tip - r0) * 0.34).toFixed(2);
  const c2 = +(tip - (tip - r0) * 0.3).toFixed(2);
  return `M ${r0} 0 C ${c1} -${w} ${c2} -${w} ${tip} 0 C ${c2} ${w} ${c1} ${w} ${r0} 0 Z`;
};

const OUTER_PETAL = petal(62, 236, 36);
const INNER_PETAL = petal(48, 146, 23);
const OUTER_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];
const INNER_ANGLES = [22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5];

export function OmniMark({
  className,
  title,
}: {
  className?: string;
  /** 传入时作为图片的无障碍名称；不传则视为纯装饰。 */
  title?: string;
}) {
  return (
    <svg
      viewBox="0 0 512 512"
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <g transform="translate(256 256)">
        <g fill="currentColor">
          {OUTER_ANGLES.map((a) => (
            <path key={a} d={OUTER_PETAL} transform={`rotate(${a})`} />
          ))}
        </g>
        <g fill="currentColor" fillOpacity={0.42}>
          {INNER_ANGLES.map((a) => (
            <path key={a} d={INNER_PETAL} transform={`rotate(${a})`} />
          ))}
        </g>
        <circle r={42} fill="currentColor" />
      </g>
    </svg>
  );
}