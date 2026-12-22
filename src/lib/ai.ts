// AI 诗词解读：设置项、OpenAI 兼容接口调用与按诗缓存的对话记录。
//
// 配置全部存在 meta 的 KV 里（跟其它设置一样），换库时由 `KEPT_SETTINGS` 保留；
// 对话缓存用 `ai_chat:<poemId>` 这个前缀，**故意不放进白名单** —— 换库后诗 id
// 可能指向另一首诗，旧解读跟着旧库一起清掉更安全。
import type { SQLiteDatabase } from 'expo-sqlite';

import { getSetting, setSetting } from './db';
import type { Poem } from './types';

export const AI_ENABLED_KEY = 'settings_ai_enabled';
export const AI_BASE_URL_KEY = 'settings_ai_base_url';
export const AI_MODEL_KEY = 'settings_ai_model';
export const AI_API_KEY_KEY = 'settings_ai_api_key';
export const AI_PROMPT_KEY = 'settings_ai_prompt';
export const AI_PROVIDER_KEY = 'settings_ai_provider';

/** 对话缓存键前缀：`ai_chat:<poemId>` */
export const AI_CHAT_PREFIX = 'ai_chat:';
/** 缓存最多留多少条消息（超过就丢最早的，避免 meta 里单条 KV 越滚越大） */
export const AI_CHAT_MAX = 40;

export const AI_DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
export const AI_DEFAULT_MODEL = 'deepseek-flash';
export const AI_DEFAULT_PROMPT =
  '你是一位博学而温和的古典诗词老师。请用简洁易懂的中文解读这首诗词：先概括意境与情感，再点出关键意象和典故，最后用一两句话总结。避免空泛套话。';

/** 内置服务商（`hy` = 腾讯混元）+ 自定义 */
export type AiProviderKey =
  | 'deepseek'
  | 'kimi'
  | 'qwen'
  | 'hy'
  | 'bytedance'
  | 'glm'
  | 'xiaomi'
  | 'openai'
  | 'custom';

export interface AiProviderPreset {
  key: AiProviderKey;
  label: string;
  /** 预填的 API 基础地址（custom 为空，由用户自己填） */
  baseUrl: string;
  /** 预填的模型名（custom 为空） */
  model: string;
}

/**
 * 设置页「Provider」列表：选中内置服务商会把 baseUrl / model 一起预填，
 * 仍然可以在下面手动改；`custom` 什么都不动，完全自己填。
 */
export const AI_PROVIDERS: AiProviderPreset[] = [
  {
    key: 'deepseek',
    label: 'DeepSeek',
    baseUrl: AI_DEFAULT_BASE_URL,
    model: AI_DEFAULT_MODEL,
  },
  {
    key: 'kimi',
    label: 'Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
  },
  {
    key: 'qwen',
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
  },
  {
    key: 'hy',
    label: '混元',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    model: 'hunyuan-turbos-latest',
  },
  {
    key: 'bytedance',
    label: '字节',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seed-1-6-250615',
  },
  {
    key: 'glm',
    label: 'GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
  },
  {
    key: 'xiaomi',
    label: '小米',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    model: 'mimo-v2-flash',
  },
  {
    key: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  { key: 'custom', label: '自定义', baseUrl: '', model: '' },
];

export function providerPresetOf(key: AiProviderKey): AiProviderPreset {
  return AI_PROVIDERS.find((p) => p.key === key) ?? AI_PROVIDERS[AI_PROVIDERS.length - 1];
}

/**
 * 读 provider：存过合法键就认它；旧版本没有这个键时按已存的地址 / 模型反推
 * （对上某个内置预设就是它，否则算自定义，避免把用户手填的地址显示成 OpenAI）。
 */
export function resolveAiProvider(
  raw: string | null | undefined,
  config: Pick<AiConfig, 'baseUrl' | 'model'>,
): AiProviderKey {
  const known = AI_PROVIDERS.find((p) => p.key === raw);
  if (known) return known.key;
  const base = config.baseUrl.trim().replace(/\/+$/, '');
  const model = config.model.trim();
  const hit = AI_PROVIDERS.find(
    (p) => p.key !== 'custom' && p.baseUrl.replace(/\/+$/, '') === base && p.model === model,
  );
  return hit ? hit.key : 'custom';
}

export interface AiConfig {
  enabled: boolean;
  /** API 基础地址（如 https://api.openai.com/v1）或完整的 /chat/completions 地址 */
  baseUrl: string;
  model: string;
  apiKey: string;
  /** 系统提示词（为空时用默认提示词） */
  prompt: string;
}

export type AiRole = 'user' | 'assistant';

export interface AiTurn {
  role: AiRole;
  content: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function parseAiEnabled(raw: string | null | undefined): boolean {
  return raw === 'on' || raw === '1' || raw === 'true';
}

/** 读设置：没存过就退回默认；用户主动清空的地址 / 模型保留为空（由调用方提示去填） */
export async function getAiConfig(db: SQLiteDatabase): Promise<AiConfig> {
  const [enabled, baseUrl, model, apiKey, prompt] = await Promise.all([
    getSetting(db, AI_ENABLED_KEY),
    getSetting(db, AI_BASE_URL_KEY),
    getSetting(db, AI_MODEL_KEY),
    getSetting(db, AI_API_KEY_KEY),
    getSetting(db, AI_PROMPT_KEY),
  ]);
  return {
    enabled: parseAiEnabled(enabled),
    baseUrl: (baseUrl ?? AI_DEFAULT_BASE_URL).trim(),
    model: (model ?? AI_DEFAULT_MODEL).trim(),
    apiKey: (apiKey ?? '').trim(),
    prompt: (prompt ?? '').trim() || AI_DEFAULT_PROMPT,
  };
}

/**
 * 把用户填的「模型地址」拼成 chat/completions 的完整地址：
 * - 已经是 `/chat/completions` 就直接用；
 * - 以版本段结尾（`/v1`、`/v4`、`/v1beta`，如智谱 `/api/paas/v4`）就补 `/chat/completions`；
 * - 裸域名 / 其它路径按 OpenAI 习惯补 `/v1/chat/completions`。
 */
export function chatEndpointOf(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) return '';
  if (/\/chat\/completions$/i.test(base)) return base;
  let lastSegment = '';
  try {
    const path = new URL(base).pathname.replace(/\/+$/, '');
    lastSegment = path.split('/').filter(Boolean).pop() ?? '';
  } catch {
    lastSegment = base.split('/').filter(Boolean).pop() ?? '';
  }
  if (/^v\d+(?:beta)?$/i.test(lastSegment)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

/** 发给模型的第一条 user 消息：把诗词信息拼成一段纯文本 */
export function poemMessageOf(poem: Poem): string {
  const title = poem.title || poem.name || '无题';
  const head = [poem.dynasty, poem.author].filter(Boolean).join(' · ');
  const lines = [`《${title}》`];
  if (poem.subtitle) lines.push(poem.subtitle);
  if (head) lines.push(head);
  if (poem.kind) lines.push(`体裁：${poem.kind}`);
  lines.push('', poem.content.trim());
  return lines.join('\n');
}

/** 组装完整请求：system 提示词 + 诗词原文 + 缓存里的历史对话 */
export function buildChatMessages(
  config: Pick<AiConfig, 'prompt'>,
  poem: Poem,
  turns: AiTurn[],
): ChatMessage[] {
  return [
    { role: 'system', content: config.prompt.trim() || AI_DEFAULT_PROMPT },
    { role: 'user', content: poemMessageOf(poem) },
    ...turns.map((t) => ({ role: t.role, content: t.content })),
  ];
}

/** 从 OpenAI 兼容响应里抠出正文（string 或 content parts 数组都认） */
export function extractChatContent(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const root = data as {
    choices?: { message?: { content?: unknown }; text?: unknown }[];
  };
  const first = root.choices?.[0];
  if (!first) return null;
  const content = first.message?.content;
  if (typeof content === 'string' && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    const text = content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('')
      .trim();
    if (text) return text;
  }
  if (typeof first.text === 'string' && first.text.trim()) return first.text.trim();
  return null;
}

function errorTextOf(data: unknown, raw: string, status: number): string {
  if (data && typeof data === 'object') {
    const err = (data as { error?: unknown; message?: unknown }).error;
    if (typeof err === 'string' && err.trim()) return err.trim();
    if (err && typeof err === 'object') {
      const msg = (err as { message?: unknown }).message;
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
    }
    const message = (data as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  const trimmed = raw.trim();
  if (trimmed && trimmed.length <= 160 && !trimmed.startsWith('<')) return trimmed;
  return `请求失败（HTTP ${status}）`;
}

export function aiErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return '请求失败，请检查网络与模型配置';
}

/**
 * 调一次模型（非流式）。错误统一抛 Error，message 可以直接展示给用户。
 */
export async function requestAiChat(
  config: Pick<AiConfig, 'baseUrl' | 'model' | 'apiKey' | 'prompt'>,
  poem: Poem,
  turns: AiTurn[],
): Promise<string> {
  const baseUrl = config.baseUrl.trim();
  if (!baseUrl) throw new Error('请先在设置中填写模型地址');
  const model = config.model.trim();
  if (!model) throw new Error('请先在设置中填写模型');
  const endpoint = chatEndpointOf(baseUrl);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey.trim()}`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 60_000) : null;
  let res: Response;
  let raw: string;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: buildChatMessages(config, poem, turns),
        stream: false,
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    raw = await res.text();
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('请求超时，请稍后重试');
    }
    throw new Error(`网络请求失败：${aiErrorMessage(err)}`);
  } finally {
    if (timer) clearTimeout(timer);
  }

  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    /* 非 JSON（网关错误页等）走下面的错误文案 */
  }

  if (!res.ok) throw new Error(errorTextOf(data, raw, res.status));
  const content = extractChatContent(data);
  if (!content) throw new Error('模型没有返回解读内容');
  return content;
}

// ---------------------------------------------------------------- 对话缓存（meta KV）

export function aiChatKeyOf(poemId: number): string {
  return `${AI_CHAT_PREFIX}${poemId}`;
}

/** 解析缓存：脏数据 / 缺字段一律丢掉，不信任库里的旧串 */
export function parseAiTurns(raw: string | null | undefined): AiTurn[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: AiTurn[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') continue;
    if (!content.trim()) continue;
    out.push({ role, content });
  }
  return out.slice(-AI_CHAT_MAX);
}

export async function loadAiChat(db: SQLiteDatabase, poemId: number): Promise<AiTurn[]> {
  return parseAiTurns(await getSetting(db, aiChatKeyOf(poemId)));
}

export async function saveAiChat(
  db: SQLiteDatabase,
  poemId: number,
  turns: AiTurn[],
): Promise<void> {
  await setSetting(db, aiChatKeyOf(poemId), JSON.stringify(turns.slice(-AI_CHAT_MAX)));
}
