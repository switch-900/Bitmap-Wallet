# Inscription Transaction Architecture

## Two-Phase Commit-Reveal Pattern

Inscriptions use a **two-transaction pattern**: COMMIT → REVEAL

This is critical to understand because it's different from normal Bitcoin transactions.

---

## Phase 1: COMMIT Transaction

**Purpose**: Fund the inscription and create the taproot UTXO containing the inscription script

### Inputs
- Payment UTXOs from wallet (must cover postage + reveal fee + commit fee)

### Outputs
- **Output 0**: `postage_value + reveal_fee` → Taproot address containing inscription script
- **Output 1**: Change (if any) → Wallet change address

### Important Points
- **Needs wallet signature** ✅
- Must calculate reveal fee BEFORE building commit
- Commit output (vout 0) must have enough value to cover:
  - Final postage (e.g., 546 sats or target UTXO value for reinscriptions)
  - Network fee for reveal transaction (~150-300 vB depending on content size)

### Example
```
COMMIT TX:
├─ Input 0:  Wallet UTXO (100,000 sats)
├─ Output 0: Taproot address (5,000 sats) ← postage + reveal fee
└─ Output 1: Change address (94,500 sats) ← remaining - commit fee
```

---

## Phase 2: REVEAL Transaction

**Purpose**: Spend the taproot UTXO to reveal the inscription and send to destination

### Inputs
- **Input 0 ONLY**: Commit transaction output 0 (the taproot UTXO)

### Outputs
- **Output 0 ONLY**: Destination address with postage value

### Important Points
- **Does NOT need wallet signature** ❌
- **Signed by taproot script key** (generated during commit phase)
- **Always 1 input, 1 output** - no additional inputs!
- The commit transaction already paid for this transaction's fee
- Wallet extension doesn't sign this - it's self-contained

### Example
```
REVEAL TX:
├─ Input 0:  Commit TX output 0 (5,000 sats) ← signed by taproot key
└─ Output 0: Destination address (546 sats) ← final postage

Fee paid from: 5,000 - 546 = 4,454 sats (already included in commit)
```

---

## Why This Matters for Reinscriptions

### Incorrect Approach ❌
```
REVEAL with 2 inputs:
├─ Input 0: Commit output (taproot)
├─ Input 1: Wallet UTXO (for fee) ← WRONG! This needs wallet signature
└─ Output 0: Destination
```

**Problems:**
- Reveal now needs wallet signature
- Breaks the commit-reveal pattern
- Commit didn't properly calculate fees

### Correct Approach ✅
```
COMMIT:
├─ Input 0: Payment UTXO (50,000 sats)
├─ Output 0: Taproot (10,000 + 1,500 = 11,500 sats) ← postage + reveal fee
└─ Output 1: Change (38,000 sats)

REVEAL:
├─ Input 0: Commit output 0 (11,500 sats) ← signed by taproot key
└─ Output 0: Destination (10,000 sats) ← final postage

Reveal fee: 11,500 - 10,000 = 1,500 sats (pre-paid by commit)
```

---

## Fee Calculation Strategy

### Step 1: Estimate Reveal Transaction Size
```typescript
function estimateRevealSize(contentSize: number, hasParent: boolean, hasDelegate: boolean): number {
  // Base reveal transaction (1 input, 1 output taproot)
  let vBytes = 150;
  
  // Add witness data (inscription content in witness)
  // Witness bytes are counted at 1/4 weight (witness discount)
  const witnessBytes = contentSize + 
    (hasParent ? 40 : 0) + 
    (hasDelegate ? 40 : 0) + 
    100; // overhead for OP_IF script structure
  
  vBytes += Math.ceil(witnessBytes / 4);
  
  return vBytes;
}

const revealVBytes = estimateRevealSize(metadata.content.length, !!metadata.parent, !!metadata.delegate);
const revealFee = revealVBytes * feeRate; // e.g., 10 sat/vB
```

### Step 2: Calculate Commit Output Value
```typescript
const commitOutputValue = postageValue + revealFee;

// For reinscription with 10,000 sat target UTXO:
// - Postage: 10,000 sats
// - Reveal fee: ~1,500 sats (150 vB × 10 sat/vB)
// - Commit output 0: 11,500 sats
```

### Step 3: Select Payment UTXOs for Commit
```typescript
const totalNeeded = commitOutputValue + estimatedCommitFee;
const selectedUtxos = selectUtxosForAmount(totalNeeded);
const totalInput = selectedUtxos.reduce((sum, u) => sum + u.value, 0);
const change = totalInput - commitOutputValue - actualCommitFee;
```

---

## Taproot Script Structure

### Inscription Script Format
```
OP_FALSE
OP_IF
  OP_PUSH "ord"
  OP_PUSH 0x01                    // separator
  OP_PUSH "text/javascript"       // content-type
  OP_PUSH 0x01                    // separator (optional fields follow)
  OP_PUSH "3"                     // field tag (parent)
  OP_PUSH <parent_inscription_id>
  OP_PUSH 0x01                    // separator
  OP_PUSH "11"                    // field tag (delegate)
  OP_PUSH <delegate_inscription_id>
  OP_PUSH 0x00                    // separator (content follows)
  OP_PUSH <content_chunk_1>
  OP_PUSH <content_chunk_2>
  ...
OP_ENDIF
```

### Taproot Address Generation
```typescript
import * as bitcoin from 'bitcoinjs-lib';
import { ECPairFactory } from 'ecpair';
import * as ecc from 'tiny-secp256k1';

const ECPair = ECPairFactory(ecc);

function createInscriptionTaproot(inscriptionScript: Buffer) {
  // Generate random key pair for this inscription
  const keyPair = ECPair.makeRandom({ network: bitcoin.networks.bitcoin });
  
  // Create taproot tree with inscription script
  const scriptTree = {
    output: inscriptionScript
  };
  
  // Build taproot address
  const { address, output } = bitcoin.payments.p2tr({
    internalPubkey: keyPair.publicKey.slice(1, 33), // Remove first byte
    scriptTree,
    network: bitcoin.networks.bitcoin
  });
  
  return { address, keyPair, scriptTree };
}
```

---

## Implementation Checklist

### For `buildInscriptionCommit()`

- [ ] Generate random taproot key pair
- [ ] Build inscription script with content + metadata
- [ ] Create taproot address with script tree
- [ ] Calculate reveal fee estimate
- [ ] Select payment UTXOs covering `postage + reveal_fee + commit_fee`
- [ ] Build PSBT with:
  - Inputs: Payment UTXOs
  - Output 0: Taproot address with `postage + reveal_fee`
  - Output 1: Change (if any)
- [ ] Return: `{ psbt, keyPair, scriptTree, commitOutputValue }`

### For `buildInscriptionReveal()`

- [ ] Verify commit transaction is confirmed (or use RBF)
- [ ] Build PSBT with:
  - **Input 0 ONLY**: Commit output 0 (reference the taproot UTXO)
  - **Output 0 ONLY**: Destination with postage value
- [ ] Sign with taproot key pair (NOT wallet)
- [ ] Include witness data (script path spend)
- [ ] Return: Signed transaction ready to broadcast

### For Wallet Integration

- [ ] `signAndBroadcastCommit()` - Uses `window.unisat.signPsbt()` or similar
- [ ] `broadcastReveal()` - Direct RPC broadcast (no wallet signature)
- [ ] Monitor commit confirmation before broadcasting reveal
- [ ] Handle errors gracefully (commit success but reveal fails)

---

## Common Pitfalls

### ❌ Adding Inputs to Reveal
```typescript
// WRONG
revealPsbt.addInput(commitUtxo);
revealPsbt.addInput(walletUtxo); // ← DON'T DO THIS
```

The reveal should ONLY spend the commit output. If you need more fees, increase the commit output value.

### ❌ Signing Reveal with Wallet
```typescript
// WRONG
const signedReveal = await window.unisat.signPsbt(revealPsbt);
```

The reveal is signed by the taproot key pair, not the wallet. Use bitcoinjs-lib signing:
```typescript
// CORRECT
revealPsbt.signInput(0, keyPair);
revealPsbt.finalizeInput(0, inscriptionFinalizer);
const revealTx = revealPsbt.extractTransaction();
```

### ❌ Forgetting to Include Reveal Fee in Commit
```typescript
// WRONG
commitPsbt.addOutput(taprootAddress, postageValue); // Missing reveal fee!

// CORRECT
commitPsbt.addOutput(taprootAddress, postageValue + revealFee);
```

### ❌ Using Target UTXO Directly as Commit Input
```typescript
// WRONG for reinscription
commitPsbt.addInput(targetUtxo); // The UTXO you're reinscribing

// CORRECT
// Use separate payment UTXOs for commit inputs
// Target UTXO is irrelevant to the transaction - it's just metadata
```

---

## Testing Strategy

1. **Test Commit Building**
   - Verify output 0 has correct value (postage + reveal fee)
   - Check taproot address is valid
   - Confirm key pair is returned

2. **Test Reveal Building**
   - Verify exactly 1 input (commit output)
   - Verify exactly 1 output (destination)
   - Check signing works with taproot key
   - Ensure no wallet interaction

3. **Fee Validation**
   - Reveal fee should be `commitOutputValue - postageValue`
   - Total spent should be predictable

4. **Integration Test**
   - Build commit → sign with wallet → broadcast
   - Wait for confirmation (or 0-conf)
   - Build reveal → sign with taproot → broadcast
   - Verify inscription appears on ordinals.com

---

## References

- [Ordinals Theory Handbook - Inscriptions](https://docs.ordinals.com/inscriptions.html)
- [BIP-341: Taproot](https://github.com/bitcoin/bips/blob/master/bip-0341.mediawiki)
- [BIP-342: Tapscript](https://github.com/bitcoin/bips/blob/master/bip-0342.mediawiki)
- [ord GitHub - Inscription Creation](https://github.com/ordinals/ord/blob/master/src/subcommand/wallet/inscribe.rs)
