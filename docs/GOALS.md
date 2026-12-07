# BitmapWallet Goals

This document captures early product/UX goals and exploration ideas. It is intentionally aspirational and may not reflect current implementation.

---

## 🧠 CORE CONCEPT

> “A Bitcoin wallet that doesn’t just show balances and transactions — it reveals the stories embedded in your satoshis.”

### 🔍 Focus

- Original Ordinal Inscriptions
- Bitmaps (especially Bitmap Protocol + visual land layer)
- Parent-child relationships
- Recursive provenance
- Rare sats
- Runes / Tap protocol compatibility

---

## 🏗️ ARCHITECTURE OVERVIEW

### 1. Single Taproot address

- Use a single Taproot address to store all assets (no dual address split).
- Derive all UTXOs from the same key tree, compatible with BIP86 or custom derivation.

### 2. Asset-aware UTXO engine

- Parse every UTXO using public APIs.
- Label each UTXO by detected content/protocol.

### 3. Optional indexer backend

- Default to public APIs.
- Optionally allow a power-user mode with a user-supplied indexer endpoint.

---

## 🧱 UI LAYERS

### Wallet view

- Total BTC
- Total inscriptions
- Total bitmaps (grid)
- Tokens / runes
- Filters

### Asset view

- Grid view (images/text/HTML)
- Sorting and provenance depth

---

## 🗺️ BITMAP MODE

- Detect Bitmaps in the wallet.
- Visualize them in a grid layout.

---

## 🔁 RECURSION & PROVENANCE TOOLS

- Trace provenance trees
- Parent-child creation flows (PSBT)

---

## 🔐 SECURITY

- Mnemonic-based vault (BIP39)
- Hardened derivation paths where appropriate
- In-app PSBT review

---

## 🌐 CONNECTIVITY

- Ordinals.com
- Mempool.space
- Blockstream.info
- Blockchain.info (raw blocks; used by bitmap rendering)

---

## ✍️ PSBT ENGINE

- PSBT creation, signing, finalize, broadcast
- Parent-child flows

---

## 🧪 Developer / Protocol mode

- Protocol builders
- Raw PSBT tools
- Optional custom endpoints

---

## 🧩 FUTURE IDEAS

- Messaging via inscriptions
- Bitmap builder tools
- In-app marketplace views
