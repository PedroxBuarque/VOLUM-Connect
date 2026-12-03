import type { Role } from '../types/domain';

export type Permission =
  | 'devices.create'
  | 'patients.write'
  | 'patients.prescribe'
  | 'infusion.control'
  | 'bags.add'
  | 'bags.replace'
  | 'bags.release'
  | 'bags.setDuration'
  | 'bags.delete'
  | 'alerts.acknowledge'
  | 'settings.view'
  | 'settings.thresholds'
  | 'settings.calibration'
  | 'settings.unit'
  | 'settings.broker'
  | 'settings.mode'
  | 'audit.view';

export const ROLES: readonly Role[] = ['MEDICO', 'ENFERMEIRO_CHEFE', 'TECNICO', 'ADMIN'];

export const ROLE_LABEL: Record<Role, string> = {
  MEDICO: 'Médico',
  ENFERMEIRO_CHEFE: 'Enfermeiro Chefe',
  TECNICO: 'Técnico',
  ADMIN: 'Administrador',
};

/** Matriz de permissões por cargo. Apenas Médico e Enfermeiro Chefe alteram tempo de descida e liberam bolsas. */
const MATRIX: Record<Role, readonly Permission[]> = {
  MEDICO: [
    'devices.create',
    'patients.write',
    'patients.prescribe',
    'infusion.control',
    'bags.add',
    'bags.replace',
    'bags.release',
    'bags.setDuration',
    'bags.delete',
    'alerts.acknowledge',
    'settings.view',
    'settings.thresholds',
    'audit.view',
  ],
  ENFERMEIRO_CHEFE: [
    'devices.create',
    'patients.write',
    'infusion.control',
    'bags.add',
    'bags.replace',
    'bags.release',
    'bags.setDuration',
    'bags.delete',
    'alerts.acknowledge',
    'settings.view',
    'settings.thresholds',
    'settings.calibration',
    'audit.view',
  ],
  TECNICO: [
    'devices.create',
    'patients.write',
    'infusion.control',
    'bags.add',
    'bags.replace',
    'alerts.acknowledge',
    'settings.view',
  ],
  ADMIN: [
    'devices.create',
    'settings.view',
    'settings.thresholds',
    'settings.calibration',
    'settings.unit',
    'settings.broker',
    'settings.mode',
    'audit.view',
  ],
};

export const PERMISSION_LABEL: Record<Permission, string> = {
  'devices.create': 'cadastrar dispositivos',
  'patients.write': 'cadastrar ou editar pacientes',
  'patients.prescribe': 'alterar a prescrição de infusão',
  'infusion.control': 'iniciar ou pausar a infusão',
  'bags.add': 'adicionar bolsas',
  'bags.replace': 'repor bolsas',
  'bags.release': 'liberar bolsas para descida',
  'bags.setDuration': 'alterar o tempo de descida',
  'bags.delete': 'excluir bolsas',
  'alerts.acknowledge': 'reconhecer alertas',
  'settings.view': 'ver configurações',
  'settings.thresholds': 'alterar limiares de alerta',
  'settings.calibration': 'alterar a calibração',
  'settings.unit': 'alterar dados da unidade',
  'settings.broker': 'alterar o broker MQTT',
  'settings.mode': 'alternar entre simulação e hardware real',
  'audit.view': 'consultar a trilha de auditoria',
};

export class PermissionError extends Error {
  readonly permission: Permission;
  constructor(permission: Permission, role: Role | null) {
    super(
      `Seu perfil${role ? ` (${ROLE_LABEL[role]})` : ''} não tem permissão para ${PERMISSION_LABEL[permission]}.`
    );
    this.name = 'PermissionError';
    this.permission = permission;
  }
}

export function permissionsOf(role: Role | null | undefined): readonly Permission[] {
  return role ? MATRIX[role] : [];
}

export function hasPermission(role: Role | null | undefined, permission: Permission): boolean {
  return permissionsOf(role).includes(permission);
}

export function assertPermission(role: Role | null | undefined, permission: Permission): void {
  if (!hasPermission(role, permission)) throw new PermissionError(permission, role ?? null);
}
