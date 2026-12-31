/**
 * 版本更新日志（应用内的「更新内容」弹窗与历史版本共用）。
 * 新版本发布时把条目加在最前面，并在 tauri / package.json 同步版本号。
 */

export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '0.2.3',
    date: '2026-12-31',
    title: '虚拟数学键盘 2.0 · 智能白板 · 更新提示',
    highlights: [
      '草稿栏数学键盘升级：像输入法一样的输入预览条（实时显示光标与 LaTeX），右侧数字小键盘 + 运算符 + 退格/左右/换行，左侧符号区按页签切换，并新增「功能」分组面板与统计函数。',
      '智能白板：手绘曲线可用「智能拟合」自动识别为直线 / 二次 / 三次函数，一键画到 2D 坐标系。',
      '蓝图画布：空画布直接展示常用模板卡片，点一下即可加载并自动运行。',
      '3D 绘图增强：高级设置默认折叠给画布让位，新增包围盒、X/Y/Z 交互切面、自定义范围重采样与智能 Z 裁剪；手写白板笔迹改用贝塞尔轮廓更顺滑。',
      'AI 助手：新增自定义智能体指令与 Ollama 本机模型预设；自定义后，你的角色设定会随工作区上下文一起发送给模型。',
      '版本更新提示：每次升级后首次启动会弹出「更新内容」窗口，底栏版本号也可随时点开查看历史更新。',
      '细节修复：不完整表达式（如 sin( 未输完）会给出中文提示，不再直接抛英文报错。',
    ],
  },
  {
    version: '0.2.2',
    date: '2026-12-29',
    title: '3D 曲面修复 · 主题渐变 · AI 深度嵌入',
    highlights: [
      '修复 3D 画布空白与隐式方程解析：x + y + z = 1、x^2 + y^2 + z^2 = 9 可直接绘制，3D 轴/网格/刻度重新设计并自动取景。',
      '修复 2D 画布空白与 y = f(x) 自动绘图；单变量方程自动求解。',
      '草稿栏与助手抽屉支持拖拽调宽；经典模式新增返回工作台入口。',
      'AI 助手可读写工作区文件、修改草稿、切换工具，并自动读取工作区上下文。',
      '日/夜主题切换加入圆形渐变过渡，新增 6 个模型服务商预设与连接测试。',
    ],
  },
  {
    version: '0.2.1',
    date: '2026-12-27',
    title: '统计 / 求解 / 矩阵适配窄容器',
    highlights: [
      '统计、求解器、矩阵实验室适配窄容器与标签条布局。',
      '修复矩阵逆运算失败与空格子被当成 0；草稿支持撤销清空、结果复制与 Markdown/CSV 导出。',
    ],
  },
  {
    version: '0.2.0',
    date: '2026-12-20',
    title: '全新工作台（Studio）',
    highlights: [
      '新主壳：左侧草稿一行一条、输入即算；右侧 2D / 3D / 求解 / 矩阵 / 统计 / 白板 / 蓝图工具页。',
      '内置 AI 助手抽屉、启动画面与示例文档；经典界面保留在「更多 → 经典界面」。',
    ],
  },
];

/** 用于 localStorage 的「已读版本」键。 */
export const SEEN_VERSION_KEY = 'omnimath-seen-version';

export function getEntryForVersion(version: string): ChangelogEntry | undefined {
  return CHANGELOG.find((e) => e.version === version);
}
