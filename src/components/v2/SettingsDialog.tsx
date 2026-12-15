'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { loadAIConfig, saveAIConfig, DEFAULT_BASE_URL, DEFAULT_MODEL } from '@/lib/ai-client';

export function SettingsDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [apiKey, setApiKey] = useState('');
  const [baseURL, setBaseURL] = useState(DEFAULT_BASE_URL);
  const [model, setModel] = useState(DEFAULT_MODEL);

  useEffect(() => {
    if (!open) return;
    const cfg = loadAIConfig();
    setApiKey(cfg.apiKey);
    setBaseURL(cfg.baseURL || DEFAULT_BASE_URL);
    setModel(cfg.model || DEFAULT_MODEL);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const save = () => {
    const ok = saveAIConfig({
      apiKey: apiKey.trim(),
      baseURL: baseURL.trim() || DEFAULT_BASE_URL,
      model: model.trim() || DEFAULT_MODEL,
    });
    if (ok) {
      onSaved?.();
      onClose();
    }
  };

  const field =
    'v-surface v-text w-full rounded-lg border px-3 py-2 text-[13px] placeholder:text-[var(--v-faint)] focus:border-[var(--v-accent-border)]';

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center p-4"
      style={{ background: 'rgba(20, 16, 10, 0.35)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="v-surface v-border v-shadow-lg w-full max-w-[440px] rounded-2xl border p-5"
        role="dialog"
        aria-modal="true"
        aria-label="模型与 API Key"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="v-serif text-[17px] font-medium">模型与 API Key</h2>
          <button type="button" onClick={onClose} className="v-icon-btn grid size-8 place-items-center rounded-lg" aria-label="关闭">
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-4">
          <label className="block">
            <span className="v-muted mb-1.5 block text-[12px]">API Key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-…"
              className={field}
              style={{ borderColor: 'var(--v-border)' }}
              autoComplete="off"
            />
            <span className="v-faint mt-1 block text-[11px]">
              只保存在本机浏览器 localStorage，不会上传到其它地方。
            </span>
          </label>

          <label className="block">
            <span className="v-muted mb-1.5 block text-[12px]">Base URL（OpenAI 兼容）</span>
            <input
              type="text"
              value={baseURL}
              onChange={(e) => setBaseURL(e.target.value)}
              placeholder={DEFAULT_BASE_URL}
              className={field}
              style={{ borderColor: 'var(--v-border)' }}
              spellCheck={false}
            />
          </label>

          <label className="block">
            <span className="v-muted mb-1.5 block text-[12px]">模型</span>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={DEFAULT_MODEL}
              className={field}
              style={{ borderColor: 'var(--v-border)' }}
              spellCheck={false}
            />
            <span className="v-faint mt-1 block text-[11px]">
              支持 tool calling 的模型都可以，例如 gpt-4o-mini、deepseek-chat。
            </span>
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="v-muted v-surface-2 v-border v-hover-text rounded-lg border px-3.5 py-1.5 text-[13px]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={save}
            className="v-accent-bg rounded-lg px-3.5 py-1.5 text-[13px] font-medium"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
