import React, { useEffect, useMemo, useState } from 'react';
import * as bitcoin from 'bitcoinjs-lib';
import * as ecc from '@bitcoinerlab/secp256k1';
import { storage } from '../utils/storage';
import { mnemonicToSeed, mnemonicToSeedWithPassphrase } from '../utils/bitcoin';
import { buildSendPsbt, enrichInputsForSigning, detectInputTypeFromScript, deriveTaprootKeypairFromSeed, signMatchingInputs, pushPsbt } from '../utils/psbt';
import { actionRequires2FA, verifyPasscode } from '../utils/vault';
import { psbtRequires2FA } from '../utils/vault2fa';
import { fetchRecommendedFeesByNetwork } from '../utils/api';

bitcoin.initEccLib(ecc as any);

export default function SendBtcModal({
  isOpen,
  onClose,
  changeAddress,
  mnemonic,
  passphrase,
  accountIndex,
}: {
  isOpen: boolean;
  onClose: () => void;
  changeAddress: string;
  mnemonic: string;
  passphrase?: string;
  accountIndex: number;
}) {
  const [toAddress, setToAddress] = useState('');
  const [amountSats, setAmountSats] = useState<number>(0);
  const [feerate, setFeerate] = useState<number>(4);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successTxId, setSuccessTxId] = useState<string | null>(null);
  const [netName, setNetName] = useState<'mainnet' | 'testnet'>('mainnet');
  const [authNeeded, setAuthNeeded] = useState<boolean>(false);
  const [passcode, setPasscode] = useState<string>('');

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

  const mempoolLink = useMemo(() => {
    if (!successTxId) return '';
    return netName === 'testnet'
      ? `https://mempool.space/testnet/tx/${successTxId}`
      : `https://mempool.space/tx/${successTxId}`;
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

      // 2FA check: if any PSBT inputs include vaulted assets and 2FA is required, prompt for passcode
      const { required } = await psbtRequires2FA(psbt);
      if (required) {
        setAuthNeeded(true);
        setBusy(false);
        return; // wait for passcode
      }

      const seed = passphrase
        ? await mnemonicToSeedWithPassphrase(mnemonic, passphrase)
        : await mnemonicToSeed(mnemonic);
      const { node } = deriveTaprootKeypairFromSeed(seed, accountIndex, netName);
      const networkObj = netName === 'testnet' ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
      const xOnly = node.publicKey.slice(1, 33);
      const expectedP2TR = bitcoin.payments.p2tr({ internalPubkey: xOnly, network: networkObj });
      const expectedScript = expectedP2TR.output;
      // Final defense-in-depth vault check before signing
      try {
        const { required } = await psbtRequires2FA(psbt);
        if (required) {
          setAuthNeeded(true);
          setBusy(false);
          return; // wait for passcode
        }
      } catch {}
      const { signed, total } = signMatchingInputs(psbt, node, expectedScript);
      if (signed !== total) throw new Error(`Failed to sign all inputs (${signed}/${total})`);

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

  async function confirmAuthAndSend() {
    setBusy(true); setError(null);
    try {
      if (!passcode) throw new Error('Enter passcode');
      const ok = await verifyPasscode(passcode);
      if (!ok) throw new Error('Invalid passcode');
      setAuthNeeded(false);

      // Rebuild and send after auth
      const psbt = await buildSendPsbt(changeAddress, toAddress, amountSats, feerate, netName);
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
      // Final defense-in-depth vault check before signing (auth path)
      try {
        const { required } = await psbtRequires2FA(psbt);
        if (required) {
          setAuthNeeded(true);
          setBusy(false);
          return; // keep user in auth flow if still needed
        }
      } catch {}
      const { signed, total } = signMatchingInputs(psbt, node, expectedScript);
      if (signed !== total) throw new Error(`Failed to sign all inputs (${signed}/${total})`);

      const { txid } = await pushPsbt(psbt, true);
      setSuccessTxId(txid);
      setTimeout(() => onClose(), 5000);
    } catch (e: any) {
      setError(e?.message || 'Auth failed');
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
                {authNeeded && (
                  <div className="col" style={{ gap: 6, marginTop: 8 }}>
                    <div className="subtitle">Vault Passcode Required</div>
                    <input type="password" placeholder="Enter passcode" value={passcode} onChange={(e) => setPasscode(e.target.value)} />
                    <div className="row" style={{ gap: 8 }}>
                      <button type="button" className="btn-secondary" onClick={() => { setAuthNeeded(false); setPasscode(''); }}>Cancel</button>
                      <button type="button" className="badge-btn" onClick={confirmAuthAndSend} disabled={!passcode || busy}>Verify & Continue</button>
                    </div>
                  </div>
                )}
                {error && <div style={{ color: '#e74c3c' }}>{error}</div>}
              </div>
              <div className="modal-actions">
                <button type="submit" disabled={busy || authNeeded || !toAddress || !amountSats}>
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
