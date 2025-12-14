import React, { useState } from 'react';
import OrdinalsTab from './OrdinalsTab';
import RunesTab from './RunesTab';
import RareSatsTab from './RareSats/RareSatsTab';
import AlkanesTab from './AlkanesTab';
import OtherOpsTab from './OtherOpsTab';
import SpendableTab from './SpendableTab';
import VaultTab from './VaultTab';

const TABS = [
  { label: 'Ordinals', component: OrdinalsTab },
  { label: 'Runes', component: RunesTab },
  { label: 'Rare Sats', component: RareSatsTab },
  { label: 'Alkanes', component: AlkanesTab },
  { label: 'Other Ops', component: OtherOpsTab },
  { label: 'Spendable UTXOs', component: SpendableTab },
  { label: 'Vault', component: VaultTab },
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
        {ActiveComponent === OrdinalsTab && (
          <OrdinalsTab
            utxoData={utxoData}
            selectionMode={assetSelectionMode}
            selectedKeys={selectedAssetKeys}
            onToggleSelect={(op: string) => onToggleAssetSelect && onToggleAssetSelect(op, 'inscription')}
            onSetDestination={onSetAssetDestination}
          />
        )}
        {ActiveComponent === RareSatsTab && (
          <RareSatsTab
            utxoData={utxoData}
            selectionMode={assetSelectionMode}
            selectedKeys={selectedAssetKeys}
            onToggleSelect={(op: string) => onToggleAssetSelect && onToggleAssetSelect(op, 'rare-sat')}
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
        {ActiveComponent === AlkanesTab && (
          <AlkanesTab
            utxoData={utxoData}
            selectionMode={assetSelectionMode}
            selectedKeys={selectedAssetKeys}
            onToggleSelect={(op: string) => onToggleAssetSelect && onToggleAssetSelect(op, 'alkane')}
            onSetDestination={onSetAssetDestination}
          />
        )}
        {ActiveComponent === OtherOpsTab && <OtherOpsTab utxoData={utxoData} />}
        {ActiveComponent === SpendableTab && <SpendableTab utxoData={utxoData} />}
        {ActiveComponent === VaultTab && <VaultTab utxoData={utxoData} />}
      </div>
    </div>
  );
}
