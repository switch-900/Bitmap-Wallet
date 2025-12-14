import React from 'react';
import VaultPadlock from './components/VaultPadlock';

type Props = {
  utxoData: any[];
  selectionMode?: boolean;
  selectedKeys?: string[];
  onToggleSelect?: (outpoint: string) => void;
  onSetDestination?: (outpoint: string, to: string) => void;
};

export default function RunesTab({ utxoData, selectionMode = false, selectedKeys = [], onToggleSelect, onSetDestination }: Props) {
  // Filter for runes
  const runes = utxoData?.filter((u: any) => u.runes && Object.keys(u.runes).length);
  const selected = new Set(selectedKeys || []);
  
  return (
    <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Runes</h3>
        <span className="badge" style={{ fontSize: 12, padding: '3px 10px' }}>
          {runes?.length || 0} UTXO{runes?.length === 1 ? '' : 's'}
        </span>
      </div>
      {runes?.length ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {runes.map((u: any, i: number) => {
            const op = `${u.txid}:${u.vout}`;
            const isSel = selected.has(op);
            const runeCount = Object.keys(u.runes).length;
            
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
                  transition: 'all 0.15s ease'
                }}
              >
                <VaultPadlock outpoint={op} />
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" title={op} style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                      {u.txid.slice(0, 10)}…:{u.vout}
                    </div>
                    <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge badge-rune" style={{ fontSize: 11 }}>
                        ᚱ {runeCount} Rune{runeCount === 1 ? '' : 's'}
                      </span>
                      {typeof u.value === 'number' && (
                        <span className="mono" style={{ fontSize: 12, opacity: 0.8 }}>{u.value.toLocaleString()} sats</span>
                      )}
                    </div>
                  </div>
                  {selectionMode && (
                    <label 
                      style={{ 
                        display: 'inline-flex', 
                        alignItems: 'center', 
                        gap: 8, 
                        cursor: 'pointer',
                        flexShrink: 0
                      }}
                    >
                      <input 
                        type="checkbox" 
                        checked={isSel} 
                        onChange={() => onToggleSelect && onToggleSelect(op)} 
                      />
                      <span style={{ fontSize: 14 }}>Select</span>
                    </label>
                  )}
                </div>
                {selectionMode && isSel && (
                  <div className="mt-8" style={{ display: 'grid', gap: 6 }}>
                    <div className="subtitle" style={{ marginBottom: 2 }}>Destination Address</div>
                    <input 
                      type="text" 
                      placeholder="bc1… or tb1…" 
                      onChange={(e) => onSetDestination && onSetDestination(op, e.target.value)} 
                    />
                    <div style={{ fontSize: 12, opacity: 0.75 }}>
                      Enter the recipient address to send this rune UTXO.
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
            <div style={{ fontSize: 18 }}>ᚱ</div>
            <div style={{ fontWeight: 600 }}>No runes found</div>
          </div>
          <div style={{ marginTop: 6, fontSize: 13, opacity: 0.8 }}>
            Runes will appear here when you receive them in your wallet.
          </div>
        </div>
      )}
    </div>
  );
}

// moved to reusable component
