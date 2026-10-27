/**
 * 持久化写入的统一实现。
 *
 * 为什么要有这个文件（实测依据，见 docs/专业化体检与改进路线.md §20）：
 * 各 store 原先各自 `clearTimeout + setTimeout(..., 300~400)` 再 `setItem`，
 * 有两个后果：
 *   1. **退出即丢**：纯 trailing 防抖没有「立即落盘」通道，窗口关闭 / 崩溃时
 *    最后一段改动还在定时器里。桌面软件丢用户脚本是不可接受的。
 *   2. **静默失效**：`setItem` 抛 QuotaExceededError 被 `catch {}` 吞掉，
 *    从此每次保存都失败而用户毫不知情，直到下次启动发现工作没了。
 *
 * 本模块解决方式：
 *   - `createWriter` / `createSaver`：防抖 + **maxWait 上限**（连续编辑也至少每
 *     maxWait 落一次，把最坏暴露窗口从「无界」压到 maxWait）；
 *   - `flush()`：同步落盘通道，`pagehide` / 切到后台时自动调用；
 *   - 写入失败（含异步后端的 reject）**必须上报**，不再吞掉。
 */

export type PersistFailureReason = 'quota' | 'unavailable';

export interface PersistFailure {
  /** 存储键（localStorage key 或 IndexedDB key） */
  key: string;
  /** 尝试写入的字节数（UTF-16 字符数，用于量级判断） */
  bytes: number;
  reason: PersistFailureReason;
  /**
   * 可选的补充说明，用于覆盖 UI 层的默认建议文案。
   * 例：脚本树写在 IndexedDB 里，「清理运行历史」的建议对它并不成立。
   */
  detail?: string;
}

type FailureHandler = (failure: PersistFailure) => void;

let failureHandler: FailureHandler | null = null;

/**
 * 注册失败提示回调（由 UI 层注入 toast）。store 层不依赖 UI，
 * 因此这里只做分发；未注册时退化为 console.error —— 关键是不能什么都不做。
 */
export function setPersistenceFailureHandler(handler: FailureHandler | null): void {
  failureHandler = handler;
}

/** 所有已注册 saver 的同步落盘入口。 */
const flushers = new Set<() => void>();

/** 立即落盘所有有待写内容的 store。显式「保存」与退出前都该走这里。 */
export function flushAllPersisted(): void {
  for (const flush of flushers) {
    try {
      flush();
    } catch {
      // 一个 store 落盘失败不能连累其它 store；失败已在各自 write 里上报过。
    }
  }
}

let guardsInstalled = false;

/**
 * 安装「离开页面即落盘」守卫。幂等，SSR 下不装。
 * 用 pagehide + visibilitychange(hidden)：两者覆盖桌面窗口关闭与切后台，
 * 且不需要像 beforeunload 那样注册即可取消，风险更低。
 */
export function installPersistenceGuards(): void {
  if (guardsInstalled || typeof window === 'undefined') return;
  guardsInstalled = true;
  window.addEventListener('pagehide', flushAllPersisted);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAllPersisted();
  });
}

function isQuotaError(err: unknown): boolean {
  if (!(err instanceof DOMException)) return false;
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
}

function emitFailure(key: string, bytes: number, err: unknown, detail?: string): void {
  const failure: PersistFailure = {
    key,
    bytes,
    reason: isQuotaError(err) ? 'quota' : 'unavailable',
    ...(detail ? { detail } : null),
  };
  if (failureHandler) failureHandler(failure);
  else console.error('[persistence] 写入失败', failure, err);
}

/** 体积只用于诊断（量级判断），算不出来不能影响上报本身。 */
function estimateBytes(payload: unknown): number {
  try {
    if (typeof payload === 'string') return payload.length;
    const json = JSON.stringify(payload);
    return typeof json === 'string' ? json.length : 0;
  } catch {
    return 0;
  }
}

/**
 * 直接上报一次持久化失败。用于「不是 write 抛出、而是 store 侧自己决定不能落盘」
 * 的情况 —— 典型是脚本树读取失败后冻结写入（见 fileSystemStore）。
 * 与吞掉 catch 相对：这类降级必须说出口。
 */
export function reportPersistenceFailure(key: string, err: unknown, detail?: string): void {
  emitFailure(key, 0, err, detail);
}

function isThenable(value: void | Promise<void>): value is Promise<void> {
  return typeof (value as Promise<void> | undefined)?.then === 'function';
}

export interface Saver {
  /** 记录「有改动」，按需调度落盘。 */
  schedule: () => void;
  /** 同步落盘（无待写内容时不做任何事）。 */
  flush: () => void;
  /** 是否有尚未落盘的改动。 */
  hasPending: () => boolean;
  /** 卸载：清定时器并摘掉 flush 注册。 */
  dispose: () => void;
}

export interface WriterOptions<T> {
  /** 存储键，同时作为失败上报的标识 */
  key: string;
  /** 序列化当前状态。返回值就是要写进去的内容（字符串，或可结构化克隆的对象）。 */
  serialize: () => T;
  /**
   * 底层写入。允许返回 Promise（IndexedDB 等异步后端）：
   * reject 与 throw 走同一条失败上报路径，绝不静默。
   */
  write: (payload: T) => void | Promise<void>;
  /** 失败上报里的体积估计，默认按字符串长度 / JSON 长度。 */
  sizeOf?: (payload: T) => number;
  /** 静止多久后落盘。默认 400ms。 */
  debounceMs?: number;
  /** 连续变更时最长多久强制落一次。默认 2000ms，设为 0 表示不封顶（纯防抖）。 */
  maxWaitMs?: number;
}

/**
 * 创建「防抖 + 上限 + 失败必须上报」的写入器，后端无关。
 * localStorage 之外的后端（如 IndexedDB）走它，从而共用同一套落盘纪律。
 */
export function createWriter<T>(options: WriterOptions<T>): Saver {
  const { key, serialize, write, sizeOf } = options;
  const debounceMs = options.debounceMs ?? 400;
  const maxWaitMs = options.maxWaitMs ?? 2000;

  let timer: ReturnType<typeof setTimeout> | null = null;
  /** 本轮「第一次被弄脏」的时间戳；0 表示当前没有待写内容。 */
  let dirtySince = 0;

  const report = (payload: T, err: unknown) => {
    let bytes: number;
    try {
      bytes = sizeOf ? sizeOf(payload) : estimateBytes(payload);
    } catch {
      bytes = 0;
    }
    emitFailure(key, bytes, err);
  };

  const doWrite = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (dirtySince === 0) return;
    dirtySince = 0;

    let payload: T;
    try {
      payload = serialize();
    } catch {
      return;
    }
    try {
      const result = write(payload);
      if (isThenable(result)) {
        // 异步后端：失败藏在 rejection 里。这里不 await（flush 必须立即返回，
        // pagehide 之后也没有 await 的机会），但必须接住，否则又变成静默丢弃。
        result.then(undefined, (err: unknown) => report(payload, err));
      }
    } catch (err) {
      report(payload, err);
    }
  };

  const schedule = () => {
    if (typeof window === 'undefined') return;
    installPersistenceGuards();
    const now = Date.now();
    if (dirtySince === 0) dirtySince = now;
    if (timer !== null) clearTimeout(timer);
    // 剩余可等时间：到 maxWait 还有多久；到点就不再往后拖。
    const untilCap = maxWaitMs > 0 ? Math.max(0, dirtySince + maxWaitMs - now) : debounceMs;
    timer = setTimeout(doWrite, Math.min(debounceMs, untilCap));
  };

  const hasPending = () => dirtySince !== 0 || timer !== null;

  const flush = () => {
    if (!hasPending()) return;
    doWrite();
  };

  const flusher = () => flush();
  flushers.add(flusher);

  const dispose = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    dirtySince = 0;
    flushers.delete(flusher);
  };

  return { schedule, flush, hasPending, dispose };
}

export interface SaverOptions {
  /** localStorage key */
  key: string;
  /** 序列化当前状态。返回的字符串就是要写进去的内容。 */
  serialize: () => string;
  /** 静止多久后落盘。默认 400ms。 */
  debounceMs?: number;
  /** 连续变更时最长多久强制落一次。默认 2000ms，设为 0 表示不封顶（纯防抖）。 */
  maxWaitMs?: number;
  /** 覆盖底层写入（测试注入用）。默认 localStorage.setItem(key, payload)。 */
  write?: (payload: string) => void;
}

/**
 * localStorage 版写入器（UI / 设置类 store 用它）。
 *
 * 语义：
 *   - 变更停止 debounceMs 后落盘；
 *   - 变更一直不停时，最迟 maxWaitMs 也落一次（把崩溃/退出的丢失上界钉死）；
 *   - 失败通过 setPersistenceFailureHandler 上报，绝不静默。
 */
export function createSaver(options: SaverOptions): Saver {
  return createWriter<string>({
    key: options.key,
    serialize: options.serialize,
    debounceMs: options.debounceMs,
    maxWaitMs: options.maxWaitMs,
    write:
      options.write ??
      ((payload: string) => {
        localStorage.setItem(options.key, payload);
      }),
  });
}
