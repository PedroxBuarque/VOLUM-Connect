/**
 * Sessão clínica: login (e-mail/matrícula + senha + perfil), JWT de acesso + refresh token com
 * rotação, renovação automática, expiração do plantão, bloqueio por inatividade e RBAC.
 * Os tokens ficam apenas em memória (recarregar a página exige novo login).
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import type { Role, UserSession } from '../types/domain';
import { setAuthInterceptors } from '../services/api/httpClient';
import { audit, setAuditActorProvider } from './auditLogger';
import { AuthError, createAuthProvider, type AuthProvider } from './authService';
import { hasPermission, ROLES, type Permission } from './rbac';
import { validateIdentifier, validatePassword } from './validators';

export type AuthStatus = 'signedOut' | 'signedIn' | 'locked';
export type LoginResult = { ok: true } | { ok: false; error: string; retryAfterSec?: number };

export interface AuthContextValue {
  status: AuthStatus;
  session: UserSession | null;
  role: Role | null;
  notice: string | null;
  can: (permission: Permission) => boolean;
  login: (input: { identifier: string; password: string; role: Role }) => Promise<LoginResult>;
  logout: (reason?: string) => Promise<void>;
  lock: () => void;
  unlock: (password: string) => Promise<LoginResult>;
  touch: () => void;
  setInactivityMinutes: (minutes: number) => void;
  getSession: () => UserSession | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 60_000;
const REFRESH_MARGIN_MS = 60_000;

interface AuthState {
  status: AuthStatus;
  session: UserSession | null;
}

export function AuthProvider({ children, provider }: { children: React.ReactNode; provider?: AuthProvider }) {
  const providerRef = useRef<AuthProvider>(provider ?? createAuthProvider());
  const [state, setState] = useState<AuthState>({ status: 'signedOut', session: null });
  const [notice, setNotice] = useState<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const lastActivity = useRef(Date.now());
  const inactivityMs = useRef(10 * 60_000);
  const attempts = useRef({ count: 0, until: 0 });

  const touch = useCallback(() => {
    lastActivity.current = Date.now();
  }, []);

  const setInactivityMinutes = useCallback((minutes: number) => {
    inactivityMs.current = Math.max(1, minutes) * 60_000;
  }, []);

  const getSession = useCallback(() => stateRef.current.session, []);

  const logout = useCallback(async (reason?: string) => {
    const current = stateRef.current.session;
    if (current) {
      await audit({
        action: reason ? 'session.expire' : 'session.logout',
        entity: 'session',
        entityId: current.userId,
        after: { reason: reason ?? 'logout manual' },
      });
      void providerRef.current.logout(current.refreshToken);
    }
    setState({ status: 'signedOut', session: null });
    setNotice(reason ?? null);
  }, []);

  const rateLimited = (): LoginResult | null => {
    const wait = attempts.current.until - Date.now();
    return wait > 0
      ? { ok: false, error: `Muitas tentativas. Aguarde ${Math.ceil(wait / 1000)} s.`, retryAfterSec: Math.ceil(wait / 1000) }
      : null;
  };

  const registerFailure = (): number => {
    attempts.current.count += 1;
    if (attempts.current.count >= MAX_ATTEMPTS) {
      attempts.current = { count: 0, until: Date.now() + LOCKOUT_MS };
      return Math.ceil(LOCKOUT_MS / 1000);
    }
    return 0;
  };

  const toSession = (
    user: { userId: string; name: string; email: string; matricula: string | null; role: Role },
    tokens: { accessToken: string; refreshToken: string; accessExpiresAt: number; refreshExpiresAt: number }
  ): UserSession => ({ ...user, ...tokens, issuedAt: Date.now() });

  const login = useCallback<AuthContextValue['login']>(async ({ identifier, password, role }) => {
    const blocked = rateLimited();
    if (blocked) return blocked;
    const id = validateIdentifier(identifier);
    if (!id.ok) return { ok: false, error: id.error };
    const pw = validatePassword(password);
    if (!pw.ok) return { ok: false, error: pw.error };
    if (!ROLES.includes(role)) return { ok: false, error: 'Selecione o perfil de acesso.' };

    try {
      const { user, tokens } = await providerRef.current.login({ identifier: id.value, password: pw.value, role });
      attempts.current = { count: 0, until: 0 };
      const session = toSession(user, tokens);
      lastActivity.current = Date.now();
      setNotice(null);
      setState({ status: 'signedIn', session });
      setAuditActorProvider(() => (stateRef.current.session ? actorOf(stateRef.current.session) : null));
      await audit({ action: 'session.login', entity: 'session', entityId: session.userId, actor: actorOf(session), after: { role } });
      return { ok: true };
    } catch (err) {
      const lockSec = err instanceof AuthError && err.code === 'INVALID_CREDENTIALS' ? registerFailure() : 0;
      await audit({
        action: 'session.login',
        entity: 'session',
        entityId: id.value,
        result: 'denied',
        actor: { userId: id.value, name: id.value, role: null },
        after: { role },
      });
      const msg = err instanceof AuthError ? err.message : 'Não foi possível autenticar agora.';
      return lockSec
        ? { ok: false, error: `${msg} Acesso bloqueado por ${lockSec} s.`, retryAfterSec: lockSec }
        : { ok: false, error: msg };
    }
  }, []);

  const lock = useCallback(() => {
    const s = stateRef.current;
    if (s.status !== 'signedIn' || !s.session) return;
    setState({ status: 'locked', session: s.session });
    void audit({ action: 'session.lock', entity: 'session', entityId: s.session.userId });
  }, []);

  const unlock = useCallback<AuthContextValue['unlock']>(async (password) => {
    const current = stateRef.current.session;
    if (!current) return { ok: false, error: 'Sessão inexistente.' };
    const blocked = rateLimited();
    if (blocked) return blocked;
    const pw = validatePassword(password);
    if (!pw.ok) return { ok: false, error: pw.error };
    try {
      const { tokens } = await providerRef.current.login({ identifier: current.email, password: pw.value, role: current.role });
      attempts.current = { count: 0, until: 0 };
      const session = { ...current, ...tokens };
      lastActivity.current = Date.now();
      setState({ status: 'signedIn', session });
      await audit({ action: 'session.unlock', entity: 'session', entityId: current.userId });
      return { ok: true };
    } catch (err) {
      const lockSec = registerFailure();
      await audit({ action: 'session.unlock', entity: 'session', entityId: current.userId, result: 'denied' });
      if (lockSec) {
        await logout('Sessão encerrada após tentativas de desbloqueio inválidas.');
        return { ok: false, error: 'Sessão encerrada por segurança.' };
      }
      return { ok: false, error: err instanceof AuthError ? 'Senha incorreta.' : 'Não foi possível validar a senha.' };
    }
  }, [logout]);

  const refreshNow = useCallback(async (): Promise<boolean> => {
    const current = stateRef.current.session;
    if (!current) return false;
    try {
      const tokens = await providerRef.current.refresh(current.refreshToken);
      setState((prev) => (prev.session ? { ...prev, session: { ...prev.session, ...tokens } } : prev));
      return true;
    } catch {
      await logout('Sessão expirada. Faça login novamente.');
      return false;
    }
  }, [logout]);

  // Interceptors HTTP + ator da auditoria
  useEffect(() => {
    setAuthInterceptors({ getAccessToken: () => stateRef.current.session?.accessToken ?? null, refresh: refreshNow });
  }, [refreshNow]);

  // Renovação automática do access token
  const accessExp = state.session?.accessExpiresAt;
  const refreshToken = state.session?.refreshToken;
  useEffect(() => {
    if (!accessExp || !refreshToken) return;
    const t = setTimeout(() => void refreshNow(), Math.max(1000, accessExp - Date.now() - REFRESH_MARGIN_MS));
    return () => clearTimeout(t);
  }, [accessExp, refreshToken, refreshNow]);

  // Fim do plantão (expiração absoluta do refresh token)
  const refreshExp = state.session?.refreshExpiresAt;
  useEffect(() => {
    if (!refreshExp) return;
    const t = setTimeout(() => void logout('Sessão expirada. Faça login novamente.'), Math.max(0, refreshExp - Date.now()));
    return () => clearTimeout(t);
  }, [refreshExp, logout]);

  // Bloqueio por inatividade
  useEffect(() => {
    if (state.status !== 'signedIn') return;
    const timer = setInterval(() => {
      if (Date.now() - lastActivity.current > inactivityMs.current) lock();
    }, 5000);
    return () => clearInterval(timer);
  }, [state.status, lock]);

  // Atividade do usuário no navegador
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
    let last = 0;
    const onActivity = () => {
      const t = Date.now();
      if (t - last > 1000) {
        last = t;
        lastActivity.current = t;
      }
    };
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, onActivity));
  }, []);

  const role = state.session?.role ?? null;
  const can = useCallback((permission: Permission) => hasPermission(role, permission), [role]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      session: state.session,
      role,
      notice,
      can,
      login,
      logout,
      lock,
      unlock,
      touch,
      setInactivityMinutes,
      getSession,
    }),
    [state, role, notice, can, login, logout, lock, unlock, touch, setInactivityMinutes, getSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function actorOf(s: UserSession) {
  return { userId: s.userId, name: s.name, role: s.role };
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de <AuthProvider>.');
  return ctx;
}
