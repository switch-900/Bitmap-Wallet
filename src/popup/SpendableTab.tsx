import React from 'react';
import { isAssetVaulted } from '../utils/vault';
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
                <VaultInlineLock outpoint={op} />
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" title={op} style={{ overflowWrap: 'anywhere', fontSize: 12 }}>
                      {u.txid.slice(0, 10)}…:{u.vout}
                    </div>
                    <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ background: '#10b981', color: 'white', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 600 }}>✓ Safe</span>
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
        <div className="card" style={{ padding: 12 }}>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <div style={{ fontSize: 18 }}>💰</div>
            <div style={{ fontWeight: 600 }}>No spendable UTXOs found</div>
          </div>
          <div style={{ marginTop: 6, fontSize: 13, opacity: 0.8 }}>
            All UTXOs contain assets (inscriptions, runes, or rare sats) and should not be spent as fees.
          </div>
        </div>
      )}
    </div>
  );
}
function VaultInlineLock({ outpoint }: { outpoint: string }) {
  const [vaulted, setVaulted] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    (async () => { try { const v = await isAssetVaulted(outpoint); if (alive) setVaulted(v); } catch { if (alive) setVaulted(false); } })();
    return () => { alive = false; };
  }, [outpoint]);
  if (!vaulted) return null;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden>
      <path d="M12 1a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V6a5 5 0 0 0-5-5zm-3 8V6a3 3 0 1 1 6 0v3H9z"/>
    </svg>
  );
}
