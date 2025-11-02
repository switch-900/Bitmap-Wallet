import React from 'react';
export default function SpendableTab({ utxoData }: { utxoData: any }) {
  // Filter for spendable UTXOs
  const spendable = utxoData?.filter((u: any) => u.verified && u.isSafe);
  return (
    <div>
      <h3>Spendable UTXOs</h3>
      {spendable?.length ? (
        <ul>
          {spendable.map((u: any, i: number) => (
            <li key={i}>
              TXID: {u.txid}, VOUT: {u.vout}, Value: {u.value}
            </li>
          ))}
        </ul>
      ) : <div>No spendable UTXOs found.</div>}
    </div>
  );
}
