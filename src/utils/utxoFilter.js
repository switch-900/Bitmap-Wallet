/**
 * Nexus UTXO Analyzer — Frontend ESM (Session-cached, Concurrent, Proxy-aware)
 * ---------------------------------------------------------------------------
 * ARCHITECTURE:
 * 1. Fetches RAW UTXOs from mempool or other open apis!  
 * 
 * 2. THIS FILE (utxoFilter.js) → Filters UTXOs for safety
 *    - Verifies each UTXO against ordinals.com (inscriptions, runes, rare sats)
 *    - Uses session cache to avoid re-checking same UTXOs
 *    - Runs concurrent workers for fast processing
 * 
 * 3. UTXOManager.jsx → Orchestrates the flow
 *    - Fetches raw UTXOs via completeDataFetcher
 *    - Filters via this file (filterSpendableUtxos)
 *    - Caches filtered results
 * 
 * Session cache includes:
 *    • ordinals.com /r/utxo/{outpoint} responses
 *    • ordinals.com /r/tx/{txid} hex data
 *    • Per-UTXO asset check results
 *    • Filtered UTXO results per wallet
 * 
 * Concurrency: 8 parallel workers with jitter, timeouts, and retries
 * Short-circuit: When proxy/ordinals provides inscription/rune/sat_ranges data
 */

import { isPopupBlocked, showPopupBlockedNotificationMinimal } from './popupBlockedHandler.js';

// Safe global accessor for browser, worker, or Node-like contexts
const G = (typeof globalThis !== 'undefined') ? globalThis
  : (typeof self !== 'undefined') ? self
  : (typeof window !== 'undefined') ? window
  : {};

const CYCLE_EPOCHS = 6;
const SUBSIDY_HALVING_INTERVAL = 210000;
const DIFFCHANGE_INTERVAL = 2016;

// ------------------------------
// Config toggles
// ------------------------------
let DEBUG = true; // 🔧 Set to false in production
const CONCURRENCY = 20; // 🚀 Increased from 8 for faster filtering (more parallel ordinals.com checks)
const FETCH_TIMEOUT_MS = 5000;
const MAX_RETRIES = 2; // total attempts = 1 + MAX_RETRIES
const JITTER_MIN_MS = 40;
const JITTER_MAX_MS = 120;

// Suspicious values likely to carry assets / protocols
const SUSPICIOUS_VALUES = new Set([330, 546, 1000, 10000]);

// ------------------------------
// Session cache (namespace-aware)
// ------------------------------
const memCache = new Map();
let CACHE_NS = computeInitialCacheNamespace();

// Use sessionStorage if available
const ss = (() => {
  try { return G.sessionStorage || null; } catch { return null; }
})();

function nsKey(key) { return `${CACHE_NS}:${key}`; }

function getCache(key) {
  const k = nsKey(key);
  if (memCache.has(k)) return memCache.get(k);
  if (ss) {
    const raw = ss.getItem(k);
    if (raw) {
      try {
        const val = JSON.parse(raw);
        memCache.set(k, val);
        return val;
      } catch {}
    }
  }
  return undefined;
}

function setCache(key, val) {
  const k = nsKey(key);
  memCache.set(k, val);
  if (ss) {
    try { ss.setItem(k, JSON.stringify(val)); } catch {}
  }
}

function delCache(key) {
  const k = nsKey(key);
  memCache.delete(k);
  if (ss) try { ss.removeItem(k); } catch {}
}

function computeInitialCacheNamespace() {
  const base = 'NX-UTXO-v1';
  // if your proxy exposes a version, include it to auto-bust on updates
  const ver = (G && G.NexusBitcoinProxy && G.NexusBitcoinProxy.endpointVersion) ? G.NexusBitcoinProxy.endpointVersion : '';
  return ver ? `${base}:${ver}` : base;
}

/** Public helper: bump namespace when endpoint changes/refresh occurs */
export function bumpSessionCacheNamespace(tag = '') {
  CACHE_NS = `NX-UTXO-v1:${Date.now()}${tag ? ':' + tag : ''}`;
  // We intentionally do NOT clear previous sessionStorage; namespace switch isolates new cache.
}

/** Public helper: enable/disable debug logs */
export function setDebugLogging(enabled) { DEBUG = !!enabled; }

/** Public helper: get cached UTXO filter result */
export function getCachedUtxoResult(address) {
  const key = `utxo:result:${address}`;
  const cached = getCache(key);
  if (cached && DEBUG) {
    console.log(`🎯 Cached UTXO result HIT: ${cached.spendable?.length || 0} spendable for ${address.substring(0, 20)}...`);
  }
  return cached;
}

// ----------------------------------
// Popup-blocked handling (app-facing)
// ----------------------------------
export const POPUP_BLOCKED_ERROR_CODE = 'POPUP_BLOCKED';
export const MANUAL_UTXO_INSTRUCTIONS = (
  'Popup was blocked by your browser.\n' +
  'Please allow popups for this site to fetch UTXOs automatically,\n' +
  'or enter your UTXOs manually in the UI.'
);

/**
 * Standard handler to call when upstream UTXO fetch throws due to popup block.
 * Shows a minimal notification and rethrows a normalized error the UI can map to
 * a manual-entry flow.
 */
export function handlePopupBlockedInUtxoFilter(error, progressCallback) {
  if (isPopupBlocked(error)) {
    // Minimal, production-friendly notification (no dev/local-server hints)
    showPopupBlockedNotificationMinimal('Please allow popups, or enter UTXOs manually.');

    if (typeof progressCallback === 'function') {
      progressCallback({
        status: 'error',
        message: '🚫 Popup blocked — allow popups or paste UTXOs manually.'
      });
    }

    const e = new Error(MANUAL_UTXO_INSTRUCTIONS);
    e.code = POPUP_BLOCKED_ERROR_CODE;
    e.isPopupBlocked = true;
    throw e;
  }
  throw error;
}

/** Public helper: set cached UTXO filter result */
export function setCachedUtxoResult(address, result) {
  const key = `utxo:result:${address}`;
  setCache(key, result);
  if (DEBUG) {
    console.log(`💾 Cached UTXO result: ${result.spendable?.length || 0} spendable for ${address.substring(0, 20)}...`);
  }
}

// ------------------------------
// Robust fetch with timeout + retry + jitter
// ------------------------------
async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function jitter() {
  const ms = JITTER_MIN_MS + Math.random() * (JITTER_MAX_MS - JITTER_MIN_MS);
  return sleep(ms);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function getText(url) {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetchWithTimeout(url);
      if (!res.ok) return { ok: false, status: res.status, text: null };
      const text = await res.text();
      return { ok: true, status: res.status, text };
    } catch (e) {
      if (attempt >= MAX_RETRIES) return { ok: false, status: 0, text: null };
      attempt++;
      await jitter();
    }
  }
}

async function getJson(url) {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetchWithTimeout(url);
      if (!res.ok) return { ok: false, status: res.status, json: null };
      const json = await res.json().catch(() => null);
      if (json == null) return { ok: false, status: res.status, json: null };
      return { ok: true, status: res.status, json };
    } catch {
      if (attempt >= MAX_RETRIES) return { ok: false, status: 0, json: null };
      attempt++;
      await jitter();
    }
  }
}

// ------------------------------
// ordinals.com helpers (cached)
// ------------------------------
async function fetchOrdUtxo(outpoint) {
  const key = `ord:utxo:${outpoint}`;
  const cached = getCache(key);
  if (cached !== undefined) return cached; // could be {ok:false} cached

  const resp = await getJson(`https://ordinals.com/r/utxo/${outpoint}`);
  const val = resp.ok ? { ok: resp.ok, status: resp.status, data: resp.json } : { ok: false, status: resp.status, data: null };
  setCache(key, val);
  return val;
}

async function fetchOrdTxHex(txid) {
  const key = `ord:tx:${txid}`;
  const cached = getCache(key);
  if (cached !== undefined) return cached;

  const { ok, status, text } = await getText(`https://ordinals.com/r/tx/${txid}`);
  const val = ok ? { ok, status, hex: text } : { ok, status, hex: null };
  setCache(key, val);
  return val;
}

// ------------------------------
// Fee rate caching (minimal)
// ------------------------------
let cachedFeeRate = null;
export async function getCachedFeeRate(forceRefresh = false) {
  // NOTE: Primary fee fetching is done by completeDataFetcher.js via Bitcoin Proxy
  // This is only for legacy compatibility / manual refresh scenarios
  if (!cachedFeeRate || forceRefresh) {
    try {
      const proxy = G && G.NexusBitcoinProxy;
      cachedFeeRate = proxy && typeof proxy.getFeeRate === 'function'
        ? await proxy.getFeeRate()
        : null;
    } catch { cachedFeeRate = null; }
  }
  return cachedFeeRate;
}

// =============================
// 🔹 SAT RARITY CALCULATION
// =============================
export function calculateSatRarity(satNumber) {
  let height = 0;
  let sat = satNumber;

  for (let epoch = 0; epoch < 32; epoch++) {
    const epochStartHeight = epoch * SUBSIDY_HALVING_INTERVAL;
    const subsidy = (50 * 100000000) / Math.pow(2, epoch);
    const epochEndHeight = (epoch + 1) * SUBSIDY_HALVING_INTERVAL;
    const epochBlocks = SUBSIDY_HALVING_INTERVAL;
    const epochSats = epochBlocks * subsidy;

    if (sat < epochSats) {
      height = epochStartHeight + Math.floor(sat / subsidy);
      const offsetInBlock = sat % subsidy;

      if (height === 0 && offsetInBlock === 0)
        return { rarity: 'mythic', degree: '0°0′0″0‴' };

      const cycle = Math.floor(height / (CYCLE_EPOCHS * SUBSIDY_HALVING_INTERVAL));
      const cycleBlock = height % (CYCLE_EPOCHS * SUBSIDY_HALVING_INTERVAL);

      if (offsetInBlock === 0) {
        if (cycleBlock === 0 && cycle > 0)
          return { rarity: 'legendary', degree: `${cycle}°0′0″0‴` };
        if (height % SUBSIDY_HALVING_INTERVAL === 0)
          return { rarity: 'epic', degree: `${cycle}°0′${height % SUBSIDY_HALVING_INTERVAL}″0‴` };
        if (height % DIFFCHANGE_INTERVAL === 0)
          return { rarity: 'rare', degree: `${cycle}°${Math.floor(cycleBlock / SUBSIDY_HALVING_INTERVAL)}′0″0‴` };
        return { rarity: 'uncommon', degree: `${cycle}°${Math.floor(cycleBlock / SUBSIDY_HALVING_INTERVAL)}′${height % DIFFCHANGE_INTERVAL}″0‴` };
      }

      return { rarity: 'common', degree: `${cycle}°${Math.floor(cycleBlock / SUBSIDY_HALVING_INTERVAL)}′${height % DIFFCHANGE_INTERVAL}″${offsetInBlock}‴` };
    }
    sat -= epochSats;
  }
  return { rarity: 'common', degree: 'unknown' };
}

// =============================
// 🔹 SAT RANGE ANALYZER
// =============================
export function analyzeSatRanges(satRanges, analyzeAll = false) {
  if (!satRanges || satRanges.length === 0)
    return { hasRareSats: false, rarities: [], allSats: [] };

  const rarities = [];
  const allSats = [];
  let hasRareSats = false;

  for (const [start, end] of satRanges) {
    if (analyzeAll) {
      for (let sat = start; sat < end; sat++) {
        const satRarity = calculateSatRarity(sat);
        allSats.push({ sat, ...satRarity });
        if (satRarity.rarity !== 'common') {
          hasRareSats = true;
          rarities.push({ sat, ...satRarity });
        }
      }
    } else {
      const firstSat = calculateSatRarity(start);
      const lastSat = calculateSatRarity(end - 1);
      if (firstSat.rarity !== 'common' || lastSat.rarity !== 'common') hasRareSats = true;
      rarities.push({ sat: start, ...firstSat });
      rarities.push({ sat: end - 1, ...lastSat });
    }
  }
  return { hasRareSats, rarities, allSats };
}

// =============================
// 🔹 TX ANALYZER (fast regex pass)
// =============================
export function analyzeTransaction(txHex) {
  if (!txHex || typeof txHex !== 'string') return {
    hasWitnessData: false, hasOpReturn: false, possibleAlkanes: false,
    possibleProtoRunes: false, hasEnvelope: false, hasGenericData: false,
    inscriptions: []
  };

  const hasWitnessData = txHex.substring(8, 12) === '0001';
  const opreturnMatches = txHex.match(/6a[0-9a-f]{2,}/g) || [];
  const hasOpReturn = opreturnMatches.length > 0;
  const possibleAlkanes = opreturnMatches.some(m => m.length > 20);
  const possibleProtoRunes = txHex.includes('6a5d');
  const hasEnvelope = /0063.*?68/.test(txHex) || txHex.includes('6f7264');
  const hasGenericData = hasOpReturn && !hasEnvelope && !possibleProtoRunes && !possibleAlkanes;

  // 🎯 Extract inscription data from witness if envelope detected
  const inscriptions = [];
  if (hasEnvelope && hasWitnessData) {
    // Look for inscription envelopes: OP_FALSE OP_IF "ord" ... OP_ENDIF
    // Pattern: 0063 036f7264 ... 68
    const envelopeMatches = txHex.match(/0063036f7264[0-9a-f]+?68/gi) || [];
    
    for (const envelope of envelopeMatches) {
      try {
        // Extract content type (after "ord" marker, before OP_0)
        const contentTypeMatch = envelope.match(/036f7264(.{2,}?)00/);
        if (contentTypeMatch) {
          const contentTypeHex = contentTypeMatch[1];
          // Decode hex to string (simple ASCII)
          let contentType = '';
          for (let i = 0; i < contentTypeHex.length; i += 2) {
            const byte = parseInt(contentTypeHex.substr(i, 2), 16);
            if (byte > 0) contentType += String.fromCharCode(byte);
          }
          
          inscriptions.push({
            contentType: contentType || 'application/octet-stream',
            hasMetadata: envelope.includes('05') || envelope.includes('07'), // OP_5 or OP_7 (metadata tags)
            rawEnvelope: envelope
          });
        }
      } catch (err) {
        console.warn('Failed to parse inscription envelope:', err);
      }
    }
  }

  return { 
    hasWitnessData, 
    hasOpReturn, 
    possibleAlkanes, 
    possibleProtoRunes, 
    hasEnvelope, 
    hasGenericData,
    inscriptions // 🎯 NEW: Array of inscription data extracted from TX
  };
}

// =============================
// 🔹 CHECK SINGLE UTXO (cached)
// =============================
export async function checkUtxoForAssets(txid, vout, utxoValue = 0) {
  const outpoint = `${txid}:${vout}`;
  const cacheKey = `check:${outpoint}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const needsDeepCheck = SUSPICIOUS_VALUES.has(utxoValue) || utxoValue < 1000;

  const result = {
    isSafe: true,
    hasInscriptions: false,
    hasRunes: false,
    hasSatRanges: false,
    hasRareSats: false,
    hasAdvancedProtocols: false,
    hasGenericData: false,
    details: {},
    error: null,
    notIndexed: false,
    verified: false
  };

  try {
    // ---------- PASS 1: Ordinals.com UTXO Check ----------
    const utxoRes = await fetchOrdUtxo(outpoint);

    if (!utxoRes.ok && utxoRes.status === 404) {
      // Not indexed - consider deep check only for suspicious
      result.notIndexed = true;

      if (!needsDeepCheck) {
        result.verified = true;
        result.isSafe = true;
        setCache(cacheKey, result);
        return result;
      }

      // Deep TX hex check
      const txHexRes = await fetchOrdTxHex(txid);
      if (!txHexRes.ok || !txHexRes.hex) {
        result.error = 'Cannot verify (no TX hex available)';
        result.isSafe = false;
        setCache(cacheKey, result);
        return result;
      }

      const proto = analyzeTransaction(txHexRes.hex);
      result.details.protocols = proto;
      
      // 🎯 Store inscription data extracted from TX hex
      if (proto.inscriptions && proto.inscriptions.length > 0) {
        result.details.inscriptionData = proto.inscriptions;
        result.hasInscriptions = true;
      }

      // Tighten classification: OP_RETURN ("possibleAlkanes") alone is not unsafe.
      // Only inscriptions envelopes or proto-runes imply danger. Generic OP_RETURN data is treated as safe.
      if (proto.hasEnvelope || proto.possibleProtoRunes) {
        result.hasAdvancedProtocols = true;
        result.isSafe = false;
        setCache(cacheKey, result);
        return result;
      }

      if (proto.possibleAlkanes) {
        result.hasGenericData = true;
        result.isSafe = true;
        result.verified = true;
        setCache(cacheKey, result);
        return result;
      }

      if (proto.hasGenericData) {
        result.hasGenericData = true;
        result.isSafe = true;
        result.verified = true;
        setCache(cacheKey, result);
        return result;
      }

      // Clean
      result.isSafe = true;
      result.verified = true;
      setCache(cacheKey, result);
      return result;
    }

    if (!utxoRes.ok) {
      throw new Error(`Ord API error ${utxoRes.status}`);
    }

    // Got 200 response - check indexed data
    const data = utxoRes.data || {};
    result.details.utxoData = data;
    result.hasInscriptions = !!(data.inscriptions?.length);
    // Normalize possible runes structures from ordinals.com
    const normRunes = (() => {
      const r = data?.runes;
      if (!r) return {};
      if (Array.isArray(r)) {
        const out = {};
        for (const it of r) {
          const key = (it?.rune || it?.id || it?.name || '').toString();
          let amt = it?.amount ?? it?.balance ?? it?.spaced ?? it?.value;
          if (typeof amt === 'string') amt = amt.replace(/[^0-9]/g, '');
          if (key) out[key] = amt ?? 0;
        }
        return out;
      }
      if (typeof r === 'object') {
        if (r.balances && typeof r.balances === 'object') return r.balances;
        return r;
      }
      return {};
    })();
    result.hasRunes = !!(normRunes && Object.keys(normRunes).length);
    result.hasSatRanges = !!(data.sat_ranges?.length);

    if (result.hasInscriptions || result.hasRunes) {
      result.isSafe = false;
      setCache(cacheKey, result);
      return result;
    }

    if (result.hasSatRanges) {
      const rarity = analyzeSatRanges(data.sat_ranges);
      result.hasRareSats = rarity.hasRareSats;
      result.details.rarityAnalysis = rarity;
      if (rarity.hasRareSats) {
        result.isSafe = false;
        setCache(cacheKey, result);
        return result;
      }
    }

    // ---------- PASS 2: Deep TX Hex Check ----------
    if (needsDeepCheck) {
      const txHexRes = await fetchOrdTxHex(txid);
      if (!txHexRes.ok || !txHexRes.hex) {
        // Can't get TX hex, but ordinals.com showed nothing risky
        result.isSafe = true;
        result.verified = true;
        setCache(cacheKey, result);
        return result;
      }

      const proto = analyzeTransaction(txHexRes.hex);
      result.details.protocols = proto;
      
      // 🎯 Store inscription data extracted from TX hex
      if (proto.inscriptions && proto.inscriptions.length > 0) {
        result.details.inscriptionData = proto.inscriptions;
        result.hasInscriptions = true;
      }

      // Tighten classification in not-indexed path: do not mark OP_RETURN-only as unsafe
      if (proto.hasEnvelope || proto.possibleProtoRunes) {
        result.hasAdvancedProtocols = true;
        result.isSafe = false;
        setCache(cacheKey, result);
        return result;
      }

      if (proto.possibleAlkanes) {
        result.hasGenericData = true;
        result.isSafe = true;
        result.verified = true;
        setCache(cacheKey, result);
        return result;
      }

      if (proto.hasGenericData) {
        result.hasGenericData = true;
        result.isSafe = true;
        result.verified = true;
        setCache(cacheKey, result);
        return result;
      }
    }

    // Passed all checks
    result.isSafe = true;
    result.verified = true;
    setCache(cacheKey, result);
    return result;

  } catch (e) {
    result.error = e?.message || 'unknown error';
    result.isSafe = false;
    setCache(cacheKey, result);
    return result;
  }
}

// =============================
// 🔹 BULK FILTER (concurrent)
// =============================
/**
 * Filter UTXOs for safe spending
 * 
 * @param {Array} utxos - Raw UTXOs (should already be from payment address only)
 * @param {Function} progressCallback - Progress updates
 * @returns {Promise<Object>} { spendable, unsafe, ... }
 */
export async function filterSpendableUtxos(utxos, progressCallback) {
  const spendable = [];
  const unsafe = [];
  let processed = 0;

  if (DEBUG) {
    console.log(`🔍 Starting ordinals.com verification for ${utxos.length} UTXOs...`);
  }
  
  // Work queue
  const queue = utxos.slice(); // copy

  async function worker() {
    while (queue.length > 0) {
      const u = queue.shift();
      if (!u) break;

      // skip true dust
      if (u.value < 330) {
        unsafe.push({ ...u, reason: 'Dust (< 330 sats)', dangerous: false });
        processed++;
        if (progressCallback) {
          progressCallback({ current: processed, total: utxos.length, percentage: Math.round((processed / utxos.length) * 100) });
        }
        continue;
      }

      // jitter per request to avoid hammering
      await jitter();

      // SHORT-CIRCUIT: if proxy already attached details on the UTXO
      if (u.inscriptions?.length || (u.runes && Object.keys(u.runes).length) || (u.sat_ranges?.length)) {
        const hasRare = u.sat_ranges?.length
          ? analyzeSatRanges(u.sat_ranges).hasRareSats
          : false;
        if (u.inscriptions?.length || (u.runes && Object.keys(u.runes).length) || hasRare) {
          unsafe.push({ ...u, reason: hasRare ? 'Has rare sats' : 'Contains assets', dangerous: true });
        } else {
          spendable.push({ ...u, verified: true, checkedAt: Date.now(), safetyReason: 'Proxy-indexed clean' });
        }
        processed++;
        if (progressCallback) {
          progressCallback({ current: processed, total: utxos.length, percentage: Math.round((processed / utxos.length) * 100) });
        }
        continue;
      }

      const res = await checkUtxoForAssets(u.txid, u.vout, u.value);

      if (res.isSafe) {
        const reason = res.hasGenericData ? 'Generic data only' :
                       res.notIndexed ? 'Not indexed (clean)' :
                       'Verified clean';
        // Propagate known classification hints for tabs
        spendable.push({
          ...u,
          verified: true,
          isSafe: true,
          checkedAt: Date.now(),
          safetyReason: reason,
          hasGenericData: !!res.hasGenericData,
          possibleAlkanes: !!(res.details?.protocols?.possibleAlkanes),
        });
      } else {
        const reason = res.hasInscriptions ? 'Has inscriptions' :
                       res.hasRunes ? 'Has runes' :
                       res.hasRareSats ? 'Has rare sats' :
                       res.hasAdvancedProtocols ? 'Has advanced protocols' :
                       res.error || 'Contains assets';
        // Attach asset metadata for UI tabs to read directly
        const utxoData = res.details?.utxoData || {};
        unsafe.push({
          ...u,
          isSafe: false,
          reason,
          dangerous: true,
          assetCheck: res,
          inscriptions: utxoData.inscriptions || res.details?.inscriptionData || [],
          runes: utxoData.runes || {},
          sat_ranges: utxoData.sat_ranges || [],
          hasRareSats: !!res.hasRareSats,
          hasGenericData: !!res.hasGenericData,
          possibleAlkanes: !!(res.details?.protocols?.possibleAlkanes),
          hasEnvelope: !!(res.details?.protocols?.hasEnvelope),
        });
      }

      processed++;
      if (progressCallback) {
        progressCallback({ current: processed, total: utxos.length, percentage: Math.round((processed / utxos.length) * 100) });
      }

      if (DEBUG && processed % 20 === 0) {
        console.log(`   [${processed}/${utxos.length}] ${Math.round((processed / utxos.length) * 100)}% complete - ${spendable.length} spendable, ${unsafe.length} unsafe`);
      }
    }
  }

  const workers = Array(Math.min(CONCURRENCY, Math.max(1, utxos.length))).fill(0).map(worker);
  await Promise.all(workers);

  if (DEBUG) console.log(`✅ Filtering complete: ${spendable.length} spendable, ${unsafe.length} unsafe`);

  const totalSpendable = spendable.reduce((a, b) => a + b.value, 0);
  const totalUnsafe = unsafe.reduce((a, b) => a + b.value, 0);

  // 🎯 NEW: Separate spendable UTXOs by address for multi-address wallets
  const spendableByAddress = {};
  spendable.forEach(utxo => {
    const addr = utxo.address || 'unknown';
    if (!spendableByAddress[addr]) {
      spendableByAddress[addr] = [];
    }
    spendableByAddress[addr].push(utxo);
  });

  return {
    spendable,
    unsafe,
    spendableByAddress,  // 🎯 NEW: UTXOs grouped by address
    totalSpendable,
    totalUnsafe,
    summary: {
      total: utxos.length,
      spendableCount: spendable.length,
      unsafeCount: unsafe.length,
      spendablePercentage: utxos.length ? Math.round((spendable.length / utxos.length) * 100) : 0,
      addressCount: Object.keys(spendableByAddress).length  // 🎯 NEW
    }
  };
}

// =============================
// 🔹 HIGH-LEVEL: GET SPENDABLE UTXOs
// =============================
/**
 * @deprecated - Use completeDataFetcher.js + filterSpendableUtxos() instead!
 * 
 * NEW RECOMMENDED FLOW:
 * ```js
 * import { fetchCompleteWalletData } from './completeDataFetcher.js';
 * import { filterSpendableUtxos } from './utxoFilter.js';
 * 
 * // 1. Fetch raw UTXOs + fees (ONE popup, multi-address support)
 * const data = await fetchCompleteWalletData(['bc1p...', '3K...']);
 * 
 * // 2. Filter for safety
 * const filtered = await filterSpendableUtxos(data.utxos);
 * 
 * // 3. Use fees
 * const fees = data.fees; // { fast, medium, slow }
 * ```
 * 
 * This function is kept for backward compatibility with manual UTXO input.
 * For production use, prefer the completeDataFetcher flow above.
 * 
 * @param {string} address - Bitcoin address (legacy single-address only)
 * @param {number} minValue - Minimum UTXO value (default: 1000 sats)
 * @param {object} options - { progressCallback, manualUtxos, cacheNamespaceTag }
 * @returns {Promise<object>} Filtered UTXOs { spendable, unsafe, summary, source }
 */
export async function getSpendableUtxos(address, minValue = 1000, options = {}) {
  const { progressCallback, manualUtxos, cacheNamespaceTag, forceRefresh = false } = options;

  // Allow caller to optionally bump namespace per-call if they know endpoint changed
  if (cacheNamespaceTag) bumpSessionCacheNamespace(cacheNamespaceTag);

  // 🎯 CHECK CACHE FIRST (unless forceRefresh)
  if (!forceRefresh && !manualUtxos) {
    const cached = getCachedUtxoResult(address);
    if (cached) {
      return cached;
    }
  }

  let allUtxos = [];
  let source = 'unknown';

  if (manualUtxos && Array.isArray(manualUtxos) && manualUtxos.length > 0) {
    if (DEBUG) console.log('📋 Using manually provided UTXOs:', manualUtxos.length);
    allUtxos = manualUtxos;
    source = 'manual_input';
  } else {
    // 🚨 DEPRECATED PATH - Use completeDataFetcher.js instead!
    console.warn('⚠️ getSpendableUtxos() is deprecated. Use completeDataFetcher.js + filterSpendableUtxos() instead.');
    throw new Error(
      'Direct UTXO fetching via getSpendableUtxos() is deprecated.\n\n' +
      'Use the new flow:\n' +
      '1. fetchCompleteWalletData([addresses]) → Gets raw UTXOs + fees\n' +
      '2. filterSpendableUtxos(utxos) → Filters for safety\n\n' +
      'For manual input, provide options.manualUtxos parameter.'
    );
  }

  if (DEBUG) console.log(`📊 Fetched ${allUtxos.length} UTXOs from ${source}, starting ordinals.com filtering...`);

  // Filter using concurrent verification
  const filtered = await filterSpendableUtxos(allUtxos, progressCallback);

  // Apply minimum value filter
  const finalSpendable = filtered.spendable.filter(u => u.value >= minValue);
  const tooSmall = filtered.spendable.filter(u => u.value < minValue);

  const result = {
    spendable: finalSpendable,
    unsafe: [
      ...filtered.unsafe,
      ...tooSmall.map(u => ({
        ...u,
        reason: `Below minimum value (${u.value} < ${minValue} sats)`,
        dangerous: false
      }))
    ],
    totalSpendable: finalSpendable.reduce((sum, u) => sum + u.value, 0),
    totalUnsafe: filtered.unsafe.reduce((sum, u) => sum + u.value, 0),
    summary: {
      total: allUtxos.length,
      spendableCount: finalSpendable.length,
      unsafeCount: filtered.unsafe.length + tooSmall.length,
      spendablePercentage: allUtxos.length > 0
        ? Math.round((finalSpendable.length / allUtxos.length) * 100)
        : 0
    },
    source
  };

  // 💾 ALWAYS CACHE THE RESULT
  setCachedUtxoResult(address, result);

  return result;
}

// =============================
// 🔹 UTILITIES (unchanged APIs)
// =============================
export function parseUtxosFromMempool(json) {
  let rawUtxos = [];
  
  // Try to find all JSON arrays in the input (supports pasting multiple arrays)
  const jsonArrayMatches = json.match(/\[[\s\S]*?\]/g);
  
  if (jsonArrayMatches && jsonArrayMatches.length > 0) {
    // Parse each JSON array found
    for (const jsonStr of jsonArrayMatches) {
      try {
        const parsed = JSON.parse(jsonStr);
        if (Array.isArray(parsed)) {
          rawUtxos = [...rawUtxos, ...parsed];
          console.log(`📋 Parsed ${parsed.length} UTXOs from array (total now: ${rawUtxos.length})`);
        }
      } catch (parseErr) {
        console.warn('⚠️ Failed to parse JSON array:', parseErr.message);
      }
    }
    
    if (rawUtxos.length === 0) {
      throw new Error('No valid UTXO arrays found in pasted content');
    }
    
    console.log(`✅ Total UTXOs from all arrays: ${rawUtxos.length}`);
  } else {
    // Fallback: try parsing as single JSON array
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) {
      throw new Error('Input must be a JSON array (or multiple arrays)');
    }
    rawUtxos = parsed;
  }
  
  return rawUtxos.filter(u => u.txid && typeof u.vout === 'number' && typeof u.value === 'number');
}

export function selectUtxosForAmount(spendable, required) {
  const sorted = [...spendable].sort((a, b) => b.value - a.value);
  let total = 0; const sel = [];
  for (const u of sorted) { sel.push(u); total += u.value; if (total >= required) break; }
  if (total < required) throw new Error(`Need ${required}, have ${total}`);
  const change = total - required;
  return { selected: sel, totalInput: total, change, hasChange: change > 546 };
}

export function getMempoolUtxoUrl(address) {
  return `https://mempool.space/api/address/${address}/utxo`;
}

export function isValidBitcoinAddress(addr) {
  const patterns = {
    p2pkh: /^[1][a-km-zA-HJ-NP-Z1-9]{25,34}$/,
    p2sh: /^[3][a-km-zA-HJ-NP-Z1-9]{25,34}$/,
    bech32: /^bc1[a-z0-9]{39,87}$/,
    taproot: /^bc1p[a-z0-9]{58}$/
  };
  return Object.values(patterns).some(p => p.test(addr));
}

export default {
  calculateSatRarity,
  analyzeSatRanges,
  analyzeTransaction,
  checkUtxoForAssets,
  filterSpendableUtxos,
  getSpendableUtxos,
  parseUtxosFromMempool,
  selectUtxosForAmount,
  getMempoolUtxoUrl,
  isValidBitcoinAddress,
  bumpSessionCacheNamespace,
  setDebugLogging
};