/**
 * Jest global setup — polyfills for APIs that exist in browsers/extensions but not Node.
 */

// Web Crypto API (Node ≥ 15 exposes it on globalThis via require('crypto'))
if (typeof globalThis.crypto === 'undefined') {
  const { webcrypto } = require('crypto');
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}

// TextEncoder / TextDecoder (available since Node 11, but not on globalThis in all envs)
if (typeof globalThis.TextEncoder === 'undefined') {
  const { TextEncoder, TextDecoder } = require('util');
  Object.defineProperty(globalThis, 'TextEncoder', { value: TextEncoder });
  Object.defineProperty(globalThis, 'TextDecoder', { value: TextDecoder });
}

// btoa / atob (available since Node 16)
if (typeof globalThis.btoa === 'undefined') {
  globalThis.btoa = (str: string) => Buffer.from(str, 'binary').toString('base64');
  globalThis.atob = (b64: string) => Buffer.from(b64, 'base64').toString('binary');
}

// Minimal chrome.* stub so modules that reference chrome at import time don't throw
if (typeof globalThis.chrome === 'undefined') {
  (globalThis as any).chrome = {
    runtime: { id: 'test-extension-id', sendMessage: jest.fn(), onMessage: { addListener: jest.fn() } },
    storage: {
      local: {
        get: jest.fn((_keys: any, cb: any) => cb({})),
        set: jest.fn((_items: any, cb: any) => cb?.()),
        remove: jest.fn((_keys: any, cb: any) => cb?.()),
      },
      session: {
        get: jest.fn((_keys: any, cb: any) => cb({})),
        set: jest.fn((_items: any, cb: any) => cb?.()),
        remove: jest.fn((_keys: any, cb: any) => cb?.()),
      },
    },
    alarms: { create: jest.fn(), onAlarm: { addListener: jest.fn() } },
  };
}

// Suppress console noise during tests
// (uncomment if tests are too chatty)
// jest.spyOn(console, 'log').mockImplementation(() => {});
// jest.spyOn(console, 'warn').mockImplementation(() => {});
