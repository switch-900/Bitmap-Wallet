/// <reference types="chrome" />

// Lightweight in-memory request manager. For MV3 robustness, this could be
// enhanced to persist pending requests in chrome.storage.session.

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

let nextId = 1;
const pending = new Map<number, PendingRequest>();

export function createRequest(origin: string, method: string, params: any, timeoutMs = 60_000) {
  const id = nextId++;
  const req: PendingRequest = { id, origin, method, params, createdAt: Date.now(), timeoutMs };
  pending.set(id, req);
  return id;
}

export function getRequest(id: number): PendingRequest | undefined {
  return pending.get(id);
}

export function removeRequest(id: number) {
  pending.delete(id);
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
        reject({ code: 408, message: 'request_timeout' });
      }
    }, req.timeoutMs) as unknown as number;
  });
}

export function approveRequest<T = any>(id: number, result: T) {
  const req = pending.get(id);
  if (!req) throw new Error('request_not_found');
  pending.delete(id);
  if (req.timer) clearTimeout(req.timer as any);
  req.resolve?.(result);
}

export function rejectRequest(id: number, error: any) {
  const req = pending.get(id);
  if (!req) throw new Error('request_not_found');
  pending.delete(id);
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
