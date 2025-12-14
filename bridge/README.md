# 🎨 btcapi - Bitcoin & Ordinals API Bridge

## Overview

The **btcapi** bridge is automatically available on all websites when the Bitmap Wallet extension is installed. No authorization required!

### Key Features

- ✅ **Auto-Enabled** - Works instantly if wallet is installed
- ✅ **No Auth Required** - Inscriptions can use it directly
- ✅ **Bitcoin Data** - UTXOs, transactions, blocks, fees
- ✅ **Ordinals Data** - Inscriptions, runes, alkanes, rare sats
- ✅ **CORS Bypass** - Fetch any URL without restrictions
- ✅ **Inscription-Friendly** - Perfect for ordinals needing Bitcoin data

---

## Quick Start

### Check if Bridge is Available

```javascript
if (typeof window.btcapi !== 'undefined') {
  const version = await window.btcapi.getVersion();
  console.log('btcapi active:', version);
}
```

---

## Bitcoin Data APIs

### Get Address UTXOs

```javascript
const utxos = await window.btcapi.getAddressUtxos(
  'bc1p...',
  'mainnet' // or 'testnet'
);

console.log(utxos);
// [{ txid, vout, value, status }, ...]
```

### Get Transaction

```javascript
const tx = await window.btcapi.getTransaction(
  'txid...',
  'mainnet'
);

console.log(tx);
// { txid, version, locktime, vin, vout, status, ... }
```

### Get Transaction Hex

```javascript
const hex = await window.btcapi.getTransactionHex(
  'txid...',
  'mainnet'
);

console.log(hex); // Raw transaction hex
```

### Get Block

```javascript
const block = await window.btcapi.getBlock(
  'blockhash...',
  'mainnet'
);

console.log(block);
// { id, height, version, timestamp, tx_count, ... }
```

### Get Block at Height

```javascript
const blockHash = await window.btcapi.getBlockAtHeight(
  870000,
  'mainnet'
);

console.log(blockHash); // Block hash string
```

### Get Fee Rates

```javascript
const fees = await window.btcapi.getFeeRates('mainnet');

console.log(fees);
// { fastestFee, halfHourFee, hourFee, economyFee, minimumFee }
```

### Broadcast Transaction

```javascript
const txid = await window.btcapi.broadcastTransaction(
  '02000000...', // tx hex
  'mainnet'
);

console.log('Broadcast:', txid);
```

---

## Ordinals APIs

### Get Ordinals for UTXO

```javascript
const data = await window.btcapi.getOrdinals('txid:vout');

console.log(data);
// {
//   inscriptions: [...],
//   runes: { "RUNE•NAME": { amount: 1000, ... } },
//   alkanes: [...],
//   sat_ranges: [...]
// }
```

### Get Inscription

```javascript
const inscription = await window.btcapi.getInscription(
  'inscriptionId...'
);

console.log(inscription);
// { id, number, content_type, content_length, ... }
```

### Get Sat Info

```javascript
const sat = await window.btcapi.getSat(1234567890);

console.log(sat);
// { number, decimal, degree, name, block, cycle, ... }
```

---

## Universal CORS Proxy

### Fetch Any URL (No CORS)

```javascript
const response = await window.btcapi.fetch(
  'https://any-api.com/endpoint',
  {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' }
  }
);

const data = await response.json();
console.log(data);
```

### Clear Request Cache

```javascript
await window.btcapi.clearCache();
```

---

## Use Cases

### 1. Inscription with Bitcoin Data

An inscription can check its own UTXO for runes/alkanes:

```html
<script>
  async function checkMyAssets() {
    // Get current inscription's outpoint from URL or meta
    const outpoint = 'txid:vout';
    
    const data = await window.btcapi.getOrdinals(outpoint);
    
    if (data.runes) {
      console.log('My runes:', data.runes);
    }
    
    if (data.alkanes) {
      console.log('My alkanes:', data.alkanes);
    }
  }
  
  checkMyAssets();
</script>
```

### 2. Block Explorer

```javascript
async function showBlock(height) {
  const hash = await window.btcapi.getBlockAtHeight(height);
  const block = await window.btcapi.getBlock(hash);
  
  console.log(`Block ${height}:`, block);
}
```

### 3. Fee Estimator

```javascript
async function estimateFee(vbytes) {
  const fees = await window.btcapi.getFeeRates();
  
  return {
    fast: fees.fastestFee * vbytes,
    medium: fees.halfHourFee * vbytes,
    slow: fees.hourFee * vbytes
  };
}
```

### 4. Address Monitor

```javascript
async function watchAddress(address) {
  const utxos = await window.btcapi.getAddressUtxos(address);
  
  const balance = utxos.reduce((sum, u) => sum + u.value, 0);
  console.log('Balance:', balance, 'sats');
  
  return utxos;
}
```

---

## Error Handling

All API methods throw errors that should be caught:

```javascript
try {
  const utxos = await window.btcapi.getAddressUtxos('bc1p...');
  console.log(utxos);
} catch (error) {
  console.error('Failed to fetch UTXOs:', error.message);
}
```

---

## Demo

Open `demo.html` in your browser (with the wallet extension installed) to try all the APIs interactively.

---

## Architecture

```
Website/Inscription
    ↓
window.btcapi (inject.js)
    ↓
Content Script (content.js)
    ↓
Background Worker (background.js)
    ↓
Bitcoin/Ordinals APIs
```

### Flow:

1. **inject.js** - Injects `window.btcapi` into page context
2. **content.js** - Relays messages between page and background
3. **background.js** - Makes actual API calls (bypasses CORS)

---

## API Endpoints Used

- **mempool.space** - Bitcoin data (UTXOs, transactions, blocks, fees)
- **ordinals.com** - Ordinals data (inscriptions, runes, alkanes, sats)

---

## Browser Support

- ✅ Chrome/Chromium
- ✅ Edge
- ✅ Brave
- ✅ Opera

---

## Version

Current: **4.0.0**

---

## License

Created by [@switch-900](https://github.com/switch-900)
