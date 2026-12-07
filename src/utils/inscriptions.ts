// Utilities for working with inscriptions and rendering content
// Lightweight caching to avoid redundant network calls

import { getInscriptionFromDb, saveInscriptionToDb, getOutpointFromDb, saveOutpointToDb, getContentBlob, saveContentBlob } from './assetDb';
import { MondrianLayout, getSquareSize } from '../bitmap/mondrian';

const inscriptionCache: Map<string, { kind: 'image' | 'text'; url?: string; text?: string; contentType?: string }> = new Map();
const outpointIdCache: Map<string, string[]> = new Map();

// Minimal dev logger (enable with localStorage.setItem('dev.logs','1'))
function devLog(...args: any[]) {
  try {
    const flag = (localStorage.getItem('dev.logs') || '').toLowerCase();
    if (flag === '1' || flag === 'true' || flag === 'yes') {
      // eslint-disable-next-line no-console
      console.log('[inscriptions]', ...args);
    }
  } catch {
    // Silently ignore when localStorage is unavailable (production extension context)
  }
}

export interface InscriptionFullMetadata {
  id: string;
  number?: number;
  contentType?: string;
  contentLength?: number;
  parent?: string;
  delegate?: string;
  metaprotocol?: string;
  metadata?: Record<string, any>;
  sat?: number;
  timestamp?: number;
}

/**
 * Fetch complete inscription metadata including parent, delegate, etc.
 * Parses from ordinals.com HTML page
 */
export async function fetchInscriptionFullMetadata(inscriptionId: string): Promise<InscriptionFullMetadata | null> {
  try {
    const response = await fetch(`https://ordinals.com/inscription/${inscriptionId}`);
    if (!response.ok) return null;
    
    const html = await response.text();
    
    // Parse metadata from HTML
    const metadata: InscriptionFullMetadata = { id: inscriptionId };
    
    // Extract inscription number
    const numberMatch = html.match(/inscription (\d+)/i);
    if (numberMatch) metadata.number = Number(numberMatch[1]);
    
    // Extract content type
    const contentTypeMatch = html.match(/content type<\/dt>\s*<dd[^>]*>([^<]+)/i);
    if (contentTypeMatch) metadata.contentType = contentTypeMatch[1].trim();
    
    // Extract content length
    const contentLengthMatch = html.match(/content length<\/dt>\s*<dd[^>]*>(\d+)/i);
    if (contentLengthMatch) metadata.contentLength = Number(contentLengthMatch[1]);
    
    // Extract parent
    const parentMatch = html.match(/parent<\/dt>\s*<dd[^>]*><a[^>]*>([^<]+)/i);
    if (parentMatch) metadata.parent = parentMatch[1].trim();
    
    // Extract delegate
    const delegateMatch = html.match(/delegate<\/dt>\s*<dd[^>]*><a[^>]*>([^<]+)/i);
    if (delegateMatch) metadata.delegate = delegateMatch[1].trim();
    
    // Extract metaprotocol
    const metaprotocolMatch = html.match(/metaprotocol<\/dt>\s*<dd[^>]*>([^<]+)/i);
    if (metaprotocolMatch) metadata.metaprotocol = metaprotocolMatch[1].trim();
    
    // Extract sat number
    const satMatch = html.match(/sat<\/dt>\s*<dd[^>]*><a[^>]*>(\d+)/i);
    if (satMatch) metadata.sat = Number(satMatch[1]);
    
    // Extract timestamp
    const timestampMatch = html.match(/timestamp<\/dt>\s*<dd[^>]*><time[^>]*>([^<]+)/i);
    if (timestampMatch) {
      metadata.timestamp = new Date(timestampMatch[1].trim()).getTime();
    }
    
    return metadata;
  } catch (err) {
    devLog('Failed to fetch inscription metadata:', err);
    return null;
  }
}

export function buildInscriptionId(txid: string, vout?: number, inscriptionIndex?: number) {
  // Per user guidance: id is `${txid}i<index>`; default index uses vout when not provided
  const idx = typeof inscriptionIndex === 'number' ? inscriptionIndex : (typeof vout === 'number' ? vout : 0);
  return `${txid}i${idx}`;
}

export type BitmapOrParcel =
  | { kind: 'bitmap'; bitmapNumber: number }
  | { kind: 'parcel'; parcelNumber: number; bitmapNumber: number }
  | { kind: 'none' };

export function parseBitmapOrParcelContent(content: string): BitmapOrParcel {
  if (!content) return { kind: 'none' };
  const trimmed = content.trim();
  // Parcel format: "<parcel>.<block>.bitmap"
  const parcel = trimmed.match(/^(\d+)\.(\d+)\.bitmap$/i);
  if (parcel) {
    const parcelNumber = Number(parcel[1]);
    const bitmapNumber = Number(parcel[2]);
    return { kind: 'parcel', parcelNumber, bitmapNumber };
  }
  // Bitmap format: "<block>.bitmap"
  const simple = trimmed.match(/^(\d+)\.bitmap$/i);
  if (simple) {
    const bitmapNumber = Number(simple[1]);
    return { kind: 'bitmap', bitmapNumber };
  }
  return { kind: 'none' };
}

export async function fetchInscriptionMetadata(inscriptionId: string): Promise<{ sat?: bigint; blockHeight?: number; timestamp?: number; output?: string; satRanges?: Array<[number, number]> } | null> {
  try {
    console.log('[inscriptions] Fetching metadata for:', inscriptionId);
    // Use the JSON API endpoint instead of HTML scraping
    const res = await fetch(`https://ordinals.com/r/inscription/${inscriptionId}`);
    if (!res.ok) {
      console.log('[inscriptions] HTTP error:', res.status);
      return null;
    }
    const data = await res.json();
    console.log('[inscriptions] API response:', data);
    
    // Extract sat number from JSON response
    const satNumber = data.sat ? BigInt(data.sat) : undefined;
    const blockHeight = data.height ? parseInt(data.height, 10) : undefined;
    const timestamp = data.timestamp ? parseInt(data.timestamp, 10) : undefined;
    const output = data.output || undefined;
    
    console.log('[inscriptions] Parsed values:', { satNumber: satNumber?.toString(), blockHeight, timestamp, output });
    
    // If we have the output, fetch the UTXO sat_ranges
    let satRanges: Array<[number, number]> | undefined;
    if (output) {
      try {
        const outputRes = await fetch(`https://ordinals.com/r/output/${output}`);
        if (outputRes.ok) {
          const outputData = await outputRes.json();
          if (outputData.sat_ranges && Array.isArray(outputData.sat_ranges)) {
            satRanges = outputData.sat_ranges;
            console.log('[inscriptions] UTXO sat_ranges:', satRanges);
          }
        }
      } catch (err) {
        console.error('[inscriptions] Error fetching output data:', err);
      }
    }
    
    const result = {
      sat: satNumber,
      blockHeight,
      timestamp,
      output,
      satRanges,
    };
    console.log('[inscriptions] Final metadata:', result);
    return result;
  } catch (error) {
    console.error('[inscriptions] Error fetching metadata:', error);
    return null;
  }
}

export async function fetchInscriptionContent(inscriptionId: string): Promise<{ kind: 'image' | 'text'; url?: string; text?: string; contentType?: string }>
{
  if (inscriptionCache.has(inscriptionId)) {
    return inscriptionCache.get(inscriptionId)!;
  }
  // Try persistent cache first
  try {
    const rec = await getInscriptionFromDb(inscriptionId);
    if (rec?.contentType) {
      // If this is a text inscription but we already have a cached bitmap/parcel preview blob, return it immediately
      if (rec.contentType.startsWith('text/')) {
        try {
          const blob = await getContentBlob(inscriptionId);
          if (blob) {
            const out = { kind: 'image' as const, url: URL.createObjectURL(blob), contentType: 'image/png' };
            inscriptionCache.set(inscriptionId, out);
            return out;
          }
        } catch {}
      }
      if (rec.contentType.startsWith('image/')) {
        // Prefer a local thumbnail if available for instant paint
        if (rec.thumbDataUrl) {
          const out = { kind: 'image' as const, url: rec.thumbDataUrl, contentType: rec.contentType };
          inscriptionCache.set(inscriptionId, out);
          return out;
        }
        // If we have a cached blob, use an object URL; else fall back to network URL
        let url = `https://ordinals.com/content/${inscriptionId}`;
        try {
          const blob = await getContentBlob(inscriptionId);
          if (blob) url = URL.createObjectURL(blob);
        } catch {}
        const out = { kind: 'image' as const, url, contentType: rec.contentType };
        inscriptionCache.set(inscriptionId, out);
        return out;
      }
      if (rec.textSnippet) {
        const out = { kind: 'text' as const, text: rec.textSnippet, contentType: rec.contentType };
        inscriptionCache.set(inscriptionId, out);
        return out;
      }
    }
  } catch {}
  const contentUrl = `https://ordinals.com/content/${inscriptionId}`;
  // First, try a HEAD to avoid downloading large media unnecessarily
  let ct = '';
  try {
    const head = await fetch(contentUrl, { method: 'HEAD' });
    if (head.ok) ct = head.headers.get('content-type') || '';
  } catch {}
  const res = ct ? await fetch(contentUrl, { method: 'GET' }) : await fetch(contentUrl);
  if (!res.ok) {
    const fallback = { kind: 'text' as const, text: `Failed to load inscription ${inscriptionId}` };
    inscriptionCache.set(inscriptionId, fallback);
    return fallback;
  }
  ct = ct || res.headers.get('content-type') || '';
  if (ct.startsWith('image/')) {
    // Persist small images (<= 1MB) as blobs; also generate a small thumbnail preview when DOM is available.
    // If the source is SVG, try to transcode to AVIF (fallback to WebP) for faster raster paint.
    // Larger images keep only headers to avoid excessive storage.
    let url = contentUrl;
    try {
      const blob = await res.blob();
      if (blob && blob.size <= 1_000_000) { // 1MB cap for inline cache
        let storeBlob = blob;
        let storeType = ct;
        // Transcode SVG to AVIF (fallback WebP) when possible
        try {
          if ((ct.includes('svg') || ct === 'image/svg+xml') && typeof document !== 'undefined' && typeof Image !== 'undefined') {
            const img = await blobToImage(blob);
            const canvas = document.createElement('canvas');
            const w = Math.max(1, img.naturalWidth || img.width);
            const h = Math.max(1, img.naturalHeight || img.height);
            canvas.width = w; canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) ctx.drawImage(img, 0, 0, w, h);
            const toBlob = (type: string, quality?: number) => new Promise<Blob | null>(resolve => canvas.toBlob(b => resolve(b), type, quality));
            let converted = await toBlob('image/avif', 0.85);
            if (!converted || converted.size === 0) {
              converted = await toBlob('image/webp', 0.9);
              if (converted && converted.size > 0) storeType = 'image/webp';
            } else {
              storeType = 'image/avif';
            }
            if (converted && converted.size > 0) storeBlob = converted;
          }
        } catch {}
        await saveContentBlob(inscriptionId, storeType, storeBlob);
        url = URL.createObjectURL(storeBlob);
        // Generate a small preview data URL (best-effort, only in DOM environments)
        try {
          if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
            const img = await blobToImage(blob);
            const thumb = imageToThumbnailDataUrl(img, 256);
            await saveInscriptionToDb({ inscriptionId, contentType: ct, sizeBytes: storeBlob.size, thumbDataUrl: thumb, transcodedFormat: storeType !== ct ? (storeType === 'image/avif' ? 'avif' : 'webp') : undefined, fetchedAt: Date.now(), updatedAt: Date.now() });
          } else {
            await saveInscriptionToDb({ inscriptionId, contentType: ct, sizeBytes: storeBlob.size, transcodedFormat: storeType !== ct ? (storeType === 'image/avif' ? 'avif' : 'webp') : undefined, fetchedAt: Date.now(), updatedAt: Date.now() });
          }
        } catch {}
      } else {
        // Store header-only if too large
        await saveInscriptionToDb({ inscriptionId, contentType: ct, fetchedAt: Date.now(), updatedAt: Date.now() });
      }
    } catch {
      try { await saveInscriptionToDb({ inscriptionId, contentType: ct, fetchedAt: Date.now(), updatedAt: Date.now() }); } catch {}
    }
    const out = { kind: 'image' as const, url, contentType: ct };
    inscriptionCache.set(inscriptionId, out);
    return out;
  }
  // For non-image content: if it's text/*, read text; otherwise avoid downloading full body
  if (!ct.startsWith('text/')) {
    const metaOnly = { kind: 'text' as const, text: undefined, contentType: ct };
    inscriptionCache.set(inscriptionId, metaOnly);
    try { await saveInscriptionToDb({ inscriptionId, contentType: ct, fetchedAt: Date.now(), updatedAt: Date.now() }); } catch {}
    return metaOnly;
  }
  const text = await res.text();
  // If the text encodes a bitmap or parcel, fetch its preview PNG and store as image for future fast loads
  try {
    const parsed = parseBitmapOrParcelContent(text);
    if (parsed.kind === 'bitmap' || parsed.kind === 'parcel') {
      // Render a PNG preview locally to avoid CSP-restricted external CDNs
      const blob = await renderBitmapPreviewToBlob(parsed.kind === 'bitmap' ? parsed.bitmapNumber : parsed.bitmapNumber, parsed.kind === 'parcel' ? parsed.parcelNumber : undefined, 512);
      if (blob) {
        await saveContentBlob(inscriptionId, 'image/png', blob);
        if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
          try {
            const img = await blobToImage(blob);
            const thumb = imageToThumbnailDataUrl(img, 256);
            await saveInscriptionToDb({ inscriptionId, contentType: ct, textSnippet: text.slice(0, 4000), bitmapInfo: parsed as any, sizeBytes: blob.size, thumbDataUrl: thumb, fetchedAt: Date.now(), updatedAt: Date.now() });
          } catch {
            await saveInscriptionToDb({ inscriptionId, contentType: ct, textSnippet: text.slice(0, 4000), bitmapInfo: parsed as any, sizeBytes: blob.size, fetchedAt: Date.now(), updatedAt: Date.now() });
          }
        } else {
          await saveInscriptionToDb({ inscriptionId, contentType: ct, textSnippet: text.slice(0, 4000), bitmapInfo: parsed as any, sizeBytes: blob.size, fetchedAt: Date.now(), updatedAt: Date.now() });
        }
        const out = { kind: 'image' as const, url: URL.createObjectURL(blob), contentType: 'image/png' };
        inscriptionCache.set(inscriptionId, out);
        return out;
      }
      // If rendering fails, still save metadata and fall back to text
      try { await saveInscriptionToDb({ inscriptionId, contentType: ct, textSnippet: text.slice(0, 4000), bitmapInfo: parsed as any, fetchedAt: Date.now(), updatedAt: Date.now() }); } catch {}
    }
  } catch {}
  const out = { kind: 'text' as const, text, contentType: ct };
  inscriptionCache.set(inscriptionId, out);
  try { await saveInscriptionToDb({ inscriptionId, contentType: ct, textSnippet: text.slice(0, 4000), fetchedAt: Date.now(), updatedAt: Date.now() }); } catch {}
  return out;
}

export function clearInscriptionCache() {
  inscriptionCache.clear();
}

// Resolve inscription IDs for an outpoint via ordinals.com/r/output or /r/utxo
export async function resolveOutpointInscriptionIds(txid: string, vout: number): Promise<string[]> {
  const outpoint = `${txid}:${vout}`;
  if (outpointIdCache.has(outpoint)) return outpointIdCache.get(outpoint)!;
  // Try persistent cache first
  try {
    const rec = await getOutpointFromDb(outpoint);
    if (rec?.inscriptionIds?.length) {
      outpointIdCache.set(outpoint, rec.inscriptionIds);
      devLog('resolveOutpointInscriptionIds (persistent cache hit)', { outpoint, ids: rec.inscriptionIds });
      return rec.inscriptionIds;
    }
  } catch {}
  const res = await fetch(`https://ordinals.com/r/utxo/${outpoint}`);
  if (!res.ok) {
    outpointIdCache.set(outpoint, []);
    devLog('resolveOutpointInscriptionIds (network miss)', { outpoint, status: res.status, ids: [] });
    return [];
  }
  const json = await res.json().catch(() => null);
  let ids: string[] = [];
  if (json) {
    const arr = (json.inscriptions || json.children || []) as any[];
    if (Array.isArray(arr)) {
      ids = arr.map((x: any) => typeof x === 'string' ? x : (x?.id || x?.inscription_id)).filter(Boolean);
    }
  }
  outpointIdCache.set(outpoint, ids);
  try { await saveOutpointToDb({ outpoint, txid, vout, inscriptionIds: ids, updatedAt: Date.now() }); } catch {}
  devLog('resolveOutpointInscriptionIds (network)', { outpoint, ids });
  return ids;
}

// Helpers to generate thumbnails
async function blobToImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

function imageToThumbnailDataUrl(img: HTMLImageElement, maxDim = 256): string {
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/webp', 0.85);
}

// Render a bitmap/parcel preview using the same Mondrian layout logic used by the UI,
// fetching the raw block from blockchain.info (allowed by CSP). Returns a PNG Blob.
async function renderBitmapPreviewToBlob(blockNumber: number, highlightParcel?: number, size = 512): Promise<Blob | null> {
  // Fetch block
  const res = await fetch(`https://blockchain.info/rawblock/${blockNumber}?cors=true`);
  if (!res.ok) return null;
  const block = await res.json();
  const txs = Array.isArray(block?.tx) ? block.tx : [];
  const sizes = txs.map((tx: any) => getSquareSize(tx.out.reduce((s: number, o: any) => s + (o?.value || 0), 0)));
  const mondrian = new MondrianLayout(sizes);
  // Prepare canvas
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, size, size);
  // Compute scale
  const viewport = size;
  const layoutW = mondrian.width || 1;
  const layoutH = mondrian.height || 1;
  const scale = Math.min(viewport / layoutW, viewport / layoutH);
  const innerW = Math.floor(layoutW * scale);
  const innerH = Math.floor(layoutH * scale);
  const baseLeft = Math.floor((viewport - innerW) / 2);
  const baseTop = Math.floor((viewport - innerH) / 2);
  const GAP = 2;
  const gapHalf = GAP / 2;
  // Draw squares
  for (let i = 0; i < mondrian.slots.length; i++) {
    const slot: any = (mondrian as any).slots[i];
    const isHighlighted = typeof highlightParcel === 'number' && highlightParcel >= 0 && highlightParcel === i;
    ctx.fillStyle = isHighlighted ? '#00e5ff' : '#f79a27';
    const left = baseLeft + gapHalf + Math.floor(slot.position.x * scale);
    const top = baseTop + gapHalf + Math.floor(slot.position.y * scale);
    const width = Math.max(0, Math.floor(slot.size * scale) - GAP);
    const height = Math.max(0, Math.floor(slot.size * scale) - GAP);
    if (width > 0 && height > 0) ctx.fillRect(left, top, width, height);
  }
  // Export as PNG
  return new Promise<Blob | null>((resolve) => canvas.toBlob(b => resolve(b), 'image/png'));
}
