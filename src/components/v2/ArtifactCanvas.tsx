'use client';

import { useRef } from 'react';
import { Download, X } from 'lucide-react';
import { useV2Store } from '@/lib/v2/store';
import type { Artifact } from '@/lib/v2/types';
import { ARTIFACT_KIND_LABEL } from '@/lib/v2/tools';
import { Plot2DView } from './artifacts/Plot2DView';
import { Plot3DView } from './artifacts/Plot3DView';
import { Markdown } from './Markdown';

function exportPng(container: HTMLElement | null, title: string) {
  const canvas = container?.querySelector('canvas');
  if (!canvas) return;
  try {
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[\\/:*?"<>|]/g, '_')}.png`;
    a.click();
  } catch {
    /* 跨源/权限问题：保持静默，不弹错误框打断阅读 */
  }
}

function CalcBody({ artifact }: { artifact: Extract<Artifact, { kind: 'calc' }> }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-4 overflow-auto p-8 text-center">
      <div className="max-w-full break-words font-mono text-[15px] v-muted">{artifact.expression}</div>
      <div className="text-[11px] v-faint">=</div>
      {artifact.latex ? (
        // 复用 Markdown 的 KaTeX 渲染（唯一 HTML 注入点，已转义并 trust:false）
        <Markdown text={`$$${artifact.latex}$$`} className="max-w-full text-[22px]" />
      ) : (
        <div className="v-serif max-w-full break-words text-[28px] font-medium">{artifact.result}</div>
      )}
      <div className="max-w-full break-words font-mono text-[13px] v-faint">{artifact.result}</div>
    </div>
  );
}

export function ArtifactCanvas() {
  const openId = useV2Store((s) => s.openArtifactId);
  const artifact = useV2Store((s) => (s.openArtifactId ? s.artifacts[s.openArtifactId] : undefined));
  const close = useV2Store((s) => s.openArtifact);
  const bodyRef = useRef<HTMLDivElement>(null);

  if (!openId || !artifact) return null;

  return (
    <aside className="v-surface v-rise hidden h-full w-[46%] min-w-[420px] max-w-[860px] shrink-0 flex-col border-l v-border v-shadow md:flex">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b v-border px-4">
        <span className="v-accent-soft v-accent rounded-full px-2 py-0.5 text-[11px] font-medium">
          {ARTIFACT_KIND_LABEL[artifact.kind]}
        </span>
        <h2 className="v-serif min-w-0 flex-1 truncate text-[15px] font-medium">{artifact.title}</h2>
        {artifact.kind === 'plot2d' && (
          <button
            type="button"
            onClick={() => exportPng(bodyRef.current, artifact.title)}
            className="v-icon-btn grid size-8 place-items-center rounded-lg"
            aria-label="导出 PNG"
            title="导出 PNG"
          >
            <Download className="size-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => close(null)}
          className="v-icon-btn grid size-8 place-items-center rounded-lg"
          aria-label="关闭"
          title="关闭"
        >
          <X className="size-4" />
        </button>
      </header>

      <div ref={bodyRef} className="min-h-0 flex-1 overflow-hidden">
        {artifact.kind === 'plot2d' && <Plot2DView artifact={artifact} />}
        {artifact.kind === 'plot3d' && <Plot3DView artifact={artifact} />}
        {artifact.kind === 'calc' && <CalcBody artifact={artifact} />}
        {artifact.kind === 'note' && (
          <div className="h-full overflow-auto px-8 py-7">
            <Markdown text={artifact.markdown} className="mx-auto max-w-[640px] text-[14px]" />
          </div>
        )}
      </div>
    </aside>
  );
}
