(function (root) {
  'use strict';

  const SyncAdapter =
    typeof require === 'function' ? require('./syncAdapter') : root && root.SyncAdapter;

  if (!SyncAdapter) {
    throw new Error('SyncAdapter yüklenmeden SwitchableAdapter başlatılamaz');
  }

  const DEFAULT_CONFIG_KEY = 'watchflow_sync';
  const LEGACY_CONFIG_KEY = 'watchflow_config';

  function cleanUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  /**
   * Senkron bağlantı ayarı ({url, token}) için küçük kalıcı depo (localStorage benzeri).
   * Eski sürümlerin `watchflow_config.syncUrl/syncToken` alanları da okunur.
   * @param {{storage?: Storage, key?: string, defaultUrl?: string}} [options]
   */
  function createSyncConfigStore(options = {}) {
    const storage =
      options.storage ||
      (typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null);
    const key = options.key || DEFAULT_CONFIG_KEY;
    const defaultUrl = cleanUrl(options.defaultUrl);

    function read(k) {
      if (!storage) return null;
      try {
        const raw = storage.getItem(k);
        return raw ? JSON.parse(raw) : null;
      } catch (_err) {
        return null;
      }
    }

    return {
      defaultUrl,
      load() {
        const cfg = read(key);
        if (cfg && cfg.token) {
          return { url: cleanUrl(cfg.url) || defaultUrl, token: String(cfg.token) };
        }
        const legacy = read(LEGACY_CONFIG_KEY);
        if (legacy && legacy.syncToken && (legacy.syncUrl || defaultUrl)) {
          return { url: cleanUrl(legacy.syncUrl) || defaultUrl, token: String(legacy.syncToken) };
        }
        return null;
      },
      save(cfg) {
        if (!storage) return;
        if (!cfg) {
          storage.removeItem(key);
          return;
        }
        storage.setItem(key, JSON.stringify({ url: cleanUrl(cfg.url), token: String(cfg.token || '') }));
      }
    };
  }

  /**
   * Yerel adaptörü saran, çalışırken senkronu açıp kapatabilen adaptör.
   * Bağlı değilken her şey yerel adaptöre gider; bağlıyken SyncAdapter devrededir.
   *
   * @param {{
   *   localAdapter: Object,
   *   fetchFn?: Function,
   *   metaStorage?: Storage,
   *   onRemoteChange?: (watchlist: Object) => void,
   *   syncOptions?: Object
   * }} options
   */
  function createSwitchableAdapter(options) {
    if (!options || !options.localAdapter) {
      throw new Error('SwitchableAdapter için localAdapter gereklidir');
    }
    const local = options.localAdapter;
    let remote = null;
    let remoteConfig = null;

    function setRemote(cfg) {
      if (remote && typeof remote.destroy === 'function') remote.destroy();
      remote = null;
      remoteConfig = null;
      if (!cfg || !cfg.url || !cfg.token) return;
      remoteConfig = { url: cleanUrl(cfg.url), token: String(cfg.token) };
      remote = SyncAdapter.createSyncAdapter({
        localAdapter: local,
        remoteUrl: remoteConfig.url,
        getToken: () => remoteConfig && remoteConfig.token,
        fetchFn: options.fetchFn,
        metaStorage: options.metaStorage,
        // Sunucu değişince eski ETag/hash yanlış "değişmedi" kararı vermesin
        metaKey: `watchflow_sync_meta:${remoteConfig.url}${options.profile && options.profile !== 'main' ? `:${options.profile}` : ''}`,
        profile: options.profile,
        onRemoteChange: options.onRemoteChange,
        ...(options.syncOptions || {})
      });
    }

    const cur = () => remote || local;

    return {
      setRemote,
      getRemoteConfig: () => (remoteConfig ? { ...remoteConfig } : null),
      isRemote: () => Boolean(remote),
      loadWatchlist: (...a) => cur().loadWatchlist(...a),
      saveWatchlist: (...a) => cur().saveWatchlist(...a),
      backupWatchlistBeforeImport: (...a) =>
        typeof local.backupWatchlistBeforeImport === 'function'
          ? local.backupWatchlistBeforeImport(...a)
          : false,
      loadSettings: (...a) => local.loadSettings(...a),
      saveSettings: (...a) => local.saveSettings(...a),
      getApiKeys: (...a) => local.getApiKeys(...a),
      saveApiKeys: (...a) => local.saveApiKeys(...a),
      getLastBackupDate: (...a) => local.getLastBackupDate(...a),
      setLastBackupDate: (...a) => local.setLastBackupDate(...a),
      flush: (...a) => (remote ? remote.flush(...a) : Promise.resolve({ skipped: true })),
      syncNow: (...a) => (remote ? remote.syncNow(...a) : local.loadWatchlist()),
      getSyncState: () =>
        remote ? { ...remote.getSyncState(), enabled: true, url: remoteConfig.url } : { enabled: false }
    };
  }

  const SwitchableAdapter = {
    DEFAULT_CONFIG_KEY,
    createSyncConfigStore,
    createSwitchableAdapter
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SwitchableAdapter;
  } else if (root) {
    root.SwitchableAdapter = SwitchableAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
