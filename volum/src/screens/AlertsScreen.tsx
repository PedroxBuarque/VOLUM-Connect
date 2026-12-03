import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { AlertSeverity, AlertStatus, InfusionAlert } from '../types/domain';
import { ROLE_LABEL } from '../security/rbac';
import { formatDateTime, formatRelative } from '../utils/time';
import { Button, Chip, EmptyState, Field, ModalCard, Panel, PanelHeader, ScreenTitle, Tag } from '../components/ui';
import { colors, typography } from '../theme';

type Result = { ok: true } | { ok: false; error: string };

type Props = {
  alerts: InfusionAlert[];
  searchQuery: string;
  now: number;
  canAcknowledge: boolean;
  currentUserName: string;
  onAcknowledge: (id: string, note?: string) => Promise<Result>;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
};

const SEVERITY: Record<AlertSeverity, { color: string; bg: string; icon: string; label: string }> = {
  critical: { color: colors.danger, bg: colors.dangerSoft, icon: 'alert-octagon', label: 'Crítico' },
  warning: { color: colors.warning, bg: colors.warningSoft, icon: 'alert-triangle', label: 'Atenção' },
  offline: { color: colors.dustyBlue, bg: colors.graySoft, icon: 'wifi-off', label: 'Offline' },
};

const STATUS_LABEL: Record<AlertStatus, { label: string; tone: 'danger' | 'info' | 'neutral' }> = {
  active: { label: 'Ativo', tone: 'danger' },
  acknowledged: { label: 'Reconhecido', tone: 'info' },
  resolved: { label: 'Resolvido', tone: 'neutral' },
};

type Tab = 'active' | 'acknowledged' | 'history';
type SeverityFilter = 'all' | AlertSeverity;

export default function AlertsScreen({ alerts, searchQuery, now, canAcknowledge, currentUserName, onAcknowledge, onNotify }: Props) {
  const [tab, setTab] = useState<Tab>('active');
  const [severity, setSeverity] = useState<SeverityFilter>('all');
  const [target, setTarget] = useState<InfusionAlert | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const byTab = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const match = (a: InfusionAlert) =>
      !q || [a.title, a.detail, a.deviceId ?? '', a.patientName ?? ''].some((v) => v.toLowerCase().includes(q));
    const pool = alerts.filter(match);
    return {
      active: pool.filter((a) => a.status === 'active'),
      acknowledged: pool.filter((a) => a.status === 'acknowledged'),
      history: pool.filter((a) => a.status !== 'active'),
    };
  }, [alerts, searchQuery]);

  const inTab = byTab[tab];
  const visible = useMemo(
    () =>
      inTab
        .filter((a) => severity === 'all' || a.severity === severity)
        .sort((a, b) => (tab === 'history' ? (b.resolvedAt ?? b.acknowledgedAt ?? b.createdAt).localeCompare(a.resolvedAt ?? a.acknowledgedAt ?? a.createdAt) : b.createdAt.localeCompare(a.createdAt))),
    [inTab, severity, tab]
  );

  const count = (s: SeverityFilter) => (s === 'all' ? inTab.length : inTab.filter((a) => a.severity === s).length);

  const closeModal = () => {
    setTarget(null);
    setNote('');
  };

  const confirmAck = async () => {
    if (!target) return;
    setSaving(true);
    const res = await onAcknowledge(target.id, note.trim() || undefined);
    setSaving(false);
    if (res.ok) {
      onNotify('Alerta reconhecido e registrado na auditoria.', 'success');
      closeModal();
    } else {
      onNotify(res.error, 'error');
    }
  };

  return (
    <View>
      <ScreenTitle title="Alertas" subtitle="Central de ocorrências em tempo real, com reconhecimento formal e histórico." />

      <View style={styles.tabs}>
        <Chip label="Ativos" active={tab === 'active'} onPress={() => setTab('active')} count={byTab.active.length} />
        <Chip label="Reconhecidos" active={tab === 'acknowledged'} onPress={() => setTab('acknowledged')} count={byTab.acknowledged.length} />
        <Chip label="Histórico" active={tab === 'history'} onPress={() => setTab('history')} count={byTab.history.length} />
      </View>

      <Panel>
        <PanelHeader title={tab === 'active' ? 'Ocorrências ativas' : tab === 'acknowledged' ? 'Alertas reconhecidos' : 'Log histórico'} sub={`${visible.length} registro(s)`} />
        <View style={styles.filters}>
          <Chip label="Todos" active={severity === 'all'} onPress={() => setSeverity('all')} count={count('all')} />
          <Chip label="Crítico" active={severity === 'critical'} onPress={() => setSeverity('critical')} count={count('critical')} />
          <Chip label="Atenção" active={severity === 'warning'} onPress={() => setSeverity('warning')} count={count('warning')} />
          <Chip label="Offline" active={severity === 'offline'} onPress={() => setSeverity('offline')} count={count('offline')} />
        </View>

        {visible.length === 0 ? (
          <EmptyState icon="check-circle" text={tab === 'active' ? 'Nenhum alerta ativo no momento.' : 'Nenhum registro para os filtros selecionados.'} />
        ) : (
          visible.map((a) => {
            const s = SEVERITY[a.severity];
            const st = STATUS_LABEL[a.status];
            return (
              <View key={a.id} style={styles.row}>
                <View style={[styles.iconBox, { backgroundColor: s.bg }]}>
                  <Feather name={s.icon as any} size={18} color={s.color} />
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={styles.titleLine}>
                    <Text style={styles.title}>{a.title}</Text>
                    <Tag label={s.label} tone={a.severity === 'critical' ? 'danger' : a.severity === 'warning' ? 'warning' : 'neutral'} />
                    <Tag label={st.label} tone={st.tone} />
                  </View>
                  <Text style={styles.detail}>{a.detail}</Text>
                  <Text style={styles.meta}>
                    {formatRelative(a.createdAt, now)} · aberto em {formatDateTime(a.createdAt)}
                    {a.resolvedAt ? ` · resolvido em ${formatDateTime(a.resolvedAt)}` : ''}
                  </Text>
                  {a.acknowledgedAt ? (
                    <Text style={styles.ack}>
                      Reconhecido por {a.acknowledgedByName ?? '—'}
                      {a.acknowledgedByRole ? ` (${ROLE_LABEL[a.acknowledgedByRole]})` : ''} em {formatDateTime(a.acknowledgedAt)}
                      {a.acknowledgeNote ? ` — “${a.acknowledgeNote}”` : ''}
                    </Text>
                  ) : null}
                </View>
                {a.status === 'active' ? (
                  <Button label="Reconhecer" icon="check" small disabled={!canAcknowledge} onPress={() => setTarget(a)} />
                ) : null}
              </View>
            );
          })
        )}
        {!canAcknowledge && tab === 'active' && visible.length > 0 ? (
          <Text style={styles.readonly}>Seu perfil pode visualizar, mas não reconhecer alertas.</Text>
        ) : null}
      </Panel>

      <ModalCard
        visible={Boolean(target)}
        title="Reconhecer alerta"
        onClose={closeModal}
        maxWidth={480}
        footer={
          <>
            <Button label="Cancelar" variant="ghost" onPress={closeModal} />
            <Button label="Confirmar reconhecimento" icon="check" loading={saving} onPress={() => void confirmAck()} />
          </>
        }
      >
        <Text style={styles.modalText}>
          {target?.title}
          {'\n'}
          {target?.detail}
        </Text>
        <Text style={styles.modalWho}>
          Será registrado como atendido por {currentUserName}, com data e hora atuais.
        </Text>
        <Field label="Conduta / observação (opcional)" value={note} onChangeText={setNote} multiline maxLength={200} autoCapitalize="sentences" placeholder="Ex.: bolsa substituída pela equipe do plantão" />
      </ModalCard>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, borderTopWidth: 1, borderTopColor: colors.border },
  iconBox: { width: 42, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  titleLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  title: { fontFamily: typography.heading, fontSize: 14, fontWeight: '700', color: colors.navy },
  detail: { fontFamily: typography.body, fontSize: 13, color: colors.muted },
  meta: { fontFamily: typography.body, fontSize: 11, fontWeight: '600', color: colors.muted },
  ack: { fontFamily: typography.body, fontSize: 12, fontWeight: '600', color: colors.primary },
  readonly: { fontFamily: typography.body, fontSize: 12, color: colors.muted, marginTop: 10 },
  modalText: { fontFamily: typography.body, fontSize: 14, fontWeight: '700', color: colors.navy, lineHeight: 20 },
  modalWho: { fontFamily: typography.body, fontSize: 12, color: colors.muted },
});
