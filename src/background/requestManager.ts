/// <reference types="chrome" />

// Request manager with chrome.storage.session persistence for MV3 service worker resilience.
// Pending requests survive service worker restarts but still expire after their timeout.

export type PendingRequest = {
  id: number;
  origin: string;
  method: string;
  params?: any;
  createdAt: number;
  timeoutMs: number;
  resolve?: (result: any) => void;
  reject?: (error: any) => void;
  timer?: number;
};

/** Serializable subset that can be persisted */
type SerializableRequest = Pick<PendingRequest, 'id' | 'origin' | 'method' | 'params' | 'createdAt' | 'timeoutMs'>;

let nextId = 1;
const pending = new Map<number, PendingRequest>();

/** Persist serializable request metadata to chrome.storage.session (best-effort). */
async function persistToSession(): Promise<void> {
  try {
    if (typeof chrome === 'undefined' || !chrome?.storage?.session) return;
    const serializable: SerializableRequest[] = Array.from(pending.values()).map(
      ({ id, origin, method, params, createdAt, timeoutMs }) => ({ id, origin, method, params, createdAt, timeoutMs })
    );
    await chrome.storage.session.set({ pendingRequests: serializable });
  } catch {
    // best-effort; session storage may not be available
  }
}

/** Restore requests from session storage on service worker restart.
 *  Only restores metadata – callbacks are lost; the approval popup re-fetches via getRequest. */
async function restoreFromSession(): Promise<void> {
  try {
    if (typeof chrome === 'undefined' || !chrome?.storage?.session) return;
    const data = await chrome.storage.session.get('pendingRequests');
    const stored: SerializableRequest[] = data?.pendingRequests || [];
    const now = Date.now();
    for (const r of stored) {
      // Skip expired requests
      if (now - r.createdAt > r.timeoutMs) continue;
      if (pending.has(r.id)) continue;
      pending.set(r.id, { ...r });
      if (r.id >= nextId) nextId = r.id + 1;
    }
  } catch {
    // best-effort
  }
}

// Auto-restore on module load (service worker restart)
restoreFromSession();

export function createRequest(origin: string, method: string, params: any, timeoutMs = 60_000) {
  const id = nextId++;
  const req: PendingRequest = { id, origin, method, params, createdAt: Date.now(), timeoutMs };
  pending.set(id, req);
  persistToSession();
  return id;
}

export function getRequest(id: number): PendingRequest | undefined {
  return pending.get(id);
}

export function removeRequest(id: number) {
  pending.delete(id);
  persistToSession();
}

export function listPending(): PendingRequest[] {
  return Array.from(pending.values());
}

export function awaitDecision<T = any>(id: number): Promise<T> {
  const req = pending.get(id);
  if (!req) return Promise.reject(new Error('request_not_found'));
  return new Promise<T>((resolve, reject) => {
    req.resolve = resolve as any;
    req.reject = reject as any;
    // timeout
    // @ts-ignore
    req.timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        persistToSession();
        reject({ code: 408, message: 'request_timeout' });
      }
    }, req.timeoutMs) as unknown as number;
  });
}

export function approveRequest<T = any>(id: number, result: T) {
  const req = pending.get(id);
  if (!req) throw new Error('request_not_found');
  pending.delete(id);
  persistToSession();
  if (req.timer) clearTimeout(req.timer as any);
  req.resolve?.(result);
}

export function rejectRequest(id: number, error: any) {
  const req = pending.get(id);
  if (!req) throw new Error('request_not_found');
  pending.delete(id);
  persistToSession();
  if (req.timer) clearTimeout(req.timer as any);
  req.reject?.(error);
}

export function openApprovalWindow(rid: number) {
  const url = chrome.runtime.getURL(`public/App.html?approve=1&rid=${encodeURIComponent(String(rid))}`);
  try {
    chrome.windows.create({ url, type: 'popup', width: 420, height: 640 });
  } catch {
    chrome.tabs.create({ url });
  }
}

export function getOriginFromSender(sender: chrome.runtime.MessageSender): string {
  try {
    const u = new URL(sender.url || sender.origin || '');
    return u.origin;
  } catch {
    return 'null';
  }
}
