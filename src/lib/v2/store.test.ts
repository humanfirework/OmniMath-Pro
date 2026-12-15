import { beforeEach, describe, expect, it } from 'vitest';
import { useV2Store } from './store';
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
  useV2Store.setState({
    threads: [],
    artifacts: {},
    activeThreadId: null,
    openArtifactId: null,
    hydrated: true,
  });
});

describe('新壳 store', () => {
  it('新建会话后自动成为当前会话', () => {
    const id = useV2Store.getState().newThread();
    expect(useV2Store.getState().activeThreadId).toBe(id);
    expect(useV2Store.getState().threads[0].title).toBe('新会话');
  });

  it('追加与更新消息', () => {
    const id = useV2Store.getState().newThread();
    useV2Store.getState().appendMessage(id, msg('m1', '你好'));
    expect(useV2Store.getState().threads[0].messages).toHaveLength(1);
    useV2Store.getState().updateMessage(id, 'm1', { content: '改过' });
    expect(useV2Store.getState().threads[0].messages[0].content).toBe('改过');
  });

  it('产物可增可开，打开后再关闭', () => {
    useV2Store.getState().addArtifact(noteArt('a1'));
    expect(useV2Store.getState().artifacts['a1']).toBeTruthy();
    useV2Store.getState().openArtifact('a1');
    expect(useV2Store.getState().openArtifactId).toBe('a1');
    useV2Store.getState().openArtifact(null);
    expect(useV2Store.getState().openArtifactId).toBeNull();
  });

  it('删除会话时清理仅被它引用的产物', () => {
    const id = useV2Store.getState().newThread();
    useV2Store.getState().addArtifact(noteArt('a1'));
    useV2Store.getState().appendMessage(id, {
      id: 'm1',
      role: 'assistant',
      content: 'ok',
      ts: Date.now(),
      status: 'done',
      artifactIds: ['a1'],
    });
    useV2Store.getState().deleteThread(id);
    expect(useV2Store.getState().threads).toHaveLength(0);
    expect(useV2Store.getState().artifacts['a1']).toBeUndefined();
  });

  it('删除非当前会话不影响当前会话', () => {
    const a = useV2Store.getState().newThread();
    const b = useV2Store.getState().newThread();
    useV2Store.getState().selectThread(a);
    useV2Store.getState().deleteThread(b);
    expect(useV2Store.getState().activeThreadId).toBe(a);
  });

  it('重命名会话：空标题被忽略', () => {
    const id = useV2Store.getState().newThread();
    useV2Store.getState().renameThread(id, '  ');
    expect(useV2Store.getState().threads[0].title).toBe('新会话');
    useV2Store.getState().renameThread(id, '线性代数');
    expect(useV2Store.getState().threads[0].title).toBe('线性代数');
  });
});
