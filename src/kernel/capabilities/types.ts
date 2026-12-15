/**
 * OmniMath Kernel — 能力（capability）契约
 *
 * 一个能力 = 一个稳定 id + 一个 zod 输入契约 + 一个纯计算实现。
 * 所有数学功能（求值、化简、绘图采样、线代、概率统计、求解器…）
 * 都通过注册表暴露，UI 与 Agent 只认能力 id，不认具体实现文件。
 */

import type { ZodType } from 'zod';
import type { Dialect } from '../ast';
import type { MathValue, MathValueKind } from '../values/types';
import type { KernelResult, Step } from '../result';
import type { Diagnostic } from '../diagnostics';

/** 语义配置：同一份能力在不同方言/底数约定下行为一致。 */
export interface SemanticProfile {
  dialect: Dialect;
  /** `log(x)` 的默认底数：产品语义固定为 10，符号路径用 'e'。 */
  logBase: 10 | 'e';
  angleUnit: 'rad' | 'deg';
}

export const DEFAULT_PROFILE: SemanticProfile = {
  dialect: 'omnimath',
  logBase: 10,
  angleUnit: 'rad',
};

/** 进度上报（长任务：采样、扫描、求解）。 */
export interface KernelProgress {
  capability: string;
  phase: string;
  done: number;
  total: number;
}

export interface KernelContext {
  /** 变量快照（可结构化克隆的普通对象）。 */
  scope: Record<string, unknown>;
  profile: SemanticProfile;
  /** 取消信号：能力实现必须协作式检查。 */
  signal?: AbortSignal;
  onProgress?: (progress: KernelProgress) => void;
  /** 便于测试注入的时间源。 */
  now?: () => number;
  /** 执行位置标记，由注册表/客户端写入结果 meta。 */
  engine?: 'worker' | 'thread';
}

/** 能力静态描述（供 UI 列表 / AI 工具清单使用）。 */
export interface CapabilityInfo {
  id: string;
  version: string;
  title: string;
  description: string;
  outputKinds: MathValueKind[];
  workerSafe: boolean;
  timeoutMs: number;
  examples: Array<{ input: unknown; note?: string }>;
}

export interface KernelCapability<I = unknown, O extends MathValue = MathValue> {
  id: string;
  version: string;
  title: string;
  description: string;
  /** 输入校验：非法输入在进入实现前就被拒绝。 */
  inputSchema: ZodType<I>;
  outputKinds: MathValueKind[];
  /** 是否允许在 Worker 中执行（默认 true；需要 DOM 的能力必须为 false）。 */
  workerSafe: boolean;
  /** 单次调用超时（毫秒）。 */
  timeoutMs: number;
  examples: Array<{ input: unknown; note?: string }>;
  run(input: I, ctx: KernelContext): Promise<KernelResult<O>> | KernelResult<O>;
}

/** 能力 id 常量：字符串是跨进程/跨版本的契约，集中定义避免拼写漂移。 */
export const CAPABILITY_IDS = {
  evaluate: 'core.evaluate',
  simplify: 'core.simplify',
  sample2d: 'plot.sample2d',
  det: 'linalg.det',
} as const;

export type CapabilityId = (typeof CAPABILITY_IDS)[keyof typeof CAPABILITY_IDS];

/** 供能力实现复用的步骤构造器。 */
export function step(id: string, title: string, latex: string, detail?: string): Step {
  return { id, title, latex, detail };
}

/** 诊断透传类型别名，避免能力文件重复 import 路径。 */
export type { Diagnostic };
