import React from 'react';

export default function AssetViewer({ utxoData }: { utxoData: any[] }) {
  const bitmaps = utxoData.filter(u => u.bitmaps);

  return (
    <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Asset Viewer</h3>
        <div className="row" style={{ alignItems: 'center', gap: 8 }}>
          <span className="badge" style={{ fontSize: 12, padding: '3px 10px' }}>
            {bitmaps.length} bitmap{bitmaps.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {bitmaps.length ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {bitmaps.map((u, i) => {
            const key = `${u.txid}:${u.vout}`;
            return (
              <div key={i} className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0, display: 'grid', gap: 4 }}>
                    <code className="mono" title={key} style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                      {u.txid?.slice(0,10)}…:{u.vout}
                    </code>
                    <span style={{ fontSize: 11, opacity: 0.8 }}>Bitmaps: {JSON.stringify(u.bitmaps)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card" style={{ padding: 12 }}>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <div style={{ fontWeight: 600 }}>No bitmaps found</div>
          </div>
          <div style={{ marginTop: 6, fontSize: 13, opacity: 0.8 }}>
            Bitmap assets will appear here when they are detected in your wallet.
          </div>
        </div>
      )}
    </div>
  );
}
