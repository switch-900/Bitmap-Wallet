import React, { useEffect, useRef, useState } from 'react';
import { generateMnemonic, mnemonicToSeed, mnemonicToSeedWithPassphrase, getTaprootAddress } from '../utils/bitcoin';
import * as bip32 from 'bip32';
import * as ecc from '@bitcoinerlab/secp256k1';
import { filterSpendableUtxos } from '../utils/utxoFilter';
import { fetchUtxos } from '../utils/api';
import { primeAssetCacheForUtxos } from '../utils/assetDb';
import { resolveOutpointInscriptionIds, fetchInscriptionContent, parseBitmapOrParcelContent } from '../utils/inscriptions';
import { storage } from '../utils/storage';
import { getProfiles, getCurrentProfile, setCurrentProfile, WalletProfile } from '../utils/wallets';

export default function WalletManager({ setAddress, address, setUtxoData, mnemonic: providedMnemonic, passphrase, onLock, accountIndex = 0, onProfileChange }: any) {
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
    // Filter and tag UTXOs using utxoFilter.js
    const filtered = await filterSpendableUtxos(utxos, () => {}) as { spendable: any[]; unsafe: any[] };
    const spendable = filtered.spendable || [];
    const unsafe = filtered.unsafe || [];
    const spendableConfirmed = spendable.filter((u: any) => u?.status?.confirmed);
    const spendableUnconfirmed = spendable.filter((u: any) => !u?.status?.confirmed);
    // Sort: spendable first by value desc, then unsafe by value desc
    const combined = [...spendable].sort((a, b) => (b.value||0) - (a.value||0))
      .concat([...unsafe].sort((a, b) => (b.value||0) - (a.value||0)));
    setUtxoData(combined);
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
        <div className="mt-12">
          <div className="kv">
            <div>Address:</div>
            <div className="row" ref={addrRef} style={{ position: 'relative' }}>
              <button className="btn-secondary" onClick={() => setMenuOpen(o => !o)}>
                <code className="mono wrap-anywhere">{truncateMiddle(address)}</code>
              </button>
              <button onClick={() => navigator.clipboard.writeText(address)}>Copy</button>
              {menuOpen && (
                <div className="menu" style={{ left: 0, right: 'auto' }}>
                  {profiles.map((p) => (
                    <button key={p.id} className="menu-item" onClick={() => handleSelectProfile(p.id)}>
                      {p.accountIndex + 1}. {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="stats mt-12">
            <div className="stat">
              <div className="label">Spendable</div>
              <div className="value">{spendableBalance} sats</div>
            </div>
            <div className="stat">
              <div className="label">Pending</div>
              <div className="value">{pendingBalance} sats</div>
            </div>
            <div className="stat">
              <div className="label">Unspendable (assets)</div>
              <div className="value">{assetLockedBalance} sats</div>
            </div>
          </div>
          <div className="subtitle mt-8">Unconfirmed UTXOs and asset-bearing UTXOs are excluded from spendable.</div>
        </div>
      )}
      {/* Auto-refresh on address set and on new blocks; manual button removed */}
    </div>
  );
}
