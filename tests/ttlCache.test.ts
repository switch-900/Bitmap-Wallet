/**
 * Tests for TtlCache — time-to-live in-memory cache
 *
 * Tests:
 *  • Basic get/set/delete
 *  • TTL expiration
 *  • LRU eviction at capacity
 *  • Size tracking
 *  • Clear operation
 */

import { TtlCache } from '../src/background/providers/ttlCache';

describe('TtlCache', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('basic operations', () => {
    it('should store and retrieve a value', () => {
      const cache = new TtlCache();
      cache.set('key1', 'value1', 5000);
      expect(cache.get('key1')).toBe('value1');
    });

    it('should return undefined for missing key', () => {
      const cache = new TtlCache();
      expect(cache.get('nonexistent')).toBeUndefined();
    });

    it('should delete a key', () => {
      const cache = new TtlCache();
      cache.set('key1', 'value1', 5000);
      cache.delete('key1');
      expect(cache.get('key1')).toBeUndefined();
    });

    it('should clear all entries', () => {
      const cache = new TtlCache();
      cache.set('a', 1, 5000);
      cache.set('b', 2, 5000);
      cache.set('c', 3, 5000);
      expect(cache.size).toBe(3);
      cache.clear();
      expect(cache.size).toBe(0);
    });

    it('should track size correctly', () => {
      const cache = new TtlCache();
      expect(cache.size).toBe(0);
      cache.set('a', 1, 5000);
      expect(cache.size).toBe(1);
      cache.set('b', 2, 5000);
      expect(cache.size).toBe(2);
      cache.delete('a');
      expect(cache.size).toBe(1);
    });

    it('should overwrite existing keys', () => {
      const cache = new TtlCache();
      cache.set('key', 'old', 5000);
      cache.set('key', 'new', 5000);
      expect(cache.get('key')).toBe('new');
      expect(cache.size).toBe(1);
    });

    it('should store complex objects', () => {
      const cache = new TtlCache();
      const obj = { txid: 'abc123', vout: 0, value: 10000, inscriptions: ['ins1'] };
      cache.set('utxo', obj, 5000);
      expect(cache.get('utxo')).toEqual(obj);
    });
  });

  describe('TTL expiration', () => {
    it('should return value before TTL expires', () => {
      const cache = new TtlCache();
      cache.set('key', 'value', 5000);
      jest.advanceTimersByTime(4999);
      expect(cache.get('key')).toBe('value');
    });

    it('should return undefined after TTL expires', () => {
      const cache = new TtlCache();
      cache.set('key', 'value', 5000);
      jest.advanceTimersByTime(5001);
      expect(cache.get('key')).toBeUndefined();
    });

    it('should handle zero TTL (immediately expired)', () => {
      const cache = new TtlCache();
      cache.set('key', 'value', 0);
      jest.advanceTimersByTime(1);
      expect(cache.get('key')).toBeUndefined();
    });

    it('should handle different TTLs per key', () => {
      const cache = new TtlCache();
      cache.set('short', 'val1', 1000);
      cache.set('long', 'val2', 10000);
      jest.advanceTimersByTime(1500);
      expect(cache.get('short')).toBeUndefined();
      expect(cache.get('long')).toBe('val2');
    });
  });

  describe('LRU eviction', () => {
    it('should evict oldest entry when at capacity', () => {
      const cache = new TtlCache(3);
      cache.set('a', 1, 60000);
      jest.advanceTimersByTime(10);
      cache.set('b', 2, 60000);
      jest.advanceTimersByTime(10);
      cache.set('c', 3, 60000);
      jest.advanceTimersByTime(10);

      // At capacity (3). Adding a 4th should evict the least-recently-accessed.
      cache.set('d', 4, 60000);
      expect(cache.size).toBeLessThanOrEqual(3);
      // 'a' was accessed least recently
      expect(cache.get('a')).toBeUndefined();
      expect(cache.get('d')).toBe(4);
    });

    it('should evict expired entries before LRU', () => {
      const cache = new TtlCache(3);
      cache.set('expired', 'old', 100);
      cache.set('b', 2, 60000);
      cache.set('c', 3, 60000);
      jest.advanceTimersByTime(200); // 'expired' has expired

      // Adding a 4th: should evict 'expired' first (it's expired)
      cache.set('d', 4, 60000);
      expect(cache.get('expired')).toBeUndefined();
      expect(cache.get('b')).toBe(2);
      expect(cache.get('d')).toBe(4);
    });

    it('should update lastAccessed on get', () => {
      const cache = new TtlCache(3);
      cache.set('a', 1, 60000);
      jest.advanceTimersByTime(10);
      cache.set('b', 2, 60000);
      jest.advanceTimersByTime(10);
      cache.set('c', 3, 60000);
      jest.advanceTimersByTime(10);

      // Access 'a' to refresh it
      cache.get('a');
      jest.advanceTimersByTime(10);

      // Add 'd' — should evict 'b' (oldest non-refreshed)
      cache.set('d', 4, 60000);
      expect(cache.get('a')).toBe(1); // refreshed, should survive
      expect(cache.get('b')).toBeUndefined(); // evicted
    });
  });
});
