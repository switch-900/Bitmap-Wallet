import React from 'react';

/**
 * Shimmer loading skeleton for tab panels.
 * Shows placeholder blocks that pulse to indicate loading state.
 */
export function SkeletonRow({ width = '100%', height = 16 }: { width?: string | number; height?: number }) {
  return (
    <div
      className="skeleton-shimmer"
      style={{
        width,
        height,
        borderRadius: 6,
        background: 'linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.08) 50%, rgba(255,255,255,0.04) 75%)',
        backgroundSize: '200% 100%',
        animation: 'shimmer 1.5s ease-in-out infinite',
      }}
    />
  );
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div
      className="card"
      style={{
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <SkeletonRow width="40%" height={14} />
      {Array.from({ length: lines - 1 }).map((_, i) => (
        <SkeletonRow key={i} width={`${60 + Math.random() * 30}%`} height={12} />
      ))}
    </div>
  );
}

export default function LoadingSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0' }}>
      {Array.from({ length: cards }).map((_, i) => (
        <SkeletonCard key={i} lines={i === 0 ? 2 : 3} />
      ))}
    </div>
  );
}
