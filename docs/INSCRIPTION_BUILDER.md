# Inscription Builder - Complete Guide

## Overview

The `InscriptionBuilder` component provides a complete interface for creating new inscriptions and reinscriptions with full metadata support, smart postage handling, and detailed review screens.

## Features

### 1. **Dual Mode Operation**
- **New Inscription**: Create fresh inscriptions on any UTXO
- **Reinscription**: Overwrite existing inscriptions (♻️)

### 2. **Comprehensive Metadata Support**
- **Parent Inscriptions**: Link to parent inscription IDs
- **Delegates**: Reference delegate inscriptions for content
- **Metajson**: Custom JSON metadata
- **Content Type**: Full MIME type support (text, images, video, audio, etc.)

### 3. **Smart Postage Handling**

The component intelligently handles postage (the sat value that will contain the inscription):

#### For Reinscriptions:
- **Default**: Uses the target UTXO's existing value
- **Custom**: Optionally build custom postage using payment UTXOs
- **Rationale**: Reinscriptions should typically preserve the original value to maintain sat rarity

#### For New Inscriptions:
- **Minimum**: 546 sats (dust limit)
- **Custom**: User can specify any value ≥ 546 sats
- **Payment**: Built from available payment UTXOs

### 4. **Content Encoding**
- **None**: Raw content (default)
- **Brotli (br)**: Best compression for text/code (🗜️)
- **Gzip**: Alternative compression

### 5. **Review Section**

Shows complete details before signing:

```
📋 Review Inscription

Type: ♻️ Reinscription (or ✏️ New Inscription)

Target UTXO:
  38608a89150a96...i0
  Current Value: 10,000 sats
  Current Inscription ID: 38608a89150a96d48d317f86b67031c814d8fc2da3220e6097eedeb8b2593e5ai0

Content Type: text/javascript
Size: 1,385 bytes
Encoding: 🗜️ br

Metadata:
  Parent: abc123...i0
  Delegate: def456...i0

💎 Postage: 10,000 sats (using target UTXO value)

📍 Destination: bc1q... (wallet address)

Fee Breakdown:
  Postage:        10,000 sats
  Network Fee:     1,500 sats (est)
  Total:          11,500 sats
```

## Component Architecture

### Props

```typescript
interface InscriptionBuilderProps {
  utxoData: Array<{
    txid: string;
    vout: number;
    value: number;
    inscriptions?: string[];
  }>;
  address: string;          // Wallet's default address
  changeAddress: string;    // For change outputs
}
```

### State Management

```typescript
type InscriptionType = 'new' | 'reinscription';

interface InscriptionMetadata {
  contentType: string;
  content: string | File;
  parent?: string;
  delegate?: string;
  metadata?: Record<string, any>;
  metajson?: string;
  encoding?: 'br' | 'gzip' | 'none';
}

interface TargetUtxo {
  txid: string;
  vout: number;
  value: number;
  inscriptionId?: string;  // Loaded for reinscriptions
}
```

### Key Functions

#### `loadTargetInscription()`
Fetches existing inscription metadata when user selects a UTXO for reinscription:
- Resolves inscription ID from outpoint
- Fetches full metadata (parent, delegate, content type, etc.)
- Displays current inscription details in UI

#### `calculatePostageNeeded()`
Smart postage calculation:
```typescript
function calculatePostageNeeded(): number {
  // 1. User custom value takes precedence
  if (customPostage !== null) return customPostage;
  
  // 2. For reinscriptions, use target UTXO's value
  if (type === 'reinscription' && targetUtxo) {
    return targetUtxo.value;
  }
  
  // 3. Default minimum
  return 546;
}
```

#### `estimateFees()`
Calculates network fees based on transaction size:
```typescript
function estimateFees() {
  const contentSize = typeof metadata.content === 'string' 
    ? metadata.content.length 
    : metadata.content.size;
  
  // Base transaction ~150 vB + content (witness uses 1/4 weight)
  const estimatedVB = 150 + Math.ceil(contentSize / 4);
  const networkFee = estimatedVB * 10; // 10 sat/vB
  
  return {
    postage: calculatePostageNeeded(),
    networkFee,
    total: postage + networkFee
  };
}
```

## Usage Example

```tsx
import InscriptionBuilder from './popup/InscriptionBuilder';

function App() {
  const [utxos, setUtxos] = useState([]);
  
  return (
    <InscriptionBuilder
      utxoData={utxos}
      address="bc1q..."
      changeAddress="bc1q..."
    />
  );
}
```

## Workflow

### Creating a New Inscription

1. Select "New Inscription" type
2. Choose content type (text/plain, text/html, image/png, etc.)
3. Enter content (text input or file upload)
4. Optionally set:
   - Encoding (Brotli recommended for text)
   - Parent inscription ID
   - Delegate inscription ID
   - Custom metadata JSON
   - Custom postage (≥ 546 sats)
   - Destination address
5. Click "Review"
6. Verify all details in review screen
7. Click "Confirm & Sign"

### Reinscribing an Existing Inscription

1. Select "Reinscription" type
2. Choose target UTXO from dropdown (shows only inscribed UTXOs)
3. System automatically:
   - Loads current inscription ID
   - Fetches existing metadata
   - Sets postage to target UTXO's value
4. Enter new content (text or file)
5. Configure encoding, parent, delegate as needed
6. **Postage Options**:
   - **Default**: Use target UTXO value (maintains sat rarity)
   - **Custom**: Click "Use custom postage" to specify different value
7. Review and confirm

## Integration with PSBT Builders

**CRITICAL**: Inscriptions use a **two-phase commit-reveal pattern**, not a single transaction!

See `INSCRIPTION_ARCHITECTURE.md` for complete details.

### Transaction Flow

```
Phase 1: COMMIT (needs wallet signature)
├─ Inputs:  Payment UTXOs
├─ Output 0: Taproot address (postage + reveal_fee)
└─ Output 1: Change

Phase 2: REVEAL (does NOT need wallet signature)
├─ Input 0:  Commit output 0 (taproot UTXO)
└─ Output 0: Destination (postage value)
```

### Key Points

1. **Reveal has 1 input, 1 output** - no additional inputs!
2. **Reveal does NOT use wallet.signPsbt()** - signed by taproot key
3. **Commit pays for reveal fee** - calculated upfront
4. **Only commit transaction interacts with wallet**

### Implementation

The component prepares data that should be passed to TWO separate PSBT builders:

```typescript
// Step 1: Build commit transaction
interface CommitParams {
  content: Buffer;
  contentType: string;
  encoding: 'br' | 'gzip' | 'none';
  parent?: string;
  delegate?: string;
  metajson?: string;
  postageValue: number;        // Final postage (e.g., 546 sats or 10,000 for reinscription)
  revealFee: number;           // Pre-calculated reveal transaction fee
  paymentUtxos: string[];      // Wallet UTXOs to fund the inscription
  changeAddress: string;
}

const { psbt, keyPair, scriptTree } = buildInscriptionCommit(params);
const commitTxid = await wallet.signAndBroadcast(psbt); // Uses wallet

// Step 2: Build reveal transaction (after commit confirms)
interface RevealParams {
  commitTxid: string;
  commitVout: 0;               // Always output 0 of commit
  destination: string;
  postageValue: number;        // Same as commit
  keyPair: ECPairInterface;    // From commit phase
  scriptTree: any;             // From commit phase
}

const revealTx = buildInscriptionReveal(params);
const revealTxid = await broadcastTx(revealTx); // No wallet signature needed!
const inscriptionId = `${revealTxid}i0`;
```

## Advanced Features

### Encoding Support

```typescript
// Brotli compression (best for text/code)
import { brotliCompressSync } from 'zlib';
const compressed = brotliCompressSync(Buffer.from(content));

// Set content-encoding in inscription:
// OP_FALSE OP_IF ... OP_PUSH "content-encoding" OP_PUSH "br" ...
```

### Parent/Child Inscriptions

Parent inscriptions enable collections and provenance:
```typescript
// In inscription script
OP_PUSH "3"  // Field tag for parent
OP_PUSH parentInscriptionId
```

### Delegate Inscriptions

Delegates allow reusing content from another inscription:
```typescript
// In inscription script
OP_PUSH "11"  // Field tag for delegate
OP_PUSH delegateInscriptionId
```

## Security Considerations

1. **Postage Verification**: Always shows exact postage in review
2. **Fee Estimation**: Conservative estimates to avoid stuck transactions
3. **UTXO Selection**: Only shows inscribed UTXOs for reinscription
4. **Address Validation**: Verifies destination addresses
5. **Content Size Limits**: Warns about large inscriptions

## Future Enhancements

- [ ] Batch inscription support
- [ ] Collection creation wizard
- [ ] Recursive inscription templates
- [ ] Content preview in review
- [ ] Historical reinscription tracking
- [ ] Sat rarity warnings for reinscriptions
- [ ] Advanced fee estimation (mempool.space API)
- [ ] BRC-20 / SRC-20 token inscription support

## Related Components

- `TransactionBuilder.tsx` - Base transaction building
- `PsbtFriendlyView.tsx` - PSBT visualization
- `Approve.tsx` - Transaction approval flow
- `src/utils/psbt/` - PSBT construction utilities
- `src/utils/inscriptions.ts` - Inscription utilities

## Debugging

Enable detailed logs:
```javascript
localStorage.setItem('dev.logs', '1');
```

Then check console for:
- Target inscription metadata loading
- Postage calculations
- Fee estimates
- UTXO selection

## References

- [Ordinals Theory Handbook](https://docs.ordinals.com/)
- [BIP-0341: Taproot](https://github.com/bitcoin/bips/blob/master/bip-0341.mediawiki)
- [Inscription Format](https://docs.ordinals.com/inscriptions.html)
- [Parent-Child Inscriptions](https://docs.ordinals.com/inscriptions/provenance.html)
