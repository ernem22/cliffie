(function (root) {
  'use strict';

  const WatchlistCore =
    typeof require === 'function'
      ? require('../core/watchlist-core')
      : root && root.WatchlistCore;

  if (!WatchlistCore) {
    throw new Error('WatchlistCore yüklenmeden BrowserLocalAdapter başlatılamaz');
  }

  const DEFAULT_KEYS = {
    watchlist: 'watchflow_watchlist',
    config: 'watchflow_config',
    apiKeys: 'watchflow_api_keys',
    lastBackup: 'watchflow_last_backup'
  };

  function resolveStorage(storage) {
    if (storage) return storage;
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
    throw new Error('localStorage bulunamadı');
  }

  function safeParseJson(raw, fallback) {
    if (typeof raw !== 'string' || !raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch (_err) {
      return fallback;
    }
  }

  /**
   * Create a localStorage-backed StorageAdapter for offline-first browser usage.
   * @param {{storage?: Storage, keys?: Partial<typeof DEFAULT_KEYS>}} [options]
   */
  function createBrowserLocalAdapter(options = {}) {
    const storage = resolveStorage(options.storage);
    const keys = { ...DEFAULT_KEYS, ...(options.keys || {}) };

    async function loadWatchlist() {
      const raw = storage.getItem(keys.watchlist);
      return WatchlistCore.normalizeWatchlist(raw);
    }

    async function saveWatchlist(watchlist) {
      const normalized = WatchlistCore.normalizeWatchlist(watchlist);
      storage.setItem(keys.watchlist, JSON.stringify(normalized));
    }

    async function loadSettings() {
      const parsed = safeParseJson(storage.getItem(keys.config), {});
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }

    async function saveSettings(settings) {
      const next = settings && typeof settings === 'object' ? settings : {};
      storage.setItem(keys.config, JSON.stringify(next));
    }

    async function getApiKeys() {
      const parsed = safeParseJson(storage.getItem(keys.apiKeys), {});
      return {
        TMDB_API_KEY: parsed && typeof parsed.TMDB_API_KEY === 'string' ? parsed.TMDB_API_KEY : ''
      };
    }

    async function saveApiKeys(apiKeys) {
      const next = {
        TMDB_API_KEY:
          apiKeys && typeof apiKeys.TMDB_API_KEY === 'string' ? apiKeys.TMDB_API_KEY : ''
      };
      storage.setItem(keys.apiKeys, JSON.stringify(next));
    }

    async function getLastBackupDate() {
      const val = storage.getItem(keys.lastBackup);
      return val || null;
    }

    async function setLastBackupDate(iso = new Date().toISOString()) {
      storage.setItem(keys.lastBackup, String(iso));
    }

    return {
      loadWatchlist,
      saveWatchlist,
      loadSettings,
      saveSettings,
      getApiKeys,
      saveApiKeys,
      getLastBackupDate,
      setLastBackupDate
    };
  }

  const BrowserLocalAdapter = {
    DEFAULT_KEYS,
    createBrowserLocalAdapter
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BrowserLocalAdapter;
  } else if (root) {
    root.BrowserLocalAdapter = BrowserLocalAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
