import type { AlertSeverity, BagSlot, Device, OperationMode } from '../types/domain';
import type { TelemetryMessage } from '../services/iot/arduinoProtocol';

export interface AlertCandidate {
  key: string;
  deviceId: string | null;
  patientName: string | null;
  title: string;
  detail: string;
  severity: AlertSeverity;
}

export interface AlertInputs {
  devices: Device[];
  bagsByDevice: Record<string, BagSlot[]>;
  telemetry: Record<string, TelemetryMessage>;
  mode: OperationMode;
  brokerConnected: boolean;
}

/** Calcula as condições de alerta vigentes. O ciclo de vida (criar/resolver) é feito pelo store. */
export function deriveAlertCandidates(inp: AlertInputs): AlertCandidate[] {
  if (inp.mode === 'hardware' && !inp.brokerConnected) {
    return [
      {
        key: 'broker-down',
        deviceId: null,
        patientName: null,
        title: 'Central sem conexão com o broker MQTT',
        detail: 'Verifique a rede e a URL do broker em Configurações.',
        severity: 'offline',
      },
    ];
  }

  const out: AlertCandidate[] = [];
  for (const dev of inp.devices) {
    const who = `${dev.id} • ${dev.patient}`;
    if (dev.status === 'offline') {
      out.push({ key: `device-offline:${dev.id}`, deviceId: dev.id, patientName: dev.patient, title: 'Dispositivo desconectado', detail: who, severity: 'offline' });
      continue;
    }

    for (const bag of inp.bagsByDevice[dev.id] ?? []) {
      if (bag.status !== 'low' && bag.status !== 'empty') continue;
      const empty = bag.status === 'empty';
      out.push({
        key: `${empty ? 'bag-empty' : 'bag-low'}:${dev.id}:${bag.id}`,
        deviceId: dev.id,
        patientName: dev.patient,
        title: empty ? 'Bolsa finalizada (0%)' : `Nível de bolsa baixo (${bag.level}%)`,
        detail: `${dev.patient} (${dev.bed}) • ${bag.slotLabel}: ${bag.substance}`,
        severity: empty ? 'critical' : 'warning',
      });
    }

    const t = inp.telemetry[dev.id];
    if (!t) continue;
    if (t.valve === 'fault') {
      out.push({ key: `valve-fault:${dev.id}`, deviceId: dev.id, patientName: dev.patient, title: 'Falha na válvula de fluxo', detail: who, severity: 'critical' });
    }
    if (t.batteryPercent <= 20) {
      out.push({ key: `battery-low:${dev.id}`, deviceId: dev.id, patientName: dev.patient, title: `Bateria baixa (${t.batteryPercent}%)`, detail: who, severity: 'warning' });
    }
    if (t.rssiDbm <= -85) {
      out.push({ key: `signal-weak:${dev.id}`, deviceId: dev.id, patientName: dev.patient, title: `Sinal Wi-Fi fraco (${t.rssiDbm} dBm)`, detail: who, severity: 'warning' });
    }
  }
  return out;
}
