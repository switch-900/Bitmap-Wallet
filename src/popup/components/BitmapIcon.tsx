import React from 'react';

type Props = {
  size?: number | string;
  className?: string;
  title?: string;
};

/**
 * Inline SVG component for the Bitmap icon.
 * Note: The manifest icons must be PNG; this SVG is intended for UI usage inside the popup/options pages.
 */
export default function BitmapIcon({ size = 16, className, title = 'Bitmap' }: Props) {
  const px = typeof size === 'number' ? `${size}px` : size;
  // Keep gradient ids local to avoid collisions if multiple icons on page
  const gid = React.useId?.() || 'innerFill';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 13 14"
      width={px}
      height={px}
      aria-label={title}
      role="img"
      className={className}
    >
      <title>{title}</title>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ff993b" />
          <stop offset="100%" stopColor="#ff7b19" />
        </linearGradient>
      </defs>
      <g>
        <rect x="0" y="0" width="4.5" height="4.5" rx="0.5" fill={`url(#${gid})`} />
        <rect x="5.2" y="0" width="6.5" height="6.5" rx="0.5" fill={`url(#${gid})`} />
        <rect x="0" y="5.2" width="4.5" height="4.5" rx="0.5" fill={`url(#${gid})`} />
        <rect x="5.2" y="7.2" width="3.5" height="3.5" rx="0.5" fill={`url(#${gid})`} />
        <rect x="9.2" y="7.2" width="2.5" height="2.5" rx="0.5" fill={`url(#${gid})`} />
        <rect x="0" y="10.4" width="2.5" height="2.5" rx="0.5" fill={`url(#${gid})`} />
      </g>
    </svg>
  );
}
