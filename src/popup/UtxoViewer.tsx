import React, { useState, useEffect } from 'react';
import VaultPadlock from './components/VaultPadlock';

type Props = {
  utxoData: any[];
  selectionMode?: boolean;
  selectedKeys?: string[];
  onToggleSelect?: (outpoint: string) => void;
};

export default function UtxoViewer({ utxoData, selectionMode = false, selectedKeys = [], onToggleSelect }: Props) {
  const [classifications, setClassifications] = useState<Record<string, { categories: string[]; sampleCount: number; truncated: boolean }>>({});

  useEffect(() => {
    async function classifyAll() {
      const results: Record<string, { categories: string[]; sampleCount: number; truncated: boolean }> = {};
      
      for (const u of utxoData) {
        const op = `${u.txid}:${u.vout}`;
        // Prefer categories provided by background (Magic Eden) when available
        if (Array.isArray(u.rareCategories) && u.rareCategories.length > 0) {
          results[op] = { categories: u.rareCategories, sampleCount: 0, truncated: false };
        } else if (u.hasRareSats) {
          // We know it's rare but have no category detail
          results[op] = { categories: [], sampleCount: 0, truncated: false };
        }
      }
      
      setClassifications(results);
    }
    
    if (utxoData.length > 0) {
      classifyAll();
    }
  }, [utxoData]);

  const selected = new Set(selectedKeys || []);

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {utxoData.map((u: any, i: number) => {
        const op = `${u.txid}:${u.vout}`;
        const isSel = selected.has(op);
        const hasRare = (Array.isArray(u.rareCategories) && u.rareCategories.length > 0) || (u.rareSats && u.rareSats.length > 0) || !!u.hasRareSats;
        const rare = classifications[op] || { categories: [], sampleCount: 0, truncated: false };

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
                <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {hasRare && (
                    <span className="badge badge-rare" style={{ fontSize: 11, fontWeight: 600 }}>
                      💎 Rare Sats
                    </span>
                  )}
                  {typeof u.value === 'number' && (
                    <span className="mono" style={{ fontSize: 12, opacity: 0.8 }}>{u.value.toLocaleString()} sats</span>
                  )}
                </div>
                {hasRare && rare.categories.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                    {rare.categories.map((c: string) => (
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
                )}
              </div>
              {selectionMode && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={isSel} onChange={() => onToggleSelect && onToggleSelect(op)} />
                  <span style={{ fontSize: 14 }}>Select</span>
                </label>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
