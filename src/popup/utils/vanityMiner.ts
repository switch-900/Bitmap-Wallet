import * as bip39 from 'bip39';
import workerSource from '../workers/vanityMiner.worker.js';

export type VanityNetworkHrp = 'bc' | 'tb';

export type VanitySearchOptions = {
  hrp?: VanityNetworkHrp;
  prefix?: string;
  suffix?: string;
  wordCount?: 12 | 24;
  passphrase?: string;
};

export type VanityMinerProgress = {
  type: 'progress';
  runId: number;
  attempts: number;
  totalAttempts: number;
};

export type VanityMinerFound = {
  type: 'found';
  runId: number;
  address: string;
  secret: string; // mnemonic or privkey hex
  secretLabel: string;
  totalAttempts: number;
};

export type VanityMinerError = {
  type: 'error';
  runId?: number;
  error: string;
};

export type VanityMinerStopped = {
  type: 'stopped';
  runId: number;
};

export type VanityMinerMessage = VanityMinerProgress | VanityMinerFound | VanityMinerError | VanityMinerStopped | { type: string; [k: string]: any };

export function normalizeVanityFragment(input: string): string {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return '';
  // Let users paste a full taproot prefix; keep only the bech32 data part.
  return raw.replace(/^bc1p/i, '').replace(/^tb1p/i, '');
}

export function createVanityMinerWorker(): Worker {
  const blob = new Blob([workerSource], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  const worker = new Worker(url, { type: 'module' });
  URL.revokeObjectURL(url);
  return worker;
}

export function startVanityMnemonicSearch(
  opts: VanitySearchOptions,
  onMessage: (msg: VanityMinerMessage) => void
): { runId: number; worker: Worker; stop: () => void } {
  const worker = createVanityMinerWorker();
  worker.onmessage = (ev: MessageEvent) => onMessage(ev.data as VanityMinerMessage);

  const runId = Math.floor(Date.now() + Math.random() * 1000);
  const hrp: VanityNetworkHrp = opts.hrp || 'bc';
  const prefix = normalizeVanityFragment(opts.prefix || '');
  const suffix = normalizeVanityFragment(opts.suffix || '');
  const wordCount: 12 | 24 = opts.wordCount === 24 ? 24 : 12;

  const wordlist = (bip39 as any)?.wordlists?.english;
  if (!Array.isArray(wordlist) || wordlist.length !== 2048) {
    worker.terminate();
    throw new Error('BIP39 English wordlist unavailable');
  }

  worker.postMessage({
    type: 'start',
    runId,
    hrp,
    prefix,
    suffix,
    outputKind: 'mnemonic',
    wordCount,
    wordlist,
    passphrase: opts.passphrase || '',
  });

  const stop = () => {
    try {
      worker.postMessage({ type: 'stop', runId });
    } catch {
      // ignore
    }
    try {
      worker.terminate();
    } catch {
      // ignore
    }
  };

  return { runId, worker, stop };
}
