/**
 * Tests for sessionVault.ts — Secure session secret management
 *
 * Tests:
 *  • storeSessionSecrets + getSessionSecrets round-trip
 *  • clearSessionSecrets
 *  • hasSessionSecrets
 *  • XOR scrambling (secrets not stored in plaintext)
 */

// Provide a proper persisting chrome.storage.session mock BEFORE the module is imported
const _sessionStore: Record<string, any> = {};

// Override the global chrome mock with one that actually persists session data
beforeAll(() => {
  (globalThis as any).chrome = {
    runtime: { id: 'test' },
    storage: {
      local: {
        get: jest.fn((keys: any, cb: Function) => cb({})),
        set: jest.fn((_items: any, cb?: Function) => cb?.()),
        remove: jest.fn((_keys: any, cb?: Function) => cb?.()),
      },
      session: {
        get: jest.fn((keys: string[], cb: Function) => {
          const result: Record<string, any> = {};
          const keyList = Array.isArray(keys) ? keys : [keys];
          for (const k of keyList) {
            if (k in _sessionStore) result[k] = _sessionStore[k];
          }
          cb(result);
        }),
        set: jest.fn((items: Record<string, any>, cb?: Function) => {
          Object.assign(_sessionStore, items);
          cb?.();
        }),
        remove: jest.fn((keys: string | string[], cb?: Function) => {
          const keyList = Array.isArray(keys) ? keys : [keys];
          for (const k of keyList) delete _sessionStore[k];
          cb?.();
        }),
      },
    },
  };
});

import { storeSessionSecrets, getSessionSecrets, clearSessionSecrets, hasSessionSecrets } from '../src/utils/sessionVault';

describe('sessionVault — session secret management', () => {
  const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const TEST_PASSPHRASE = 'mySecretPassphrase';

  beforeEach(() => {
    // Clear session store between tests
    for (const k of Object.keys(_sessionStore)) delete _sessionStore[k];
  });

  describe('storeSessionSecrets + getSessionSecrets', () => {
    it('should store and retrieve mnemonic', async () => {
      await storeSessionSecrets({ mnemonic: TEST_MNEMONIC });
      const secrets = await getSessionSecrets();
      expect(secrets).not.toBeNull();
      expect(secrets!.mnemonic).toBe(TEST_MNEMONIC);
    });

    it('should store and retrieve mnemonic with passphrase', async () => {
      await storeSessionSecrets({ mnemonic: TEST_MNEMONIC, passphrase: TEST_PASSPHRASE });
      const secrets = await getSessionSecrets();
      expect(secrets).not.toBeNull();
      expect(secrets!.mnemonic).toBe(TEST_MNEMONIC);
      expect(secrets!.passphrase).toBe(TEST_PASSPHRASE);
    });

    it('should handle empty passphrase', async () => {
      await storeSessionSecrets({ mnemonic: TEST_MNEMONIC, passphrase: '' });
      const secrets = await getSessionSecrets();
      expect(secrets).not.toBeNull();
      expect(secrets!.mnemonic).toBe(TEST_MNEMONIC);
      // Empty passphrase becomes undefined
      expect(secrets!.passphrase).toBeUndefined();
    });

    it('should overwrite previous secrets', async () => {
      await storeSessionSecrets({ mnemonic: 'first mnemonic' });
      await storeSessionSecrets({ mnemonic: TEST_MNEMONIC });
      const secrets = await getSessionSecrets();
      expect(secrets).not.toBeNull();
      expect(secrets!.mnemonic).toBe(TEST_MNEMONIC);
    });
  });

  describe('clearSessionSecrets', () => {
    it('should clear stored secrets', async () => {
      await storeSessionSecrets({ mnemonic: TEST_MNEMONIC });
      await clearSessionSecrets();
      const secrets = await getSessionSecrets();
      expect(secrets).toBeNull();
    });
  });

  describe('hasSessionSecrets', () => {
    it('should return false when no secrets stored', async () => {
      expect(await hasSessionSecrets()).toBe(false);
    });

    it('should return true when secrets are stored', async () => {
      await storeSessionSecrets({ mnemonic: TEST_MNEMONIC });
      expect(await hasSessionSecrets()).toBe(true);
    });

    it('should return false after clearing', async () => {
      await storeSessionSecrets({ mnemonic: TEST_MNEMONIC });
      await clearSessionSecrets();
      expect(await hasSessionSecrets()).toBe(false);
    });
  });

  describe('XOR scrambling', () => {
    it('should not store mnemonic in plaintext in session storage', async () => {
      await storeSessionSecrets({ mnemonic: TEST_MNEMONIC });
      // The raw stored value should be a JSON string with scrambled data
      const rawKey = '__sv';
      const rawValue = _sessionStore[rawKey];
      expect(rawValue).toBeDefined();
      // The raw value should not contain the plaintext mnemonic
      expect(typeof rawValue).toBe('string');
      expect(rawValue).not.toContain(TEST_MNEMONIC);
    });
  });
});
