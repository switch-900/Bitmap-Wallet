import React from 'react';

type InputInfo = { txid: string; vout: number; value?: number; scriptHex: string; address?: string; sighashType?: number };
type OutputInfo = { address?: string; value: number; scriptHex: string };

export type PsbtInfo = {
  outputs: OutputInfo[];
  inputs?: InputInfo[];
  totalOut: number;
  totalIn?: number;
  fee?: number;
  hasAssetRisk?: boolean;
  decoded?: any;
  /** Virtual size of the transaction in vBytes (for fee-rate calculation) */
  vsize?: number;
  /** Hex-encoded raw PSBT for export */
  psbtHex?: string;
  /** Base64-encoded raw PSBT for export */
  psbtBase64?: string;
  /** Set of user's own addresses for change detection */
  walletAddresses?: Set<string>;
};

// Sighash type labels
const SIGHASH_LABELS: Record<number, string> = {
  0x01: 'ALL',
  0x02: 'NONE',
  0x03: 'SINGLE',
  0x81: 'ALL|ANYONECANPAY',
  0x82: 'NONE|ANYONECANPAY',
  0x83: 'SINGLE|ANYONECANPAY',
};

// Fee sanity thresholds
const FEE_WARN_PERCENT = 10; // warn if fee > 10% of total output value
const FEE_RATE_WARN_SAT_VB = 500; // warn if fee rate > 500 sat/vB

export function PsbtSummary({ info, multiCount }: { info: PsbtInfo; multiCount?: number }) {
  const feeRate = (typeof info.fee === 'number' && info.vsize && info.vsize > 0)
    ? (info.fee / info.vsize).toFixed(1)
    : null;

  // Fee sanity checks
  const feeHighPercent = (typeof info.fee === 'number' && info.totalOut > 0)
    ? (info.fee / info.totalOut * 100) > FEE_WARN_PERCENT
    : false;
  const feeHighRate = feeRate !== null && parseFloat(feeRate) > FEE_RATE_WARN_SAT_VB;

  // Change output detection
  const walletAddrs = info.walletAddresses || new Set<string>();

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
            <div className="mono">{info.fee?.toLocaleString() || 0} sats{feeRate ? ` (${feeRate} sat/vB)` : ''}</div>
          </>
        )}
      </div>

      {feeHighPercent && (
        <div className="mt-8" style={{ color: '#e67e22', fontSize: 13 }}>
          ⚠️ Fee is more than {FEE_WARN_PERCENT}% of the total output value. This may be excessive.
        </div>
      )}
      {feeHighRate && (
        <div className="mt-8" style={{ color: '#e67e22', fontSize: 13 }}>
          ⚠️ Fee rate ({feeRate} sat/vB) is unusually high. Double-check before approving.
        </div>
      )}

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
                {typeof i.sighashType === 'number' && i.sighashType !== 0 && (
                  <span style={{ marginLeft: 6, color: '#8b5cf6', fontSize: 11 }}>
                    [{SIGHASH_LABELS[i.sighashType] || `0x${i.sighashType.toString(16)}`}]
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-12" style={{ minWidth: 0 }}>
        <div className="subtitle" style={{ marginBottom: 8 }}>Outputs</div>
        <ul style={{ paddingLeft: 18, margin: '8px 0 0 0', listStyleType: 'disc' }}>
          {info.outputs.map((o, idx) => {
            const isChange = o.address ? walletAddrs.has(o.address) : false;
            return (
              <li key={idx} className="mono" style={{ overflowWrap: 'anywhere', fontSize: 12, marginBottom: 6, lineHeight: 1.5 }}>
                {o.address?.slice(0, 30) || o.scriptHex.slice(0, 30)}… ← {o.value.toLocaleString()} sats
                {isChange && (
                  <span style={{ marginLeft: 6, background: '#2563eb', color: 'white', padding: '1px 6px', borderRadius: 4, fontSize: 10 }}>
                    CHANGE
                  </span>
                )}
              </li>
            );
          })}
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

      {/* PSBT Export buttons */}
      {(info.psbtHex || info.psbtBase64) && (
        <div className="mt-12" style={{ display: 'flex', gap: 8 }}>
          {info.psbtBase64 && (
            <button
              className="btn-secondary"
              style={{ fontSize: 12, padding: '6px 10px' }}
              onClick={() => { navigator.clipboard.writeText(info.psbtBase64!); }}
            >
              Copy Base64
            </button>
          )}
          {info.psbtHex && (
            <button
              className="btn-secondary"
              style={{ fontSize: 12, padding: '6px 10px' }}
              onClick={() => { navigator.clipboard.writeText(info.psbtHex!); }}
            >
              Copy Hex
            </button>
          )}
          {info.psbtBase64 && (
            <button
              className="btn-secondary"
              style={{ fontSize: 12, padding: '6px 10px' }}
              onClick={() => {
                const blob = new Blob([info.psbtBase64!], { type: 'text/plain' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'transaction.psbt';
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download .psbt
            </button>
          )}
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
