/**
 * 日/夜主题切换的渐变过渡。
 *
 * 首选 View Transitions API：浏览器把旧主题截图成快照，新主题以
 * 「从切换按钮处扩散的圆形揭示」覆盖旧快照（clip-path 动画），
 * 比整页硬切柔和得多，且只动 GPU 合成层。
 * 不支持该 API 或用户开启「减少动态效果」时，退回到给 <html> 挂
 * `.theme-switching` 类做 420ms 的颜色过渡（临时规则见 globals.css）。
 */

interface ViewTransition {
  ready: Promise<void>;
  finished: Promise<void>;
  updateCallbackDone: Promise<void>;
  skipTransition: () => void;
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => ViewTransition;
};

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  try {
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

function defaultOrigin(): ThemeTransitionOrigin {
  if (typeof window === 'undefined') return { x: 0, y: 0 };
  // 优先用当前聚焦元素（刚点的主题按钮）的中心作为扩散起点；否则用右上角。
  const el = document.activeElement as HTMLElement | null;
  if (el && el !== document.body && typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }
  return { x: window.innerWidth - 72, y: 36 };
}

/**
 * 执行一次带渐变过渡的主题切换。
 * @param apply  真正修改主题（切换 <html> 的 dark 类、写 store）的回调
 * @param origin 扩散圆心（视口坐标）；不传则自动取聚焦按钮中心
 */
export function runThemeChange(apply: () => void, origin?: ThemeTransitionOrigin): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    apply();
    return;
  }

  const root = document.documentElement;

  // 降级路径：临时开启全页颜色过渡
  if (prefersReducedMotion()) {
    apply();
    return;
  }

  const doc = document as ViewTransitionDocument;
  if (typeof doc.startViewTransition !== 'function') {
    root.classList.add('theme-switching');
    apply();
    window.setTimeout(() => root.classList.remove('theme-switching'), 460);
    return;
  }

  const { x, y } = origin ?? defaultOrigin();
  // 圆形半径要盖住离圆心最远的视口角落，取四角最大距离。
  const radius = Math.ceil(
    Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)),
  );

  try {
    const transition = doc.startViewTransition(() => {
      apply();
    });
    transition.ready
      .then(() => {
        // 动画作用在新快照（新主题）上：旧主题保持完整，新主题从圆心圆圈扩散。
        root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 560,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'both',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {
        /* ready 拒绝（如 transition 被跳过）：主题本身已经切换，忽略即可 */
      });
  } catch {
    // 并发调用 / 浏览器限制：退回普通切换，主题不能丢
    root.classList.add('theme-switching');
    apply();
    window.setTimeout(() => root.classList.remove('theme-switching'), 460);
  }
}