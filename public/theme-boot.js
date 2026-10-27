/*
 * 主题与字体预设的阻塞式初始化（§52）。
 *
 * 以前它是 src/app/layout.tsx 里的一段内联 `<script dangerouslySetInnerHTML>`。
 * 移成外链是为了让 CSP 的 `script-src` 有可能不带 `'unsafe-inline'` ——
 * 这是本项目自己控制的那一个内联脚本；Next 静态导出自己注入的 flight 数据
 * 脚本是否也不需要 unsafe-inline，由 CSP 实测决定（见 docs §52）。
 *
 * 约束没有变：必须**同步、在首次绘制前**执行，否则浅色主题用户会先看到一帧深色
 * （FOUC）。因此引用处不能加 async/defer/type=module，路径用绝对式（静态导出
 * 带 trailingSlash，相对路径会在子路由解析错位）。
 *
 * 逻辑与原内联版逐字等价：读同一批 localStorage 键、同样的容错回落。
 */
try {
  var raw = localStorage.getItem('omnimath-workbench-v1') || localStorage.getItem('omnimath-pro-v2');
  if (raw) {
    var s = JSON.parse(raw);
    var theme = s && (s.theme || (s.state && s.state.theme));
    if (theme === 'light') {
      document.documentElement.classList.remove('dark');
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
} catch (e) { /* ignore */ }
