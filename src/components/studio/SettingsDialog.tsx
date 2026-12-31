'use client';

/**
 * 助手设置：模型、接口地址、访问凭据。
 *
 * 只在用户主动打开时出现 —— 不配置也完全不影响工作台本身的使用，
 * 所以绝不弹窗打断。凭据由用户输入并保存在本机，源码里没有任何字面量。
 * 内置几个常见 OpenAI 兼容服务商的预设（只改地址与模型名，不填 Key），
 * 并提供「测试连接」在保存前验证配置是否可用。
 */

import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { useT } from '@/lib/i18n';
import {
  loadAIConfig,
  saveAIConfig,
  loadCustomAgentPrompt,
  saveCustomAgentPrompt,
  testAIConfig,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  type AITestResult,
} from '@/lib/ai-client';

interface ProviderPreset {
  id: string;
  label: string;
  baseURL: string;
  model: string;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'openai', label: 'OpenAI', baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'deepseek', label: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'qwen', label: '通义千问（兼容模式）', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { id: 'zhipu', label: '智谱 GLM', baseURL: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { id: 'siliconflow', label: '硅基流动 SiliconFlow', baseURL: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
  { id: 'ollama', label: 'Ollama（本机模型）', baseURL: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
  { id: 'custom', label: '自定义 AI 智能体（OpenAI 兼容）', baseURL: '', model: '' },
];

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
  const [agentPrompt, setAgentPrompt] = useState('');
  const [provider, setProvider] = useState('openai');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AITestResult | null>(null);

  useEffect(() => {
    if (!open) return;
    const cfg = loadAIConfig();
    setCredential(cfg.apiKey);
    setBaseURL(cfg.baseURL || DEFAULT_BASE_URL);
    setModel(cfg.model || DEFAULT_MODEL);
    setAgentPrompt(loadCustomAgentPrompt());
    setTestResult(null);
    setTesting(false);
    // 根据已填写的地址反推服务商，方便用户看到当前用的是哪家
    const matched = PROVIDER_PRESETS.find(
      (p) => p.id !== 'custom' && p.baseURL.replace(/\/+$/, '') === (cfg.baseURL || '').replace(/\/+$/, ''),
    );
    setProvider(matched?.id ?? 'custom');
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

  const applyPreset = (id: string) => {
    setProvider(id);
    setTestResult(null);
    const preset = PROVIDER_PRESETS.find((p) => p.id === id);
    if (preset && preset.id !== 'custom') {
      setBaseURL(preset.baseURL);
      setModel(preset.model);
    }
  };

  const save = () => {
    saveAIConfig({
      apiKey: credential.trim(),
      baseURL: baseURL.trim() || DEFAULT_BASE_URL,
      model: model.trim() || DEFAULT_MODEL,
    });
    saveCustomAgentPrompt(agentPrompt);
    onClose();
  };

  const runTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAIConfig({
        apiKey: credential.trim(),
        baseURL: baseURL.trim() || DEFAULT_BASE_URL,
        model: model.trim() || DEFAULT_MODEL,
      });
      setTestResult(res);
    } finally {
      setTesting(false);
    }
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
        className="omni-pane max-h-[90vh] w-full max-w-[440px] overflow-y-auto rounded-xl border p-5"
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
            <span className="omni-ink-muted mb-1.5 block text-xs">服务商预设</span>
            <select
              value={provider}
              onChange={(e) => applyPreset(e.target.value)}
              className="omni-input"
            >
              {PROVIDER_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="omni-ink-muted mb-1.5 block text-xs">API Key（只保存在本机）</span>
            <input
              type="password"
              value={credential}
              onChange={(e) => {
                setCredential(e.target.value);
                setTestResult(null);
              }}
              className="omni-input"
              autoComplete="off"
              spellCheck={false}
              placeholder="sk-…"
            />
          </label>

          <label className="block">
            <span className="omni-ink-muted mb-1.5 block text-xs">Base URL（OpenAI 兼容）</span>
            <input
              type="text"
              value={baseURL}
              onChange={(e) => {
                setBaseURL(e.target.value);
                setTestResult(null);
              }}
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
              onChange={(e) => {
                setModel(e.target.value);
                setTestResult(null);
              }}
              placeholder={DEFAULT_MODEL}
              className="omni-input"
              spellCheck={false}
            />
            <span className="omni-ink-muted mt-1 block text-2xs">{t('studio.modelHint')}</span>
          </label>

          <label className="block">
            <span className="omni-ink-muted mb-1.5 block text-xs">
              自定义智能体指令（可选）
            </span>
            <textarea
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
              rows={3}
              className="omni-input resize-y font-mono text-xs leading-relaxed"
              placeholder="例如：你是我配置的「考研数学助教」，回答时先给思路再给答案，多结合当前草稿举例…"
              spellCheck={false}
            />
            <span className="omni-ink-muted mt-1 block text-2xs">
              如果你接的是自己搭建的 AI 智能体 / 自建网关（OpenAI 兼容的 /chat/completions 接口），
              这里写的角色与规则会附加在工作台上下文里一起发送。
            </span>
          </label>

          {testResult && (
            <div
              className="flex items-start gap-1.5 rounded-md border px-2.5 py-2 text-xs"
              style={{
                borderColor: testResult.ok ? 'var(--success)' : 'var(--destructive)',
                color: testResult.ok ? 'var(--success)' : 'var(--destructive)',
              }}
              role="status"
            >
              {testResult.ok ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 size-3.5 shrink-0" />
              )}
              <span className="min-w-0 break-words">{testResult.message}</span>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void runTest()}
            disabled={testing || !credential.trim()}
            className="omni-btn omni-btn-outline"
            title="用当前填写的内容发一条最小请求，验证是否可用"
          >
            {testing ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {testing ? '正在测试…' : '测试连接'}
          </button>
          <span className="flex-1" />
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