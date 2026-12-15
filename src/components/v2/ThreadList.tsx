'use client';

import { useMemo } from 'react';
import { MessageSquare, Plus, Settings2, Trash2 } from 'lucide-react';
import { useV2Store } from '@/lib/v2/store';
import type { Thread } from '@/lib/v2/types';

function groupLabel(ts: number): string {
  const now = new Date();
  const d = new Date(ts);
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return '今天';
  const diff = now.getTime() - ts;
  if (diff < 7 * 864e5) return '过去 7 天';
  return '更早';
}

function groupThreads(threads: Thread[]): { label: string; items: Thread[] }[] {
  const map = new Map<string, Thread[]>();
  for (const t of threads) {
    const label = groupLabel(t.updatedAt);
    const list = map.get(label);
    if (list) list.push(t);
    else map.set(label, [t]);
  }
  const order = ['今天', '过去 7 天', '更早'];
  return order.filter((k) => map.has(k)).map((label) => ({ label, items: map.get(label)! }));
}

export function ThreadList({ onOpenSettings }: { onOpenSettings: () => void }) {
  const threads = useV2Store((s) => s.threads);
  const activeId = useV2Store((s) => s.activeThreadId);
  const newThread = useV2Store((s) => s.newThread);
  const selectThread = useV2Store((s) => s.selectThread);
  const deleteThread = useV2Store((s) => s.deleteThread);

  const groups = useMemo(() => groupThreads(threads), [threads]);

  return (
    <nav className="v-panel flex h-full w-[264px] shrink-0 flex-col border-r v-border">
      {/* 品牌 + 新会话 */}
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <div className="flex items-center gap-2">
          <span className="v-accent-bg grid size-6 place-items-center rounded-md text-[13px] font-semibold">
            M
          </span>
          <span className="v-serif text-[16px] font-medium tracking-tight">OmniMath</span>
        </div>
        <button
          type="button"
          onClick={() => newThread()}
          className="v-icon-btn grid size-8 place-items-center rounded-lg"
          aria-label="新会话"
          title="新会话"
        >
          <Plus className="size-4" />
        </button>
      </div>

      {/* 会话列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {groups.length === 0 && (
          <p className="v-faint px-3 py-8 text-center text-[12px] leading-relaxed">
            还没有会话
            <br />
            在右侧输入你的第一个数学问题
          </p>
        )}
        {groups.map((g) => (
          <div key={g.label} className="mb-2">
            <div className="v-faint px-2 pb-1 pt-3 text-[11px] font-medium tracking-wide">
              {g.label}
            </div>
            {g.items.map((t) => {
              const active = t.id === activeId;
              return (
                <div
                  key={t.id}
                  className="group relative"
                >
                  <button
                    type="button"
                    onClick={() => selectThread(t.id)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                      active ? 'v-surface v-shadow v-text' : 'v-muted v-hover-surface'
                    }`}
                    style={active ? {} : undefined}
                  >
                    <MessageSquare className="size-3.5 shrink-0 opacity-60" />
                    <span className="truncate">{t.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteThread(t.id);
                    }}
                    className="v-faint hover:v-accent absolute right-1.5 top-1/2 hidden size-6 -translate-y-1/2 place-items-center rounded-md group-hover:grid"
                    aria-label="删除会话"
                    title="删除会话"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* 底部 */}
      <div className="flex items-center gap-1 border-t v-border p-2">
        <button
          type="button"
          onClick={onOpenSettings}
          className="v-muted v-hover-text flex flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] transition-colors hover:bg-[var(--v-surface-2)]"
        >
          <Settings2 className="size-3.5" />
          模型与 API Key
        </button>
        <a
          href="/"
          className="v-faint v-hover-text rounded-lg px-2 py-2 text-[11px] transition-colors"
          title="返回旧版工作台"
        >
          旧版
        </a>
      </div>
    </nav>
  );
}
