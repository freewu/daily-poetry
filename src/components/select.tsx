import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/theme';

interface Option<T extends string> {
  key: T;
  label: string;
  /** 行尾的小字（模型名、说明之类） */
  hint?: string;
}

interface Props<T extends string> {
  /** testID 为 `-field` / `-option-<key>` / `-done` / `-backdrop` */
  testIDPrefix: string;
  title: string;
  options: Option<T>[];
  value: T;
  onChange: (key: T) => void;
  /** 字段下面那行小字 */
  hint?: string;
}

/**
 * 单选 select（下拉单选框）：设置页「AI 解读 → Provider」用。
 *
 * 字段只显示当前选中的名字；点开是从底部升起的清单，选一项立刻 `onChange` 并收起。
 * 形状跟 `MultiSelect` 保持一致（同样的 field / sheet / backdrop），只是不做多选。
 */
export function Select<T extends string>({
  testIDPrefix,
  title,
  options,
  value,
  onChange,
  hint,
}: Props<T>) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.key === value);

  const pick = (key: T) => {
    onChange(key);
    setOpen(false);
  };

  return (
    <>
      <Pressable
        testID={`${testIDPrefix}-field`}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
        style={[styles.field, { backgroundColor: colors.card, borderColor: colors.line }]}>
        <Text numberOfLines={1} style={[styles.fieldText, { color: colors.text }]}>
          {current?.label ?? value}
        </Text>
        <Text style={[styles.chevron, { color: colors.sub }]}>▾</Text>
      </Pressable>
      {hint ? (
        <Text testID={`${testIDPrefix}-hint`} style={[styles.hint, { color: colors.faint }]}>
          {hint}
        </Text>
      ) : null}

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}>
        <View style={styles.root}>
          {/* 点空白处收起：放在下面一层，清单本身不接受它的点击 */}
          <Pressable
            testID={`${testIDPrefix}-backdrop`}
            accessibilityLabel="关闭"
            onPress={() => setOpen(false)}
            style={[StyleSheet.absoluteFill, styles.backdrop]}
          />
          <View style={[styles.sheet, { backgroundColor: colors.bg, borderColor: colors.line }]}>
            <View style={[styles.sheetHead, { borderBottomColor: colors.line }]}>
              <Text style={[styles.sheetTitle, { color: colors.text }]}>{title}</Text>
              <Pressable
                testID={`${testIDPrefix}-done`}
                accessibilityRole="button"
                onPress={() => setOpen(false)}
                hitSlop={10}>
                <Text style={[styles.done, { color: colors.accent }]}>关闭</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.list} contentContainerStyle={styles.listPad}>
              {options.map((o) => {
                const sel = o.key === value;
                return (
                  <Pressable
                    key={o.key}
                    testID={`${testIDPrefix}-option-${o.key}`}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: sel }}
                    onPress={() => pick(o.key)}
                    style={[styles.row, { borderBottomColor: colors.line }]}>
                    <Text
                      style={[styles.rowLabel, { color: sel ? colors.softText : colors.text }]}>
                      {o.label}
                    </Text>
                    {o.hint ? (
                      <Text style={[styles.rowHint, { color: colors.faint }]}>{o.hint}</Text>
                    ) : null}
                    <Text style={[styles.tick, { color: sel ? colors.accent : 'transparent' }]}>
                      ✓
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    marginHorizontal: 14,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  fieldText: { flex: 1, fontSize: 15 },
  chevron: { fontSize: 12 },
  hint: { fontSize: 12, paddingHorizontal: 16, paddingTop: 6, lineHeight: 18 },
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '75%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: 1,
    paddingBottom: 18,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetTitle: { fontSize: 16, fontWeight: '700' },
  done: { fontSize: 14, fontWeight: '600' },
  list: { flexGrow: 0 },
  listPad: { paddingBottom: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowLabel: { fontSize: 15 },
  rowHint: { flex: 1, fontSize: 12, textAlign: 'right' },
  tick: { fontSize: 16, width: 18, textAlign: 'center' },
});
