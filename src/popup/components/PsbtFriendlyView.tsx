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
    if (assets.hasInscriptions) items.push(
      <span key="i" style={{ 
        fontSize: 9,
        padding: '2px 5px',
        background: '#f59e0b',
        color: 'white',
        borderRadius: 3,
        fontWeight: 600
      }}>ORD</span>
    );
    if (assets.hasRunes) items.push(
      <span key="r" style={{ 
        fontSize: 9,
        padding: '2px 5px',
        background: '#8b5cf6',
        color: 'white',
        borderRadius: 3,
        fontWeight: 600
      }}>RUNE</span>
    );
    if (assets.hasAlkanes) items.push(
      <span key="a" style={{ 
        fontSize: 9,
        padding: '2px 5px',
        background: '#10b981',
        color: 'white',
        borderRadius: 3,
        fontWeight: 600
      }}>ALK</span>
    );
    if (assets.hasRareSats) items.push(
      <span key="s" style={{ 
        fontSize: 9,
        padding: '2px 5px',
        background: '#ec4899',
        color: 'white',
        borderRadius: 3,
        fontWeight: 600
      }}>RARE</span>
    );
    if (items.length === 0) return null;
    return <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>{items}</div>;
  }

  return (
    <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
      {/* Compact overview */}
      <div style={{ 
        display: 'flex', 
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '8px 12px',
        background: 'var(--bg-elev)',
        borderRadius: 6,
        fontSize: 12,
        gap: 12
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div>
            <span style={{ color: 'var(--muted)' }}>In: </span>
            <span className="mono" style={{ fontWeight: 600 }}>{typeof totalIn === 'number' ? totalIn.toLocaleString() : '?'}</span>
          </div>
          <div style={{ color: 'var(--muted)' }}>→</div>
          <div>
            <span style={{ color: 'var(--muted)' }}>Out: </span>
            <span className="mono" style={{ fontWeight: 600 }}>{totalOut.toLocaleString()}</span>
          </div>
        </div>
        {typeof fee === 'number' && (
          <div>
            <span style={{ color: 'var(--muted)' }}>Fee: </span>
            <span className="mono" style={{ fontWeight: 600, color: 'var(--accent)' }}>{fee.toLocaleString()}</span>
          </div>
        )}
      </div>
      
      {typeof multiCount === 'number' && multiCount > 1 && (
        <div style={{ 
          fontSize: 11, 
          color: 'var(--muted)', 
          padding: '4px 8px',
          background: 'rgba(255, 122, 24, 0.05)',
          borderRadius: 4,
          textAlign: 'center'
        }}>
          Showing first of {multiCount} PSBTs
        </div>
      )}

      {/* Inputs section - more compact */}
      {inputs && inputs.length > 0 && (
        <div style={{ 
          padding: '8px 12px',
          background: 'var(--bg-elev)',
          borderRadius: 6,
          border: '1px solid var(--border)'
        }}>
          <div style={{ 
            fontSize: 11, 
            fontWeight: 600, 
            color: 'var(--muted)', 
            marginBottom: 6,
            textTransform: 'uppercase',
            letterSpacing: '0.5px'
          }}>
            Inputs ({inputs.length})
          </div>
          <div style={{ display: 'grid', gap: 6 }}>
            {inputs.map((i, idx) => {
              const key = `${i.txid}:${i.vout}`;
              const ai = assetInputs.find(x => `${x.txid}:${x.vout}` === key);
              return (
                <div key={idx} style={{ 
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 8px',
                  background: ai ? 'rgba(251, 191, 36, 0.1)' : 'transparent',
                  borderRadius: 4,
                  fontSize: 11
                }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="mono" style={{ 
                      fontSize: 10,
                      color: 'var(--muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}>
                      {i.txid.slice(0, 12)}…:{i.vout}
                    </div>
                    {i.address && (
                      <div className="mono" style={{ 
                        fontSize: 10, 
                        opacity: 0.7,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}>
                        {i.address.slice(0, 20)}…{i.address.slice(-8)}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span className="mono" style={{ fontSize: 11, fontWeight: 600 }}>
                      {typeof i.value === 'number' ? i.value.toLocaleString() : '?'}
                    </span>
                    <AssetBadges assets={ai?.assets} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Outputs section - more compact */}
      <div style={{ 
        padding: '8px 12px',
        background: 'var(--bg-elev)',
        borderRadius: 6,
        border: '1px solid var(--border)'
      }}>
        <div style={{ 
          fontSize: 11, 
          fontWeight: 600, 
          color: 'var(--muted)', 
          marginBottom: 6,
          textTransform: 'uppercase',
          letterSpacing: '0.5px'
        }}>
          Outputs ({outputs.length})
        </div>
        <div style={{ display: 'grid', gap: 6 }}>
          {outputs.map((o, idx) => (
            <div key={idx} style={{ 
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              padding: '6px 8px',
              background: assetOutputIndex.has(idx) ? 'rgba(37, 99, 235, 0.1)' : 'transparent',
              borderRadius: 4,
              fontSize: 11
            }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="mono" style={{ 
                  fontSize: 10,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}>
                  {o.address ? `${o.address.slice(0, 20)}…${o.address.slice(-8)}` : o.scriptHex.slice(0, 24) + '…'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span className="mono" style={{ fontSize: 11, fontWeight: 600 }}>
                  {o.value.toLocaleString()}
                </span>
                {assetOutputIndex.has(idx) && (
                  <span style={{ 
                    fontSize: 9,
                    padding: '2px 5px',
                    background: '#2563eb',
                    color: 'white',
                    borderRadius: 3,
                    fontWeight: 600
                  }}>
                    ASSET
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
