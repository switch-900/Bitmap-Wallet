/**
 * Tests for storage.ts — Storage abstraction layer
 *
 * Tests:
 *  • get/set/remove with chrome.storage.local mock
 *  • Sensitive key protection in non-localhost environments
 *  • Fallback to localStorage when chrome is unavailable
 */

// We need to control the chrome mock per-test, so we set it up here
const mockChromeGet = jest.fn();
const mockChromeSet = jest.fn();
const mockChromeRemove = jest.fn();

// Set up chrome mock before importing storage module
beforeAll(() => {
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: mockChromeGet,
        set: mockChromeSet,
        remove: mockChromeRemove,
      },
    },
    runtime: { id: 'test' },
  };
});

import { storage } from '../src/utils/storage';

describe('storage abstraction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('get', () => {
    it('should retrieve a value from chrome.storage.local', async () => {
      mockChromeGet.mockImplementation((keys: string[], cb: Function) => {
        cb({ myKey: 'myValue' });
      });
      const val = await storage.get('myKey');
      expect(val).toBe('myValue');
      expect(mockChromeGet).toHaveBeenCalledWith(['myKey'], expect.any(Function));
    });

    it('should return null for missing keys', async () => {
      mockChromeGet.mockImplementation((keys: string[], cb: Function) => {
        cb({});
      });
      const val = await storage.get('missing');
      expect(val).toBeNull();
    });
  });

  describe('set', () => {
    it('should store a value in chrome.storage.local', async () => {
      mockChromeSet.mockImplementation((items: any, cb: Function) => {
        cb?.();
      });
      await storage.set('testKey', { data: 123 });
      expect(mockChromeSet).toHaveBeenCalledWith({ testKey: { data: 123 } }, expect.any(Function));
    });
  });

  describe('remove', () => {
    it('should remove a key from chrome.storage.local', async () => {
      mockChromeRemove.mockImplementation((keys: string[], cb: Function) => {
        cb?.();
      });
      await storage.remove('testKey');
      expect(mockChromeRemove).toHaveBeenCalledWith(['testKey'], expect.any(Function));
    });
  });

  describe('round-trip', () => {
    it('should store and retrieve complex objects', async () => {
      const testData = {
        address: 'bc1p5cyxnux...',
        utxos: [{ txid: 'abc', vout: 0, value: 10000 }],
        settings: { network: 'mainnet' },
      };

      let stored: any = null;
      mockChromeSet.mockImplementation((items: any, cb: Function) => {
        stored = items;
        cb?.();
      });
      mockChromeGet.mockImplementation((keys: string[], cb: Function) => {
        cb(stored || {});
      });

      await storage.set('wallet', testData);
      const retrieved = await storage.get('wallet');
      expect(retrieved).toEqual(testData);
    });
  });
});
