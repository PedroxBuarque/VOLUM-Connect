import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { AuditLog, SystemSettings } from '../types/domain';
import type { ConnectionState } from '../services/iot/hardwareBridge';
import type { Permission } from '../security/rbac';
import { ROLE_LABEL } from '../security/rbac';
import { verifyAuditChain } from '../security/auditLogger';
import { repositories } from '../repositories';
import { validateSettingsDraft, type FieldErrors, type SettingsDraft } from '../security/validators';
import { formatDateTime } from '../utils/time';
import { Button, Chip, EmptyState, Field, Panel, PanelHeader, ScreenTitle, Tag } from '../components/ui';
import { colors, typography } from '../theme';

type Result = { ok: true } | { ok: false; error: string };

type Props = {
  settings: SystemSettings;
  connection: ConnectionState;
  can: (permission: Permission) => boolean;
  onSave: (next: SystemSettings) => Promise<Result>;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
};

const toDraft = (s: SystemSettings): SettingsDraft => ({
  mode: s.mode,
  brokerUrl: s.broker.url,
  useJwtAsPassword: s.broker.useJwtAsPassword,
  lowLevelPercent: String(s.thresholds.lowLevelPercent),
  lowRemainingMinutes: String(s.thresholds.lowRemainingMinutes),
  dropsPerMl: String(s.calibration.dropsPerMl),
  hospitalName: s.unit.hospitalName,
  unitName: s.unit.unitName,
  initials: s.unit.initials,
  inactivityLockMinutes: String(s.security.inactivityLockMinutes),
});

const STATUS: Record<ConnectionState['status'], { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  idle: { label: 'Inativo', tone: 'neutral' },
  simulating: { label: 'Simulação ativa', tone: 'info' },
  connecting: { label: 'Conectando…', tone: 'warning' },
  connected: { label: 'Conectado ao broker', tone: 'success' },
  reconnecting: { label: 'Reconectando…', tone: 'warning' },
  disconnected: { label: 'Desconectado', tone: 'danger' },
  error: { label: 'Erro de conexão', tone: 'danger' },
};

export default function SettingsScreen({ settings, connection, can, onSave, onNotify }: Props) {
  const { width } = useWindowDimensions();
  const isWide = width >= 1100;
  const [draft, setDraft] = useState<SettingsDraft>(toDraft(settings));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => setDraft(toDraft(settings)), [settings]);

  const set = <K extends keyof SettingsDraft>(key: K) => (value: SettingsDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(settings));
  const canEditAny = ['settings.mode', 'settings.broker', 'settings.thresholds', 'settings.calibration', 'settings.unit'].some((p) => can(p as Permission));

  const save = async () => {
    const r = validateSettingsDraft(draft);
    if (!r.ok) {
      setErrors(r.errors);
      onNotify('Corrija os campos destacados.', 'error');
      return;
    }
    setErrors({});
    setSaving(true);
    const res = await onSave(r.value);
    setSaving(false);
    if (res.ok) onNotify('Configurações salvas.', 'success');
    else if (res.error !== 'Alteração cancelada.') onNotify(res.error, 'error');
  };

  const st = STATUS[connection.status];

  return (
    <View>
      <ScreenTitle
        title="Configurações"
        subtitle="Broker MQTT, limiares de alerta, calibração do Arduino e dados da unidade."
        right={<Button label="Salvar alterações" icon="save" loading={saving} disabled={!dirty || !canEditAny} onPress={() => void save()} />}
      />

      <View style={[styles.cols, !isWide && { flexDirection: 'column' }]}>
        <View style={{ flex: 1, gap: 20 }}>
          <Panel>
            <PanelHeader title="Modo de operação" sub="Simulação usa dados locais; Hardware conecta aos Arduinos via broker MQTT." />
            <View style={styles.chips}>
              <Chip label="Simulação (Mock)" active={draft.mode === 'simulation'} onPress={() => can('settings.mode') && set('mode')('simulation')} />
              <Chip label="Hardware real (Arduino)" active={draft.mode === 'hardware'} onPress={() => can('settings.mode') && set('mode')('hardware')} />
            </View>
            {!can('settings.mode') ? <Text style={styles.lock}>Somente o administrador alterna o modo de operação.</Text> : null}
            <View style={styles.statusRow}>
              <Text style={styles.statusLabel}>Estado atual:</Text>
              <Tag label={st.label} tone={st.tone} />
              {connection.detail ? <Text style={styles.statusDetail}>{connection.detail}</Text> : null}
            </View>
          </Panel>

          <Panel>
            <PanelHeader title="Broker MQTT" sub="Somente conexões seguras (wss://); ws:// é aceito apenas para localhost." />
            <View style={{ gap: 12 }}>
              <Field label="URL do broker" value={draft.brokerUrl} onChangeText={set('brokerUrl')} error={errors.brokerUrl} editable={can('settings.broker')} placeholder="wss://broker.exemplo.com:8084/mqtt" maxLength={200} />
              <View style={{ gap: 6 }}>
                <Text style={styles.label}>Autenticação no broker</Text>
                <View style={styles.chips}>
                  <Chip label="Usuário + JWT da sessão" active={draft.useJwtAsPassword} onPress={() => can('settings.broker') && set('useJwtAsPassword')(true)} />
                  <Chip label="Anônimo (apenas desenvolvimento)" active={!draft.useJwtAsPassword} onPress={() => can('settings.broker') && set('useJwtAsPassword')(false)} />
                </View>
              </View>
              {!can('settings.broker') ? <Text style={styles.lock}>Somente o administrador altera o broker.</Text> : null}
            </View>
          </Panel>

          <Panel>
            <PanelHeader title="Unidade hospitalar" />
            <View style={{ gap: 12 }}>
              <Field label="Hospital" value={draft.hospitalName} onChangeText={set('hospitalName')} error={errors.hospitalName} editable={can('settings.unit')} maxLength={60} autoCapitalize="words" />
              <Field label="Unidade" value={draft.unitName} onChangeText={set('unitName')} error={errors.unitName} editable={can('settings.unit')} maxLength={60} autoCapitalize="sentences" />
              <View style={styles.pair}>
                <View style={{ flex: 1 }}>
                  <Field label="Iniciais (avatar)" value={draft.initials} onChangeText={set('initials')} error={errors.initials} editable={can('settings.unit')} maxLength={3} autoCapitalize="characters" />
                </View>
                <View style={{ flex: 1 }}>
                  <Field label="Bloqueio por inatividade (min)" value={draft.inactivityLockMinutes} onChangeText={set('inactivityLockMinutes')} error={errors.inactivityLockMinutes} editable={can('settings.unit')} keyboardType="numeric" maxLength={2} />
                </View>
              </View>
              {!can('settings.unit') ? <Text style={styles.lock}>Somente o administrador altera os dados da unidade.</Text> : null}
            </View>
          </Panel>
        </View>

        <View style={{ flex: 1, gap: 20 }}>
          <Panel>
            <PanelHeader title="Limiares globais de alerta" sub="Aplicados a todos os suportes e enviados ao Arduino." />
            <View style={styles.pair}>
              <View style={{ flex: 1 }}>
                <Field label="Nível baixo (%)" value={draft.lowLevelPercent} onChangeText={set('lowLevelPercent')} error={errors.lowLevelPercent} editable={can('settings.thresholds')} keyboardType="numeric" maxLength={2} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Tempo restante (min)" value={draft.lowRemainingMinutes} onChangeText={set('lowRemainingMinutes')} error={errors.lowRemainingMinutes} editable={can('settings.thresholds')} keyboardType="numeric" maxLength={3} />
              </View>
            </View>
            {!can('settings.thresholds') ? <Text style={styles.lock}>Seu perfil não altera limiares.</Text> : null}
          </Panel>

          <Panel>
            <PanelHeader title="Calibração do Arduino" sub="Fator de gotas do equipo usado pelo sensor óptico de gotejamento." />
            <Field label="Fator de gotas (gotas/ml)" value={draft.dropsPerMl} onChangeText={set('dropsPerMl')} error={errors.dropsPerMl} editable={can('settings.calibration')} keyboardType="numeric" maxLength={5} />
            <View style={[styles.chips, { marginTop: 10 }]}>
              {['10', '15', '20', '60'].map((v) => (
                <Chip key={v} label={v === '60' ? '60 (microgotas)' : `${v} (macrogotas)`} active={draft.dropsPerMl === v} onPress={() => can('settings.calibration') && set('dropsPerMl')(v)} />
              ))}
            </View>
            {!can('settings.calibration') ? <Text style={styles.lock}>Somente Enfermeiro Chefe e Administrador calibram.</Text> : null}
          </Panel>

          {can('audit.view') ? <AuditPanel onNotify={onNotify} /> : null}
        </View>
      </View>
    </View>
  );
}

function AuditPanel({ onNotify }: { onNotify: Props['onNotify'] }) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    void repositories.audit.findAll().then(setLogs);
    return repositories.audit.subscribe(setLogs);
  }, []);

  const verify = useCallback(async () => {
    setChecking(true);
    const r = await verifyAuditChain();
    setChecking(false);
    onNotify(
      r.valid ? `Cadeia íntegra: ${r.checked} registro(s) verificados.` : `Cadeia violada no registro #${r.brokenAtSeq}.`,
      r.valid ? 'success' : 'error'
    );
  }, [onNotify]);

  const recent = [...logs].reverse().slice(0, 12);

  return (
    <Panel>
      <PanelHeader title="Trilha de auditoria" sub={`${logs.length} registro(s) · encadeados por hash`} right={<Button label="Verificar integridade" icon="shield" small variant="ghost" loading={checking} onPress={() => void verify()} />} />
      {recent.length === 0 ? (
        <EmptyState icon="file-text" text="Nenhuma ação registrada nesta sessão." />
      ) : (
        recent.map((l) => (
          <View key={l.id} style={styles.logRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.logAction}>
                #{l.seq} · {l.action}
                {l.deviceId ? ` · ${l.deviceId}` : ''}
              </Text>
              <Text style={styles.logMeta}>
                {l.userName}
                {l.role ? ` (${ROLE_LABEL[l.role]})` : ''} · {formatDateTime(l.at)}
              </Text>
            </View>
            <Tag label={l.result === 'success' ? 'Sucesso' : l.result === 'denied' ? 'Negado' : 'Falha'} tone={l.result === 'success' ? 'success' : l.result === 'denied' ? 'warning' : 'danger'} />
          </View>
        ))
      )}
      <View style={styles.auditHint}>
        <Feather name="info" size={13} color={colors.muted} />
        <Text style={styles.logMeta}>Registros não podem ser editados nem excluídos.</Text>
      </View>
    </Panel>
  );
}

const styles = StyleSheet.create({
  cols: { flexDirection: 'row', gap: 20, alignItems: 'flex-start' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pair: { flexDirection: 'row', gap: 12 },
  label: { fontFamily: typography.body, fontSize: 12, fontWeight: '700', color: colors.navy },
  lock: { fontFamily: typography.body, fontSize: 12, color: colors.muted, marginTop: 8 },
  statusRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  statusLabel: { fontFamily: typography.body, fontSize: 12, fontWeight: '700', color: colors.navy },
  statusDetail: { fontFamily: typography.body, fontSize: 12, color: colors.muted },
  logRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border },
  logAction: { fontFamily: typography.body, fontSize: 13, fontWeight: '700', color: colors.navy },
  logMeta: { fontFamily: typography.body, fontSize: 11, color: colors.muted },
  auditHint: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 },
});
