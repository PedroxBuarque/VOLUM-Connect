import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable, useWindowDimensions } from 'react-native';
import { Feather } from '@expo/vector-icons';

import Sidebar from '../components/Sidebar';
import Header from '../components/Header';
import KpiCard from '../components/KpiCard';
import DeviceListItem, { COLS } from '../components/DeviceListItem';
import AlertCardItem from '../components/AlertCardItem';
import { useConfirmDialog, useToast } from '../components/feedback';
import DevicesScreen from './DevicesScreen';
import BagsScreen from './BagsScreen';
import PatientsScreen from './PatientsScreen';
import AlertsScreen from './AlertsScreen';
import SettingsScreen from './SettingsScreen';
import { useAuth } from '../security/authContext';
import { ROLE_LABEL } from '../security/rbac';
import { useVolumData } from '../state/useVolumData';
import { formatRelative } from '../utils/time';
import { colors, shadow, typography } from '../theme';

function formatToday() {
  const s = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export default function Dashboard() {
  const { width } = useWindowDimensions();
  const isWide = width >= 1100;

  const auth = useAuth();
  const { confirm, dialog } = useConfirmDialog();
  const { notify, toast } = useToast();
  const data = useVolumData({ auth, confirm, notify });

  const [menu, setMenu] = useState('overview');
  const [search, setSearch] = useState('');
  const [selectedDeviceId, setSelectedDeviceId] = useState('');

  useEffect(() => {
    if (!selectedDeviceId && data.devices[0]) setSelectedDeviceId(data.devices[0].id);
  }, [data.devices, selectedDeviceId]);

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.devices;
    return data.devices.filter(
      (d) =>
        d.id.toLowerCase().includes(q) ||
        d.patient.toLowerCase().includes(q) ||
        d.bed.toLowerCase().includes(q)
    );
  }, [search, data.devices]);

  // Alertas ativos no formato do AlertCardItem
  const overviewAlerts = useMemo(
    () =>
      data.activeAlerts.map((a) => ({
        id: a.id,
        title: a.title,
        detail: a.detail,
        time: formatRelative(a.createdAt, data.now),
        severity: a.severity,
      })),
    [data.activeAlerts, data.now]
  );

  const quickAcknowledge = async (id: string) => {
    const res = await data.acknowledgeAlert(id);
    if (!res.ok) notify(res.error, 'error');
  };

  const openDeviceBags = (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    setMenu('bags');
  };

  const { unit } = data.settings;

  const renderContent = () => {
    if (!data.ready) {
      return <Text style={styles.loading}>Carregando dados da unidade…</Text>;
    }

    if (menu === 'patients') {
      return (
        <PatientsScreen
          patients={data.patients}
          devices={data.devices}
          searchQuery={search}
          now={data.now}
          canWrite={auth.can('patients.write')}
          canPrescribe={auth.can('patients.prescribe')}
          onCreate={data.createPatient}
          onUpdate={data.updatePatient}
          onPrescribe={data.prescribe}
          onDischarge={data.dischargePatient}
          onOpenBags={openDeviceBags}
          onNotify={notify}
        />
      );
    }

    if (menu === 'devices') {
      return (
        <DevicesScreen
          devices={data.devices}
          onAddDevice={data.addDevice}
          searchQuery={search}
          onSelectDevice={(device) => openDeviceBags(device.id)}
        />
      );
    }

    if (menu === 'bags') {
      return (
        <BagsScreen
          devices={data.devices}
          selectedDeviceId={selectedDeviceId || data.devices[0]?.id}
          onSelectDeviceId={setSelectedDeviceId}
          bagsByDevice={data.bagsByDevice}
          onUpdateBags={data.updateBags}
          isRunning={data.isRunning}
          onToggleRunning={data.toggleRunning}
          alertThreshold={data.settings.thresholds.lowLevelPercent}
          onChangeAlertThreshold={data.setAlertThreshold}
        />
      );
    }

    if (menu === 'alerts') {
      return (
        <AlertsScreen
          alerts={data.alerts}
          searchQuery={search}
          now={data.now}
          canAcknowledge={auth.can('alerts.acknowledge')}
          currentUserName={auth.session?.name ?? '—'}
          onAcknowledge={data.acknowledgeAlert}
          onNotify={notify}
        />
      );
    }

    if (menu === 'settings') {
      return (
        <SettingsScreen
          settings={data.settings}
          connection={data.connection}
          can={auth.can}
          onSave={data.saveSettings}
          onNotify={notify}
        />
      );
    }

    return (
      <>
        <Text style={styles.date}>{formatToday()}</Text>
        <Text style={styles.title}>Visão geral</Text>
        <Text style={styles.subtitle}>
          Acompanhe a operação dos seus dispositivos em tempo real.
        </Text>

        {/* KPIs */}
        <View style={styles.kpiRow}>
          {data.kpis.map((k) => (
            <KpiCard
              key={k.id}
              label={k.label}
              value={k.value}
              hint={k.hint}
              icon={k.icon}
              tone={k.tone}
            />
          ))}
        </View>

        {/* Grid principal */}
        <View style={[styles.grid, !isWide && { flexDirection: 'column' }]}>
          <View style={[styles.panel, isWide ? { flex: 2 } : { width: '100%' }]}>
            <View style={styles.panelHeader}>
              <Text style={styles.panelTitle}>Dispositivos em operação</Text>
              <Text style={styles.panelSub}>{filteredDevices.length} exibidos</Text>
            </View>

            <View style={styles.tableHead}>
              <Text style={[styles.th, { flex: COLS.device }]}>Dispositivo / Paciente</Text>
              <Text style={[styles.th, { flex: COLS.level }]}>Nível da bolsa</Text>
              <Text style={[styles.th, { flex: COLS.flow }]}>Fluxo</Text>
              <Text style={[styles.th, { flex: COLS.status }]}>Status</Text>
            </View>

            {filteredDevices.length === 0 ? (
              <Text style={styles.empty}>Nenhum dispositivo encontrado.</Text>
            ) : (
              filteredDevices.map((d) => (
                <Pressable key={d.id} onPress={() => openDeviceBags(d.id)}>
                  <DeviceListItem device={d} />
                </Pressable>
              ))
            )}
          </View>

          <View style={[styles.panel, isWide ? { flex: 1 } : { width: '100%' }]}>
            <View style={styles.panelHeader}>
              <Text style={styles.panelTitle}>Alertas recentes</Text>
              <Text style={styles.panelSub}>{overviewAlerts.length} ativos</Text>
            </View>

            {overviewAlerts.length === 0 ? (
              <View style={styles.emptyAlerts}>
                <Feather name="check-circle" size={28} color={colors.primary} />
                <Text style={styles.emptyAlertsText}>Nenhum alerta pendente</Text>
              </View>
            ) : (
              overviewAlerts.map((a) => (
                <AlertCardItem key={a.id} alert={a} onDismiss={(id) => void quickAcknowledge(id)} />
              ))
            )}
          </View>
        </View>
      </>
    );
  };

  return (
    <View style={styles.root}>
      <Sidebar
        active={menu}
        onSelect={setMenu}
        alertCount={data.activeAlerts.length}
        connection={data.connection}
      />

      <ScrollView style={styles.main} contentContainerStyle={styles.mainContent}>
        <Header
          search={search}
          onChangeSearch={setSearch}
          unit={unit.hospitalName}
          unitSub={unit.unitName}
          initials={unit.initials}
          userName={auth.session?.name}
          roleLabel={auth.role ? ROLE_LABEL[auth.role] : undefined}
          onLock={auth.lock}
          onLogout={() => void auth.logout()}
        />
        {renderContent()}
      </ScrollView>

      {toast}
      {dialog}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
  main: { flex: 1, backgroundColor: colors.bg },
  mainContent: { padding: 32, paddingBottom: 48 },
  loading: {
    fontFamily: typography.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.white,
    paddingVertical: 40,
    textAlign: 'center',
  },
  date: {
    fontFamily: typography.body,
    fontSize: 13,
    color: colors.white,
    fontWeight: '600',
  },
  title: {
    fontFamily: typography.heading,
    fontSize: 30,
    fontWeight: '800',
    color: colors.navy,
    marginTop: 4,
  },
  subtitle: {
    fontFamily: typography.body,
    fontSize: 14,
    fontWeight: '600',
    color: colors.white,
    marginTop: 4,
    marginBottom: 24,
  },

  kpiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 20 },

  grid: { flexDirection: 'row', gap: 20, alignItems: 'flex-start' },
  panel: { backgroundColor: colors.card, borderRadius: 12, padding: 20, ...shadow },
  panelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  panelTitle: {
    fontFamily: typography.heading,
    fontSize: 16,
    fontWeight: '700',
    color: colors.navy,
  },
  panelSub: {
    fontFamily: typography.body,
    fontSize: 12,
    color: colors.muted,
    fontWeight: '600',
  },

  tableHead: {
    flexDirection: 'row',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  th: {
    fontFamily: typography.body,
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  empty: { textAlign: 'center', color: colors.muted, paddingVertical: 32 },

  emptyAlerts: { alignItems: 'center', gap: 10, paddingVertical: 36 },
  emptyAlertsText: {
    fontFamily: typography.body,
    fontSize: 13,
    color: colors.muted,
    fontWeight: '600',
  },
});
