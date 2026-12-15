/**
 * OmniMath Kernel Client — 公共入口
 *
 * 主线程 / React 组件只从这里拿内核能力，不直接接触 Worker 协议。
 */

export {
  KernelClient,
  getKernelClient,
  resetKernelClient,
} from './client';
export type {
  KernelClientOptions,
  KernelClientStatus,
  KernelInvokeOptions,
} from './client';
export { useKernel, useKernelStatus, useCapability } from './hooks';
export type { UseCapabilityState, UseCapabilityRunOptions } from './hooks';
