import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MondrianLayout, getSquareSize } from './mondrian';

// Simple in-memory caches by block number for reuse across instances in the popup lifetime
const blockCache = new Map<number, any>();
const patternCache = new Map<number, { slots: any[]; width: number; height: number; txCount: number; amounts?: number[] }>();

async function fetchBlock(blockNumber: number) {
  // Use btcapi if available (when extension is active), fallback to blockchain.info
  if (typeof (window as any).btcapi !== 'undefined') {
    return await (window as any).btcapi.getBlockWithTxs(blockNumber);
  } else {
    // Fallback to direct fetch (for dev mode or when extension isn't loaded)
    const res = await fetch(`https://blockchain.info/rawblock/${blockNumber}?cors=true`);
    if (!res.ok) throw new Error(`Failed to fetch block ${blockNumber}`);
    return res.json();
  }
}

export interface BitmapRendererProps {
  blockNumber: number;
  highlightParcels?: number[]; // 0-based transaction indices to highlight
  /**
   * Size of the square viewport in px. If omitted or set to 'auto',
   * the renderer will fluidly fit to the container width.
   */
  size?: number | 'auto';
  /**
   * Optional key to force a fresh measurement of the container when toggling layouts
   * (e.g., expanding/collapsing a grid cell). Changing this value will recalc sizing
   * without re-fetching the block.
   */
  measureKey?: any;
  className?: string;
}

export default function BitmapRenderer({ blockNumber, highlightParcels = [], size = 'auto', measureKey, className }: BitmapRendererProps) {
  // Seed initial state from cache to avoid flicker and recompute on siblings
  const cached = patternCache.get(blockNumber);
  const [slots, setSlots] = useState<any[]>(cached?.slots || []);
  const [layoutSize, setLayoutSize] = useState<{ width: number; height: number } | null>(cached ? { width: cached.width, height: cached.height } : null);
  const [txCount, setTxCount] = useState<number>(cached?.txCount || 0);
  const [amounts, setAmounts] = useState<number[]>(cached?.amounts || []); // satoshi amounts per tx, parallel to slots order
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number | null>(null);
  // visual gap (in pixels) between squares AFTER integer layout is computed
  const GAP = 2; // keep small to minimize distortion of 1x1s

  // Limit highlights to valid transaction indices (parcel indices)
  const highlightSet = useMemo(() => {
    const s = new Set<number>();
    const max = Math.max(0, txCount - 1);
    for (const i of highlightParcels) {
      if (typeof i === 'number' && i >= 0 && i <= max) s.add(i);
    }
    return s;
  }, [highlightParcels, txCount]);

  useEffect(() => {
    let alive = true;
    async function run() {
      setError(null);
      // Serve from pattern cache immediately when available
      const existing = patternCache.get(blockNumber);
      if (existing) {
        if (!alive) return;
        setSlots(existing.slots);
        setLayoutSize({ width: existing.width, height: existing.height });
        setTxCount(existing.txCount);
        setAmounts(existing.amounts || []);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        let block = blockCache.get(blockNumber);
        if (!block) {
          block = await fetchBlock(blockNumber);
          blockCache.set(blockNumber, block);
        }
        const txs = Array.isArray(block?.tx) ? block.tx : [];
        // Compute per-tx total output value in satoshis; use for both sizing and titles
        const amountsSats: number[] = txs.map((tx: any) => tx.out.reduce((s: number, o: any) => s + (o?.value || 0), 0));
        const sizes = amountsSats.map((amt: number) => getSquareSize(amt));
        const mondrian = new MondrianLayout(sizes);
        const snapshot = { slots: mondrian.slots, width: mondrian.width, height: mondrian.height, txCount: txs.length, amounts: amountsSats };
        patternCache.set(blockNumber, snapshot);
        if (!alive) return;
        setSlots(snapshot.slots);
        setLayoutSize({ width: snapshot.width, height: snapshot.height });
        setTxCount(snapshot.txCount);
        setAmounts(snapshot.amounts || []);
      } catch (e: any) {
        if (!alive) return;
        setError(e?.message || 'Failed to render bitmap');
      } finally {
        if (alive) setLoading(false);
      }
    }
    run();
    return () => { alive = false; };
  }, [blockNumber]);

  // Fluid sizing: observe container width and fit the canvas square to it
  useEffect(() => {
    if (size !== 'auto') return; // only when fluid
    const el = wrapperRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cw = Math.floor(entry.contentRect.width);
        if (cw > 0) setContainerWidth(cw);
      }
    });
    ro.observe(el);
    // initialize once and re-measure next frame to capture post-layout grid changes
    setContainerWidth(Math.floor(el.getBoundingClientRect().width));
    const raf = requestAnimationFrame(() => {
      if (wrapperRef.current) {
        setContainerWidth(Math.floor(wrapperRef.current.getBoundingClientRect().width));
      }
    });
    return () => { ro.disconnect(); cancelAnimationFrame(raf); };
  }, [size, measureKey]);

  // Fluid viewport: follow container width with virtually no minimum, allowing tiny renders if needed
  const viewport = typeof size === 'number'
    ? size
    : Math.max(1, containerWidth || 1);

  if (loading) return (
    <div ref={wrapperRef} className={className} style={{ width: '100%' }}>
      <div style={{ width: viewport, height: viewport, display: 'grid', placeItems: 'center', margin: '0 auto' }}>Loading…</div>
    </div>
  );
  if (error) return (
    <div ref={wrapperRef} className={className} style={{ width: '100%' }}>
      <div style={{ width: viewport, height: viewport, color: 'tomato', display: 'grid', placeItems: 'center', margin: '0 auto' }}>Error: {error}</div>
    </div>
  );
  if (!layoutSize) return <div ref={wrapperRef} className={className} style={{ width: '100%' }} />;

  // Scale to fit original Mondrian layout exactly; visual gaps are applied post-layout without
  // altering scaling, preserving the original design proportions.
  const scale = Math.min(
    viewport / layoutSize.width,
    viewport / layoutSize.height
  );

  // Compute inner content size (in pixels) after scaling, using floor to avoid overflow
  const innerW = Math.floor(layoutSize.width * scale);
  const innerH = Math.floor(layoutSize.height * scale);
  // Center the content within the square viewport; outer visual gaps are already implicit
  // via gapHalf added to each side of the pattern bounds.
  const baseLeft = Math.floor((viewport - innerW) / 2);
  const baseTop = Math.floor((viewport - innerH) / 2);

  return (
    <div ref={wrapperRef} className={className} style={{ width: '100%' }}>
      <div
        style={{
          width: viewport,
          height: viewport,
          margin: '0 auto',
          position: 'relative',
          background: 'black',
          borderRadius: 0,
          overflow: 'hidden',
          // reduce inner padding to maximize render area
          boxShadow: '0 0 0 0 transparent'
        }}
      >
      {slots.map((slot: any, i: number) => {
        const hasHighlights = highlightSet.size > 0;
        const isHighlighted = highlightSet.has(i);
        const baseColor = '#f79a27';
        const dimColor = '#2f2f2f'; // gray out non-parcel blocks when viewing a parcel
        const bg = isHighlighted ? '#00e5ff' /* cyan for parcels */ : (hasHighlights ? dimColor : baseColor);
        // integer rounding to avoid blurry edges; apply uniform GAP post layout
        const gapHalf = GAP / 2;
        const left = baseLeft + gapHalf + Math.floor(slot.position.x * scale);
        const top = baseTop + gapHalf + Math.floor(slot.position.y * scale);
        const width = Math.max(0, Math.floor(slot.size * scale) - GAP);
        const height = Math.max(0, Math.floor(slot.size * scale) - GAP);
        const amt = amounts && amounts[i] != null ? amounts[i] : undefined;
        const title = amt != null ? `Parcel ${i} — ${formatBtc(amt)}` : `Parcel ${i}`;
        return (
          <div
            key={i}
            title={title}
            style={{
              position: 'absolute',
              left: `${left}px`,
              top: `${top}px`,
              width: `${width}px`,
              height: `${height}px`,
              backgroundColor: bg,
              transition: 'background-color 120ms ease-out'
            }}
            onMouseEnter={(e) => {
              const el = e.currentTarget as HTMLDivElement;
              el.style.backgroundColor = isHighlighted ? '#00d0eb' : (hasHighlights ? '#3a3a3a' : '#ff9f3d');
            }}
            onMouseLeave={(e) => ((e.currentTarget as HTMLDivElement).style.backgroundColor = bg)}
          />
        );
      })}
      </div>
    </div>
  );
}

function formatBtc(sats: number): string {
  const btc = sats / 1e8;
  // Show up to 8 decimals but trim trailing zeros automatically
  return `${btc.toLocaleString(undefined, { maximumFractionDigits: 8 })} BTC`;
}
