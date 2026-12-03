/** Blocos visuais compartilhados pelas telas novas (mesmo padrão do tema). */
import React from 'react';
import {
  ActivityIndicator,
  KeyboardTypeOptions,
  Modal,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  View,
  ViewStyle,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors, shadow, typography } from '../theme';

export function Panel({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.panel, style]}>{children}</View>;
}

export function PanelHeader({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <View style={styles.panelHeader}>
      <View style={{ flex: 1 }}>
        <Text style={styles.panelTitle}>{title}</Text>
        {sub ? <Text style={styles.panelSub}>{sub}</Text> : null}
      </View>
      {right}
    </View>
  );
}

export function ScreenTitle({ title, subtitle, right }: { title: string; subtitle?: string; right?: React.ReactNode }) {
  return (
    <View style={styles.screenTitleRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.screenTitle}>{title}</Text>
        {subtitle ? <Text style={styles.screenSubtitle}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

type ButtonVariant = 'primary' | 'ghost' | 'danger';

export function Button({
  label,
  onPress,
  icon,
  variant = 'primary',
  disabled,
  loading,
  small,
}: {
  label: string;
  onPress: () => void;
  icon?: string;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  small?: boolean;
}) {
  const bg = variant === 'primary' ? colors.primary : variant === 'danger' ? colors.danger : 'transparent';
  const fg = variant === 'ghost' ? colors.primary : colors.white;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      style={({ hovered, pressed }: any) => [
        styles.btn,
        small && styles.btnSmall,
        { backgroundColor: bg, borderColor: variant === 'ghost' ? colors.border : bg },
        (hovered || pressed) && { opacity: 0.88 },
        (disabled || loading) && { opacity: 0.5 },
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : icon ? (
        <Feather name={icon as any} size={small ? 14 : 16} color={fg} />
      ) : null}
      <Text style={[styles.btnText, small && { fontSize: 12 }, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  error,
  hint,
  placeholder,
  multiline,
  secure,
  keyboardType,
  editable = true,
  maxLength,
  autoCapitalize = 'none',
  right,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  error?: string;
  hint?: string;
  placeholder?: string;
  multiline?: boolean;
  secure?: boolean;
  keyboardType?: KeyboardTypeOptions;
  editable?: boolean;
  maxLength?: number;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.inputWrap, Boolean(error) && { borderColor: colors.danger }, !editable && { backgroundColor: colors.primarySoft }]}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.dustyBlue}
          multiline={multiline}
          secureTextEntry={secure}
          keyboardType={keyboardType}
          editable={editable}
          maxLength={maxLength}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          style={[styles.input, multiline && { minHeight: 76, textAlignVertical: 'top' }, { outlineStyle: 'none' } as any]}
        />
        {right}
      </View>
      {error ? <Text style={styles.fieldError}>{error}</Text> : hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

export function Chip({ label, active, onPress, count }: { label: string; active?: boolean; onPress: () => void; count?: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.chip, active && { backgroundColor: colors.primary, borderColor: colors.primary }]}
    >
      <Text style={[styles.chipText, active && { color: colors.white }]}>{label}</Text>
      {count !== undefined ? (
        <View style={[styles.chipCount, active && { backgroundColor: 'rgba(255,255,255,0.25)' }]}>
          <Text style={[styles.chipCountText, active && { color: colors.white }]}>{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

type TagTone = 'success' | 'warning' | 'danger' | 'neutral' | 'info';
const TAG: Record<TagTone, { bg: string; fg: string }> = {
  success: { bg: colors.primarySoft, fg: colors.primary },
  info: { bg: '#E0F2FE', fg: '#0369A1' },
  warning: { bg: colors.warningSoft, fg: colors.warning },
  danger: { bg: colors.dangerSoft, fg: colors.danger },
  neutral: { bg: colors.graySoft, fg: colors.muted },
};

export function Tag({ label, tone = 'neutral' }: { label: string; tone?: TagTone }) {
  return (
    <View style={[styles.tag, { backgroundColor: TAG[tone].bg }]}>
      <Text style={[styles.tagText, { color: TAG[tone].fg }]}>{label}</Text>
    </View>
  );
}

export function ModalCard({
  visible,
  title,
  onClose,
  children,
  footer,
  maxWidth = 560,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: number;
}) {
  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.modal, { maxWidth }]}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{title}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Fechar" hitSlop={8}>
              <Feather name="x" size={20} color={colors.muted} />
            </Pressable>
          </View>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 12, paddingBottom: 4 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={styles.modalFooter}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

export function EmptyState({ icon = 'inbox', text }: { icon?: string; text: string }) {
  return (
    <View style={styles.empty}>
      <Feather name={icon as any} size={28} color={colors.dustyBlue} />
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

export function SummaryCard({ icon, value, label }: { icon: string; value: string; label: string }) {
  return (
    <View style={styles.summaryCard}>
      <Feather name={icon as any} size={22} color={colors.primary} />
      <Text style={styles.summaryValue}>{value}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: colors.card, borderRadius: 12, padding: 20, ...shadow },
  panelHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  panelTitle: { fontFamily: typography.heading, fontSize: 16, fontWeight: '700', color: colors.navy },
  panelSub: { fontFamily: typography.body, fontSize: 12, fontWeight: '600', color: colors.muted, marginTop: 2 },
  screenTitleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 20, flexWrap: 'wrap' },
  screenTitle: { fontFamily: typography.heading, fontSize: 30, fontWeight: '800', color: colors.navy },
  screenSubtitle: { fontFamily: typography.body, fontSize: 14, fontWeight: '600', color: colors.white, marginTop: 4 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 10, borderWidth: 1 },
  btnSmall: { paddingHorizontal: 12, paddingVertical: 7 },
  btnText: { fontFamily: typography.body, fontSize: 14, fontWeight: '700' },
  field: { gap: 6 },
  fieldLabel: { fontFamily: typography.body, fontSize: 12, fontWeight: '700', color: colors.navy },
  inputWrap: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, backgroundColor: colors.white },
  input: { flex: 1, minHeight: 42, fontFamily: typography.body, fontSize: 14, color: colors.text, paddingVertical: 8 },
  fieldError: { fontFamily: typography.body, fontSize: 12, color: colors.danger, fontWeight: '600' },
  fieldHint: { fontFamily: typography.body, fontSize: 12, color: colors.muted },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  chipText: { fontFamily: typography.body, fontSize: 13, fontWeight: '700', color: colors.muted },
  chipCount: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  chipCountText: { fontSize: 11, fontWeight: '800', color: colors.primary },
  tag: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  tagText: { fontFamily: typography.body, fontSize: 11, fontWeight: '800' },
  backdrop: { flex: 1, backgroundColor: 'rgba(11,37,69,0.55)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  modal: { width: '100%', maxHeight: '92%', backgroundColor: colors.card, borderRadius: 12, padding: 22, gap: 14, ...shadow },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontFamily: typography.heading, fontSize: 18, fontWeight: '800', color: colors.navy },
  modalFooter: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 36 },
  emptyText: { fontFamily: typography.body, fontSize: 13, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  summaryCard: { flex: 1, minWidth: 180, backgroundColor: colors.card, borderRadius: 12, padding: 18, gap: 6, ...shadow },
  summaryValue: { fontFamily: typography.heading, fontSize: 30, fontWeight: '800', color: colors.navy },
  summaryLabel: { fontFamily: typography.body, fontSize: 12, fontWeight: '600', color: colors.muted },
});
