# BitmapWallet

A lightweight browser extension Bitcoin wallet for Taproot, Ordinals, Bitmaps, and more. No backend required—uses public APIs only.

## Features
- Create/import wallet (BIP39 mnemonic, Taproot address)
- Fetch and filter UTXOs using mempool.space and ordinals.com
- Display assets: inscriptions, runes, rare sats, bitmaps, parcels
- Sign and broadcast transactions
- Modular tabbed UI for asset types

## Setup
1. `npm install`
2. `npm run build`
3. Load `dist/` as an unpacked extension in Chrome/Firefox
4. Open a demo page to test provider methods: `public/provider-demo.html`

## File Structure (abridged)
```
BitmapWallet/
├── public/
│   ├── provider-demo.html   # Single canonical demo for provider methods
│   └── manifest.json
├── src/
│   ├── background.ts
│   ├── popup/
│   │   ├── App.tsx
│   │   ├── WalletManager.tsx
│   │   ├── UtxoViewer.tsx
│   │   ├── AssetViewer.tsx
│   │   ├── TransactionBuilder.tsx
│   │   ├── WalletTabs.tsx
│   │   ├── OrdinalsTab.tsx
│   │   ├── RunesTab.tsx
│   │   ├── RareSatsTab.tsx
│   │   ├── AlkanesTab.tsx
│   │   ├── OtherOpsTab.tsx
│   │   └── SpendableTab.tsx
│   ├── utils/
│   │   ├── bitcoin.ts
│   │   ├── utxoFilter.js
│   │   └── api.ts
│   └── index.ts
├── package.json
├── tsconfig.json
└── README.md
```

## License
MIT
