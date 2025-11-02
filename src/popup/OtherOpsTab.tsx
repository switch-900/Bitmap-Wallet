import React from 'react';
export default function OtherOpsTab({ utxoData }: { utxoData: any }) {
  // Filter for other OP_RETURNs
  const otherOps = utxoData?.filter((u: any) => u.hasGenericData);
  return (
    <div>
      <h3>Other OP_RETURNs</h3>
      {otherOps?.length ? (
        <ul>
          {otherOps.map((u: any, i: number) => (
            <li key={i}>
              TXID: {u.txid}, VOUT: {u.vout}, Generic Data: {u.hasGenericData ? 'Yes' : 'No'}
            </li>
          ))}
        </ul>
      ) : <div>No generic OP_RETURNs found.</div>}
    </div>
  );
}
