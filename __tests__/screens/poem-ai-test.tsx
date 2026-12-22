import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { Keyboard, Platform, StyleSheet } from 'react-native';

import PoemScreen from '@/app/poem/[id]';
import { aiChatKeyOf } from '@/lib/ai';

import { asDb, renderWithTheme, screen, seedCollections, seedPoems, useMemoryDb } from '../helpers/test-utils';

const g = globalThis as any;
const originalFetch = global.fetch;

function seed() {
  const db = useMemoryDb();
  seedCollections(db, [{ id: 'tang', name: '唐诗三百首', kind: '诗', count: 1, daily: 1 }]);
  seedPoems(db, [
    {
      id: 1,
      collection: 'tang',
      name: '唐诗三百首',
      title: '静夜思',
      author: '李白',
      dynasty: '唐',
      kind: '五言绝句',
      content: '床前明月光\n疑是地上霜',
    },
  ]);
  return db;
}

async function enableAi(db: ReturnType<typeof seed>, extra = '') {
  await asDb(db).runAsync(
    `INSERT INTO meta (key, value) VALUES
       ('settings_ai_enabled','on'),
       ('settings_ai_base_url','https://api.openai.com/v1'),
       ('settings_ai_model','gpt-4o-mini'),
       ('settings_ai_api_key','sk-test'),
       ('settings_ai_prompt','请解读这首诗。')${extra}`,
  );
}

function chatOk(content: string) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }] }),
  };
}

afterEach(() => {
  global.fetch = originalFetch;
  g.__ROUTE_PARAMS__ = {};
  jest.restoreAllMocks();
});

describe('诗词详情 · AI 解读', () => {
  it('设置里没开启时，详情页没有右侧浮动按钮', async () => {
    g.__ROUTE_PARAMS__ = { id: '1' };
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    await renderWithTheme(<PoemScreen />, { db: seed() });
    await waitFor(() => expect(screen.getByText('静夜思')).toBeTruthy());
    expect(screen.queryByTestId('ai-float')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('开启后点浮动按钮：发起请求、展示解读并写进缓存', async () => {
    g.__ROUTE_PARAMS__ = { id: '1' };
    const db = seed();
    await enableAi(db);
    let finish!: (value: unknown) => void;
    const fetchMock = jest.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    await renderWithTheme(<PoemScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('ai-float')).toBeTruthy());
    expect(screen.queryByTestId('ai-panel')).toBeNull();

    await fireEvent.press(screen.getByTestId('ai-float'));
    expect(screen.getByTestId('ai-panel')).toBeTruthy();
    expect(screen.getByTestId('ai-loading')).toBeTruthy();

    await act(async () => {
      finish(chatOk('这是一首思乡诗。'));
    });
    await waitFor(() => expect(screen.getByText('这是一首思乡诗。')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('gpt-4o-mini');
    expect(body.messages[0]).toEqual({ role: 'system', content: '请解读这首诗。' });
    expect(body.messages[1].content).toContain('床前明月光');

    await waitFor(async () => {
      const row = await asDb(db).getFirstAsync<{ value: string }>(
        'SELECT value FROM meta WHERE key = ?',
        aiChatKeyOf(1),
      );
      expect(JSON.parse(row?.value ?? '[]')).toEqual([
        { role: 'assistant', content: '这是一首思乡诗。' },
      ]);
    });

    await fireEvent.press(screen.getByTestId('ai-close'));
    expect(screen.queryByTestId('ai-panel')).toBeNull();
  });

  it('有缓存时直接拉缓存不再请求，并且可以继续追问、追问也进缓存', async () => {
    g.__ROUTE_PARAMS__ = { id: '1' };
    const db = seed();
    await enableAi(db);
    await asDb(db).runAsync(
      'INSERT INTO meta (key, value) VALUES (?, ?)',
      aiChatKeyOf(1),
      JSON.stringify([{ role: 'assistant', content: '缓存里的解读' }]),
    );
    const fetchMock = jest.fn(async () => chatOk('用了「明月」寄托乡思。'));
    global.fetch = fetchMock as unknown as typeof fetch;

    await renderWithTheme(<PoemScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('ai-float')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('ai-float'));

    await waitFor(() => expect(screen.getByText('缓存里的解读')).toBeTruthy());
    expect(fetchMock).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId('ai-input'), '用了什么典故？');
    await fireEvent.press(screen.getByTestId('ai-send'));

    await waitFor(() => expect(screen.getByText('用了「明月」寄托乡思。')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.messages).toEqual([
      { role: 'system', content: '请解读这首诗。' },
      expect.objectContaining({ role: 'user', content: expect.stringContaining('《静夜思》') }),
      { role: 'assistant', content: '缓存里的解读' },
      { role: 'user', content: '用了什么典故？' },
    ]);
    expect(screen.getByText('用了什么典故？')).toBeTruthy();

    await waitFor(async () => {
      const row = await asDb(db).getFirstAsync<{ value: string }>(
        'SELECT value FROM meta WHERE key = ?',
        aiChatKeyOf(1),
      );
      expect(JSON.parse(row?.value ?? '[]')).toEqual([
        { role: 'assistant', content: '缓存里的解读' },
        { role: 'user', content: '用了什么典故？' },
        { role: 'assistant', content: '用了「明月」寄托乡思。' },
      ]);
    });
  });

  it('请求失败显示错误，可以点重试', async () => {
    g.__ROUTE_PARAMS__ = { id: '1' };
    const db = seed();
    await enableAi(db);
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ error: { message: 'Incorrect API key' } }),
      })
      .mockResolvedValueOnce(chatOk('重试成功'));
    global.fetch = fetchMock as unknown as typeof fetch;

    await renderWithTheme(<PoemScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('ai-float')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('ai-float'));

    await waitFor(() => expect(screen.getByTestId('ai-error')).toBeTruthy());
    expect(screen.getByText('Incorrect API key')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('ai-retry'));
    await waitFor(() => expect(screen.getByText('重试成功')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('追问失败时保留已有解读，问题放回输入框', async () => {
    g.__ROUTE_PARAMS__ = { id: '1' };
    const db = seed();
    await enableAi(db);
    await asDb(db).runAsync(
      'INSERT INTO meta (key, value) VALUES (?, ?)',
      aiChatKeyOf(1),
      JSON.stringify([{ role: 'assistant', content: '初始解读' }]),
    );
    global.fetch = jest.fn(async () => {
      throw new Error('Network down');
    }) as unknown as typeof fetch;

    await renderWithTheme(<PoemScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('ai-float')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('ai-float'));
    await waitFor(() => expect(screen.getByText('初始解读')).toBeTruthy());

    await fireEvent.changeText(screen.getByTestId('ai-input'), '再讲讲');
    await fireEvent.press(screen.getByTestId('ai-send'));

    await waitFor(() => expect(screen.getByTestId('ai-error')).toBeTruthy());
    expect(screen.getByText('网络请求失败：Network down')).toBeTruthy();
    expect(screen.getByText('初始解读')).toBeTruthy();
    expect(screen.queryByText('再讲讲')).toBeNull();
    expect(screen.getByTestId('ai-input').props.value).toBe('再讲讲');
  });

  it('输入法弹出时面板用键盘高度抬到键盘上方，收起后复位', async () => {
    g.__ROUTE_PARAMS__ = { id: '1' };
    const db = seed();
    await enableAi(db);
    await asDb(db).runAsync(
      'INSERT INTO meta (key, value) VALUES (?, ?)',
      aiChatKeyOf(1),
      JSON.stringify([{ role: 'assistant', content: '缓存解读' }]),
    );
    const listeners: Record<string, (e: { endCoordinates: { height: number } }) => void> = {};
    const addSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((
      event: string,
      cb: (e: { endCoordinates: { height: number } }) => void,
    ) => {
      listeners[event] = cb;
      return { remove: jest.fn() } as never;
    }) as never);

    await renderWithTheme(<PoemScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('ai-float')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('ai-float'));
    await waitFor(() => expect(screen.getByText('缓存解读')).toBeTruthy());

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    await act(async () => {
      listeners[showEvent]({ endCoordinates: { height: 300 } });
    });
    // 面板顶在键盘上方（overlay 的 paddingBottom），输入框不会被遮住
    expect(StyleSheet.flatten(screen.getByTestId('ai-overlay').props.style).paddingBottom)
      .toBe(300);

    await act(async () => {
      listeners[hideEvent]({ endCoordinates: { height: 0 } });
    });
    expect(StyleSheet.flatten(screen.getByTestId('ai-overlay').props.style).paddingBottom)
      .toBe(0);
    addSpy.mockRestore();
  });
});
