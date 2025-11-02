import * as bitcoin from 'bitcoinjs-lib';
import { fetchTx } from '../api';
import { SpendInput, SpendOutput, BuildPsbtOptions, getNetwork } from './types';

// Core PSBT builder
export async function buildPsbt(inputs: SpendInput[], outputs: SpendOutput[], opts: BuildPsbtOptions = {}) {
  const network = getNetwork(opts.network || 'mainnet');
  const psbt = new bitcoin.Psbt({ network });

  for (const input of inputs) {
    let script = input.scriptPubKey;
    let value = input.value;
    if (!script || typeof value !== 'number') {
      const tx = await fetchTx(input.txid);
      const vout = tx.vout?.[input.vout] || tx.outputs?.[input.vout] || tx.out?.[input.vout];
      if (!vout) throw new Error(`Missing vout ${input.vout} for tx ${input.txid}`);
      // mempool returns { value: number (sats)?, scriptpubkey }
      if (typeof vout.value === 'number') value = vout.value;
      else if (typeof vout.satoshi === 'number') value = vout.satoshi; // some APIs
      else if (typeof vout.value === 'string') {
        value = vout.value.includes('.') ? Math.round(parseFloat(vout.value) * 1e8) : Number(vout.value);
      }
      script = vout.scriptpubkey || vout.script || vout.scriptPubKey?.hex;
      if (!script || typeof value !== 'number') throw new Error('Cannot resolve script/value for input');
    }

    const witnessUtxo = {
      script: Buffer.from(script, 'hex'),
      value: value as number,
    };

    const addInput: any = {
      hash: input.txid,
      index: input.vout,
      witnessUtxo,
    };
    if (opts.tapInternalKey) addInput.tapInternalKey = opts.tapInternalKey;
    psbt.addInput(addInput);
  }

  for (const out of outputs) {
    // Validate address matches network before adding output
    try {
      bitcoin.address.toOutputScript(out.address, network);
    } catch (e) {
      throw new Error(`Address ${out.address} not valid for ${opts.network || 'mainnet'}`);
    }
    psbt.addOutput({ address: out.address, value: out.value });
  }

  return psbt;
}
