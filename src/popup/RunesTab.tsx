import React from 'react';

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
    <div>
      <h3>Runes</h3>
      {runes?.length ? (
        <div>
          {runes.map((u: any, i: number) => {
            const op = `${u.txid}:${u.vout}`;
            const isSel = selected.has(op);
            return (
              <div key={i} className="card" style={{ padding: 8, marginBottom: 6, outline: selectionMode && isSel ? '2px solid var(--accent)' : undefined }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div className="mono" title={op}>TXID: {u.txid.slice(0, 10)}… VOUT: {u.vout}</div>
                    <div>Runes: {Object.keys(u.runes).length}</div>
                  </div>
                  {selectionMode && (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input type="checkbox" checked={isSel} onChange={() => onToggleSelect && onToggleSelect(op)} /> Select
                    </label>
                  )}
                </div>
                {selectionMode && isSel && (
                  <div className="mt-8">
                    <div className="subtitle">Destination</div>
                    <input type="text" placeholder="bc1… or tb1…" onChange={(e) => onSetDestination && onSetDestination(op, e.target.value)} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : <div>No runes found.</div>}
    </div>
  );
}
