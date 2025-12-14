import React, { useEffect, useRef, useState } from 'react';
import { generateMnemonic, mnemonicToSeed, mnemonicToSeedWithPassphrase, getTaprootAddress } from '../utils/bitcoin';
import * as bip32 from 'bip32';
import * as ecc from '@bitcoinerlab/secp256k1';
import { filterSpendableUtxos } from '../utils/utxoFilter';
import { fetchUtxos } from '../utils/api';
import { primeAssetCacheForUtxos, getOutpointFromDb } from '../utils/assetDb';
import { resolveOutpointInscriptionIds, fetchInscriptionContent, parseBitmapOrParcelContent } from '../utils/inscriptions';
import { storage } from '../utils/storage';
import { getProfiles, getCurrentProfile, setCurrentProfile, WalletProfile } from '../utils/wallets';

export default function WalletManager({ setAddress, address, setUtxoData, mnemonic: providedMnemonic, passphrase, onLock, accountIndex = 0, onProfileChange }: any) {
  // Minimal dev logger (enable with localStorage.setItem('dev.logs','1'))
  function devLog(...args: any[]) {
    try {
      const flag = (localStorage.getItem('dev.logs') || '').toLowerCase();
      if (flag === '1' || flag === 'true' || flag === 'yes') {
        // eslint-disable-next-line no-console
        console.log('[WalletManager]', ...args);
      }
    } catch {
      // eslint-disable-next-line no-console
      console.log('[WalletManager]', ...args);
    }
  }
  const [mnemonic, setMnemonic] = useState('');
  const [seed, setSeed] = useState<Buffer | null>(null);
  const [spendableBalance, setSpendableBalance] = useState<number>(0);
  const [pendingBalance, setPendingBalance] = useState<number>(0);
  const [assetLockedBalance, setAssetLockedBalance] = useState<number>(0);
  const [network, setNetwork] = useState<'mainnet' | 'testnet'>('mainnet');
  const [profiles, setProfiles] = useState<WalletProfile[]>([]);
  const [currentProfile, setCurrent] = useState<WalletProfile | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const addrRef = useRef<HTMLDivElement>(null);

  function truncateMiddle(str: string, head = 10, tail = 8) {
    if (!str) return '';
    if (str.length <= head + tail + 3) return str;
    return `${str.slice(0, head)}…${str.slice(-tail)}`;
  }

  const handleCreateWallet = async () => {
    const m = generateMnemonic();
    setMnemonic(m);
    const s = await mnemonicToSeed(m);
    setSeed(s);
  const addr = getTaprootAddress(s);
  setAddress(addr);
  try { await storage.set('currentAddress', addr); } catch {}
  };

  const handleFetchUtxos = async () => {
    if (!address) return;
    const utxos = await fetchUtxos(address);
    devLog('Fetched UTXOs', {
      count: utxos?.length || 0,
      sample: (utxos || []).slice(0, 5).map((u: any) => ({ outpoint: `${u.txid}:${u.vout}`, value: u.value, confirmed: !!u?.status?.confirmed }))
    });
    // Filter and tag UTXOs using utxoFilter.js
    const filtered = await filterSpendableUtxos(utxos, () => {}) as { spendable: any[]; unsafe: any[] };
    const spendable = filtered.spendable || [];
    const unsafe = filtered.unsafe || [];
    devLog('Filter results', {
      spendable: spendable.length,
      unsafe: unsafe.length,
      spendableSample: spendable.slice(0, 5).map((u: any) => `${u.txid}:${u.vout}`),
      unsafeSample: unsafe.slice(0, 5).map((u: any) => `${u.txid}:${u.vout}`)
    });
    const spendableConfirmed = spendable.filter((u: any) => u?.status?.confirmed);
    const spendableUnconfirmed = spendable.filter((u: any) => !u?.status?.confirmed);
    // Sort: spendable first by value desc, then unsafe by value desc
    let combined = [...spendable].sort((a, b) => (b.value||0) - (a.value||0))
      .concat([...unsafe].sort((a, b) => (b.value||0) - (a.value||0)));

    // Hydrate inscriptions from local cache for any outpoints we know (e.g., immediately after a self-send)
    try {
      const enriched = await Promise.all((combined || []).map(async (u: any) => {
        try {
          const outpoint = `${u.txid}:${u.vout}`;
          const cached = await getOutpointFromDb(outpoint);
          if (cached && Array.isArray(cached.inscriptionIds) && cached.inscriptionIds.length) {
            // Only attach if not already present; use normalized shape similar to ordinals.com
            if (!u.inscriptions || !Array.isArray(u.inscriptions) || u.inscriptions.length === 0) {
              return { ...u, inscriptions: [...cached.inscriptionIds] };
            }
          }
        } catch {}
        return u;
      }));
      combined = enriched;
      const withInsc = combined.filter((u: any) => Array.isArray(u.inscriptions) && u.inscriptions.length);
      if (withInsc.length) {
        devLog('Hydrated inscriptions from local cache', withInsc.slice(0, 10).map((u: any) => ({ outpoint: `${u.txid}:${u.vout}`, ids: u.inscriptions })));
      } else {
        devLog('No local inscription hydration applied');
      }
    } catch {}

    setUtxoData(combined);
    devLog('Final combined UTXOs set', { total: combined.length });

    // Enrich with rare sats/provenance categories from background (mainnet only)
    try {
      const hasChrome = typeof chrome !== 'undefined' && !!(chrome as any)?.runtime?.sendMessage;
      if (hasChrome && network === 'mainnet') {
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
          setUtxoData(enriched);
          devLog('Annotated rare sats from background', {
            count: rareList.length,
            examples: rareList.slice(0, 5).map(r => ({ key: `${r.txid}:${r.vout}`, cats: r.rareCategories || [], hasRare: r.hasRareSats }))
          });
        }
      }
    } catch { /* ignore annotation failures */ }
    const sBal = spendableConfirmed.reduce((sum: number, u: any) => sum + (u.value || 0), 0);
    const pBal = spendableUnconfirmed.reduce((sum: number, u: any) => sum + (u.value || 0), 0);
    const aBal = unsafe.reduce((sum: number, u: any) => sum + (u.value || 0), 0);
    setSpendableBalance(sBal);
    setPendingBalance(pBal);
    setAssetLockedBalance(aBal);

    // Warm asset cache in background: map outpoints, HEAD content, parse text when relevant
    try {
      const simple = combined.map((u: any) => ({ txid: u.txid, vout: u.vout }));
      await primeAssetCacheForUtxos(
        simple,
        async (outpoint: string) => {
          const [txid, voutStr] = outpoint.split(':');
          const vout = Number(voutStr);
          return await resolveOutpointInscriptionIds(txid!, vout);
        },
        async (inscriptionId: string) => {
          // HEAD request via fetch; some servers may not support HEAD properly, fallback to GET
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
            } else {
              bitmapInfo = { kind: 'none', validation: { status: 'invalid' as const, reason: 'Not bitmap/parcel format' } };
            }
          }
          return { textSnippet, bitmapInfo };
        },
        {
          // Proactively cache small images and a thumbnail for instant UI rendering.
          // 1MB size cap prevents storing large assets; thumbnails are generated only when the DOM is available.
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
            } catch {
              return undefined;
            }
          }
        }
      );
    } catch {}
  };

  // Auto-fetch UTXOs and balance when address becomes available
  useEffect(() => {
    if (address) {
      // Prime from background snapshot for instant UI when available
      (async () => {
        try {
          const snap = await storage.get<any>('walletSnapshot');
          if (snap && snap.address === address && Array.isArray(snap.utxos)) {
            // Set directly; live fetch will refine shortly after
            setUtxoData(snap.utxos);
          }
        } catch {}
      })();
      handleFetchUtxos();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  // Subscribe to mempool.space blocks via WebSocket and refetch on new blocks
  useEffect(() => {
    if (!address) return;
    let ws: WebSocket | null = null;
    let alive = true;
    let lastRefetch = 0;
    const MIN_REFETCH_GAP_MS = 5000;

    const refetchThrottled = () => {
      const now = Date.now();
      if (now - lastRefetch < MIN_REFETCH_GAP_MS) return;
      lastRefetch = now;
      handleFetchUtxos();
    };

    try {
      ws = new WebSocket('wss://mempool.space/api/v1/ws');
      ws.onopen = () => {
        // Try subscribing to block notifications; ignore errors if protocol differs
        try { ws?.send(JSON.stringify({ action: 'want', data: ['blocks'] })); } catch {}
      };
      ws.onmessage = (ev) => {
        if (!alive) return;
        try {
          const msg = JSON.parse(ev.data);
          // Heuristics: any message containing blocks/height triggers refresh
          if (msg?.blocks || msg?.block || msg?.height || (Array.isArray(msg) && msg[0]?.height)) {
            refetchThrottled();
          }
        } catch {
          // Non-JSON payload: still refetch conservatively
          refetchThrottled();
        }
      };
      ws.onerror = () => { /* ignore; fallback polling will handle */ };
    } catch {
      // Ignore; fallback polling below
    }

    // Fallback periodic poll to catch missed updates
    const poll = setInterval(() => {
      if (!alive) return;
      refetchThrottled();
    }, 60000);

    return () => {
      alive = false;
      clearInterval(poll);
      try { ws?.close(); } catch {}
    };
  }, [address]);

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

  // When a mnemonic is provided (unlocked or onboarding complete), derive seed and address
  useEffect(() => {
    const run = async () => {
      if (!providedMnemonic) return;
      setMnemonic(providedMnemonic);
      const settings = (await storage.get<any>('settings')) || {};
      setNetwork(settings.network === 'testnet' ? 'testnet' : 'mainnet');
      const s = passphrase
        ? await mnemonicToSeedWithPassphrase(providedMnemonic, passphrase)
        : await mnemonicToSeed(providedMnemonic);
      setSeed(s);
      const addr = getTaprootAddress(s, accountIndex, { network: settings.network || 'mainnet', derivation: 'bip86' });
      setAddress(addr);
      try { await storage.set('currentAddress', addr); } catch {}

      // Derive and cache x-only pubkey for current account, and compute addresses for all profiles
      try {
        const coinType = (settings.network === 'testnet' ? 1 : 0);
        const bip32Factory = (bip32 as any).BIP32Factory(ecc);
        const root = bip32Factory.fromSeed(s);
        const node = root.derivePath(`m/86'/${coinType}'/${accountIndex}'/0/0`);
        const xOnly = node.publicKey.slice(1, 33);
        await storage.set('currentXOnly', Buffer.from(xOnly).toString('hex'));
      } catch {}

      try {
        const list = await getProfiles();
        const map: Record<string, string> = {};
        for (const p of list) {
          try {
            const a = getTaprootAddress(s, p.accountIndex, { network: settings.network || 'mainnet', derivation: 'bip86' });
            map[p.id] = a;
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

  return (
    <div>
      {address && (
        <div style={{ marginTop: 6 }}>
          {/* Compact address bar with profile selector */}
          <div className="row" ref={addrRef} style={{ position: 'relative', gap: 4, alignItems: 'center' }}>
            <button 
              className="btn-secondary" 
              onClick={() => setMenuOpen(o => !o)}
              style={{ 
                flex: 1, 
                padding: '6px 8px', 
                fontSize: 12, 
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              <code className="mono" style={{ fontSize: 11 }}>{truncateMiddle(address, 7, 5)}</code>
            </button>
            <button 
              onClick={() => navigator.clipboard.writeText(address)}
              style={{ padding: '6px 10px', fontSize: 12, flexShrink: 0 }}
            >
              Copy
            </button>
            {menuOpen && (
              <div className="menu" style={{ left: 0, right: 'auto', top: 'calc(100% + 4px)' }}>
                {profiles.map((p) => (
                  <button key={p.id} className="menu-item" onClick={() => handleSelectProfile(p.id)}>
                    {p.accountIndex + 1}. {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          
          {/* Inline compact balance display */}
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            gap: 12, 
            marginTop: 6, 
            padding: '6px 8px',
            background: 'rgba(255, 122, 24, 0.05)',
            borderRadius: 6,
            fontSize: 11
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ opacity: 0.7 }}>Spendable:</span>
              <span className="mono" style={{ fontWeight: 700, color: 'var(--ok)' }}>{spendableBalance.toLocaleString()}</span>
            </div>
            {(pendingBalance > 0 || assetLockedBalance > 0) && (
              <div style={{ opacity: 0.5, fontSize: 10 }}>|</div>
            )}
            {pendingBalance > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ opacity: 0.7 }}>Pending:</span>
                <span className="mono" style={{ fontWeight: 600, color: 'var(--warn)' }}>{pendingBalance.toLocaleString()}</span>
              </div>
            )}
            {assetLockedBalance > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ opacity: 0.7 }}>Assets:</span>
                <span className="mono" style={{ fontWeight: 600, opacity: 0.8 }}>{assetLockedBalance.toLocaleString()}</span>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Auto-refresh on address set and on new blocks; manual button removed */}
    </div>
  );
}
