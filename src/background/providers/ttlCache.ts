export type CacheEntry<T> = { value: T; expiresAt: number; lastAccessed: number };

const DEFAULT_MAX_ENTRIES = 500;

export class TtlCache {
  private map = new Map<string, CacheEntry<any>>();
  private maxEntries: number;

  constructor(maxEntries: number = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  get<T>(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() > hit.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    hit.lastAccessed = Date.now();
    return hit.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    const now = Date.now();
    const expiresAt = now + Math.max(0, ttlMs);

    // Evict expired entries first
    if (this.map.size >= this.maxEntries) {
      this.evictExpired();
    }

    // If still at capacity, evict the least-recently-accessed entry
    if (this.map.size >= this.maxEntries) {
      let oldestKey: string | undefined;
      let oldestTime = Infinity;
      for (const [k, entry] of this.map) {
        if (entry.lastAccessed < oldestTime) {
          oldestTime = entry.lastAccessed;
          oldestKey = k;
        }
      }
      if (oldestKey) this.map.delete(oldestKey);
    }

    this.map.set(key, { value, expiresAt, lastAccessed: now });
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }

  private evictExpired(): void {
    const now = Date.now();
    for (const [k, entry] of this.map) {
      if (now > entry.expiresAt) {
        this.map.delete(k);
      }
    }
  }
}
