import React from 'react';
export default function UtxoViewer({ utxoData }: { utxoData: any[] }) {
  return (
    <div>
      <h3>UTXO Viewer</h3>
      {utxoData.length ? (
        <ul>
          {utxoData.map((u, i) => (
            <li key={i}>TXID: {u.txid}, VOUT: {u.vout}, Value: {u.value}</li>
          ))}
        </ul>
      ) : <div>No UTXOs found.</div>}
    </div>
  );
}
