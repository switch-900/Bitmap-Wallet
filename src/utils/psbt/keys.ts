import * as bitcoin from 'bitcoinjs-lib';
import * as bip32 from 'bip32';
import { ecc } from '../ecc'; // shared ECC init
import { NetworkName, getNetwork } from './types';

/**
 * Derive a Taproot keypair from a seed.
 *
 * UPDATED: now supports branchIndex (0=receive, 1=change) and addressIndex
 * for HD multi-address wallets. Defaults maintain backward compatibility
 * (branch 0, index 0 = legacy single-address behavior).
 */
export function deriveTaprootKeypairFromSeed(
  seed: Buffer,
  accountIndex = 0,
  networkName: NetworkName = 'mainnet',
  branchIndex: 0 | 1 = 0,
  addressIndex: number = 0
) {
  const bip32Factory = (bip32 as any).BIP32Factory(ecc);
  const root = bip32Factory.fromSeed(seed);
  const coinType = networkName === 'testnet' ? 1 : 0;
  const path = `m/86'/${coinType}'/${accountIndex}'/${branchIndex}/${addressIndex}`;
  const node = root.derivePath(path);
  const xOnlyPubkey = node.publicKey.slice(1, 33);
  return { node, xOnlyPubkey, path };
}

export function p2trOutputForNode(node: any, networkName: NetworkName = 'mainnet'): { script: Buffer; address: string } {
  const network = getNetwork(networkName);
  const xOnly = node.publicKey.slice(1, 33);
  const p2tr = bitcoin.payments.p2tr({ internalPubkey: xOnly, network });
  if (!p2tr.output || !p2tr.address) throw new Error('Failed to compute p2tr output');
  return { script: p2tr.output, address: p2tr.address };
}

/**
 * Find the best signing node for a PSBT from candidate account indexes.
 *
 * UPDATED: Now also scans multiple address indexes within each account
 * to support HD multi-address wallets. The maxAddressIndex parameter
 * controls how far to scan on each branch (receive + change).
 *
 * Priority:
 * 1. tapBip32Derivation metadata in inputs (exact path match)
 * 2. Scanning candidateIndexes × branch × addressIndex for script match
 * 3. Fallback to first candidate at /0/0
 */
export function pickSigningNodeForPsbt(
  psbt: bitcoin.Psbt,
  seed: Buffer,
  networkName: NetworkName,
  candidateIndexes: number[],
  maxAddressIndex: number = 20
): { node: any; accountIndex: number; matched: boolean; expectedAddress: string; path: string } {
  const bip32Factory = (bip32 as any).BIP32Factory(ecc);
  const root = bip32Factory.fromSeed(seed);
  const coinType = networkName === 'testnet' ? 1 : 0;
  // collect witnessUtxo scripts from PSBT inputs
  const inputs: any[] = (psbt as any).data?.inputs || [];
  const witnessScripts: Buffer[] = inputs
    .map((i: any) => i?.witnessUtxo?.script)
    .filter((b: any) => Buffer.isBuffer(b));

  // 1. Prefer derivation metadata when present
  for (const inp of inputs) {
    const tbd: Array<any> = Array.isArray(inp?.tapBip32Derivation) ? inp.tapBip32Derivation : [];
    for (const d of tbd) {
      const path: string | undefined = typeof d?.path === 'string' ? d.path : undefined;
      if (!path || !path.startsWith('m/')) continue;
      try {
        const node = root.derivePath(path);
        const { script, address } = p2trOutputForNode(node, networkName);
        if (witnessScripts.some(ws => ws?.equals(script))) {
          let acct = -1;
          const m = path.match(/^m\/86'\/\d+'\/(\d+)'\//);
          if (m && m[1]) acct = Number(m[1]);
          return { node, accountIndex: acct, matched: true, expectedAddress: address, path };
        }
      } catch {}
    }
  }

  // 2. Scan candidate account indexes × branch × address index
  let best: { node: any; idx: number; matches: number; address: string; path: string } | null = null;
  for (const acctIdx of candidateIndexes) {
    for (const branch of [0, 1] as const) {
      for (let addrIdx = 0; addrIdx <= maxAddressIndex; addrIdx++) {
        const path = `m/86'/${coinType}'/${acctIdx}'/${branch}/${addrIdx}`;
        const node = root.derivePath(path);
        const { script, address } = p2trOutputForNode(node, networkName);
        const matches = witnessScripts.filter((ws) => ws?.equals(script)).length;
        if (matches > 0 && (!best || matches > best.matches)) {
          best = { node, idx: acctIdx, matches, address, path };
        }
      }
    }
  }
  if (best) {
    return { node: best.node, accountIndex: best.idx, matched: best.matches > 0, expectedAddress: best.address, path: best.path };
  }

  // 3. Fallback to first candidate at /0/0
  const fallbackIdx = candidateIndexes[0] ?? 0;
  const fallbackPath = `m/86'/${coinType}'/${fallbackIdx}'/0/0`;
  const { node } = deriveTaprootKeypairFromSeed(seed, fallbackIdx, networkName);
  const { address } = p2trOutputForNode(node, networkName);
  return { node, accountIndex: fallbackIdx, matched: false, expectedAddress: address, path: fallbackPath };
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
