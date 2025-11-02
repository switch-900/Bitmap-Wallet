// IndexedDB-backed cache for inscriptions and outpoint mappings
// Schema v1
// - store 'inscriptions': keyPath 'inscriptionId'
//      {
//        inscriptionId: string,
//        contentType?: string,
//        contentLength?: number,
//        textSnippet?: string,   // small text preview for UI/parse
//        bitmapInfo?: { kind: 'bitmap'|'parcel'|'none', bitmapNumber?: number, parcelNumber?: number, previewUrl?: string },
//        fetchedAt: number,
//        updatedAt: number,
//      }
// - store 'outpoints': keyPath 'outpoint' ("txid:vout")
//      { outpoint: string, txid: string, vout: number, inscriptionIds: string[], updatedAt: number }

export type AssetDb = IDBDatabase;

function openDb(): Promise<AssetDb> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('bitmapwallet-assets', 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('inscriptions')) {
        db.createObjectStore('inscriptions', { keyPath: 'inscriptionId' });
      }
      if (!db.objectStoreNames.contains('outpoints')) {
        db.createObjectStore('outpoints', { keyPath: 'outpoint' });
      }
      if (!db.objectStoreNames.contains('blobs')) {
        db.createObjectStore('blobs', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T extends 'readonly'|'readwrite'>(store: 'inscriptions'|'outpoints', mode: T) {
  const db = await openDb();
  const t = db.transaction(store, mode);
  const s = t.objectStore(store);
  return { db, t, s } as const;
}

export type InscriptionRecord = {
  inscriptionId: string;
  contentType?: string;
  contentLength?: number;
  textSnippet?: string;
  bitmapInfo?: { kind: 'bitmap'|'parcel'|'none'; bitmapNumber?: number; parcelNumber?: number; previewUrl?: string; validation?: { status: 'valid'|'invalid'|'unknown'; reason?: string } };
  thumbDataUrl?: string; // small preview for images
  sizeBytes?: number;
  transcodedFormat?: 'avif' | 'webp'; // when original (e.g., SVG) is transcoded for faster paint
  fetchedAt: number;
  updatedAt: number;
};

export type OutpointRecord = {
  outpoint: string;
  txid: string;
  vout: number;
  inscriptionIds: string[];
  updatedAt: number;
};

export async function getInscriptionFromDb(inscriptionId: string): Promise<InscriptionRecord | undefined> {
  const { t, s, db } = await tx('inscriptions', 'readonly');
  return new Promise((resolve, reject) => {
    const req = s.get(inscriptionId);
    req.onsuccess = () => { resolve(req.result as any); db.close(); };
    req.onerror = () => { reject(req.error); db.close(); };
  });
}

export async function saveInscriptionToDb(rec: InscriptionRecord): Promise<void> {
  const { t, s, db } = await tx('inscriptions', 'readwrite');
  await new Promise<void>((resolve, reject) => {
    const req = s.put(rec);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
  db.close();
}

export async function getOutpointFromDb(outpoint: string): Promise<OutpointRecord | undefined> {
  const { s, db } = await tx('outpoints', 'readonly');
  return new Promise((resolve, reject) => {
    const req = s.get(outpoint);
    req.onsuccess = () => { resolve(req.result as any); db.close(); };
    req.onerror = () => { reject(req.error); db.close(); };
  });
}

export async function saveOutpointToDb(rec: OutpointRecord): Promise<void> {
  const { s, db } = await tx('outpoints', 'readwrite');
  await new Promise<void>((resolve, reject) => {
    const req = s.put(rec);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
  db.close();
}

export async function removeOutpointFromDb(outpoint: string): Promise<void> {
  const { s, db } = await tx('outpoints', 'readwrite');
  await new Promise<void>((resolve, reject) => {
    const req = s.delete(outpoint);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
  db.close();
}

// Blob store (small content, e.g., small images)
export type BlobRecord = { id: string; contentType: string; sizeBytes: number; updatedAt: number; blob: Blob };

export async function getContentBlob(id: string): Promise<Blob | undefined> {
  const { db } = await openDb().then(db => ({ db }));
  const t = db.transaction('blobs', 'readonly');
  const s = t.objectStore('blobs');
  return new Promise((resolve, reject) => {
    const req = s.get(id);
    req.onsuccess = () => { const rec = req.result as BlobRecord | undefined; db.close(); resolve(rec?.blob); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

export async function saveContentBlob(id: string, contentType: string, blob: Blob): Promise<void> {
  const { db } = await openDb().then(db => ({ db }));
  const t = db.transaction('blobs', 'readwrite');
  const s = t.objectStore('blobs');
  const rec: BlobRecord = { id, contentType, sizeBytes: blob.size, updatedAt: Date.now(), blob };
  await new Promise<void>((resolve, reject) => {
    const req = s.put(rec);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
  db.close();
}

export async function deleteContentBlob(id: string): Promise<void> {
  const { db } = await openDb().then(db => ({ db }));
  const t = db.transaction('blobs', 'readwrite');
  const s = t.objectStore('blobs');
  await new Promise<void>((resolve, reject) => {
    const req = s.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
  db.close();
}

// Search inscriptions in IndexedDB by optional text snippet (case-insensitive substring)
// and/or MIME type prefix (e.g., 'image/', 'text/html'). Returns matching inscriptionIds.
export async function searchInscriptions(options: { query?: string; mimePrefix?: string; bitmapKind?: 'bitmap'|'parcel'; limit?: number } = {}): Promise<string[]> {
  const { query, mimePrefix, bitmapKind, limit = 500 } = options;
  const db = await openDb();
  const t = db.transaction('inscriptions', 'readonly');
  const s = t.objectStore('inscriptions');
  const all: InscriptionRecord[] = await new Promise((resolve, reject) => {
    const req = s.getAll();
    req.onsuccess = () => resolve((req.result || []) as any);
    req.onerror = () => reject(req.error);
  });
  db.close();
  const q = (query || '').trim().toLowerCase();
  const pref = (mimePrefix || '').toLowerCase();
  const out: string[] = [];
  for (const rec of all) {
    const ct = (rec.contentType || '').toLowerCase();
    const text = (rec.textSnippet || '').toLowerCase();
    if (pref && !ct.startsWith(pref)) continue;
    if (bitmapKind && (rec.bitmapInfo?.kind !== bitmapKind)) continue;
    if (q && !(rec.inscriptionId.toLowerCase().includes(q) || text.includes(q))) continue;
    out.push(rec.inscriptionId);
    if (out.length >= limit) break;
  }
  return out;
}

// Prime cache from current wallet UTXOs: remove stale outpoints and preload metadata where missing
/**
 * Prime cache from current wallet UTXOs.
 * - Removes stale outpoints
 * - Ensures inscription metadata (contentType/length, optional textSnippet) is stored
 * - Optionally persists small image blobs and a thumbnail for instant UI paint
 *
 * Notes on image priming:
 * - Size cap: maxInlineBytes defaults to 1MB. Larger images keep only headers; no blob saved.
 * - Thumbnails: generated only when a DOM is available (caller-controlled via generateThumb).
 * - Safety: If a blob already exists or headers indicate a size beyond the cap, priming is skipped.
 */
export async function primeAssetCacheForUtxos(
  utxos: Array<{ txid: string; vout: number }>,
  resolver: (outpoint: string) => Promise<string[]>,
  fetchHead: (inscriptionId: string) => Promise<{ contentType?: string; contentLength?: number }>,
  parseText?: (inscriptionId: string) => Promise<{ textSnippet?: string; bitmapInfo?: InscriptionRecord['bitmapInfo'] }>,
  options?: {
    primeImages?: boolean; // fetch and persist small image blobs during priming
    maxInlineBytes?: number; // default 1MB cap for inline cache
    fetchImageBlob?: (inscriptionId: string) => Promise<Blob | undefined>;
    generateThumb?: (blob: Blob) => Promise<string | undefined>; // DOM-only; best effort
  }
): Promise<void> {
  const currentSet = new Set(utxos.map(u => `${u.txid}:${u.vout}`));

  // Remove stale outpoints (best effort)
  try {
    const db = await openDb();
    const t = db.transaction('outpoints', 'readwrite');
    const s = t.objectStore('outpoints');
    const req = s.getAllKeys();
    const keys: string[] = await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as any);
      req.onerror = () => reject(req.error);
    });
    for (const k of keys) {
      if (!currentSet.has(k as any)) s.delete(k);
    }
    db.close();
  } catch {}

  // Prefetch per outpoint
  for (const u of utxos) {
    const outpoint = `${u.txid}:${u.vout}`;
    let outRec = await getOutpointFromDb(outpoint);
    if (!outRec || !Array.isArray(outRec.inscriptionIds)) {
      const ids = await resolver(outpoint);
      outRec = { outpoint, txid: u.txid, vout: u.vout, inscriptionIds: ids || [], updatedAt: Date.now() };
      await saveOutpointToDb(outRec);
    }
    for (const id of outRec.inscriptionIds) {
      let ins = await getInscriptionFromDb(id);
      if (!ins) {
        // Fetch content head to determine mime; optionally parse text further
        const head = await fetchHead(id).catch(() => ({ contentType: undefined as string|undefined, contentLength: undefined as number|undefined }));
        let textData: { textSnippet?: string; bitmapInfo?: InscriptionRecord['bitmapInfo'] } = {};
        if ((head?.contentType || '').startsWith('text/') && parseText) {
          textData = await parseText(id).catch(() => ({}));
        }
        ins = {
          inscriptionId: id,
          contentType: head?.contentType,
          contentLength: head?.contentLength,
          textSnippet: textData.textSnippet,
          bitmapInfo: textData.bitmapInfo,
          fetchedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await saveInscriptionToDb(ins);
      }

      // Optionally prime small image blobs and thumbnails
      try {
        const ct = ins?.contentType || '';
        if (options?.primeImages && ct.startsWith('image/')) {
          const maxBytes = options.maxInlineBytes ?? 1_000_000; // 1MB default size cap
          // If we already have a blob or thumb, skip
          const existingBlob = await getContentBlob(id).catch(() => undefined);
          if (!existingBlob && (ins?.contentLength ?? 0) > 0 && (ins!.contentLength as number) <= maxBytes && options.fetchImageBlob) {
            const blob = await options.fetchImageBlob(id).catch(() => undefined);
            if (blob && blob.size <= maxBytes) {
              await saveContentBlob(id, ct, blob);
              if (options.generateThumb) {
                try {
                  const thumb = await options.generateThumb(blob); // caller decides DOM availability
                  if (thumb) {
                    await saveInscriptionToDb({
                      inscriptionId: id,
                      contentType: ct,
                      contentLength: ins?.contentLength,
                      textSnippet: ins?.textSnippet,
                      bitmapInfo: ins?.bitmapInfo,
                      sizeBytes: blob.size,
                      thumbDataUrl: thumb,
                      fetchedAt: ins?.fetchedAt || Date.now(),
                      updatedAt: Date.now(),
                    });
                  }
                } catch {}
              }
            }
          }
        }
      } catch {}
    }
  }
}
