import React from 'react';

/** Shared BitmapWallet logo SVG — avoids duplication across Unlock, Onboarding, App header. */
export default function BrandLogo({ size = 28 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 13 14"
      width={size}
      height={size * (14 / 13)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="bwLogoGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ff993b" />
          <stop offset="100%" stopColor="#ff7b19" />
        </linearGradient>
      </defs>
      <g>
        <rect x="0" y="0" width="4.5" height="4.5" rx="0.5" fill="url(#bwLogoGrad)" />
        <rect x="5.2" y="0" width="6.5" height="6.5" rx="0.5" fill="url(#bwLogoGrad)" />
        <rect x="0" y="5.2" width="4.5" height="4.5" rx="0.5" fill="url(#bwLogoGrad)" />
        <rect x="5.2" y="7.2" width="3.5" height="3.5" rx="0.5" fill="url(#bwLogoGrad)" />
        <rect x="9.2" y="7.2" width="2.5" height="2.5" rx="0.5" fill="url(#bwLogoGrad)" />
        <rect x="0" y="10.4" width="2.5" height="2.5" rx="0.5" fill="url(#bwLogoGrad)" />
      </g>
    </svg>
  );
}
