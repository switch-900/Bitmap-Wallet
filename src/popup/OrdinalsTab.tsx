import React, { useEffect, useMemo, useState, Suspense } from 'react';
import { buildInscriptionId, fetchInscriptionContent, parseBitmapOrParcelContent } from '../utils/inscriptions';
import { groupInscriptionsBySatRanges, formatInscriptionGroup, type GroupedInscriptions } from '../utils/inscriptionGrouping';
import { searchInscriptions } from '../utils/assetDb';
import VaultPadlock from './components/VaultPadlock';
import InscriptionModal from './components/InscriptionModal';
// Lazy-load the bitmap renderer to keep initial popup bundle small
const BitmapRenderer = React.lazy(() => import('../bitmap/BitmapRenderer'));

function ImgWithFallback({ primary, fallback, alt, style, title }: { primary: string; fallback?: string; alt: string; style?: React.CSSProperties; title?: string }) {
  const [src, setSrc] = React.useState(primary);
  return (
    <img
      src={src}
      alt={alt}
      title={title}
      onError={() => { if (fallback && src !== fallback) setSrc(fallback); }}
      style={style}
    />
  );
}

type Utxo = { txid: string; vout: number; inscriptions?: any[] };

type Props = {
  utxoData: Utxo[];
  selectionMode?: boolean;
  selectedKeys?: string[];
  onToggleSelect?: (outpoint: string) => void;
  onSetDestination?: (outpoint: string, to: string) => void;
};

export default function OrdinalsTab({ utxoData, selectionMode = false, selectedKeys = [], onToggleSelect, onSetDestination }: Props) {
  const utxosWithInscriptions = useMemo(() => (utxoData || []).filter(u => (u as any).inscriptions && (u as any).inscriptions.length), [utxoData]);
  // Deterministic ordering: newest UTXOs first (unconfirmed first, then by block_time desc, then block_height desc, then txid/vout)
  const orderedUtxos = useMemo(() => {
    const list = [...utxosWithInscriptions];
    list.sort((a: any, b: any) => {
      const as = a?.status || {};
      const bs = b?.status || {};
      // Unconfirmed first
      const aUnc = !as.confirmed;
      const bUnc = !bs.confirmed;
      if (aUnc !== bUnc) return aUnc ? -1 : 1;
      // By block_time desc if available
      if (as.block_time && bs.block_time && as.block_time !== bs.block_time) return bs.block_time - as.block_time;
      // By block_height desc if available
      if (as.block_height && bs.block_height && as.block_height !== bs.block_height) return bs.block_height - as.block_height;
      // Stable tiebreaker by txid then vout
      if (a.txid !== b.txid) return a.txid < b.txid ? -1 : 1;
      return (b.vout || 0) - (a.vout || 0);
    });
    return list;
  }, [utxosWithInscriptions]);
  const selectedSet = useMemo(() => new Set(selectedKeys || []), [selectedKeys]);

  const [contentMap, setContentMap] = useState<Record<string, { kind: 'image' | 'text'; url?: string; text?: string; contentType?: string }>>({});
  const [rareSatMap, setRareSatMap] = useState<Record<string, string[]>>({});
  const [inscriptionGroups, setInscriptionGroups] = useState<Record<string, GroupedInscriptions>>({});
  // Track which inscription is shown in modal
  const [modalInscription, setModalInscription] = useState<{ id: string; outpoint: string; vout: number } | null>(null);
  const [filter, setFilter] = useState<'all'|'image'|'text'|'html'|'video'|'audio'|'model'|'bitmap'|'parcel'|'other'>(() => {
    try {
      const saved = localStorage.getItem('ordinals.filter');
      if (saved === null) return 'all';
      const allowed = ['all','image','text','html','video','audio','model','bitmap','parcel','other'];
      return (allowed.includes(saved) ? (saved as any) : 'all');
    } catch { return 'all'; }
  });
  // Do not persist search across reloads; always start empty for clarity
  const [query, setQuery] = useState<string>('');
  const [matchSet, setMatchSet] = useState<Set<string> | null>(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      const ids: string[] = [];
      const groupingData: Record<string, GroupedInscriptions> = {};
      
      // First pass: collect inscription IDs and group them by UTXO
      for (const u of utxosWithInscriptions) {
        const outpoint = `${u.txid}:${u.vout}`;
        // Prefer IDs supplied on the UTXO object; fall back to txid+i<vout>
        if (Array.isArray(u.inscriptions) && u.inscriptions.length) {
          const direct = u.inscriptions
            .map((ins: any) => typeof ins === 'string' ? ins : (ins?.id || ins?.inscription_id))
            .filter(Boolean);
          if (direct.length) {
            ids.push(...(direct as string[]));
            
            // Group inscriptions by sat ranges if we have them
            if ((u as any).sat_ranges && Array.isArray((u as any).sat_ranges)) {
              try {
                const grouped = await groupInscriptionsBySatRanges(direct, (u as any).sat_ranges);
                groupingData[outpoint] = grouped;
              } catch (err) {
                console.error(`Failed to group inscriptions for ${outpoint}:`, err);
              }
            }
          } else {
            ids.push(buildInscriptionId(u.txid, u.vout, 0));
          }
        }
      }
      
      const unique = Array.from(new Set(ids));
      const results: Record<string, { kind: 'image' | 'text'; url?: string; text?: string; contentType?: string }> = {};
      const rareSats: Record<string, string[]> = {};
      
      for (const id of unique) {
        try {
          const data = await fetchInscriptionContent(id);
          results[id] = data;
        } catch {
          results[id] = { kind: 'text', text: 'Failed to load' };
        }
      }
      if (alive) {
        setContentMap(results);
        setRareSatMap(rareSats);
        setInscriptionGroups(groupingData);
      }
    }
    load();
    return () => { alive = false; };
  }, [utxosWithInscriptions]);

  // Persist filter
  useEffect(() => {
    try { localStorage.setItem('ordinals.filter', filter); } catch {}
  }, [filter]);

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
      {/* Compact header */}
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        gap: 6,
        marginBottom: 6,
        padding: '4px 0'
      }}>
        <h3 style={{ margin: 0, fontSize: 13, flex: 1, fontWeight: 700 }}>Ordinals</h3>
        <select 
          className="select" 
          value={filter} 
          onChange={(e) => setFilter(e.target.value as any)}
          style={{ fontSize: 11, padding: '4px 6px', minWidth: 80 }}
        >
          <option value="all">All</option>
          <option value="image">Images</option>
          <option value="text">Text</option>
          <option value="html">HTML</option>
          <option value="video">Video</option>
          <option value="audio">Audio</option>
          <option value="model">3D</option>
          <option value="bitmap">Bitmap</option>
          <option value="parcel">Parcel</option>
          <option value="other">Other</option>
        </select>
        {(filter !== 'all' || query) && (
          <button
            className="btn-secondary"
            title="Reset filters"
            onClick={() => {
              setFilter('all');
              setQuery('');
              try { localStorage.setItem('ordinals.filter', 'all'); } catch {}
            }}
            style={{ fontSize: 11, padding: '4px 6px' }}
          >
            ✕
          </button>
        )}
      </div>
      {/* Search bar - separate row */}
      <div style={{ position: 'relative', marginBottom: 6 }}>
        <input
          type="text"
          placeholder="Search by ID or content..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ width: '100%', paddingRight: 28, fontSize: 12 }}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            title="Clear search"
            onClick={() => { setQuery(''); }}
            style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', color: 'var(--muted)', cursor: 'pointer', padding: 2, fontSize: 18 }}
          >
            ×
          </button>
        )}
      </div>

      {utxosWithInscriptions.length === 0 ? (
        <div style={{ 
          textAlign: 'center', 
          padding: '40px 20px',
          opacity: 0.7,
        }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>📜</div>
          <div style={{ fontSize: 16, marginBottom: 8 }}>No inscriptions found</div>
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>
            Inscriptions will appear here when you receive them
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, alignItems: 'start', width: '100%' }}>
          {orderedUtxos.map((u: any) => {
            // Resolve ids as above for rendering
            const ids: string[] = [];
            if (Array.isArray(u.inscriptions) && u.inscriptions.length) {
              const direct = u.inscriptions
                .map((ins: any) => typeof ins === 'string' ? ins : ins?.id)
                .filter(Boolean)
                .sort(); // ensure stable per-UTXO ordering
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
            const grouping = inscriptionGroups[outpoint];
            
            // Add grouping header if UTXO has multiple inscriptions
            const groupHeader = grouping && grouping.totalInscriptions > 1 ? (
              <div style={{
                gridColumn: 'span 2',
                padding: 12,
                background: grouping.hasAnyReinscriptions 
                  ? 'linear-gradient(135deg, rgba(236, 72, 153, 0.08), rgba(251, 207, 232, 0.08))' 
                  : 'linear-gradient(135deg, rgba(59, 130, 246, 0.08), rgba(147, 197, 253, 0.08))',
                border: `1px solid ${grouping.hasAnyReinscriptions ? 'rgba(236, 72, 153, 0.3)' : 'rgba(59, 130, 246, 0.3)'}`,
                borderRadius: 10,
                fontSize: 12,
                fontWeight: 600,
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <span className="mono" style={{ fontSize: 11, opacity: 0.9, fontWeight: 500 }}>
                    {u.txid.slice(0, 12)}\u2026:{u.vout}
                  </span>
                  {grouping.hasAnyReinscriptions && (
                    <span style={{ 
                      background: 'linear-gradient(135deg, #ec4899, #f472b6)', 
                      color: 'white', 
                      padding: '3px 8px', 
                      borderRadius: 6, 
                      fontSize: 10,
                      fontWeight: 700,
                      boxShadow: '0 2px 6px rgba(236, 72, 153, 0.3)',
                    }}>
                      🔄 Re-inscriptions
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11, opacity: 0.8, marginBottom: 4 }}>
                  {grouping.totalInscriptions} inscription{grouping.totalInscriptions > 1 ? 's' : ''} across {grouping.groupCount} sat range{grouping.groupCount > 1 ? 's' : ''}
                </div>
                {grouping.groups.map((group, idx) => (
                  <div key={idx} style={{ fontSize: 10, opacity: 0.7, marginTop: 3, paddingLeft: 12, borderLeft: '2px solid rgba(255, 255, 255, 0.1)' }}>
                    • {formatInscriptionGroup(group)}
                  </div>
                ))}
              </div>
            ) : null;
            
            return (
              <React.Fragment key={outpoint}>
                {groupHeader}
                {ids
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
                  case 'text': return ct.startsWith('text/') && !ct.startsWith('text/html');
                  case 'html': return ct.startsWith('text/html');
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
              const rareSats = rareSatMap[id] || [];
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
                  metaBadge = `${parsed.bitmapNumber}.Bitmap`;
                } else if (parsed.kind === 'parcel') {
                  // Requested format: "Parcel X Bitmap Y" (no "Block #")
                  metaBadge = `${parsed.parcelNumber}.${parsed.bitmapNumber}.Bitmap`;
                } else {
                  // Do not fetch external previews (CSP). Show text until local image is cached.
                  text = data.text.slice(0, 280);
                }
              }
              // padlock shown via reusable component
              return (
                <div
                  key={id}
                  className="card inscription-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => setModalInscription({ id, outpoint, vout: u.vout })}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setModalInscription({ id, outpoint, vout: u.vout }); } }}
                  style={{
                    width: '100%',
                    height: '171px',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    padding: 0,
                    cursor: 'pointer',
                    position: 'relative',
                    outline: selectionMode && isSelected ? '3px solid var(--accent)' : undefined,
                    transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                  }}
                  onMouseEnter={(e) => {
                    const overlay = e.currentTarget.querySelector('.inscription-overlay') as HTMLElement;
                    if (overlay) overlay.style.opacity = '1';
                  }}
                  onMouseLeave={(e) => {
                    const overlay = e.currentTarget.querySelector('.inscription-overlay') as HTMLElement;
                    if (overlay) overlay.style.opacity = '0';
                  }}
                >
                  <VaultPadlock outpoint={outpoint} style={{ top: 8, left: 8 }} />
                  {selectionMode && (
                    <label
                      onClick={(e) => { e.stopPropagation(); onToggleSelect && onToggleSelect(outpoint); }}
                      style={{ position: 'absolute', top: 8, right: 8, zIndex: 3, display: 'inline-flex', alignItems: 'center', gap: 4, background: 'rgba(0,0,0,0.7)', padding: '6px 10px', borderRadius: 6, backdropFilter: 'blur(4px)' }}
                    >
                      <input type="checkbox" checked={isSelected} readOnly style={{ margin: 0 }} />
                    </label>
                  )}
                  {/* Minimal top badge overlay */}
                  <div style={{ 
                    position: 'absolute',
                    top: 8,
                    left: selectionMode ? 48 : 8,
                    right: selectionMode ? 48 : 8,
                    zIndex: 2,
                    display: 'flex',
                    gap: 4,
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    pointerEvents: 'none'
                  }}>
                    {metaBadge && <span className="badge" style={{ fontSize: 10, padding: '2px 6px', background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)' }}>{metaBadge}</span>}
                    {rareSats.length > 0 && (
                      <span className="badge" style={{ fontSize: 10, padding: '2px 6px', background: 'rgba(147, 51, 234, 0.9)', color: 'white', backdropFilter: 'blur(4px)' }}>
                        {pickRareIcon(rareSats[0])} {rareSats.length}
                      </span>
                    )}
                  </div>
                  {/* Bottom overlay with details - expands on hover */}
                  <div 
                    className="inscription-overlay"
                    style={{
                      position: 'absolute',
                      bottom: 0,
                      left: 0,
                      right: 0,
                      background: 'linear-gradient(to top, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.7) 70%, transparent 100%)',
                      backdropFilter: 'blur(8px)',
                      padding: '24px 8px 8px 8px',
                      zIndex: 2,
                      opacity: 0,
                      transition: 'opacity 0.2s ease',
                      pointerEvents: 'none'
                    }}
                  >
                    <code className="mono" style={{ 
                      fontSize: 9, 
                      display: 'block',
                      marginBottom: 4,
                      opacity: 0.8,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}>
                      {id}
                    </code>
                    <div style={{ fontSize: 10, opacity: 0.9 }}>UTXO #{u.vout} • {u.value?.toLocaleString() || '?'} sats</div>
                  </div>
                  {/* Content area - fills remaining space */}
                  <div style={{ 
                    position: 'absolute',
                    inset: 0,
                    display: 'grid', 
                    placeItems: 'center',
                    zIndex: 1
                  }}>
                    {(() => {
                      // Show loading skeleton if data not loaded yet
                      if (!data) {
                        return (
                          <div style={{ 
                            width: '100%', 
                            height: '100%', 
                            background: 'linear-gradient(90deg, rgba(255,255,255,0.02) 25%, rgba(255,255,255,0.05) 50%, rgba(255,255,255,0.02) 75%)',
                            backgroundSize: '200% 100%',
                            animation: 'shimmer 1.5s infinite',
                            borderRadius: 8,
                          }} />
                        );
                      }
                      
                      // HTML: load remote content directly so linked styles/scripts resolve
                      if (ct.startsWith('text/html')) {
                        const src = `https://ordinals.com/content/${id}`;
                        return (
                          <iframe
                            src={src}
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
                              <BitmapRenderer blockNumber={parsed.bitmapNumber} measureKey="card" />
                            </Suspense>
                          );
                        }
                        if (parsed.kind === 'parcel') {
                          return (
                            <Suspense fallback={<div style={{ color: '#aaa' }}>Rendering…</div>}>
                              <BitmapRenderer blockNumber={parsed.bitmapNumber} highlightParcels={[parsed.parcelNumber]} measureKey="card" />
                            </Suspense>
                          );
                        }
                      }
                      // Images: prefer original remote content; for SVG, render as document in an iframe to avoid CORP and preserve relative references
                      if (ct.startsWith('image/')) {
                        if (ct.includes('svg')) {
                          const src = `https://ordinals.com/content/${id}`;
                          return (
                            <iframe
                              src={src}
                              style={{ width: '100%', height: '100%', border: 'none', borderRadius: 8 }}
                              title={id}
                            />
                          );
                        }
                        const remoteSrc = `https://ordinals.com/content/${id}`;
                        return (
                          <ImgWithFallback
                            primary={remoteSrc}
                            fallback={imgUrl}
                            alt={id}
                            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 8 }}
                          />
                        );
                      }
                      return <pre className="wrap-anywhere" style={{ whiteSpace: 'pre-wrap', fontSize: 12, maxHeight: '100%', overflow: 'auto' }}>{text || 'Loading…'}</pre>;
                    })()}
                  </div>
                  {/* Click hint */}
                  {!selectionMode && (
                    <div style={{ 
                      fontSize: 10, 
                      opacity: 0.5, 
                      textAlign: 'center', 
                      padding: '2px 0',
                      borderTop: '1px solid rgba(255, 255, 255, 0.05)'
                    }}>
                      Click for details
                    </div>
                  )}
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
            })
          }
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Inscription detail modal */}
      {modalInscription && (
        <InscriptionModal
          id={modalInscription.id}
          data={contentMap[modalInscription.id]}
          rareSats={rareSatMap[modalInscription.id] || []}
          outpoint={modalInscription.outpoint}
          vout={modalInscription.vout}
          onClose={() => setModalInscription(null)}
        />
      )}
    </div>
  );
}

function pickRareIcon(cat: string): string {
  // Map based on RareIcons.md cheat sheet
  if (/Mythic/i.test(cat)) return '🔮';
  if (/Legendary/i.test(cat)) return '👑';
  if (/Epic/i.test(cat)) return '💎';
  if (/Rare$/.test(cat)) return '💠';
  if (/Uncommon/.test(cat)) return '⚪';
  if (/Nakamoto/i.test(cat)) return '👤';
  if (/Pizza/i.test(cat)) return '🍕';
  if (/Silk Road/i.test(cat)) return '🌐';
  if (/JPEG/i.test(cat)) return '📸';
  if (/Hitman/i.test(cat)) return '🎯';
  if (/Vintage/i.test(cat)) return '🏺';
  if (/Jan 2009/i.test(cat)) return '📅';
  if (/2009/.test(cat)) return '📆';
  if (/Omega/i.test(cat)) return 'Ω';
  if (/Alpha/i.test(cat)) return '🅰️';
  if (/Palindromes.*Perfect/i.test(cat)) return '✨';
  if (/Palindromes.*Uniform/i.test(cat)) return '🎭';
  if (/Palindromes 2 Digit/i.test(cat)) return '🔢';
  if (/Palindromes 3 Digit/i.test(cat)) return '🔢🔢';
  if (/Rodarmor Names/i.test(cat)) return '🏷️';
  return '💎';
}
