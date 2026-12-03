import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors, shadow, typography } from '../theme';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;
export type NotifyFn = (message: string, tone?: 'success' | 'error' | 'info') => void;

/** Diálogo de confirmação baseado em Promise (usado nos comandos críticos). */
export function useConfirmDialog(): { confirm: ConfirmFn; dialog: React.ReactElement } {
  const [state, setState] = useState<{ options: ConfirmOptions; resolve: (v: boolean) => void } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const confirm = useCallback<ConfirmFn>(
    (options) =>
      new Promise<boolean>((resolve) => {
        stateRef.current?.resolve(false);
        setState({ options, resolve });
      }),
    []
  );

  const close = (value: boolean) => {
    stateRef.current?.resolve(value);
    setState(null);
  };

  const o = state?.options;
  const danger = o?.tone === 'danger';

  const dialog = (
    <Modal transparent visible={Boolean(state)} animationType="fade" onRequestClose={() => close(false)}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={[styles.iconBox, { backgroundColor: danger ? colors.dangerSoft : colors.primarySoft }]}>
            <Feather name={danger ? 'alert-triangle' : 'help-circle'} size={22} color={danger ? colors.danger : colors.primary} />
          </View>
          <Text style={styles.title}>{o?.title}</Text>
          <Text style={styles.message}>{o?.message}</Text>
          <View style={styles.actions}>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => close(false)} accessibilityRole="button">
              <Text style={styles.btnGhostText}>{o?.cancelLabel ?? 'Cancelar'}</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, { backgroundColor: danger ? colors.danger : colors.primary }]}
              onPress={() => close(true)}
              accessibilityRole="button"
            >
              <Text style={styles.btnText}>{o?.confirmLabel ?? 'Confirmar'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );

  return { confirm, dialog };
}

/** Aviso temporário no canto superior direito. */
export function useToast(): { notify: NotifyFn; toast: React.ReactElement | null } {
  const [item, setItem] = useState<{ id: number; message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback<NotifyFn>((message, tone = 'info') => {
    if (timer.current) clearTimeout(timer.current);
    setItem({ id: Date.now(), message, tone });
    timer.current = setTimeout(() => setItem(null), tone === 'error' ? 6000 : 4000);
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const palette = {
    success: { bg: colors.primary, icon: 'check-circle' },
    error: { bg: colors.danger, icon: 'alert-octagon' },
    info: { bg: colors.navy, icon: 'info' },
  } as const;

  const toast = item ? (
    <View pointerEvents="box-none" style={styles.toastLayer}>
      <Pressable
        onPress={() => setItem(null)}
        accessibilityRole="alert"
        style={[styles.toast, { backgroundColor: palette[item.tone].bg }]}
      >
        <Feather name={palette[item.tone].icon} size={18} color={colors.white} />
        <Text style={styles.toastText}>{item.message}</Text>
      </Pressable>
    </View>
  ) : null;

  return { notify, toast };
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(11,37,69,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 440, backgroundColor: colors.card, borderRadius: 12, padding: 24, gap: 10, ...shadow },
  iconBox: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: typography.heading, fontSize: 18, fontWeight: '800', color: colors.navy },
  message: { fontFamily: typography.body, fontSize: 14, lineHeight: 20, color: colors.muted },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 12 },
  btn: { paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10 },
  btnGhost: { borderWidth: 1, borderColor: colors.border },
  btnGhostText: { fontFamily: typography.body, fontSize: 14, fontWeight: '700', color: colors.muted },
  btnText: { fontFamily: typography.body, fontSize: 14, fontWeight: '700', color: colors.white },
  toastLayer: { position: 'absolute', top: 20, right: 20, left: 20, alignItems: 'flex-end', zIndex: 50 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 460, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, ...shadow },
  toastText: { flexShrink: 1, fontFamily: typography.body, fontSize: 13, fontWeight: '600', color: colors.white },
});
