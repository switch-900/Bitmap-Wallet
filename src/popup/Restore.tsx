import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { encryptMnemonic } from '../utils/secureStorage';
import { storage } from '../utils/storage';
import { SecureBox } from '../utils/memoryGuard';
import BrandLogo from './components/BrandLogo';
import * as bip39 from 'bip39';

const BIP39_WORDLIST: string[] = (bip39 as any)?.wordlists?.english ?? [];
const WORD_COUNT_OPTIONS = [12, 15, 18, 21, 24] as const;

function isValidBip39Word(w: string): boolean {
  return BIP39_WORDLIST.includes(w.toLowerCase());
}

export default function Restore({ onReady, onCancel }: { onReady: (payload: { mnemonic: string, passphrase?: string }) => void, onCancel: () => void }) {
  const [wordCount, setWordCount] = useState<12 | 15 | 18 | 21 | 24>(12);
  const [words, setWords] = useState<string[]>(() => Array(12).fill(''));
  const [passphrase, setPassphrase] = useState('');
  const [network, setNetwork] = useState<'mainnet' | 'testnet'>('mainnet');
  const [derivation, setDerivation] = useState<'bip86'>('bip86');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteBuf, setPasteBuf] = useState('');
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // SecureBox for mnemonic — defense-in-depth XOR masking
  const mnemonicBoxRef = useRef<SecureBox | null>(null);

  // Wipe mnemonic on unmount
  useEffect(() => {
    return () => {
      mnemonicBoxRef.current?.wipe();
      mnemonicBoxRef.current = null;
    };
  }, []);

  // Resize words array when word count changes
  useEffect(() => {
    setWords(prev => {
      const next = Array(wordCount).fill('');
      for (let i = 0; i < Math.min(prev.length, wordCount); i++) next[i] = prev[i];
      return next;
    });
  }, [wordCount]);

  // Per-word validation
  const wordErrors = useMemo(() => {
    return words.map(w => {
      if (!w.trim()) return null; // empty = not filled yet
      return isValidBip39Word(w.trim()) ? null : 'Not a BIP39 word';
    });
  }, [words]);

  // Suggestions for current word
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null);
  const suggestions = useMemo(() => {
    if (focusedIdx === null) return [];
    const w = words[focusedIdx]?.toLowerCase().trim();
    if (!w || w.length < 2) return [];
    return BIP39_WORDLIST.filter(bw => bw.startsWith(w)).slice(0, 5);
  }, [focusedIdx, words]);

  const setWord = useCallback((idx: number, val: string) => {
    setWords(prev => {
      const next = [...prev];
      next[idx] = val.toLowerCase().replace(/[^a-z]/g, '');
      return next;
    });
  }, []);

  const applySuggestion = useCallback((idx: number, word: string) => {
    setWord(idx, word);
    // Auto-advance to next empty word
    const nextEmpty = words.findIndex((w, i) => i > idx && !w.trim());
    const nextIdx = nextEmpty >= 0 ? nextEmpty : Math.min(idx + 1, wordCount - 1);
    setTimeout(() => inputRefs.current[nextIdx]?.focus(), 0);
  }, [setWord, words, wordCount]);

  // Handle paste: split pasted text into individual word slots
  const handlePaste = useCallback((e: React.ClipboardEvent, _idx: number) => {
    const text = e.clipboardData.getData('text').trim();
    // Detect multi-word paste (numbered format like "1.word1 2.word2" or space-separated)
    const cleaned = text.replace(/\d+\.\s*/g, ' ').replace(/,/g, ' ');
    const pastedWords = cleaned.split(/\s+/).filter(Boolean);
    if (pastedWords.length > 1) {
      e.preventDefault();
      // Auto-detect word count if pasting a full mnemonic
      if (WORD_COUNT_OPTIONS.includes(pastedWords.length as any)) {
        setWordCount(pastedWords.length as any);
      }
      setWords(prev => {
        const next = Array(Math.max(prev.length, pastedWords.length)).fill('');
        for (let i = 0; i < pastedWords.length; i++) {
          next[i] = pastedWords[i].toLowerCase().replace(/[^a-z]/g, '');
        }
        return next;
      });
    }
  }, []);

  // Handle paste-mode textarea
  const applyPasteBuf = useCallback(() => {
    const cleaned = pasteBuf.replace(/\d+\.\s*/g, ' ').replace(/,/g, ' ');
    const pastedWords = cleaned.split(/\s+/).filter(Boolean);
    if (pastedWords.length >= 12 && WORD_COUNT_OPTIONS.includes(pastedWords.length as any)) {
      setWordCount(pastedWords.length as any);
    }
    const next = Array(Math.max(wordCount, pastedWords.length)).fill('');
    for (let i = 0; i < pastedWords.length; i++) {
      next[i] = pastedWords[i].toLowerCase().replace(/[^a-z]/g, '');
    }
    setWords(next);
    setPasteMode(false);
    setPasteBuf('');
  }, [pasteBuf, wordCount]);

  const mnemonic = words.map(w => w.trim()).join(' ');
  const filledCount = words.filter(w => w.trim()).length;
  const invalidWords = wordErrors.filter(e => e !== null);
  const allFilled = filledCount === wordCount;
  const allValid = allFilled && invalidWords.length === 0;

  async function handleRestore() {
    setError(null);
    if (!allFilled) {
      setError(`Please fill in all ${wordCount} words.`);
      return;
    }
    if (invalidWords.length > 0) {
      const badIdxs = wordErrors.map((e, i) => e ? i + 1 : null).filter(Boolean);
      setError(`Invalid BIP39 word(s) at position(s): ${badIdxs.join(', ')}`);
      return;
    }
    // Validate checksum
    if (!bip39.validateMnemonic(mnemonic)) {
      setError('Mnemonic checksum is invalid. Please verify the words and their order.');
      return;
    }
    if (password.length < 8) {
      setError('Use at least 8 characters for the password.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      const m = mnemonic;
      mnemonicBoxRef.current?.wipe();
      mnemonicBoxRef.current = SecureBox.from(m);
      const bundle = await encryptMnemonic(m, password);
      await storage.set('vault', bundle);
      if (passphrase) {
        const pbundle = await encryptMnemonic(passphrase, password);
        await storage.set('vault_passphrase', pbundle);
      } else {
        await storage.remove('vault_passphrase');
      }
      await storage.set('settings', { network, derivation });
      onReady({ mnemonic: m, passphrase: passphrase || undefined });
    } catch (e: any) {
      setError('Failed to restore wallet.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="brand" style={{ marginBottom: 12 }}>
        <BrandLogo size={24} />
        <div>
          <h2>Restore Wallet</h2>
          <div className="subtitle">Enter your recovery phrase word by word</div>
        </div>
      </div>

      {/* Word count selector + paste toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ display: 'flex', gap: 4 }}>
          {WORD_COUNT_OPTIONS.map(n => (
            <button
              key={n}
              onClick={() => setWordCount(n)}
              style={{
                padding: '4px 8px',
                fontSize: 11,
                fontWeight: wordCount === n ? 700 : 400,
                borderRadius: 6,
                border: wordCount === n ? '1px solid var(--accent)' : '1px solid var(--border)',
                background: wordCount === n ? 'var(--accent-glow)' : 'transparent',
                color: wordCount === n ? 'var(--accent)' : 'var(--muted)',
                cursor: 'pointer',
              }}
            >
              {n}
            </button>
          ))}
        </div>
        <button
          className="btn-secondary"
          style={{ fontSize: 11, padding: '4px 10px' }}
          onClick={() => setPasteMode(!pasteMode)}
        >
          {pasteMode ? 'Word-by-word' : 'Paste all'}
        </button>
      </div>

      {/* Paste mode: textarea */}
      {pasteMode ? (
        <div>
          <textarea
            placeholder="Paste your entire mnemonic phrase here (space-separated or numbered)"
            rows={3}
            style={{
              width: '100%',
              background: 'var(--bg)',
              color: 'var(--text)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              padding: '10px 12px',
              fontSize: 13,
              fontFamily: 'monospace',
            }}
            value={pasteBuf}
            onChange={(e) => setPasteBuf(e.target.value)}
            autoFocus
          />
          <button
            onClick={applyPasteBuf}
            disabled={!pasteBuf.trim()}
            style={{ marginTop: 8, width: '100%', fontSize: 13 }}
          >
            Import Words
          </button>
        </div>
      ) : (
        /* Word-by-word grid */
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 6,
          maxHeight: 240,
          overflowY: 'auto',
          padding: '2px 0',
        }}>
          {words.slice(0, wordCount).map((w, idx) => {
            const hasError = wordErrors[idx] !== null;
            const isFilled = w.trim().length > 0;
            const isValid = isFilled && !hasError;
            return (
              <div key={idx} style={{ position: 'relative' }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  border: `1px solid ${hasError ? 'var(--err)' : isValid ? 'var(--ok)' : 'var(--border)'}`,
                  borderRadius: 8,
                  background: 'var(--bg)',
                  overflow: 'hidden',
                  transition: 'border-color 0.15s',
                }}>
                  <span style={{
                    fontSize: 10,
                    color: 'var(--muted)',
                    padding: '0 0 0 6px',
                    minWidth: 20,
                    textAlign: 'right',
                    userSelect: 'none',
                    fontWeight: 600,
                  }}>
                    {idx + 1}
                  </span>
                  <input
                    ref={el => { inputRefs.current[idx] = el; }}
                    type="text"
                    value={w}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setWord(idx, e.target.value)}
                    onFocus={() => setFocusedIdx(idx)}
                    onBlur={() => setTimeout(() => setFocusedIdx(null), 150)}
                    onPaste={(e) => handlePaste(e, idx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Tab' || e.key === 'Enter') {
                        // Accept top suggestion on Tab/Enter if showing
                        if (suggestions.length > 0 && focusedIdx === idx && w.trim() && !isValidBip39Word(w.trim())) {
                          e.preventDefault();
                          applySuggestion(idx, suggestions[0]);
                        }
                      }
                    }}
                    style={{
                      flex: 1,
                      border: 'none',
                      outline: 'none',
                      background: 'transparent',
                      color: hasError ? 'var(--err)' : 'var(--text)',
                      fontSize: 12,
                      fontFamily: 'monospace',
                      padding: '7px 6px',
                      minWidth: 0,
                    }}
                    placeholder={`word ${idx + 1}`}
                  />
                </div>
                {/* Error indicator */}
                {hasError && (
                  <div style={{ fontSize: 9, color: 'var(--err)', marginTop: 1, paddingLeft: 6 }}>
                    Not in BIP39
                  </div>
                )}
                {/* Suggestions dropdown */}
                {focusedIdx === idx && suggestions.length > 0 && !isValid && (
                  <div style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    right: 0,
                    zIndex: 10,
                    background: 'var(--bg-elev)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    overflow: 'hidden',
                    boxShadow: 'var(--shadow)',
                    marginTop: 2,
                  }}>
                    {suggestions.map((s, si) => (
                      <div
                        key={s}
                        onMouseDown={(e) => { e.preventDefault(); applySuggestion(idx, s); }}
                        style={{
                          padding: '5px 8px',
                          fontSize: 11,
                          fontFamily: 'monospace',
                          cursor: 'pointer',
                          background: si === 0 ? 'var(--accent-glow)' : 'transparent',
                          color: si === 0 ? 'var(--accent)' : 'var(--text)',
                        }}
                      >
                        {s}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Progress indicator */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, fontSize: 11 }}>
        <span style={{ color: 'var(--muted)' }}>
          {filledCount}/{wordCount} words
          {invalidWords.length > 0 && <span style={{ color: 'var(--err)', marginLeft: 6 }}>{invalidWords.length} invalid</span>}
        </span>
        {allValid && (
          <span style={{ color: 'var(--ok)', fontWeight: 600 }}>
            {bip39.validateMnemonic(mnemonic) ? 'Valid mnemonic' : 'Checksum invalid'}
          </span>
        )}
      </div>

      <div className="mt-12">
        <input type="text" placeholder="BIP39 passphrase (optional)" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
      </div>
      <div className="mt-12 row" style={{ gap: 8 }}>
        <select className="select" value={network} onChange={(e) => setNetwork(e.target.value as any)}>
          <option value="mainnet">Mainnet</option>
          <option value="testnet">Testnet</option>
        </select>
        <select className="select" value={derivation} onChange={(e) => setDerivation(e.target.value as any)}>
          <option value="bip86">BIP86 (Taproot)</option>
        </select>
      </div>
      <div className="mt-12">
        <input type="password" placeholder="Set password (min 8 chars)" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="mt-8">
        <input type="password" placeholder="Confirm password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button onClick={handleRestore} disabled={saving} style={{ flex: 1 }}>{saving ? 'Restoring…' : 'Restore Wallet'}</button>
        <button className="btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
      {error && <div style={{ color: 'var(--err)', marginTop: 8, padding: 10, background: 'rgba(231, 76, 60, 0.1)', borderRadius: 8, fontSize: 13 }}>{error}</div>}
    </div>
  );
}
