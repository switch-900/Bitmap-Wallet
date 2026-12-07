// Storage abstraction: chrome.storage.local if available, else localStorage.
//
// Security note: never persist wallet secrets (even encrypted) into arbitrary
// website origins via localStorage fallback. Allow localStorage for sensitive
// keys only on localhost dev origins.

const SENSITIVE_KEYS = new Set<string>([
  'vault',
  'vault_passphrase',
]);

function isLocalhostOrigin(): boolean {
  try {
    // location may be undefined in some extension contexts; default to false.
    // eslint-disable-next-line no-restricted-globals
    const host = typeof location !== 'undefined' ? location.hostname : '';
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

function canUseLocalStorageForKey(key: string): boolean {
  if (!SENSITIVE_KEYS.has(key)) return true;
  return isLocalhostOrigin();
}

export const storage = {
  async get<T = any>(key: string): Promise<T | null> {
    try {
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        return new Promise((resolve) => {
          chrome.storage.local.get([key], (result: any) => resolve(result?.[key] ?? null));
        });
      }
    } catch (e) { console.warn('[storage] chrome.storage.get failed:', key, e); }
    try {
      if (!canUseLocalStorageForKey(key)) return null;
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch (e) {
      console.warn('[storage] localStorage.get failed:', key, e);
      return null;
    }
  },
  async set(key: string, value: any): Promise<void> {
    try {
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        return new Promise((resolve) => {
          chrome.storage.local.set({ [key]: value }, () => resolve());
        });
      }
    } catch (e) { console.warn('[storage] chrome.storage.set failed:', key, e); }
    try {
      if (!canUseLocalStorageForKey(key)) {
        console.warn('[storage] Refusing to write sensitive key to localStorage outside localhost dev:', key);
        return;
      }
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { console.warn('[storage] localStorage.set failed:', key, e); }
  },
  async remove(key: string): Promise<void> {
    try {
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        return new Promise((resolve) => {
          chrome.storage.local.remove([key], () => resolve());
        });
      }
    } catch (e) { console.warn('[storage] chrome.storage.remove failed:', key, e); }
    try {
      if (!canUseLocalStorageForKey(key)) return;
      localStorage.removeItem(key);
    } catch (e) { console.warn('[storage] localStorage.remove failed:', key, e); }
  }
};
