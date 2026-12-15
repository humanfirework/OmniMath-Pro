/**
 * OmniMath Kernel — 能力注册表
 *
 * 职责：
 *   1. 输入校验（zod）——非法输入绝不进入实现。
 *   2. 超时与取消——统一在这里兜住，能力实现只管协作式检查 signal。
 *   3. 错误归一化——任何 throw 都变成带诊断的 KernelResult。
 *   4. 自省——给 UI / Agent 输出能力清单与 JSON Schema。
 */

import { z } from 'zod';
import type { CapabilityInfo, KernelCapability, KernelContext } from './types';
import { DEFAULT_PROFILE } from './types';
import { kernelFail, kernelFromError, type KernelResult } from '../result';
import type { Diagnostic } from '../diagnostics';
import { DIAGNOSTIC_CODES } from '../diagnostics';
import type { MathValue } from '../values/types';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** 内部取消异常：只在注册表内部使用。 */
class KernelAbortError extends Error {
  constructor(public reason: 'timeout' | 'cancel') {
    super(reason === 'timeout' ? 'capability timed out' : 'capability cancelled');
    this.name = 'KernelAbortError';
  }
}

export interface InvokeOptions extends Partial<KernelContext> {
  /** 覆盖能力默认超时。 */
  timeoutMs?: number;
  /** 传递给能力的进度回调（同时用于 Worker 协议转发）。 */
  onProgress?: KernelContext['onProgress'];
}

export class KernelRegistry {
  private readonly capabilities = new Map<string, KernelCapability<never, MathValue>>();

  constructor(capabilities: Array<KernelCapability<any, any>> = []) {
    for (const cap of capabilities) this.register(cap);
  }

  register<I, O extends MathValue>(capability: KernelCapability<I, O>): void {
    if (this.capabilities.has(capability.id)) {
      throw new Error(`[kernel] capability already registered: ${capability.id}`);
    }
    this.capabilities.set(capability.id, capability as unknown as KernelCapability<never, MathValue>);
  }

  has(id: string): boolean {
    return this.capabilities.has(id);
  }

  get(id: string): KernelCapability<never, MathValue> | undefined {
    return this.capabilities.get(id);
  }

  list(): CapabilityInfo[] {
    return [...this.capabilities.values()]
      .map((cap) => ({
        id: cap.id,
        version: cap.version,
        title: cap.title,
        description: cap.description,
        outputKinds: cap.outputKinds,
        workerSafe: cap.workerSafe,
        timeoutMs: cap.timeoutMs,
        examples: cap.examples,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /** 给 AI 的能力清单：id + 说明 + 输入 JSON Schema + 示例。 */
  describeForAI(): string {
    return this.list()
      .map((info) => {
        const cap = this.capabilities.get(info.id);
        let schema = '{}';
        if (cap) {
          try {
            schema = JSON.stringify(z.toJSONSchema(cap.inputSchema));
          } catch {
            schema = '{"type":"object","note":"schema unavailable"}';
          }
        }
        const examples = info.examples
          .map((ex) => `  - ${JSON.stringify(ex.input)}${ex.note ? ` // ${ex.note}` : ''}`)
          .join('\n');
        return [
          `### ${info.id} (v${info.version}) — ${info.title}`,
          info.description,
          `input: ${schema}`,
          `output: ${info.outputKinds.join(' | ')}`,
          examples ? `examples:\n${examples}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      })
      .join('\n\n');
  }

  /** 统一调用入口：校验 → 执行 → 超时/取消 → 归一化。 */
  async invoke(id: string, rawInput: unknown, options: InvokeOptions = {}): Promise<KernelResult> {
    const startedAt = now();
    const cap = this.capabilities.get(id);
    if (!cap) {
      return kernelFail({
        capability: id,
        durationMs: now() - startedAt,
        diagnostics: [
          {
            code: DIAGNOSTIC_CODES.unsupported,
            severity: 'error',
            message: `未知能力：${id}`,
            hint: `可用能力：${[...this.capabilities.keys()].join(', ') || '（空）'}`,
          },
        ],
      });
    }

    const parsed = cap.inputSchema.safeParse(rawInput);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
      const diagnostics: Diagnostic[] = [
        {
          code: DIAGNOSTIC_CODES.invalidInput,
          severity: 'error',
          message: `输入不符合 ${id} 的契约`,
          hint: issues,
        },
      ];
      return kernelFail({
        capability: id,
        capabilityVersion: cap.version,
        durationMs: now() - startedAt,
        diagnostics,
      });
    }

    const timeoutMs = Math.max(50, options.timeoutMs ?? cap.timeoutMs);
    const controller = new AbortController();
    let abortReason: 'timeout' | 'cancel' | null = null;

    const onOuterAbort = () => {
      abortReason = 'cancel';
      controller.abort();
    };
    if (options.signal) {
      if (options.signal.aborted) {
        abortReason = 'cancel';
        controller.abort();
      } else {
        options.signal.addEventListener('abort', onOuterAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      if (abortReason === null) abortReason = 'timeout';
      controller.abort();
    }, timeoutMs);

    const abortPromise = new Promise<never>((_, reject) => {
      if (controller.signal.aborted) {
        reject(new KernelAbortError(abortReason ?? 'cancel'));
        return;
      }
      controller.signal.addEventListener(
        'abort',
        () => reject(new KernelAbortError(abortReason ?? 'cancel')),
        { once: true },
      );
    });

    const ctx: KernelContext = {
      scope: options.scope ?? {},
      profile: options.profile ?? DEFAULT_PROFILE,
      signal: controller.signal,
      onProgress: options.onProgress,
      now: options.now,
      engine: options.engine,
    };

    try {
      const result = await Promise.race([
        Promise.resolve(cap.run(parsed.data, ctx)),
        abortPromise,
      ]);
      return {
        ...result,
        meta: {
          ...result.meta,
          capability: id,
          capabilityVersion: cap.version,
          durationMs: result.meta.durationMs || now() - startedAt,
          engine: options.engine ?? result.meta.engine,
        },
      };
    } catch (error) {
      const isAbort = error instanceof KernelAbortError;
      const reason = isAbort ? error.reason : abortReason;
      if (reason === 'timeout') {
        return kernelFail({
          capability: id,
          capabilityVersion: cap.version,
          durationMs: now() - startedAt,
          timedOut: true,
          diagnostics: [
            {
              code: DIAGNOSTIC_CODES.timeout,
              severity: 'error',
              message: `能力 ${id} 超过 ${timeoutMs}ms 未完成，已中止`,
              hint: '缩小输入规模（采样点数 / 矩阵维度）后重试。',
            },
          ],
        });
      }
      if (reason === 'cancel') {
        return kernelFail({
          capability: id,
          capabilityVersion: cap.version,
          durationMs: now() - startedAt,
          aborted: true,
          diagnostics: [
            {
              code: DIAGNOSTIC_CODES.cancelled,
              severity: 'info',
              message: `能力 ${id} 已被取消`,
            },
          ],
        });
      }
      return kernelFromError(error, {
        capability: id,
        capabilityVersion: cap.version,
        durationMs: now() - startedAt,
        engine: options.engine,
      });
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onOuterAbort);
    }
  }
}

/** 进程内默认注册表（Worker 与主线程回退共用同一份能力实现）。 */
export const registry = new KernelRegistry();
