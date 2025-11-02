import React, { useEffect, useMemo, useState, Suspense } from 'react';
import { buildInscriptionId, fetchInscriptionContent, parseBitmapOrParcelContent } from '../utils/inscriptions';
import { searchInscriptions } from '../utils/assetDb';
// Lazy-load the bitmap renderer to keep initial popup bundle small
const BitmapRenderer = React.lazy(() => import('../bitmap/BitmapRenderer'));

type Utxo = { txid: string; vout: number; inscriptions?: any[] };

type Props = {
  utxoData: Utxo[];
  selectionMode?: boolean;
  selectedKeys?: string[];
  onToggleSelect?: (outpoint: string) => void;
  onSetDestination?: (outpoint: string, to: string) => void;
};

export default function OrdinalsTab({ utxoData, selectionMode = false, selectedKeys = [], onToggleSelect, onSetDestination }: Props) {
  const utxosWithInscriptions = useMemo(() => (utxoData || []).filter(u => u.inscriptions && u.inscriptions.length), [utxoData]);
  const selectedSet = useMemo(() => new Set(selectedKeys || []), [selectedKeys]);

  const [contentMap, setContentMap] = useState<Record<string, { kind: 'image' | 'text'; url?: string; text?: string; contentType?: string }>>({});
  // Track which inscription card is expanded (2x2). Click again to collapse.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all'|'image'|'text'|'html'|'video'|'audio'|'model'|'bitmap'|'parcel'|'other'>('all');
  const [query, setQuery] = useState<string>('');
  const [matchSet, setMatchSet] = useState<Set<string> | null>(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      const ids: string[] = [];
      for (const u of utxosWithInscriptions) {
        // Prefer IDs supplied on the UTXO object; fall back to txid+i<vout>
        if (Array.isArray(u.inscriptions) && u.inscriptions.length) {
          const direct = u.inscriptions
            .map((ins: any) => typeof ins === 'string' ? ins : (ins?.id || ins?.inscription_id))
            .filter(Boolean);
          if (direct.length) ids.push(...(direct as string[]));
          else ids.push(buildInscriptionId(u.txid, u.vout, 0));
        }
      }
      const unique = Array.from(new Set(ids));
      const results: Record<string, { kind: 'image' | 'text'; url?: string; text?: string; contentType?: string }> = {};
      for (const id of unique) {
        try {
          const data = await fetchInscriptionContent(id);
          results[id] = data;
        } catch {
          results[id] = { kind: 'text', text: 'Failed to load' };
        }
      }
      if (alive) setContentMap(results);
    }
    load();
    return () => { alive = false; };
  }, [utxosWithInscriptions]);

  // Search over IndexedDB inscription metadata; restrict to results matching the current query and filter
  useEffect(() => {
    let cancel = false;
    (async () => {
      const mimePrefix =
        filter === 'image' ? 'image/' :
        filter === 'text' ? 'text/' :
        filter === 'html' ? 'text/html' :
        filter === 'video' ? 'video/' :
        filter === 'audio' ? 'audio/' :
        filter === 'model' ? 'model/' : '';
      const bitmapKind = filter === 'bitmap' ? 'bitmap' : filter === 'parcel' ? 'parcel' : undefined;
      const ids = await searchInscriptions({ query, mimePrefix: mimePrefix || undefined, bitmapKind });
      if (!cancel) setMatchSet(new Set(ids));
    })();
    return () => { cancel = true; };
  }, [query, filter]);

  return (
    <div>
      <h3>Ordinals (Inscriptions)</h3>
      {/* Controls */}
      <div className="row" style={{ gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
        <select value={filter} onChange={(e) => setFilter(e.target.value as any)} style={{ padding: '6px 8px', borderRadius: 8 }}>
          <option value="all">All types</option>
          <option value="image">Images</option>
          <option value="text">Text</option>
          <option value="html">HTML</option>
          <option value="video">Video</option>
          <option value="audio">Audio</option>
          <option value="model">3D / Model</option>
          <option value="bitmap">Bitmap</option>
          <option value="parcel">Parcel</option>
          <option value="other">Other</option>
        </select>
        <input
          type="search"
          placeholder="Search inscriptions (id or text)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ flex: 1, minWidth: 160, padding: '6px 8px', borderRadius: 8 }}
        />
      </div>

      {utxosWithInscriptions.length === 0 ? (
        <div>No inscriptions found.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gridAutoRows: '240px', gap: 8, alignItems: 'stretch', width: '100%' }}>
          {utxosWithInscriptions.map((u) => {
            // Resolve ids as above for rendering
            const ids: string[] = [];
            if (Array.isArray(u.inscriptions) && u.inscriptions.length) {
              const direct = u.inscriptions
                .map((ins: any) => typeof ins === 'string' ? ins : ins?.id)
                .filter(Boolean);
              ids.push(...(direct as string[]));
            }
            if (ids.length === 0) {
              // We don't have ids on the UTXO object; this list is for render pass only,
              // so try to use resolver cache quickly (no await here)
              // Note: contentMap keys filled from effect above
              const fallbackId = buildInscriptionId(u.txid, u.vout, 0);
              ids.push(fallbackId);
            }
            const outpoint = `${u.txid}:${u.vout}`;
            const isSelected = selectedSet.has(outpoint);
            return ids
              .filter((id) => {
                // Apply search results if any query
                if (query.trim() && matchSet && !matchSet.has(id)) {
                  // Fallback: allow client-side match on id if not indexed yet
                  if (!id.toLowerCase().includes(query.trim().toLowerCase())) return false;
                }
                // Apply type filter based on contentType when available; otherwise allow and let card decide
                const data = contentMap[id];
                const ct = (data?.contentType || '').toLowerCase();
                switch (filter) {
                  case 'image': return !ct || ct.startsWith('image/');
                  case 'text': return ct.startsWith('text/') && ct !== 'text/html';
                  case 'html': return ct === 'text/html';
                  case 'video': return ct.startsWith('video/');
                  case 'audio': return ct.startsWith('audio/');
                  case 'model': return ct.startsWith('model/');
                  case 'bitmap': {
                    if (data?.kind === 'text' && data.text) {
                      const parsed = parseBitmapOrParcelContent(data.text);
                      return parsed.kind === 'bitmap';
                    }
                    return false;
                  }
                  case 'parcel': {
                    if (data?.kind === 'text' && data.text) {
                      const parsed = parseBitmapOrParcelContent(data.text);
                      return parsed.kind === 'parcel';
                    }
                    return false;
                  }
                  case 'other': return !!ct && !ct.startsWith('image/') && !ct.startsWith('text/') && !ct.startsWith('video/') && !ct.startsWith('audio/') && !ct.startsWith('model/');
                  default: return true;
                }
              })
              .map((id) => {
              const data = contentMap[id];
              let imgUrl: string | undefined;
              let text: string | undefined;
              let metaBadge: string | undefined;
              const ct = (data?.contentType || '').toLowerCase();
              if (data?.kind === 'image' && data.url) {
                imgUrl = data.url;
              } else if (data?.kind === 'text' && data.text) {
                // Prefer rich parse that detects parcels; fallback helper remains for back-compat
                const parsed = parseBitmapOrParcelContent(data.text);
                if (parsed.kind === 'bitmap') {
                  metaBadge = `Bitmap #${parsed.bitmapNumber}`;
                } else if (parsed.kind === 'parcel') {
                  // Requested format: "Parcel X Bitmap Y" (no "Block #")
                  metaBadge = `Parcel ${parsed.parcelNumber} Bitmap ${parsed.bitmapNumber}`;
                } else {
                  // Do not fetch external previews (CSP). Show text until local image is cached.
                  text = data.text.slice(0, 280);
                }
              }
              const isExpanded = expandedId === id;
              return (
                <div
                  key={id}
                  className="card"
                  role="button"
                  onClick={() => setExpandedId(isExpanded ? null : id)}
                  style={{
                    width: '100%',
                    minHeight: 220,
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    padding: 6,
                    gridColumn: isExpanded ? 'span 2' as any : 'span 1',
                    gridRow: isExpanded ? 'span 2' as any : 'span 1',
                    cursor: 'pointer',
                    position: 'relative',
                    outline: selectionMode && isSelected ? '2px solid var(--accent)' : undefined,
                  }}
                >
                  {selectionMode && (
                    <label
                      onClick={(e) => { e.stopPropagation(); onToggleSelect && onToggleSelect(outpoint); }}
                      style={{ position: 'absolute', top: 6, right: 6, zIndex: 2, display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.35)', padding: '4px 8px', borderRadius: 8 }}
                    >
                      <input type="checkbox" checked={isSelected} readOnly />
                      <span style={{ fontSize: 12 }}>Select</span>
                    </label>
                  )}
                  <div style={{ padding: 2, display: 'grid', rowGap: 2 }}>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                      {metaBadge && <span className="badge" title={metaBadge} style={{ fontSize: 11, padding: '1px 6px' }}>{metaBadge}</span>}
                      <span className="badge" style={{ fontSize: 11, padding: '1px 6px' }}>{u.vout}</span>
                      {ct && <span className="badge" style={{ fontSize: 10, padding: '1px 6px', opacity: 0.8 }}>{ct}</span>}
                    </div>
                    <code className="mono" title={id} style={{ fontSize: 10, lineHeight: 1, opacity: 0.9 }}>{id.slice(0, 10)}…</code>
                  </div>
                  <div style={{ flex: 1, display: 'grid', placeItems: 'center', padding: 1 }}>
                    {(() => {
                      // SVG should be rendered in an iframe to preserve vector scaling and any inline behavior
                      if (ct === 'image/svg+xml') {
                        const src = `https://ordinals.com/content/${id}`;
                        return (
                          <iframe
                            src={src}
                            sandbox="allow-scripts allow-same-origin"
                            style={{ width: '100%', height: '100%', border: 'none', borderRadius: 8 }}
                            title={id}
                          />
                        );
                      }
                      // HTML: embed via iframe to ordinals.com when possible
                      if (ct === 'text/html') {
                        const src = `https://ordinals.com/content/${id}`;
                        return (
                          <iframe
                            src={src}
                            sandbox="allow-scripts allow-same-origin"
                            style={{ width: '100%', height: '100%', border: 'none', borderRadius: 8 }}
                            title={id}
                          />
                        );
                      }
                      // Video / Audio
                      if (ct.startsWith('video/')) {
                        const src = `https://ordinals.com/content/${id}`;
                        return <video src={src} controls style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 8 }} />;
                      }
                      if (ct.startsWith('audio/')) {
                        const src = `https://ordinals.com/content/${id}`;
                        return <audio src={src} controls style={{ width: '100%' }} />;
                      }
                      // 3D / Model: fallback to external open for now
                      if (ct.startsWith('model/')) {
                        const href = `https://ordinals.com/content/${id}`;
                        return <a href={href} target="_blank" rel="noopener noreferrer">Open 3D Model ↗</a>;
                      }
                      if (data?.kind === 'text' && data.text) {
                        const parsed = parseBitmapOrParcelContent(data.text);
                        if (parsed.kind === 'bitmap') {
                          return (
                            <Suspense fallback={<div style={{ color: '#aaa' }}>Rendering…</div>}> 
                              <BitmapRenderer blockNumber={parsed.bitmapNumber} measureKey={isExpanded ? 'exp' : 'norm'} />
                            </Suspense>
                          );
                        }
                        if (parsed.kind === 'parcel') {
                          return (
                            <Suspense fallback={<div style={{ color: '#aaa' }}>Rendering…</div>}>
                              <BitmapRenderer blockNumber={parsed.bitmapNumber} highlightParcels={[parsed.parcelNumber]} measureKey={isExpanded ? 'exp' : 'norm'} />
                            </Suspense>
                          );
                        }
                      }
                      if (imgUrl) {
                        return <img src={imgUrl} alt={id} style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: 8 }} />;
                      }
                      return <pre className="wrap-anywhere" style={{ whiteSpace: 'pre-wrap', fontSize: 12, maxHeight: '100%', overflow: 'auto' }}>{text || 'Loading…'}</pre>;
                    })()}
                  </div>
                  {selectionMode && isSelected && (
                    <div className="mt-8" onClick={(e) => e.stopPropagation()}>
                      <div className="subtitle">Destination</div>
                      <input type="text" placeholder="bc1… or tb1…"
                        onChange={(e) => onSetDestination && onSetDestination(outpoint, e.target.value)}
                      />
                    </div>
                  )}
                </div>
              );
            });
          })}
        </div>
      )}
    </div>
  );
}
