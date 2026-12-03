/**
 * Store central do VOLUM Connect. Reúne repositórios (dados), hardwareBridge (telemetria/comandos),
 * segurança (RBAC, validação, commandGuard, auditoria) e o motor de alertas, e expõe tudo
 * já sincronizado para as telas. As telas não conhecem MQTT, simulador nem banco de dados.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildInitialBags } from '../screens/BagsScreen';
import { repositories } from '../repositories';
import { DEFAULT_SETTINGS } from '../repositories/SettingsRepository';
import { hardwareBridge, type ConnectionState } from '../services/iot/hardwareBridge';
import {
  SLOT_COUNT,
  describeCommand,
  isCriticalCommand,
  type CommandPayload,
  type TelemetryMessage,
} from '../services/iot/arduinoProtocol';
import { audit } from '../security/auditLogger';
import type { AuthContextValue } from '../security/authContext';
import { CommandGuard, type GuardResult } from '../security/commandGuard';
import { randomId } from '../security/hash';
import { hasPermission, PermissionError, type Permission } from '../security/rbac';
import {
  LIMITS,
  sanitizeText,
  validateBed,
  validateDeviceCode,
  validateFlow,
  validateNumber,
  validateText,
  type PatientInput,
} from '../security/validators';
import type {
  BagSlot,
  BagSlotRecord,
  Device,
  InfusionAlert,
  InfusionPrescription,
  Patient,
  SystemSettings,
} from '../types/domain';
import type { ConfirmFn, NotifyFn } from '../components/feedback';
import { isSameDay } from '../utils/time';
import { deriveAlertCandidates } from './alertEngine';
import { classifyBagChange, intentPermission, type BagIntent } from './bagIntents';
import { applyTelemetryToBags } from './telemetryMapping';

const guard = new CommandGuard({ send: (m) => hardwareBridge.send(m) });

export type ActionResult = { ok: true } | { ok: false; error: string };

export interface KpiItem {
  id: string;
  label: string;
  value: string;
  hint: string;
  icon: string;
  tone: 'primary' | 'warning' | 'danger';
}

export interface VolumData {
  ready: boolean;
  settings: SystemSettings;
  connection: ConnectionState;
  devices: Device[];
  bagsByDevice: Record<string, BagSlot[]>;
  patients: Patient[];
  alerts: InfusionAlert[];
  activeAlerts: InfusionAlert[];
  kpis: KpiItem[];
  isRunning: boolean;
  now: number;
  addDevice: (device: Device) => void;
  updateBags: (deviceId: string, updater: (prev: BagSlot[]) => BagSlot[]) => void;
  toggleRunning: () => void;
  setAlertThreshold: (value: number) => void;
  createPatient: (input: PatientInput) => Promise<ActionResult>;
  updatePatient: (id: string, input: PatientInput) => Promise<ActionResult>;
  prescribe: (id: string, p: { solution: string; volumeMl: number; durationMinutes: number }) => Promise<ActionResult>;
  dischargePatient: (id: string) => Promise<ActionResult>;
  acknowledgeAlert: (id: string, note?: string) => Promise<ActionResult>;
  saveSettings: (next: SystemSettings) => Promise<ActionResult>;
}

interface Options {
  auth: AuthContextValue;
  confirm: ConfirmFn;
  notify: NotifyFn;
}

const toRecords = (deviceId: string, bags: BagSlot[]): BagSlotRecord[] =>
  bags.map((b, position) => ({ ...b, deviceId, position }));

const fromRecords = (rows: BagSlotRecord[]): Record<string, BagSlot[]> => {
  const grouped: Record<string, BagSlotRecord[]> = {};
  rows.forEach((r) => (grouped[r.deviceId] ||= []).push(r));
  const out: Record<string, BagSlot[]> = {};
  Object.entries(grouped).forEach(([id, list]) => {
    out[id] = list.sort((a, b) => a.position - b.position).map(({ deviceId: _d, position: _p, ...slot }) => slot);
  });
  return out;
};

const failureMessage = (r: GuardResult): string => {
  switch (r.status) {
    case 'failed':
      return r.reason;
    case 'denied':
      return r.reason;
    case 'rate_limited':
      return `Muitos comandos em sequência. Aguarde ${Math.ceil(r.retryAfterMs / 1000)} s.`;
    default:
      return 'Não foi possível enviar o comando.';
  }
};

const isFailure = (r: GuardResult) => r.status === 'failed' || r.status === 'denied' || r.status === 'rate_limited';

export function useVolumData({ auth, confirm, notify }: Options): VolumData {
  const [ready, setReady] = useState(false);
  const [rawDevices, setRawDevices] = useState<Device[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [alerts, setAlerts] = useState<InfusionAlert[]>([]);
  const [settings, setSettings] = useState<SystemSettings>(DEFAULT_SETTINGS);
  const [bagsByDevice, setBagsByDevice] = useState<Record<string, BagSlot[]>>({});
  const [isRunning, setIsRunning] = useState(true);
  const [connection, setConnection] = useState<ConnectionState>(hardwareBridge.getState());
  const [presence, setPresence] = useState<Record<string, boolean>>({});
  const [telemetry, setTelemetry] = useState<Record<string, TelemetryMessage>>({});
  const [now, setNow] = useState(Date.now());

  const authRef = useRef(auth);
  authRef.current = auth;
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const bagsRef = useRef<Record<string, BagSlot[]>>({});
  const devicesRef = useRef<Device[]>([]);
  const patientsRef = useRef<Patient[]>([]);
  const alertsRef = useRef<InfusionAlert[]>([]);
  const settingsRef = useRef<SystemSettings>(DEFAULT_SETTINGS);
  const presenceRef = useRef<Record<string, boolean>>({});
  const isRunningRef = useRef(true);
  const creatingKeys = useRef(new Set<string>());
  const thresholdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commitBags = useCallback((deviceId: string, bags: BagSlot[]) => {
    bagsRef.current = { ...bagsRef.current, [deviceId]: bags };
    setBagsByDevice(bagsRef.current);
  }, []);

  const persistBags = useCallback((deviceId: string) => {
    const bags = bagsRef.current[deviceId];
    if (bags) void repositories.bags.replaceForDevice(deviceId, toRecords(deviceId, bags));
  }, []);

  const isOnline = (d: Device) =>
    settingsRef.current.mode === 'hardware' ? presenceRef.current[d.id] === true : d.status !== 'offline';

  const denyPermission = useCallback((permission: Permission, action: string, entityId?: string): string => {
    const err = new PermissionError(permission, authRef.current.role);
    notifyRef.current(err.message, 'error');
    void audit({ action, entity: 'command', entityId: entityId ?? null, result: 'denied', after: { permission } });
    return err.message;
  }, []);

  // ------------------------------------------------------------------ carga inicial + repositórios
  useEffect(() => {
    let cancelled = false;
    const setters = {
      devices: (items: Device[]) => {
        devicesRef.current = items;
        setRawDevices(items);
      },
      patients: (items: Patient[]) => {
        patientsRef.current = items;
        setPatients(items);
      },
      alerts: (items: InfusionAlert[]) => {
        alertsRef.current = items;
        setAlerts(items);
      },
      settings: (s: SystemSettings) => {
        settingsRef.current = s;
        setSettings(s);
      },
    };

    void (async () => {
      const [devs, pats, als, cfg, rows] = await Promise.all([
        repositories.devices.findAll(),
        repositories.patients.findAll(),
        repositories.alerts.findAll(),
        repositories.settings.get(),
        repositories.bags.findAll(),
      ]);
      if (cancelled) return;
      setters.devices(devs);
      setters.patients(pats);
      setters.alerts(als);
      setters.settings(cfg);
      bagsRef.current = fromRecords(rows);
      setBagsByDevice(bagsRef.current);
      setReady(true);
    })();

    const unsubs = [
      repositories.devices.subscribe(setters.devices),
      repositories.patients.subscribe(setters.patients),
      repositories.alerts.subscribe(setters.alerts),
      repositories.settings.subscribe(setters.settings),
    ];
    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, []);

  // ------------------------------------------------------------------ ponte com o hardware
  const recordFinished = useCallback((deviceId: string, finished: BagSlot[]) => {
    const dev = devicesRef.current.find((d) => d.id === deviceId);
    const patient = patientsRef.current.find((p) => p.id === dev?.patientId) ?? patientsRef.current.find((p) => p.deviceId === deviceId && p.status === 'internado');
    if (!patient) return;
    const records = finished.map((b) => ({
      id: randomId('inf'),
      at: new Date().toISOString(),
      substance: b.substance,
      volumeMl: b.volumeMl,
      deviceId,
      slotLabel: b.slotLabel,
    }));
    void repositories.patients.update(patient.id, { infusionHistory: [...patient.infusionHistory, ...records] }).catch(() => undefined);
  }, []);

  const onTelemetry = useCallback(
    (t: TelemetryMessage) => {
      setTelemetry((prev) => ({ ...prev, [t.deviceId]: t }));
      const bags = bagsRef.current[t.deviceId];
      if (!bags) return;
      const { next, finished, changed } = applyTelemetryToBags(bags, t, settingsRef.current.thresholds);
      if (!changed) return;
      commitBags(t.deviceId, next);
      if (finished.length) recordFinished(t.deviceId, finished);
    },
    [commitBags, recordFinished]
  );

  useEffect(() => {
    const unsubs = [
      hardwareBridge.subscribeState(setConnection),
      hardwareBridge.subscribeTelemetry(onTelemetry),
      hardwareBridge.subscribePresence((e) => {
        presenceRef.current = { ...presenceRef.current, [e.deviceId]: e.online };
        setPresence(presenceRef.current);
      }),
    ];
    return () => {
      unsubs.forEach((u) => u());
      hardwareBridge.stop();
    };
  }, [onTelemetry]);

  const mode = settings.mode;
  const brokerUrl = settings.broker.url;
  const jwtAsPassword = settings.broker.useJwtAsPassword;
  useEffect(() => {
    if (!ready) return;
    devicesRef.current.forEach((d) => hardwareBridge.syncDevice(d.id, bagsRef.current[d.id] ?? [], d.status !== 'offline'));
    presenceRef.current = {};
    setPresence({});
    setTelemetry({});
    hardwareBridge.configure({
      mode,
      brokerUrl,
      getCredentials: () => {
        const s = authRef.current.getSession();
        return jwtAsPassword && s ? { username: s.userId, password: s.accessToken } : {};
      },
    });
  }, [ready, mode, brokerUrl, jwtAsPassword]);

  const inactivity = settings.security.inactivityLockMinutes;
  useEffect(() => {
    authRef.current.setInactivityMinutes(inactivity);
  }, [inactivity]);

  // relógio (tempos relativos) e persistência periódica do estado das bolsas
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    const save = setInterval(() => Object.keys(bagsRef.current).forEach(persistBags), 10_000);
    return () => {
      clearInterval(clock);
      clearInterval(save);
      Object.keys(bagsRef.current).forEach(persistBags);
      if (thresholdTimer.current) clearTimeout(thresholdTimer.current);
    };
  }, [persistBags]);

  // ------------------------------------------------------------------ dispositivos sincronizados
  const devices: Device[] = useMemo(() => {
    const hw = settings.mode === 'hardware';
    return rawDevices.map((dev) => {
      const offline = hw ? presence[dev.id] !== true : dev.status === 'offline';
      if (offline) return { ...dev, status: 'offline', flow: 0 };
      const bags = bagsByDevice[dev.id];
      if (!bags || bags.length === 0) return dev;
      const t = telemetry[dev.id];
      const active = bags.find((b) => b.status === 'active' || b.status === 'low') ?? bags.find((b) => b.isMain) ?? bags[0];
      const attention = bags.some((b) => b.status === 'low' || b.status === 'empty');
      const computedFlow = Math.round(active.volumeMl / Math.max(0.05, active.durationMinutes / 60));
      return {
        ...dev,
        status: attention ? 'attention' : 'online',
        level: active.level,
        bag: active.substance,
        flow: t ? Math.round(t.flowMlH) : computedFlow,
        rssiDbm: t?.rssiDbm,
        batteryPercent: t?.batteryPercent,
        temperatureC: t?.temperatureC,
        valve: t?.valve,
      };
    });
  }, [rawDevices, bagsByDevice, presence, telemetry, settings.mode]);

  // ------------------------------------------------------------------ motor de alertas
  const candidates = useMemo(
    () =>
      deriveAlertCandidates({
        devices,
        bagsByDevice,
        telemetry,
        mode: settings.mode,
        brokerConnected: connection.status === 'connected',
      }),
    [devices, bagsByDevice, telemetry, settings.mode, connection.status]
  );
  const candidatesRef = useRef(candidates);
  candidatesRef.current = candidates;
  const signature = candidates.map((c) => c.key).sort().join('|');

  useEffect(() => {
    if (!ready) return;
    const list = candidatesRef.current;
    const open = alertsRef.current.filter((a) => a.status !== 'resolved');
    const keys = new Set(list.map((c) => c.key));
    const at = new Date().toISOString();

    list.forEach((c) => {
      if (open.some((a) => a.key === c.key) || creatingKeys.current.has(c.key)) return;
      creatingKeys.current.add(c.key);
      void repositories.alerts
        .create({ id: randomId('alert'), key: c.key, deviceId: c.deviceId, patientName: c.patientName, title: c.title, detail: c.detail, severity: c.severity, status: 'active', createdAt: at })
        .finally(() => creatingKeys.current.delete(c.key));
    });
    open.forEach((a) => {
      if (!keys.has(a.key) && !a.key.startsWith('seed:')) {
        void repositories.alerts.update(a.id, { status: 'resolved', resolvedAt: at }).catch(() => undefined);
      }
    });
  }, [signature, ready]);

  const activeAlerts = useMemo(
    () => alerts.filter((a) => a.status === 'active').sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [alerts]
  );

  // ------------------------------------------------------------------ comandos
  const onlineDeviceIds = useCallback(
    () => devicesRef.current.filter((d) => isOnline(d)).map((d) => d.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const broadcast = useCallback(
    async (payload: CommandPayload): Promise<GuardResult[]> => {
      const userId = authRef.current.getSession()?.userId ?? 'desconhecido';
      return Promise.all(onlineDeviceIds().map((id) => guard.execute(id, payload, { userId, confirm: async () => true })));
    },
    [onlineDeviceIds]
  );

  const runBagUpdate = useCallback(
    async (deviceId: string, updater: (prev: BagSlot[]) => BagSlot[]) => {
      const dev = devicesRef.current.find((d) => d.id === deviceId);
      if (!dev) return;
      const before = bagsRef.current[deviceId] ?? [];
      const proposed = updater(before);
      const intents = classifyBagChange(before, proposed);
      if (intents.length === 0) return;
      const role = authRef.current.role;
      const say = notifyRef.current;

      // 1) permissões (RBAC)
      for (const it of intents) {
        const permission = intentPermission(it.kind);
        if (!hasPermission(role, permission)) {
          denyPermission(permission, `bag.${it.kind}`, deviceId);
          return;
        }
      }

      // 2) validação estrita
      if (proposed.length > SLOT_COUNT) {
        say(`Cada suporte aceita no máximo ${SLOT_COUNT} bolsas (1 principal + 5 menores).`, 'error');
        return;
      }
      for (const it of intents) {
        if (it.kind === 'add') {
          const sub = validateText(it.bag.substance, 'a substância', { min: 2, max: 80 });
          const vol = validateNumber(it.bag.volumeMl, 'O volume', LIMITS.volumeMl.min, LIMITS.volumeMl.max, true);
          const dur = validateNumber(it.bag.durationMinutes, 'O tempo de descida', LIMITS.durationMinutes.min, LIMITS.durationMinutes.max, true);
          const bad = [sub, vol, dur].find((r) => !r.ok);
          if (bad && !bad.ok) return void say(bad.error, 'error');
          if (vol.ok && dur.ok) {
            const flow = validateFlow(vol.value, dur.value);
            if (!flow.ok) return void say(flow.error, 'error');
          }
        }
        if (it.kind === 'setDuration') {
          const dur = validateNumber(it.minutes, 'O tempo de descida', LIMITS.durationMinutes.min, LIMITS.durationMinutes.max, true);
          if (!dur.ok) return void say(dur.error, 'error');
          const flow = validateFlow(it.bag.volumeMl, it.minutes);
          if (!flow.ok) return void say(flow.error, 'error');
        }
      }

      // 3) comandos derivados
      const commands: CommandPayload[] = intents.flatMap((it): CommandPayload[] => {
        if (it.kind === 'setDuration') return [{ type: 'SET_DURATION', slot: it.slot, minutes: it.minutes }];
        if (it.kind === 'replace') return [{ type: 'TARE_CALIBRATE', slot: it.slot }];
        if (it.kind === 'activate') return [{ type: 'ACTIVATE_SLOT', slot: it.slot }];
        return [];
      });

      // 4) confirmação crítica (uma só por operação)
      const critical = commands.filter(isCriticalCommand);
      if (critical.length) {
        const ok = await confirmRef.current({
          title: 'Confirmar comando crítico',
          message: `${critical.map((c) => describeCommand(deviceId, c)).join('\n')}\n\nA ação será registrada na trilha de auditoria.`,
          confirmLabel: 'Confirmar e enviar',
          tone: 'danger',
        });
        if (!ok) {
          say('Operação cancelada.', 'info');
          void audit({ action: 'bag.operation', entity: 'bag', deviceId, entityId: deviceId, result: 'denied', after: { motivo: 'cancelado pelo operador' } });
          return;
        }
      }

      // 5) aplica (recalcula sobre o estado mais recente: a telemetria continua chegando)
      const latest = bagsRef.current[deviceId] ?? [];
      const addedIds = new Set(intents.filter((i) => i.kind === 'add').map((i) => i.bag.id));
      const applied = updater(latest).map((b) =>
        addedIds.has(b.id) ? { ...b, substance: sanitizeText(b.substance, 80), slotLabel: sanitizeText(b.slotLabel, 60) } : b
      );
      commitBags(deviceId, applied);
      persistBags(deviceId);
      hardwareBridge.syncDevice(deviceId, applied, dev.status !== 'offline');

      // 6) envia pelo commandGuard (idempotência + rate limit)
      const userId = authRef.current.getSession()?.userId ?? 'desconhecido';
      const results = await Promise.all(commands.map((c) => guard.execute(deviceId, c, { userId, confirm: async () => true })));
      const failure = results.find(isFailure);

      if (failure) {
        commitBags(deviceId, before);
        persistBags(deviceId);
        hardwareBridge.syncDevice(deviceId, before, dev.status !== 'offline');
        say(`${failureMessage(failure)} A alteração foi desfeita.`, 'error');
      }

      // 7) auditoria
      const result = failure ? 'failed' : 'success';
      intents.forEach((it) => void audit({ ...describeIntent(it, deviceId), result }));
    },
    [commitBags, denyPermission, persistBags]
  );

  const updateBags = useCallback(
    (deviceId: string, updater: (prev: BagSlot[]) => BagSlot[]) => {
      void runBagUpdate(deviceId, updater);
    },
    [runBagUpdate]
  );

  const toggleRunning = useCallback(() => {
    void (async () => {
      if (!hasPermission(authRef.current.role, 'infusion.control')) {
        denyPermission('infusion.control', 'infusion.toggle');
        return;
      }
      const next = !isRunningRef.current;
      const results = await broadcast({ type: next ? 'START_INFUSION' : 'PAUSE_INFUSION' });
      const failures = results.filter(isFailure);
      if (results.length > 0 && failures.length === results.length) {
        notifyRef.current(`${failureMessage(failures[0])} Estado da infusão não alterado.`, 'error');
        void audit({ action: next ? 'infusion.start' : 'infusion.pause', entity: 'command', result: 'failed' });
        return;
      }
      if (failures.length) notifyRef.current(`${failures.length} dispositivo(s) não confirmaram o comando.`, 'error');
      isRunningRef.current = next;
      setIsRunning(next);
      void audit({ action: next ? 'infusion.start' : 'infusion.pause', entity: 'command', before: { running: !next }, after: { running: next } });
    })();
  }, [broadcast, denyPermission]);

  const setAlertThreshold = useCallback(
    (value: number) => {
      if (!hasPermission(authRef.current.role, 'settings.thresholds')) {
        denyPermission('settings.thresholds', 'settings.thresholds');
        return;
      }
      const v = validateNumber(value, 'O limiar', LIMITS.lowLevelPercent.min, LIMITS.lowLevelPercent.max, true);
      if (!v.ok) return void notifyRef.current(v.error, 'error');
      const prev = settingsRef.current;
      if (prev.thresholds.lowLevelPercent === v.value) return;
      const next: SystemSettings = { ...prev, thresholds: { ...prev.thresholds, lowLevelPercent: v.value } };
      settingsRef.current = next;
      setSettings(next);
      void repositories.settings.save(next);
      void audit({ action: 'settings.thresholds', entity: 'settings', entityId: 'system', before: prev.thresholds, after: next.thresholds });
      if (thresholdTimer.current) clearTimeout(thresholdTimer.current);
      thresholdTimer.current = setTimeout(() => {
        void broadcast({ type: 'SET_ALERT_THRESHOLD', levelPercent: next.thresholds.lowLevelPercent, remainingMinutes: next.thresholds.lowRemainingMinutes });
      }, 800);
    },
    [broadcast, denyPermission]
  );

  const saveSettings = useCallback(
    async (next: SystemSettings): Promise<ActionResult> => {
      const prev = settingsRef.current;
      const role = authRef.current.role;
      const changed = {
        mode: prev.mode !== next.mode,
        broker: prev.broker.url !== next.broker.url || prev.broker.useJwtAsPassword !== next.broker.useJwtAsPassword,
        thresholds: prev.thresholds.lowLevelPercent !== next.thresholds.lowLevelPercent || prev.thresholds.lowRemainingMinutes !== next.thresholds.lowRemainingMinutes,
        calibration: prev.calibration.dropsPerMl !== next.calibration.dropsPerMl,
        unit: JSON.stringify(prev.unit) !== JSON.stringify(next.unit),
        security: prev.security.inactivityLockMinutes !== next.security.inactivityLockMinutes,
      };
      const required: [boolean, Permission][] = [
        [changed.mode, 'settings.mode'],
        [changed.broker, 'settings.broker'],
        [changed.thresholds, 'settings.thresholds'],
        [changed.calibration, 'settings.calibration'],
        [changed.unit, 'settings.unit'],
        [changed.security, 'settings.unit'],
      ];
      for (const [isChanged, permission] of required) {
        if (isChanged && !hasPermission(role, permission)) {
          return { ok: false, error: denyPermission(permission, 'settings.update', 'system') };
        }
      }
      if (!Object.values(changed).some(Boolean)) return { ok: true };

      if (changed.mode || changed.broker || changed.calibration) {
        const lines = [
          changed.mode ? `Modo: ${next.mode === 'hardware' ? 'Hardware real (Arduino)' : 'Simulação (mock)'}` : null,
          changed.broker ? `Broker: ${next.broker.url}` : null,
          changed.calibration ? `Fator de gotas: ${next.calibration.dropsPerMl} gotas/ml (enviado a todos os dispositivos)` : null,
        ].filter(Boolean);
        const ok = await confirmRef.current({
          title: 'Confirmar alteração de configuração crítica',
          message: `${lines.join('\n')}\n\nA central vai reconectar e a mudança será registrada na auditoria.`,
          confirmLabel: 'Aplicar',
          tone: 'danger',
        });
        if (!ok) return { ok: false, error: 'Alteração cancelada.' };
      }

      settingsRef.current = next;
      setSettings(next);
      await repositories.settings.save(next);
      void audit({ action: 'settings.update', entity: 'settings', entityId: 'system', before: prev, after: next });

      const sent: Promise<GuardResult[]>[] = [];
      if (changed.thresholds) sent.push(broadcast({ type: 'SET_ALERT_THRESHOLD', levelPercent: next.thresholds.lowLevelPercent, remainingMinutes: next.thresholds.lowRemainingMinutes }));
      if (changed.calibration) sent.push(broadcast({ type: 'SET_DROP_FACTOR', dropsPerMl: next.calibration.dropsPerMl }));
      const failed = (await Promise.all(sent)).flat().filter(isFailure);
      if (failed.length) notifyRef.current(`Configuração salva, mas ${failed.length} envio(s) ao hardware falharam: ${failureMessage(failed[0])}`, 'error');
      return { ok: true };
    },
    [broadcast, denyPermission]
  );

  // ------------------------------------------------------------------ cadastros
  const addDevice = useCallback(
    (incoming: Device) => {
      void (async () => {
        if (!hasPermission(authRef.current.role, 'devices.create')) return void denyPermission('devices.create', 'device.create', incoming.id);
        const code = validateDeviceCode(incoming.id);
        if (!code.ok) return void notifyRef.current(code.error, 'error');
        if (devicesRef.current.some((d) => d.id === code.value)) return void notifyRef.current(`O dispositivo ${code.value} já está cadastrado.`, 'error');
        const bed = validateBed(incoming.bed, false);
        const clean: Device = {
          ...incoming,
          id: code.value,
          bed: (bed.ok && bed.value) || 'Disponível',
          patient: sanitizeText(incoming.patient, 80) || 'Sem paciente',
          bag: sanitizeText(incoming.bag, 80),
          level: Math.max(0, Math.min(100, Number(incoming.level) || 0)),
          flow: Math.max(0, Number(incoming.flow) || 0),
          patientId: null,
        };
        try {
          await repositories.devices.create(clean);
          const bags = buildInitialBags(clean);
          commitBags(clean.id, bags);
          persistBags(clean.id);
          hardwareBridge.syncDevice(clean.id, bags, clean.status !== 'offline');
          void audit({ action: 'device.create', entity: 'device', entityId: clean.id, deviceId: clean.id, after: { bed: clean.bed, patient: clean.patient } });
          notifyRef.current(`Dispositivo ${clean.id} cadastrado.`, 'success');
        } catch {
          notifyRef.current('Não foi possível cadastrar o dispositivo.', 'error');
        }
      })();
    },
    [commitBags, denyPermission, persistBags]
  );

  const linkDevice = async (deviceId: string | null, patient: { id: string; name: string; bed: string | null }) => {
    if (!deviceId) return;
    await repositories.devices.update(deviceId, { patient: patient.name, bed: patient.bed ?? 'Disponível', patientId: patient.id });
  };

  const unlinkDevice = async (deviceId: string | null) => {
    if (!deviceId) return;
    await repositories.devices.update(deviceId, { patient: 'Sem paciente', bed: 'Disponível', patientId: null }).catch(() => undefined);
  };

  const checkPatientConflicts = (input: PatientInput, selfId: string | null): string | null => {
    const others = patientsRef.current.filter((p) => p.status === 'internado' && p.id !== selfId);
    if (input.deviceId) {
      if (!devicesRef.current.some((d) => d.id === input.deviceId)) return `Dispositivo ${input.deviceId} não encontrado.`;
      const owner = others.find((p) => p.deviceId === input.deviceId);
      if (owner) return `O dispositivo ${input.deviceId} já está vinculado a ${owner.name}.`;
    }
    if (input.bed) {
      const owner = others.find((p) => p.bed?.toLowerCase() === input.bed?.toLowerCase());
      if (owner) return `O ${input.bed} já está ocupado por ${owner.name}.`;
    }
    return null;
  };

  const createPatient = useCallback(
    async (input: PatientInput): Promise<ActionResult> => {
      if (!hasPermission(authRef.current.role, 'patients.write')) return { ok: false, error: denyPermission('patients.write', 'patient.create') };
      const conflict = checkPatientConflicts(input, null);
      if (conflict) return { ok: false, error: conflict };
      const nextNumber = patientsRef.current.reduce((max, p) => Math.max(max, Number(p.id.replace(/\D/g, '')) || 0), 0) + 1;
      const patient: Patient = {
        id: `PAT-${String(nextNumber).padStart(3, '0')}`,
        ...input,
        prescription: null,
        infusionHistory: [],
        admittedAt: new Date().toISOString(),
        status: 'internado',
      };
      try {
        await repositories.patients.create(patient);
        await linkDevice(patient.deviceId, patient);
        void audit({ action: 'patient.create', entity: 'patient', entityId: patient.id, deviceId: patient.deviceId, after: { name: patient.name, bed: patient.bed, deviceId: patient.deviceId } });
        return { ok: true };
      } catch {
        return { ok: false, error: 'Não foi possível cadastrar o paciente.' };
      }
    },
    [denyPermission]
  );

  const updatePatient = useCallback(
    async (id: string, input: PatientInput): Promise<ActionResult> => {
      if (!hasPermission(authRef.current.role, 'patients.write')) return { ok: false, error: denyPermission('patients.write', 'patient.update', id) };
      const current = patientsRef.current.find((p) => p.id === id);
      if (!current) return { ok: false, error: 'Paciente não encontrado.' };
      const conflict = checkPatientConflicts(input, id);
      if (conflict) return { ok: false, error: conflict };
      try {
        await repositories.patients.update(id, { ...input });
        if (current.deviceId && current.deviceId !== input.deviceId) await unlinkDevice(current.deviceId);
        await linkDevice(input.deviceId, { id, name: input.name, bed: input.bed });
        void audit({
          action: 'patient.update',
          entity: 'patient',
          entityId: id,
          deviceId: input.deviceId,
          before: { name: current.name, bed: current.bed, deviceId: current.deviceId, allergies: current.allergies, clinicalNotes: current.clinicalNotes },
          after: { name: input.name, bed: input.bed, deviceId: input.deviceId, allergies: input.allergies, clinicalNotes: input.clinicalNotes },
        });
        return { ok: true };
      } catch {
        return { ok: false, error: 'Não foi possível salvar o paciente.' };
      }
    },
    [denyPermission]
  );

  const prescribe = useCallback(
    async (id: string, p: { solution: string; volumeMl: number; durationMinutes: number }): Promise<ActionResult> => {
      if (!hasPermission(authRef.current.role, 'patients.prescribe')) return { ok: false, error: denyPermission('patients.prescribe', 'patient.prescribe', id) };
      const current = patientsRef.current.find((x) => x.id === id);
      if (!current) return { ok: false, error: 'Paciente não encontrado.' };
      const flow = validateFlow(p.volumeMl, p.durationMinutes);
      if (!flow.ok) return { ok: false, error: flow.error };
      const prescription: InfusionPrescription = {
        solution: sanitizeText(p.solution, 80),
        volumeMl: p.volumeMl,
        durationMinutes: p.durationMinutes,
        prescribedBy: authRef.current.session?.name ?? 'Desconhecido',
        prescribedAt: new Date().toISOString(),
      };
      await repositories.patients.update(id, { prescription });
      void audit({ action: 'patient.prescribe', entity: 'patient', entityId: id, deviceId: current.deviceId, before: current.prescription, after: prescription });
      return { ok: true };
    },
    [denyPermission]
  );

  const dischargePatient = useCallback(
    async (id: string): Promise<ActionResult> => {
      if (!hasPermission(authRef.current.role, 'patients.write')) return { ok: false, error: denyPermission('patients.write', 'patient.discharge', id) };
      const current = patientsRef.current.find((x) => x.id === id);
      if (!current) return { ok: false, error: 'Paciente não encontrado.' };
      const ok = await confirmRef.current({
        title: 'Registrar alta',
        message: `${current.name} será marcado(a) como alta e o dispositivo ${current.deviceId ?? ''} ficará disponível.`,
        confirmLabel: 'Registrar alta',
        tone: 'danger',
      });
      if (!ok) return { ok: false, error: 'Operação cancelada.' };
      await repositories.patients.update(id, { status: 'alta', deviceId: null, bed: null });
      await unlinkDevice(current.deviceId);
      void audit({ action: 'patient.discharge', entity: 'patient', entityId: id, deviceId: current.deviceId, before: { status: current.status, deviceId: current.deviceId }, after: { status: 'alta' } });
      return { ok: true };
    },
    [denyPermission]
  );

  const acknowledgeAlert = useCallback(
    async (id: string, note?: string): Promise<ActionResult> => {
      if (!hasPermission(authRef.current.role, 'alerts.acknowledge')) return { ok: false, error: denyPermission('alerts.acknowledge', 'alert.acknowledge', id) };
      const alert = alertsRef.current.find((a) => a.id === id);
      const s = authRef.current.getSession();
      if (!alert || !s) return { ok: false, error: 'Alerta não encontrado.' };
      if (alert.status !== 'active') return { ok: false, error: 'Este alerta já foi reconhecido ou resolvido.' };
      const acknowledgedAt = new Date().toISOString();
      await repositories.alerts.update(id, {
        status: 'acknowledged',
        acknowledgedAt,
        acknowledgedById: s.userId,
        acknowledgedByName: s.name,
        acknowledgedByRole: s.role,
        acknowledgeNote: note ? sanitizeText(note, 200) : undefined,
      });
      void audit({ action: 'alert.acknowledge', entity: 'alert', entityId: id, deviceId: alert.deviceId, before: { status: alert.status }, after: { status: 'acknowledged', acknowledgedAt, note: note ? sanitizeText(note, 200) : null } });
      return { ok: true };
    },
    [denyPermission]
  );

  // ------------------------------------------------------------------ KPIs
  const kpis = useMemo<KpiItem[]>(() => {
    const online = devices.filter((d) => d.status !== 'offline');
    const admitted = patients.filter((p) => p.status === 'internado');
    const monitored = admitted.filter((p) => p.deviceId && online.some((d) => d.id === p.deviceId)).length;
    const newToday = admitted.filter((p) => isSameDay(p.admittedAt, now)).length;
    const bagsInUse = online.reduce((n, d) => n + (bagsByDevice[d.id] ?? []).filter((b) => b.level > 0).length, 0);
    const critical = activeAlerts.filter((a) => a.severity === 'critical').length;
    const pad = (n: number) => String(n).padStart(2, '0');
    return [
      { id: 'devices', label: 'Dispositivos ativos', value: pad(online.length), hint: `de ${devices.length} dispositivos`, icon: 'cpu', tone: 'primary' },
      { id: 'patients', label: 'Pacientes monitorados', value: pad(monitored), hint: `${newToday} novos hoje`, icon: 'users', tone: 'primary' },
      { id: 'bags', label: 'Bolsas em uso', value: pad(bagsInUse), hint: `de ${devices.length * SLOT_COUNT} canais`, icon: 'droplet', tone: 'warning' },
      { id: 'alerts', label: 'Alertas ativos', value: pad(activeAlerts.length), hint: critical > 0 ? `${critical} requer atenção` : 'Nenhum crítico', icon: 'bell', tone: 'danger' },
    ];
  }, [devices, patients, bagsByDevice, activeAlerts, now]);

  return {
    ready,
    settings,
    connection,
    devices,
    bagsByDevice,
    patients,
    alerts,
    activeAlerts,
    kpis,
    isRunning,
    now,
    addDevice,
    updateBags,
    toggleRunning,
    setAlertThreshold,
    createPatient,
    updatePatient,
    prescribe,
    dischargePatient,
    acknowledgeAlert,
    saveSettings,
  };
}

function describeIntent(it: BagIntent, deviceId: string) {
  const base = { entity: 'bag' as const, deviceId, entityId: `${deviceId}::${it.bag.id}` };
  switch (it.kind) {
    case 'add':
      return { ...base, action: 'bag.add', after: { slot: it.bag.slotLabel, substance: it.bag.substance, volumeMl: it.bag.volumeMl, durationMinutes: it.bag.durationMinutes } };
    case 'delete':
      return { ...base, action: 'bag.delete', before: { slot: it.bag.slotLabel, substance: it.bag.substance, level: it.bag.level } };
    case 'setDuration':
      return { ...base, action: 'bag.setDuration', before: { durationMinutes: it.previousMinutes }, after: { durationMinutes: it.minutes, slot: it.slot } };
    case 'replace':
      return { ...base, action: 'bag.replace', before: { slot: it.bag.slotLabel }, after: { level: 100, slot: it.slot } };
    case 'activate':
      return { ...base, action: 'bag.release', after: { slot: it.slot, substance: it.bag.substance } };
  }
}
