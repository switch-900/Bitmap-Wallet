// Storage abstraction: chrome.storage.local if available, else localStorage
export const storage = {
  async get<T = any>(key: string): Promise<T | null> {
    try {
      // @ts-ignore
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        return new Promise((resolve) => {
          chrome.storage.local.get([key], (result: any) => resolve(result?.[key] ?? null));
        });
      }
    } catch {}
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },
  async set(key: string, value: any): Promise<void> {
    try {
      // @ts-ignore
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        return new Promise((resolve) => {
          chrome.storage.local.set({ [key]: value }, () => resolve());
        });
      }
    } catch {}
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
  async remove(key: string): Promise<void> {
    try {
      // @ts-ignore
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        return new Promise((resolve) => {
          chrome.storage.local.remove([key], () => resolve());
        });
      }
    } catch {}
    try {
      localStorage.removeItem(key);
    } catch {}
  }
};
