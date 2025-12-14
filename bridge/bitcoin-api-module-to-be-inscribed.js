/**
 * 🎨 Bitmap Wallet - Bitcoin API Module
 * 
 * This is a reusable module inscription that provides Bitcoin/Ordinals APIs.
 * 
 * Usage:
 * ```javascript
 * // Import from sat inscription (always gets latest version)
 * const btcapi = await import('/r/sat/{404079598249183}/at/-1/content');
 * 
 * // Use the APIs
 * const utxos = await btcapi.getAddressUtxos('bc1p...');
 * const fees = await btcapi.getFeeRates();
 * const ordinals = await btcapi.getOrdinals('txid:vout');
 * 
 * // Get block with all transaction details (blockchain.info)
 * const block = await btcapi.getBlockWithTxs(870000);
 * 
 * // Subscribe to real-time block updates
 * const unsubscribe = await btcapi.subscribeToBlocks((block) => {
 *   console.log(`New block: ${block.height}`);
 * });
 * 
 * // Or destructure what you need
 * const { getAddressUtxos, getFeeRates, getBlockWithTxs } = btcapi.default;
 * ```
 * 
 * @version 1.2.0
 * @author @switch-900
 */

// Constants
const VALID_NETWORKS = ['mainnet', 'testnet'];

// Cache the bridge reference
let bridgeCache = null;

// Check if Bitmap Wallet bridge is available
function checkBridge() {
  if (bridgeCache) return bridgeCache;
  
  if (typeof window.btcapi === 'undefined') {
    const error = new Error(
      '❌ Bitmap Wallet not detected!\n\n' +
      'This inscription requires the Bitmap Wallet browser extension.\n' +
      'Please install Bitmap Wallet from your browser\'s extension store.\n\n' +
      'After installing, refresh this page.'
    );
    error.name = 'BitmapWalletNotInstalled';
    throw error;
  }
  
  bridgeCache = window.btcapi;
  return bridgeCache;
}

// Input validation helpers
function validateNetwork(network) {
  if (!VALID_NETWORKS.includes(network)) {
    throw new Error(`Invalid network: ${network}. Must be 'mainnet' or 'testnet'`);
  }
}

function validateAddress(address) {
  if (!address || typeof address !== 'string') {
    throw new Error('Invalid address: must be a non-empty string');
  }
}

function validateTxid(txid) {
  if (!txid || typeof txid !== 'string' || !/^[a-fA-F0-9]{64}$/.test(txid)) {
    throw new Error('Invalid txid: must be a 64-character hex string');
  }
}

function validateOutpoint(outpoint) {
  if (!outpoint || typeof outpoint !== 'string' || !outpoint.includes(':')) {
    throw new Error('Invalid outpoint: must be in format "txid:vout"');
  }
}

// ============================================================================
// BITCOIN DATA APIs
// ============================================================================

/**
 * Get UTXOs for a Bitcoin address
 * @param {string} address - Bitcoin address
 * @param {string} network - 'mainnet' or 'testnet' (default: 'mainnet')
 * @returns {Promise<Array<{txid: string, vout: number, value: number, status: Object}>>} Array of UTXOs
 * @throws {Error} If wallet not installed or invalid parameters
 */
export async function getAddressUtxos(address, network = 'mainnet') {
  validateAddress(address);
  validateNetwork(network);
  const bridge = checkBridge();
  return await bridge.getAddressUtxos(address, network);
}

/**
 * Get transaction details
 * @param {string} txid - Transaction ID (64-character hex string)
 * @param {string} network - 'mainnet' or 'testnet' (default: 'mainnet')
 * @returns {Promise<Object>} Transaction object with txid, version, locktime, inputs, outputs, etc.
 * @throws {Error} If wallet not installed or invalid parameters
 */
export async function getTransaction(txid, network = 'mainnet') {
  validateTxid(txid);
  validateNetwork(network);
  const bridge = checkBridge();
  return await bridge.getTransaction(txid, network);
}

/**
 * Get raw transaction hex
 * @param {string} txid - Transaction ID (64-character hex string)
 * @param {string} network - 'mainnet' or 'testnet' (default: 'mainnet')
 * @returns {Promise<string>} Raw transaction hex string
 * @throws {Error} If wallet not installed or invalid parameters
 */
export async function getTransactionHex(txid, network = 'mainnet') {
  validateTxid(txid);
  validateNetwork(network);
  const bridge = checkBridge();
  return await bridge.getTransactionHex(txid, network);
}

/**
 * Get block by hash
 * @param {string} hash - Block hash (64-character hex string)
 * @param {string} network - 'mainnet' or 'testnet' (default: 'mainnet')
 * @returns {Promise<Object>} Block object with id, height, version, timestamp, tx_count, etc.
 * @throws {Error} If wallet not installed or invalid parameters
 */
export async function getBlock(hash, network = 'mainnet') {
  if (!hash || typeof hash !== 'string' || !/^[a-fA-F0-9]{64}$/.test(hash)) {
    throw new Error('Invalid block hash: must be a 64-character hex string');
  }
  validateNetwork(network);
  const bridge = checkBridge();
  return await bridge.getBlock(hash, network);
}

/**
 * Get block with all transaction details by block number/height
 * Fetches from blockchain.info which returns complete transaction objects in a single call
 * @param {number} blockNumber - Block height (non-negative integer)
 * @returns {Promise<Object>} Block object with height, hash, time, and full tx array with all transaction details
 * @throws {Error} If wallet not installed or invalid parameters
 * @example
 * const block = await getBlockWithTxs(870000);
 * console.log(`Block ${block.height} has ${block.tx.length} transactions`);
 * block.tx.forEach(tx => {
 *   console.log(`TX ${tx.hash}: ${tx.out.length} outputs`);
 *   tx.out.forEach(output => console.log(`  ${output.value} sats`));
 * });
 */
export async function getBlockWithTxs(blockNumber) {
  if (typeof blockNumber !== 'number' || blockNumber < 0 || !Number.isInteger(blockNumber)) {
    throw new Error('Invalid block number: must be a non-negative integer');
  }
  const bridge = checkBridge();
  return await bridge.getBlockWithTxs(blockNumber);
}

/**
 * Get block hash at specific height
 * @param {number} height - Block height (non-negative integer)
 * @param {string} network - 'mainnet' or 'testnet' (default: 'mainnet')
 * @returns {Promise<string>} Block hash
 * @throws {Error} If wallet not installed or invalid parameters
 */
export async function getBlockAtHeight(height, network = 'mainnet') {
  if (typeof height !== 'number' || height < 0 || !Number.isInteger(height)) {
    throw new Error('Invalid height: must be a non-negative integer');
  }
  validateNetwork(network);
  const bridge = checkBridge();
  return await bridge.getBlockAtHeight(height, network);
}

/**
 * Get current recommended fee rates
 * @param {string} network - 'mainnet' or 'testnet' (default: 'mainnet')
 * @returns {Promise<{fastestFee: number, halfHourFee: number, hourFee: number, economyFee: number, minimumFee: number}>} Fee rates in sat/vB
 * @throws {Error} If wallet not installed or invalid parameters
 */
export async function getFeeRates(network = 'mainnet') {
  validateNetwork(network);
  const bridge = checkBridge();
  return await bridge.getFeeRates(network);
}

/**
 * Subscribe to real-time block updates from mempool.space
 * Uses the Bitmap Wallet extension's WebSocket connection (works in sandboxed inscriptions)
 * @param {Function} callback - Callback function called when a new block is mined. Receives block object: {id, height, version, timestamp, tx_count, size, weight, merkle_root, previousblockhash, mediantime, nonce, bits, difficulty}
 * @param {string} network - 'mainnet' or 'testnet' (default: 'mainnet')
 * @returns {Promise<Function>} Unsubscribe function - call this to stop receiving updates
 * @throws {Error} If wallet not installed, invalid parameters, or WebSocket connection fails
 * @example
 * // Basic usage
 * try {
 *   const unsubscribe = await subscribeToBlocks((block) => {
 *     console.log(`New block ${block.height}: ${block.id}`);
 *     console.log(`${block.tx_count} transactions`);
 *   });
 *   
 *   // Later, to stop listening:
 *   unsubscribe();
 * } catch (error) {
 *   console.error('Failed to subscribe:', error);
 * }
 * 
 * @example
 * // With network parameter
 * const unsubscribe = await subscribeToBlocks((block) => {
 *   console.log('Testnet block:', block.height);
 * }, 'testnet');
 */
export async function subscribeToBlocks(callback, network = 'mainnet') {
  if (typeof callback !== 'function') {
    throw new Error('Invalid callback: must be a function');
  }
  validateNetwork(network);
  const bridge = checkBridge();
  
  // Subscribe via the extension's bridge
  await bridge.subscribeToBlocks(callback, network);
  
  // Return unsubscribe function (synchronous)
  return function unsubscribe() {
    return bridge.unsubscribeFromBlocks(network);
  };
}

/**
 * Broadcast a transaction to the network
 * @param {string} txHex - Raw transaction hex string
 * @param {string} network - 'mainnet' or 'testnet' (default: 'mainnet')
 * @returns {Promise<string>} Transaction ID of broadcast transaction
 * @throws {Error} If wallet not installed, invalid parameters, or broadcast fails
 */
export async function broadcastTransaction(txHex, network = 'mainnet') {
  if (!txHex || typeof txHex !== 'string' || !/^[a-fA-F0-9]+$/.test(txHex)) {
    throw new Error('Invalid transaction hex: must be a hex string');
  }
  validateNetwork(network);
  const bridge = checkBridge();
  return await bridge.broadcastTransaction(txHex, network);
}

// ============================================================================
// ORDINALS APIs
// ============================================================================

/**
 * Get ordinals data for a UTXO (inscriptions, runes, alkanes, rare sats)
 * @param {string} outpoint - UTXO outpoint in format 'txid:vout'
 * @returns {Promise<{inscriptions: Array, runes: Array, alkanes: Array, sat_ranges: Array}>} Ordinals data
 * @throws {Error} If wallet not installed or invalid outpoint
 */
export async function getOrdinals(outpoint) {
  validateOutpoint(outpoint);
  const bridge = checkBridge();
  return await bridge.getOrdinals(outpoint);
}

/**
 * Get inscription details
 * @param {string} inscriptionId - Inscription ID (format: txid + 'i' + index)
 * @returns {Promise<Object>} Inscription object with id, number, content_type, content_length, etc.
 * @throws {Error} If wallet not installed or invalid inscription ID
 */
export async function getInscription(inscriptionId) {
  if (!inscriptionId || typeof inscriptionId !== 'string') {
    throw new Error('Invalid inscription ID: must be a non-empty string');
  }
  const bridge = checkBridge();
  return await bridge.getInscription(inscriptionId);
}

/**
 * Get sat (satoshi) information
 * @param {number} satNumber - Sat number (non-negative integer)
 * @returns {Promise<{number: number, decimal: string, degree: string, name: string, block: number, cycle: number, epoch: number, period: number, offset: number, rarity: string}>} Sat object
 * @throws {Error} If wallet not installed or invalid sat number
 */
export async function getSat(satNumber) {
  if (typeof satNumber !== 'number' || satNumber < 0 || !Number.isInteger(satNumber)) {
    throw new Error('Invalid sat number: must be a non-negative integer');
  }
  const bridge = checkBridge();
  return await bridge.getSat(satNumber);
}

// ============================================================================
// UTILITY APIs
// ============================================================================

/**
 * Fetch any URL without CORS restrictions (via Bitmap Wallet proxy)
 * Note: Renamed from 'fetch' to avoid collision with global fetch
 * @param {string} url - URL to fetch
 * @param {Object} options - Fetch options (method, headers, body, etc.)
 * @returns {Promise<Response>} Response object
 * @throws {Error} If wallet not installed or invalid URL
 */
export async function proxyFetch(url, options = {}) {
  if (!url || typeof url !== 'string') {
    throw new Error('Invalid URL: must be a non-empty string');
  }
  const bridge = checkBridge();
  return await bridge.fetch(url, options);
}

/**
 * Clear the request cache
 * @returns {Promise<{success: boolean, message: string}>} Cache clear result
 * @throws {Error} If wallet not installed
 */
export async function clearCache() {
  const bridge = checkBridge();
  return await bridge.clearCache();
}

/**
 * Check if Bitmap Wallet is installed and get version
 * @returns {Promise<string|null>} Version string or null if not installed
 */
export async function getBitmapWalletVersion() {
  try {
    const bridge = checkBridge();
    return await bridge.getVersion();
  } catch (error) {
    if (error.name === 'BitmapWalletNotInstalled') {
      return null;
    }
    throw error;
  }
}

/**
 * Check if Bitmap Wallet is installed (synchronous)
 * @returns {boolean} True if installed, false otherwise
 */
export function isBitmapWalletInstalled() {
  return typeof window.btcapi !== 'undefined';
}

// ============================================================================
// HELPER: Get installation instructions
// ============================================================================

/**
 * Get installation prompt message
 * Returns the message instead of showing alert for better UX flexibility
 * @returns {string} Installation prompt message
 */
export function getInstallPrompt() {
  return `🎨 Bitmap Wallet Required

This inscription uses the Bitmap Wallet API to access Bitcoin/Ordinals data.

Please install Bitmap Wallet from your browser's extension store.

After installation, refresh this page.`;
}

// ============================================================================
// DEFAULT EXPORT (for convenience)
// ============================================================================

export default {
  // Bitcoin APIs
  getAddressUtxos,
  getTransaction,
  getTransactionHex,
  getBlock,
  getBlockWithTxs,
  getBlockAtHeight,
  getFeeRates,
  broadcastTransaction,
  subscribeToBlocks,
  
  // Ordinals APIs
  getOrdinals,
  getInscription,
  getSat,
  
  // Utility
  proxyFetch,
  clearCache,
  
  // Info
  getBitmapWalletVersion,
  isBitmapWalletInstalled,
  getInstallPrompt,
  
  // Constants
  VALID_NETWORKS
};