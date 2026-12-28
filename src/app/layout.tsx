import type { Metadata, Viewport } from "next";
import "katex/dist/katex.min.css";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";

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
  title: "OmniMath Pro — 数学工作台",
  description:
    "一行一条、输入即算的数学工作台：函数绘图、3D 曲面、方程求解、线性代数、统计与手写白板。",
  keywords: [
    "OmniMath",
    "数学工作台",
    "计算器",
    "LaTeX",
    "KaTeX",
    "绘图",
    "线性代数",
    "统计",
    "白板",
  ],
  authors: [{ name: "OmniMath Team" }],
  applicationName: "OmniMath Pro",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "OmniMath Pro — 数学工作台",
    description:
      "一行一条、输入即算的数学工作台：2D/3D 绘图、方程求解、线性代数、统计与手写白板，本地离线。",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf9f6" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1917" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="dark" suppressHydrationWarning>
      <head>
        {/* 不再 preconnect cdn.jsdelivr.net：应用不从远端取可执行代码
            （wasm/ESM 一律本地），留着它只会让人以为运行时依赖 CDN。 */}
        {/* 阻塞式主题初始化脚本 — 在首次绘制前同步读取 localStorage
            并切换 dark 类，避免 light 主题用户看到 dark 闪烁。
            §52：从内联改成 public/theme-boot.js 外链，目的是让 CSP 的
            script-src 有机会不带 'unsafe-inline'。不能加 async/defer：
            那会让它跑在首次绘制之后，FOUC 保护就失效了。 */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts --
            刻意同步：主题/字体预设必须在首次绘制前生效，async/defer 会先闪一帧深色，
            next/script 的 beforeInteractive 在静态导出下不保证同样的时机。
            外链而非内联，是为了让 CSP 的内联脚本面只剩 Next 自己的 flight 数据。 */}
        <script src="/theme-boot.js" />
      </head>
      <body className="antialiased">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
