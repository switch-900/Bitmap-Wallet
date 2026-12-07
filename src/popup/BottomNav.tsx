import React from 'react';

type Props = {
  onSendBtc: () => void;
  onSendAsset: () => void;
  selectionMode?: boolean;
  selectionCount?: number;
  onCancelSelection?: () => void;
  onContinueSelection?: () => void;
};
export default function BottomNav({ onSendBtc, onSendAsset, selectionMode = false, selectionCount = 0, onCancelSelection, onContinueSelection }: Props) {
  return (
    <nav className="bottom-nav" role="navigation" aria-label="Wallet actions">
      {!selectionMode ? (
        <>
          <button className="bottom-nav-btn" onClick={onSendBtc} aria-label="Send BTC" title="Send BTC">
            <span>Send BTC</span>
          </button>
          <button className="bottom-nav-btn" onClick={onSendAsset} aria-label="Send Asset" title="Send Asset">
            <span>Send Asset</span>
          </button>
        </>
      ) : (
        <>
          <button className="bottom-nav-btn" onClick={onCancelSelection} aria-label="Cancel asset selection" title="Cancel" style={{ flex: '0 0 auto' }}>
            <span>Cancel</span>
          </button>
          <div style={{ flex: 1, textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: 'var(--muted)', fontWeight: 600 }}>
            {selectionCount > 0 ? `${selectionCount} selected` : 'Select items'}
          </div>
          <button className="bottom-nav-btn" onClick={onContinueSelection} disabled={selectionCount <= 0} aria-label="Continue with selected assets" title="Continue with selection" style={{ flex: '0 0 auto', background: selectionCount > 0 ? 'var(--accent-glow)' : undefined, borderColor: selectionCount > 0 ? 'rgba(255,122,24,0.3)' : undefined }}>
            <span>Send</span>
          </button>
        </>
      )}
    </nav>
  );
}
