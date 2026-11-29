import { z } from 'zod';

const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message_key: z.string(),
    request_id: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

export class ApiError extends Error {
  readonly code: string;
  readonly messageKey: string;
  readonly requestId: string;
  readonly status: number;

  constructor(status: number, code: string, messageKey: string, requestId: string) {
    super(`${code}: ${messageKey}`);
    this.status = status;
    this.code = code;
    this.messageKey = messageKey;
    this.requestId = requestId;
  }
}

function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith('swasthsetu_csrf='));
  return match ? decodeURIComponent(match.split('=')[1] ?? '') : null;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function apiRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (MUTATING_METHODS.has(method)) {
    const csrf = readCsrfCookie();
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      method,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'errors.network', 'offline');
  }

  if (res.status === 401 && retryOn401 && path !== '/api/v1/auth/refresh') {
    const csrf = readCsrfCookie();
    const refreshRes = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: csrf ? { 'X-CSRF-Token': csrf } : {},
    }).catch(() => null);
    if (refreshRes && refreshRes.ok) {
      return apiRequest(path, schema, init, false);
    }
  }

  const rawText = await res.text();
  const parsedJson: unknown = rawText ? JSON.parse(rawText) : {};

  if (!res.ok) {
    const env = ErrorEnvelopeSchema.safeParse(parsedJson);
    if (env.success) {
      throw new ApiError(
        res.status,
        env.data.error.code,
        env.data.error.message_key,
        env.data.error.request_id,
      );
    }
    throw new ApiError(res.status, `HTTP_${res.status}`, 'errors.network', 'unknown');
  }

  return schema.parse(parsedJson);
}
