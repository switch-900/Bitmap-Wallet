import React from 'react';

export type InputRow = { txid: string; vout: number; value?: number; scriptHex: string; address?: string };
export type OutputRow = { address?: string; value: number; scriptHex: string };

export type AssetInput = { txid: string; vout: number; value: number; assets: { hasInscriptions?: boolean; hasRunes?: boolean; hasAlkanes?: boolean; hasRareSats?: boolean } };
export type AssetOutput = { index: number; value: number; address?: string };

function AssetBadges({ assets }: { assets?: AssetInput['assets'] }) {
  if (!assets) return null;
  const items: Array<{ label: string; show: boolean; bg: string; icon: string }> = [
    { label: 'Inscription', show: !!assets.hasInscriptions, bg: '#f59e0b', icon: '' },
    { label: 'Runes', show: !!assets.hasRunes, bg: '#8b5cf6', icon: '' },
    { label: 'Alkanes', show: !!assets.hasAlkanes, bg: '#10b981', icon: '' },
    { label: 'Rare Sats', show: !!assets.hasRareSats, bg: '#ec4899', icon: '' },
  ];
  const visible = items.filter(i => i.show);
  if (visible.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
      {visible.map((it) => (
        <span key={it.label} style={{ background: it.bg, color: 'white', padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 600 }}>
          {it.icon}{it.label}
        </span>
      ))}
    </div>
  );
}

/** Abbreviate address showing first and last N chars */
function shortAddr(addr: string, headLen = 14, tailLen = 8): string {
  if (addr.length <= headLen + tailLen + 3) return addr;
  return `${addr.slice(0, headLen)}…${addr.slice(-tailLen)}`;
}

/** Format sats with locale separator */
function fmtSats(sats: number): string {
  return sats.toLocaleString();
}

export default function PsbtFriendlyView({
  inputs,
  outputs,
  totalIn: _totalIn,
  totalOut,
  fee,
  assetInputs,
  assetOutputs,
  multiCount,
  vsize,
  walletAddresses,
}: {
  inputs?: InputRow[];
  outputs: OutputRow[];
  totalIn?: number;
  totalOut: number;
  fee?: number;
  assetInputs?: AssetInput[];
  assetOutputs?: AssetOutput[];
  multiCount?: number;
  vsize?: number;
  walletAddresses?: Set<string>;
}) {
  const assetInputsKeyed = React.useMemo(() => {
    const m = new Map<string, AssetInput>();
    (assetInputs || []).forEach(ai => m.set(`${ai.txid}:${ai.vout}`, ai));
    return m;
  }, [assetInputs]);

  const assetOutputIndexes = React.useMemo(() => new Set((assetOutputs || []).map(a => a.index)), [assetOutputs]);

  const feeRate = (typeof fee === 'number' && vsize && vsize > 0) ? (fee / vsize).toFixed(1) : null;
  const walletAddrs = walletAddresses || new Set<string>();

  // Classify outputs: external (destination) vs change (own wallet) vs asset-postage
  const classified = React.useMemo(() => {
    return outputs.map((o, idx) => {
      const isChange = !!(o.address && walletAddrs.has(o.address));
      const isAssetPostage = assetOutputIndexes.has(idx);
      return { ...o, idx, isChange, isAssetPostage };
    });
  }, [outputs, walletAddrs, assetOutputIndexes]);

  const destinations = classified.filter(o => !o.isChange);
  const changeOutputs = classified.filter(o => o.isChange);
  const sendAmount = destinations.reduce((s, o) => s + o.value, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minWidth: 0, gap: 12 }}>

      {/* ── Hero summary ─────────────────────────── */}
      <div style={{
        background: 'var(--bg-elev)',
        border: '1px solid var(--border)',
        borderRadius: 10,
        padding: '14px 16px',
      }}>
        {/* Sending amount */}
        <div style={{ textAlign: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
            {destinations.length === 0 ? 'Self-transfer' : 'Sending'}
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, fontFamily: 'monospace', color: 'var(--text)' }}>
            {fmtSats(sendAmount)} <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>sats</span>
          </div>
        </div>

        {/* Fee bar */}
        {typeof fee === 'number' && (
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '8px 12px',
            background: 'var(--bg)',
            borderRadius: 6,
            fontSize: 12,
          }}>
            <span style={{ color: 'var(--muted)' }}>Network fee</span>
            <span style={{ fontFamily: 'monospace', color: 'var(--text)', fontWeight: 600 }}>
              {fmtSats(fee)} sats{feeRate ? <span style={{ fontWeight: 400, color: 'var(--muted)', marginLeft: 6 }}>({feeRate} sat/vB)</span> : null}
            </span>
          </div>
        )}
      </div>

      {typeof multiCount === 'number' && multiCount > 1 && (
        <div style={{ color: 'var(--muted)', fontSize: 12, textAlign: 'center' }}>
          Showing the first PSBT of {multiCount} for preview.
        </div>
      )}

      {/* ── Destination outputs ────────────────── */}
      {destinations.length > 0 && (
        <div>
          <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, paddingLeft: 2 }}>
            {destinations.length === 1 ? 'To' : `To (${destinations.length} outputs)`}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {destinations.map((o) => (
              <div key={o.idx} style={{
                background: 'var(--bg-elev)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '10px 12px',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <div style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--text)', overflowWrap: 'anywhere', lineHeight: 1.5, flex: 1, minWidth: 0 }}>
                    {o.address || o.scriptHex.slice(0, 40) + '…'}
                  </div>
                  <div style={{ fontFamily: 'monospace', fontSize: 13, fontWeight: 700, color: 'var(--accent)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {fmtSats(o.value)}
                  </div>
                </div>
                {o.isAssetPostage && (
                  <div style={{ marginTop: 4, display: 'inline-block', fontSize: 10, background: '#2563eb', color: 'white', padding: '2px 8px', borderRadius: 4, fontWeight: 600 }}>
                    Asset postage
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Change outputs ─────────────────────── */}
      {changeOutputs.length > 0 && (
        <div>
          <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, paddingLeft: 2 }}>
            Change (back to your wallet)
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {changeOutputs.map((o) => (
              <div key={o.idx} style={{
                background: 'var(--bg-elev)',
                border: '1px dashed var(--border)',
                borderRadius: 8,
                padding: '8px 12px',
                opacity: 0.8,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <div style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--muted)', overflowWrap: 'anywhere', flex: 1, minWidth: 0 }}>
                    {o.address ? shortAddr(o.address) : o.scriptHex.slice(0, 30) + '…'}
                  </div>
                  <div style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--text-secondary)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {fmtSats(o.value)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Inputs ─────────────────────────────── */}
      {inputs && inputs.length > 0 && (
        <div>
          <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, paddingLeft: 2 }}>
            Spending from ({inputs.length} input{inputs.length > 1 ? 's' : ''})
          </div>
          <div style={{
            background: 'var(--bg-elev)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}>
            {inputs.map((i, idx) => {
              const key = `${i.txid}:${i.vout}`;
              const ai = assetInputsKeyed.get(key);
              const isOwn = !!(i.address && walletAddrs.has(i.address));
              return (
                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                        {i.txid.slice(0, 8)}…:{i.vout}
                      </span>
                      {isOwn && (
                        <span style={{ fontSize: 9, background: 'var(--accent-glow)', color: 'var(--accent)', padding: '1px 5px', borderRadius: 3, fontWeight: 600 }}>
                          yours
                        </span>
                      )}
                    </div>
                    {i.address && (
                      <div className="mono" style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2, overflowWrap: 'anywhere' }}>
                        {shortAddr(i.address)}
                      </div>
                    )}
                    <AssetBadges assets={ai?.assets} />
                  </div>
                  <div style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--text)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {typeof i.value === 'number' ? `${fmtSats(i.value)}` : '—'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {totalOut === 0 && (
        <div style={{ color: '#e11d48', fontSize: 13, textAlign: 'center', padding: 8 }}>
          Warning: No outputs detected. Approving will effectively burn all inputs as fee.
        </div>
      )}
    </div>
  );
}
