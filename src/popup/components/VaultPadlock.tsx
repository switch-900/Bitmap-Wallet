import React from 'react';
import { isAssetVaulted } from '../../utils/vault';

type Props = {
  outpoint: string;
  style?: React.CSSProperties; // optional style override
  className?: string;
  title?: string;
};

/**
 * VaultPadlock
 * Reusable badge that overlays a padlock icon when the given outpoint is vaulted.
 * Positioned absolutely by default in the top-left corner. Pass a custom style to override.
 */
export default function VaultPadlock({ outpoint, style, className, title = 'Vaulted' }: Props) {
  const [vaulted, setVaulted] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const v = await isAssetVaulted(outpoint);
        if (alive) setVaulted(v);
      } catch {
        if (alive) setVaulted(false);
      }
    })();
    return () => { alive = false; };
  }, [outpoint]);
  if (!vaulted) return null;
  return (
    <span
      title={title}
      className={className}
      style={{ position: 'absolute', top: 6, left: 6, zIndex: 2, background: 'rgba(0,0,0,0.35)', borderRadius: 8, padding: '2px 4px', display: 'inline-flex', alignItems: 'center', ...(style || {}) }}
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden>
        <path d="M12 1a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V6a5 5 0 0 0-5-5zm-3 8V6a3 3 0 1 1 6 0v3H9z"/>
      </svg>
    </span>
  );
}
