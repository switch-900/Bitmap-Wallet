import React, { useState } from 'react';
import { signTransaction } from '../utils/bitcoin';
import { broadcastTx } from '../utils/api';

export default function TransactionBuilder({ utxoData, address }: { utxoData: any[], address: string }) {
  const [rawTx, setRawTx] = useState('');
  const [broadcastResult, setBroadcastResult] = useState('');

  const handleSign = () => {
    // TODO: implement transaction building and signing
    // For now, set a placeholder rawTx string
    setRawTx('0100000001...');
  };

  const handleBroadcast = async () => {
    if (!rawTx) return;
    const result = await broadcastTx(rawTx);
    setBroadcastResult(result);
  };

  return (
    <div>
      <h3>Transaction Builder</h3>
      <button onClick={handleSign}>Sign Transaction</button>
      {rawTx && <div>Raw TX: {rawTx}</div>}
      <button onClick={handleBroadcast} disabled={!rawTx}>Broadcast</button>
      {broadcastResult && <div>Broadcast Result: {broadcastResult}</div>}
    </div>
  );
}
