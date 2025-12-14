import React from 'react';

type InputInfo = { txid: string; vout: number; value?: number; scriptHex: string; address?: string };
type OutputInfo = { address?: string; value: number; scriptHex: string };

export type PsbtInfo = {
  outputs: OutputInfo[];
  inputs?: InputInfo[];
  totalOut: number;
  totalIn?: number;
  fee?: number;
  hasAssetRisk?: boolean;
  decoded?: any;
};

export function PsbtSummary({ info, multiCount }: { info: PsbtInfo; multiCount?: number }) {
  return (
    <div className="mt-12" style={{ display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0 }}>
      <div className="subtitle" style={{ marginBottom: 8 }}>PSBT summary</div>

      <div className="kv mt-8" style={{ minWidth: 0 }}>
        <div>Total outputs:</div>
        <div className="mono">{info.totalOut.toLocaleString()} sats</div>
        {typeof info.totalIn === 'number' && (
          <>
            <div>Total inputs:</div>
            <div className="mono">{info.totalIn.toLocaleString()} sats</div>
            <div>Estimated fee:</div>
            <div className="mono">{info.fee?.toLocaleString() || 0} sats</div>
          </>
        )}
      </div>

      {typeof multiCount === 'number' && multiCount > 1 && (
        <div className="mt-8" style={{ color: '#6b7280' }}>
          Showing the first PSBT of {multiCount} for preview.
        </div>
      )}

      {info.inputs && info.inputs.length > 0 && (
        <div className="mt-12" style={{ minWidth: 0 }}>
          <div className="subtitle" style={{ marginBottom: 8 }}>Inputs</div>
          <ul style={{ paddingLeft: 18, margin: '8px 0 0 0', listStyleType: 'disc' }}>
            {info.inputs.map((i, idx) => (
              <li key={idx} className="mono" style={{ overflowWrap: 'anywhere', fontSize: 12, marginBottom: 6, lineHeight: 1.5 }}>
                {i.txid.slice(0, 12)}…:{i.vout} → {typeof i.value === 'number' ? `${i.value.toLocaleString()} sats` : 'value unknown'} from {i.address?.slice(0, 20) || i.scriptHex.slice(0, 20)}…
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-12" style={{ minWidth: 0 }}>
        <div className="subtitle" style={{ marginBottom: 8 }}>Outputs</div>
        <ul style={{ paddingLeft: 18, margin: '8px 0 0 0', listStyleType: 'disc' }}>
          {info.outputs.map((o, idx) => (
            <li key={idx} className="mono" style={{ overflowWrap: 'anywhere', fontSize: 12, marginBottom: 6, lineHeight: 1.5 }}>
              {o.address?.slice(0, 30) || o.scriptHex.slice(0, 30)}… ← {o.value.toLocaleString()} sats
            </li>
          ))}
        </ul>
      </div>

      {info.totalOut === 0 && (
        <div className="mt-8" style={{ color: '#e11d48' }}>
          Warning: No outputs detected. Approving will effectively burn all inputs as fee.
        </div>
      )}

      {info.hasAssetRisk && (
        <div className="mt-8" style={{ color: '#b45309' }}>
          Warning: One or more inputs may carry inscriptions/assets. Review carefully before approving.
        </div>
      )}

      {info.decoded && (
        <div className="mt-12" style={{ minWidth: 0 }}>
          <div className="subtitle" style={{ marginBottom: 8 }}>Decoded PSBT (JSON)</div>
          <div className="card" style={{ padding: 12, maxHeight: 240, overflowY: 'auto', overflowX: 'hidden' }}>
            <pre
              className="mono"
              style={{ whiteSpace: 'pre-wrap', margin: 0, overflowWrap: 'anywhere', fontSize: 11, lineHeight: 1.4 }}
            >{JSON.stringify(info.decoded, null, 2)}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

export default PsbtSummary;
