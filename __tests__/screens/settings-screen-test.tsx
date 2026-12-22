import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert, StyleSheet, type TextStyle } from 'react-native';

import SettingsScreen from '@/app/(tabs)/settings';

import {
  asDb,
  renderWithTheme,
  screen,
  seedCollections,
  seedFavorites,
  seedPoems,
  useMemoryDb,
} from '../helpers/test-utils';

const g = globalThis as any;
const HAD_VOICES = g.__SPEECH__.voices;

afterEach(() => {
  // 模拟「没有 TTS 引擎」的用例会把 voices 置空，用完改回来
  g.__SPEECH__.voices = HAD_VOICES;
});

/** 预览正文的样式（PoemLines 传的是数组，flatten 一下好断言） */
function previewStyle(): TextStyle {
  return StyleSheet.flatten(screen.getByTestId('font-preview').props.style) as TextStyle;
}

async function seed() {
  const db = useMemoryDb();
  seedPoems(db, [
    { id: 1, title: '静夜思', content: '床前明月光' },
    { id: 2, title: '春晓', content: '春眠不觉晓' },
    { id: 3, title: '登鹳雀楼', content: '白日依山尽' },
  ]);
  await asDb(db).runAsync("INSERT INTO favorites (poem_id) VALUES (1), (2)");
  await asDb(db).runAsync("INSERT INTO history (date, poem_id) VALUES ('2024-09-17', 1)");
  await asDb(db).runAsync("INSERT INTO meta (key, value) VALUES ('dataset','standard')");
  await asDb(db).runAsync("INSERT INTO meta (key, value) VALUES ('poem_count','1396')");
  return db;
}

describe('<SettingsScreen />', () => {
  it('显示收藏数、读诗天数与语料信息', async () => {
    await renderWithTheme(<SettingsScreen />, { db: await seed() });
    await waitFor(() => expect(screen.getByText('2 首')).toBeTruthy());
    expect(screen.getByText('1 天')).toBeTruthy();
    expect(screen.getByText('诗歌词曲全库')).toBeTruthy();
    expect(screen.getByText('1396 首')).toBeTruthy();
    expect(screen.getByText(/每日诗词 v/)).toBeTruthy();
  });

  it('切换推送偏好并落库', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByText('经典轮换')).toBeTruthy());

    await fireEvent.press(screen.getByTestId('push-occasion'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_push'"))
        .toEqual({ value: 'occasion' }),
    );
    expect(screen.getByText('恰逢节日 / 节气当天，先推应景之作')).toBeTruthy();
  });

  it('作者间隔默认 7 天，改了会落库', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByText('作者间隔')).toBeTruthy());
    expect(screen.getByText('7 天内不重复同一位作者（默认）')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('gap-30'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_daily_gap'"),
      ).toEqual({ value: '30' }),
    );
    expect(screen.getByText('一个月内不重复同一位作者')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('gap-0'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_daily_gap'"),
      ).toEqual({ value: '0' }),
    );
    expect(screen.getByText('只管每天换一首，不限制作者')).toBeTruthy();
  });

  it('已存的作者间隔会被读出来（脏值退回默认 7 天）', async () => {
    const db = await seed();
    await asDb(db).runAsync(
      "INSERT INTO meta (key, value) VALUES ('settings_daily_gap','14')",
    );
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByText('两周内不重复同一位作者')).toBeTruthy());

    const db2 = await seed();
    await asDb(db2).runAsync(
      "INSERT INTO meta (key, value) VALUES ('settings_daily_gap','whatever')",
    );
    await renderWithTheme(<SettingsScreen />, { db: db2 });
    await waitFor(() => expect(screen.getByText('7 天内不重复同一位作者（默认）')).toBeTruthy());
  });

  it('精选诗集：下拉多选列出所有集子 + 我的收藏，默认只勾精选那几部', async () => {
    const db = await seed();
    seedCollections(db, [
      { id: 'tangshi', name: '唐诗三百首', count: 320, daily: 1 },
      { id: 'shijing', name: '诗经', count: 305, daily: 1 },
      { id: 'huajianji', name: '花间集', count: 447, daily: 1 },
      // 不在默认精选池里，但也能选（整部纳入）
      { id: 'quantangshi', name: '全唐诗', count: 57599, daily: 0 },
    ]);
    seedFavorites(db, [1, 2, 3]);
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('scope-field')).toBeTruthy());

    // 字段收起时只有摘要：默认是建库时那三部精选（不是全选）
    expect(screen.getByText('花间集、唐诗三百首 等 3 部')).toBeTruthy();
    expect(screen.getByText('3/5')).toBeTruthy();
    expect(screen.getByText('已选 3/5 部 · 共 1072 首（至少保留一部）')).toBeTruthy();
    // 清单没展开时里面一行都不画
    expect(screen.queryByTestId('scope-option-tangshi')).toBeNull();

    // 点开：所有集子 + 我的收藏都在，全唐诗 / 我的收藏默认不勾
    await fireEvent.press(screen.getByTestId('scope-field'));
    expect(screen.getByTestId('scope-option-quantangshi').props.accessibilityState.checked).toBe(
      false,
    );
    expect(screen.getByText('我的收藏')).toBeTruthy();
    expect(screen.getByText('447 首')).toBeTruthy();
    expect(screen.getByTestId('scope-option-favorites').props.accessibilityState.checked).toBe(
      false,
    );

    // 取消一部 → 落库（按选项顺序写），摘要跟着变
    await fireEvent.press(screen.getByTestId('scope-option-tangshi'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync(
          "SELECT value FROM meta WHERE key = 'settings_daily_collections'",
        ),
      ).toEqual({ value: 'huajianji,shijing' }),
    );
    expect(screen.getByText('已选 2/5 部 · 共 752 首（至少保留一部）')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('scope-done'));
    // 只剩两部时摘要改成直接报名
    expect(screen.getByText('花间集、诗经')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('scope-field'));

    // 勾上大部头与我的收藏
    await fireEvent.press(screen.getByTestId('scope-option-quantangshi'));
    await fireEvent.press(screen.getByTestId('scope-option-favorites'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync(
          "SELECT value FROM meta WHERE key = 'settings_daily_collections'",
        ),
      ).toEqual({ value: 'huajianji,shijing,quantangshi,favorites' }),
    );
    expect(screen.getByText('已选 4/5 部 · 共 58354 首（至少保留一部）')).toBeTruthy();

    // 取消剩下那两部，只剩我的收藏（它就成了最后一个，再点也点不掉）
    await fireEvent.press(screen.getByTestId('scope-option-quantangshi'));
    await fireEvent.press(screen.getByTestId('scope-option-shijing'));
    await fireEvent.press(screen.getByTestId('scope-option-huajianji'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync(
          "SELECT value FROM meta WHERE key = 'settings_daily_collections'",
        ),
      ).toEqual({ value: 'favorites' }),
    );
    await fireEvent.press(screen.getByTestId('scope-option-favorites'));
    expect(screen.getByText('已选 1/5 部 · 共 3 首（至少保留一部）')).toBeTruthy();
    expect(
      await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_daily_collections'"),
    ).toEqual({ value: 'favorites' });

    // 「完成」收起清单，摘要能看出只剩我的收藏一项
    await fireEvent.press(screen.getByTestId('scope-done'));
    await waitFor(() => expect(screen.queryByTestId('scope-option-favorites')).toBeNull());
    expect(screen.getByText('我的收藏')).toBeTruthy();
    expect(screen.getByText('1/5')).toBeTruthy();

    // 再打开，可以重新勾回来
    await fireEvent.press(screen.getByTestId('scope-field'));
    await fireEvent.press(screen.getByTestId('scope-option-tangshi'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync(
          "SELECT value FROM meta WHERE key = 'settings_daily_collections'",
        ),
      ).toEqual({ value: 'tangshi,favorites' }),
    );
    expect(screen.getByText('唐诗三百首、我的收藏')).toBeTruthy();
  });

  it('点空白处也能收起清单', async () => {
    const db = await seed();
    seedCollections(db, [{ id: 'tangshi', name: '唐诗三百首', count: 320, daily: 1 }]);
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('scope-field')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('scope-field'));
    expect(screen.getByTestId('scope-option-tangshi')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('scope-backdrop'));
    await waitFor(() => expect(screen.queryByTestId('scope-option-tangshi')).toBeNull());
  });

  it('「我的收藏」是空的时候点不动（选了也是空池子）', async () => {
    const db = await seed();
    seedCollections(db, [{ id: 'tangshi', name: '唐诗三百首', count: 320, daily: 1 }]);
    await asDb(db).runAsync('DELETE FROM favorites');
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('scope-field')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('scope-field'));

    expect(screen.getByText('我的收藏（空）')).toBeTruthy();
    expect(screen.getByTestId('scope-option-favorites').props.accessibilityState.disabled).toBe(
      true,
    );
    await fireEvent.press(screen.getByTestId('scope-option-favorites'));
    expect(
      await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_daily_collections'"),
    ).toBeNull();
  });

  it('没有集子数据（旧库 / 测试库）时不画这一段', async () => {
    const db = await seed();
    await asDb(db).runAsync('DELETE FROM favorites');
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByText('经典轮换')).toBeTruthy());
    expect(screen.queryByTestId('scope-field')).toBeNull();
  });

  it('切换正文字体并落库', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('script-tw')).toBeTruthy());

    await fireEvent.press(screen.getByTestId('script-tw'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_script'"))
        .toEqual({ value: 'tw' }),
    );
    expect(screen.getByText('正文用傳統繁體（保留語料原文）')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('script-cn'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_script'"))
        .toEqual({ value: 'cn' }),
    );
  });

  it('切换字体并落库，预览跟着换字族', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('font-song')).toBeTruthy());

    // 默认系统字体：预览不带 fontFamily
    expect(previewStyle().fontFamily).toBeUndefined();

    await fireEvent.press(screen.getByTestId('font-song'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_font'"))
        .toEqual({ value: 'song' }),
    );
    expect(previewStyle().fontFamily).toBe('serif');
    expect(screen.getByText('衬线体，横细竖粗、起收有顿，接近刻本')).toBeTruthy();
  });

  it('切换排版并落库，预览从横排变竖排', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('layout-vertical')).toBeTruthy());

    // 默认横排：预览是一整段文本
    expect(screen.getByText('床前明月光，\n疑是地上霜。\n举头望明月，\n低头思故乡。')).toBeTruthy();
    expect(screen.queryByTestId('poem-vertical')).toBeNull();

    await fireEvent.press(screen.getByTestId('layout-vertical'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_layout'"))
        .toEqual({ value: 'vertical' }),
    );
    expect(screen.getByText('自右向左竖读，仿古籍版式')).toBeTruthy();
    expect(screen.getByTestId('poem-vertical')).toBeTruthy();
    expect(screen.getByText('床\n前\n明\n月\n光\n，')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('layout-horizontal'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_layout'"))
        .toEqual({ value: 'horizontal' }),
    );
  });

  it('字号改成滑块：拖动看预览，松手才落库', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('font-size-slider')).toBeTruthy());
    expect(screen.getByTestId('font-size-slider-value').props.children).toBe(18);
    // 预览是「19 号 × 当前倍率」：默认 18 → 19 × 18/21 = 16.3 → 16
    expect(previewStyle().fontSize).toBe(16);

    // 拖动中：只有预览跟着变，库里还是空的
    await act(async () => {
      screen.getByTestId('font-size-slider').props.onValueChange(24);
    });
    expect(previewStyle().fontSize).toBe(Math.round((19 * 24) / 21));
    expect(screen.getByTestId('font-size-slider-value').props.children).toBe(24);
    expect(
      await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_font_size'"),
    ).toBeNull();

    // 松手才写库（一次拖动不至于写几十遍）
    await act(async () => {
      screen.getByTestId('font-size-slider').props.onSlidingComplete(24);
    });
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_font_size'"),
      ).toEqual({ value: '24' }),
    );
    expect(screen.getByText('正文 24 号，适合长辈阅读')).toBeTruthy();

    // 越界的值收在 24，不会存进库里
    await act(async () => {
      screen.getByTestId('font-size-slider').props.onSlidingComplete(99);
    });
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_font_size'"),
      ).toEqual({ value: '24' }),
    );
  });

  it('切换朗读语速并落库，「试听」用新语速朗读', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('rate-fast')).toBeTruthy());

    await fireEvent.press(screen.getByTestId('rate-fast'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_tts_rate'"),
      ).toEqual({ value: 'fast' }),
    );
    expect(screen.getByText('1.2× 语速，赶时间用')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('rate-preview'));
    expect(g.__SPEECH__.speak).toHaveBeenCalledWith(
      '床前明月光，疑是地上霜。',
      expect.objectContaining({ language: 'zh-CN', rate: 1.2 }),
    );
  });

  it('切换标点并落库，预览只剩句读空白', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('punct-space')).toBeTruthy());

    // 默认保留标点
    expect(screen.getByText('床前明月光，\n疑是地上霜。\n举头望明月，\n低头思故乡。')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('punct-space'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_punct'"))
        .toEqual({ value: 'space' }),
    );
    expect(screen.getByText('标点换成空格，每个标点留一个空位（仅影响显示）')).toBeTruthy();
    expect(screen.getByText('床前明月光\n疑是地上霜\n举头望明月\n低头思故乡')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('punct-keep'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_punct'"))
        .toEqual({ value: 'keep' }),
    );
    expect(screen.getByText('按语料原文排版，逗号句号都在')).toBeTruthy();
  });

  it('打开设置时读回已存的字体 / 字号 / 语速', async () => {
    const db = await seed();
    await asDb(db).runAsync(
      "INSERT INTO meta (key, value) VALUES ('settings_font','song'), ('settings_font_size','lg'), ('settings_tts_rate','slow')",
    );
    await renderWithTheme(<SettingsScreen />, { db });
    // 老库里的 'lg' 读出来换算成 24 号
    await waitFor(() =>
      expect(screen.getByTestId('font-size-slider-value').props.children).toBe(24),
    );
    expect(screen.getByText('正文 24 号，适合长辈阅读')).toBeTruthy();
    expect(screen.getByText('0.7× 语速，一句一句听得清')).toBeTruthy();
    expect(previewStyle().fontFamily).toBe('serif');
  });

  it('系统没有语音合成时整段「朗读」都不显示（语速 / 试听一起收）', async () => {
    g.__SPEECH__.voices = [];
    await renderWithTheme(<SettingsScreen />, { db: await seed() });
    await waitFor(() => expect(screen.getByTestId('theme-dark')).toBeTruthy());

    // 「朗读」标题、语速档位、试听全部不出现
    expect(screen.queryByText('朗读')).toBeNull();
    expect(screen.queryByTestId('rate-normal')).toBeNull();
    expect(screen.queryByTestId('rate-preview')).toBeNull();
  });

  it('切换主题并落库', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });

    await fireEvent.press(screen.getByTestId('theme-dark'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_theme'"))
        .toEqual({ value: 'dark' }),
    );

    await fireEvent.press(screen.getByTestId('theme-light'));
    await waitFor(async () =>
      expect(await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_theme'"))
        .toEqual({ value: 'light' }),
    );
  });

  it('点「收藏的诗词」进收藏页', async () => {
    await renderWithTheme(<SettingsScreen />, { db: await seed() });
    await waitFor(() => expect(screen.getByTestId('settings-favorites')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('settings-favorites'));
    expect(g.__ROUTER__.push).toHaveBeenCalledWith('/favorites');
  });

  it('清空收藏需要二次确认，确认后收藏数与列表一起清空', async () => {
    const db = await seed();
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_title, _msg, buttons) => {
        // 模拟用户点「清空」（destructive 那一项）
        buttons?.find((b) => b.style === 'destructive')?.onPress?.();
      });

    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByText('2 首')).toBeTruthy());

    await fireEvent.press(screen.getByText('清空收藏'));
    expect(alertSpy).toHaveBeenCalled();

    await waitFor(() => expect(screen.getByText('暂无')).toBeTruthy());
    expect(db.raw.prepare('SELECT COUNT(*) n FROM favorites').get()).toEqual({ n: 0 });
    alertSpy.mockRestore();
  });

  it('AI 解读默认关闭，配置项收起来；开启后才露出模型地址 / 模型 / Key / 提示词', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('ai-enabled-on')).toBeTruthy());

    expect(screen.getByTestId('ai-enabled-off').props.accessibilityState.selected).toBe(true);
    expect(screen.queryByTestId('ai-base-url')).toBeNull();
    expect(screen.queryByTestId('ai-provider-field')).toBeNull();

    await fireEvent.press(screen.getByTestId('ai-enabled-on'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_ai_enabled'"),
      ).toEqual({ value: 'on' }),
    );
    expect(screen.getByTestId('ai-provider-field')).toBeTruthy();
    expect(screen.getByText('DeepSeek')).toBeTruthy();
    expect(screen.getByTestId('ai-base-url').props.value).toBe('https://api.deepseek.com/v1');
    expect(screen.getByTestId('ai-model').props.value).toBe('deepseek-flash');
    expect(screen.getByTestId('ai-prompt').props.value).toMatch(/古典诗词老师/);
    expect(screen.getByText('每首诗词详情右侧会出现 AI 解读按钮')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('ai-enabled-off'));
    await waitFor(async () =>
      expect(
        await asDb(db).getFirstAsync("SELECT value FROM meta WHERE key = 'settings_ai_enabled'"),
      ).toEqual({ value: 'off' }),
    );
    expect(screen.queryByTestId('ai-base-url')).toBeNull();
  });

  it('AI 配置改动逐项落库，再次打开能读回来', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('ai-enabled-on')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('ai-enabled-on'));

    await fireEvent.changeText(screen.getByTestId('ai-base-url'), 'https://api.deepseek.com/v1');
    await fireEvent.changeText(screen.getByTestId('ai-model'), 'deepseek-flash');
    await fireEvent.changeText(screen.getByTestId('ai-api-key'), 'sk-abc');
    await fireEvent.changeText(screen.getByTestId('ai-prompt'), '只讲意境');

    await waitFor(async () => {
      const dbApi = asDb(db);
      expect(await dbApi.getFirstAsync("SELECT value FROM meta WHERE key = 'settings_ai_base_url'"))
        .toEqual({ value: 'https://api.deepseek.com/v1' });
      expect(await dbApi.getFirstAsync("SELECT value FROM meta WHERE key = 'settings_ai_model'"))
        .toEqual({ value: 'deepseek-flash' });
      expect(await dbApi.getFirstAsync("SELECT value FROM meta WHERE key = 'settings_ai_api_key'"))
        .toEqual({ value: 'sk-abc' });
      expect(await dbApi.getFirstAsync("SELECT value FROM meta WHERE key = 'settings_ai_prompt'"))
        .toEqual({ value: '只讲意境' });
    });

    // 重新挂载页面：已存的开关与字段都读出来
    const db2 = await seed();
    await asDb(db2).runAsync(
      `INSERT INTO meta (key, value) VALUES
         ('settings_ai_enabled','on'),
         ('settings_ai_base_url','https://api.deepseek.com/v1'),
         ('settings_ai_model','deepseek-flash'),
         ('settings_ai_api_key','sk-abc'),
         ('settings_ai_prompt','只讲意境')`,
    );
    await renderWithTheme(<SettingsScreen />, { db: db2 });
    await waitFor(() => expect(screen.getByTestId('ai-base-url')).toBeTruthy());
    expect(screen.getByTestId('ai-enabled-on').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('ai-base-url').props.value).toBe('https://api.deepseek.com/v1');
    expect(screen.getByTestId('ai-model').props.value).toBe('deepseek-flash');
    expect(screen.getByTestId('ai-api-key').props.value).toBe('sk-abc');
    expect(screen.getByTestId('ai-prompt').props.value).toBe('只讲意境');
  });

  it('AI 解读 Provider 用 select 选择，默认 DeepSeek，内置字节 / GLM / 小米等与自定义', async () => {
    const db = await seed();
    await renderWithTheme(<SettingsScreen />, { db });
    await waitFor(() => expect(screen.getByTestId('ai-enabled-on')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('ai-enabled-on'));

    expect(screen.getByText('DeepSeek')).toBeTruthy();
    expect(screen.getByTestId('ai-base-url').props.value).toBe('https://api.deepseek.com/v1');
    expect(screen.getByTestId('ai-model').props.value).toBe('deepseek-flash');

    const metaValue = async (key: string) => {
      const row = await asDb(db).getFirstAsync<{ value: string }>(
        'SELECT value FROM meta WHERE key = ?',
        key,
      );
      return row?.value;
    };
    const openSelect = async () => {
      await fireEvent.press(screen.getByTestId('ai-provider-field'));
    };
    const chooseProvider = async (key: string) => {
      await openSelect();
      await fireEvent.press(screen.getByTestId(`ai-provider-option-${key}`));
    };

    await openSelect();
    expect(screen.getByTestId('ai-provider-option-deepseek').props.accessibilityState.checked)
      .toBe(true);
    await fireEvent.press(screen.getByTestId('ai-provider-backdrop'));
    expect(screen.queryByTestId('ai-provider-option-deepseek')).toBeNull();

    await openSelect();
    await fireEvent.press(screen.getByTestId('ai-provider-done'));
    expect(screen.queryByTestId('ai-provider-option-deepseek')).toBeNull();

    await chooseProvider('kimi');
    expect(screen.getByTestId('ai-base-url').props.value).toBe('https://api.moonshot.cn/v1');
    expect(screen.getByTestId('ai-model').props.value).toBe('moonshot-v1-8k');
    await waitFor(async () => {
      expect(await metaValue('settings_ai_provider')).toBe('kimi');
      expect(await metaValue('settings_ai_base_url')).toBe('https://api.moonshot.cn/v1');
      expect(await metaValue('settings_ai_model')).toBe('moonshot-v1-8k');
    });

    await chooseProvider('qwen');
    expect(screen.getByTestId('ai-base-url').props.value).toBe(
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
    );
    expect(screen.getByTestId('ai-model').props.value).toBe('qwen-plus');

    await chooseProvider('hy');
    expect(screen.getByTestId('ai-base-url').props.value).toBe(
      'https://api.hunyuan.cloud.tencent.com/v1',
    );
    expect(screen.getByTestId('ai-model').props.value).toBe('hunyuan-turbos-latest');

    await chooseProvider('bytedance');
    expect(screen.getByTestId('ai-base-url').props.value).toBe(
      'https://ark.cn-beijing.volces.com/api/v3',
    );
    expect(screen.getByTestId('ai-model').props.value).toBe('doubao-seed-1-6-250615');

    await chooseProvider('glm');
    expect(screen.getByTestId('ai-base-url').props.value).toBe(
      'https://open.bigmodel.cn/api/paas/v4',
    );
    expect(screen.getByTestId('ai-model').props.value).toBe('glm-4-flash');

    await chooseProvider('xiaomi');
    expect(screen.getByTestId('ai-base-url').props.value).toBe('https://api.xiaomimimo.com/v1');
    expect(screen.getByTestId('ai-model').props.value).toBe('mimo-v2-flash');

    await chooseProvider('openai');
    expect(screen.getByTestId('ai-base-url').props.value).toBe('https://api.openai.com/v1');
    expect(screen.getByTestId('ai-model').props.value).toBe('gpt-4o-mini');

    await chooseProvider('deepseek');
    expect(screen.getByTestId('ai-base-url').props.value).toBe('https://api.deepseek.com/v1');
    expect(screen.getByTestId('ai-model').props.value).toBe('deepseek-flash');

    // 切到自定义只改 provider 标记，保留当前地址 / 模型供继续编辑
    await chooseProvider('custom');
    expect(screen.getByText('自定义：手动填写下方模型地址与模型')).toBeTruthy();
    expect(screen.getByTestId('ai-base-url').props.value).toBe('https://api.deepseek.com/v1');
    expect(screen.getByTestId('ai-model').props.value).toBe('deepseek-flash');
    await waitFor(async () => expect(await metaValue('settings_ai_provider')).toBe('custom'));

    // 自定义地址与模型手动填
    await fireEvent.changeText(screen.getByTestId('ai-base-url'), 'http://192.168.1.5:11434/v1');
    await fireEvent.changeText(screen.getByTestId('ai-model'), 'qwen2.5:7b');
    await waitFor(async () => {
      expect(await metaValue('settings_ai_base_url')).toBe('http://192.168.1.5:11434/v1');
      expect(await metaValue('settings_ai_model')).toBe('qwen2.5:7b');
    });
  });
});
