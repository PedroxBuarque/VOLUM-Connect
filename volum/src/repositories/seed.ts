import { alerts as mockAlerts, devices as mockDevices } from '../mock/data';
import { buildInitialBags } from '../screens/BagsScreen';
import type { BagSlotRecord, Device, InfusionAlert, Patient } from '../types/domain';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

interface PatientSeed {
  birthDate: string;
  allergies: string;
  notes: string;
  solution: string;
  volumeMl: number;
  durationMinutes: number;
  history: { daysAgo: number; substance: string; volumeMl: number; slotLabel: string }[];
}

// Dados fictícios alinhados, na ordem, com os dispositivos de mock/data.ts.
const DETAILS: PatientSeed[] = [
  { birthDate: '1958-03-14', allergies: 'Dipirona', notes: 'Pós-operatório de colecistectomia. Dieta zero.', solution: 'Soro fisiológico 500 ml', volumeMl: 500, durationMinutes: 720, history: [{ daysAgo: 1, substance: 'Soro fisiológico 500 ml', volumeMl: 500, slotLabel: 'Bolsa Principal' }, { daysAgo: 2, substance: 'Dipirona Sódica 100 ml', volumeMl: 100, slotLabel: 'Bolsa Menor 01' }] },
  { birthDate: '1972-11-02', allergies: 'Nenhuma conhecida', notes: 'Anemia ferropriva. Transfusão em andamento, monitorar sinais vitais a cada 15 min.', solution: 'Concentrado de hemácias', volumeMl: 300, durationMinutes: 330, history: [{ daysAgo: 3, substance: 'Concentrado de hemácias', volumeMl: 300, slotLabel: 'Bolsa Principal' }] },
  { birthDate: '1990-07-25', allergies: 'Penicilina, látex', notes: 'Gestante 34 semanas em observação.', solution: 'Ringer lactato 1000 ml', volumeMl: 1000, durationMinutes: 960, history: [{ daysAgo: 1, substance: 'Ringer lactato 1000 ml', volumeMl: 1000, slotLabel: 'Bolsa Principal' }] },
  { birthDate: '1949-01-30', allergies: 'AAS', notes: 'Hemorragia digestiva alta. Reposição de plasma.', solution: 'Plasma fresco', volumeMl: 250, durationMinutes: 240, history: [] },
  { birthDate: '1985-09-09', allergies: 'Nenhuma conhecida', notes: 'Hidratação e glicemia monitorada.', solution: 'Soro glicosado 500 ml', volumeMl: 500, durationMinutes: 1000, history: [{ daysAgo: 2, substance: 'Soro glicosado 500 ml', volumeMl: 500, slotLabel: 'Bolsa Principal' }] },
  { birthDate: '1966-05-18', allergies: 'Sulfa', notes: 'Pneumonia comunitária, antibioticoterapia dia 3.', solution: 'Antibiótico 100 ml', volumeMl: 100, durationMinutes: 480, history: [{ daysAgo: 1, substance: 'Antibiótico 100 ml', volumeMl: 100, slotLabel: 'Bolsa Menor 01' }, { daysAgo: 2, substance: 'Antibiótico 100 ml', volumeMl: 100, slotLabel: 'Bolsa Menor 01' }] },
  { birthDate: '1979-12-21', allergies: 'Nenhuma conhecida', notes: 'Plaquetopenia pós-quimioterapia.', solution: 'Concentrado de plaquetas', volumeMl: 250, durationMinutes: 210, history: [{ daysAgo: 4, substance: 'Concentrado de plaquetas', volumeMl: 250, slotLabel: 'Bolsa Principal' }] },
  { birthDate: '1995-04-03', allergies: 'Iodo', notes: 'Observação clínica, sem intercorrências.', solution: 'Soro fisiológico 250 ml', volumeMl: 250, durationMinutes: 400, history: [] },
];

export const patientIdFor = (index: number) => `PAT-${String(index + 1).padStart(3, '0')}`;

export function buildSeed() {
  const now = Date.now();

  const devices: Device[] = (mockDevices as Device[]).map((d, i) => ({ ...d, patientId: patientIdFor(i) }));

  const patients: Patient[] = devices.map((d, i) => {
    const det = DETAILS[i % DETAILS.length];
    return {
      id: patientIdFor(i),
      name: d.patient,
      birthDate: det.birthDate,
      bed: d.bed,
      deviceId: d.id,
      allergies: det.allergies,
      clinicalNotes: det.notes,
      prescription: {
        solution: det.solution,
        volumeMl: det.volumeMl,
        durationMinutes: det.durationMinutes,
        prescribedBy: 'Dra. Helena Duarte',
        prescribedAt: new Date(now - (i + 1) * 3 * 60 * MIN).toISOString(),
      },
      infusionHistory: det.history.map((h, k) => ({
        id: `inf-${i + 1}-${k + 1}`,
        at: new Date(now - h.daysAgo * DAY).toISOString(),
        substance: h.substance,
        volumeMl: h.volumeMl,
        deviceId: d.id,
        slotLabel: h.slotLabel,
      })),
      admittedAt: new Date(now - (i + 2) * DAY).toISOString(),
      status: 'internado',
    };
  });

  const bags: BagSlotRecord[] = devices.flatMap((d) =>
    buildInitialBags(d).map((b, position) => ({ ...b, deviceId: d.id, position }))
  );

  const alerts: InfusionAlert[] = mockAlerts.map((a, i) => {
    const minutes = Number(/(\d+)/.exec(a.time)?.[1] ?? 5);
    const deviceId = /VOLUM-\d+/.exec(a.detail)?.[0] ?? null;
    const patientName = a.detail.split('•')[1]?.trim() ?? null;
    return {
      id: `seed-alert-${i + 1}`,
      key: a.severity === 'offline' && deviceId ? `device-offline:${deviceId}` : `seed:${a.id}`,
      deviceId,
      patientName,
      title: a.title,
      detail: a.detail,
      severity: a.severity,
      status: 'active',
      createdAt: new Date(now - minutes * MIN).toISOString(),
    };
  });

  return { devices, patients, bags, alerts };
}
