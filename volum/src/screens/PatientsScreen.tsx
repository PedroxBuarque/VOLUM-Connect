import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { Device, Patient } from '../types/domain';
import {
  validatePatientDraft,
  validatePrescriptionDraft,
  validateFlow,
  type FieldErrors,
  type PatientDraft,
  type PatientInput,
  type PrescriptionDraft,
} from '../security/validators';
import { ageFrom, formatBirthDate, formatDateTime } from '../utils/time';
import { Button, Chip, EmptyState, Field, ModalCard, Panel, PanelHeader, ScreenTitle, SummaryCard, Tag } from '../components/ui';
import { colors, typography } from '../theme';

type Result = { ok: true } | { ok: false; error: string };

type Props = {
  patients: Patient[];
  devices: Device[];
  searchQuery: string;
  now: number;
  canWrite: boolean;
  canPrescribe: boolean;
  onCreate: (input: PatientInput) => Promise<Result>;
  onUpdate: (id: string, input: PatientInput) => Promise<Result>;
  onPrescribe: (id: string, p: { solution: string; volumeMl: number; durationMinutes: number }) => Promise<Result>;
  onDischarge: (id: string) => Promise<Result>;
  onOpenBags: (deviceId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
};

const emptyDraft: PatientDraft = { name: '', birthDate: '', bed: '', deviceId: '', allergies: '', clinicalNotes: '' };

const toBr = (iso: string | null) => (iso ? formatBirthDate(iso) : '');

export default function PatientsScreen(props: Props) {
  const { patients, devices, searchQuery, now, canWrite, canPrescribe, onNotify } = props;
  const { width } = useWindowDimensions();
  const isWide = width >= 900;

  const [view, setView] = useState<'internado' | 'alta'>('internado');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Patient | null>(null);
  const [rxOpen, setRxOpen] = useState(false);

  const selected = patients.find((p) => p.id === selectedId) ?? null;
  const admitted = patients.filter((p) => p.status === 'internado');

  const list = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return patients
      .filter((p) => p.status === view)
      .filter((p) => !q || [p.name, p.bed ?? '', p.deviceId ?? '', p.id].some((v) => v.toLowerCase().includes(q)));
  }, [patients, view, searchQuery]);

  const deviceOf = (p: Patient) => devices.find((d) => d.id === p.deviceId);

  const monitoring = admitted.filter((p) => {
    const d = deviceOf(p);
    return d && d.status !== 'offline';
  }).length;

  const volume24h = admitted.reduce(
    (sum, p) => sum + p.infusionHistory.filter((r) => now - new Date(r.at).getTime() <= 24 * 3600 * 1000).reduce((s, r) => s + r.volumeMl, 0),
    0
  );

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (p: Patient) => {
    setEditing(p);
    setFormOpen(true);
  };

  return (
    <View>
      <ScreenTitle
        title="Pacientes"
        subtitle="Cadastro, vínculo com leito e dispositivo, prescrição e histórico de infusão."
        right={<Button label="Novo paciente" icon="user-plus" disabled={!canWrite} onPress={openCreate} />}
      />

      <View style={styles.summary}>
        <SummaryCard icon="users" value={String(admitted.length).padStart(2, '0')} label="Pacientes internados" />
        <SummaryCard icon="activity" value={String(monitoring).padStart(2, '0')} label="Em monitoramento" />
        <SummaryCard icon="droplet" value={`${volume24h} ml`} label="Volume infundido (24 h)" />
      </View>

      <Panel>
        <PanelHeader
          title="Lista de pacientes"
          sub={`${list.length} encontrado(s)`}
          right={
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Chip label="Internados" active={view === 'internado'} onPress={() => setView('internado')} />
              <Chip label="Altas" active={view === 'alta'} onPress={() => setView('alta')} />
            </View>
          }
        />
        <View style={styles.tableHead}>
          <Text style={[styles.th, { flex: 2 }]}>Paciente</Text>
          {isWide ? <Text style={[styles.th, { flex: 1 }]}>Leito</Text> : null}
          <Text style={[styles.th, { flex: 1.4 }]}>Dispositivo</Text>
          {isWide ? <Text style={[styles.th, { flex: 1.6 }]}>Infusão prescrita</Text> : null}
          <Text style={[styles.th, { flex: 1 }]}>Status</Text>
        </View>

        {list.length === 0 ? (
          <EmptyState icon="users" text="Nenhum paciente encontrado." />
        ) : (
          list.map((p) => {
            const d = deviceOf(p);
            const age = ageFrom(p.birthDate, now);
            return (
              <Pressable key={p.id} onPress={() => setSelectedId(p.id)} style={({ hovered }: any) => [styles.row, hovered && { backgroundColor: colors.primarySoft }]}>
                <View style={{ flex: 2 }}>
                  <Text style={styles.name}>{p.name}</Text>
                  <Text style={styles.sub}>
                    {p.id}
                    {age !== null ? ` · ${age} anos` : ''}
                  </Text>
                </View>
                {isWide ? <Text style={[styles.cell, { flex: 1 }]}>{p.bed ?? '—'}</Text> : null}
                <Text style={[styles.cell, { flex: 1.4 }]}>{p.deviceId ?? 'Sem dispositivo'}</Text>
                {isWide ? <Text style={[styles.cell, { flex: 1.6 }]} numberOfLines={1}>{p.prescription ? `${p.prescription.solution}` : '—'}</Text> : null}
                <View style={{ flex: 1 }}>
                  {p.status === 'alta' ? (
                    <Tag label="Alta" tone="neutral" />
                  ) : !d ? (
                    <Tag label="Sem dispositivo" tone="neutral" />
                  ) : d.status === 'offline' ? (
                    <Tag label="Offline" tone="neutral" />
                  ) : d.status === 'attention' ? (
                    <Tag label="Atenção" tone="warning" />
                  ) : (
                    <Tag label="Monitorado" tone="success" />
                  )}
                </View>
              </Pressable>
            );
          })
        )}
      </Panel>

      <PatientDetailModal
        patient={selected}
        device={selected ? deviceOf(selected) : undefined}
        now={now}
        canWrite={canWrite}
        canPrescribe={canPrescribe}
        onClose={() => setSelectedId(null)}
        onEdit={() => selected && openEdit(selected)}
        onPrescription={() => setRxOpen(true)}
        onOpenBags={(id) => {
          setSelectedId(null);
          props.onOpenBags(id);
        }}
        onDischarge={async () => {
          if (!selected) return;
          const res = await props.onDischarge(selected.id);
          if (res.ok) {
            onNotify('Alta registrada.', 'success');
            setSelectedId(null);
          } else if (res.error !== 'Operação cancelada.') onNotify(res.error, 'error');
        }}
      />

      <PatientFormModal
        visible={formOpen}
        editing={editing}
        patients={patients}
        devices={devices}
        onClose={() => setFormOpen(false)}
        onSubmit={async (input) => {
          const res = editing ? await props.onUpdate(editing.id, input) : await props.onCreate(input);
          if (res.ok) {
            onNotify(editing ? 'Paciente atualizado.' : 'Paciente cadastrado.', 'success');
            setFormOpen(false);
          }
          return res;
        }}
      />

      <PrescriptionModal
        visible={rxOpen && Boolean(selected)}
        patient={selected}
        onClose={() => setRxOpen(false)}
        onSubmit={async (p) => {
          if (!selected) return { ok: false, error: 'Paciente não encontrado.' } as Result;
          const res = await props.onPrescribe(selected.id, p);
          if (res.ok) {
            onNotify('Prescrição atualizada.', 'success');
            setRxOpen(false);
          }
          return res;
        }}
      />
    </View>
  );
}

// ------------------------------------------------------------------ detalhe
function PatientDetailModal({
  patient,
  device,
  now,
  canWrite,
  canPrescribe,
  onClose,
  onEdit,
  onPrescription,
  onOpenBags,
  onDischarge,
}: {
  patient: Patient | null;
  device?: Device;
  now: number;
  canWrite: boolean;
  canPrescribe: boolean;
  onClose: () => void;
  onEdit: () => void;
  onPrescription: () => void;
  onOpenBags: (deviceId: string) => void;
  onDischarge: () => void;
}) {
  const p = patient;
  const history = p ? [...p.infusionHistory].sort((a, b) => b.at.localeCompare(a.at)) : [];
  const total = history.reduce((s, r) => s + r.volumeMl, 0);
  const age = p ? ageFrom(p.birthDate, now) : null;
  const flow = p?.prescription ? validateFlow(p.prescription.volumeMl, p.prescription.durationMinutes) : null;

  return (
    <ModalCard
      visible={Boolean(p)}
      title={p ? `${p.name} · ${p.id}` : ''}
      onClose={onClose}
      maxWidth={680}
      footer={
        p ? (
          <>
            {p.status === 'internado' ? <Button label="Registrar alta" variant="danger" icon="log-out" disabled={!canWrite} onPress={onDischarge} /> : null}
            <Button label="Editar cadastro" variant="ghost" icon="edit-2" disabled={!canWrite} onPress={onEdit} />
            <Button label="Fechar" onPress={onClose} />
          </>
        ) : null
      }
    >
      {p ? (
        <>
          <View style={styles.infoGrid}>
            <Info label="Nascimento" value={`${formatBirthDate(p.birthDate)}${age !== null ? ` (${age} anos)` : ''}`} />
            <Info label="Leito" value={p.bed ?? '—'} />
            <Info label="Internado em" value={formatDateTime(p.admittedAt)} />
            <Info label="Dispositivo" value={p.deviceId ? `${p.deviceId}${device ? ` · ${device.status === 'offline' ? 'offline' : 'online'}` : ''}` : 'Sem dispositivo'} />
          </View>
          {p.deviceId ? <Button label="Ver bolsas do dispositivo" icon="droplet" variant="ghost" small onPress={() => onOpenBags(p.deviceId as string)} /> : null}

          <View style={styles.block}>
            <Text style={styles.blockTitle}>Alergias</Text>
            <Text style={[styles.blockText, p.allergies && !/nenhuma/i.test(p.allergies) ? { color: colors.danger, fontWeight: '700' } : null]}>{p.allergies || 'Não informado'}</Text>
          </View>
          <View style={styles.block}>
            <Text style={styles.blockTitle}>Observações clínicas</Text>
            <Text style={styles.blockText}>{p.clinicalNotes || 'Sem observações'}</Text>
          </View>

          <View style={styles.block}>
            <View style={styles.blockHead}>
              <Text style={styles.blockTitle}>Prescrição de infusão ativa</Text>
              <Button label={p.prescription ? 'Alterar' : 'Prescrever'} small variant="ghost" icon="edit-3" disabled={!canPrescribe} onPress={onPrescription} />
            </View>
            {p.prescription ? (
              <>
                <Text style={styles.blockText}>
                  {p.prescription.solution} · {p.prescription.volumeMl} ml em {p.prescription.durationMinutes} min
                  {flow && flow.ok ? ` (${flow.value} ml/h)` : ''}
                </Text>
                <Text style={styles.sub}>
                  Prescrito por {p.prescription.prescribedBy} em {formatDateTime(p.prescription.prescribedAt)}
                </Text>
              </>
            ) : (
              <Text style={styles.blockText}>Nenhuma prescrição ativa.</Text>
            )}
            {!canPrescribe ? <Text style={styles.sub}>Somente o médico pode alterar a prescrição.</Text> : null}
          </View>

          <View style={styles.block}>
            <View style={styles.blockHead}>
              <Text style={styles.blockTitle}>Histórico de volumes infundidos</Text>
              <Tag label={`Total ${total} ml`} tone="info" />
            </View>
            {history.length === 0 ? (
              <Text style={styles.blockText}>Nenhuma infusão concluída registrada.</Text>
            ) : (
              history.slice(0, 12).map((r) => (
                <View key={r.id} style={styles.histRow}>
                  <Text style={[styles.sub, { width: 118 }]}>{formatDateTime(r.at)}</Text>
                  <Text style={[styles.blockText, { flex: 1 }]} numberOfLines={1}>
                    {r.substance} · {r.slotLabel}
                  </Text>
                  <Text style={styles.histVol}>{r.volumeMl} ml</Text>
                </View>
              ))
            )}
          </View>
        </>
      ) : null}
    </ModalCard>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.info}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

// ------------------------------------------------------------------ cadastro
function PatientFormModal({
  visible,
  editing,
  patients,
  devices,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  editing: Patient | null;
  patients: Patient[];
  devices: Device[];
  onClose: () => void;
  onSubmit: (input: PatientInput) => Promise<Result>;
}) {
  const [draft, setDraft] = useState<PatientDraft>(emptyDraft);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setErrors({});
    setFormError(null);
    setDraft(
      editing
        ? { name: editing.name, birthDate: toBr(editing.birthDate), bed: editing.bed ?? '', deviceId: editing.deviceId ?? '', allergies: editing.allergies, clinicalNotes: editing.clinicalNotes }
        : emptyDraft
    );
  }, [visible, editing]);

  const available = devices.filter((d) => !patients.some((p) => p.status === 'internado' && p.deviceId === d.id && p.id !== editing?.id));
  const set = (k: keyof PatientDraft) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));

  const submit = async () => {
    const result = validatePatientDraft(draft);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    const res = await onSubmit(result.value);
    setSaving(false);
    if (!res.ok) setFormError(res.error);
  };

  return (
    <ModalCard
      visible={visible}
      title={editing ? 'Editar paciente' : 'Novo paciente'}
      onClose={onClose}
      footer={
        <>
          <Button label="Cancelar" variant="ghost" onPress={onClose} />
          <Button label={editing ? 'Salvar' : 'Cadastrar'} icon="check" loading={saving} onPress={() => void submit()} />
        </>
      }
    >
      <Field label="Nome completo" value={draft.name} onChangeText={set('name')} error={errors.name} maxLength={80} autoCapitalize="words" />
      <Field label="Data de nascimento" value={draft.birthDate} onChangeText={set('birthDate')} error={errors.birthDate} placeholder="DD/MM/AAAA" maxLength={10} hint="Opcional" />
      <Field label="Leito" value={draft.bed} onChangeText={set('bed')} error={errors.bed} placeholder="Leito 12" maxLength={30} autoCapitalize="sentences" />
      <View style={{ gap: 6 }}>
        <Text style={styles.chipLabel}>Dispositivo VOLUM vinculado</Text>
        <View style={styles.chips}>
          <Chip label="Sem dispositivo" active={draft.deviceId === ''} onPress={() => set('deviceId')('')} />
          {available.map((d) => (
            <Chip key={d.id} label={d.id} active={draft.deviceId === d.id} onPress={() => set('deviceId')(d.id)} />
          ))}
        </View>
        {errors.deviceId ? <Text style={styles.err}>{errors.deviceId}</Text> : <Text style={styles.sub}>Ao vincular, o leito é obrigatório.</Text>}
      </View>
      <Field label="Alergias" value={draft.allergies} onChangeText={set('allergies')} error={errors.allergies} multiline maxLength={300} autoCapitalize="sentences" placeholder="Ex.: Dipirona, penicilina" />
      <Field label="Observações clínicas" value={draft.clinicalNotes} onChangeText={set('clinicalNotes')} error={errors.clinicalNotes} multiline maxLength={600} autoCapitalize="sentences" />
      {formError ? <Text style={styles.err}>{formError}</Text> : null}
    </ModalCard>
  );
}

// ------------------------------------------------------------------ prescrição
function PrescriptionModal({
  visible,
  patient,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  patient: Patient | null;
  onClose: () => void;
  onSubmit: (p: { solution: string; volumeMl: number; durationMinutes: number }) => Promise<Result>;
}) {
  const [draft, setDraft] = useState<PrescriptionDraft>({ solution: '', volumeMl: '', durationMinutes: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const rx = patient?.prescription;
    setDraft({ solution: rx?.solution ?? '', volumeMl: rx ? String(rx.volumeMl) : '', durationMinutes: rx ? String(rx.durationMinutes) : '' });
    setErrors({});
    setFormError(null);
  }, [visible, patient]);

  const set = (k: keyof PrescriptionDraft) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));

  const submit = async () => {
    const r = validatePrescriptionDraft(draft);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    setSaving(true);
    const res = await onSubmit(r.value);
    setSaving(false);
    if (!res.ok) setFormError(res.error);
  };

  return (
    <ModalCard
      visible={visible}
      title="Prescrição de infusão"
      onClose={onClose}
      maxWidth={480}
      footer={
        <>
          <Button label="Cancelar" variant="ghost" onPress={onClose} />
          <Button label="Salvar prescrição" icon="check" loading={saving} onPress={() => void submit()} />
        </>
      }
    >
      <Field label="Solução / medicamento" value={draft.solution} onChangeText={set('solution')} error={errors.solution} maxLength={80} autoCapitalize="sentences" />
      <Field label="Volume (ml)" value={draft.volumeMl} onChangeText={set('volumeMl')} error={errors.volumeMl} keyboardType="numeric" maxLength={5} />
      <Field label="Duração (min)" value={draft.durationMinutes} onChangeText={set('durationMinutes')} error={errors.durationMinutes} keyboardType="numeric" maxLength={5} hint="A vazão resultante precisa estar entre 1 e 600 ml/h." />
      {formError ? <Text style={styles.err}>{formError}</Text> : null}
    </ModalCard>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 20 },
  tableHead: { flexDirection: 'row', paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  th: { fontFamily: typography.body, fontSize: 11, fontWeight: '700', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
  name: { fontFamily: typography.heading, fontSize: 14, fontWeight: '700', color: colors.navy },
  sub: { fontFamily: typography.body, fontSize: 12, color: colors.muted, marginTop: 2 },
  cell: { fontFamily: typography.body, fontSize: 13, fontWeight: '600', color: colors.text },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  info: { flexGrow: 1, flexBasis: '45%', backgroundColor: colors.primarySoft, borderRadius: 10, padding: 12 },
  infoLabel: { fontFamily: typography.body, fontSize: 11, fontWeight: '700', color: colors.muted, textTransform: 'uppercase' },
  infoValue: { fontFamily: typography.body, fontSize: 14, fontWeight: '700', color: colors.navy, marginTop: 2 },
  block: { gap: 6, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 },
  blockHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  blockTitle: { fontFamily: typography.heading, fontSize: 13, fontWeight: '800', color: colors.navy },
  blockText: { fontFamily: typography.body, fontSize: 13, color: colors.text, lineHeight: 19 },
  histRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  histVol: { fontFamily: typography.body, fontSize: 13, fontWeight: '800', color: colors.primary },
  chipLabel: { fontFamily: typography.body, fontSize: 12, fontWeight: '700', color: colors.navy },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  err: { fontFamily: typography.body, fontSize: 12, fontWeight: '600', color: colors.danger },
});
