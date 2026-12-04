import type { Metadata, Viewport } from "next";
import "katex/dist/katex.min.css";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { MotionProvider } from "@/components/MotionProvider";

/* OmniMath Pro — 本地字体策略
 *
 * 不再依赖 next/font/google（需要联网下载，离线/沙箱环境会失败导致
 * 整个 UI 字体 unloaded，文本挤在一起像乱码）。
 *
 * 字体全部自托管：Inter 与 Noto Sans SC（含中文 unicode-range 分片）
 * 及 STIX Two Math 的 woff2 放在 public/fonts，@font-face 在
 * globals.css 顶部注册（font-display: swap），栈首同名命中；
 * 其后保留各平台系统字体（PingFang SC / 微软雅黑等）作为回退。
 * CSS 变量在 globals.css 中定义 --font-sans / --font-mono / --font-math。
 */

export const metadata: Metadata = {
  title: "OmniMath Pro — 全能脚本式AI数学工作台",
  description:
    "VSCode/MATLAB 风格的沉浸式数学工作台：实时公式渲染、绘图、线性代数、AI 辅助。",
  keywords: [
    "OmniMath",
    "数学工作台",
    "计算器",
    "LaTeX",
    "KaTeX",
    "VSCode",
    "绘图",
    "线性代数",
    "AI",
  ],
  authors: [{ name: "OmniMath Team" }],
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "OmniMath",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: "/icons/icon-180.png",
    shortcut: "/favicon-32.png",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8fafa" },
    { media: "(prefers-color-scheme: dark)", color: "#2e3437" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="dark" data-accent="ink" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://cdn.jsdelivr.net" />
        {/* 阻塞式主题初始化脚本 — 在首次绘制前同步读取 localStorage
            并切换 dark 类，避免 light 主题用户看到 dark 闪烁。
            必须内联且同步执行，放在 body 之前。 */}
        {/* 静态首屏启动页样式 — 内联在 head 中，保证 HTML 一到就能绘制，
            不必等待外部 CSS。颜色与主题变量保持一致，React 水合后由
            body.app-ready 柔和淡出。 */}
        <style dangerouslySetInnerHTML={{
          __html: `
            #boot-splash{--boot-bg:#2e3437;--boot-text:#e9f2f0;--boot-sub:#93a8a6;--boot-a:#0f766e;--boot-b:#2dd4bf;
              position:fixed;inset:0;z-index:110;display:grid;place-items:center;overflow:hidden;
              background:var(--boot-bg);color:var(--boot-text);
              transition:opacity .32s ease,visibility .32s ease;}
            html:not(.dark) #boot-splash{--boot-bg:#f8fafa;--boot-text:#17302d;--boot-sub:#5b7370;}
            html[data-accent='sakura'] #boot-splash{--boot-a:#be185d;--boot-b:#f472b6;}
            html[data-accent='sakura']:not(.dark) #boot-splash{--boot-bg:#fdf2f8;--boot-text:#4a1d33;--boot-sub:#8a5b72;}
            #boot-splash::before{content:'';position:absolute;inset:0;opacity:.12;
              background-image:radial-gradient(var(--boot-b) 1px,transparent 1px);background-size:22px 22px;
              -webkit-mask-image:radial-gradient(circle at center,#000 0%,transparent 70%);
              mask-image:radial-gradient(circle at center,#000 0%,transparent 70%);}
            #boot-splash::after{content:'';position:absolute;left:50%;top:50%;width:420px;height:420px;
              transform:translate(-50%,-50%);border-radius:50%;
              background:radial-gradient(circle,color-mix(in oklab,var(--boot-b) 16%,transparent),transparent 68%);
              animation:boot-breathe 3.2s ease-in-out infinite;}
            .boot-inner{position:relative;display:flex;flex-direction:column;align-items:center;gap:18px;
              animation:boot-rise .55s cubic-bezier(.2,.8,.2,1) both;}
            .boot-mark{position:relative;display:grid;place-items:center;width:150px;height:150px;}
            .boot-ring{position:absolute;inset:0;border-radius:50%;border:1px dashed color-mix(in oklab,var(--boot-b) 35%,transparent);
              animation:boot-spin 30s linear infinite;}
            .boot-plate{width:92px;height:92px;filter:drop-shadow(0 18px 36px color-mix(in oklab,var(--boot-b) 30%,transparent));}
            .boot-name{font-family:var(--font-sans,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif);
              font-size:23px;font-weight:600;letter-spacing:.01em;
              background:linear-gradient(100deg,var(--boot-a),var(--boot-b));
              -webkit-background-clip:text;background-clip:text;color:transparent;}
            .boot-tag{display:flex;align-items:center;gap:8px;font-size:10.5px;letter-spacing:.2em;color:var(--boot-sub);}
            .boot-tag i{display:block;width:20px;height:1px;background:color-mix(in oklab,var(--boot-b) 40%,transparent);}
            .boot-bar{position:relative;width:176px;height:3px;border-radius:999px;overflow:hidden;
              background:color-mix(in oklab,var(--boot-sub) 22%,transparent);}
            .boot-bar span{position:absolute;inset:0;width:45%;border-radius:999px;
              background:linear-gradient(90deg,transparent,var(--boot-b));
              animation:boot-sweep 1.15s ease-in-out infinite;}
            body.app-ready #boot-splash{opacity:0;visibility:hidden;pointer-events:none;}
            @keyframes boot-spin{to{transform:rotate(360deg)}}
            @keyframes boot-breathe{0%,100%{opacity:.5;transform:translate(-50%,-50%) scale(.94)}50%{opacity:1;transform:translate(-50%,-50%) scale(1.04)}}
            @keyframes boot-rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
            @keyframes boot-sweep{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}
            @media (prefers-reduced-motion:reduce){
              #boot-splash::after,.boot-inner,.boot-ring,.boot-bar span{animation:none}
              #boot-splash{transition:none}
            }
          `,
        }} />
        <script dangerouslySetInnerHTML={{
          __html: `try {
            var raw = localStorage.getItem('omnimath-workbench-v1') || localStorage.getItem('omnimath-pro-v2');
            if (raw) {
              var s = JSON.parse(raw);
              var theme = s && (s.theme || (s.state && s.state.theme));
              if (theme === 'light') {
                document.documentElement.classList.remove('dark');
              }
              var accent = s && (s.accentTheme || (s.state && s.state.accentTheme));
              if (accent === 'sakura') {
                document.documentElement.setAttribute('data-accent', 'sakura');
              }
            }
          } catch (e) { /* ignore — fall back to default dark */ }
          try {
            var sr = localStorage.getItem('omnimath-settings-v1');
            if (sr) {
              var sd = JSON.parse(sr);
              var fp = sd && sd.fontPreset;
              if (fp === 'scholarly' || fp === 'system') {
                document.documentElement.setAttribute('data-font-preset', fp);
              }
            }
          } catch (e) { /* ignore */ }`,
        }} />
        {/* 启动页兜底：若脚本异常导致 React 未接管，6 秒后也揭开页面，
            避免用户永远停在品牌页。正常加载时此定时器无视觉效果。 */}
        <script dangerouslySetInnerHTML={{
          __html: `window.setTimeout(function () {
            if (document.body) document.body.classList.add('app-ready');
          }, 6000);`,
        }} />
      </head>
      <body className="antialiased">
        {/* 静态首屏品牌页：不依赖 React / 外部样式，慢网下也先看到完整品牌，
            React 挂载后由 page.tsx 添加 body.app-ready 淡出。 */}
        <div id="boot-splash" aria-hidden="true">
          <div className="boot-inner">
            <div className="boot-mark">
              <span className="boot-ring" />
              <svg className="boot-plate" viewBox="0 0 120 120" aria-hidden="true">
                <defs>
                  <linearGradient id="boot-plate-grad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" style={{ stopColor: 'var(--boot-a)' }} />
                    <stop offset="100%" style={{ stopColor: 'var(--boot-b)' }} />
                  </linearGradient>
                </defs>
                <rect x="2" y="2" width="116" height="116" rx="30" fill="url(#boot-plate-grad)" />
                <ellipse cx="42" cy="28" rx="34" ry="18" fill="#fff" opacity="0.12" />
                <g fill="none" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" strokeOpacity="0.96">
                  {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
                    <path
                      key={angle}
                      d="M60 58 C69.5 46 69.5 23 60 10 C50.5 23 50.5 46 60 58 Z"
                      transform={`rotate(${angle} 60 60)`}
                    />
                  ))}
                </g>
                <circle cx="60" cy="60" r="5.5" fill="#fff" />
              </svg>
            </div>
            <div className="boot-name">OmniMath Pro</div>
            <div className="boot-tag">
              <i />写下数学 · 看见答案<i />
            </div>
            <div className="boot-bar">
              <span />
            </div>
          </div>
        </div>
        <noscript>
          <style dangerouslySetInnerHTML={{ __html: '#boot-splash{display:none}' }} />
        </noscript>
        <MotionProvider>{children}</MotionProvider>
        <Toaster />
      </body>
    </html>
  );
}
