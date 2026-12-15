import type {
  AnswerRequest,
  AnswerResponse,
  ErrorResponse,
  RevealRequest,
  RevealResponse,
  StartRequest,
  StartResponse,
  TodayResponse,
} from '../../server/protocol';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
  /** Network trouble or a server hiccup: worth retrying. */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

export interface Api {
  today(date?: string): Promise<TodayResponse>;
  start(req: StartRequest): Promise<StartResponse>;
  answer(req: AnswerRequest): Promise<AnswerResponse>;
  reveal(req: RevealRequest): Promise<RevealResponse>;
}

const TIMEOUT_MS = 8_000;

async function request<T>(path: string, init?: RequestInit, attempts = 1): Promise<T> {
  let last: ApiError | null = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(path, {
        ...init,
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      });
      const body = (await res.json().catch(() => null)) as T | ErrorResponse | null;
      if (!res.ok) {
        const err = (body as ErrorResponse | null)?.error;
        throw new ApiError(err?.code ?? 'http_error', err?.message ?? `The server answered ${res.status}.`, res.status);
      }
      if (body === null) throw new ApiError('bad_response', 'The server sent something unreadable.', 502);
      return body as T;
    } catch (e) {
      last = e instanceof ApiError ? e : new ApiError('network', 'Connection trouble. Check your signal and try again.', 0);
      if (!last.retryable) throw last;
      if (attempt + 1 < attempts) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw last!;
}

const post = <T>(path: string, body: unknown, attempts = 1) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body) }, attempts);

export const httpApi: Api = {
  today: (date) => request<TodayResponse>(`/api/today${date ? `?date=${encodeURIComponent(date)}` : ''}`, undefined, 3),
  start: (req) => post<StartResponse>('/api/start', req, 2),
  // Answers aren't retried automatically: a retry could land after the clock.
  answer: (req) => post<AnswerResponse>('/api/answer', req, 1),
  reveal: (req) => post<RevealResponse>('/api/reveal', req, 3),
};
