/**
 * btcapi - Inpage Script
 * Exposes window.btcapi for inscriptions to access Bitcoin/Ordinals APIs
 */

(function() {
  'use strict';
  
  const DEBUG = false; // Set to true only for local development
  
  function log(...args: any[]) {
    if (DEBUG) console.log('[btcapi]', ...args);
  }
  
  /**
   * Send message to content script (which forwards to background)
   */
  async function sendToExtension(action: string, data: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      const requestId = Math.random().toString(36).substring(7);
      
      window.postMessage({
        source: 'btcapi-page',
        requestId,
        action,
        data
      }, '*');
      
      const listener = (event: MessageEvent) => {
        if (event.data.source === 'btcapi-content' && 
            event.data.requestId === requestId) {
          window.removeEventListener('message', listener);
          
          if (event.data.success) {
            resolve(event.data.data);
          } else {
            reject(new Error(event.data.error || 'Unknown error'));
          }
        }
      };
      
      window.addEventListener('message', listener);
      
      setTimeout(() => {
        window.removeEventListener('message', listener);
        reject(new Error('Request timeout'));
      }, 30000);
    });
  }
  
  /**
   * Block update callbacks
   */
  const blockCallbacks = new Map<string, Function>();
  
  /**
   * Listen for block updates from background
   */
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.data.source === 'btcapi-content' && event.data.type === 'BLOCK_UPDATE') {
      const network = event.data.network || 'mainnet';
      const callback = blockCallbacks.get(network);
      if (callback) {
        try {
          callback(event.data.data);
        } catch (error) {
          log('Block callback error:', error);
        }
      }
    }
  });
  
  /**
   * Main API object - window.btcapi
   */
  const btcapi = {
    /**
     * Nexus-style health check
     */
    async health(): Promise<any> {
      log('health');
      return await sendToExtension('health', {});
    },

    /**
     * Get extension version
     */
    async getVersion(): Promise<string> {
      try {
        const result = await sendToExtension('getVersion', {});
        return result.version;
      } catch (error) {
        log('getVersion failed:', error);
        return '4.0.0';
      }
    },
    
    /**
     * Get address UTXOs
     */
    async getAddressUtxos(address: string, network = 'mainnet'): Promise<any> {
      log('getAddressUtxos:', address);
      return await sendToExtension('getAddressUtxos', { address, network });
    },

    /**
     * Nexus-style: utxo (includes address field in results)
     */
    async utxo(address: string, network = 'mainnet'): Promise<any> {
      log('utxo:', address);
      return await sendToExtension('utxo', { address, network });
    },

    /**
     * Nexus-style: complete (multi-address UTXOs + fee estimates)
     * addressParam can be a single address or comma-separated list.
     */
    async complete(addressParam: string, network = 'mainnet'): Promise<any> {
      log('complete');
      return await sendToExtension('complete', { addressParam, network });
    },
    
    /**
     * Get transaction details
     */
    async getTransaction(txid: string, network = 'mainnet'): Promise<any> {
      log('getTransaction:', txid);
      return await sendToExtension('getTransaction', { txid, network });
    },

    /**
     * Nexus-style: tx
     */
    async tx(txid: string, network = 'mainnet'): Promise<any> {
      log('tx:', txid);
      return await sendToExtension('tx', { txid, network });
    },
    
    /**
     * Get transaction hex
     */
    async getTransactionHex(txid: string, network = 'mainnet'): Promise<string> {
      log('getTransactionHex:', txid);
      return await sendToExtension('getTransactionHex', { txid, network });
    },

    /**
     * Nexus-style: tx-hex
     */
    async txHex(txid: string, network = 'mainnet'): Promise<any> {
      log('txHex:', txid);
      return await sendToExtension('tx-hex', { txid, network });
    },

    /**
     * Nexus-style: tx-status
     */
    async txStatus(txid: string, network = 'mainnet'): Promise<any> {
      log('txStatus:', txid);
      return await sendToExtension('tx-status', { txid, network });
    },
    
    /**
     * Get block by hash
     */
    async getBlock(hash: string, network = 'mainnet'): Promise<any> {
      log('getBlock:', hash);
      return await sendToExtension('getBlock', { hash, network });
    },

    /**
     * Nexus-style: block by hash or height
     */
    async block(hashOrHeight: string, network = 'mainnet'): Promise<any> {
      log('block:', hashOrHeight);
      return await sendToExtension('block', { hash: hashOrHeight, network });
    },

    /**
     * Nexus-style: block txs (prefers Blockstream all-at-once)
     */
    async blockTxs(blockHash: string, network = 'mainnet'): Promise<any> {
      log('blockTxs:', blockHash);
      return await sendToExtension('block-txs', { blockHash, network });
    },

    /**
     * Nexus-style: current block height
     */
    async blockHeight(network = 'mainnet'): Promise<any> {
      log('blockHeight');
      return await sendToExtension('block-height', { network });
    },
    
    /**
     * Get block with full transaction details (from blockchain.info)
     * Includes all tx data in one call - perfect for bitmap rendering
     */
    async getBlockWithTxs(blockNumber: number): Promise<any> {
      log('getBlockWithTxs:', blockNumber);
      return await sendToExtension('getBlockWithTxs', { blockNumber });
    },
    
    /**
     * Get block at height
     */
    async getBlockAtHeight(height: number, network = 'mainnet'): Promise<string> {
      log('getBlockAtHeight:', height);
      return await sendToExtension('getBlockAtHeight', { height, network });
    },
    
    /**
     * Get fee rates
     */
    async getFeeRates(network = 'mainnet'): Promise<any> {
      log('getFeeRates');
      return await sendToExtension('getFeeRates', { network });
    },

    /**
     * Nexus-style: fee-estimates (fast/medium/slow)
     */
    async feeEstimates(network = 'mainnet'): Promise<any> {
      log('feeEstimates');
      return await sendToExtension('fee-estimates', { network });
    },

    /**
     * Nexus-style: mempool-info
     */
    async mempoolInfo(network = 'mainnet'): Promise<any> {
      log('mempoolInfo');
      return await sendToExtension('mempool-info', { network });
    },
    
    /**
     * Broadcast transaction
     */
    async broadcastTransaction(txHex: string, network = 'mainnet'): Promise<string> {
      log('broadcastTransaction');
      return await sendToExtension('broadcastTransaction', { txHex, network });
    },

    /**
     * Nexus-style: push (returns {txid, provider, network})
     */
    async push(txHex: string, network = 'mainnet'): Promise<any> {
      log('push');
      return await sendToExtension('push', { txHex, network });
    },

    /**
     * Nexus-style: push-package (sequential broadcast)
     */
    async pushPackage(transactions: string[], waitMs = 3000, network = 'mainnet'): Promise<any> {
      log('pushPackage');
      return await sendToExtension('push-package', { transactions, waitMs, network });
    },

    /**
     * Nexus-style: address-txs (confirmed)
     */
    async addressTxs(address: string, network = 'mainnet'): Promise<any> {
      log('addressTxs:', address);
      return await sendToExtension('address-txs', { address, network });
    },

    /**
     * Nexus-style: address-txs-mempool
     */
    async addressTxsMempool(address: string, network = 'mainnet'): Promise<any> {
      log('addressTxsMempool:', address);
      return await sendToExtension('address-txs-mempool', { address, network });
    },
    
    /**
     * Get ordinals data for UTXO
     */
    async getOrdinals(outpoint: string): Promise<any> {
      log('getOrdinals:', outpoint);
      return await sendToExtension('getOrdinals', { outpoint });
    },
    
    /**
     * Get inscription details
     */
    async getInscription(inscriptionId: string): Promise<any> {
      log('getInscription:', inscriptionId);
      return await sendToExtension('getInscription', { inscriptionId });
    },
    
    /**
     * Get sat information
     */
    async getSat(satNumber: number): Promise<any> {
      log('getSat:', satNumber);
      return await sendToExtension('getSat', { satNumber });
    },
    
    /**
     * Fetch any URL without CORS restrictions
     */
    async fetch(url: string, options: any = {}): Promise<any> {
      log('fetch:', url);
      return await sendToExtension('fetch', { url, options });
    },

    /**
     * Nexus-style: inscribe estimate (rough, dependency-free)
     */
    async inscribeEstimate(payload: any): Promise<any> {
      log('inscribeEstimate');
      return await sendToExtension('inscribe/estimate', { payload });
    },

    /**
     * Nexus-style: inscribe build (acknowledge/validate)
     */
    async inscribeBuild(payload: any): Promise<any> {
      log('inscribeBuild');
      return await sendToExtension('inscribe/build', { payload });
    },

    /**
     * Nexus-style: inscribed/{id}.js equivalent
     */
    async inscribedJs(inscriptionId: string): Promise<any> {
      log('inscribedJs:', inscriptionId);
      return await sendToExtension('inscribed', { inscriptionId });
    },
    
    /**
     * Clear cache
     */
    async clearCache(): Promise<any> {
      log('clearCache');
      return await sendToExtension('clearCache', {});
    },
    
    /**
     * Subscribe to block updates
     */
    async subscribeToBlocks(callback: Function, network = 'mainnet'): Promise<void> {
      log('subscribeToBlocks:', network);
      
      // Store callback
      blockCallbacks.set(network, callback);
      
      // Tell background to start WebSocket
      await sendToExtension('subscribeToBlocks', { network });
    },
    
    /**
     * Unsubscribe from block updates
     */
    async unsubscribeFromBlocks(network = 'mainnet'): Promise<void> {
      log('unsubscribeFromBlocks:', network);
      
      // Remove callback
      blockCallbacks.delete(network);
      
      // Tell background to close WebSocket
      await sendToExtension('unsubscribeFromBlocks', { network });
    }
  };
  
  // Expose window.btcapi
  (window as any).btcapi = btcapi;
  
  // Also expose global convenience functions
  (window as any).getAddressUtxos = btcapi.getAddressUtxos.bind(btcapi);
  (window as any).utxo = btcapi.utxo.bind(btcapi);
  (window as any).complete = btcapi.complete.bind(btcapi);
  (window as any).getTransaction = btcapi.getTransaction.bind(btcapi);
  (window as any).tx = btcapi.tx.bind(btcapi);
  (window as any).getTransactionHex = btcapi.getTransactionHex.bind(btcapi);
  (window as any).txHex = btcapi.txHex.bind(btcapi);
  (window as any).txStatus = btcapi.txStatus.bind(btcapi);
  (window as any).getBlock = btcapi.getBlock.bind(btcapi);
  (window as any).block = btcapi.block.bind(btcapi);
  (window as any).blockTxs = btcapi.blockTxs.bind(btcapi);
  (window as any).blockHeight = btcapi.blockHeight.bind(btcapi);
  (window as any).getBlockWithTxs = btcapi.getBlockWithTxs.bind(btcapi);
  (window as any).getBlockAtHeight = btcapi.getBlockAtHeight.bind(btcapi);
  (window as any).getFeeRates = btcapi.getFeeRates.bind(btcapi);
  (window as any).feeEstimates = btcapi.feeEstimates.bind(btcapi);
  (window as any).mempoolInfo = btcapi.mempoolInfo.bind(btcapi);
  (window as any).broadcastTransaction = btcapi.broadcastTransaction.bind(btcapi);
  (window as any).push = btcapi.push.bind(btcapi);
  (window as any).pushPackage = btcapi.pushPackage.bind(btcapi);
  (window as any).addressTxs = btcapi.addressTxs.bind(btcapi);
  (window as any).addressTxsMempool = btcapi.addressTxsMempool.bind(btcapi);
  (window as any).inscribeEstimate = btcapi.inscribeEstimate.bind(btcapi);
  (window as any).inscribeBuild = btcapi.inscribeBuild.bind(btcapi);
  (window as any).inscribedJs = btcapi.inscribedJs.bind(btcapi);
  (window as any).getOrdinals = btcapi.getOrdinals.bind(btcapi);
  (window as any).getInscription = btcapi.getInscription.bind(btcapi);
  (window as any).getSat = btcapi.getSat.bind(btcapi);
  (window as any).subscribeToBlocks = btcapi.subscribeToBlocks.bind(btcapi);
  (window as any).unsubscribeFromBlocks = btcapi.unsubscribeFromBlocks.bind(btcapi);
  
  log('window.btcapi and global functions injected');
  
  // Log version on startup
  btcapi.getVersion().then(version => {
    log('✅ btcapi v' + version + ' active');
    log('📡 Bitcoin/Ordinals data available');
    log('🌐 Universal CORS proxy enabled');
    log('✨ Global functions: getBlock(), getTransaction(), etc.');
  }).catch(err => {
    log('Failed to get version:', err);
  });
  
})();
