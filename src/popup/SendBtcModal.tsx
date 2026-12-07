import React, { useEffect, useState } from 'react';
import * as bitcoin from 'bitcoinjs-lib';
import '../utils/ecc'; // shared ECC init
import { storage } from '../utils/storage';
import { mnemonicToSeed, mnemonicToSeedWithPassphrase } from '../utils/bitcoin';
import { buildSendPsbt, enrichInputsForSigning, detectInputTypeFromScript, deriveTaprootKeypairFromSeed, signMatchingInputs, pushPsbt } from '../utils/psbt';
import { fetchRecommendedFeesByNetwork, getTxExplorerUrl } from '../utils/api';
import { type WalletState, signPsbtHd } from '../wallet';

export default function SendBtcModal({
  isOpen,
  onClose,
  changeAddress,
  mnemonic,
  passphrase,
  accountIndex,
  walletState,
}: {
  isOpen: boolean;
  onClose: () => void;
  changeAddress: string;
  mnemonic: string;
  passphrase?: string;
  accountIndex: number;
  walletState?: WalletState | null;
}) {
  const [toAddress, setToAddress] = useState('');
  const [amountSats, setAmountSats] = useState<number>(0);
  const [feerate, setFeerate] = useState<number>(4);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successTxId, setSuccessTxId] = useState<string | null>(null);
  const [netName, setNetName] = useState<'mainnet' | 'testnet'>('mainnet');

  useEffect(() => {
    (async () => {
      const settings = (await storage.get<any>('settings')) || {};
      setNetName(settings.network === 'testnet' ? 'testnet' : 'mainnet');
      try {
        const fees = await fetchRecommendedFeesByNetwork(settings.network === 'testnet' ? 'testnet' : 'mainnet');
        const def = fees.halfHourFee || fees.fastestFee || fees.hourFee || 4;
        setFeerate(def);
      } catch {}
    })();
  }, []);

  const [mempoolLink, setMempoolLink] = useState('');
  useEffect(() => {
    if (!successTxId) { setMempoolLink(''); return; }
    getTxExplorerUrl(successTxId, netName).then(setMempoolLink);
  }, [successTxId, netName]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (!mnemonic) throw new Error('Wallet is locked');
      if (!toAddress) throw new Error('Missing destination');
      if (!amountSats || amountSats <= 0) throw new Error('Invalid amount');

      const psbt = await buildSendPsbt(changeAddress, toAddress, amountSats, feerate, netName);
      await enrichInputsForSigning(psbt, netName);
      const types = ((psbt as any).data?.inputs || []).map((i: any) => detectInputTypeFromScript(i?.witnessUtxo?.script)).filter(Boolean);
      if (types.some((t: string) => t !== 'p2tr')) throw new Error('Unsupported input type: only Taproot key-path inputs are supported');

      const seed = passphrase
        ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase)
        : await mnemonicToSeed(mnemonic);

      // HD multi-address signing when walletState is available
      if (walletState && Object.keys(walletState.addresses).length > 1) {
        const result = await signPsbtHd(psbt, seed, walletState, netName);
        const unsigned = result.total - result.signed;
        if (unsigned > 0) throw new Error(`Failed to sign ${unsigned} of ${result.total} inputs`);
      } else {
        // Legacy single-address signing fallback
        const { node } = deriveTaprootKeypairFromSeed(seed, accountIndex, netName);
        const networkObj = netName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
        const xOnly = node.publicKey.slice(1, 33);
        const expectedP2TR = bitcoin.payments.p2tr({ internalPubkey: xOnly, network: networkObj });
        const expectedScript = expectedP2TR.output;
        const { signed, total } = signMatchingInputs(psbt, node, expectedScript);
        if (signed !== total) throw new Error(`Failed to sign all inputs (${signed}/${total})`);
      }

      const { txid } = await pushPsbt(psbt, true);
      setSuccessTxId(txid);
      // Auto close after a short delay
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
      <div className="modal" role="dialog" aria-modal="true" aria-label="Send BTC">
        <div className="modal-header">
          <strong>Send BTC</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          {successTxId ? (
            <div style={{ animation: 'slideUp 0.3s ease-out' }}>
              <div style={{ textAlign: 'center', marginBottom: 16 }}>
                <h3 style={{ color: '#4ade80', margin: '0 0 4px 0' }}>Transaction Sent!</h3>
              </div>
              <div className="card" style={{ padding: 12 }}>
                <div className="subtitle" style={{ marginBottom: 4 }}>Transaction ID</div>
                <code className="mono" style={{ fontSize: 11, overflowWrap: 'anywhere', lineHeight: 1.5, display: 'block' }}>{successTxId}</code>
              </div>
              <div className="row mt-12" style={{ justifyContent: 'center' }}>
                <a href={mempoolLink} target="_blank" rel="noopener noreferrer" className="btn-secondary" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>View on Mempool ↗</a>
              </div>
              <div style={{ textAlign: 'center', marginTop: 12, opacity: 0.5, fontSize: 12 }}>Auto-closing…</div>
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <div className="col" style={{ gap: 10 }}>
                <label>
                  <div className="subtitle">From</div>
                  <code className="mono truncate" title={changeAddress}>{changeAddress}</code>
                </label>
                <label>
                  <div className="subtitle">To Address</div>
                  <input type="text" placeholder="bc1… or tb1…" value={toAddress} onChange={(e) => setToAddress(e.target.value)} />
                </label>
                <label>
                  <div className="subtitle">Amount (sats)</div>
                  <input type="number" min={1} value={amountSats || ''} onChange={(e) => setAmountSats(Number(e.target.value||0))} />
                </label>
                <div>
                  <div className="subtitle">Feerate (sat/vB)</div>
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className="badge-btn" onClick={async () => {
                      try { const f = await fetchRecommendedFeesByNetwork(netName); setFeerate(f.halfHourFee || f.fastestFee || f.hourFee || feerate); } catch {}
                    }}>Use recommended</button>
                    <input type="number" min={1} value={feerate || ''} onChange={(e) => setFeerate(Number(e.target.value||1))} />
                  </div>
                </div>
                {error && <div style={{ color: '#fff', padding: 10, background: 'rgba(231, 76, 60, 0.15)', border: '1px solid rgba(231, 76, 60, 0.3)', borderRadius: 8, fontSize: 13 }}>{error}</div>}
              </div>
              <div className="modal-actions">
                <button type="submit" disabled={busy || !toAddress || !amountSats}>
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
