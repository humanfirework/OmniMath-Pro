import { beforeEach, describe, expect, it } from 'vitest';
import { useAssistantStore } from './store';
import type { Artifact, ThreadMessage } from './types';

const msg = (id: string, content: string): ThreadMessage => ({
  id,
  role: 'user',
  content,
  ts: Date.now(),
  status: 'done',
});

const noteArt = (id: string): Artifact => ({
  id,
  kind: 'note',
  title: 't',
  markdown: 'x',
  createdAt: Date.now(),
});

beforeEach(() => {
  useAssistantStore.setState({
    threads: [],
    artifacts: {},
    activeThreadId: null,
    hydrated: true,
  });
});

describe('助手 store', () => {
  it('新建会话后自动成为当前会话', () => {
    const id = useAssistantStore.getState().newThread();
    expect(useAssistantStore.getState().activeThreadId).toBe(id);
    expect(useAssistantStore.getState().threads[0].title).toBe('新对话');
  });

  it('追加与更新消息', () => {
    const id = useAssistantStore.getState().newThread();
    useAssistantStore.getState().appendMessage(id, msg('m1', '你好'));
    expect(useAssistantStore.getState().threads[0].messages).toHaveLength(1);
    useAssistantStore.getState().updateMessage(id, 'm1', { content: '改过' });
    expect(useAssistantStore.getState().threads[0].messages[0].content).toBe('改过');
  });

  it('笔记可增可删', () => {
    useAssistantStore.getState().addArtifact(noteArt('a1'));
    expect(useAssistantStore.getState().artifacts['a1']).toBeTruthy();
  });

  it('删除会话时清理仅被它引用的笔记', () => {
    const id = useAssistantStore.getState().newThread();
    useAssistantStore.getState().addArtifact(noteArt('a1'));
    useAssistantStore.getState().appendMessage(id, {
      id: 'm1',
      role: 'assistant',
      content: 'ok',
      ts: Date.now(),
      status: 'done',
      artifactIds: ['a1'],
    });
    useAssistantStore.getState().deleteThread(id);
    expect(useAssistantStore.getState().threads).toHaveLength(0);
    expect(useAssistantStore.getState().artifacts['a1']).toBeUndefined();
  });

  it('删除非当前会话不影响当前会话', () => {
    const a = useAssistantStore.getState().newThread();
    const b = useAssistantStore.getState().newThread();
    useAssistantStore.getState().selectThread(a);
    useAssistantStore.getState().deleteThread(b);
    expect(useAssistantStore.getState().activeThreadId).toBe(a);
  });

  it('重命名会话：空标题被忽略', () => {
    const id = useAssistantStore.getState().newThread();
    useAssistantStore.getState().renameThread(id, '  ');
    expect(useAssistantStore.getState().threads[0].title).toBe('新对话');
    useAssistantStore.getState().renameThread(id, '线性代数');
    expect(useAssistantStore.getState().threads[0].title).toBe('线性代数');
  });
});
