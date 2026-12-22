import {
  AI_API_KEY_KEY,
  AI_BASE_URL_KEY,
  AI_CHAT_MAX,
  AI_CHAT_PREFIX,
  AI_DEFAULT_BASE_URL,
  AI_DEFAULT_MODEL,
  AI_DEFAULT_PROMPT,
  AI_ENABLED_KEY,
  AI_MODEL_KEY,
  AI_PROMPT_KEY,
  AI_PROVIDERS,
  aiChatKeyOf,
  buildChatMessages,
  chatEndpointOf,
  extractChatContent,
  getAiConfig,
  loadAiChat,
  parseAiEnabled,
  parseAiTurns,
  poemMessageOf,
  providerPresetOf,
  requestAiChat,
  resolveAiProvider,
  saveAiChat,
  type AiConfig,
} from '@/lib/ai';
import type { Poem } from '@/lib/types';

import { asDb, useMemoryDb } from './helpers/memory-db';

const poem: Poem = {
  id: 1,
  collection: 'tang',
  name: '唐诗三百首',
  kind: '五言绝句',
  dynasty: '唐',
  author: '李白',
  title: '静夜思',
  subtitle: '',
  content: '床前明月光\n疑是地上霜',
  daily: 1,
};

const config: AiConfig = {
  enabled: true,
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  apiKey: 'sk-test',
  prompt: '请解读这首诗。',
};

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('chatEndpointOf', () => {
  it('已带 /chat/completions 原样使用', () => {
    expect(chatEndpointOf('https://api.test/v1/chat/completions/')).toBe(
      'https://api.test/v1/chat/completions',
    );
  });

  it('版本段结尾（/v1、/v4）补 /chat/completions', () => {
    expect(chatEndpointOf('https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
    expect(chatEndpointOf('https://open.bigmodel.cn/api/paas/v4/')).toBe(
      'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    );
  });

  it('裸域名按 OpenAI 习惯补 /v1/chat/completions；空串返回空串', () => {
    expect(chatEndpointOf('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/v1/chat/completions',
    );
    expect(chatEndpointOf('   ')).toBe('');
  });
});

describe('消息拼装与响应解析', () => {
  it('poemMessageOf 带上题目 / 作者 / 朝代 / 正文', () => {
    const text = poemMessageOf(poem);
    expect(text).toContain('《静夜思》');
    expect(text).toContain('唐 · 李白');
    expect(text).toContain('体裁：五言绝句');
    expect(text).toContain('床前明月光');
  });

  it('buildChatMessages = system + 诗词原文 + 历史对话', () => {
    const msgs = buildChatMessages(config, poem, [
      { role: 'assistant', content: '初次解读' },
      { role: 'user', content: '用了什么典故？' },
    ]);
    expect(msgs[0]).toEqual({ role: 'system', content: '请解读这首诗。' });
    expect(msgs[1].role).toBe('user');
    expect(msgs[1].content).toContain('《静夜思》');
    expect(msgs.slice(2)).toEqual([
      { role: 'assistant', content: '初次解读' },
      { role: 'user', content: '用了什么典故？' },
    ]);

    // 提示词为空时回退默认提示词
    expect(buildChatMessages({ prompt: '  ' }, poem, [])[0].content).toBe(AI_DEFAULT_PROMPT);
  });

  it('extractChatContent 认 string / content parts / 缺内容', () => {
    expect(extractChatContent({ choices: [{ message: { content: '  解读  ' } }] })).toBe('解读');
    expect(
      extractChatContent({
        choices: [{ message: { content: [{ type: 'text', text: '第一段' }, { text: '第二段' }] } }],
      }),
    ).toBe('第一段第二段');
    expect(extractChatContent({ choices: [] })).toBeNull();
    expect(extractChatContent(null)).toBeNull();
  });
});

describe('getAiConfig / 对话缓存', () => {
  it('没存过时给默认值，开启状态识别 on/1/true', async () => {
    const db = useMemoryDb();
    expect(await getAiConfig(asDb(db))).toEqual({
      enabled: false,
      baseUrl: AI_DEFAULT_BASE_URL,
      model: AI_DEFAULT_MODEL,
      apiKey: '',
      prompt: AI_DEFAULT_PROMPT,
    });
    expect(parseAiEnabled('on')).toBe(true);
    expect(parseAiEnabled('1')).toBe(true);
    expect(parseAiEnabled('off')).toBe(false);
    expect(parseAiEnabled(null)).toBe(false);
  });

  it('读出已存配置；用户清空的地址 / 模型保留为空', async () => {
    const db = useMemoryDb();
    const raw = db.raw;
    raw.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(AI_ENABLED_KEY, 'on');
    raw.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(AI_BASE_URL_KEY, '');
    raw.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(AI_MODEL_KEY, '');
    raw.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(AI_API_KEY_KEY, ' sk-1 ');
    raw.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(AI_PROMPT_KEY, '  自定义  ');

    expect(await getAiConfig(asDb(db))).toEqual({
      enabled: true,
      baseUrl: '',
      model: '',
      apiKey: 'sk-1',
      prompt: '自定义',
    });
  });

  it('缓存按诗 id 存取，脏数据过滤掉并截断上限', async () => {
    const db = useMemoryDb();
    const dbApi = asDb(db);
    await saveAiChat(dbApi, 7, [
      { role: 'assistant', content: '解读' },
      { role: 'user', content: '追问' },
    ]);
    expect(await loadAiChat(dbApi, 7)).toEqual([
      { role: 'assistant', content: '解读' },
      { role: 'user', content: '追问' },
    ]);
    expect(aiChatKeyOf(7)).toBe(`${AI_CHAT_PREFIX}7`);
    expect(await loadAiChat(dbApi, 8)).toEqual([]);

    // 脏串：坏 JSON / 非法角色 / 空内容都丢掉
    db.raw
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
      .run(aiChatKeyOf(9), 'not-json');
    expect(await loadAiChat(dbApi, 9)).toEqual([]);
    expect(
      parseAiTurns(
        JSON.stringify([
          { role: 'system', content: '忽略' },
          { role: 'assistant', content: '  ' },
          { role: 'assistant', content: '保留' },
          { role: 'user', content: '也保留' },
        ]),
      ),
    ).toEqual([
      { role: 'assistant', content: '保留' },
      { role: 'user', content: '也保留' },
    ]);

    // 超过上限时只留最近的消息
    const many = Array.from({ length: AI_CHAT_MAX + 5 }, (_, i) => ({
      role: 'assistant' as const,
      content: `第${i}条`,
    }));
    expect(parseAiTurns(JSON.stringify(many))).toHaveLength(AI_CHAT_MAX);
    expect(parseAiTurns(JSON.stringify(many))[0].content).toBe('第5条');
  });
});

describe('requestAiChat', () => {
  it('发 OpenAI 兼容请求：带 Bearer、model、system / 诗词 / 历史消息', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ message: { content: '这是一首思乡诗。' } }] }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const answer = await requestAiChat(config, poem, [
      { role: 'assistant', content: '前文' },
      { role: 'user', content: '再详细些' },
    ]);
    expect(answer).toBe('这是一首思乡诗。');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('gpt-4o-mini');
    expect(body.stream).toBe(false);
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ]);
    expect(body.messages[0].content).toBe('请解读这首诗。');
    expect(body.messages[1].content).toContain('床前明月光');
  });

  it('API Key 为空时不带 Authorization 头（本地模型）', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    await requestAiChat({ ...config, apiKey: '' }, poem, []);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('缺少地址 / 模型时直接报错，不发请求', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(requestAiChat({ ...config, baseUrl: '  ' }, poem, [])).rejects.toThrow(
      '请先在设置中填写模型地址',
    );
    await expect(requestAiChat({ ...config, model: '' }, poem, [])).rejects.toThrow(
      '请先在设置中填写模型',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('非 2xx 时把接口返回的 error.message 抛出来', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: 'Incorrect API key' } }),
    })) as unknown as typeof fetch;

    await expect(requestAiChat(config, poem, [])).rejects.toThrow('Incorrect API key');
  });

  it('网络异常转成可读的错误文案', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('Network down');
    }) as unknown as typeof fetch;

    await expect(requestAiChat(config, poem, [])).rejects.toThrow(
      '网络请求失败：Network down',
    );
  });
});

describe('内置 Provider', () => {
  it('包含 deepseek / kimi / qwen / hy / 字节 / glm / 小米 / openai / custom，且预设有地址和模型', () => {
    const keys = AI_PROVIDERS.map((p) => p.key);
    expect(keys).toEqual([
      'deepseek',
      'kimi',
      'qwen',
      'hy',
      'bytedance',
      'glm',
      'xiaomi',
      'openai',
      'custom',
    ]);
    for (const p of AI_PROVIDERS) {
      if (p.key === 'custom') continue;
      expect(p.baseUrl).toMatch(/^https:\/\//);
      expect(p.model.length).toBeGreaterThan(0);
    }
    expect(providerPresetOf('deepseek').baseUrl).toBe('https://api.deepseek.com/v1');
    expect(providerPresetOf('deepseek').model).toBe('deepseek-flash');
    expect(providerPresetOf('kimi').baseUrl).toBe('https://api.moonshot.cn/v1');
    expect(providerPresetOf('qwen').model).toBe('qwen-plus');
    expect(providerPresetOf('hy').baseUrl).toBe('https://api.hunyuan.cloud.tencent.com/v1');
    expect(providerPresetOf('bytedance').baseUrl).toBe('https://ark.cn-beijing.volces.com/api/v3');
    expect(providerPresetOf('glm').baseUrl).toBe('https://open.bigmodel.cn/api/paas/v4');
    expect(providerPresetOf('xiaomi').baseUrl).toBe('https://api.xiaomimimo.com/v1');
    expect(providerPresetOf('unknown' as never).key).toBe('custom');
  });

  it('默认 deepseek；已存合法 provider 直接用，老库没存时按地址 + 模型反推', () => {
    expect(AI_DEFAULT_BASE_URL).toBe('https://api.deepseek.com/v1');
    expect(AI_DEFAULT_MODEL).toBe('deepseek-flash');
    const deepseek: AiConfig = {
      enabled: true,
      baseUrl: AI_DEFAULT_BASE_URL,
      model: AI_DEFAULT_MODEL,
      apiKey: '',
      prompt: '',
    };
    const openai: AiConfig = {
      enabled: true,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: '',
      prompt: '',
    };
    expect(resolveAiProvider('glm', deepseek)).toBe('glm');
    expect(resolveAiProvider('custom', deepseek)).toBe('custom');
    expect(resolveAiProvider(null, deepseek)).toBe('deepseek');
    expect(resolveAiProvider(null, openai)).toBe('openai');
    expect(
      resolveAiProvider(null, {
        baseUrl: 'https://api.deepseek.com/v1/',
        model: 'deepseek-flash',
      }),
    ).toBe('deepseek');
    expect(
      resolveAiProvider(null, {
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-reasoner',
      }),
    ).toBe('custom');
    expect(resolveAiProvider('bogus', deepseek)).toBe('deepseek');
  });
});
