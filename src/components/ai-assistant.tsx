import { Ionicons } from '@expo/vector-icons';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  aiErrorMessage,
  loadAiChat,
  requestAiChat,
  saveAiChat,
  type AiConfig,
  type AiTurn,
} from '@/lib/ai';
import { localizePoem } from '@/lib/script';
import type { Poem } from '@/lib/types';
import { useScript } from '@/script';
import { useTheme } from '@/theme';

/**
 * 诗词详情右侧的 AI 解读浮动按钮 + 底部对话面板。
 *
 * - 第一次点开：先查缓存（meta 的 `ai_chat:<id>`），有就展示缓存，
 *   没有就自动发一次「解读这首诗词」的请求并把结果写回缓存；
 * - 有缓存 / 解读结果之后可以在底部继续追问，每一轮都追加进同一份缓存。
 */
export function AiAssistant({ poem: raw, config }: { poem: Poem; config: AiConfig }) {
  const db = useSQLiteContext();
  const { colors } = useTheme();
  const { script } = useScript();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const poem = localizePoem(raw, script);

  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<AiTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [input, setInput] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 输入法弹出时把面板整体抬到键盘上方。Android 开了 edge-to-edge 后
  // windowSoftInputMode=adjustResize 不再缩小窗口，Modal 里的 KeyboardAvoidingView
  // 也不可靠，所以直接用键盘高度给 overlay 加 paddingBottom。
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) =>
      setKeyboardHeight(e.endCoordinates.height),
    );
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const startInitial = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setError('');
    setBusy(true);
    try {
      const cached = await loadAiChat(db, raw.id);
      if (!aliveRef.current) return;
      if (cached.length) {
        setTurns(cached);
        return;
      }
      const answer = await requestAiChat(config, poem, []);
      if (!aliveRef.current) return;
      const next: AiTurn[] = [{ role: 'assistant', content: answer }];
      setTurns(next);
      await saveAiChat(db, raw.id, next).catch(() => {});
    } catch (err) {
      if (aliveRef.current) setError(aiErrorMessage(err));
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  };

  const openPanel = () => {
    setOpen(true);
    if (turns.length > 0 || busyRef.current) return;
    void startInitial();
  };

  const closePanel = () => {
    setKeyboardHeight(0);
    setOpen(false);
  };

  const send = async () => {
    const q = input.trim();
    if (!q || busyRef.current) return;
    const history = turns;
    const withQuestion: AiTurn[] = [...history, { role: 'user', content: q }];
    setInput('');
    setError('');
    setTurns(withQuestion);
    busyRef.current = true;
    setBusy(true);
    try {
      const answer = await requestAiChat(config, poem, withQuestion);
      if (!aliveRef.current) return;
      const next: AiTurn[] = [...withQuestion, { role: 'assistant', content: answer }];
      setTurns(next);
      await saveAiChat(db, raw.id, next).catch(() => {});
    } catch (err) {
      if (!aliveRef.current) return;
      // 追问失败：把问题放回输入框，保留已有解读，方便直接重试
      setTurns(history);
      setInput(q);
      setError(aiErrorMessage(err));
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  };

  const canSend = input.trim().length > 0 && !busy;

  return (
    <>
      <Pressable
        testID="ai-float"
        accessibilityRole="button"
        accessibilityLabel="AI 解读"
        onPress={openPanel}
        style={({ pressed }) => [
          styles.fab,
          { backgroundColor: colors.accent, borderColor: colors.card },
          pressed && styles.pressed,
        ]}>
        <Ionicons name="sparkles" size={19} color={colors.onAccent} />
        <Text style={[styles.fabText, { color: colors.onAccent }]}>AI 解读</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={closePanel}>
        <View
          testID="ai-overlay"
          style={[styles.overlay, { paddingBottom: keyboardHeight }]}>
          <Pressable
            testID="ai-backdrop"
            accessibilityLabel="关闭 AI 解读"
            onPress={closePanel}
            style={[StyleSheet.absoluteFill, styles.backdrop]}
          />
          <View
            style={[
              styles.sheetWrap,
              {
                maxHeight: Math.max(
                  240,
                  Math.min(
                    windowHeight * 0.86,
                    windowHeight - keyboardHeight - insets.top - 12,
                  ),
                ),
              },
            ]}>
            <View
              testID="ai-panel"
              style={[styles.sheet, { backgroundColor: colors.bg, borderColor: colors.line }]}>
              <View style={[styles.head, { borderBottomColor: colors.line }]}>
                <View style={[styles.avatar, { backgroundColor: colors.accent }]}>
                  <Ionicons name="sparkles" size={15} color={colors.onAccent} />
                </View>
                <View style={styles.headText}>
                  <Text style={[styles.title, { color: colors.text }]}>AI 解读</Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.subtitle, { color: colors.sub }]}>
                    {poem.title || poem.name}
                  </Text>
                </View>
                <Pressable
                  testID="ai-close"
                  accessibilityRole="button"
                  accessibilityLabel="关闭"
                  onPress={closePanel}
                  hitSlop={10}
                  style={styles.closeBtn}>
                  <Ionicons name="close" size={20} color={colors.sub} />
                </Pressable>
              </View>

              <ScrollView
                style={styles.messages}
                contentContainerStyle={styles.messagesContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}>
                {turns.length === 0 && busy ? (
                  <View testID="ai-loading" style={styles.loadingBox}>
                    <ActivityIndicator color={colors.accent} />
                    <Text style={[styles.loadingText, { color: colors.sub }]}>
                      正在请 AI 解读这首诗…
                    </Text>
                  </View>
                ) : null}

                {turns.map((turn, i) =>
                  turn.role === 'assistant' ? (
                    <View
                      key={`${i}-${turn.role}`}
                      testID={`ai-msg-${i}`}
                      style={[styles.assistantMsg, { backgroundColor: colors.card, borderColor: colors.line }]}>
                      <View style={styles.assistantMark}>
                        <Ionicons name="sparkles" size={13} color={colors.accent} />
                        <Text style={[styles.assistantLabel, { color: colors.accent }]}>AI</Text>
                      </View>
                      <Text style={[styles.assistantText, { color: colors.text }]}>
                        {turn.content}
                      </Text>
                    </View>
                  ) : (
                    <View
                      key={`${i}-${turn.role}`}
                      testID={`ai-msg-${i}`}
                      style={[styles.userMsg, { backgroundColor: colors.soft }]}>
                      <Text style={[styles.userText, { color: colors.softText }]}>
                        {turn.content}
                      </Text>
                    </View>
                  ),
                )}

                {turns.length > 0 && busy ? (
                  <View testID="ai-typing" style={styles.typingRow}>
                    <ActivityIndicator size="small" color={colors.accent} />
                    <Text style={[styles.loadingText, { color: colors.sub }]}>AI 正在思考…</Text>
                  </View>
                ) : null}

                {error ? (
                  <Text testID="ai-error" style={[styles.error, { color: colors.accent }]}>
                    {error}
                  </Text>
                ) : null}

                {error && turns.length === 0 && !busy ? (
                  <Pressable
                    testID="ai-retry"
                    accessibilityRole="button"
                    onPress={() => void startInitial()}
                    style={({ pressed }) => [
                      styles.retryBtn,
                      { borderColor: colors.accent },
                      pressed && styles.pressed,
                    ]}>
                    <Text style={[styles.retryText, { color: colors.accent }]}>重试</Text>
                  </Pressable>
                ) : null}
              </ScrollView>

              <View style={[styles.inputBar, { borderTopColor: colors.line }]}>
                <TextInput
                  testID="ai-input"
                  value={input}
                  onChangeText={setInput}
                  editable={!busy}
                  placeholder="继续追问，比如：用了哪些典故？"
                  placeholderTextColor={colors.faint}
                  multiline
                  maxLength={500}
                  style={[
                    styles.input,
                    { backgroundColor: colors.card, borderColor: colors.line, color: colors.text },
                  ]}
                />
                <Pressable
                  testID="ai-send"
                  accessibilityRole="button"
                  accessibilityLabel="发送追问"
                  disabled={!canSend}
                  onPress={() => void send()}
                  style={({ pressed }) => [
                    styles.sendBtn,
                    {
                      backgroundColor: colors.accent,
                      opacity: canSend ? 1 : 0.35,
                    },
                    pressed && styles.pressed,
                  ]}>
                  {busy ? (
                    <ActivityIndicator size="small" color={colors.onAccent} />
                  ) : (
                    <Ionicons name="arrow-up" size={19} color={colors.onAccent} />
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: 12,
    bottom: 124,
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    zIndex: 10,
  },
  fabText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  pressed: { opacity: 0.65 },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.32)' },
  backdrop: { backgroundColor: 'transparent' },
  sheetWrap: { width: '100%' },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
    maxHeight: '100%',
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headText: { flex: 1 },
  title: { fontSize: 16, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  closeBtn: { padding: 4 },
  messages: { flexGrow: 0, flexShrink: 1 },
  messagesContent: { padding: 16, gap: 12 },
  loadingBox: { alignItems: 'center', gap: 10, paddingVertical: 26 },
  loadingText: { fontSize: 13 },
  assistantMsg: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  assistantMark: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  assistantLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  assistantText: { fontSize: 15, lineHeight: 25 },
  userMsg: {
    alignSelf: 'flex-end',
    maxWidth: '86%',
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  userText: { fontSize: 14, lineHeight: 21 },
  typingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  error: { fontSize: 13, lineHeight: 20 },
  retryBtn: {
    alignSelf: 'center',
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 22,
    paddingVertical: 8,
  },
  retryText: { fontSize: 14, fontWeight: '600' },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 12,
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 110,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 14,
    textAlignVertical: 'center',
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
