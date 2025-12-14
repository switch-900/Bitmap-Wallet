import React, { Suspense } from 'react';
import { parseBitmapOrParcelContent } from '../../utils/inscriptions';

const BitmapRenderer = React.lazy(() => import('../../bitmap/BitmapRenderer'));

type InscriptionData = {
  kind: 'image' | 'text';
  url?: string;
  text?: string;
  contentType?: string;
};

type Props = {
  id: string;
  data: InscriptionData | undefined;
  rareSats: string[];
  outpoint: string;
  vout: number;
  onClose: () => void;
};

function ImgWithFallback({ primary, fallback, alt, style }: { primary: string; fallback?: string; alt: string; style?: React.CSSProperties }) {
  const [src, setSrc] = React.useState(primary);
  return (
    <img
      src={src}
      alt={alt}
      onError={() => { if (fallback && src !== fallback) setSrc(fallback); }}
      style={style}
    />
  );
}

export default function InscriptionModal({ id, data, rareSats, outpoint, vout, onClose }: Props) {
  const ct = (data?.contentType || '').toLowerCase();
  let metaBadge: string | undefined;
  let imgUrl: string | undefined;
  let text: string | undefined;

  // ESC key to close
  React.useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  if (data?.kind === 'text' && data.text) {
    const parsed = parseBitmapOrParcelContent(data.text);
    if (parsed.kind === 'bitmap') {
      metaBadge = `${parsed.bitmapNumber}.Bitmap`;
    } else if (parsed.kind === 'parcel') {
      metaBadge = `${parsed.parcelNumber}.${parsed.bitmapNumber}.Bitmap`;
    } else {
      text = data.text;
    }
  } else if (data?.kind === 'image' && data.url) {
    imgUrl = data.url;
  }

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0, 0, 0, 0.9)',
        backdropFilter: 'blur(4px)',
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        padding: 16,
        overflow: 'auto',
        animation: 'fadeIn 0.15s ease',
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: 'var(--bg-elev)',
          border: '1px solid var(--border)',
          borderRadius: 16,
          padding: 20,
          maxWidth: 560,
          width: '100%',
          margin: 'auto',
          position: 'relative',
          boxShadow: '0 24px 48px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 122, 24, 0.1)',
          animation: 'slideUp 0.2s ease',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button */}
        <button
          onClick={onClose}
          style={{
            position: 'absolute',
            top: 16,
            right: 16,
            background: 'rgba(255, 122, 24, 0.15)',
            border: '1px solid rgba(255, 122, 24, 0.3)',
            color: 'var(--accent)',
            fontSize: 24,
            width: 36,
            height: 36,
            borderRadius: '50%',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            lineHeight: 1,
            zIndex: 1,
            transition: 'all 0.15s ease',
            fontWeight: 'bold',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'rgba(255, 122, 24, 0.25)';
            e.currentTarget.style.transform = 'rotate(90deg)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'rgba(255, 122, 24, 0.15)';
            e.currentTarget.style.transform = 'rotate(0deg)';
          }}
          aria-label="Close modal"
          title="Close (ESC)"
        >
          ×
        </button>

        {/* Header with badges */}
        <div style={{ marginBottom: 20, paddingRight: 40 }}>
          <h3 style={{ marginTop: 0, marginBottom: 12, fontSize: 18, fontWeight: 700, color: 'var(--accent)' }}>Inscription Details</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {metaBadge && (
              <span className="badge" style={{ fontSize: 12, padding: '4px 8px' }}>
                {metaBadge}
              </span>
            )}
            <span className="badge" style={{ fontSize: 12, padding: '4px 8px' }}>
              UTXO #{vout}
            </span>
            {ct && (
              <span className="badge" style={{ fontSize: 11, padding: '4px 8px', opacity: 0.9 }}>
                {ct}
              </span>
            )}
            {rareSats.length > 0 && (
              <span
                className="badge"
                title={rareSats.join(', ')}
                style={{ fontSize: 11, padding: '4px 8px', background: '#9333ea', color: 'white' }}
              >
                {pickRareIcon(rareSats[0])} {rareSats.length > 1 ? `+${rareSats.length - 1}` : rareSats[0]}
              </span>
            )}
          </div>
          
          {/* All rare sats if multiple */}
          {rareSats.length > 1 && (
            <div style={{ fontSize: 11, opacity: 0.8, marginBottom: 8 }}>
              <strong>Rare Sats:</strong> {rareSats.join(', ')}
            </div>
          )}

          {/* Inscription ID */}
          <div style={{ marginBottom: 8 }}>
            <code className="mono" style={{ fontSize: 11, wordBreak: 'break-all', opacity: 0.9 }}>
              {id}
            </code>
          </div>

          {/* Outpoint */}
          <div style={{ fontSize: 11, opacity: 0.7 }}>
            <strong>Outpoint:</strong> <code className="mono" style={{ fontSize: 10 }}>{outpoint}</code>
          </div>
        </div>

        {/* Content */}
        <div
          style={{
            background: 'var(--bg)',
            border: '1px solid var(--border)',
            borderRadius: 12,
            padding: 16,
            minHeight: 240,
            maxHeight: '65vh',
            overflow: 'auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {(() => {
            // HTML
            if (ct.startsWith('text/html')) {
              const src = `https://ordinals.com/content/${id}`;
              return (
                <iframe
                  src={src}
                  style={{ width: '100%', height: 400, border: 'none', borderRadius: 8 }}
                  title={id}
                />
              );
            }

            // Video
            if (ct.startsWith('video/')) {
              const src = `https://ordinals.com/content/${id}`;
              return <video src={src} controls style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 8 }} />;
            }

            // Audio
            if (ct.startsWith('audio/')) {
              const src = `https://ordinals.com/content/${id}`;
              return <audio src={src} controls style={{ width: '100%' }} />;
            }

            // 3D / Model
            if (ct.startsWith('model/')) {
              const href = `https://ordinals.com/content/${id}`;
              return (
                <a href={href} target="_blank" rel="noopener noreferrer" className="btn">
                  Open 3D Model ↗
                </a>
              );
            }

            // Bitmap / Parcel
            if (data?.kind === 'text' && data.text) {
              const parsed = parseBitmapOrParcelContent(data.text);
              if (parsed.kind === 'bitmap') {
                return (
                  <Suspense fallback={<div style={{ color: '#aaa' }}>Rendering…</div>}>
                    <BitmapRenderer blockNumber={parsed.bitmapNumber} measureKey="modal" />
                  </Suspense>
                );
              }
              if (parsed.kind === 'parcel') {
                return (
                  <Suspense fallback={<div style={{ color: '#aaa' }}>Rendering…</div>}>
                    <BitmapRenderer
                      blockNumber={parsed.bitmapNumber}
                      highlightParcels={[parsed.parcelNumber]}
                      measureKey="modal"
                    />
                  </Suspense>
                );
              }
            }

            // Images
            if (ct.startsWith('image/')) {
              if (ct.includes('svg')) {
                const src = `https://ordinals.com/content/${id}`;
                return (
                  <iframe
                    src={src}
                    style={{ width: '100%', height: 400, border: 'none', borderRadius: 8 }}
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

            // Text fallback
            return (
              <pre
                className="wrap-anywhere"
                style={{ whiteSpace: 'pre-wrap', fontSize: 12, maxHeight: '100%', overflow: 'auto', width: '100%' }}
              >
                {text || 'Loading…'}
              </pre>
            );
          })()}
        </div>

        {/* Action buttons */}
        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <a
            href={`https://ordinals.com/inscription/${id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary"
            style={{ flex: 1, textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
          >
            View on Ordinals.com ↗
          </a>
          <button onClick={onClose} style={{ 
            flex: 1,
            background: 'linear-gradient(180deg, var(--accent), var(--accent-2))',
            color: '#111',
            border: 'none',
            borderRadius: 10,
            padding: '10px 14px',
            cursor: 'pointer',
            fontWeight: 700,
            boxShadow: '0 8px 18px rgba(255,122,24,0.25)',
          }}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function pickRareIcon(cat: string): string {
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
