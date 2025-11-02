import * as bitcoin from 'bitcoinjs-lib';
import * as ecc from '@bitcoinerlab/secp256k1';
import { broadcastTx } from '../api';
import { detectInputTypeFromScript } from './types';
import { tweakSigner } from './keys';
import * as bip32 from 'bip32';

bitcoin.initEccLib(ecc as any);

export function finalizePsbt(psbt: bitcoin.Psbt) {
  // Validate Taproot inputs we signed; skip others (we don't sign non-P2TR here)
  const inputs: any[] = (psbt as any).data?.inputs || [];
  for (let i = 0; i < inputs.length; i++) {
    const ws: Buffer | undefined = inputs[i]?.witnessUtxo?.script;
    if (ws && detectInputTypeFromScript(ws) === 'p2tr') {
      psbt.validateSignaturesOfInput(i, (pubkey, msghash, signature) => ecc.verifySchnorr(signature, msghash, pubkey));
    }
  }
  try {
    psbt.finalizeAllInputs();
  } catch (e) {
    throw new Error(`Finalize failed (likely unsigned inputs): ${(e as any)?.message || e}`);
  }
  const tx = psbt.extractTransaction();
  return { txHex: tx.toHex(), txid: tx.getId() };
}

// Try to extract a transaction from a PSBT. If not finalized and autoFinalize is true,
// validate and finalize then extract. If already finalized, extract succeeds.
export function extractOrFinalize(psbt: bitcoin.Psbt, autoFinalize = true): { txHex: string; txid: string } {
  try {
    const tx = psbt.extractTransaction();
    return { txHex: tx.toHex(), txid: tx.getId() };
  } catch (e) {
    if (!autoFinalize) throw e;
  }
  // Attempt to finalize then extract
  try {
    psbt.finalizeAllInputs();
  } catch (e) {
    throw new Error(`Finalize failed (likely unsigned inputs): ${(e as any)?.message || e}`);
  }
  const tx = psbt.extractTransaction();
  return { txHex: tx.toHex(), txid: tx.getId() };
}

export async function pushPsbt(psbt: bitcoin.Psbt, autoFinalize = true) {
  const { txHex, txid } = extractOrFinalize(psbt, autoFinalize);
  const networkTxId = await broadcastTx(txHex);
  return { txid: networkTxId || txid, txHex };
}

// Lightweight self-test that does not broadcast.
// Builds a synthetic P2TR UTXO spend and ensures signing/finalization works.
export function selfTestPsbt(): { buildPsbt: 'PASS'|'FAIL'; signPsbt: 'PASS'|'FAIL'; finalizePsbt: 'PASS'|'FAIL'; error?: string } {
  try {
    const network = bitcoin.networks.regtest; // not used for broadcast
    // Create a synthetic key via bip32 for compatibility with tweakSigner
    const bip32Factory = (bip32 as any).BIP32Factory(ecc);
    const priv = Buffer.alloc(32, 1);
    const node = bip32Factory.fromPrivateKey(priv, Buffer.alloc(32, 2), network);
    const xOnly = node.publicKey.slice(1, 33);
    const p2tr = bitcoin.payments.p2tr({ internalPubkey: xOnly, network });
    if (!p2tr.output) throw new Error('p2tr output undefined');

    // Build psbt with synthetic witnessUtxo
    const psbt = new bitcoin.Psbt({ network });
    psbt.addInput({ hash: Buffer.alloc(32).toString('hex'), index: 0, witnessUtxo: { script: p2tr.output, value: 1000 }, tapInternalKey: xOnly });
    psbt.addOutput({ address: p2tr.address!, value: 330 });

    // Sign and finalize
    psbt.signInput(0, tweakSigner(node) as any);
    psbt.validateSignaturesOfAllInputs((pubkey, msghash, signature) => ecc.verifySchnorr(signature, msghash, pubkey));
    psbt.finalizeAllInputs();
    psbt.extractTransaction().toHex();

    return { buildPsbt: 'PASS', signPsbt: 'PASS', finalizePsbt: 'PASS' };
  } catch (e: any) {
    return { buildPsbt: 'FAIL', signPsbt: 'FAIL', finalizePsbt: 'FAIL', error: e?.message };
  }
}
