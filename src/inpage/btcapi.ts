/**
 * btcapi - Inpage Script
 * Exposes window.btcapi for inscriptions to access Bitcoin/Ordinals APIs
 */

(function() {
  'use strict';
  
  const DEBUG = true;
  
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
     * Get transaction details
     */
    async getTransaction(txid: string, network = 'mainnet'): Promise<any> {
      log('getTransaction:', txid);
      return await sendToExtension('getTransaction', { txid, network });
    },
    
    /**
     * Get transaction hex
     */
    async getTransactionHex(txid: string, network = 'mainnet'): Promise<string> {
      log('getTransactionHex:', txid);
      return await sendToExtension('getTransactionHex', { txid, network });
    },
    
    /**
     * Get block by hash
     */
    async getBlock(hash: string, network = 'mainnet'): Promise<any> {
      log('getBlock:', hash);
      return await sendToExtension('getBlock', { hash, network });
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
     * Broadcast transaction
     */
    async broadcastTransaction(txHex: string, network = 'mainnet'): Promise<string> {
      log('broadcastTransaction');
      return await sendToExtension('broadcastTransaction', { txHex, network });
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
  (window as any).getTransaction = btcapi.getTransaction.bind(btcapi);
  (window as any).getTransactionHex = btcapi.getTransactionHex.bind(btcapi);
  (window as any).getBlock = btcapi.getBlock.bind(btcapi);
  (window as any).getBlockWithTxs = btcapi.getBlockWithTxs.bind(btcapi);
  (window as any).getBlockAtHeight = btcapi.getBlockAtHeight.bind(btcapi);
  (window as any).getFeeRates = btcapi.getFeeRates.bind(btcapi);
  (window as any).broadcastTransaction = btcapi.broadcastTransaction.bind(btcapi);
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
