import React from 'react';
export default function AssetViewer({ utxoData }: { utxoData: any[] }) {
  // Example: show bitmaps, parcels, etc.
  const bitmaps = utxoData.filter(u => u.bitmaps);
  return (
    <div>
      <h3>Asset Viewer</h3>
      {bitmaps.length ? (
        <ul>
          {bitmaps.map((u, i) => (
            <li key={i}>TXID: {u.txid}, VOUT: {u.vout}, Bitmaps: {JSON.stringify(u.bitmaps)}</li>
          ))}
        </ul>
      ) : <div>No bitmaps found.</div>}
    </div>
  );
}
