/**
 * Emissão/validação de JWT (HS256) e provedores de autenticação.
 *
 *  - ApiAuthProvider   : usado quando EXPO_PUBLIC_API_URL está definida (backend real).
 *  - LocalAuthProvider : MODO DEMONSTRAÇÃO, sem backend. Assina os tokens no próprio app,
 *                        o que só serve para desenvolvimento. Em produção a assinatura e a
 *                        verificação de senha (argon2/bcrypt) devem ocorrer no servidor.
 */
import type { Role } from '../types/domain';
import { ApiError, http, isApiConfigured } from '../services/api/httpClient';
import {
  base64urlDecode,
  base64urlEncode,
  hmacSha256,
  randomHex,
  sha256Hex,
  timingSafeEqual,
  utf8Bytes,
  utf8String,
} from './hash';
import { ROLES } from './rbac';

export interface JwtPayload {
  sub: string;
  name?: string;
  role?: Role;
  iat: number; // segundos
  exp: number; // segundos
  jti?: string;
}

const encodeJson = (v: unknown) => base64urlEncode(utf8Bytes(JSON.stringify(v)));

export function signJwt(payload: JwtPayload, secret: string): string {
  const head = encodeJson({ alg: 'HS256', typ: 'JWT' });
  const body = encodeJson(payload);
  const sig = base64urlEncode(hmacSha256(utf8Bytes(secret), utf8Bytes(`${head}.${body}`)));
  return `${head}.${body}.${sig}`;
}

/** Decodifica sem verificar assinatura (use apenas para ler `exp` de tokens emitidos pelo servidor). */
export function decodeJwt(token: string): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const bytes = base64urlDecode(parts[1]);
  if (!bytes) return null;
  try {
    const p = JSON.parse(utf8String(bytes)) as JwtPayload;
    return typeof p.sub === 'string' && typeof p.exp === 'number' ? p : null;
  } catch {
    return null;
  }
}

export function verifyJwt(token: string, secret: string, nowMs = Date.now()): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const expected = base64urlEncode(hmacSha256(utf8Bytes(secret), utf8Bytes(`${parts[0]}.${parts[1]}`)));
  if (!timingSafeEqual(expected, parts[2])) return null;
  const payload = decodeJwt(token);
  if (!payload || payload.exp * 1000 <= nowMs) return null;
  return payload;
}

export interface AuthUser {
  userId: string;
  name: string;
  email: string;
  matricula: string | null;
  role: Role;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
}

export type AuthErrorCode = 'INVALID_CREDENTIALS' | 'EXPIRED' | 'NETWORK' | 'UNKNOWN';

export class AuthError extends Error {
  readonly code: AuthErrorCode;
  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

export interface AuthProvider {
  login(input: { identifier: string; password: string; role: Role }): Promise<{ user: AuthUser; tokens: AuthTokens }>;
  refresh(refreshToken: string): Promise<AuthTokens>;
  logout(refreshToken: string): Promise<void>;
}

export const ACCESS_TTL_MS = 15 * 60 * 1000;
export const REFRESH_TTL_MS = 8 * 60 * 60 * 1000; // um plantão

// ---------------- Demonstração (sem backend) ----------------
interface DemoUser {
  id: string;
  name: string;
  email: string;
  matricula: string;
  roles: Role[];
  salt: string;
  passwordHash: string; // sha256(`${salt}:${senha}`)
}

const DEMO_USERS: DemoUser[] = [
  {
    id: 'usr-med-01',
    name: 'Dra. Helena Duarte',
    email: 'helena.duarte@hospitalcentral.org',
    matricula: 'MED-20417',
    roles: ['MEDICO'],
    salt: 'k3Qz9a',
    passwordHash: '5d6e5ac88a6ccdc1909c52ed0734387999b08501334cdae18bea5b6287d74d03',
  },
  {
    id: 'usr-enf-01',
    name: 'Enf. Marcos Ribeiro',
    email: 'marcos.ribeiro@hospitalcentral.org',
    matricula: 'ENF-10233',
    roles: ['ENFERMEIRO_CHEFE', 'TECNICO'],
    salt: 'p8Lm2x',
    passwordHash: 'ebe2d65492ec723ecc37cf9ca51e4370896d65b1934906c155e0810d50f4f3fc',
  },
  {
    id: 'usr-tec-01',
    name: 'Téc. Paula Nogueira',
    email: 'paula.nogueira@hospitalcentral.org',
    matricula: 'TEC-30871',
    roles: ['TECNICO'],
    salt: 'w5Rt7n',
    passwordHash: 'a39f01f91133007d94edfabf4224c6757c0c0d6511dfb01ff680d3b658d924b0',
  },
  {
    id: 'usr-adm-01',
    name: 'Admin TI Central',
    email: 'admin@hospitalcentral.org',
    matricula: 'ADM-00001',
    roles: ['ADMIN'],
    salt: 'z1Yb4c',
    passwordHash: 'a87ee78a6f793012ef7038cf520166ec01fa8fe57cdc5799d5e9f6cbaf5cf69d',
  },
];

const DEMO_JWT_SECRET = 'volum-demo-only-secret-NAO-USAR-EM-PRODUCAO';
const GENERIC_FAIL = 'Credenciais ou perfil de acesso inválidos.';

export class LocalAuthProvider implements AuthProvider {
  private refreshStore = new Map<string, { userId: string; role: Role; expiresAt: number }>();

  private issue(user: DemoUser, role: Role, now: number): AuthTokens {
    const accessExpiresAt = now + ACCESS_TTL_MS;
    const refreshExpiresAt = now + REFRESH_TTL_MS;
    const accessToken = signJwt(
      {
        sub: user.id,
        name: user.name,
        role,
        iat: Math.floor(now / 1000),
        exp: Math.floor(accessExpiresAt / 1000),
        jti: randomHex(8),
      },
      DEMO_JWT_SECRET
    );
    const refreshToken = randomHex(32);
    this.refreshStore.set(refreshToken, { userId: user.id, role, expiresAt: refreshExpiresAt });
    return { accessToken, refreshToken, accessExpiresAt, refreshExpiresAt };
  }

  async login(input: { identifier: string; password: string; role: Role }) {
    await new Promise((r) => setTimeout(r, 350)); // reduz enumeração por tempo de resposta
    const id = input.identifier.trim().toLowerCase();
    const user = DEMO_USERS.find((u) => u.email === id || u.matricula.toLowerCase() === id);
    const hash = sha256Hex(`${user?.salt ?? 'x'}:${input.password}`);
    const passOk = user ? timingSafeEqual(hash, user.passwordHash) : false;
    if (!user || !passOk || !ROLES.includes(input.role) || !user.roles.includes(input.role)) {
      throw new AuthError('INVALID_CREDENTIALS', GENERIC_FAIL);
    }
    return {
      user: { userId: user.id, name: user.name, email: user.email, matricula: user.matricula, role: input.role },
      tokens: this.issue(user, input.role, Date.now()),
    };
  }

  async refresh(refreshToken: string): Promise<AuthTokens> {
    const entry = this.refreshStore.get(refreshToken);
    this.refreshStore.delete(refreshToken); // rotação: o token antigo morre
    const user = entry ? DEMO_USERS.find((u) => u.id === entry.userId) : undefined;
    if (!entry || !user || entry.expiresAt <= Date.now()) {
      throw new AuthError('EXPIRED', 'Sessão expirada. Faça login novamente.');
    }
    const tokens = this.issue(user, entry.role, Date.now());
    // O refresh token rotacionado mantém a expiração absoluta do plantão.
    this.refreshStore.set(tokens.refreshToken, { userId: user.id, role: entry.role, expiresAt: entry.expiresAt });
    return { ...tokens, refreshExpiresAt: entry.expiresAt };
  }

  async logout(refreshToken: string): Promise<void> {
    this.refreshStore.delete(refreshToken);
  }
}

// ---------------- Backend real ----------------
interface ApiLoginResponse {
  accessToken: string;
  refreshToken: string;
  refreshExpiresIn?: number; // segundos
  user: { id: string; name: string; email: string; matricula?: string | null; role: Role };
}

function tokensFromApi(accessToken: string, refreshToken: string, refreshExpiresIn?: number): AuthTokens {
  const payload = decodeJwt(accessToken);
  const now = Date.now();
  return {
    accessToken,
    refreshToken,
    accessExpiresAt: payload ? payload.exp * 1000 : now + ACCESS_TTL_MS,
    refreshExpiresAt: now + (refreshExpiresIn ? refreshExpiresIn * 1000 : REFRESH_TTL_MS),
  };
}

function mapApiError(err: unknown): AuthError {
  if (err instanceof ApiError) {
    if (err.status === 401 || err.status === 403) return new AuthError('INVALID_CREDENTIALS', GENERIC_FAIL);
    if (err.code === 'NETWORK' || err.code === 'TIMEOUT') return new AuthError('NETWORK', 'Sem conexão com o servidor de autenticação.');
  }
  return new AuthError('UNKNOWN', 'Não foi possível autenticar agora. Tente novamente.');
}

export class ApiAuthProvider implements AuthProvider {
  async login(input: { identifier: string; password: string; role: Role }) {
    try {
      const res = await http.post<ApiLoginResponse>('/auth/login', input, { skipAuth: true });
      return {
        user: {
          userId: res.user.id,
          name: res.user.name,
          email: res.user.email,
          matricula: res.user.matricula ?? null,
          role: res.user.role,
        },
        tokens: tokensFromApi(res.accessToken, res.refreshToken, res.refreshExpiresIn),
      };
    } catch (e) {
      throw mapApiError(e);
    }
  }

  async refresh(refreshToken: string): Promise<AuthTokens> {
    try {
      const res = await http.post<Omit<ApiLoginResponse, 'user'>>('/auth/refresh', { refreshToken }, { skipAuth: true });
      return tokensFromApi(res.accessToken, res.refreshToken, res.refreshExpiresIn);
    } catch (e) {
      const err = mapApiError(e);
      throw err.code === 'INVALID_CREDENTIALS' ? new AuthError('EXPIRED', 'Sessão expirada. Faça login novamente.') : err;
    }
  }

  async logout(refreshToken: string): Promise<void> {
    try {
      await http.post('/auth/logout', { refreshToken }, { skipAuth: true, retries: 0 });
    } catch {
      /* o logout local acontece de qualquer forma */
    }
  }
}

export const isDemoAuth = () => !isApiConfigured();
export const createAuthProvider = (): AuthProvider => (isApiConfigured() ? new ApiAuthProvider() : new LocalAuthProvider());
