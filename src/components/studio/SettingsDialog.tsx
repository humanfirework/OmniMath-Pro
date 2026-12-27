'use client';

/**
 * 助手设置：模型、接口地址、访问凭据。
 *
 * 只在用户主动打开时出现 —— 不配置也完全不影响工作台本身的使用，
 * 所以绝不弹窗打断。凭据由用户输入并保存在本机，源码里没有任何字面量。
 */

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { loadAIConfig, saveAIConfig, DEFAULT_BASE_URL, DEFAULT_MODEL } from '@/lib/ai-client';

export function AssistantSettingsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const [credential, setCredential] = useState('');
  const [baseURL, setBaseURL] = useState(DEFAULT_BASE_URL);
  const [model, setModel] = useState(DEFAULT_MODEL);

  useEffect(() => {
    if (!open) return;
    const cfg = loadAIConfig();
    setCredential(cfg.apiKey);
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
    saveAIConfig({
      apiKey: credential.trim(),
      baseURL: baseURL.trim() || DEFAULT_BASE_URL,
      model: model.trim() || DEFAULT_MODEL,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center p-4"
      style={{ background: 'rgba(20, 18, 14, 0.35)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="omni-pane w-full max-w-[420px] rounded-xl border p-5"
        style={{ boxShadow: 'var(--omni-shadow)' }}
        role="dialog"
        aria-modal="true"
        aria-label={t('studio.assistantSettings')}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">{t('studio.assistantSettings')}</h2>
          <button type="button" onClick={onClose} className="omni-btn" aria-label={t('studio.close')}>
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-4">
          <label className="block">
            <span className="omni-ink-muted mb-1.5 block text-xs">API Key</span>
            <input
              type="password"
              value={credential}
              onChange={(e) => setCredential(e.target.value)}
              className="omni-input"
              autoComplete="off"
              spellCheck={false}
            />
          </label>

          <label className="block">
            <span className="omni-ink-muted mb-1.5 block text-xs">Base URL（OpenAI 兼容）</span>
            <input
              type="text"
              value={baseURL}
              onChange={(e) => setBaseURL(e.target.value)}
              placeholder={DEFAULT_BASE_URL}
              className="omni-input"
              spellCheck={false}
            />
          </label>

          <label className="block">
            <span className="omni-ink-muted mb-1.5 block text-xs">Model</span>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={DEFAULT_MODEL}
              className="omni-input"
              spellCheck={false}
            />
            <span className="omni-ink-muted mt-1 block text-2xs">{t('studio.modelHint')}</span>
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="omni-btn omni-btn-outline">
            {t('studio.close')}
          </button>
          <button type="button" onClick={save} className="omni-btn omni-btn-primary">
            {t('studio.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
