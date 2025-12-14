import React, { useMemo, useState, useEffect } from 'react';
import VaultPadlock from '../components/VaultPadlock';

type Props = {
  utxoData: any[];
  selectionMode?: boolean;
  selectedKeys?: string[];
  onToggleSelect?: (outpoint: string) => void;
  onSetDestination?: (outpoint: string, to: string) => void;
};

// Limit classification per UTXO to avoid heavy computation if large rare sat arrays appear
const MAX_SATS_PER_UTXO = 50;

function CategoryBadges({ cats }: { cats: string[] }) {
  if (!cats.length) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
      {cats.map(c => (
        <span
          key={c}
          style={{
            background: '#1e3a8a',
            color: 'white',
            padding: '2px 6px',
            borderRadius: 4,
            fontSize: 11,
            lineHeight: 1.2,
            letterSpacing: '.3px'
          }}
          title={c}
        >{c}</span>
      ))}
    </div>
  );
}

export default function RareSatsTab({ utxoData, selectionMode = false, selectedKeys = [], onToggleSelect, onSetDestination }: Props) {
  // Rare sats are now detected and categorized exclusively via the Magic Eden API (background.ts).
  const rareUtxos = useMemo(() => (utxoData || []).filter((u: any) => {
    const byRanges = Array.isArray(u.rareSats) && u.rareSats.length > 0;
    const byBgCats = Array.isArray(u.rareCategories) && u.rareCategories.length > 0;
    const byFlag = !!u.hasRareSats;
    return byRanges || byBgCats || byFlag;
  }), [utxoData]);
  const selected = useMemo(() => new Set(selectedKeys || []), [selectedKeys]);
  
  // State to hold categories coming from background (Magic Eden API)
  const [classifications, setClassifications] = useState<Record<string, { categories: string[]; sampleCount: number; truncated: boolean }>>({});

  // Fallback: if utxoData has no rare annotations yet, fetch from background once and overlay locally
  useEffect(() => {
    let done = false;
    const needOverlay = (utxoData || []).some((u: any) => !u.rareCategories && !u.rareSats && !u.hasRareSats);
    if (!needOverlay) return;
    (async () => {
      try {
        const hasChrome = typeof chrome !== 'undefined' && !!(chrome as any)?.runtime?.sendMessage;
        if (!hasChrome) return;
        const resp: any = await new Promise((resolve) => {
          chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_REQUEST', method: 'getRareSats' }, (r) => resolve(r));
        });
        const list: Array<{ txid: string; vout: number; hasRareSats: boolean; rareCategories?: string[] }> = (resp?.result || []);
        if (!Array.isArray(list) || !list.length) return;
        const map = new Map<string, { categories: string[] }>();
        for (const r of list) if (r.hasRareSats && (r.rareCategories?.length)) map.set(`${r.txid}:${r.vout}`, { categories: r.rareCategories! });
        if (!map.size) return;
        setClassifications(prev => {
          const next = { ...prev };
          for (const [k, v] of map.entries()) {
            if (!next[k]) next[k] = { categories: v.categories, sampleCount: 0, truncated: false };
          }
          return next;
        });
      } catch {}
      finally { done = true; }
    })();
    return () => { done = true; };
  }, [utxoData]);

  return (
    <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Rare Sats</h3>
        <span className="badge badge-rare" style={{ fontSize: 12, padding: '3px 10px' }}>
          {rareUtxos.length} UTXO{rareUtxos.length === 1 ? '' : 's'}
        </span>
      </div>
      {rareUtxos.length ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {rareUtxos.map((u: any, i: number) => {
            const op = `${u.txid}:${u.vout}`;
            const isSel = selected.has(op);
            const { categories = [], sampleCount = 0, truncated = false } = classifications[op] || {};
            
            return (
              <div
                key={i}
                className="card"
                style={{
                  padding: 12,
                  outline: selectionMode && isSel ? '2px solid var(--accent)' : undefined,
                  position: 'relative',
                  display: 'grid',
                  gap: 8,
                }}
              >
                <VaultPadlock outpoint={op} />
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" title={op} style={{ overflowWrap: 'anywhere', fontSize: 12 }}>
                      {u.txid.slice(0, 10)}…:{u.vout}
                    </div>
                    <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ background: '#9333ea', color: 'white', borderRadius: 6, padding: '2px 8px', fontSize: 12 }}>💎 Rare Sats</span>
                      {typeof u.value === 'number' && (
                        <span className="mono" style={{ fontSize: 12, opacity: 0.8 }}>{u.value} sats</span>
                      )}
                    </div>
                    {categories.length > 0 && <CategoryBadges cats={categories} />}
                  </div>
                  {selectionMode && (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                      <input type="checkbox" checked={isSel} onChange={() => onToggleSelect && onToggleSelect(op)} />
                      <span style={{ fontSize: 14 }}>Select</span>
                    </label>
                  )}
                </div>
                {sampleCount > 0 && (
                  <div style={{ fontSize: 11, opacity: 0.7 }}>
                    Classified {sampleCount}{truncated && Array.isArray(u.rareSats) ? ` of ${u.rareSats.length}` : ''} sats
                  </div>
                )}
                {selectionMode && isSel && (
                  <div className="mt-8" style={{ display: 'grid', gap: 6 }}>
                    <div className="subtitle" style={{ marginBottom: 2 }}>Destination</div>
                    <input
                      type="text"
                      placeholder="bc1… or tb1…"
                      onChange={(e) => onSetDestination && onSetDestination(op, e.target.value)}
                    />
                    <div style={{ fontSize: 12, opacity: 0.75 }}>
                      Enter the recipient address to send this rare sat UTXO.
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card" style={{ padding: 12 }}>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <div style={{ fontSize: 18 }}>💎</div>
            <div style={{ fontWeight: 600 }}>No rare sats found</div>
          </div>
          <div style={{ marginTop: 6, fontSize: 13, opacity: 0.8 }}>
            We didn’t detect any rare sat categories on your UTXOs.
          </div>
        </div>
      )}
    </div>
  );
}
