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
          <button className="bottom-nav-btn" onClick={onSendBtc} aria-label="Send BTC">
            <span className="icon" aria-hidden>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/>
              </svg>
            </span>
            <span>Send BTC</span>
          </button>
          <button className="bottom-nav-btn" onClick={onSendAsset} aria-label="Send Asset">
            <span className="icon" aria-hidden>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M21 16V8a2 2 0 0 0-1.106-1.789l-7-3.889a2 2 0 0 0-1.788 0l-7 3.889A2 2 0 0 0 3 8v8a2 2 0 0 0 1.106 1.789l7 3.889a2 2 0 0 0 1.788 0l7-3.889A2 2 0 0 0 21 16zM11 4.277 18.197 8 12 11.723 4.803 8 11 4.277zM5 9.848l6 3.333V20l-6-3.333V9.848zM13 20v-6.819l6-3.333V16.667L13 20z"/>
              </svg>
            </span>
            <span>Send Asset</span>
          </button>
        </>
      ) : (
        <>
          <button className="bottom-nav-btn" onClick={onCancelSelection} aria-label="Cancel asset selection">
            <span className="icon" aria-hidden>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round"/>
              </svg>
            </span>
            <span>Cancel</span>
          </button>
          <button className="bottom-nav-btn" onClick={onContinueSelection} disabled={selectionCount <= 0} aria-label="Continue with selected assets">
            <span className="icon" aria-hidden>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M8 5l8 7-8 7V5z"/>
              </svg>
            </span>
            <span>Continue {selectionCount > 0 ? `(${selectionCount})` : ''}</span>
          </button>
        </>
      )}
    </nav>
  );
}
