/**
 * OmniMath Kernel — Web Worker 入口
 *
 * 只做三件事：接消息、调注册表、回消息。所有数学能力都通过
 * `capabilities` 注册表间接执行，Worker 本身不理解任何数学。
 *
 * 为什么用 `self as unknown as {...}` 而不是 `DedicatedWorkerGlobalScope`：
 * 项目 tsconfig 同时包含 DOM lib，直接引入 webworker lib 会与 DOM 的
 * `self` 声明冲突；这里只需要 postMessage / addEventListener 两个方法。
 */

import { capabilities } from '../capabilities';
import { applyScopeSnapshot, resetLegacyScope } from '../engines/legacy';
import type { WorkerRequest, WorkerResponse } from './protocol';

const port = self as unknown as {
  postMessage(message: WorkerResponse): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<WorkerRequest>) => void): void;
};

const controllers = new Map<string, AbortController>();

function post(message: WorkerResponse): void {
  port.postMessage(message);
}

async function handleInvoke(request: Extract<WorkerRequest, { type: 'invoke' }>): Promise<void> {
  const controller = new AbortController();
  controllers.set(request.id, controller);
  try {
    if (request.scope) applyScopeSnapshot(request.scope);
    const result = await capabilities.invoke(request.capability, request.input, {
      signal: controller.signal,
      timeoutMs: request.timeoutMs,
      engine: 'worker',
      onProgress: (progress) => post({ type: 'progress', id: request.id, progress }),
    });
    post({ type: 'result', id: request.id, result });
  } catch (error) {
    post({
      type: 'fatal',
      id: request.id,
      diagnostic: {
        code: 'E_INTERNAL',
        severity: 'error',
        message: error instanceof Error ? error.message : String(error),
      },
    });
  } finally {
    controllers.delete(request.id);
  }
}

port.addEventListener('message', (event) => {
  const request = event.data;
  if (!request || typeof request !== 'object') return;

  switch (request.type) {
    case 'invoke':
      void handleInvoke(request);
      break;
    case 'cancel':
      controllers.get(request.id)?.abort();
      break;
    case 'ping':
      post({ type: 'pong', id: request.id });
      break;
    case 'describe':
      post({ type: 'described', id: request.id, text: capabilities.describeForAI() });
      break;
    case 'reset':
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      resetLegacyScope();
      break;
    default:
      break;
  }
});

post({ type: 'ready', capabilities: capabilities.list().map((info) => info.id) });
