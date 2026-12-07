/**
 * Tests for api.ts — API utility functions (non-network, logic-only)
 *
 * We can't test actual HTTP calls without a server, but we can test:
 *  • getTxExplorerUrl URL generation
 *  • URL format for each explorer and network
 */

// Mock chrome.storage.local for getTxExplorerUrl
const mockStore: Record<string, any> = {};
beforeAll(() => {
  (globalThis as any).chrome = {
    runtime: { id: 'test' },
    storage: {
      local: {
        get: jest.fn((key: any) => {
          if (typeof key === 'string') {
            return Promise.resolve({ [key]: mockStore[key] });
          }
          const result: any = {};
          for (const k of (Array.isArray(key) ? key : [key])) {
            if (k in mockStore) result[k] = mockStore[k];
          }
          return Promise.resolve(result);
        }),
        set: jest.fn((items: any) => {
          Object.assign(mockStore, items);
          return Promise.resolve();
        }),
        remove: jest.fn(),
      },
    },
  };
});

import { getTxExplorerUrl } from '../src/utils/api';

describe('api.ts — getTxExplorerUrl', () => {
  const TXID = 'a'.repeat(64);

  beforeEach(() => {
    for (const k of Object.keys(mockStore)) delete mockStore[k];
  });

  it('should return blockstream URL by default for mainnet', async () => {
    const url = await getTxExplorerUrl(TXID, 'mainnet');
    expect(url).toBe(`https://blockstream.info/tx/${TXID}`);
  });

  it('should return blockstream testnet URL', async () => {
    const url = await getTxExplorerUrl(TXID, 'testnet');
    expect(url).toBe(`https://blockstream.info/testnet/tx/${TXID}`);
  });

  it('should use preferred explorer when set', async () => {
    mockStore.preferredExplorer = 'mempool.space';
    const url = await getTxExplorerUrl(TXID, 'mainnet');
    expect(url).toBe(`https://mempool.space/tx/${TXID}`);
  });

  it('should use mempool.space testnet URL', async () => {
    mockStore.preferredExplorer = 'mempool.space';
    const url = await getTxExplorerUrl(TXID, 'testnet');
    expect(url).toBe(`https://mempool.space/testnet/tx/${TXID}`);
  });

  it('should fallback to mempool.space for unknown explorer', async () => {
    mockStore.preferredExplorer = 'unknown.explorer';
    const url = await getTxExplorerUrl(TXID, 'mainnet');
    expect(url).toBe(`https://mempool.space/tx/${TXID}`);
  });
});
