| Function                | Description                                        | Status              |
|:------------------------|:---------------------------------------------------|:--------------------|
| getBalance              | Get wallet BTC balance                             | PASS (provider)    |
| getAddress              | Get current BTC address                            | PASS (provider)    |
| getPublicKey            | Fetch public key for address (x-only, Taproot)     | PASS (provider)    |
| sendBTC                 | Send BTC to another address                        | PASS (UI + provider primitives) |
| signMessage             | Sign an arbitrary message                          | PASS (provider)    |
| signPsbt                | Sign a PSBT (Partially Signed Bitcoin Transaction) | PASS (provider)    |
| signAndPushPsbt         | Sign, finalize and broadcast a PSBT in one call    | PASS (provider)    |
| signPsbts               | Sign multiple PSBTs (OKX-compatible)               | PASS (provider)    |
| pushPsbt                | Broadcast signed PSBT (auto-finalize toggle)       | PASS (provider)    |
| pushTx                  | Broadcast raw transaction                          | PASS (provider)    |
| connect                 | Dapp connect approval (per-origin)                 | PASS (provider)    |
| disconnect              | Disconnect current wallet session                  | PASS (provider)    |
| switchAccount           | Switch current wallet account                      | PASS (provider)    |
| getAccounts             | Get all available wallet accounts                  | PASS (provider)    |
| getInscriptions         | Fetch inscriptions in the wallet                   | PASS (provider)    |
| getAllInscriptions      | Fetch all inscriptions (paginated)                 | Planned            |
| sendInscription         | Send an inscription to another address             | PASS (UI)          |
| createInscription       | Create a new inscription                           | –                  |
| batchCreateInscriptions | Create multiple inscriptions at once               | –                  |
| inscribe                | Generic inscription method                         | –                  |
| getProvenance           | Trace parent-child provenance of inscription       | –                  |
| renderRecursive         | Render nested recursive inscription                | –                  |
| detectBitmaps           | Detect Bitmaps owned by the wallet                 | PASS (provider)    |
| renderBitmap            | Render Bitmap in 2D/3D view                        | PASS (bitmap view) |
| getBlockMetadata        | Fetch block metadata tied to Bitmap                | PASS               |
| assignParcelData        | Add child inscription to Bitmap parcel             | PASS               |
| getBRC20List            | Fetch BRC-20 token balances                        | –                  |
| transferBRC20           | Transfer BRC-20 tokens                             | –                  |
| getRunesBalance         | Fetch Rune token balances                          | –                  |
| transferRunes           | Transfer Rune tokens                               | –                  |
| etchRune                | Create new Rune                                    | –                  |
| buildPsbt               | Build custom PSBT with inputs and outputs          | PASS (unit)        |
| previewInscription      | Preview content before inscribing                  | –                  |
| testBroadcast           | Test sign + broadcast flow                         | Demo (provider-demo) |
| getUtxos                | Fetch UTXOs with sat-level parsing                 | PASS               |
| getRareSats             | Parse UTXOs for rare sats                          | PASS (provider)    |
| protocolComposer        | Build inscription content for protocols            | –                  |
| loadFallbackApis        | Enable fallback to multiple APIs                   | –                  |
| getWalletFeatures       | Get current wallet capabilities                    | –                  |
| getWalletInfo           | Get full wallet metadata                           | –                  |
| subscribe               | Subscribe to wallet state changes                  | PASS (provider events) |
| getNetwork              | Return current network info                        | PASS (provider)    |
| switchNetwork           | Change between mainnet/testnet (approval)          | PASS (provider)    |
| storeMnemonic           | Encrypt & store mnemonic                           | –                  |
| airgapSign              | Enable QR-based signing                            | –                  |
| safeSendMode            | Warn on unsafe UTXO transfers                      | PASS               |
| autoUtxoSelect          | Automatically choose safe UTXOs                    | PASS               |
| backupMnemonic          | Export encrypted backup                            | –                  |
| scanRareSats            | Detect rare satoshis from rare.txt                 | –                  |
| visualizeProvenance     | Display full provenance tree                       | –                  |
| walletConnect           | Enable WalletConnect / NexusConnect                | –                  |
| enableTor               | Enable Tor/proxy routing                           | –                  |
| runIndexer              | Run local inscription indexer                      | –                  |
| multiAccount            | Support for multiple account paths                 | PASS (provider)    |

| buildSelfSend           | Build PSBT paying to self (amount, feerate)        | PASS (provider)    |
| buildSend               | Build PSBT to send BTC to an address               | PASS (provider)    |
| summarizePsbt           | Decode PSBT to inputs/outputs/fee summary          | PASS (provider)    |
| getSpendableUtxos       | List safe UTXOs (excludes inscriptions/rare sats)  | PASS (provider)    |
| getBitmaps              | Detect Bitmap/Parcel inscriptions                   | PASS (provider)    |
| getRunes                | Fetch runes present on UTXOs                       | PASS (provider)    |
| getFeeRate              | Get recommended fee rates (sat/vB)                 | PASS (provider)    |

| requestAccounts         | Request account access via provider                | PASS (provider)    |
| provider.request        | Low-level provider method call                     | PASS (provider)    |
| provider.on             | Subscribe to provider events                       | PASS (provider)    |

## Provider injection

The extension exposes a page-level provider at `window.bitmapWallet` via an inpage script injected by a content script (MV3-safe).

- Discovery: listen for `bitmapwallet#initialized` event on `window`.
- Request API (EIP-1193 style): `window.bitmapWallet.request({ method, params })`.
- Convenience methods: `connect()`, `requestAccounts()`, `getAddress()`, `getPublicKey()`, `getAccounts()`, `getBalance()`, `getNetwork()`, `signMessage()`, `signPsbt()`, `signPsbts()`, `pushPsbt()`, `pushTx()`, `switchNetwork()`.
	- To send BTC via provider, use `buildSend(toAddress, amountSats, feerate)` to construct a PSBT, then `signAndPushPsbt(psbt)` (or `signPsbt` + `pushPsbt`).
- Events: `on('accountsChanged', handler)`, `on('networkChanged', handler)`.

Example:

```js
window.addEventListener('bitmapwallet#initialized', async () => {
	const accounts = await window.bitmapWallet.requestAccounts();
	console.log('BitmapWallet accounts:', accounts);
});
```

### Notes

- Session-aware connect: If the wallet is already unlocked in this browser session, the connect approval will show immediately and allow one-click Approve. If the wallet is locked, the approval popup will first prompt for the password to unlock, then you can Approve to connect.
- Partial signing: When signing PSBTs, the wallet signs only inputs that belong to the selected Taproot account. Non-matching inputs are left untouched (co-sign friendly).
- SIGHASH support: If inputs specify `sighashType`, the wallet respects per-input types (ALL/NONE/SINGLE, with/without ANYONECANPAY, Taproot DEFAULT).
- Inline signing preview: The Approve dialog shows “Will sign X/Y inputs”, the signer x-only pubkey, expected address, and per-input match/skip/type.
- `signPsbts(psbtHexs[, options])`: Accepts an array of PSBT hex strings and returns an array of signed PSBT hex strings. `options` can be an array (one per PSBT). Supports `autoFinalized` (default true). If true and fully signed, PSBTs are finalized before returning.
- `pushPsbt(psbt)`: Accepts PSBT base64 or hex. On broadcast, if the PSBT is already finalized it’s extracted and sent. If not finalized, behavior depends on Settings → “Auto-finalize on broadcast”. When enabled and signatures are sufficient, the wallet finalizes then broadcasts; otherwise an error is returned.
 - `signPsbt(psbt)`: Returns a signed PSBT (base64). If Settings → “Auto-broadcast after sign” is enabled (default ON) and all inputs are signed, the wallet will also broadcast the transaction in the background; the method still returns the signed PSBT for compatibility.
 - Testnet behavior: `getInscriptions`, `getRunes`, and `getBitmaps` return empty on testnet (ordinals.com is mainnet-only). Use mainnet to see inscription and rune data.
 - Spendable selection: `getSpendableUtxos(minValue=1000)` excludes suspicious values (330, 546, 1000, 10000) and any UTXO that has inscriptions, runes, or rare sats; falling back conservatively on network errors.
 - Background freshness: The extension listens for new blocks in the background and maintains a cached wallet snapshot so the popup opens with up-to-date UTXOs instantly.

### Quick examples

Build and send BTC (end-to-end):

```javascript
// 1) Build a PSBT to send 10,000 sats at 2 sat/vB
const psbt = await window.bitmapWallet.buildSend('bc1p…dest', 10_000, 2);

// 2) Sign and broadcast in one step
const { txid } = await window.bitmapWallet.signAndPushPsbt(psbt);
console.log('Broadcasted txid:', txid);
```

List safe UTXOs (exclude inscriptions/rare sats):

```javascript
// Min value defaults to 1000 sats; pass a custom threshold if needed
const safeUtxos = await window.bitmapWallet.getSpendableUtxos(2000);
console.log('Spendable UTXOs:', safeUtxos);
```

Summarize a PSBT before approving:

```javascript
// Accepts base64 or hex PSBT
const summary = await window.bitmapWallet.summarizePsbt(psbt);
console.log('Fee:', summary.fee, 'TotalOut:', summary.totalOut);
```

### Working with inscriptions

Get inscriptions owned by the wallet (grouped by UTXO) and flatten to IDs:

```javascript
const byUtxo = await window.bitmapWallet.getInscriptions();
// Shape: [{ txid, vout, inscriptions: Array<string | { id?: string }>}]
const entries = (byUtxo || []).filter(e => Array.isArray(e.inscriptions) && e.inscriptions.length);
const inscriptionIds = entries
	.flatMap(e => e.inscriptions)
	.map(x => typeof x === 'string' ? x : (x?.id || x?.inscription_id))
	.filter(Boolean);

console.log('Total IDs:', inscriptionIds.length);
```

Client-side pagination (until getAllInscriptions lands):

```javascript
function paginate(arr, page = 1, perPage = 24) {
	const start = (page - 1) * perPage;
	return arr.slice(start, start + perPage);
}

let page = 1;
const perPage = 24;
const pageItems = paginate(inscriptionIds, page, perPage);
```

Rendering tips (remote content):

```html
<!-- HTML/SVG inscriptions: iframe preserves styles/scripts and avoids image CORP issues -->
<iframe src="https://ordinals.com/content/INSCRIPTION_ID" style="width:100%;height:320px;border:0;border-radius:8px"></iframe>

<!-- Raster images: img works fine; switch to iframe for SVGs -->
<img src="https://ordinals.com/content/INSCRIPTION_ID" style="max-width:100%;max-height:320px;border-radius:8px"/>
```

Selecting by outpoint (for send flows):

```javascript
const entries = await window.bitmapWallet.getInscriptions();
// Map to user-selectable rows with the funding outpoint
const selectable = (entries || []).map(e => ({
	outpoint: `${e.txid}:${e.vout}`,
	ids: (e.inscriptions || [])
		.map(x => typeof x === 'string' ? x : (x?.id || x?.inscription_id))
		.filter(Boolean)
}));

// Example: pick the first inscription on the first outpoint
if (selectable.length && selectable[0].ids.length) {
	const { outpoint, ids } = selectable[0];
	const inscriptionId = ids[0];
	console.log('Selected', { outpoint, inscriptionId });
	// Pass { outpoint, inscriptionId } into your UI flow for asset sends
}
```

## Demo

Use the single demo page to exercise all provider methods:

- File: `public/provider-demo.html`
- Covers: connect, requestAccounts, getAddress, getNetwork, switchNetwork, signMessage, buildSelfSend, signPsbt, signPsbts (OKX-style hex, autoFinalized toggle), pushPsbt (hex or base64), pushTx.

## Troubleshooting

- Testnet shows no inscriptions/runes/bitmaps
	- Expected: ordinals.com is mainnet-only. Switch to mainnet in Settings to see asset metadata.
- Blank HTML/SVG previews while developing
	- Use the packaged extension build. The popup uses iframe rendering which relies on extension CSP/frame-src allowing ordinals.com.
- Popup data appears stale on open
	- The background listener updates a wallet snapshot on new blocks. Wait a few seconds or trigger any refresh action; it will reconcile automatically.

## Safety guarantees for asset sends

- Assets preserve their postage exactly: each asset UTXO is recreated at the destination with the same value (no fees subtracted from asset postage).
- Network fees are funded exclusively by spendable UTXOs (non-asset). Asset UTXOs are never selected to pay fees.
- Dust change is folded into fees; otherwise change returns to your address.