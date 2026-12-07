/**
 * wallet/index.ts — Barrel export for the HD wallet module
 *
 * This module replaces the single-address model with a proper HD wallet:
 *
 * Architecture:
 *   Seed phrase
 *   → master key (BIP32)
 *   → HD derivation (BIP86 Taproot)
 *   → many receive/change addresses
 *   → gap-limit address discovery
 *   → UTXO tracking per address
 *   → asset inspection per UTXO
 *   → Ordinal ownership by UTXO
 *   → PSBT signing per derived key
 *
 * Module structure:
 *   types.ts          — Core interfaces and data model
 *   derivation.ts     — BIP86 key/address derivation
 *   walletStore.ts    — Persistent cache (IndexedDB + chrome.storage)
 *   addressDiscovery  — Gap-limit address scanning
 *   utxoManager.ts    — UTXO fetch, tracking, classification
 *   coinControl.ts    — Safe coin selection with Ordinal protection
 *   hdSigner.ts       — Multi-address PSBT signing
 *   assetInspector.ts — Pluggable asset detection (ordinals, runes, etc.)
 *   chainProvider.ts  — Pluggable chain data provider
 *   syncEngine.ts     — Sync orchestrator (startup, block events, restore)
 */

// Types
export type {
  NetworkName,
  ScriptType,
  AddressBranch,
  DerivationInfo,
  AddressRecord,
  UtxoStatus,
  UtxoClassification,
  UtxoRecord,
  InscriptionRef,
  RuneBalance,
  SatRange,
  AssetRecord,
  WalletMeta,
  WalletState,
  CoinSelectionResult,
  SyncProgress,
  ChainProvider,
  RawUtxo,
  AssetInspector,
} from './types';

export {
  DEFAULT_GAP_LIMIT,
  DEFAULT_DERIVATION_BASE,
  DEFAULT_SCRIPT_TYPE,
  createEmptyWalletState,
  normalizeAddressRecord,
} from './types';

// Address types
export { getHandler, getAllHandlers, findHandlerForScript } from './scriptTypes';
export type { ScriptTypeHandler, DerivedOutput, MessageScheme } from './scriptTypes';

// Derivation
export {
  deriveAddress,
  deriveAddressRange,
  deriveKeypair,
  deriveKeypairForAddress,
  deriveFreshReceiveAddress,
  deriveFreshChangeAddress,
  toAddressRecord,
  getNetwork,
  getCoinType,
  getMasterFingerprint,
  getAccountXpub,
  getAccountDescriptors,
} from './derivation';
export type { DerivedAddress, DerivedKeypair } from './derivation';

// Storage
export { walletStore } from './walletStore';

// Address Discovery
export { discoverAddresses, scanFrontier, preDeriveAddresses } from './addressDiscovery';
export type { DiscoveryOptions, DiscoveryResult } from './addressDiscovery';

// UTXO Management
export {
  syncUtxos,
  classifyFromAssetRecord,
  calculateBalances,
  getSpendableUtxos,
  getAssetUtxos,
  getUtxosForAddress,
  getAssetForUtxo,
  getAllInscriptions,
} from './utxoManager';
export type { UtxoSyncResult } from './utxoManager';

// Coin Control
export {
  selectCoins,
  selectCoinsForFees,
  getSpendSafety,
  getSpendWarning,
  validateSpend,
} from './coinControl';
export type { CoinSelectionOptions, SpendSafety, SpendValidation } from './coinControl';

// Signing
export { signPsbtHd, previewSigning } from './hdSigner';
export { signBip322Simple, verifyBip322Simple } from './bip322';

// Message signing, public keys and asset proofs
export {
  ProviderError,
  getCurrentPaymentAddress,
  legacyAddressRecord,
  resolveSigningAddress,
  normalizeSignatureType,
  signMessageForRecord,
  verifyMessageSignature,
  getPublicKeyForAddress,
  validateChallenge,
  validateInscriptionId,
  buildAssetProofMessage,
  findInscriptionHolder,
  prepareAssetProof,
  createAssetProof,
  ASSET_PROOF_HEADER,
} from './messageSigning';
export type {
  ResolveAddressOptions,
  MessageSignature,
  AssetProofFields,
  InscriptionHolder,
  PreparedAssetProof,
  AssetProof,
} from './messageSigning';
export type { HdSigningResult, SigningPreview } from './hdSigner';

// Asset Inspector
export { OrdinalComAssetInspector, getDefaultAssetInspector } from './assetInspector';

// Chain Provider
export { DefaultChainProvider, getDefaultChainProvider } from './chainProvider';

// Sync Engine
export { syncWallet, quickUtxoSync, restoreFromSeed } from './syncEngine';
export type { SyncMode, SyncOptions, SyncResult } from './syncEngine';
