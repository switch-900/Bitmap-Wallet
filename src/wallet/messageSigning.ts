/**
 * wallet/messageSigning.ts — address resolution, message signing and asset proofs
 *
 * The provider methods signMessage, getPublicKey and proveAsset are thin
 * wrappers (in background.ts and popup/Approve.tsx) around the functions here.
 * Everything in this file is pure: no chrome.*, no storage, no network. It works
 * on a WalletState that the caller loaded from the cache.
 *
 * SECURITY: only signMessageForRecord touches key material. It derives one
 * keypair, signs, and lets it go out of scope. The caller owns the seed buffer
 * and must zero it in a `finally` block.
 */

import * as bitcoin from 'bitcoinjs-lib';
import { deriveKeypair, getNetwork } from './derivation';
import { signBip322Simple, verifyBip322Simple } from './bip322';
import { getHandler } from './scriptTypes';
import type { MessageScheme } from './scriptTypes';
import { DEFAULT_SCRIPT_TYPE } from './types';
import type { AddressRecord, NetworkName, ScriptType, WalletState } from './types';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** An error with a provider (JSON-RPC style) error code attached. */
export class ProviderError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
  }
}

/** Invalid params */
const E_PARAMS = -32602;
/** Request failed */
const E_FAILED = -32000;

// ---------------------------------------------------------------------------
// Current address
// ---------------------------------------------------------------------------

/**
 * The current active payment address — the address that holds (or most recently
 * held) funds. This is the receive-branch address at `lastUsedReceiveIndex`,
 * NOT the next unused one. It is what `getAddress` returns, and therefore the
 * default address for signMessage and getPublicKey.
 */
export function getCurrentPaymentAddress(state: WalletState, ordinalsAddress?: string | null): string | null {
  const lastUsedIdx = state.meta.lastUsedReceiveIndex;
  // Find the receive address at the lastUsedReceiveIndex (the one with activity)
  const atIndex = Object.values(state.addresses)
    .filter(a => a.branch === 'receive' && a.derivation.addressIndex === lastUsedIdx)
    [0];
  if (atIndex && atIndex.address !== ordinalsAddress) return atIndex.address;
  // If that address is the ordinals address, find the nearest used receive address
  const usedReceive = Object.values(state.addresses)
    .filter(a => a.branch === 'receive' && a.used && a.address !== ordinalsAddress)
    .sort((a, b) => b.derivation.addressIndex - a.derivation.addressIndex);
  if (usedReceive.length > 0) return usedReceive[0].address;
  // Fallback: any receive address
  return atIndex?.address ?? null;
}

// ---------------------------------------------------------------------------
// Resolving which address signs
// ---------------------------------------------------------------------------

/**
 * A stand-in record for a wallet that has no HD state yet (never synced).
 * Such a wallet has exactly one address, at branch 0 index 0 of the account.
 * signMessageForRecord re-derives the key and refuses to sign unless it really
 * produces `address`, so a wrong guess can never yield a signature.
 */
export function legacyAddressRecord(
  address: string,
  accountIndex: number,
  network: NetworkName,
  scriptType: ScriptType = DEFAULT_SCRIPT_TYPE
): AddressRecord {
  const coinType = network === 'testnet' ? 1 : 0;
  return {
    address,
    scriptType,
    derivation: {
      accountIndex,
      branchIndex: 0,
      addressIndex: 0,
      path: `m/${getHandler(scriptType).purpose}'/${coinType}'/${accountIndex}'/0/0`,
    },
    scriptPubKey: '',
    xOnlyPubKey: '',
    used: false,
    lastSeenHeight: 0,
    branch: 'receive',
  };
}

export interface ResolveAddressOptions {
  /** Address the caller asked for. Must be one of the wallet's own. */
  requestedAddress?: unknown;
  /** What getAddress returns right now; used when no address is requested. */
  defaultAddress?: string | null;
  /** Active account index (only used for the never-synced fallback). */
  accountIndex?: number;
  network?: NetworkName;
}

/**
 * Decide which address record signs (or whose public key is returned).
 *
 * - A requested address must exist in the HD wallet state; otherwise this throws.
 * - With no requested address, the default address is used. If the wallet has
 *   never been synced the default is not in the state, and a legacy record for
 *   branch 0 / index 0 is returned instead.
 */
export function resolveSigningAddress(state: WalletState | null, opts: ResolveAddressOptions): AddressRecord {
  const { requestedAddress, defaultAddress } = opts;

  if (requestedAddress !== undefined && requestedAddress !== null && requestedAddress !== '') {
    if (typeof requestedAddress !== 'string') {
      throw new ProviderError(E_PARAMS, 'Invalid address: expected a string.');
    }
    const record = state ? ownRecord(state, requestedAddress) : null;
    if (!record) {
      throw new ProviderError(E_PARAMS, `Address ${requestedAddress} does not belong to this wallet.`);
    }
    return record;
  }

  if (!defaultAddress) {
    throw new ProviderError(E_FAILED, 'No address available. Create or unlock a wallet first.');
  }
  const record = state ? ownRecord(state, defaultAddress) : null;
  if (record) return record;
  return legacyAddressRecord(defaultAddress, opts.accountIndex ?? 0, opts.network ?? 'mainnet');
}

function ownRecord(state: WalletState, address: string): AddressRecord | null {
  // Own-property check so names like "constructor" never resolve to a prototype member
  if (!Object.prototype.hasOwnProperty.call(state.addresses, address)) return null;
  const record = state.addresses[address];
  if (!record || record.address !== address) return null;
  return record.scriptType ? record : { ...record, scriptType: DEFAULT_SCRIPT_TYPE };
}

// ---------------------------------------------------------------------------
// Signature type requested by the caller
// ---------------------------------------------------------------------------

/**
 * Check the signature type a caller asked for. BIP-322 simple is the only
 * output, so this either returns 'bip322-simple' or throws.
 */
export function normalizeSignatureType(type: unknown): 'bip322-simple' {
  if (type === undefined || type === null || type === '') return 'bip322-simple';
  if (typeof type !== 'string') {
    throw new ProviderError(E_PARAMS, 'Invalid signature type: expected a string.');
  }
  const t = type.trim().toLowerCase();
  if (t === 'bip322-simple' || t === 'bip322') return 'bip322-simple';
  if (t === 'ecdsa') {
    throw new ProviderError(
      E_PARAMS,
      'ECDSA message signing is not supported: Taproot addresses require BIP-322. Use type "bip322-simple".'
    );
  }
  throw new ProviderError(E_PARAMS, `Unsupported signature type "${type}". Use "bip322-simple".`);
}

// ---------------------------------------------------------------------------
// Signing
// ---------------------------------------------------------------------------

export interface MessageSignature {
  address: string;
  scheme: MessageScheme;
  signature: string;
  derivationPath: string;
}

/**
 * Sign a message with the key of one address record, using the scheme of the
 * record's script type (BIP-322 simple for P2TR).
 *
 * The key is derived from the record's derivation info and the result is
 * checked against the record's address before anything is signed.
 */
export function signMessageForRecord(
  seed: Buffer,
  record: AddressRecord,
  message: string,
  network: NetworkName
): MessageSignature {
  if (typeof message !== 'string') throw new ProviderError(E_PARAMS, 'Message must be a string.');
  const scriptType = record.scriptType ?? DEFAULT_SCRIPT_TYPE;
  const scheme = getHandler(scriptType).messageScheme;

  const kp = deriveKeypair(
    seed,
    record.derivation.accountIndex,
    record.derivation.branchIndex,
    record.derivation.addressIndex,
    network,
    scriptType
  );
  if (kp.address !== record.address) {
    throw new ProviderError(E_FAILED, `Address ${record.address} does not belong to this wallet.`);
  }

  let signature: string;
  switch (scheme) {
    case 'bip322-p2tr':
      signature = signBip322Simple(message, kp, network);
      break;
    default:
      throw new ProviderError(E_FAILED, `Unsupported message signing scheme: ${String(scheme)}`);
  }

  return { address: kp.address, scheme, signature, derivationPath: kp.derivation.path };
}

/** Verify a message signature made under one of the wallet's schemes. */
export function verifyMessageSignature(
  scheme: string,
  message: string,
  address: string,
  signature: string,
  network: NetworkName = 'mainnet'
): boolean {
  switch (scheme) {
    case 'bip322-p2tr':
      return verifyBip322Simple(message, address, signature, network);
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Public key
// ---------------------------------------------------------------------------

/**
 * Public key (hex) for the address getAddress returns, or for a requested
 * address the wallet owns. For P2TR this is the 32-byte x-only internal key.
 *
 * `legacyPublicKey` is the key cached before HD state existed; it is returned
 * only when it really is the key of the default address.
 */
export function getPublicKeyForAddress(
  state: WalletState | null,
  opts: ResolveAddressOptions & { legacyPublicKey?: string | null }
): string {
  const record = resolveSigningAddress(state, opts);
  if (record.xOnlyPubKey) return record.xOnlyPubKey;

  // Never-synced wallet: fall back to the cached key if it matches the address
  const legacy = opts.legacyPublicKey;
  if (legacy && /^[0-9a-fA-F]{64}$/.test(legacy)) {
    try {
      const { address } = bitcoin.payments.p2tr({
        internalPubkey: Buffer.from(legacy, 'hex'),
        network: getNetwork(opts.network ?? 'mainnet'),
      });
      if (address === record.address) return legacy.toLowerCase();
    } catch { /* not a valid key */ }
  }
  return '';
}

// ---------------------------------------------------------------------------
// Asset proofs
// ---------------------------------------------------------------------------

export const ASSET_PROOF_HEADER = 'BitmapWallet asset proof v1';
export const CHALLENGE_MIN_LENGTH = 8;
export const CHALLENGE_MAX_LENGTH = 128;

/** Challenge: string, 8 to 128 characters, printable ASCII (0x20-0x7E), no newlines. */
export function validateChallenge(challenge: unknown): string {
  if (typeof challenge !== 'string') {
    throw new ProviderError(E_PARAMS, 'Invalid challenge: expected a string.');
  }
  if (challenge.length < CHALLENGE_MIN_LENGTH || challenge.length > CHALLENGE_MAX_LENGTH) {
    throw new ProviderError(
      E_PARAMS,
      `Invalid challenge: must be ${CHALLENGE_MIN_LENGTH} to ${CHALLENGE_MAX_LENGTH} characters.`
    );
  }
  if (!/^[\x20-\x7e]+$/.test(challenge)) {
    throw new ProviderError(E_PARAMS, 'Invalid challenge: printable ASCII only, no newlines.');
  }
  return challenge;
}

/** Inscription id: 64 hex characters of txid, "i", then the index. */
export function validateInscriptionId(inscriptionId: unknown): string {
  if (typeof inscriptionId !== 'string' || !/^[0-9a-f]{64}i(0|[1-9][0-9]{0,9})$/.test(inscriptionId)) {
    throw new ProviderError(E_PARAMS, 'Invalid inscriptionId: expected "<txid>i<index>".');
  }
  return inscriptionId;
}

export interface AssetProofFields {
  origin: string;
  inscriptionId: string;
  challenge: string;
  /** ISO 8601 UTC timestamp, e.g. 2026-01-31T12:00:00.000Z */
  issued: string;
}

/**
 * The exact message a proof signs. The wallet builds it; apps cannot supply text.
 * One field per line, no trailing newline.
 */
export function buildAssetProofMessage(fields: AssetProofFields): string {
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value !== 'string' || !value.length || /[\r\n]/.test(value)) {
      throw new ProviderError(E_PARAMS, `Invalid asset proof field: ${name}`);
    }
  }
  return [
    ASSET_PROOF_HEADER,
    `origin: ${fields.origin}`,
    `inscription: ${fields.inscriptionId}`,
    `challenge: ${fields.challenge}`,
    `issued: ${fields.issued}`,
  ].join('\n');
}

export interface InscriptionHolder {
  inscriptionId: string;
  /** "txid:vout" of the UTXO that carries the inscription */
  outpoint: string;
  /** The wallet address holding that UTXO */
  record: AddressRecord;
  contentType?: string;
}

/**
 * Find which of the wallet's addresses holds an inscription, from the cached
 * HD wallet state. Returns null if the wallet does not hold it.
 */
export function findInscriptionHolder(state: WalletState | null, inscriptionId: string): InscriptionHolder | null {
  if (!state) return null;
  for (const [outpoint, asset] of Object.entries(state.assets || {})) {
    const ref = (asset?.inscriptions || []).find(i => i.inscriptionId === inscriptionId);
    if (!ref) continue;
    const utxo = state.utxos[outpoint];
    if (!utxo || utxo.status === 'spent') continue;
    const record = ownRecord(state, utxo.address);
    if (!record) continue;
    return { inscriptionId, outpoint, record, contentType: ref.contentType };
  }
  return null;
}

/** What background.ts stores in the approval request for proveAsset. */
export interface PreparedAssetProof extends AssetProofFields {
  outpoint: string;
  address: string;
  derivationPath: string;
  scriptType: ScriptType;
  scheme: MessageScheme;
  contentType?: string;
  message: string;
}

/**
 * Validate a proveAsset request and work out what would be signed.
 * Throws a ProviderError if the params are malformed or the wallet does not
 * hold the inscription. No key material is involved.
 */
export function prepareAssetProof(
  state: WalletState | null,
  req: { origin: string; inscriptionId: unknown; challenge: unknown; issued: string }
): PreparedAssetProof {
  const inscriptionId = validateInscriptionId(req.inscriptionId);
  const challenge = validateChallenge(req.challenge);
  const holder = findInscriptionHolder(state, inscriptionId);
  if (!holder) {
    throw new ProviderError(E_FAILED, `This wallet does not hold inscription ${inscriptionId}.`);
  }
  const scriptType = holder.record.scriptType ?? DEFAULT_SCRIPT_TYPE;
  const fields: AssetProofFields = { origin: req.origin, inscriptionId, challenge, issued: req.issued };
  return {
    ...fields,
    outpoint: holder.outpoint,
    address: holder.record.address,
    derivationPath: holder.record.derivation.path,
    scriptType,
    scheme: getHandler(scriptType).messageScheme,
    contentType: holder.contentType,
    message: buildAssetProofMessage(fields),
  };
}

/** The value proveAsset returns to the app. */
export interface AssetProof {
  inscriptionId: string;
  outpoint: string;
  address: string;
  scheme: MessageScheme;
  message: string;
  signature: string;
}

/**
 * Build and sign an asset proof. Looks the inscription up again in `state`
 * (so the signer never trusts what the request carried), builds the message
 * and signs it with the key of the holding address.
 */
export function createAssetProof(
  seed: Buffer,
  state: WalletState | null,
  req: { origin: string; inscriptionId: unknown; challenge: unknown; issued: string },
  network: NetworkName
): AssetProof {
  const prepared = prepareAssetProof(state, req);
  const holder = findInscriptionHolder(state, prepared.inscriptionId)!;
  const signed = signMessageForRecord(seed, holder.record, prepared.message, network);
  return {
    inscriptionId: prepared.inscriptionId,
    outpoint: prepared.outpoint,
    address: signed.address,
    scheme: signed.scheme,
    message: prepared.message,
    signature: signed.signature,
  };
}
