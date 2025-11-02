import React, { useEffect, useMemo, useState } from 'react';
import * as bitcoin from 'bitcoinjs-lib';
import * as ecc from '@bitcoinerlab/secp256k1';
import { storage } from '../utils/storage';
import { mnemonicToSeed, mnemonicToSeedWithPassphrase } from '../utils/bitcoin';
import { buildAssetSendPsbt, enrichInputsForSigning, detectInputTypeFromScript, deriveTaprootKeypairFromSeed, signMatchingInputs, pushPsbt, validateAssetsForSend } from '../utils/psbt';
import { fetchRecommendedFeesByNetwork } from '../utils/api';

bitcoin.initEccLib(ecc as any);

type Utxo = { txid: string; vout: number; value: number };

type InscriptionEntry = { txid: string; vout: number; inscriptions: Array<{ id?: string }|string> };

type SelectableAsset = {
  key: string; // txid:vout
  txid: string;
  vout: number;
  value: number; // postage
  assetType: 'inscription';
  assetId?: string; // inscription id if known
  selected: boolean;
  to?: string; // per-asset destination if not using global
};

type InitialSelectedAsset = { outpoint: string; assetType: 'inscription'|'rare-sat'|'bitmap'|'rune'|'alkane'|'unknown'; to?: string };

export default function SendAssetModal({
  isOpen,
  onClose,
  changeAddress,
  mnemonic,
  passphrase,
  accountIndex,
  initialSelectedOutpoints = [],
  initialSelectedAssets = [],
}: {
  isOpen: boolean;
  onClose: () => void;
  changeAddress: string;
  mnemonic: string;
  passphrase?: string;
  accountIndex: number;
  initialSelectedOutpoints?: string[];
  initialSelectedAssets?: InitialSelectedAsset[];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successTxId, setSuccessTxId] = useState<string | null>(null);
  const [netName, setNetName] = useState<'mainnet' | 'testnet'>('mainnet');
  const [assets, setAssets] = useState<SelectableAsset[]>([]);
  const [globalDest, setGlobalDest] = useState<string>('');
  const [feerate, setFeerate] = useState<number>(4);
  const [perAssetMode, setPerAssetMode] = useState<boolean>(false);

  useEffect(() => {
    (async () => {
      const settings = (await storage.get<any>('settings')) || {};
      setNetName(settings.network === 'testnet' ? 'testnet' : 'mainnet');
      // Prefill feerate from recommended
      try {
        const fees = await fetchRecommendedFeesByNetwork(settings.network === 'testnet' ? 'testnet' : 'mainnet');
        // default to halfHourFee if available, else fastest/hours
        const def = fees.halfHourFee || fees.fastestFee || fees.hourFee || 4;
        setFeerate(def);
      } catch {}
    })();
  }, []);

  // Load inscriptions and UTXO values
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    (async () => {
      try {
        // Determine if we should restrict the modal list to only the initially selected assets
        const selectedKeys = new Set<string>([
          ...initialSelectedOutpoints,
          ...initialSelectedAssets.map(a => a.outpoint),
        ].filter(Boolean));
        const restrictToSelection = selectedKeys.size > 0;

        const hasChrome = typeof chrome !== 'undefined' && !!(chrome as any)?.runtime?.sendMessage;
        let utxos: Utxo[] = [];
        let insc: InscriptionEntry[] = [];

        if (hasChrome) {
          utxos = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_REQUEST', method: 'getUtxos' }, (resp) => {
              resolve((resp?.result || []) as Utxo[]);
            });
          });
          insc = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ channel: 'bitmapwallet', type: 'BITMAP_WALLET_REQUEST', method: 'getInscriptions' }, (resp) => {
              resolve((resp?.result || []) as InscriptionEntry[]);
            });
          });
        } else {
          // Fallback for non-extension context: best-effort hydrate from network
          try {
            const { fetchUtxosByNetwork } = await import('../utils/api');
            const { resolveOutpointInscriptionIds } = await import('../utils/inscriptions');
            const fetched = await fetchUtxosByNetwork(changeAddress, netName);
            utxos = (fetched || []).map((u: any) => ({ txid: u.txid, vout: u.vout, value: u.value || 0 }));
            // Only fetch ordinals for initially selected outpoints to avoid heavy fan-out
            const keys = Array.from(new Set([
              ...initialSelectedOutpoints,
              ...initialSelectedAssets.map(a => a.outpoint),
            ]));
            const ords = await Promise.all(keys.map(async (k) => {
              try {
                const [txid, voutStr] = k.split(':');
                const vout = Number(voutStr);
                const ids = await resolveOutpointInscriptionIds(txid!, vout);
                return { key: k, ids };
              } catch { return { key: k, ids: [] as string[] }; }
            }));
            insc = ords.map(({ key, ids }) => {
              const [txid, voutStr] = key.split(':');
              const vout = Number(voutStr);
              const inscriptions = ids;
              return { txid, vout, inscriptions } as InscriptionEntry;
            }).filter(e => e && typeof e.txid === 'string' && Number.isFinite(e.vout));
          } catch {}
        }

        const valMap = new Map<string, number>();
        for (const u of utxos) valMap.set(`${u.txid}:${u.vout}`, u.value || 0);
        const selectable: SelectableAsset[] = [];
        for (const e of insc) {
          const key = `${e.txid}:${e.vout}`;
          const value = valMap.get(key) || 0;
          if (!Array.isArray(e.inscriptions) || e.inscriptions.length === 0) continue;
          // If we have an initial selection, only include those keys
          if (restrictToSelection && !selectedKeys.has(key)) continue;
          // Take the first id if available
          const first = e.inscriptions[0];
          const insId = typeof first === 'string' ? first : (first?.id || undefined);
          // Pre-select if it's part of the initial selection; otherwise preserve default behavior
          const preSelected = restrictToSelection ? true : initialSelectedOutpoints.includes(key);
          const preset = initialSelectedAssets.find(a => a.outpoint === key);
          const presetTo = preset?.to;
          selectable.push({ key, txid: e.txid, vout: e.vout, value, assetType: 'inscription', assetId: insId, selected: preSelected, to: presetTo });
        }
        // Also include any initially selected assets that are not inscriptions (e.g., rare-sat, rune, alkane) or inscriptions we didn't resolve
        for (const init of initialSelectedAssets) {
          const [txid, voutStr] = init.outpoint.split(':');
          const vout = Number(voutStr);
          if (!txid || Number.isNaN(vout)) continue;
          const key = init.outpoint;
          if (selectable.find(a => a.key === key)) continue; // already added
          const value = valMap.get(key) || 0;
          selectable.push({ key, txid, vout, value, assetType: (init.assetType as any) || 'unknown', assetId: undefined, selected: true, to: init.to });
        }
        // If nothing yet but we had initialSelectedOutpoints, add them as inscription placeholders so user can proceed
        if (selectable.length === 0 && initialSelectedOutpoints.length) {
          for (const key of initialSelectedOutpoints) {
            const [txid, voutStr] = key.split(':');
            const vout = Number(voutStr);
            const value = valMap.get(key) || 0;
            const preset = initialSelectedAssets.find(a => a.outpoint === key);
            const presetTo = preset?.to;
            selectable.push({ key, txid, vout, value, assetType: 'inscription', assetId: undefined, selected: true, to: presetTo });
          }
        }

        if (alive) setAssets(selectable);
      } catch (e: any) {
        if (alive) setError(e?.message || 'Failed to load assets');
      }
    })();
    return () => { alive = false; };
  }, [isOpen, initialSelectedOutpoints, initialSelectedAssets, changeAddress, netName]);

  const anySelected = useMemo(() => assets.some(a => a.selected), [assets]);
  const mempoolLink = useMemo(() => successTxId ? (netName === 'testnet' ? `https://mempool.space/testnet/tx/${successTxId}` : `https://mempool.space/tx/${successTxId}`) : '', [successTxId, netName]);
  const truncateMid = (s?: string, n: number = 6) => {
    if (!s) return '';
    if (s.length <= n * 2) return s;
    return `${s.slice(0, n)}…${s.slice(-n)}`;
  };

  function toggleAsset(key: string) {
    setAssets(prev => prev.map(a => a.key === key ? { ...a, selected: !a.selected } : a));
  }
  function setAssetDest(key: string, to: string) {
    setAssets(prev => prev.map(a => a.key === key ? { ...a, to } : a));
  }
  function selectAll(v: boolean) {
    setAssets(prev => prev.map(a => ({ ...a, selected: v })));
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (!mnemonic) throw new Error('Wallet is locked');
      const chosen = assets.filter(a => a.selected);
      if (!chosen.length) throw new Error('No assets selected');
      // Validate destinations based on mode
      if (!perAssetMode) {
        if (!globalDest.trim()) throw new Error('Destination address required');
      } else {
        const missing = chosen.find(a => !(a.to || '').trim());
        if (missing) throw new Error('Each selected asset needs a destination');
      }

      const assetsToSend = chosen.map(a => ({
        txid: a.txid,
        vout: a.vout,
        value: a.value,
        assetType: 'inscription' as const,
        assetId: a.assetId || `${a.txid}:${a.vout}`,
        destination: (perAssetMode ? (a.to || '') : globalDest).trim(),
      }));
      const { valid, errors } = validateAssetsForSend(assetsToSend as any);
      if (!valid) throw new Error(errors.join('\n'));

      const psbt = await buildAssetSendPsbt(changeAddress, assetsToSend as any, feerate, netName);
      await enrichInputsForSigning(psbt, netName);
      const types = ((psbt as any).data?.inputs || []).map((i: any) => detectInputTypeFromScript(i?.witnessUtxo?.script)).filter(Boolean);
      if (types.some((t: string) => t !== 'p2tr')) throw new Error('Unsupported input type: only Taproot key-path inputs are supported');

      const seed = passphrase
        ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase)
        : await mnemonicToSeed(mnemonic);
      const { node } = deriveTaprootKeypairFromSeed(seed, accountIndex, netName);
      const networkObj = netName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
      const xOnly = node.publicKey.slice(1, 33);
      const expectedP2TR = bitcoin.payments.p2tr({ internalPubkey: xOnly, network: networkObj });
      const expectedScript = expectedP2TR.output;
      const { signed, total } = signMatchingInputs(psbt, node, expectedScript);
      if (signed !== total) throw new Error(`Failed to sign all inputs (${signed}/${total})`);

      const { txid } = await pushPsbt(psbt, true);
      setSuccessTxId(txid);
      setTimeout(() => onClose(), 5000);
    } catch (e: any) {
      setError(e?.message || 'Send failed');
    } finally {
      setBusy(false);
    }
  }

  if (!isOpen) return null;
  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Send Asset">
        <div className="modal-header">
          <strong>Send Asset</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          {successTxId ? (
            <div>
              <h3 style={{ color: '#4ade80', marginTop: 0 }}>✓ Broadcast success</h3>
              <div className="kv">
                <div>TxID:</div>
                <code className="mono" style={{ overflowWrap: 'anywhere' }}>{successTxId}</code>
              </div>
              <div className="row mt-12" style={{ justifyContent: 'center' }}>
                <a href={mempoolLink} target="_blank" rel="noopener noreferrer" className="btn-secondary" style={{ textDecoration: 'none' }}>View on Mempool ↗</a>
              </div>
              <div style={{ textAlign: 'center', marginTop: 12, opacity: 0.8 }}>Closing…</div>
            </div>
          ) : (
            <form onSubmit={handleSend}>
              <div className="col" style={{ gap: 10 }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <div className="subtitle">One destination for all (optional)</div>
                  <button
                    type="button"
                    className={`toggle ${perAssetMode ? 'active' : ''}`}
                    onClick={() => setPerAssetMode(v => !v)}
                    title={perAssetMode ? 'Switch to one destination for all' : 'Use different destinations for each'}
                  >
                    {perAssetMode ? 'One for all' : 'Different for each'}
                  </button>
                </div>
                {!perAssetMode && (
                  <input type="text" placeholder="bc1… or tb1…" value={globalDest} onChange={(e) => setGlobalDest(e.target.value)} />
                )}

                <div className="subtitle" style={{ marginTop: 6 }}>Select inscriptions to send</div>
                <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                  <button type="button" className="btn-secondary" onClick={() => selectAll(true)}>Select all</button>
                  <button type="button" className="btn-secondary" onClick={() => selectAll(false)}>Clear all</button>
                </div>

                <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 10, padding: 8 }}>
                  {assets.length === 0 ? (
                    <div style={{ color: 'var(--muted)' }}>No inscriptions found.</div>
                  ) : (
                    assets.map(a => (
                      <div key={a.key} style={{ padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                        <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                            <input type="checkbox" checked={a.selected} onChange={() => toggleAsset(a.key)} />
                            <div className="col" style={{ gap: 2 }}>
                              <code className="mono" title={a.assetId || a.key} style={{ fontSize: 12 }}>{truncateMid(a.assetId || a.key, 6)}</code>
                              <span className="subtitle" style={{ fontSize: 11 }}>UTXO: {a.txid.slice(0,8)}…:{a.vout}</span>
                            </div>
                          </label>
                          <span className="badge" title="Postage value">{a.value} sats</span>
                        </div>
                        {perAssetMode && a.selected && (
                          <div className="row" style={{ marginTop: 6 }}>
                            <input type="text" placeholder="Destination address" value={a.to || ''} onChange={(e) => setAssetDest(a.key, e.target.value)} />
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {assets.length > 0 && !anySelected && (
                  <div className="subtitle" style={{ color: 'var(--muted)', marginTop: 6 }}>
                    Select at least one asset to continue.
                  </div>
                )}

                <div className="mt-8">
                  <div className="subtitle">Feerate (sat/vB)</div>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="badge-btn" onClick={async () => {
                      try { const f = await fetchRecommendedFeesByNetwork(netName); setFeerate(f.halfHourFee || f.fastestFee || f.hourFee || feerate); } catch {}
                    }}>Use recommended</button>
                    <input className="input-accent" type="number" min={1} value={feerate || ''} onChange={(e) => setFeerate(Number(e.target.value||1))} />
                  </div>
                </div>

                {error && <div style={{ color: '#e74c3c' }}>{error}</div>}
              </div>

              <div className="modal-actions">
                <button type="submit" disabled={busy || !anySelected || (!perAssetMode ? !globalDest : assets.filter(a => a.selected).some(a => !a.to))}>
                  {busy ? 'Sending…' : 'Build, Sign & Send'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
