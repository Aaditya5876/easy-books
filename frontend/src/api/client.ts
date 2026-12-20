import axios from 'axios';
import { clearPortalSession } from '@/lib/portalSession';

const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:3000',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

let isRefreshing = false;
let waitingQueue: Array<(ok: boolean) => void> = [];

function drainQueue(ok: boolean) {
  waitingQueue.forEach(cb => cb(ok));
  waitingQueue = [];
}

function redirectToLogin() {
  isRefreshing = false;
  waitingQueue = [];
  window.location.href = '/login';
}

apiClient.interceptors.response.use(
  res => res,
  async error => {
    const original = error.config;

    // GeoInfosys support: the session ended (time up, ended, or the client
    // turned access off) — the support-mode banner takes the user out.
    if (error.response?.status === 403 && error.response?.data?.code === 'SUPPORT_SESSION_REQUIRED') {
      window.dispatchEvent(new CustomEvent('support-session-required'));
      return Promise.reject(error);
    }
    if (error.response?.status !== 401) return Promise.reject(error);

    const url: string = original?.url || '';

    // Parent/student portal: its session can't be refreshed with the staff
    // refresh token — send the parent back to the portal login. (set-password
    // and bulk-set-access are staff routes and fall through.)
    if (url.includes('/portal/') && !/\/portal\/(login|set-password|bulk-set-access)/.test(url)) {
      clearPortalSession();
      window.location.href = '/portal/login';
      return Promise.reject(error);
    }

    // Auth endpoints: never try to refresh, just propagate the error.
    // AuthContext handles /auth/me failures by setting isAuthenticated=false.
    if (url.includes('/auth/')) {
      if (url.includes('/auth/refresh')) drainQueue(false);
      return Promise.reject(error);
    }

    // Already retried this request — don't retry again
    if (original?._retry) return Promise.reject(error);

    original._retry = true;

    // A refresh is already in progress — queue this request to retry when done
    if (isRefreshing) {
      return new Promise((resolve, reject) => {
        waitingQueue.push(ok => {
          if (ok) resolve(apiClient(original));
          else reject(error);
        });
      });
    }

    isRefreshing = true;
    try {
      await apiClient.post('/api/v1/auth/refresh');
      isRefreshing = false;
      drainQueue(true);
      return apiClient(original);
    } catch {
      drainQueue(false);
      redirectToLogin();
      return Promise.reject(error);
    }
  },
);

// Identical GETs fired while one is still in flight (header + page both
// loading /auth/me, a list loaded on mount and again by a tab handler) share
// the first request instead of each paying a round trip to the API.
const inflightGets = new Map<string, Promise<any>>();
const rawGet = apiClient.get.bind(apiClient);
apiClient.get = ((url: string, config?: any) => {
  const key = `${url}|${JSON.stringify(config?.params ?? null)}|${config?.responseType ?? ''}`;
  const pending = inflightGets.get(key);
  if (pending) return pending;
  const request = rawGet(url, config).finally(() => inflightGets.delete(key));
  inflightGets.set(key, request);
  return request;
}) as typeof apiClient.get;

// ── Writes: Idempotency-Key + double-submit merging ─────────────────────────
// Every POST/PUT/PATCH/DELETE carries an Idempotency-Key. The backend keeps
// the first response per key, so a retry of the same action can't create a
// second bill or payment. Forms that handle money pass their own key
// (`{ idempotencyKey }`, see useIdempotencyKey) so a retry after a network
// error reuses it; everything else gets a fresh key per request.
export function newIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

apiClient.interceptors.request.use((config: any) => {
  const method = String(config.method || 'get').toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    config.headers = config.headers || {};
    if (!config.headers['Idempotency-Key']) {
      config.headers['Idempotency-Key'] = config.idempotencyKey || newIdempotencyKey();
    }
  }
  return config;
});

// A double-click fires the same write twice before the first answers: share
// the first request instead of sending a second one. (Uploads are left alone.)
const inflightWrites = new Map<string, Promise<any>>();
for (const method of ['post', 'put', 'patch'] as const) {
  const raw = (apiClient as any)[method].bind(apiClient);
  (apiClient as any)[method] = (url: string, data?: any, config?: any) => {
    if (typeof FormData !== 'undefined' && data instanceof FormData) return raw(url, data, config);
    const sig = `${method}|${url}|${JSON.stringify(config?.params ?? null)}|${JSON.stringify(data ?? null)}`;
    const pending = inflightWrites.get(sig);
    if (pending) return pending;
    const request = raw(url, data, config).finally(() => inflightWrites.delete(sig));
    inflightWrites.set(sig, request);
    return request;
  };
}
const rawDelete = apiClient.delete.bind(apiClient);
apiClient.delete = ((url: string, config?: any) => {
  const sig = `delete|${url}|${JSON.stringify(config?.params ?? null)}|${JSON.stringify(config?.data ?? null)}`;
  const pending = inflightWrites.get(sig);
  if (pending) return pending;
  const request = rawDelete(url, config).finally(() => inflightWrites.delete(sig));
  inflightWrites.set(sig, request);
  return request;
}) as typeof apiClient.delete;

export default apiClient;
