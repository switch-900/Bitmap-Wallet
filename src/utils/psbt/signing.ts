import * as bitcoin from 'bitcoinjs-lib';
import '../ecc'; // shared ECC init
import { detectInputTypeFromScript } from './types';
import { tweakSigner } from './keys';

export function signAllInputs(psbt: bitcoin.Psbt, signerNode: any): { psbt: bitcoin.Psbt; signed: number; errors: Array<{ index: number; message: string }> } {
  // Simple UniSat-style signing: just set tapInternalKey and use signTaprootInput
  const xOnly = Buffer.from(signerNode.publicKey.slice(1, 33));
  const errors: Array<{ index: number; message: string }> = [];
  let signed = 0;
  
  // Set tapInternalKey for all P2TR inputs (only if missing)
  for (let i = 0; i < psbt.inputCount; i++) {
    const inp: any = (psbt as any).data?.inputs?.[i] || {};
    const ws: Buffer | undefined = inp?.witnessUtxo?.script;
    if (ws && detectInputTypeFromScript(ws) === 'p2tr' && !inp.tapInternalKey) {
      try { psbt.updateInput(i, { tapInternalKey: xOnly }); } catch {}
    }
  }
  
  // Sign all P2TR inputs using bitcoinjs-lib's built-in Taproot signing
  for (let i = 0; i < psbt.inputCount; i++) {
    const inp: any = (psbt as any).data?.inputs?.[i] || {};
    const ws: Buffer | undefined = inp?.witnessUtxo?.script;
    if (!ws || detectInputTypeFromScript(ws) !== 'p2tr') continue;
    
    try {
      const tweak: Buffer | undefined = Buffer.isBuffer(inp?.tapMerkleRoot) ? inp.tapMerkleRoot : undefined;
      const signer = tweakSigner(signerNode, tweak);
      const sighashTypes: number[] | undefined = typeof inp?.sighashType === 'number' ? [inp.sighashType] : undefined;
      psbt.signTaprootInput(i, signer as any, undefined, sighashTypes);
      signed++;
    } catch (e: any) {
      errors.push({ index: i, message: e?.message || 'Unknown signing error' });
    }
  }
  return { psbt, signed, errors };
}

// Sign only inputs whose witnessUtxo.script matches expectedScript (Taproot P2TR output script).
// Returns counts for UI banners. Uses UniSat's simple, proven approach.
export function signMatchingInputs(
  psbt: bitcoin.Psbt,
  signerNode: any,
  expectedScript?: Buffer
): { signed: number; total: number; attempted: number; lastErrorMessage?: string } {
  const xOnly = Buffer.from(signerNode.publicKey.slice(1, 33));
  const inputs: any[] = (psbt as any).data?.inputs || [];
  let signed = 0;
  let attempted = 0;
  let lastErrorMessage: string | undefined = undefined;
  const total = inputs.length;
  
  // First pass: set tapInternalKey for matched inputs (only if missing)
  for (let i = 0; i < inputs.length; i++) {
    const inp: any = inputs[i] || {};
    const ws: Buffer | undefined = inp?.witnessUtxo?.script;
    
    if (!ws || detectInputTypeFromScript(ws) !== 'p2tr') continue;
    if (expectedScript && !ws.equals(expectedScript)) continue;
    
    if (!inp.tapInternalKey) {
      try { psbt.updateInput(i, { tapInternalKey: xOnly }); } catch {}
    }
  }
  
  // Second pass: sign matched inputs using bitcoinjs-lib's Taproot signing
  for (let i = 0; i < inputs.length; i++) {
    const inp: any = inputs[i] || {};
    const ws: Buffer | undefined = inp?.witnessUtxo?.script;
    
    if (!ws || detectInputTypeFromScript(ws) !== 'p2tr') continue;
    if (expectedScript && !ws.equals(expectedScript)) continue;
    
    attempted++;
    
    try {
      const tweak: Buffer | undefined = Buffer.isBuffer(inp?.tapMerkleRoot) ? inp.tapMerkleRoot : undefined;
      const signer = tweakSigner(signerNode, tweak);
      const sighashTypes: number[] | undefined = typeof inp?.sighashType === 'number' ? [inp.sighashType] : undefined;
      psbt.signTaprootInput(i, signer as any, undefined, sighashTypes);
      signed++;
    } catch (e: any) {
      lastErrorMessage = e?.message || 'Unknown signing error';
    }
  }
  
  return { signed, total, attempted, lastErrorMessage };
}

export async function enrichInputsForSigning(psbt: bitcoin.Psbt, networkName: 'mainnet' | 'testnet') {
  const { fetchTxByNetwork } = await import('../api');
  const inputs: any[] = (psbt as any).data?.inputs || [];
  // Also need access to outpoints: psbt.txInputs gives hash+index
  const txInputs: Array<{ hash: Buffer; index: number }> = (psbt as any).txInputs || [];
  
  for (let i = 0; i < inputs.length; i++) {
    const inp: any = inputs[i];
    const txid = Buffer.from(txInputs[i].hash).reverse().toString('hex');
    const vout = txInputs[i].index;
    
    try {
      // ✅ Fetch witnessUtxo if missing
      if (!inp.witnessUtxo && !inp.nonWitnessUtxo) {
        const tx = await fetchTxByNetwork(txid, networkName === 'testnet' ? 'testnet' : 'mainnet');
        const o = tx.vout?.[vout] || tx.outputs?.[vout] || tx.out?.[vout];
        if (!o) continue;
        
        let value: number | undefined = undefined;
        if (typeof o.value === 'number') value = o.value;
        else if (typeof o.satoshi === 'number') value = o.satoshi;
        else if (typeof o.value === 'string') {
          // Handle BTC string (e.g. "0.00001000") or sat string
          const parsed = Number(o.value);
          value = o.value.includes('.') ? Math.round(parsed * 1e8) : parsed;
        }
        
        const scriptHex: string | undefined = o.scriptpubkey || o.script || o.scriptPubKey?.hex;
        if (typeof value === 'number' && scriptHex) {
          const script = Buffer.from(scriptHex, 'hex');
          psbt.updateInput(i, { witnessUtxo: { value, script } });
        }
      }
      
      // ⚠️ DON'T extract tapInternalKey from script - that's the tweaked output key!
      // The tapInternalKey should be set by the signing function based on the signer's pubkey
    } catch (err) {
      // Ignore per-input errors and continue
      console.warn(`⚠️ Could not enrich input #${i} (${txid}:${vout}):`, err);
    }
  }
}
