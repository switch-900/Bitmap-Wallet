/**
 * Legacy psbt.ts - Re-exports from modular structure
 * 
 * This file maintains backward compatibility while the new modular structure lives in ./psbt/
 * All exports are forwarded from the new modules:
 * - ./psbt/types.ts - Core types
 * - ./psbt/keys.ts - Key derivation & signing
 * - ./psbt/core.ts - Core PSBT builder
 * - ./psbt/builders.ts - BTC send builders
 * - ./psbt/assets.ts - Asset send builders (NEW!)
 * - ./psbt/signing.ts - Signing functions
 * - ./psbt/finalize.ts - Finalization & broadcasting
 */

// Re-export everything from the new modular structure
export * from './psbt/index';
