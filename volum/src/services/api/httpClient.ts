/**
 * Cliente HTTP centralizado. Base URL via EXPO_PUBLIC_API_URL.
 * - Authorization: Bearer <accessToken> (interceptor)
 * - 401 -> tenta renovar o token UMA vez e repete a requisição
 * - Retry com backoff para falhas de rede / 502 / 503 / 504 (somente métodos idempotentes)
 * - Erros padronizados em ApiError
 */
export const API_URL: string = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '');

export const isApiConfigured = () => API_URL.length > 0;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type TokenProvider = () => string | null;
type Refresher = () => Promise<boolean>;

let tokenProvider: TokenProvider = () => null;
let refresher: Refresher | null = null;

export function setAuthInterceptors(opts: { getAccessToken: TokenProvider; refresh?: Refresher }) {
  tokenProvider = opts.getAccessToken;
  refresher = opts.refresh ?? null;
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
  skipAuth?: boolean;
}

const IDEMPOTENT = new Set(['GET', 'PUT', 'DELETE', 'HEAD']);
const RETRYABLE_STATUS = new Set([502, 503, 504]);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const base = `${API_URL}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return base;
  const qs = Object.entries(query)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return qs ? `${base}?${qs}` : base;
}

async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toApiError(status: number, body: unknown): ApiError {
  const rec = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const code = typeof rec.code === 'string' ? rec.code : `HTTP_${status}`;
  const message =
    typeof rec.message === 'string'
      ? rec.message
      : status === 401
      ? 'Sessão inválida ou expirada.'
      : status === 403
      ? 'Você não tem permissão para esta operação.'
      : status >= 500
      ? 'O servidor não conseguiu processar a requisição.'
      : 'Requisição inválida.';
  return new ApiError(status, code, message, rec.details);
}

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  if (!isApiConfigured()) {
    throw new ApiError(0, 'API_NOT_CONFIGURED', 'EXPO_PUBLIC_API_URL não está configurada.');
  }
  const verb = method.toUpperCase();
  const maxRetries = opts.retries ?? (IDEMPOTENT.has(verb) ? 2 : 0);
  let refreshed = false;

  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10000);
    opts.signal?.addEventListener('abort', () => controller.abort());
    try {
      const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      const token = opts.skipAuth ? null : tokenProvider();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(buildUrl(path, opts.query), {
        method: verb,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });

      if (res.status === 401 && !opts.skipAuth && refresher && !refreshed) {
        refreshed = true;
        if (await refresher()) continue;
      }
      if (RETRYABLE_STATUS.has(res.status) && attempt < maxRetries) {
        await sleep(300 * 2 ** attempt);
        continue;
      }
      const body = await parseBody(res);
      if (!res.ok) throw toApiError(res.status, body);
      return body as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (attempt < maxRetries && !opts.signal?.aborted) {
        await sleep(300 * 2 ** attempt);
        continue;
      }
      const aborted = (err as { name?: string })?.name === 'AbortError';
      throw new ApiError(0, aborted ? 'TIMEOUT' : 'NETWORK', aborted ? 'Tempo de resposta esgotado.' : 'Sem conexão com o servidor.');
    } finally {
      clearTimeout(timer);
    }
  }
}

export const http = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('POST', path, { ...opts, body }),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PUT', path, { ...opts, body }),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PATCH', path, { ...opts, body }),
  delete: <T>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, opts),
};
