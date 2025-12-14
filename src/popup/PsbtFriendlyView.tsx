import React from 'react';

export type InputRow = { txid: string; vout: number; value?: number; scriptHex: string; address?: string };
export type OutputRow = { address?: string; value: number; scriptHex: string };

export type AssetInput = { txid: string; vout: number; value: number; assets: { hasInscriptions?: boolean; hasRunes?: boolean; hasAlkanes?: boolean; hasRareSats?: boolean } };
export type AssetOutput = { index: number; value: number; address?: string };

function AssetBadges({ assets }: { assets?: AssetInput['assets'] }) {
  if (!assets) return null;
  const items: Array<{ label: string; show: boolean; bg: string; icon: string }> = [
    { label: 'Inscription', show: !!assets.hasInscriptions, bg: '#f59e0b', icon: '📝' },
    { label: 'Runes', show: !!assets.hasRunes, bg: '#8b5cf6', icon: '🏛️' },
    { label: 'Alkanes', show: !!assets.hasAlkanes, bg: '#10b981', icon: '⚗️' },
    { label: 'Rare Sats', show: !!assets.hasRareSats, bg: '#ec4899', icon: '💎' },
  ];
  const visible = items.filter(i => i.show);
  if (visible.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {visible.map((it) => (
        <span key={it.label} style={{ background: it.bg, color: 'white', padding: '2px 6px', borderRadius: 4, fontSize: 11 }}>
          {it.icon} {it.label}
        </span>
      ))}
    </div>
  );
}

export default function PsbtFriendlyView({
  inputs,
  outputs,
  totalIn,
  totalOut,
  fee,
  assetInputs,
  assetOutputs,
  multiCount,
}: {
  inputs?: InputRow[];
  outputs: OutputRow[];
  totalIn?: number;
  totalOut: number;
  fee?: number;
  assetInputs?: AssetInput[];
  assetOutputs?: AssetOutput[];
  multiCount?: number;
}) {
  const assetInputsKeyed = React.useMemo(() => {
    const m = new Map<string, AssetInput>();
    (assetInputs || []).forEach(ai => m.set(`${ai.txid}:${ai.vout}`, ai));
    return m;
  }, [assetInputs]);

  const assetOutputIndexes = React.useMemo(() => new Set((assetOutputs || []).map(a => a.index)), [assetOutputs]);

  return (
    <div className="mt-12" style={{ display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0 }}>
      <div className="subtitle" style={{ marginBottom: 8 }}>Transaction overview</div>
      <div className="kv mt-8">
        <div>Total outputs:</div>
        <div className="mono">{totalOut.toLocaleString()} sats</div>
        {typeof totalIn === 'number' && (
          <>
            <div>Total inputs:</div>
            <div className="mono">{totalIn.toLocaleString()} sats</div>
            <div>Estimated fee:</div>
            <div className="mono">{typeof fee === 'number' ? `${fee.toLocaleString()} sats` : '—'}</div>
          </>
        )}
      </div>

      {typeof multiCount === 'number' && multiCount > 1 && (
        <div className="mt-8" style={{ color: '#6b7280' }}>
          Showing the first PSBT of {multiCount} for preview.
        </div>
      )}

      {inputs && inputs.length > 0 && (
        <div className="mt-12" style={{ minWidth: 0 }}>
          <div className="subtitle" style={{ marginBottom: 8 }}>Inputs</div>
          <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
            {inputs.map((i, idx) => {
              const key = `${i.txid}:${i.vout}`;
              const ai = assetInputsKeyed.get(key);
              return (
                <div key={idx} className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                      {i.txid.slice(0, 10)}…:{i.vout}
                    </div>
                    <div className="mono" style={{ fontSize: 11, opacity: 0.7, overflowWrap: 'anywhere', marginTop: 2 }}>
                      from {i.address ? i.address.slice(0, 20) + '…' : i.scriptHex.slice(0, 20) + '…'}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div className="mono" style={{ fontSize: 12 }}>{typeof i.value === 'number' ? `${i.value.toLocaleString()} sats` : '—'}</div>
                    <AssetBadges assets={ai?.assets} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-12" style={{ minWidth: 0 }}>
        <div className="subtitle" style={{ marginBottom: 8 }}>Outputs</div>
        <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
          {outputs.map((o, idx) => (
            <div key={idx} className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div className="mono" style={{ minWidth: 0, overflowWrap: 'anywhere', fontSize: 11 }}>
                {o.address ? o.address.slice(0, 30) + (o.address.length > 30 ? '…' : '') : o.scriptHex.slice(0, 30) + '…'}
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div className="mono" style={{ fontSize: 12 }}>{o.value.toLocaleString()} sats</div>
                {assetOutputIndexes.has(idx) && (
                  <div style={{ marginTop: 4, fontSize: 11, background: '#2563eb', color: 'white', padding: '3px 8px', borderRadius: 6, fontWeight: 600 }}>
                    📦 Asset postage
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {totalOut === 0 && (
        <div className="mt-8" style={{ color: '#e11d48' }}>
          Warning: No outputs detected. Approving will effectively burn all inputs as fee.
        </div>
      )}
    </div>
  );
}
