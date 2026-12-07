import React, { useState } from 'react';
import OrdinalsTab from './OrdinalsTab';
import RunesTab from './RunesTab';
import OtherOpsTab from './OtherOpsTab';
import SpendableTab from './SpendableTab';
import LoadingSkeleton from './components/LoadingSkeleton';

const TABS = [
  { label: 'Ordinals', component: OrdinalsTab },
  { label: 'Runes', component: RunesTab },
  { label: 'Other', component: OtherOpsTab },
  { label: 'Spendable', component: SpendableTab },
];

export default function WalletTabs({
  utxoData,
  assetSelectionMode = false,
  selectedAssetKeys = [],
  onToggleAssetSelect,
  onSetAssetDestination,
}: {
  utxoData: any[];
  assetSelectionMode?: boolean;
  selectedAssetKeys?: string[];
  onToggleAssetSelect?: (outpoint: string, assetType?: string) => void;
  onSetAssetDestination?: (outpoint: string, to: string) => void;
}) {
  const [activeTab, setActiveTab] = useState(0);
  const ActiveComponent = TABS[activeTab].component;

  return (
    <div>
      <div className="tabs">
        {TABS.map((tab, idx) => (
          <button
            key={tab.label}
            onClick={() => setActiveTab(idx)}
            className={`tab ${idx === activeTab ? 'active' : ''}`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="tab-panel">
        {/* Show loading skeleton when data hasn't loaded yet */}
        {(!utxoData || utxoData.length === 0) && ActiveComponent !== OtherOpsTab ? (
          <LoadingSkeleton cards={3} />
        ) : (
          <>
        {ActiveComponent === OrdinalsTab && (
          <OrdinalsTab
            utxoData={utxoData}
            selectionMode={assetSelectionMode}
            selectedKeys={selectedAssetKeys}
            onToggleSelect={(op: string) => onToggleAssetSelect && onToggleAssetSelect(op, 'inscription')}
            onSetDestination={onSetAssetDestination}
          />
        )}
        {ActiveComponent === RunesTab && (
          <RunesTab
            utxoData={utxoData}
            selectionMode={assetSelectionMode}
            selectedKeys={selectedAssetKeys}
            onToggleSelect={(op: string) => onToggleAssetSelect && onToggleAssetSelect(op, 'rune')}
            onSetDestination={onSetAssetDestination}
          />
        )}
        {ActiveComponent === OtherOpsTab && <OtherOpsTab utxoData={utxoData} />}
        {ActiveComponent === SpendableTab && <SpendableTab utxoData={utxoData} />}
          </>
        )}
      </div>
    </div>
  );
}
