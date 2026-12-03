import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useAuth } from '../security/authContext';
import { isDemoAuth } from '../security/authService';
import { ROLES, ROLE_LABEL } from '../security/rbac';
import { validateIdentifier, validatePassword } from '../security/validators';
import type { Role } from '../types/domain';
import { Button, Chip, Field } from '../components/ui';
import { colors, shadow, typography } from '../theme';

const ROLE_HINT: Record<Role, string> = {
  MEDICO: 'Prescreve e libera bolsas',
  ENFERMEIRO_CHEFE: 'Coordena a operação',
  TECNICO: 'Opera a infusão',
  ADMIN: 'Configura a central',
};

export default function LoginScreen({ mode }: { mode: 'login' | 'unlock' }) {
  const auth = useAuth();
  const unlocking = mode === 'unlock';

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role | null>(null);
  const [showPw, setShowPw] = useState(false);
  const [errors, setErrors] = useState<{ identifier?: string; password?: string; role?: string; form?: string }>({});
  const [loading, setLoading] = useState(false);
  const [lockedFor, setLockedFor] = useState(0);

  useEffect(() => {
    if (lockedFor <= 0) return;
    const t = setTimeout(() => setLockedFor((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [lockedFor]);

  const submit = async () => {
    if (loading || lockedFor > 0) return;
    const next: typeof errors = {};
    if (!unlocking) {
      const id = validateIdentifier(identifier);
      if (!id.ok) next.identifier = id.error;
      if (!role) next.role = 'Selecione o perfil de acesso.';
    }
    const pw = validatePassword(password);
    if (!pw.ok) next.password = pw.error;
    setErrors(next);
    if (Object.keys(next).length) return;

    setLoading(true);
    const result = unlocking ? await auth.unlock(password) : await auth.login({ identifier, password, role: role as Role });
    setLoading(false);
    if (!result.ok) {
      setErrors({ form: result.error });
      setPassword('');
      if (result.retryAfterSec) setLockedFor(result.retryAfterSec);
    }
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <Image source={require('../../assets/images/logo-volum.jpeg')} style={styles.logo} resizeMode="contain" />

        {unlocking ? (
          <>
            <View style={styles.lockIcon}>
              <Feather name="lock" size={22} color={colors.primary} />
            </View>
            <Text style={styles.title}>Sessão bloqueada</Text>
            <Text style={styles.subtitle}>
              Bloqueada por inatividade. Confirme a senha de {auth.session?.name ?? 'usuário'}
              {auth.role ? ` (${ROLE_LABEL[auth.role]})` : ''} para continuar.
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.title}>Acesso institucional</Text>
            <Text style={styles.subtitle}>Entre com seu e-mail ou matrícula e selecione o perfil de acesso.</Text>
            {auth.notice ? (
              <View style={styles.notice}>
                <Feather name="info" size={15} color={colors.warning} />
                <Text style={styles.noticeText}>{auth.notice}</Text>
              </View>
            ) : null}
          </>
        )}

        <View style={{ gap: 14 }}>
          {!unlocking ? (
            <Field
              label="E-mail institucional ou matrícula"
              value={identifier}
              onChangeText={setIdentifier}
              placeholder="ENF-10233 ou nome@hospital.org"
              error={errors.identifier}
              keyboardType="email-address"
              maxLength={254}
            />
          ) : null}

          <Field
            label="Senha"
            value={password}
            onChangeText={setPassword}
            secure={!showPw}
            error={errors.password}
            maxLength={128}
            right={
              <Pressable onPress={() => setShowPw((v) => !v)} accessibilityRole="button" accessibilityLabel={showPw ? 'Ocultar senha' : 'Mostrar senha'} hitSlop={8}>
                <Feather name={showPw ? 'eye-off' : 'eye'} size={18} color={colors.muted} />
              </Pressable>
            }
          />

          {!unlocking ? (
            <View style={{ gap: 8 }}>
              <Text style={styles.label}>Perfil de acesso</Text>
              <View style={styles.roles}>
                {ROLES.map((r) => (
                  <Chip key={r} label={ROLE_LABEL[r]} active={role === r} onPress={() => setRole(r)} />
                ))}
              </View>
              <Text style={styles.roleHint}>{role ? ROLE_HINT[role] : errors.role ?? 'Escolha o cargo com o qual vai atuar neste plantão.'}</Text>
            </View>
          ) : null}
        </View>

        {errors.form ? (
          <View style={styles.error}>
            <Feather name="alert-octagon" size={15} color={colors.danger} />
            <Text style={styles.errorText}>{errors.form}</Text>
          </View>
        ) : null}

        <Button
          label={lockedFor > 0 ? `Aguarde ${lockedFor} s` : unlocking ? 'Desbloquear' : 'Entrar'}
          icon={unlocking ? 'unlock' : 'log-in'}
          onPress={() => void submit()}
          loading={loading}
          disabled={lockedFor > 0}
        />
        {unlocking ? <Button label="Sair da conta" variant="ghost" icon="log-out" onPress={() => void auth.logout()} /> : null}

        {!unlocking && isDemoAuth() ? (
          <View style={styles.demo}>
            <Text style={styles.demoTitle}>Modo demonstração (sem servidor de autenticação)</Text>
            <Text style={styles.demoText}>Médica: MED-20417 · Volum@Med2026</Text>
            <Text style={styles.demoText}>Enf. Chefe / Técnico: ENF-10233 · Volum@Enf2026</Text>
            <Text style={styles.demoText}>Técnica: TEC-30871 · Volum@Tec2026</Text>
            <Text style={styles.demoText}>Admin: ADM-00001 · Volum@Adm2026</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.footer}>VOLUM Connect · acesso restrito a profissionais autorizados · todas as ações são auditadas</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  card: { width: '100%', maxWidth: 460, backgroundColor: colors.card, borderRadius: 12, padding: 28, gap: 16, ...shadow },
  logo: { width: '100%', height: 90 },
  lockIcon: { width: 46, height: 46, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  title: { fontFamily: typography.heading, fontSize: 24, fontWeight: '800', color: colors.navy, textAlign: 'center' },
  subtitle: { fontFamily: typography.body, fontSize: 14, color: colors.muted, textAlign: 'center', lineHeight: 20 },
  label: { fontFamily: typography.body, fontSize: 12, fontWeight: '700', color: colors.navy },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  roleHint: { fontFamily: typography.body, fontSize: 12, color: colors.muted },
  notice: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.warningSoft, borderRadius: 10, padding: 12 },
  noticeText: { flex: 1, fontFamily: typography.body, fontSize: 13, color: colors.navy, fontWeight: '600' },
  error: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.dangerSoft, borderRadius: 10, padding: 12 },
  errorText: { flex: 1, fontFamily: typography.body, fontSize: 13, color: colors.danger, fontWeight: '700' },
  demo: { backgroundColor: colors.primarySoft, borderRadius: 10, padding: 12, gap: 3 },
  demoTitle: { fontFamily: typography.body, fontSize: 12, fontWeight: '800', color: colors.primary, marginBottom: 2 },
  demoText: { fontFamily: typography.body, fontSize: 12, color: colors.navy },
  footer: { fontFamily: typography.body, fontSize: 12, color: colors.white, textAlign: 'center', fontWeight: '600' },
});
