import React from 'react';
export default function SpendableTab({ utxoData }: { utxoData: any }) {
  // Filter for TRULY spendable UTXOs (verified clean, no assets including rare sats)
  const spendable = utxoData?.filter((u: any) => 
    u.verified && 
    u.isSafe && 
    !u.hasRareSats && 
    !u.hasInscriptions && 
    !u.hasRunes
  );
  
  return (
    <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Spendable UTXOs</h3>
        <span className="badge" style={{ fontSize: 12, padding: '3px 10px' }}>
          {spendable?.length || 0} UTXO{spendable?.length === 1 ? '' : 's'}
        </span>
      </div>
      {spendable?.length ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {spendable.map((u: any, i: number) => {
            const op = `${u.txid}:${u.vout}`;
            return (
              <div
                key={i}
                className="card"
                style={{
                  padding: 12,
                  display: 'grid',
                  gap: 8,
                  position: 'relative',
                }}
              >
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" title={op} style={{ overflowWrap: 'anywhere', fontSize: 12 }}>
                      {u.txid.slice(0, 10)}…:{u.vout}
                    </div>
                    <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge badge-safe" style={{ fontSize: 11 }}>Safe</span>
                      <span className="mono" style={{ fontSize: 12, opacity: 0.8 }}>{u.value.toLocaleString()} sats</span>
                    </div>
                  </div>
                </div>
                {u.safetyReason && (
                  <div style={{ fontSize: 11, opacity: 0.7 }}>
                    {u.safetyReason}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card empty-state">
          <div className="empty-title">No spendable UTXOs</div>
          <div className="empty-desc">All UTXOs contain assets (inscriptions, runes, or rare sats) and should not be spent as fees.</div>
        </div>
      )}
    </div>
  );
}
