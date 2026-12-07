// src/popup/InscriptionBuilder.tsx
// Complete inscription & reinscription builder with metadata review

import React, { useState, useEffect } from 'react';
import { resolveOutpointInscriptionIds, fetchInscriptionFullMetadata } from '../utils/inscriptions';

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
  inscriptionId?: string;
}

export default function InscriptionBuilder({ 
  utxoData, 
  address,
  changeAddress: _changeAddress 
}: { 
  utxoData: any[]; 
  address: string;
  changeAddress: string;
}) {
  const [type, setType] = useState<InscriptionType>('new');
  const [targetUtxo, setTargetUtxo] = useState<TargetUtxo | null>(null);
  const [metadata, setMetadata] = useState<InscriptionMetadata>({
    contentType: 'text/plain',
    content: '',
    encoding: 'none'
  });
  const [customPostage, setCustomPostage] = useState<number | null>(null);
  const [destination, setDestination] = useState<string>('');
  const [paymentUtxos] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);

  // Calculated postage value
  const effectivePostage = customPostage ?? targetUtxo?.value ?? 546;

  // Load inscription metadata when target UTXO changes (for reinscriptions)
  useEffect(() => {
    if (type === 'reinscription' && targetUtxo) {
      loadTargetInscription();
    }
  }, [targetUtxo, type]);

  async function loadTargetInscription() {
    if (!targetUtxo) return;
    
    try {
      const ids = await resolveOutpointInscriptionIds(targetUtxo.txid, targetUtxo.vout);
      if (ids.length > 0) {
        const inscriptionId = ids[0];
        setTargetUtxo({ ...targetUtxo, inscriptionId });
        
        // Fetch metadata to show in review
        const meta = await fetchInscriptionFullMetadata(inscriptionId);
        console.log('Target inscription metadata:', meta);
      }
    } catch (err) {
      console.error('Failed to load target inscription:', err);
    }
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      setMetadata(prev => ({ 
        ...prev, 
        content: file,
        contentType: file.type || 'application/octet-stream'
      }));
    }
  }

  function handleContentTypeChange(ct: string) {
    setMetadata(prev => ({ ...prev, contentType: ct }));
  }

  function handleEncodingChange(enc: 'br' | 'gzip' | 'none') {
    setMetadata(prev => ({ ...prev, encoding: enc }));
  }

  function calculatePostageNeeded(): number {
    // If user set custom postage, use it
    if (customPostage !== null) return customPostage;
    
    // For reinscriptions, use target UTXO's value by default
    if (type === 'reinscription' && targetUtxo) {
      return targetUtxo.value;
    }
    
    // Default minimum for new inscriptions
    return 546;
  }

  function estimateFees(): { postage: number; networkFee: number; total: number } {
    const postage = calculatePostageNeeded();
    const contentSize = typeof metadata.content === 'string' 
      ? metadata.content.length 
      : metadata.content.size;
    
    // Rough estimate: ~150 vB base + content size
    const estimatedVB = 150 + Math.ceil(contentSize / 4);
    const networkFee = estimatedVB * 10; // Assume 10 sat/vB
    
    return {
      postage,
      networkFee,
      total: postage + networkFee
    };
  }

  async function handleReview() {
    setReviewing(true);
  }

  async function handleConfirm() {
    // TODO: Implement the two-phase inscription transaction flow
    // 
    // PROPER ARCHITECTURE:
    // 
    // COMMIT TRANSACTION (needs wallet signature):
    //   Inputs:  Payment UTXOs (funding the inscription + fees)
    //   Output 0: Postage value + reveal fee → Taproot address (with inscription script)
    //   Output 1: Change (if any) → Change address
    //   
    //   This transaction is signed by the wallet and broadcast first.
    //
    // REVEAL TRANSACTION (does NOT need wallet signature):
    //   Input 0:  Commit output (vout 0) - signed by taproot script key
    //   Output 0: Destination address with postage value
    //   
    //   This transaction has 1 input, 1 output.
    //   It's signed by the taproot key pair (not wallet extension).
    //   The commit transaction already included padding for the reveal fee.
    //
    // Key Points:
    // - Reveal does NOT add extra inputs - commit pays for everything
    // - Reveal does NOT need wallet.signPsbt() - taproot script handles it
    // - Only the commit transaction interacts with wallet extension
    
    console.log('Building inscription with:', {
      type,
      target: targetUtxo,
      metadata,
      postage: effectivePostage,
      destination: destination || address,
      paymentUtxos
    });

    alert('Inscription builder UI ready. PSBT building functions need to be implemented in src/utils/psbt/inscriptions.ts');
    
    // Example of what needs to be built:
    // 
    // const { commitPsbt, taprootKeyPair, inscriptionScript } = buildInscriptionCommit({
    //   content, contentType, encoding, parent, delegate, metajson,
    //   postageValue: effectivePostage,
    //   revealFee: fees.networkFee,  // Pre-calculated reveal fee
    //   paymentUtxos, changeAddress
    // });
    //
    // const commitTxid = await signAndBroadcast(commitPsbt); // Uses wallet
    //
    // const revealPsbt = buildInscriptionReveal({
    //   commitTxid, commitVout: 0,
    //   destination: destination || address,
    //   postageValue: effectivePostage,
    //   inscriptionScript, taprootKeyPair
    // });
    //
    // const revealTxid = await broadcastReveal(revealPsbt); // No wallet needed
    // const inscriptionId = `${revealTxid}i0`;
  }

  const fees = estimateFees();

  if (reviewing) {
    return (
      <div className="card inscription-builder">
        <h2>Review Inscription</h2>
        
        {/* Type */}
        <div className="section">
          <div className="label">Type</div>
          <div className="value">
            {type === 'reinscription' ? (
              <span className="badge">Reinscription</span>
            ) : (
              <span className="badge">New Inscription</span>
            )}
          </div>
        </div>

        {/* Target UTXO (for reinscriptions) */}
        {type === 'reinscription' && targetUtxo && (
          <div className="section">
            <div className="label">Target UTXO</div>
            <div className="value mono" style={{ fontSize: '12px' }}>
              {targetUtxo.txid.slice(0, 16)}...:{targetUtxo.vout}
            </div>
            <div className="label">Current Value</div>
            <div className="value">{targetUtxo.value} sats</div>
            {targetUtxo.inscriptionId && (
              <>
                <div className="label">Current Inscription ID</div>
                <div className="value mono" style={{ fontSize: '11px', wordBreak: 'break-all' }}>
                  {targetUtxo.inscriptionId}
                </div>
              </>
            )}
          </div>
        )}

        {/* Content */}
        <div className="section">
          <div className="label">Content Type</div>
          <div className="value">
            <code>{metadata.contentType}</code>
          </div>
          
          <div className="label">Size</div>
          <div className="value">
            {typeof metadata.content === 'string' 
              ? `${metadata.content.length} bytes`
              : `${metadata.content.size} bytes`
            }
          </div>

          {metadata.encoding !== 'none' && (
            <>
              <div className="label">Encoding</div>
              <div className="value">
                <span className="badge">{metadata.encoding}</span>
              </div>
            </>
          )}
        </div>

        {/* Metadata Fields */}
        {(metadata.parent || metadata.delegate || metadata.metajson) && (
          <div className="section">
            <div className="label">Metadata</div>
            
            {metadata.parent && (
              <>
                <div className="label" style={{ marginLeft: '16px' }}>Parent</div>
                <div className="value mono" style={{ fontSize: '11px', wordBreak: 'break-all' }}>
                  {metadata.parent}
                </div>
              </>
            )}
            
            {metadata.delegate && (
              <>
                <div className="label" style={{ marginLeft: '16px' }}>Delegate</div>
                <div className="value mono" style={{ fontSize: '11px', wordBreak: 'break-all' }}>
                  {metadata.delegate}
                </div>
              </>
            )}
            
            {metadata.metajson && (
              <>
                <div className="label" style={{ marginLeft: '16px' }}>Metajson</div>
                <pre style={{ fontSize: '10px', maxHeight: '100px', overflow: 'auto' }}>
                  {metadata.metajson}
                </pre>
              </>
            )}
          </div>
        )}

        {/* Postage */}
        <div className="section">
          <div className="label">Postage</div>
          <div className="value">
            {effectivePostage} sats
            {type === 'reinscription' && !customPostage && (
              <span style={{ fontSize: '11px', opacity: 0.7, marginLeft: '8px' }}>
                (using target UTXO value)
              </span>
            )}
            {customPostage !== null && (
              <span style={{ fontSize: '11px', opacity: 0.7, marginLeft: '8px' }}>
                (custom)
              </span>
            )}
          </div>
        </div>

        {/* Destination */}
        <div className="section">
          <div className="label">Destination</div>
          <div className="value mono" style={{ fontSize: '12px', wordBreak: 'break-all' }}>
            {destination || address}
            {!destination && (
              <span style={{ fontSize: '11px', opacity: 0.7, marginLeft: '8px' }}>
                (wallet address)
              </span>
            )}
          </div>
        </div>

        {/* Fee Breakdown */}
        <div className="section">
          <div className="label">Fee Breakdown</div>
          <table style={{ width: '100%', fontSize: '12px', marginTop: '8px' }}>
            <tbody>
              <tr>
                <td>Postage:</td>
                <td style={{ textAlign: 'right' }}>{fees.postage} sats</td>
              </tr>
              <tr>
                <td>Network Fee (est):</td>
                <td style={{ textAlign: 'right' }}>{fees.networkFee} sats</td>
              </tr>
              <tr style={{ borderTop: '1px solid rgba(255,255,255,0.2)', fontWeight: 'bold' }}>
                <td>Total:</td>
                <td style={{ textAlign: 'right' }}>{fees.total} sats</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="row mt-16" style={{ gap: '12px' }}>
          <button onClick={() => setReviewing(false)}>Back</button>
          <button onClick={handleConfirm} className="primary">Confirm & Sign</button>
        </div>
      </div>
    );
  }

  return (
    <div className="card inscription-builder">
      <h2>Inscription Builder</h2>

      {/* Type Selection */}
      <div className="section">
        <div className="label">Type</div>
        <div className="row" style={{ gap: '8px' }}>
          <button 
            className={type === 'new' ? 'selected' : ''}
            onClick={() => setType('new')}
          >
            New Inscription
          </button>
          <button 
            className={type === 'reinscription' ? 'selected' : ''}
            onClick={() => setType('reinscription')}
          >
            Reinscription
          </button>
        </div>
      </div>

      {/* Target UTXO Selection (for reinscriptions) */}
      {type === 'reinscription' && (
        <div className="section">
          <div className="label">Select Target UTXO</div>
          <select 
            onChange={(e) => {
              const [txid, voutStr] = e.target.value.split(':');
              const utxo = utxoData.find(u => u.txid === txid && u.vout === Number(voutStr));
              if (utxo) {
                setTargetUtxo({ 
                  txid: utxo.txid, 
                  vout: utxo.vout, 
                  value: utxo.value 
                });
              }
            }}
            value={targetUtxo ? `${targetUtxo.txid}:${targetUtxo.vout}` : ''}
          >
            <option value="">-- Select UTXO --</option>
            {utxoData
              .filter(u => u.inscriptions && u.inscriptions.length > 0)
              .map(u => (
                <option key={`${u.txid}:${u.vout}`} value={`${u.txid}:${u.vout}`}>
                  {u.txid.slice(0, 8)}...:{u.vout} ({u.value} sats)
                </option>
              ))}
          </select>
        </div>
      )}

      {/* Content Type */}
      <div className="section">
        <div className="label">Content Type</div>
        <select 
          value={metadata.contentType}
          onChange={(e) => handleContentTypeChange(e.target.value)}
        >
          <option value="text/plain">text/plain</option>
          <option value="text/html">text/html</option>
          <option value="text/javascript">text/javascript</option>
          <option value="application/json">application/json</option>
          <option value="image/png">image/png</option>
          <option value="image/jpeg">image/jpeg</option>
          <option value="image/svg+xml">image/svg+xml</option>
          <option value="image/webp">image/webp</option>
          <option value="video/mp4">video/mp4</option>
          <option value="audio/mpeg">audio/mpeg</option>
        </select>
      </div>

      {/* Content Input */}
      <div className="section">
        <div className="label">Content</div>
        {metadata.contentType.startsWith('text/') ? (
          <textarea 
            value={typeof metadata.content === 'string' ? metadata.content : ''}
            onChange={(e) => setMetadata(prev => ({ ...prev, content: e.target.value }))}
            placeholder="Enter content here..."
            rows={8}
            style={{ fontFamily: 'monospace', fontSize: '12px' }}
          />
        ) : (
          <input 
            type="file" 
            onChange={handleFileUpload}
            accept={metadata.contentType.split('/')[0] + '/*'}
          />
        )}
      </div>

      {/* Encoding */}
      <div className="section">
        <div className="label">Encoding</div>
        <div className="row" style={{ gap: '8px' }}>
          <button 
            className={metadata.encoding === 'none' ? 'selected' : ''}
            onClick={() => handleEncodingChange('none')}
          >
            None
          </button>
          <button 
            className={metadata.encoding === 'br' ? 'selected' : ''}
            onClick={() => handleEncodingChange('br')}
          >
            Brotli
          </button>
          <button 
            className={metadata.encoding === 'gzip' ? 'selected' : ''}
            onClick={() => handleEncodingChange('gzip')}
          >
            Gzip
          </button>
        </div>
      </div>

      {/* Metadata Fields */}
      <div className="section">
        <div className="label">Parent Inscription (optional)</div>
        <input 
          type="text"
          placeholder="Parent inscription ID"
          value={metadata.parent || ''}
          onChange={(e) => setMetadata(prev => ({ ...prev, parent: e.target.value }))}
        />
      </div>

      <div className="section">
        <div className="label">Delegate (optional)</div>
        <input 
          type="text"
          placeholder="Delegate inscription ID"
          value={metadata.delegate || ''}
          onChange={(e) => setMetadata(prev => ({ ...prev, delegate: e.target.value }))}
        />
      </div>

      <div className="section">
        <div className="label">Metajson (optional)</div>
        <textarea 
          placeholder='{"key": "value"}'
          value={metadata.metajson || ''}
          onChange={(e) => setMetadata(prev => ({ ...prev, metajson: e.target.value }))}
          rows={3}
          style={{ fontFamily: 'monospace', fontSize: '11px' }}
        />
      </div>

      {/* Postage */}
      <div className="section">
        <div className="label">Postage (sats, min 546)</div>
        {type === 'reinscription' && targetUtxo && !customPostage ? (
          <div>
            <input 
              type="number"
              value={targetUtxo.value}
              disabled
              style={{ opacity: 0.7 }}
            />
            <div style={{ fontSize: '11px', opacity: 0.7, marginTop: '4px' }}>
              Using target UTXO's value ({targetUtxo.value} sats)
            </div>
            <button 
              onClick={() => setCustomPostage(546)}
              style={{ marginTop: '8px', fontSize: '12px' }}
            >
              Use custom postage
            </button>
          </div>
        ) : (
          <div>
            <input 
              type="number"
              min="546"
              value={customPostage ?? 546}
              onChange={(e) => setCustomPostage(Number(e.target.value))}
            />
            {type === 'reinscription' && (
              <button 
                onClick={() => setCustomPostage(null)}
                style={{ marginTop: '8px', fontSize: '12px' }}
              >
                Use target UTXO value
              </button>
            )}
          </div>
        )}
      </div>

      {/* Destination */}
      <div className="section">
        <div className="label">Destination Address (optional)</div>
        <input 
          type="text"
          placeholder="Leave empty for wallet address"
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
        />
      </div>

      {/* Fee Estimate */}
      <div className="section">
        <div className="label">Estimated Fees</div>
        <div style={{ fontSize: '12px', opacity: 0.8 }}>
          Postage: {fees.postage} sats | Network: ~{fees.networkFee} sats | Total: ~{fees.total} sats
        </div>
      </div>

      <div className="row mt-16">
        <button onClick={handleReview} className="primary">
          Review
        </button>
      </div>
    </div>
  );
}
