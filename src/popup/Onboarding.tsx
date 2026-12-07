import React, { useEffect, useMemo, useRef, useState } from 'react';
import { encryptMnemonic } from '../utils/secureStorage';
import { storage } from '../utils/storage';
import { generateMnemonic } from '../utils/bitcoin';
import { SecureBox } from '../utils/memoryGuard';
import BrandLogo from './components/BrandLogo';
import { normalizeVanityFragment, startVanityMnemonicSearch, VanityMinerMessage } from './utils/vanityMiner';

const BECH32_FRAGMENT_RE = /^[qpzry9x8gf2tvdw0s3jn54khce6mua7l]*$/;
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_CHARSET_SET = new Set(BECH32_CHARSET.split(''));

/** Return the set of characters in `input` that are NOT valid Bech32 */
function findInvalidBech32Chars(input: string): string[] {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return [];
  return Array.from(new Set(raw.split('').filter(c => !BECH32_CHARSET_SET.has(c)))).sort();
}

/** Rough expected-attempts estimate for a vanity pattern */
function estimateVanityDifficulty(prefix: string, suffix: string): { attempts: number; label: string; warn: 'none' | 'moderate' | 'hard' | 'extreme' } {
  const totalChars = (prefix?.length || 0) + (suffix?.length || 0);
  if (totalChars === 0) return { attempts: 0, label: '', warn: 'none' };
  const attempts = Math.pow(32, totalChars);
  let label = `~${attempts.toLocaleString()} expected attempts`;
  let warn: 'none' | 'moderate' | 'hard' | 'extreme' = 'none';
  if (totalChars >= 6) { warn = 'extreme'; label += ' — this could take hours or days'; }
  else if (totalChars >= 4) { warn = 'hard'; label += ' — this may take a while'; }
  else if (totalChars >= 3) { warn = 'moderate'; }
  return { attempts, label, warn };
}

/** Compute password strength 0-4 */
function getPasswordStrength(pw: string): { score: number; label: string; color: string; cssClass: string } {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  score = Math.min(score, 4);
  const labels = ['Very Weak', 'Weak', 'Fair', 'Strong', 'Very Strong'];
  const colors = ['var(--err)', '#e67e22', 'var(--warn)', 'var(--ok)', '#27ae60'];
  const cssClasses = ['pw-err', 'pw-warn-orange', 'pw-warn', 'pw-ok', 'pw-ok-strong'];
  return { score, label: labels[score], color: colors[score], cssClass: cssClasses[score] };
}

/** Pick N random unique indices from a mnemonic for a verification quiz */
function pickQuizIndices(wordCount: number, quizCount: number = 3): number[] {
  const indices: number[] = [];
  while (indices.length < quizCount) {
    const idx = Math.floor(Math.random() * wordCount);
    if (!indices.includes(idx)) indices.push(idx);
  }
  return indices.sort((a, b) => a - b);
}

export default function Onboarding({ onReady, onCancel }: { onReady: (payload: { mnemonic: string, passphrase?: string }) => void; onCancel?: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mnemonic, setMnemonic] = useState<string>('');
  const [passphrase, setPassphrase] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [hasRevealed, setHasRevealed] = useState(false);
  const [ack, setAck] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ref to allow explicit overwrite of mnemonic string in memory
  const mnemonicRef = useRef<string>('');
  // SecureBox wraps the mnemonic with XOR masking for defense-in-depth
  const mnemonicBoxRef = useRef<SecureBox | null>(null);
  const setMnemonicSecure = (m: string) => {
    mnemonicRef.current = m;
    mnemonicBoxRef.current?.wipe();
    mnemonicBoxRef.current = m ? SecureBox.from(m) : null;
    setMnemonic(m);
  };

  // Vanity-specific inline error (shown near vanity inputs, not at page bottom)
  const [vanityError, setVanityError] = useState<string | null>(null);

  // Vanity mining state (optional)
  const [useVanity, setUseVanity] = useState(false);
  const [vanityPrefix, setVanityPrefix] = useState('');
  const [vanitySuffix, setVanitySuffix] = useState('');
  const [vanityWordCount, setVanityWordCount] = useState<12 | 24>(12);
  const [vanityMining, setVanityMining] = useState(false);
  const [vanityAddress, setVanityAddress] = useState('');
  const [vanityTotalAttempts, setVanityTotalAttempts] = useState(0);
  const [vanityAttemptsPerSec, setVanityAttemptsPerSec] = useState(0);

  const vanityStopRef = useRef<null | (() => void)>(null);
  const vanityRunIdRef = useRef<number | null>(null);
  const vanityLastProgressAtRef = useRef<number>(0);
  const vanityLastTotalAttemptsRef = useRef<number>(0);

  // Derived: real-time vanity input validation
  const prefixNorm = normalizeVanityFragment(vanityPrefix);
  const suffixNorm = normalizeVanityFragment(vanitySuffix);
  const prefixBadChars = findInvalidBech32Chars(prefixNorm);
  const suffixBadChars = findInvalidBech32Chars(suffixNorm);
  const hasBadChars = prefixBadChars.length > 0 || suffixBadChars.length > 0;
  const vanityDifficulty = estimateVanityDifficulty(prefixNorm, suffixNorm);

  // Mnemonic verification quiz state
  const [verificationStep, setVerificationStep] = useState(false);
  const [quizIndices, setQuizIndices] = useState<number[]>([]);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, string>>({});
  const [quizError, setQuizError] = useState<string | null>(null);

  const passwordStrength = useMemo(() => getPasswordStrength(password), [password]);

  /** Securely wipe the mnemonic from memory (best-effort) */
  const wipeMnemonic = () => {
    // Overwrite the ref string; JS strings are immutable but this drops the live reference.
    mnemonicRef.current = '0'.repeat(mnemonicRef.current.length);
    mnemonicRef.current = '';
    // Wipe SecureBox (zeros the XOR-masked buffers)
    mnemonicBoxRef.current?.wipe();
    mnemonicBoxRef.current = null;
    setMnemonic('');
  };

  const stopVanityMining = () => {
    try {
      vanityStopRef.current?.();
    } finally {
      vanityStopRef.current = null;
      vanityRunIdRef.current = null;
      setVanityMining(false);
    }
  };

  useEffect(() => {
    // Cleanup on unmount — also wipe mnemonic
    return () => {
      stopVanityMining();
      wipeMnemonic();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!useVanity && vanityMining) stopVanityMining();
    setVanityError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useVanity]);

  const handleCreate = () => {
    setError(null);
    setVanityError(null);
    setQuizError(null);
    setAck(false);
    setHasRevealed(false);
    setVerificationStep(false);
    setQuizIndices([]);
    setQuizAnswers({});

    // Reset any previous vanity run state
    setVanityAddress('');
    setVanityTotalAttempts(0);
    setVanityAttemptsPerSec(0);

    if (!useVanity) {
      const m = generateMnemonic();
      setMnemonicSecure(m);
      setRevealed(false);
      return;
    }

    const prefix = normalizeVanityFragment(vanityPrefix);
    const suffix = normalizeVanityFragment(vanitySuffix);
    if (!prefix && !suffix) {
      setError('Enter a vanity prefix or suffix (after “bc1p”).');
      return;
    }
    if (prefix.length > 12 || suffix.length > 12) {
      setError('Vanity prefix/suffix too long (max 12 chars).');
      return;
    }
    if (!BECH32_FRAGMENT_RE.test(prefix) || !BECH32_FRAGMENT_RE.test(suffix)) {
      setError('Vanity patterns must use Bech32 characters: qpzry9x8gf2tvdw0s3jn54khce6mua7l');
      return;
    }

    stopVanityMining();
    setVanityMining(true);
    vanityLastProgressAtRef.current = performance.now();
    vanityLastTotalAttemptsRef.current = 0;

    let started;
    try {
      started = startVanityMnemonicSearch(
        {
          hrp: 'bc',
          prefix,
          suffix,
          wordCount: vanityWordCount,
          passphrase,
        },
        (msg: VanityMinerMessage) => {
          const runId = vanityRunIdRef.current;
          if (typeof msg?.runId === 'number' && runId !== null && msg.runId !== runId) return;

          if (msg.type === 'progress') {
            const now = performance.now();
            const dt = Math.max(1, now - vanityLastProgressAtRef.current);
            const delta = Math.max(0, msg.totalAttempts - vanityLastTotalAttemptsRef.current);
            vanityLastProgressAtRef.current = now;
            vanityLastTotalAttemptsRef.current = msg.totalAttempts;
            setVanityTotalAttempts(msg.totalAttempts);
            setVanityAttemptsPerSec(Math.round((delta / dt) * 1000));
            return;
          }

          if (msg.type === 'found') {
            stopVanityMining();
            setVanityAddress(msg.address);
            setMnemonicSecure(String(msg.secret || ''));
            setRevealed(false);
            return;
          }

          if (msg.type === 'error') {
            stopVanityMining();
            setError(msg.error || 'Vanity generation failed.');
            return;
          }
        }
      );
    } catch (e: any) {
      stopVanityMining();
      setError(String(e?.message || e || 'Vanity generation failed.'));
      return;
    }

    vanityRunIdRef.current = started.runId;
    vanityStopRef.current = started.stop;
  };

  const handleStartVerification = () => {
    const words = mnemonic.split(' ');
    const indices = pickQuizIndices(words.length, 3);
    setQuizIndices(indices);
    setQuizAnswers({});
    setQuizError(null);
    setVerificationStep(true);
  };

  const handleVerifyQuiz = () => {
    const words = mnemonic.split(' ');
    for (const idx of quizIndices) {
      if ((quizAnswers[idx] || '').trim().toLowerCase() !== words[idx].toLowerCase()) {
        setQuizError(`Word #${idx + 1} is incorrect. Please check your backup and try again.`);
        return;
      }
    }
    setQuizError(null);
    setVerificationStep(false);
    setAck(true);
  };

  const handleSave = async () => {
    setError(null);
    if (!mnemonic) {
      setError('Generate your mnemonic first.');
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
    if (!ack) {
      setError('Please verify your mnemonic backup first.');
      return;
    }
    setSaving(true);
    try {
      const bundle = await encryptMnemonic(mnemonic, password);
      await storage.set('vault', bundle);
      if (passphrase) {
        const pbundle = await encryptMnemonic(passphrase, password);
        await storage.set('vault_passphrase', pbundle);
      } else {
        await storage.remove('vault_passphrase');
      }
      await storage.set('settings', { network: 'mainnet', derivation: 'bip86' });
      onReady({ mnemonic, passphrase: passphrase || undefined });
    } catch (e: any) {
      setError('Failed to save vault.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="brand" style={{ marginBottom: 12 }}>
        <BrandLogo size={24} />
        <div>
          <h2>Create New Wallet</h2>
          <div className="subtitle">Generate a secure mnemonic phrase</div>
        </div>
      </div>
      {!mnemonic ? (
        <div>
          <div className="card" style={{ padding: 12, marginBottom: 12, background: 'rgba(255, 122, 24, 0.1)', border: '1px solid rgba(255, 122, 24, 0.3)' }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Secure Your Wallet</div>
            <div style={{ fontSize: 13, opacity: 0.9 }}>
              You'll receive a {useVanity ? `${vanityWordCount}` : '12'}-word mnemonic phrase. Write it down and store it safely — it's the only way to recover your wallet.
            </div>
          </div>

          {/* ── Vanity address card — ABOVE the action button ── */}
          <div className="card" style={{ padding: 12, marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ fontWeight: 600, marginBottom: 2 }}>Vanity address <span style={{ opacity: 0.6, fontWeight: 400 }}>(optional)</span></div>
                <div style={{ fontSize: 12, opacity: 0.85 }}>Brute-forces a seed phrase whose Taproot address starts or ends with your pattern.</div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, whiteSpace: 'nowrap' }}>
                <input
                  type="checkbox"
                  checked={useVanity}
                  onChange={(e) => setUseVanity(e.target.checked)}
                  disabled={vanityMining}
                />
                Enable
              </label>
            </div>

            {useVanity && (
              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {/* Pattern inputs with inline real-time validation */}
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <div style={{ fontSize: 13, opacity: 0.7, fontFamily: 'monospace', minWidth: 42, fontWeight: 600, paddingTop: 10 }}>bc1p</div>
                  <div style={{ flex: 1 }}>
                    <input
                      type="text"
                      placeholder="prefix (e.g. cow)"
                      value={vanityPrefix}
                      onChange={(e) => { setVanityPrefix(e.target.value); setVanityError(null); }}
                      disabled={vanityMining}
                      style={{
                        width: '100%',
                        ...(prefixBadChars.length > 0 ? { borderColor: 'var(--err)', boxShadow: '0 0 0 2px rgba(231,76,60,0.15)' } : {})
                      }}
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="off"
                    />
                    {prefixBadChars.length > 0 && (
                      <div style={{ fontSize: 11, color: 'var(--err)', marginTop: 4 }}>
                        Invalid: {prefixBadChars.map(c => '"' + c + '"').join(', ')}
                      </div>
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <input
                      type="text"
                      placeholder="suffix (optional)"
                      value={vanitySuffix}
                      onChange={(e) => { setVanitySuffix(e.target.value); setVanityError(null); }}
                      disabled={vanityMining}
                      style={{
                        width: '100%',
                        ...(suffixBadChars.length > 0 ? { borderColor: 'var(--err)', boxShadow: '0 0 0 2px rgba(231,76,60,0.15)' } : {})
                      }}
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="off"
                    />
                    {suffixBadChars.length > 0 && (
                      <div style={{ fontSize: 11, color: 'var(--err)', marginTop: 4 }}>
                        Invalid: {suffixBadChars.map(c => '"' + c + '"').join(', ')}
                      </div>
                    )}
                  </div>
                </div>

                {/* Bech32 allowed-characters tooltip — always visible when vanity is open */}
                <div style={{
                  fontSize: 11,
                  padding: '6px 10px',
                  borderRadius: 6,
                  background: hasBadChars ? 'rgba(231,76,60,0.08)' : 'rgba(255,255,255,0.04)',
                  border: hasBadChars ? '1px solid rgba(231,76,60,0.25)' : '1px solid rgba(255,255,255,0.06)',
                  color: hasBadChars ? 'var(--err)' : 'var(--muted)',
                  transition: 'background 0.2s, border-color 0.2s',
                }}>
                  <span style={{ fontWeight: 600 }}>Allowed characters (Bech32):</span>{' '}
                  <span style={{ fontFamily: 'monospace', letterSpacing: '0.5px' }}>{BECH32_CHARSET}</span>
                  <br />
                  <span style={{ opacity: 0.8 }}>Letters <strong>b</strong>, <strong>i</strong>, <strong>o</strong>, and <strong>1</strong> are <em>not</em> part of Bech32.</span>
                </div>

                {/* Seed phrase length selector */}
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ fontSize: 12, opacity: 0.85 }}>Seed phrase length</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className={vanityWordCount === 12 ? '' : 'btn-secondary'}
                      onClick={() => setVanityWordCount(12)}
                      disabled={vanityMining}
                      style={{ padding: '6px 10px', fontSize: 12 }}
                    >
                      12 words
                    </button>
                    <button
                      type="button"
                      className={vanityWordCount === 24 ? '' : 'btn-secondary'}
                      onClick={() => setVanityWordCount(24)}
                      disabled={vanityMining}
                      style={{ padding: '6px 10px', fontSize: 12 }}
                    >
                      24 words
                    </button>
                  </div>
                </div>

                {/* Difficulty estimate — color-coded */}
                {(prefixNorm || suffixNorm) && !hasBadChars && (
                  <div style={{
                    fontSize: 12,
                    padding: '6px 10px',
                    borderRadius: 6,
                    background:
                      vanityDifficulty.warn === 'extreme' ? 'rgba(231,76,60,0.08)' :
                      vanityDifficulty.warn === 'hard' ? 'rgba(241,196,15,0.08)' :
                      'rgba(255,255,255,0.04)',
                    border:
                      vanityDifficulty.warn === 'extreme' ? '1px solid rgba(231,76,60,0.25)' :
                      vanityDifficulty.warn === 'hard' ? '1px solid rgba(241,196,15,0.25)' :
                      '1px solid rgba(255,255,255,0.06)',
                    color:
                      vanityDifficulty.warn === 'extreme' ? 'var(--err)' :
                      vanityDifficulty.warn === 'hard' ? 'var(--warn)' :
                      'var(--muted)',
                  }}>
                    {vanityDifficulty.warn === 'extreme' && '⚠️ '}
                    {vanityDifficulty.warn === 'hard' && '⏳ '}
                    {vanityDifficulty.label}
                  </div>
                )}

                {/* Inline vanity error */}
                {vanityError && (
                  <div style={{ color: 'var(--err)', padding: 10, background: 'rgba(231, 76, 60, 0.1)', borderRadius: 8, fontSize: 12 }}>
                    {vanityError}
                  </div>
                )}

                {/* Live mining progress */}
                {vanityMining && (
                  <div style={{ padding: 10, borderRadius: 8, background: 'rgba(0,0,0,0.25)', fontSize: 12 }}>
                    <div style={{ fontWeight: 600, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: 'var(--accent)', animation: 'pulse 1.2s infinite' }} />
                      Searching…
                    </div>
                    <div style={{ opacity: 0.85 }}>Attempts: {vanityTotalAttempts.toLocaleString()} • Rate: {vanityAttemptsPerSec.toLocaleString()}/s</div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Action buttons ── */}
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={handleCreate} disabled={vanityMining || (useVanity && hasBadChars)} style={{ flex: 1 }}>
              {useVanity ? (vanityMining ? 'Searching…' : 'Start Vanity Search') : 'Generate Mnemonic'}
            </button>
            {vanityMining && (
              <button className="btn-secondary" onClick={stopVanityMining}>Stop</button>
            )}
            {onCancel && <button className="btn-secondary" onClick={onCancel}>{vanityMining ? 'Exit' : 'Cancel'}</button>}
          </div>
        </div>
      ) : verificationStep ? (
        /* Mnemonic verification quiz */
        <div>
          <div className="card" style={{ padding: 12, marginBottom: 12 }}>
            <div style={{ fontWeight: 600, marginBottom: 8 }}>Verify Your Backup</div>
            <div style={{ fontSize: 13, opacity: 0.85, marginBottom: 12 }}>
              Enter the correct word for each position to confirm you've saved your mnemonic.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {quizIndices.map((idx) => (
                <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ 
                    minWidth: 36, 
                    textAlign: 'center', 
                    fontWeight: 600, 
                    fontSize: 14,
                    background: 'rgba(255, 122, 24, 0.2)',
                    borderRadius: 6,
                    padding: '4px 0'
                  }}>
                    #{idx + 1}
                  </div>
                  <input
                    type="text"
                    placeholder={`Word #${idx + 1}`}
                    value={quizAnswers[idx] || ''}
                    onChange={(e) => setQuizAnswers(prev => ({ ...prev, [idx]: e.target.value }))}
                    autoComplete="off"
                    style={{ flex: 1 }}
                  />
                </div>
              ))}
            </div>
          </div>
          {quizError && (
            <div style={{ color: 'var(--err)', padding: 10, background: 'rgba(231, 76, 60, 0.1)', borderRadius: 8, fontSize: 13, marginBottom: 8 }}>
              {quizError}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn-secondary" onClick={() => setVerificationStep(false)} style={{ flex: 1 }}>
              Back
            </button>
            <button
              onClick={handleVerifyQuiz}
              disabled={quizIndices.some(idx => !(quizAnswers[idx] || '').trim())}
              style={{ flex: 1 }}
            >
              Verify
            </button>
          </div>
        </div>
      ) : (
        <div>
          {/* Step indicator */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
            {[
              { n: 1, label: 'Reveal', done: hasRevealed },
              { n: 2, label: 'Write down', done: hasRevealed },
              { n: 3, label: 'Verify', done: ack },
            ].map(step => (
              <div key={step.n} style={{
                flex: 1, textAlign: 'center', padding: '6px 0', borderRadius: 6, fontSize: 11, fontWeight: 600,
                background: step.done ? 'rgba(46,204,113,0.12)' : 'rgba(255,255,255,0.04)',
                border: step.done ? '1px solid rgba(46,204,113,0.3)' : '1px solid rgba(255,255,255,0.06)',
                color: step.done ? '#2ecc71' : 'var(--muted)',
                transition: 'all 0.2s',
              }}>
                {step.done ? '✓' : step.n}. {step.label}
              </div>
            ))}
          </div>

          <div className="card" style={{ padding: 12, marginBottom: 12 }}>
            <div className="subtitle" style={{ marginBottom: 8 }}>Your Mnemonic Phrase</div>
            {vanityAddress && (
              <div style={{ fontSize: 12, opacity: 0.85, marginBottom: 8 }}>
                Vanity address: <span className="mono" style={{ fontSize: 12 }}>{vanityAddress}</span>
              </div>
            )}

            {/* Security warning — shown until user has revealed */}
            {!hasRevealed && (
              <div style={{
                padding: 10, marginBottom: 10, borderRadius: 8, fontSize: 12,
                background: 'rgba(255, 122, 24, 0.08)', border: '1px solid rgba(255, 122, 24, 0.25)',
              }}>
                🔒 Your phrase is hidden for security. Tap <strong>Reveal</strong> below, then write it down on paper. <em>Never share it or store it digitally.</em>
              </div>
            )}

            <div className="mono" style={{ 
              fontSize: 13, 
              padding: 12, 
              background: 'rgba(0,0,0,0.3)', 
              borderRadius: 8, 
              wordBreak: 'break-word',
              lineHeight: 1.6,
              userSelect: revealed ? 'text' : 'none',
              position: 'relative',
            }}>
              {revealed ? (
                /* Numbered word grid for easier copying */
                <span>
                  {mnemonic.split(' ').map((word, i) => (
                    <span key={i} style={{ display: 'inline-block', marginRight: 6, marginBottom: 4 }}>
                      <span style={{ fontSize: 10, opacity: 0.5 }}>{i + 1}.</span>{word}
                    </span>
                  ))}
                </span>
              ) : (
                <span style={{ filter: 'blur(6px)', pointerEvents: 'none', display: 'block' }}>
                  {mnemonic.split(' ').map((_, i) => (
                    <span key={i} style={{ display: 'inline-block', marginRight: 6, marginBottom: 4 }}>••••</span>
                  ))}
                </span>
              )}
            </div>
            <button 
              className="btn-secondary" 
              onClick={() => { setRevealed(!revealed); if (!revealed) setHasRevealed(true); }}
              style={{ marginTop: 10, width: '100%' }}
            >
              {revealed ? '🙈 Hide Mnemonic' : '👁 Reveal Mnemonic'}
            </button>
            <button
              className="btn-secondary"
              onClick={() => {
                if (!window.confirm('Discard this mnemonic and start over?')) return;
                stopVanityMining();
                wipeMnemonic();
                setRevealed(false);
                setHasRevealed(false);
                setAck(false);
                setVerificationStep(false);
                setQuizIndices([]);
                setQuizAnswers({});
                setQuizError(null);
                setVanityError(null);
                setVanityAddress('');
              }}
              style={{ marginTop: 8, width: '100%' }}
            >
              Start Over
            </button>
          </div>
          {!ack ? (
            <div>
              <button
                onClick={handleStartVerification}
                disabled={!hasRevealed}
                style={{ width: '100%', marginBottom: 4 }}
              >
                Verify Backup
              </button>
              {!hasRevealed && (
                <div style={{ fontSize: 11, opacity: 0.65, textAlign: 'center', marginBottom: 8 }}>
                  Reveal and write down your phrase before verifying.
                </div>
              )}
            </div>
          ) : (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12,
              padding: 10, background: 'rgba(46, 204, 113, 0.1)', borderRadius: 8,
              border: '1px solid rgba(46, 204, 113, 0.3)'
            }}>
              <span style={{ fontSize: 16 }}>✅</span>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#2ecc71' }}>Mnemonic verified — you're ready to save!</span>
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        <input
          type="text"
          placeholder="BIP39 passphrase (optional)"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          disabled={useVanity && (vanityMining || !!mnemonic)}
        />
        {useVanity && (
          <div style={{ fontSize: 11, opacity: 0.75, marginTop: 6 }}>
            {vanityMining || mnemonic
              ? 'Passphrase is locked — it was included in the vanity search and changing it would produce a different address.'
              : 'Set your passphrase before starting the vanity search. It will be locked once mining begins.'}
          </div>
        )}
      </div>

      <div style={{ marginTop: 12 }}>
        <input
          type="password"
          placeholder="Set a password (min 8 chars)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {/* Password strength indicator */}
        {password.length > 0 && (
          <div style={{ marginTop: 6 }}>
            <div className="pw-strength-bar">
              {[0, 1, 2, 3].map(i => (
                <div
                  key={i}
                  className={`pw-strength-segment${i < passwordStrength.score ? ` ${passwordStrength.cssClass}` : ''}`}
                />
              ))}
            </div>
            <div style={{ fontSize: 11, color: passwordStrength.color, fontWeight: 600 }}>
              {passwordStrength.label}
            </div>
          </div>
        )}
      </div>
      <div style={{ marginTop: 12 }}>
        <input
          type="password"
          placeholder="Confirm password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button onClick={handleSave} disabled={!mnemonic || saving || !ack} style={{ flex: 1 }}>
          {saving ? 'Saving…' : 'Save and Continue'}
        </button>
        {onCancel && <button className="btn-secondary" onClick={onCancel}>Cancel</button>}
      </div>
      {error && <div style={{ color: 'var(--err)', marginTop: 8, padding: 10, background: 'rgba(231, 76, 60, 0.1)', borderRadius: 8, fontSize: 13 }}>{error}</div>}
    </div>
  );
}
