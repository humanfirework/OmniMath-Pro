import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import { dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const legacyViolations = [
  // @typescript-eslint/no-explicit-any 的现存命中（17 文件）。
  // 清一个删一行；删完后这条规则即对全仓库生效。
  "src/components/ErrorBoundary.tsx",
  "src/components/workbench/layout/EditorPanel.tsx",
  "src/components/workbench/nodes/pipelineEngine.test.ts",
  "src/components/workbench/nodes/pipelineEngine.ts",
  "src/components/workbench/nodes/registry/helpers.ts",
  "src/components/workbench/panels/VariablesPanel.tsx",
  "src/components/workbench/plots/Plot2DCanvas.tsx",
  "src/components/workbench/plots/Plot3DScene.tsx",
  "src/components/workbench/plots/__tests__/plot2d-canvas-curveset.test.tsx",
  "src/lib/engine/evaluator.ts",
  "src/lib/engine/latex.ts",
  "src/lib/engine/mathInstance.ts",
  "src/lib/engine/matrixCore.ts",
  "src/lib/engine/types.ts",
  "src/lib/engine/variableScanner.ts",
  "src/lib/vision/__tests__/e2e-real-images.test.ts",
  "src/lib/vision/pose.ts",
];

const legacyHookDeps = [
  // react-hooks/exhaustive-deps 的现存命中（17 文件），同上按棘轮清理。
  "src/components/workbench/FormulaRenderer.tsx",
  "src/components/workbench/SplashScreen.tsx",
  "src/components/workbench/layout/CodeEditor.tsx",
  "src/components/workbench/layout/StatusBar.tsx",
  "src/components/workbench/linalg/EigenVisualizer.tsx",
  "src/components/workbench/nodes/NodePipeline.tsx",
  "src/components/workbench/panels/FloatingCalculator.tsx",
  "src/components/workbench/panels/StatisticsPanel.tsx",
  "src/components/workbench/panels/control/BlockDiagramEditor.tsx",
  "src/components/workbench/plots/CurveSetCorrection.tsx",
  "src/components/workbench/plots/DemosPanel.tsx",
  "src/components/workbench/plots/ParameterSliders.tsx",
  "src/components/workbench/plots/Plot2DCanvas.tsx",
  "src/components/workbench/plots/Plot2DPanel.tsx",
  "src/components/workbench/plots/Plot3DScene.tsx",
  "src/components/workbench/runresults/RunResultView.tsx",
  "src/components/workbench/runresults/RunResultsHost.tsx",
];

const eslintConfig = [...nextCoreWebVitals, ...nextTypescript, {
  rules: {
    // TypeScript rules
    "@typescript-eslint/no-unused-vars": "off",
    "@typescript-eslint/no-non-null-assertion": "off",
    "@typescript-eslint/ban-ts-comment": "off",
    "@typescript-eslint/prefer-as-const": "off",
    "@typescript-eslint/no-unused-disable-directive": "off",

    // React rules
    "react-hooks/purity": "off",
    "react-hooks/set-state-in-effect": "off",
    "react-hooks/preserve-manual-memoization": "off",
    "react-hooks/static-components": "off",
    "react-hooks/refs": "off",
    "react/no-unescaped-entities": "off",
    "react/display-name": "off",
    "react/prop-types": "off",
    "react-compiler/react-compiler": "off",

    // Next.js rules
    "@next/next/no-img-element": "off",
    "@next/next/no-html-link-for-pages": "off",

    // General JavaScript rules
    "prefer-const": "off",
    "no-unused-vars": "off",
    "no-console": "off",
    "no-debugger": "off",
    "no-empty": "off",
    "no-irregular-whitespace": "off",
    "no-case-declarations": "off",
    "no-fallthrough": "off",
    "no-mixed-spaces-and-tabs": "off",
    "no-redeclare": "off",
    "no-undef": "off",
    "no-unreachable": "off",
    "no-useless-escape": "off",
  },
}, {
  // ── 棘轮（ratchet）：以下两条规则对**新代码与已清理文件**强制生效 ──────────
  //
  // 为什么单独列出：CI 用 `eslint . --max-warnings=0`，所以无法在一次改动里
  // 把仓库里 145 处历史命中全部清零；但把它们永久关掉，等于让"lint 通过"
  // 变成一个没有任何信息量的信号（这正是过去发生的事）。
  // 折中：规则默认 error，只对现存违规文件豁免，清单只减不增。
  //
  // - @typescript-eslint/no-explicit-any：隐式/显式 any 会让内核 AST 的形状
  //   错误在编译期无人看守（历史上本项目在 engine 层有 71 处）。
  // - react-hooks/exhaustive-deps：陈旧闭包是画布/交互类组件最常见的偶发
  //   崩溃来源（NodePipeline.tsx 一个文件里有 27 个 useEffect）。
}, {
  files: legacyViolations,
  rules: { "@typescript-eslint/no-explicit-any": "off" },
}, {
  files: legacyHookDeps,
  rules: { "react-hooks/exhaustive-deps": "off" },
}, {
  ignores: [
    "node_modules/**", ".next/**", "out/**", "build/**", "next-env.d.ts", "examples/**", "skills",
    // public/ 是原样提供的静态资源，不是本项目源码；尤其 `scripts/fetch-vision-assets.mjs`
    // 复制进来的 MediaPipe wasm 胶水是第三方压缩产物（require()/this 别名等），
    // 让它进 lint 只会把 CI 变成在检别人的代码。
    // 这条正是本轮踩到的：wasm 一落地，`eslint .` 立刻报 6 处第三方文件错误。
    "public/**",
    // video/ 是宣传片工程（HyperFrames 脚手架 + 生成的 composition 脚本），
    // 不属于本应用源码。它自带 package.json / node_modules / 打包产物，
    // 让 `eslint .` 扫进去既慢又没有意义（同 public/ 的理由）。
    "video/**",
    // .workbuddy/ 是本地 agent 的记忆与计划文件，不是源码。
    ".workbuddy/**",
  ]
}];

export default eslintConfig;
