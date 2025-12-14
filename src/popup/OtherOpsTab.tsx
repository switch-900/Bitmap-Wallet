import React from 'react';
import VaultPadlock from './components/VaultPadlock';

export default function OtherOpsTab({ utxoData }: { utxoData: any }) {
  // Filter for other OP_RETURNs
  const otherOps = utxoData?.filter((u: any) => u.hasGenericData);
  return (
    <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Other OP_RETURNs</h3>
        <span className="badge" style={{ fontSize: 12, padding: '3px 10px' }}>
          {otherOps?.length || 0} UTXO{otherOps?.length === 1 ? '' : 's'}
        </span>
      </div>
      {otherOps?.length ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {otherOps.map((u: any, i: number) => {
            const op = `${u.txid}:${u.vout}`;
            return (
              <div key={i} className="card" style={{ padding: 12, position: 'relative', display: 'grid', gap: 8 }}>
                <VaultPadlock outpoint={op} />
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" title={op} style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                      {u.txid.slice(0, 10)}…:{u.vout}
                    </div>
                    <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge" style={{ fontSize: 11, background: 'rgba(59, 130, 246, 0.15)', color: '#93c5fd', borderColor: 'rgba(59, 130, 246, 0.3)' }}>
                        📝 OP_RETURN
                      </span>
                      {typeof u.value === 'number' && (
                        <span className="mono" style={{ fontSize: 12, opacity: 0.8 }}>{u.value.toLocaleString()} sats</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card" style={{ padding: 12 }}>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <div style={{ fontSize: 18 }}>📝</div>
            <div style={{ fontWeight: 600 }}>No generic OP_RETURNs found</div>
          </div>
          <div style={{ marginTop: 6, fontSize: 13, opacity: 0.8 }}>
            Generic OP_RETURN data will appear here when detected in your UTXOs.
          </div>
        </div>
      )}
    </div>
  );
}
