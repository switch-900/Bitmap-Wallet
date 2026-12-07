import React, { useEffect, useRef, useState, useCallback } from 'react';
import { mnemonicToSeed, mnemonicToSeedWithPassphrase } from '../utils/bitcoin';
import { primeAssetCacheForUtxos } from '../utils/assetDb';
import { resolveOutpointInscriptionIds, fetchInscriptionContent, parseBitmapOrParcelContent } from '../utils/inscriptions';
import { storage } from '../utils/storage';
import { getProfiles, getCurrentProfile, setCurrentProfile, WalletProfile } from '../utils/wallets';
import { useToast } from './components/Toast';

// HD wallet module imports
import {
  syncWallet,
  getDefaultChainProvider,
  getDefaultAssetInspector,
  deriveFreshReceiveAddress,
  toAddressRecord,
  walletStore,
  type WalletState,
  type SyncProgress,
  type NetworkName,
} from '../wallet';

export default function WalletManager({ setAddress, address, setUtxoData, mnemonic: providedMnemonic, passphrase, onLock: _onLock, accountIndex = 0, onProfileChange, onWalletStateChange }: any) {
  // Minimal dev logger (enable with localStorage.setItem('dev.logs','1'))
  function devLog(...args: any[]) {
    try {
      const flag = (localStorage.getItem('dev.logs') || '').toLowerCase();
      if (flag === '1' || flag === 'true' || flag === 'yes') {
        console.log('[WalletManager]', ...args);
      }
    } catch {
      console.log('[WalletManager]', ...args);
    }
  }
  const [, setMnemonic] = useState('');
  const [seed, setSeed] = useState<Buffer | null>(null);
  const [spendableBalance, setSpendableBalance] = useState<number>(0);
  const [pendingBalance, setPendingBalance] = useState<number>(0);
  const [assetLockedBalance, setAssetLockedBalance] = useState<number>(0);
  const [network, setNetwork] = useState<NetworkName>('mainnet');
  const [profiles, setProfiles] = useState<WalletProfile[]>([]);
  const [currentProfile, setCurrent] = useState<WalletProfile | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string>('');
  const [walletState, setWalletState] = useState<WalletState | null>(null);
  const addrRef = useRef<HTMLDivElement>(null);
  const syncAbortRef = useRef<AbortController | null>(null);

  // ---------------------------------------------------------------------------
  // HD Wallet Sync — replaces the old single-address fetchUtxos
  // ---------------------------------------------------------------------------

  /**
   * Run an HD wallet sync: discover addresses, fetch UTXOs, inspect assets.
   * The result is an aggregated UTXO array compatible with the existing UI.
   */
  const runSync = useCallback(async (
    seedBuf: Buffer,
    acctIdx: number,
    net: NetworkName,
    mode: 'full' | 'frontier' | 'utxo-only' = 'frontier'
  ) => {
    // Abort any previous sync
    if (syncAbortRef.current) syncAbortRef.current.abort();
    const abortController = new AbortController();
    syncAbortRef.current = abortController;

    const chainProvider = getDefaultChainProvider();
    const assetInspector = getDefaultAssetInspector();

    try {
      setSyncStatus(mode === 'full' ? 'Discovering addresses...' : 'Syncing...');

      const result = await syncWallet({
        seed: seedBuf,
        accountIndex: acctIdx,
        network: net,
        mode,
        chainProvider,
        assetInspector,
        onProgress: (progress: SyncProgress) => {
          if (progress.phase === 'addresses') {
            setSyncStatus(`Scanning addresses (${progress.addressesChecked})...`);
          } else if (progress.phase === 'utxos') {
            setSyncStatus(`Fetching UTXOs (${progress.utxosFound} found)...`);
          } else if (progress.phase === 'done') {
            setSyncStatus('');
          }
        },
        abortSignal: abortController.signal,
      });

      if (result.aborted) return;

      // Update wallet state
      setWalletState(result.state);
      if (onWalletStateChange) onWalletStateChange(result.state);

      // Only update the displayed receive address if the current one is no longer
      // a valid unused receive address in the new state.  This preserves the
      // user's manual address rotation ("New Address" button) across syncs.
      const currentAddr = await storage.get<string>('currentAddress');
      const currentRec = currentAddr ? result.state.addresses[currentAddr] : null;
      const currentStillFresh = currentRec && currentRec.branch === 'receive' && !currentRec.used;

      if (!currentStillFresh) {
        // Never revert to the identity address (index 0) — it doubles as the
        // wallet's public vanity address and should not be the receive default.
        // Walk forward past identity and any remaining used addresses.
        const identityFallback = deriveFreshReceiveAddress(seedBuf, acctIdx, -1, net);
        let candidateIndex = result.state.meta.lastUsedReceiveIndex;
        let derived = deriveFreshReceiveAddress(seedBuf, acctIdx, candidateIndex, net);
        while (
          derived.address === identityFallback.address ||
          result.state.addresses[derived.address]?.used
        ) {
          candidateIndex = derived.derivation.addressIndex;
          derived = deriveFreshReceiveAddress(seedBuf, acctIdx, candidateIndex, net);
        }
        setAddress(derived.address);
        try { await storage.set('currentAddress', derived.address); } catch {}
      }
      // Only update ordinals address if the current one is no longer a valid unused receive address
      const currentOrd = await storage.get<string>('currentOrdinalsAddress');
      const currentOrdRec = currentOrd ? result.state.addresses[currentOrd] : null;
      const ordStillFresh = currentOrdRec && currentOrdRec.branch === 'receive' && !currentOrdRec.used;
      if (!ordStillFresh) {
        try { await storage.set('currentOrdinalsAddress', result.freshOrdinalsAddress); } catch {}
      }

      // Convert HD wallet UTXOs to the format expected by existing UI components
      const combined = convertWalletStateToUtxoArray(result.state);
      setUtxoData(combined);

      // Update balances
      setSpendableBalance(result.balance.spendable);
      setPendingBalance(result.balance.pending);
      setAssetLockedBalance(result.balance.assetLocked);

      devLog('HD sync complete', {
        mode,
        addresses: result.addressesDiscovered,
        utxos: result.utxosFound,
        freshReceive: result.freshReceiveAddress,
        balance: result.balance,
      });

      // Warm the legacy asset cache for thumbnails/content
      try {
        const simple = Object.values(result.state.utxos).map(u => ({ txid: u.txid, vout: u.vout }));
        await warmLegacyAssetCache(simple);
      } catch {}

      // Enrich with rare sats from background (mainnet only)
      try {
        if (net === 'mainnet') {
          await enrichWithRareSats(combined, (enriched) => setUtxoData(enriched));
        }
      } catch {}

      setSyncStatus('');
    } catch (err: any) {
      if (!abortController.signal.aborted) {
        devLog('Sync error', err?.message);
        setSyncStatus('');
      }
    }
  }, [setAddress, setUtxoData, onWalletStateChange]);

  /**
   * Convert the HD wallet state to the flat UTXO array format
   * expected by existing UI components (OrdinalsTab, SpendableTab, etc.)
   */
  function convertWalletStateToUtxoArray(state: WalletState): any[] {
    const utxos: any[] = [];

    for (const [outpoint, utxo] of Object.entries(state.utxos)) {
      const assetRecord = state.assets[outpoint];
      const addressRecord = state.addresses[utxo.address];

      const entry: any = {
        txid: utxo.txid,
        vout: utxo.vout,
        value: utxo.value,
        status: { confirmed: utxo.status === 'unspent', block_height: utxo.height },
        // HD wallet metadata (new)
        hdAddress: utxo.address,
        hdDerivation: addressRecord?.derivation,
        hdClassification: utxo.classification,
        // Compatibility flags for existing UI
        verified: utxo.inspected,
        isSafe: utxo.classification === 'cardinal',
        hasInscriptions: (assetRecord?.inscriptions?.length ?? 0) > 0,
        hasRunes: (assetRecord?.runes?.length ?? 0) > 0,
        hasRareSats: (assetRecord?.rareSats?.length ?? 0) > 0,
      };

      // Attach inscriptions array for OrdinalsTab
      if (assetRecord && assetRecord.inscriptions.length > 0) {
        entry.inscriptions = assetRecord.inscriptions.map(i => i.inscriptionId);
      }

      // Attach runes for RunesTab
      if (assetRecord && assetRecord.runes.length > 0) {
        entry.runes = {};
        for (const r of assetRecord.runes) {
          entry.runes[r.runeId] = { amount: r.amount, name: r.runeName, symbol: r.symbol };
        }
      }

      utxos.push(entry);
    }

    // Sort: spendable first (by value desc), then asset-bearing (by value desc)
    const spendable = utxos.filter(u => u.isSafe).sort((a, b) => b.value - a.value);
    const unsafe = utxos.filter(u => !u.isSafe).sort((a, b) => b.value - a.value);
    return [...spendable, ...unsafe];
  }

  /**
   * Warm the legacy asset cache for thumbnails and content previews.
   * Delegates to the existing primeAssetCacheForUtxos function.
   */
  async function warmLegacyAssetCache(simple: Array<{ txid: string; vout: number }>) {
    await primeAssetCacheForUtxos(
      simple,
      async (outpoint: string) => {
        const [txid, voutStr] = outpoint.split(':');
        return await resolveOutpointInscriptionIds(txid!, Number(voutStr));
      },
      async (inscriptionId: string) => {
        const url = `https://ordinals.com/content/${inscriptionId}`;
        try {
          const res = await fetch(url, { method: 'HEAD' });
          return { contentType: res.headers.get('content-type') || undefined, contentLength: Number(res.headers.get('content-length') || '') || undefined };
        } catch {
          const res = await fetch(url, { method: 'GET' });
          return { contentType: res.headers.get('content-type') || undefined, contentLength: Number(res.headers.get('content-length') || '') || undefined };
        }
      },
      async (inscriptionId: string) => {
        const data = await fetchInscriptionContent(inscriptionId);
        const text = data.kind === 'text' ? (data.text || '') : '';
        const textSnippet = text ? text.slice(0, 4000) : undefined;
        let bitmapInfo: any = undefined;
        if (text) {
          const parsed = parseBitmapOrParcelContent(text);
          if (parsed.kind === 'bitmap') {
            bitmapInfo = { kind: 'bitmap', bitmapNumber: parsed.bitmapNumber, validation: { status: 'valid' as const } };
          } else if (parsed.kind === 'parcel') {
            bitmapInfo = { kind: 'parcel', parcelNumber: parsed.parcelNumber, bitmapNumber: parsed.bitmapNumber, validation: { status: 'valid' as const } };
          }
        }
        return { textSnippet, bitmapInfo };
      },
      {
        primeImages: true,
        maxInlineBytes: 1_000_000,
        fetchImageBlob: async (inscriptionId: string) => {
          const url = `https://ordinals.com/content/${inscriptionId}`;
          const res = await fetch(url);
          if (!res.ok) return undefined;
          const ct = res.headers.get('content-type') || '';
          if (!ct.startsWith('image/')) return undefined;
          return await res.blob();
        },
        generateThumb: async (blob: Blob) => {
          try {
            if (typeof document === 'undefined' || typeof Image === 'undefined') return undefined;
            const url = URL.createObjectURL(blob);
            try {
              const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                const i = new Image();
                i.onload = () => resolve(i);
                i.onerror = reject;
                i.src = url;
              });
              const maxDim = 256;
              const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
              const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
              const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w; canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (ctx) ctx.drawImage(img, 0, 0, w, h);
              return canvas.toDataURL('image/webp', 0.85);
            } finally {
              URL.revokeObjectURL(url);
            }
          } catch { return undefined; }
        }
      }
    );
  }

  /**
   * Enrich UTXO array with rare sat data from the background script.
   */
  async function enrichWithRareSats(combined: any[], update: (enriched: any[]) => void) {
    const hasChrome = typeof chrome !== 'undefined' && !!(chrome as any)?.runtime?.sendMessage;
    if (!hasChrome) return;
    const rareResp: any = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_REQUEST', method: 'getRareSats' }, (resp) => resolve(resp));
    });
    const rareList: Array<{ txid: string; vout: number; hasRareSats: boolean; rareCategories?: string[] }> = (rareResp?.result || []);
    if (Array.isArray(rareList) && rareList.length) {
      const rareMap = new Map<string, { hasRareSats: boolean; rareCategories?: string[] }>();
      for (const r of rareList) rareMap.set(`${r.txid}:${r.vout}`, { hasRareSats: r.hasRareSats, rareCategories: r.rareCategories });
      const enriched = combined.map((u: any) => {
        const key = `${u.txid}:${u.vout}`;
        const r = rareMap.get(key);
        return r ? { ...u, ...r } : u;
      });
      update(enriched);
    }
  }

  // ---------------------------------------------------------------------------
  // Auto-sync when seed / account changes
  // ---------------------------------------------------------------------------

  // Track whether a manual address rotation just happened so the sync effect
  // doesn't immediately re-run and overwrite the user's new address.
  const skipNextSyncRef = useRef(false);

  useEffect(() => {
    if (address && seed) {
      if (skipNextSyncRef.current) {
        skipNextSyncRef.current = false;
        return;
      }
      // Load cached state first for instant UI
      (async () => {
        try {
          const cached = await walletStore.load(network, accountIndex);
          if (cached && Object.keys(cached.utxos).length > 0) {
            const combined = convertWalletStateToUtxoArray(cached);
            setUtxoData(combined);
            setWalletState(cached);
          }
          // If the cache has no discovered addresses yet (first restore or fresh
          // wallet), run a full BIP86 address discovery so funds across all
          // previously-used addresses are found.  Otherwise do a fast frontier scan.
          const needsFullDiscovery = !cached || Object.keys(cached.addresses).length <= 1;
          runSync(seed, accountIndex, network, needsFullDiscovery ? 'full' : 'frontier');
        } catch {
          // Fallback: full sync if cache read fails
          runSync(seed, accountIndex, network, 'full');
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, seed]);

  // Subscribe to block updates via WebSocket with auto-reconnect + fallback polling
  useEffect(() => {
    if (!address || !seed) return;
    let ws: WebSocket | null = null;
    let alive = true;
    let lastRefetch = 0;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const MIN_REFETCH_GAP_MS = 5000;
    const MAX_RECONNECT_DELAY_MS = 60000;
    const WS_URLS = ['wss://mempool.space/api/v1/ws'];
    let currentWsIdx = 0;

    const refetchThrottled = () => {
      const now = Date.now();
      if (now - lastRefetch < MIN_REFETCH_GAP_MS) return;
      lastRefetch = now;
      // Quick UTXO-only resync on new block
      if (seed) runSync(seed, accountIndex, network, 'utxo-only');
    };

    function connectWs() {
      if (!alive) return;
      const url = WS_URLS[currentWsIdx % WS_URLS.length];
      try {
        ws = new WebSocket(url);
        ws.onopen = () => {
          reconnectAttempt = 0;
          try { ws?.send(JSON.stringify({ action: 'want', data: ['blocks'] })); } catch {}
        };
        ws.onmessage = (ev) => {
          if (!alive) return;
          try {
            const msg = JSON.parse(ev.data);
            if (msg?.blocks || msg?.block || msg?.height || (Array.isArray(msg) && msg[0]?.height)) {
              refetchThrottled();
            }
          } catch { refetchThrottled(); }
        };
        ws.onerror = () => {};
        ws.onclose = () => {
          if (!alive) return;
          reconnectAttempt++;
          currentWsIdx++;
          const delay = Math.min(1000 * Math.pow(2, reconnectAttempt), MAX_RECONNECT_DELAY_MS);
          reconnectTimer = setTimeout(connectWs, delay);
        };
      } catch {}
    }

    connectWs();
    const poll = setInterval(() => { if (alive) refetchThrottled(); }, 60000);

    return () => {
      alive = false;
      clearInterval(poll);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try { ws?.close(); } catch {}
    };
  }, [address, seed]);

  // Load profiles/current for address switching
  useEffect(() => {
    let mounted = true;
    (async () => {
      const list = await getProfiles();
      const curr = await getCurrentProfile();
      if (!mounted) return;
      setProfiles(list);
      setCurrent(curr || null);
    })();
    return () => { mounted = false; };
  }, [providedMnemonic]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!addrRef.current) return;
      if (!addrRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // When a mnemonic is provided, derive seed and run initial HD sync
  useEffect(() => {
    const run = async () => {
      if (!providedMnemonic) return;
      setMnemonic(providedMnemonic);
      const settings = (await storage.get<any>('settings')) || {};
      const net: NetworkName = settings.network === 'testnet' ? 'testnet' : 'mainnet';
      setNetwork(net);

      const s = passphrase
        ? await mnemonicToSeedWithPassphrase(providedMnemonic, passphrase)
        : await mnemonicToSeed(providedMnemonic);
      setSeed(s);

      // Derive the fresh receive address. If a previously-set currentAddress
      // is still a valid unused receive address, keep it (preserves manual rotation).
      // Otherwise derive from lastUsedReceiveIndex.
      const cached = await walletStore.load(net, accountIndex);
      const storedAddr = await storage.get<string>('currentAddress');
      const storedRec = storedAddr ? cached.addresses[storedAddr] : null;

      // Build a set of addresses that have UTXOs in the cached state.
      // Even if the "used" flag is stale, having UTXOs means the address
      // has received funds and should be treated as used.
      const addressesWithUtxos = new Set(
        Object.values(cached.utxos).map((u: any) => u.address)
      );
      const storedHasUtxos = storedAddr ? addressesWithUtxos.has(storedAddr) : false;
      const storedStillFresh = storedRec && storedRec.branch === 'receive' && !storedRec.used && !storedHasUtxos;

      // Index 0 is the wallet's "identity" address (often a vanity address).
      // For privacy, never present it as the default receive address — always
      // advance to the next unused address.
      const identityAddr = deriveFreshReceiveAddress(s, accountIndex, -1, net);
      const storedIsIdentity = storedAddr === identityAddr.address;

      let initialAddr: string;
      if (storedStillFresh && !storedIsIdentity) {
        // Stored address is still unused and is NOT the identity address — keep it
        initialAddr = storedAddr!;
      } else {
        // Derive a fresh one; walk forward past any used addresses AND past
        // the identity address (index 0) so it is never the default receive.
        let candidateIndex = cached.meta.lastUsedReceiveIndex;
        let freshAddr = deriveFreshReceiveAddress(s, accountIndex, candidateIndex, net);
        while (
          cached.addresses[freshAddr.address]?.used ||
          freshAddr.address === identityAddr.address ||
          addressesWithUtxos.has(freshAddr.address)
        ) {
          candidateIndex = freshAddr.derivation.addressIndex;
          freshAddr = deriveFreshReceiveAddress(s, accountIndex, candidateIndex, net);
        }
        initialAddr = freshAddr.address;
        // Ensure fresh address is in the cached state and update derived index
        if (!cached.addresses[initialAddr]) {
          cached.addresses[initialAddr] = toAddressRecord(freshAddr);
        }
        // Keep lastDerivedReceiveIndex at least as high as what we just derived,
        // so "New Address" doesn't re-derive the stale address.
        if (freshAddr.derivation.addressIndex > cached.meta.lastDerivedReceiveIndex) {
          cached.meta.lastDerivedReceiveIndex = freshAddr.derivation.addressIndex;
        }
        try { await walletStore.save(cached); } catch {}
      }
      setAddress(initialAddr);
      try { await storage.set('currentAddress', initialAddr); } catch {}

      // Cache x-only pubkey for backward compat
      try {
        const addrRec = cached.addresses[initialAddr];
        if (addrRec) {
          await storage.set('currentXOnly', addrRec.xOnlyPubKey);
        }
      } catch {}

      // Cache profile addresses for backward compat
      try {
        const list = await getProfiles();
        const map: Record<string, string> = {};
        for (const p of list) {
          try {
            const pAddr = deriveFreshReceiveAddress(s, p.accountIndex, -1, net);
            map[p.id] = pAddr.address;
          } catch {}
        }
        await storage.set('profileAddresses', map);
      } catch {}
    };
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providedMnemonic, passphrase, accountIndex]);

  async function handleSelectProfile(id: string) {
    await setCurrentProfile(id);
    const list = await getProfiles();
    const sel = list.find(p => p.id === id) || null;
    if (sel) {
      setCurrent(sel);
      setMenuOpen(false);
      if (onProfileChange) onProfileChange(sel);
    }
  }

  /**
   * Generate a new fresh receive address (address rotation).
   * This advances the receive index and returns the next unused address.
   */
  async function handleNewReceiveAddress() {
    if (!seed || !walletState) return;
    const state = { ...walletState, meta: { ...walletState.meta }, addresses: { ...walletState.addresses } };
    // deriveFreshReceiveAddress adds +1 internally, so pass lastDerivedReceiveIndex directly
    const freshAddr = deriveFreshReceiveAddress(seed, accountIndex, state.meta.lastDerivedReceiveIndex, network);
    const record = toAddressRecord(freshAddr);
    state.addresses[freshAddr.address] = record;
    state.meta.lastDerivedReceiveIndex = freshAddr.derivation.addressIndex;
    await walletStore.save(state);
    setWalletState(state);
    // Skip the next sync triggered by the address change so it doesn't overwrite
    skipNextSyncRef.current = true;
    setAddress(freshAddr.address);
    try { await storage.set('currentAddress', freshAddr.address); } catch {}
    toast('Fresh receive address generated!', 'success');
  }

  const { toast } = useToast();
  const [showReceive, setShowReceive] = useState(false);

  return (
    <div>
      {address && (
        <div style={{ marginTop: 4 }}>
          {/* Wallet identity header — name is primary, not the address */}
          <div className="address-bar" ref={addrRef} style={{ position: 'relative', alignItems: 'center' }}>
            <button 
              className="btn-secondary" 
              onClick={() => setMenuOpen(o => !o)}
              style={{ 
                flex: 1, 
                padding: '6px 10px', 
                fontSize: 13, 
                fontWeight: 600,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                border: 'none',
                background: 'transparent',
                boxShadow: 'none',
                textAlign: 'left',
                color: 'var(--text)',
              }}
            >
              {currentProfile?.name || 'Wallet'}
              <span style={{ marginLeft: 6, fontSize: 10, color: 'var(--muted)', fontWeight: 400 }}>▼</span>
            </button>
            <button
              onClick={() => setShowReceive(r => !r)}
              style={{
                padding: '5px 12px',
                fontSize: 11,
                flexShrink: 0,
                fontWeight: 600,
                background: showReceive ? 'var(--accent)' : 'var(--accent-glow)',
                color: showReceive ? '#fff' : 'var(--accent)',
                border: '1px solid var(--accent)',
                borderRadius: 6,
              }}
              title="Show receive address"
            >
              Receive
            </button>
            {menuOpen && (
              <div className="menu" style={{ left: 0, right: 'auto', top: 'calc(100% + 4px)', animation: 'slideDown 0.15s ease-out' }}>
                {profiles.map((p) => (
                  <button 
                    key={p.id} 
                    className={`menu-item${p.id === currentProfile?.id ? ' active' : ''}`} 
                    onClick={() => handleSelectProfile(p.id)}
                  >
                    {p.accountIndex + 1}. {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Receive address panel — expandable */}
          {showReceive && (
            <div style={{
              margin: '6px 0',
              padding: '10px 12px',
              background: 'var(--bg-elev)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              animation: 'slideDown 0.15s ease-out',
            }}>
              <div style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>
                Your receive address
              </div>
              <div style={{
                fontFamily: 'monospace',
                fontSize: 11,
                color: 'var(--text)',
                overflowWrap: 'anywhere',
                lineHeight: 1.6,
                padding: '8px 10px',
                background: 'var(--bg)',
                borderRadius: 6,
                border: '1px solid var(--border)',
                userSelect: 'all',
              }}>
                {address}
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(address);
                    toast('Address copied!', 'success');
                  }}
                  style={{ flex: 1, padding: '6px', fontSize: 11, fontWeight: 600 }}
                >
                  Copy Address
                </button>
                <button
                  onClick={handleNewReceiveAddress}
                  className="btn-secondary"
                  style={{ padding: '6px 10px', fontSize: 11 }}
                  title="Generate a fresh unused address for better privacy"
                >
                  New Address
                </button>
              </div>
              <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 6, lineHeight: 1.4 }}>
                Each transaction uses a unique address for privacy. Your wallet tracks all addresses automatically.
              </div>
            </div>
          )}

          {/* Sync status indicator */}
          {syncStatus && (
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', padding: '2px 4px', textAlign: 'center' }}>
              {syncStatus}
            </div>
          )}
          
          {/* Balance display */}
          <div className="balance-display">
            <div className="balance-main">
              <span className="amount">{spendableBalance.toLocaleString()}</span>
              <span className="unit">sats</span>
              {spendableBalance >= 100_000 && (
                <span className="unit" style={{ marginLeft: 4, opacity: 0.6 }}>
                  ≈ {(spendableBalance / 100_000_000).toFixed(spendableBalance >= 100_000_000 ? 2 : 4)} BTC
                </span>
              )}
            </div>
            {(pendingBalance > 0 || assetLockedBalance > 0) && (
              <div className="balance-secondary">
                {pendingBalance > 0 && (
                  <div className="item">
                    <span className="label">Pending:</span>
                    <span className="value" style={{ color: 'var(--warn)' }}>+{pendingBalance.toLocaleString()}</span>
                  </div>
                )}
                {assetLockedBalance > 0 && (
                  <div className="item">
                    <span className="label">In assets:</span>
                    <span className="value" style={{ opacity: 0.7 }}>{assetLockedBalance.toLocaleString()}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
