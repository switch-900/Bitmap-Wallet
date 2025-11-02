import * as bitcoin from 'bitcoinjs-lib';
import * as bip32 from 'bip32';
import * as ecc from '@bitcoinerlab/secp256k1';
import { NetworkName, getNetwork } from './types';

bitcoin.initEccLib(ecc as any);

export function deriveTaprootKeypairFromSeed(seed: Buffer, accountIndex = 0, networkName: NetworkName = 'mainnet') {
  const bip32Factory = (bip32 as any).BIP32Factory(ecc);
  const root = bip32Factory.fromSeed(seed);
  const coinType = networkName === 'testnet' ? 1 : 0;
  const node = root.derivePath(`m/86'/${coinType}'/${accountIndex}'/0/0`);
  const xOnlyPubkey = node.publicKey.slice(1, 33);
  return { node, xOnlyPubkey };
}

export function p2trOutputForNode(node: any, networkName: NetworkName = 'mainnet'): { script: Buffer; address: string } {
  const network = getNetwork(networkName);
  const xOnly = node.publicKey.slice(1, 33);
  const p2tr = bitcoin.payments.p2tr({ internalPubkey: xOnly, network });
  if (!p2tr.output || !p2tr.address) throw new Error('Failed to compute p2tr output');
  return { script: p2tr.output, address: p2tr.address };
}

export function pickSigningNodeForPsbt(
  psbt: bitcoin.Psbt,
  seed: Buffer,
  networkName: NetworkName,
  candidateIndexes: number[]
): { node: any; accountIndex: number; matched: boolean; expectedAddress: string } {
  const bip32Factory = (bip32 as any).BIP32Factory(ecc);
  const root = bip32Factory.fromSeed(seed);
  const coinType = networkName === 'testnet' ? 1 : 0;
  // collect witnessUtxo scripts from PSBT inputs
  const inputs: any[] = (psbt as any).data?.inputs || [];
  const witnessScripts: Buffer[] = inputs
    .map((i: any) => i?.witnessUtxo?.script)
    .filter((b: any) => Buffer.isBuffer(b));

  // Prefer derivation metadata when present: try to derive the exact node from tapBip32Derivation.path
  for (const inp of inputs) {
    const tbd: Array<any> = Array.isArray(inp?.tapBip32Derivation) ? inp.tapBip32Derivation : [];
    for (const d of tbd) {
      const path: string | undefined = typeof d?.path === 'string' ? d.path : undefined;
      if (!path || !path.startsWith('m/')) continue;
      try {
        const node = root.derivePath(path);
        const { script, address } = p2trOutputForNode(node, networkName);
        if (witnessScripts.some(ws => ws?.equals(script))) {
          // Try to parse account index m/86'/{coin}'/{account}'/...
          let acct = -1;
          const m = path.match(/^m\/86'\/\d+'\/(\d+)'\//);
          if (m && m[1]) acct = Number(m[1]);
          return { node, accountIndex: acct, matched: true, expectedAddress: address };
        }
      } catch {}
    }
  }

  let best: { node: any; idx: number; matches: number; address: string } | null = null;
  for (const idx of candidateIndexes) {
    const node = root.derivePath(`m/86'/${coinType}'/${idx}'/0/0`);
    const { script, address } = p2trOutputForNode(node, networkName);
    const matches = witnessScripts.filter((ws) => ws?.equals(script)).length;
    if (!best || matches > best.matches) best = { node, idx, matches, address };
  }
  if (best) {
    return { node: best.node, accountIndex: best.idx, matched: best.matches > 0, expectedAddress: best.address };
  }
  // Fallback to first candidate if none provided
  const fallbackIdx = candidateIndexes[0] ?? 0;
  const { node } = deriveTaprootKeypairFromSeed(seed, fallbackIdx, networkName);
  const { address } = p2trOutputForNode(node, networkName);
  return { node, accountIndex: fallbackIdx, matched: false, expectedAddress: address };
}

function tapTweakHash(pubKey: Buffer, h?: Buffer) {
  return bitcoin.crypto.taggedHash('TapTweak', h ? Buffer.concat([pubKey, h]) : pubKey);
}

export function tweakSigner(signerNode: any, tweak?: Buffer) {
  if (!signerNode.privateKey) throw new Error('Private key required for signing');
  const privateKey: Buffer = signerNode.privateKey as Buffer;
  const xOnlyPubkey: Buffer = signerNode.publicKey.slice(1, 33);
  
  // Handle odd parity: negate private key if pubkey starts with 0x03
  let privKey = privateKey;
  if (signerNode.publicKey[0] === 3) {
    const negated = ecc.privateNegate(privateKey);
    if (!negated) throw new Error('Failed to negate private key');
    privKey = Buffer.from(negated);
  }
  
  const t = tapTweakHash(xOnlyPubkey, tweak);
  const tweaked = ecc.privateAdd(privKey, t);
  if (!tweaked) throw new Error('Invalid tweaked private key');
  
  // Return bitcoinjs-lib compatible signer (ECPair-like)
  const bip32Factory = (bip32 as any).BIP32Factory(ecc);
  return bip32Factory.fromPrivateKey(Buffer.from(tweaked), Buffer.alloc(32));
}
