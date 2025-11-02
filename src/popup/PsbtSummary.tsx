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
      <div className="subtitle">PSBT summary</div>

      <div className="kv mt-8" style={{ minWidth: 0 }}>
        <div>Total outputs:</div>
        <div>{info.totalOut} sats</div>
        {typeof info.totalIn === 'number' && (
          <>
            <div>Total inputs:</div>
            <div>{info.totalIn} sats</div>
            <div>Estimated fee:</div>
            <div>{info.fee} sats</div>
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
          <div className="subtitle">Inputs</div>
          <ul style={{ paddingLeft: 18, margin: 0 }}>
            {info.inputs.map((i, idx) => (
              <li key={idx} className="mono" style={{ overflowWrap: 'anywhere' }}>
                {i.txid}:{i.vout} → {typeof i.value === 'number' ? `${i.value} sats` : 'value unknown'} from {i.address || i.scriptHex}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-8" style={{ minWidth: 0 }}>
        <div className="subtitle">Outputs</div>
        <ul style={{ paddingLeft: 18, margin: 0 }}>
          {info.outputs.map((o, idx) => (
            <li key={idx} className="mono" style={{ overflowWrap: 'anywhere' }}>
              {o.address || o.scriptHex} ← {o.value} sats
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
          <div className="subtitle">Decoded PSBT (JSON)</div>
          <div className="card" style={{ maxHeight: 240, overflowY: 'auto', overflowX: 'hidden' }}>
            <pre
              className="mono"
              style={{ whiteSpace: 'pre-wrap', margin: 0, overflowWrap: 'anywhere' }}
            >{JSON.stringify(info.decoded, null, 2)}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

export default PsbtSummary;
