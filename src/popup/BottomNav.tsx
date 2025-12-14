import React from 'react';

type Props = {
  onSendBtc: () => void;
  onSendAsset: () => void;
  onAddToVault?: () => void;
  selectionMode?: boolean;
  selectionCount?: number;
  onCancelSelection?: () => void;
  onContinueSelection?: () => void;
  selectionPurpose?: 'send' | 'vault' | null;
  onConfirmVaultSelection?: () => void;
};
export default function BottomNav({ onSendBtc, onSendAsset, onAddToVault, selectionMode = false, selectionCount = 0, onCancelSelection, onContinueSelection, selectionPurpose = null, onConfirmVaultSelection }: Props) {
  return (
    <nav className="bottom-nav" role="navigation" aria-label="Wallet actions">
      {!selectionMode ? (
        <>
          <button className="bottom-nav-btn" onClick={onSendBtc} aria-label="Send BTC" title="Send BTC">
            <span className="icon" aria-hidden>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/>
              </svg>
            </span>
            <span>BTC</span>
          </button>
          <button className="bottom-nav-btn" onClick={onSendAsset} aria-label="Send Asset" title="Send Asset">
            <span className="icon" aria-hidden>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M21 16V8a2 2 0 0 0-1.106-1.789l-7-3.889a2 2 0 0 0-1.788 0l-7 3.889A2 2 0 0 0 3 8v8a2 2 0 0 0 1.106 1.789l7 3.889a2 2 0 0 0 1.788 0l7-3.889A2 2 0 0 0 21 16zM11 4.277 18.197 8 12 11.723 4.803 8 11 4.277zM5 9.848l6 3.333V20l-6-3.333V9.848zM13 20v-6.819l6-3.333V16.667L13 20z"/>
              </svg>
            </span>
            <span>Asset</span>
          </button>
          {onAddToVault && (
            <button className="bottom-nav-btn" onClick={onAddToVault} aria-label="Add to Vault" title="Add to Vault">
              <span className="icon" aria-hidden>
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                  <path d="M12 2a10 10 0 1 0 10 10A10.011 10.011 0 0 0 12 2zm1 15h-2v-4H7v-2h4V7h2v4h4v2h-4z"/>
                </svg>
              </span>
              <span>Vault</span>
            </button>
          )}
        </>
      ) : (
        <>
          <button className="bottom-nav-btn" onClick={onCancelSelection} aria-label="Cancel asset selection" title="Cancel">
            <span className="icon" aria-hidden>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round"/>
              </svg>
            </span>
          </button>
          {selectionPurpose === 'vault' ? (
            <button className="bottom-nav-btn" onClick={onConfirmVaultSelection} disabled={selectionCount <= 0} aria-label="Confirm add to vault" title="Confirm vault selection">
              <span className="icon" aria-hidden>
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                  <path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/>
                </svg>
              </span>
              <span>{selectionCount > 0 ? `(${selectionCount})` : 'Confirm'}</span>
            </button>
          ) : (
            <button className="bottom-nav-btn" onClick={onContinueSelection} disabled={selectionCount <= 0} aria-label="Continue with selected assets" title="Continue with selection">
              <span className="icon" aria-hidden>
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                  <path d="M8 5l8 7-8 7V5z"/>
                </svg>
              </span>
              <span>{selectionCount > 0 ? `(${selectionCount})` : 'Continue'}</span>
            </button>
          )}
        </>
      )}
    </nav>
  );
}
