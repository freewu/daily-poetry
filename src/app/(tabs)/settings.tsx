import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Speech from 'expo-speech';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  clearFavorites,
  dailyScopeOptions,
  favoriteCount,
  getSetting,
  historyDays,
  setSetting,
  type DailyScopeOption,
} from '@/lib/db';
import { FontSizeSlider } from '@/components/font-size-slider';
import {
  AI_API_KEY_KEY,
  AI_BASE_URL_KEY,
  AI_DEFAULT_BASE_URL,
  AI_DEFAULT_MODEL,
  AI_DEFAULT_PROMPT,
  AI_ENABLED_KEY,
  AI_MODEL_KEY,
  AI_PROMPT_KEY,
  AI_PROVIDER_KEY,
  AI_PROVIDERS,
  getAiConfig,
  providerPresetOf,
  resolveAiProvider,
  type AiConfig,
  type AiProviderKey,
} from '@/lib/ai';
import { MultiSelect } from '@/components/multi-select';
import { PoemLines } from '@/components/poem-lines';
import { Segment } from '@/components/segment';
import { Select } from '@/components/select';
import {
  DAILY_FAVORITES,
  DAILY_SCOPE_KEY,
  DEFAULT_GAP_KEY,
  GAP_OPTS,
  gapKeyOf,
  parseDailyScope,
  serializeDailyScope,
} from '@/lib/daily';
import { PUNCT_OPTS } from '@/lib/punct';
import { SCRIPT_OPTS } from '@/lib/script';
import { DEFAULT_RATE_KEY, isRateKey, RATE_OPTS, rateOf, SPEECH_SAMPLE } from '@/lib/tts';
import { bodyHint, fontOptions, LAYOUT_OPTS, scaled, scaleOfBody } from '@/lib/typography';
import type {
  FontKey,
  GapKey,
  Layout,
  Poem,
  PunctKey,
  PushPref,
  RateKey,
  Script,
  ThemeMode,
} from '@/lib/types';
import { useScript } from '@/script';
import { useTheme } from '@/theme';
import { useTtsSupport } from '@/tts';
import { useTypography } from '@/typography';

const MODES: { key: ThemeMode; label: string }[] = [
  { key: 'auto', label: '跟随系统' },
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
];

const AI_TOGGLE_OPTS: { key: 'off' | 'on'; label: string }[] = [
  { key: 'off', label: '关闭' },
  { key: 'on', label: '开启' },
];

const PUSH_OPTS: { key: PushPref; label: string; hint: string }[] = [
  { key: 'classic', label: '经典轮换', hint: '在精选池中按日期挑一首，作者按下方间隔轮换' },
  { key: 'occasion', label: '应景优先', hint: '恰逢节日 / 节气当天，先推应景之作' },
];

/** 设置页预览用的五言绝句：横排 4 行、竖排 4 列，正好看出排版差异 */
const PREVIEW_POEM: Poem = {
  id: -1,
  collection: '',
  name: '',
  kind: '',
  dynasty: '',
  author: '',
  title: '',
  subtitle: '',
  content: '床前明月光，\n疑是地上霜。\n举头望明月，\n低头思故乡。',
  daily: 0,
};

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const { colors, mode, setMode } = useTheme();
  const { script, setScript } = useScript();
  const { font, bodySize, layout, punct, setFont, setBodySize, setLayout, setPunct } = useTypography();
  // 拖动中的临时字号：松手才落库，预览跟着手指走
  const [draftSize, setDraftSize] = useState<number | null>(null);
  const shownSize = draftSize ?? bodySize;
  // 没有语音合成的机器上整段「朗读」都不显示（语速 / 试听一起收）
  const tts = useTtsSupport();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [favCount, setFavCount] = useState(0);
  const [days, setDays] = useState(0);
  const [push, setPush] = useState<PushPref>('classic');
  const [gap, setGap] = useState<GapKey>(DEFAULT_GAP_KEY);
  const [rate, setRate] = useState<RateKey>(DEFAULT_RATE_KEY);
  const [ai, setAi] = useState<AiConfig>({
    enabled: false,
    baseUrl: AI_DEFAULT_BASE_URL,
    model: AI_DEFAULT_MODEL,
    apiKey: '',
    prompt: AI_DEFAULT_PROMPT,
  });
  const [aiProvider, setAiProvider] = useState<AiProviderKey>('deepseek');
  // 「每日精选」的诗集：能选的（所有集子 + 我的收藏）+ 现在勾了哪几部（默认九部精选）
  const [opts, setOpts] = useState<DailyScopeOption[]>([]);
  const [scope, setScope] = useState<string[]>([]);
  const [meta, setMeta] = useState<{ dataset: string; poems: string; built: string }>({
    dataset: '',
    poems: '',
    built: '',
  });

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      Promise.all([
        favoriteCount(db),
        historyDays(db),
        getSetting(db, 'dataset'),
        getSetting(db, 'poem_count'),
        getSetting(db, 'built_at'),
        getSetting(db, 'settings_push'),
        getSetting(db, 'settings_tts_rate'),
        getSetting(db, 'settings_daily_gap'),
        getSetting(db, DAILY_SCOPE_KEY),
        dailyScopeOptions(db),
        getAiConfig(db),
        getSetting(db, AI_PROVIDER_KEY),
      ])
        .then(([f, d, ds, pc, ba, sp, sr, sg, sc, os, aiCfg, aiProviderRaw]) => {
          if (!alive) return;
          setFavCount(f);
          setDays(d);
          setPush(sp === 'occasion' ? 'occasion' : 'classic');
          setGap(gapKeyOf(sg));
          setRate(isRateKey(sr) ? sr : DEFAULT_RATE_KEY);
          setOpts(os);
          setAi(aiCfg);
          setAiProvider(resolveAiProvider(aiProviderRaw, aiCfg));
          setScope(
            parseDailyScope(
              sc,
              os.map((o) => o.id),
              os.filter((o) => o.daily === 1).map((o) => o.id),
            ),
          );
          setMeta({
            dataset: ds ?? '',
            poems: pc ?? '',
            built: ba ? new Date(ba).toLocaleString('zh-CN') : '',
          });
        })
        .catch(() => {});
      return () => {
        alive = false;
      };
    }, [db]),
  );

  const confirmClear = () => {
    Alert.alert('清空收藏', '将删除全部收藏，此操作不可恢复。', [
      { text: '取消', style: 'cancel' },
      {
        text: '清空',
        style: 'destructive',
        onPress: () => clearFavorites(db).then(() => setFavCount(0)).catch(() => {}),
      },
    ]);
  };

  const datasetLabel =
    meta.dataset === 'full'
      ? '完整库（诗歌词曲 + 古文蒙学）'
      : meta.dataset === 'standard'
        ? '诗歌词曲全库'
        : '—';

  const chooseAiProvider = (key: AiProviderKey) => {
    setAiProvider(key);
    setSetting(db, AI_PROVIDER_KEY, key).catch(() => {});
    if (key === 'custom') return;
    const preset = providerPresetOf(key);
    setAi({ ...ai, baseUrl: preset.baseUrl, model: preset.model });
    setSetting(db, AI_BASE_URL_KEY, preset.baseUrl).catch(() => {});
    setSetting(db, AI_MODEL_KEY, preset.model).catch(() => {});
  };

  // 勾中的集子一共多少首（都整部进池，所以这就是池子大小）
  const scopeCount = opts.filter((o) => scope.includes(o.id)).reduce((n, o) => n + o.count, 0);
  const scopeHint = `已选 ${scope.length}/${opts.length} 部 · 共 ${scopeCount} 首（至少保留一部）`;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 8 }}>
      <View style={styles.head}>
        <Text style={[styles.title, { color: colors.text }]}>设置</Text>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <Section label="每日推送">
          {opts.length > 1 ? (
            <>
              <SubLabel text="每日精选" />
              <MultiSelect
                testIDPrefix="scope"
                title="每日精选"
                options={opts.map((o) => ({
                  key: o.id,
                  label:
                    o.id === DAILY_FAVORITES
                      ? o.count
                        ? '我的收藏'
                        : '我的收藏（空）'
                      : o.name,
                  // 行尾的收录数：勾之前就能看出池子多大（我的收藏那个数就是收藏数）
                  hint: `${o.count} 首`,
                }))}
                value={scope}
                // 没有收藏时「我的收藏」是个空池子，选了只会退回整池，干脆不让点
                disabledKeys={opts
                  .filter((o) => o.id === DAILY_FAVORITES && !o.count)
                  .map((o) => o.id)}
                onChange={(ids) => {
                  setScope(ids);
                  setSetting(
                    db,
                    DAILY_SCOPE_KEY,
                    serializeDailyScope(ids, opts.map((o) => o.id)),
                  ).catch(() => {});
                }}
                hint={scopeHint}
              />
            </>
          ) : null}
          <SubLabel text="推送方式" />
          <Segment
            testIDPrefix="push"
            options={PUSH_OPTS}
            value={push}
            onChange={(k) => {
              setPush(k);
              setSetting(db, 'settings_push', k).catch(() => {});
            }}
            hint={PUSH_OPTS.find((o) => o.key === push)?.hint}
          />
          <SubLabel text="作者间隔" />
          <Segment
            testIDPrefix="gap"
            options={GAP_OPTS}
            value={gap}
            onChange={(k: GapKey) => {
              setGap(k);
              setSetting(db, 'settings_daily_gap', k).catch(() => {});
            }}
            hint={GAP_OPTS.find((o) => o.key === gap)?.hint}
          />
        </Section>

        <Section label="正文字体">
          <SubLabel text="字体" />
          <Segment
            testIDPrefix="font"
            options={fontOptions()}
            value={font}
            onChange={(k: FontKey) => setFont(k)}
            hint={fontOptions().find((o) => o.key === font)?.hint}
          />
          <SubLabel text="排版" />
          <Segment
            testIDPrefix="layout"
            options={LAYOUT_OPTS}
            value={layout}
            onChange={(k: Layout) => setLayout(k)}
            hint={LAYOUT_OPTS.find((o) => o.key === layout)?.hint}
          />
          <SubLabel text={`字号 · ${shownSize}`} />
          <FontSizeSlider
            value={shownSize}
            onChange={setDraftSize}
            onCommit={(n) => {
              setDraftSize(null);
              setBodySize(n);
            }}
          />
          <Text style={[styles.hint, { color: colors.faint }]}>{bodyHint(shownSize)}</Text>
          <SubLabel text="标点" />
          <Segment
            testIDPrefix="punct"
            options={PUNCT_OPTS}
            value={punct}
            onChange={(k: PunctKey) => setPunct(k)}
            hint={PUNCT_OPTS.find((o) => o.key === punct)?.hint}
          />
          <SubLabel text="简繁" />
          <Segment
            testIDPrefix="script"
            options={SCRIPT_OPTS}
            value={script}
            onChange={(k: Script) => setScript(k)}
            hint={SCRIPT_OPTS.find((o) => o.key === script)?.hint}
          />
          <View style={[styles.preview, { borderTopColor: colors.line }]}>
            <PoemLines
              testID="font-preview"
              poem={PREVIEW_POEM}
              color={colors.text}
              fontSize={scaled(19, scaleOfBody(shownSize))}
            />
          </View>
        </Section>

        {tts ? (
          <Section label="朗读">
            <SubLabel text="语速" />
            <Segment
              testIDPrefix="rate"
              options={RATE_OPTS}
              value={rate}
              onChange={(k: RateKey) => {
                setRate(k);
                setSetting(db, 'settings_tts_rate', k).catch(() => {});
              }}
              hint={RATE_OPTS.find((o) => o.key === rate)?.hint}
            />
            <Row
              testID="rate-preview"
              label="试听"
              value={SPEECH_SAMPLE}
              onPress={() => {
                Speech.stop();
                Speech.speak(SPEECH_SAMPLE, { language: 'zh-CN', rate: rateOf(rate) });
              }}
            />
          </Section>
        ) : null}

        <Section label="AI 解读">
          <SubLabel text="启用" />
          <Segment
            testIDPrefix="ai-enabled"
            options={AI_TOGGLE_OPTS}
            value={ai.enabled ? 'on' : 'off'}
            onChange={(k) => {
              const next = { ...ai, enabled: k === 'on' };
              setAi(next);
              setSetting(db, AI_ENABLED_KEY, next.enabled ? 'on' : 'off').catch(() => {});
            }}
            hint={
              ai.enabled
                ? '每首诗词详情右侧会出现 AI 解读按钮'
                : '开启后可在详情页请 AI 解读，并继续追问'
            }
          />
          {ai.enabled ? (
            <>
              <SubLabel text="Provider" />
              <Select
                testIDPrefix="ai-provider"
                title="选择 Provider"
                options={AI_PROVIDERS.map((p) => ({
                  key: p.key,
                  label: p.label,
                  hint: p.key === 'custom' ? '自己填地址和模型' : p.model,
                }))}
                value={aiProvider}
                onChange={chooseAiProvider}
                hint={
                  aiProvider === 'custom'
                    ? '自定义：手动填写下方模型地址与模型'
                    : `${providerPresetOf(aiProvider).label} 已预填下方模型地址与模型，仍可手动修改`
                }
              />
              <TextField
                label="模型地址"
                testID="ai-base-url"
                value={ai.baseUrl}
                placeholder={AI_DEFAULT_BASE_URL}
                onChangeText={(v) => {
                  setAi({ ...ai, baseUrl: v });
                  setSetting(db, AI_BASE_URL_KEY, v).catch(() => {});
                }}
                hint="OpenAI 兼容接口的基础地址（如 https://api.openai.com/v1），也可直接填完整的 /chat/completions 地址"
              />
              <TextField
                label="模型"
                testID="ai-model"
                value={ai.model}
                placeholder={AI_DEFAULT_MODEL}
                onChangeText={(v) => {
                  setAi({ ...ai, model: v });
                  setSetting(db, AI_MODEL_KEY, v).catch(() => {});
                }}
                hint="请求体里的 model 字段，例如 gpt-4o-mini / deepseek-flash"
              />
              <TextField
                label="API Key"
                testID="ai-api-key"
                value={ai.apiKey}
                placeholder="sk-…（本地模型可留空）"
                secureTextEntry
                onChangeText={(v) => {
                  setAi({ ...ai, apiKey: v });
                  setSetting(db, AI_API_KEY_KEY, v).catch(() => {});
                }}
                hint="只保存在本机数据库里，随请求以 Bearer 头发给模型服务"
              />
              <TextField
                label="提示词"
                testID="ai-prompt"
                value={ai.prompt}
                placeholder={AI_DEFAULT_PROMPT}
                multiline
                onChangeText={(v) => {
                  setAi({ ...ai, prompt: v });
                  setSetting(db, AI_PROMPT_KEY, v).catch(() => {});
                }}
                hint="作为 system 提示词发给模型；留空则使用默认提示词"
              />
            </>
          ) : null}
        </Section>

        <Section label="外观">
          <Segment testIDPrefix="theme" options={MODES} value={mode} onChange={setMode} />
        </Section>

        <Section label="我的">
          <Row
            testID="settings-favorites"
            label="收藏的诗词"
            value={favCount ? `${favCount} 首` : '暂无'}
            onPress={() => router.push('/favorites')}
          />
          <Row label="累计读诗天数" value={`${days} 天`} />
        </Section>

        <Section label="数据">
          <Row label="语料范围" value={datasetLabel} />
          <Row label="收录诗词" value={meta.poems ? `${meta.poems} 首` : '—'} />
          <Row label="数据库构建" value={meta.built || '—'} />
          <Row label="清空收藏" value="" onPress={confirmClear} danger />
        </Section>

        <Section label="关于">
          <Text style={[styles.about, { color: colors.sub }]}>
            每日诗词 v{Constants.expoConfig?.version ?? '1.0.0'} · 一款“每日一诗”小应用。
            {'\n\n'}语料整理自 GitHub 开源项目 chinese-poetry（全唐诗、全宋词、元曲、诗经、楚辞、五代诗词、唐诗三百首、千家诗等），简体为 OpenCC 转写，繁體保留语料原文，可在上方「正文字体」切换。
            {'\n\n'}每日推送算法与日期一一对应、可复现：同一日期，无论何时打开，都会遇见同一首诗。
          </Text>
        </Section>
      </ScrollView>
    </View>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionLabel, { color: colors.faint }]}>{label}</Text>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.line }]}>
        {children}
      </View>
    </View>
  );
}

/** 卡片内的小标题：字体 / 字号 / 简繁 / 语速 */
function SubLabel({ text }: { text: string }) {
  const { colors } = useTheme();
  return <Text style={[styles.subLabel, { color: colors.sub }]}>{text}</Text>;
}

function TextField({
  label,
  testID,
  value,
  placeholder,
  onChangeText,
  hint,
  secureTextEntry,
  multiline,
}: {
  label: string;
  testID: string;
  value: string;
  placeholder?: string;
  onChangeText: (v: string) => void;
  hint?: string;
  secureTextEntry?: boolean;
  multiline?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <>
      <SubLabel text={label} />
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
        secureTextEntry={secureTextEntry}
        multiline={multiline}
        autoCapitalize="none"
        autoCorrect={false}
        style={[
          styles.input,
          multiline && styles.inputMultiline,
          { backgroundColor: colors.bg, borderColor: colors.line, color: colors.text },
        ]}
      />
      {hint ? <Text style={[styles.hint, { color: colors.faint }]}>{hint}</Text> : null}
    </>
  );
}

function Row({
  testID,  label,
  value,
  onPress,
  danger,
}: {
  testID?: string;
  label: string;
  value: string;
  onPress?: () => void;
  danger?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        pressed && onPress && { opacity: 0.55 },
      ]}>
      <Text style={[styles.rowLabel, danger ? { color: colors.accent } : { color: colors.text }]}>
        {label}
      </Text>
      <Text style={[styles.rowValue, { color: colors.sub }]} numberOfLines={1}>
        {value}
      </Text>
      {onPress ? <Ionicons name="chevron-forward" size={14} color={colors.faint} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: 20, paddingBottom: 14 },
  title: { fontSize: 28, fontWeight: '800', letterSpacing: 2 },
  body: { paddingHorizontal: 20, paddingBottom: 40, gap: 18 },
  section: { gap: 8 },
  sectionLabel: { fontSize: 12, marginLeft: 6, letterSpacing: 1 },
  card: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 13,
    minHeight: 46,
  },
  rowLabel: { fontSize: 15, fontWeight: '500', flexShrink: 0 },
  rowValue: { flex: 1, fontSize: 13, textAlign: 'right' },
  subLabel: { fontSize: 12, paddingHorizontal: 14, paddingTop: 12, letterSpacing: 1 },
  preview: { borderTopWidth: 1, paddingVertical: 16, paddingHorizontal: 14, marginTop: 4 },
  hint: { fontSize: 12, paddingHorizontal: 14, paddingTop: 0, paddingBottom: 12, lineHeight: 18 },
  input: {
    marginHorizontal: 14,
    marginTop: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  inputMultiline: { minHeight: 96, textAlignVertical: 'top' },
  about: { fontSize: 13, lineHeight: 22, padding: 16 },
});
