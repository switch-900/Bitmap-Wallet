/**
 * wallet/types.ts — Core types for BitmapWallet HD wallet architecture
 *
 * Design principles:
 * - One seed phrase controls the entire wallet
 * - BIP86 Taproot derivation: m/86'/coinType'/account'/branch/index
 * - Local cache is a performance layer; seed -> keys -> addresses -> UTXOs is the source of truth
 * - Ordinals are sats within UTXOs, not account-style NFTs
 * - The wallet can be fully rebuilt from seed + gap limit discovery
 */

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

export type NetworkName = 'mainnet' | 'testnet';

// ---------------------------------------------------------------------------
// Derivation
// ---------------------------------------------------------------------------

/**
 * Address (output script) types the wallet can derive and sign for.
 * Each one is implemented by a handler in wallet/scriptTypes/.
 * Only Taproot key-path (BIP86) exists today.
 */
export type ScriptType = 'p2tr';

/** Script type assumed for cached records written before the field existed. */
export const DEFAULT_SCRIPT_TYPE: ScriptType = 'p2tr';

/** Which chain branch an address belongs to */
export type AddressBranch = 'receive' | 'change';

/**
 * Full BIP86 derivation path info for one address.
 * Path: m/86'/coinType'/accountIndex'/branchIndex/addressIndex
 */
export interface DerivationInfo {
  /** BIP86 account index (usually 0 unless user has multiple "profiles") */
  accountIndex: number;
  /** 0 = external/receive, 1 = internal/change */
  branchIndex: 0 | 1;
  /** Sequential address index within the branch */
  addressIndex: number;
  /** Full derivation path string, e.g. "m/86'/0'/0'/0/5" */
  path: string;
}

// ---------------------------------------------------------------------------
// Address Record — stored in cache
// ---------------------------------------------------------------------------

export interface AddressRecord {
  /** The address (bc1p... for P2TR) */
  address: string;
  /** Which address type this is; selects the handler in wallet/scriptTypes/ */
  scriptType: ScriptType;
  /** Derivation metadata */
  derivation: DerivationInfo;
  /** The hex-encoded scriptPubKey (P2TR: OP_1 <32-byte-xonly>) */
  scriptPubKey: string;
  /**
   * Public key (hex) in the script type's native encoding.
   * For P2TR this is the 32-byte x-only internal key. The field keeps its
   * original name so existing cached records stay readable.
   */
  xOnlyPubKey: string;
  /** Whether this address has been seen on-chain (has or had any transaction) */
  used: boolean;
  /** Block height when this address was last seen with activity, or 0 */
  lastSeenHeight: number;
  /** Branch shorthand */
  branch: AddressBranch;
}

/**
 * Read an address record from the cache. Records written before `scriptType`
 * existed are P2TR, so the missing field is filled in rather than forcing a resync.
 */
export function normalizeAddressRecord(record: AddressRecord): AddressRecord {
  if (record && !record.scriptType) {
    return { ...record, scriptType: DEFAULT_SCRIPT_TYPE };
  }
  return record;
}

// ---------------------------------------------------------------------------
// UTXO Record — stored in cache
// ---------------------------------------------------------------------------

export type UtxoStatus = 'unspent' | 'spent' | 'pending';

export type UtxoClassification =
  | 'cardinal'        // pure BTC, safe to spend
  | 'inscription'     // contains one or more inscriptions
  | 'rune'            // contains rune balance
  | 'rare-sat'        // contains uncommon+ rarity sats
  | 'mixed'           // multiple asset types
  | 'unknown';        // not yet inspected

export interface UtxoRecord {
  /** Outpoint: "txid:vout" */
  outpoint: string;
  /** The txid */
  txid: string;
  /** The output index */
  vout: number;
  /** The address that owns this UTXO */
  address: string;
  /** Value in satoshis */
  value: number;
  /** Hex scriptPubKey */
  scriptPubKey: string;
  /** Current status */
  status: UtxoStatus;
  /** Block height where this UTXO was confirmed (0 for mempool) */
  height: number;
  /** Whether this UTXO has been inspected for assets */
  inspected: boolean;
  /** UTXO classification after inspection */
  classification: UtxoClassification;
}

// ---------------------------------------------------------------------------
// Asset Record — stored alongside UTXO in cache
// ---------------------------------------------------------------------------

export interface InscriptionRef {
  inscriptionId: string;
  contentType?: string;
  /** Sat number the inscription lives on, if known */
  satNumber?: number;
}

export interface RuneBalance {
  runeId: string;
  runeName?: string;
  amount: string; // string to handle large numbers
  symbol?: string;
}

export interface SatRange {
  start: number;
  end: number;
  /** Rarity of the notable sat in this range, if any */
  rarity?: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
}

export interface AssetRecord {
  /** Outpoint this asset record is attached to */
  outpoint: string;
  /** Inscriptions in this UTXO */
  inscriptions: InscriptionRef[];
  /** Rune balances in this UTXO */
  runes: RuneBalance[];
  /** Rare/notable sat ranges */
  rareSats: SatRange[];
  /** Full sat ranges in this UTXO (for ordinal theory precision) */
  satRanges: SatRange[];
}

// ---------------------------------------------------------------------------
// Wallet Metadata — top-level cache record
// ---------------------------------------------------------------------------

export interface WalletMeta {
  /** Network this wallet state targets */
  network: NetworkName;
  /** Base derivation path (without branch/index), e.g. "m/86'/0'/0'" */
  derivationBase: string;
  /** BIP86 account index */
  accountIndex: number;
  /** Highest derived receive address index */
  lastDerivedReceiveIndex: number;
  /** Highest derived change address index */
  lastDerivedChangeIndex: number;
  /** Highest *used* receive address index (with on-chain activity) */
  lastUsedReceiveIndex: number;
  /** Highest *used* change address index (with on-chain activity) */
  lastUsedChangeIndex: number;
  /** Gap limit for address discovery (default: 20) */
  gapLimit: number;
  /** Last block height that was synced */
  lastSyncHeight: number;
  /** Timestamp of last successful sync (epoch ms) */
  lastSyncTimestamp: number;
}

// ---------------------------------------------------------------------------
// Wallet State — the full cached wallet state
// ---------------------------------------------------------------------------

export interface WalletState {
  meta: WalletMeta;
  /** Map of address -> AddressRecord */
  addresses: Record<string, AddressRecord>;
  /** Map of "txid:vout" -> UtxoRecord */
  utxos: Record<string, UtxoRecord>;
  /** Map of "txid:vout" -> AssetRecord */
  assets: Record<string, AssetRecord>;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

export const DEFAULT_GAP_LIMIT = 20;
export const DEFAULT_DERIVATION_BASE = "m/86'/0'/0'";

export function createEmptyWalletState(
  network: NetworkName = 'mainnet',
  accountIndex: number = 0
): WalletState {
  const coinType = network === 'testnet' ? 1 : 0;
  return {
    meta: {
      network,
      derivationBase: `m/86'/${coinType}'/${accountIndex}'`,
      accountIndex,
      lastDerivedReceiveIndex: -1,
      lastDerivedChangeIndex: -1,
      lastUsedReceiveIndex: -1,
      lastUsedChangeIndex: -1,
      gapLimit: DEFAULT_GAP_LIMIT,
      lastSyncHeight: 0,
      lastSyncTimestamp: 0,
    },
    addresses: {},
    utxos: {},
    assets: {},
  };
}

// ---------------------------------------------------------------------------
// Coin selection types
// ---------------------------------------------------------------------------

export interface CoinSelectionResult {
  /** Selected UTXOs to use as inputs */
  inputs: UtxoRecord[];
  /** Total input value (sats) */
  totalInput: number;
  /** Estimated fee (sats) */
  fee: number;
  /** Change amount (sats), 0 if no change output needed */
  change: number;
}

// ---------------------------------------------------------------------------
// Sync types
// ---------------------------------------------------------------------------

export interface SyncProgress {
  phase: 'idle' | 'addresses' | 'utxos' | 'assets' | 'done' | 'error';
  /** Number of addresses checked so far */
  addressesChecked: number;
  /** Total addresses to check */
  addressesTotal: number;
  /** Number of UTXOs found */
  utxosFound: number;
  /** Error message if phase === 'error' */
  errorMessage?: string;
}

// ---------------------------------------------------------------------------
// Chain provider / asset inspector interfaces (adapter pattern)
// ---------------------------------------------------------------------------

/** Abstract chain data provider — swap implementations for different APIs */
export interface ChainProvider {
  /** Fetch UTXOs for an address */
  fetchUtxos(address: string, network: NetworkName): Promise<RawUtxo[]>;
  /** Check if an address has any transaction history */
  hasActivity(address: string, network: NetworkName): Promise<boolean>;
  /** Fetch a raw transaction by txid */
  fetchTx(txid: string, network: NetworkName): Promise<any>;
  /** Fetch raw tx hex */
  fetchTxHex(txid: string, network: NetworkName): Promise<string>;
  /** Broadcast a raw transaction */
  broadcastTx(txHex: string, network: NetworkName): Promise<string>;
  /** Fetch recommended fee rates */
  fetchFeeRates(network: NetworkName): Promise<{ fast: number; medium: number; slow: number }>;
}

export interface RawUtxo {
  txid: string;
  vout: number;
  value: number;
  status: { confirmed: boolean; block_height?: number };
}

/** Abstract asset inspector — swap implementations for different indexers */
export interface AssetInspector {
  /** Inspect a single UTXO for inscriptions, runes, rare sats */
  inspectUtxo(txid: string, vout: number, value: number): Promise<AssetRecord>;
  /** Batch inspect multiple UTXOs (default implementation: sequential) */
  inspectUtxos?(outpoints: Array<{ txid: string; vout: number; value: number }>): Promise<Map<string, AssetRecord>>;
}
