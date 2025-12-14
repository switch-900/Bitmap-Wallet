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
    <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Transaction Builder</h3>
        <span className="badge" style={{ fontSize: 12, padding: '3px 10px' }}>Advanced</span>
      </div>
      <div className="card" style={{ padding: 12 }}>
        <div className="row" style={{ alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <div style={{ fontSize: 18 }}>🚧</div>
          <div style={{ fontWeight: 600 }}>Manual transaction builder</div>
        </div>
        <div style={{ fontSize: 13, opacity: 0.8, marginBottom: 12 }}>
          Build and sign raw Bitcoin transactions manually.
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={handleSign}>Sign Transaction</button>
          <button className="btn-secondary" onClick={handleBroadcast} disabled={!rawTx}>Broadcast</button>
        </div>
        {rawTx && (
          <div style={{ marginTop: 12 }}>
            <div className="subtitle" style={{ marginBottom: 6 }}>Raw Transaction</div>
            <div className="mono" style={{ fontSize: 11, padding: 10, background: 'rgba(0,0,0,0.3)', borderRadius: 8, overflowWrap: 'anywhere' }}>
              {rawTx}
            </div>
          </div>
        )}
        {broadcastResult && (
          <div style={{ marginTop: 12 }}>
            <div className="subtitle" style={{ marginBottom: 6 }}>Broadcast Result</div>
            <div className="mono" style={{ fontSize: 11, padding: 10, background: 'rgba(16, 185, 129, 0.1)', borderRadius: 8, overflowWrap: 'anywhere' }}>
              {broadcastResult}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
