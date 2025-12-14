import React from 'react';

type InputInfo = { txid: string; vout: number; value?: number; scriptHex: string; address?: string };
type OutputInfo = { address?: string; value: number; scriptHex: string };

export type AssetInput = { txid: string; vout: number; value: number; assets: { hasInscriptions?: boolean; hasRunes?: boolean; hasAlkanes?: boolean; hasRareSats?: boolean } };
export type AssetOutput = { index: number; value: number; address?: string };

export default function PsbtFriendlyView({
  inputs = [],
  outputs = [],
  totalIn,
  totalOut,
  fee,
  assetInputs = [],
  assetOutputs = [],
  multiCount,
}: {
  inputs?: InputInfo[];
  outputs: OutputInfo[];
  totalIn?: number;
  totalOut: number;
  fee?: number;
  assetInputs?: AssetInput[];
  assetOutputs?: AssetOutput[];
  multiCount?: number;
}) {
  const assetInputKey = new Set(assetInputs.map(ai => `${ai.txid}:${ai.vout}`));
  const assetOutputIndex = new Set(assetOutputs.map(ao => ao.index));

  function AssetBadges({ assets }: { assets?: AssetInput['assets'] }) {
    if (!assets) return null;
    const items: React.ReactNode[] = [];
    if (assets.hasInscriptions) items.push(<span key="i" className="badge" style={{ backgroundColor: '#f59e0b' }}>Inscription</span>);
    if (assets.hasRunes) items.push(<span key="r" className="badge" style={{ backgroundColor: '#8b5cf6' }}>Runes</span>);
    if (assets.hasAlkanes) items.push(<span key="a" className="badge" style={{ backgroundColor: '#10b981' }}>Alkanes</span>);
    if (assets.hasRareSats) items.push(<span key="s" className="badge" style={{ backgroundColor: '#ec4899' }}>Rare Sats</span>);
    if (items.length === 0) return null;
    return <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>{items}</div>;
  }

  return (
    <div className="mt-8" style={{ display: 'grid', gap: 12 }}>
      <div className="card" style={{ display: 'grid', gap: 8 }}>
        <div className="subtitle">Overview</div>
        <div className="kv">
          <div>Outputs:</div><div>{totalOut} sats</div>
          {typeof totalIn === 'number' && (
            <>
              <div>Inputs:</div><div>{totalIn} sats</div>
              <div>Estimated fee:</div><div>{typeof fee === 'number' ? `${fee} sats` : 'n/a'}</div>
            </>
          )}
        </div>
        {typeof multiCount === 'number' && multiCount > 1 && (
          <div style={{ color: '#6b7280' }}>Showing the first PSBT of {multiCount} for preview.</div>
        )}
      </div>

      {inputs && inputs.length > 0 && (
        <div className="card" style={{ display: 'grid', gap: 8 }}>
          <div className="subtitle">Inputs</div>
          <div style={{ display: 'grid', gap: 6 }}>
            {inputs.map((i, idx) => {
              const key = `${i.txid}:${i.vout}`;
              const ai = assetInputs.find(x => `${x.txid}:${x.vout}` === key);
              return (
                <div key={idx} className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div className="col" style={{ gap: 2, minWidth: 0 }}>
                    <div className="mono" title={key} style={{ overflowWrap: 'anywhere' }}>#{idx} {key}</div>
                    <div className="mono" style={{ fontSize: 12, opacity: 0.85, overflowWrap: 'anywhere' }}>{i.address || i.scriptHex}</div>
                  </div>
                  <div className="col" style={{ alignItems: 'flex-end' }}>
                    <div className="badge" title="Value">{typeof i.value === 'number' ? `${i.value} sats` : 'value unknown'}</div>
                    <AssetBadges assets={ai?.assets} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card" style={{ display: 'grid', gap: 8 }}>
        <div className="subtitle">Outputs</div>
        <div style={{ display: 'grid', gap: 6 }}>
          {outputs.map((o, idx) => (
            <div key={idx} className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <div className="col" style={{ gap: 2, minWidth: 0 }}>
                <div className="mono" style={{ overflowWrap: 'anywhere' }}>#{idx}</div>
                <div className="mono" style={{ fontSize: 12, opacity: 0.85, overflowWrap: 'anywhere' }}>{o.address || o.scriptHex}</div>
              </div>
              <div className="col" style={{ alignItems: 'flex-end' }}>
                <div className="badge">{o.value} sats</div>
                {assetOutputIndex.has(idx) && (
                  <div className="row" style={{ gap: 4 }}>
                    <span className="badge" style={{ backgroundColor: '#2563eb' }}>Asset transfer</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
