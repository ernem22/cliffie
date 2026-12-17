(function (root) {
  'use strict';

  const WatchlistCore =
    typeof require === 'function'
      ? require('../core/watchlist-core')
      : root && root.WatchlistCore;

  if (!WatchlistCore) {
    throw new Error('WatchlistCore yüklenmeden SyncAdapter başlatılamaz');
  }

  const DEFAULT_DEBOUNCE_MS = 12000;
  const DEFAULT_MAX_WAIT_MS = 60000;
  const DEFAULT_META_KEY = 'watchflow_sync_meta';
  // Tarayıcılar keepalive isteklerinde gövdeyi ~64 KB ile sınırlar; büyük listede kirli bayrağı
  // kalıcı olduğundan değişiklik bir sonraki açılışta gönderilir.
  const KEEPALIVE_MAX_BYTES = 60000;

  /**
   * Fast deterministic FNV-1a 32-bit hash for detecting whether watchlist content actually changed.
   * @param {string} str
   * @returns {string}
   */
  function hashString(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16);
  }

  function computeWatchlistHash(watchlist) {
    return hashString(JSON.stringify(WatchlistCore.normalizeWatchlist(watchlist)));
  }

  function resolveFetch(fetchFn) {
    if (typeof fetchFn === 'function') return fetchFn;
    if (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function') {
      return globalThis.fetch.bind(globalThis);
    }
    throw new Error('fetch fonksiyonu bulunamadı');
  }

  /**
   * Create a batch-first SyncAdapter decorator wrapping any local StorageAdapter.
   * Writes locally immediately, batches remote PUTs with debounce + maxWait,
   * supports lifecycle flush() with keepalive, and skips unchanged payloads via hash & ETag.
   *
   * @param {{
   *   localAdapter: Object,
   *   remoteUrl: string,
   *   getToken?: () => string|null,
   *   fetchFn?: Function,
   *   debounceMs?: number,
   *   maxWaitMs?: number,
   *   metaStorage?: {getItem: Function, setItem: Function},
   *   metaKey?: string,
   *   onSyncStateChange?: (state: Object) => void
   * }} options
   */
  function createSyncAdapter(options) {
    if (!options || !options.localAdapter) {
      throw new Error('SyncAdapter için localAdapter gereklidir');
    }

    const localAdapter = options.localAdapter;
    const remoteUrl = String(options.remoteUrl || '').replace(/\/+$/, '');
    const getToken = typeof options.getToken === 'function' ? options.getToken : () => '';
    const fetchFn = resolveFetch(options.fetchFn);
    const debounceMs = typeof options.debounceMs === 'number' ? options.debounceMs : DEFAULT_DEBOUNCE_MS;
    const maxWaitMs = typeof options.maxWaitMs === 'number' ? options.maxWaitMs : DEFAULT_MAX_WAIT_MS;
    const metaKey = options.metaKey || DEFAULT_META_KEY;
    const metaStorage =
      options.metaStorage ||
      (typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null);
    const onSyncStateChange =
      typeof options.onSyncStateChange === 'function' ? options.onSyncStateChange : null;
    // Başka cihazdan gelen değişiklik yerel listeyi değiştirdiğinde çağrılır (arayüz yeniden okusun)
    const onRemoteChange =
      typeof options.onRemoteChange === 'function' ? options.onRemoteChange : null;
    // Profil: ana profil eski adresi kullanır (?profile yok), diğerleri sunucuda ayrı anahtardadır
    const profile = options.profile && options.profile !== 'main' ? String(options.profile) : '';
    const watchlistUrl = () =>
      `${remoteUrl}/api/watchlist${profile ? `?profile=${encodeURIComponent(profile)}` : ''}`;

    function emitRemoteChange(watchlist) {
      if (!onRemoteChange) return;
      try {
        onRemoteChange(watchlist);
      } catch (_err) {
        // dinleyici hatası senkronu bozmasın
      }
    }

    const pullIntervalMs =
      typeof options.pullIntervalMs === 'number' ? options.pullIntervalMs : 60000;
    let lastPullAt = 0;
    let debounceTimer = null;
    let maxWaitTimer = null;
    let inFlightFlush = null;
    let latestWatchlist = null;

    const meta = loadMeta();
    const state = {
      dirty: Boolean(meta.dirty),
      syncing: false,
      lastSyncedAt: meta.lastSyncedAt || null,
      lastSyncedHash: meta.lastSyncedHash || null,
      etag: meta.etag || null,
      lastError: null,
      lastErrorStatus: null
    };

    function loadMeta() {
      if (!metaStorage) return {};
      try {
        const raw = metaStorage.getItem(metaKey);
        return raw ? JSON.parse(raw) : {};
      } catch (_err) {
        return {};
      }
    }

    function persistMeta() {
      if (!metaStorage) return;
      try {
        metaStorage.setItem(
          metaKey,
          JSON.stringify({
            dirty: state.dirty,
            lastSyncedAt: state.lastSyncedAt,
            lastSyncedHash: state.lastSyncedHash,
            etag: state.etag
          })
        );
      } catch (_err) {
        // Ignore storage quota errors for metadata
      }
    }

    function notifyState() {
      if (onSyncStateChange) {
        onSyncStateChange({ ...state });
      }
    }

    function buildHeaders(extra = {}) {
      const headers = { ...extra };
      const token = getToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      return headers;
    }

    function clearBatchTimers() {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (maxWaitTimer !== null) {
        clearTimeout(maxWaitTimer);
        maxWaitTimer = null;
      }
    }

    function scheduleBatchPush() {
      if (!remoteUrl) return;

      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        flush().catch(() => {});
      }, debounceMs);

      if (maxWaitTimer === null && maxWaitMs > 0) {
        maxWaitTimer = setTimeout(() => {
          flush().catch(() => {});
        }, maxWaitMs);
      }
    }

    async function pushToRemote(watchlist, { keepalive = false } = {}) {
      if (!remoteUrl) return { skipped: true };

      const normalized = WatchlistCore.normalizeWatchlist(watchlist);
      const currentHash = computeWatchlistHash(normalized);

      if (state.lastSyncedHash && currentHash === state.lastSyncedHash) {
        state.dirty = false;
        persistMeta();
        notifyState();
        return { skipped: true };
      }

      const body = JSON.stringify(normalized);
      const response = await fetchFn(watchlistUrl(), {
        method: 'PUT',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body,
        ...(keepalive && body.length < KEEPALIVE_MAX_BYTES ? { keepalive: true } : {})
      });

      if (!response.ok) {
        state.lastErrorStatus = response.status;
        throw new Error(`Senkronizasyon hatası: ${response.status}`);
      }

      const payload = await response.json().catch(() => ({}));
      const etag =
        response.headers && typeof response.headers.get === 'function'
          ? response.headers.get('ETag')
          : null;

      // Sunucu başka cihazın değişiklikleriyle birleştirdiyse sonucu yerelde benimse
      let syncedHash = currentHash;
      if (payload && payload.merged && payload.watchlist) {
        const adopted = WatchlistCore.normalizeWatchlist(payload.watchlist);
        await localAdapter.saveWatchlist(adopted);
        latestWatchlist = adopted;
        syncedHash = computeWatchlistHash(adopted);
        emitRemoteChange(adopted);
      }

      state.dirty = false;
      state.lastSyncedHash = syncedHash;
      state.lastSyncedAt = payload.updatedAt || new Date().toISOString();
      if (etag) state.etag = etag;
      state.lastError = null;
      state.lastErrorStatus = null;
      persistMeta();
      notifyState();
      return { pushed: true, updatedAt: state.lastSyncedAt };
    }

    /**
     * Immediately push any pending dirty watchlist to remote as a single batch.
     * Safe to call on pagehide / visibilitychange with `{ keepalive: true }`.
     */
    async function flush(flushOptions = {}) {
      clearBatchTimers();
      if (!remoteUrl || !state.dirty) {
        return { skipped: true };
      }

      if (inFlightFlush) {
        return inFlightFlush;
      }

      state.syncing = true;
      notifyState();

      inFlightFlush = (async () => {
        try {
          const toSend = latestWatchlist || (await localAdapter.loadWatchlist());
          return await pushToRemote(toSend, flushOptions);
        } catch (err) {
          state.lastError = err.message;
          notifyState();
          throw err;
        } finally {
          state.syncing = false;
          inFlightFlush = null;
          notifyState();
        }
      })();

      return inFlightFlush;
    }

    async function fetchRemoteAndMerge() {
      if (!remoteUrl) {
        return localAdapter.loadWatchlist();
      }

      const local = await localAdapter.loadWatchlist();
      const headers = buildHeaders();
      if (state.etag) {
        headers['If-None-Match'] = state.etag;
      }

      const response = await fetchFn(watchlistUrl(), {
        method: 'GET',
        headers
      });

      if (response.status === 304) {
        if (state.dirty) {
          await flush();
        }
        return local;
      }

      if (!response.ok) {
        state.lastErrorStatus = response.status;
        throw new Error(`Uzak liste alınamadı: ${response.status}`);
      }

      const etag =
        response.headers && typeof response.headers.get === 'function'
          ? response.headers.get('ETag')
          : null;
      const remoteData = await response.json();
      const remoteWatchlist = remoteData && remoteData.watchlist ? remoteData.watchlist : remoteData;
      const merged = WatchlistCore.mergeWatchlists(local, remoteWatchlist);

      await localAdapter.saveWatchlist(merged);
      latestWatchlist = merged;

      const mergedHash = computeWatchlistHash(merged);
      const remoteHash = computeWatchlistHash(remoteWatchlist);
      if (mergedHash !== computeWatchlistHash(local)) emitRemoteChange(merged);

      if (etag) state.etag = etag;
      state.lastError = null;
      state.lastErrorStatus = null;

      if (mergedHash !== remoteHash || state.dirty) {
        state.dirty = true;
        persistMeta();
        await pushToRemote(merged);
      } else {
        state.dirty = false;
        state.lastSyncedHash = mergedHash;
        state.lastSyncedAt = new Date().toISOString();
        persistMeta();
        notifyState();
      }

      return merged;
    }

    async function saveWatchlist(watchlist) {
      const normalized = WatchlistCore.normalizeWatchlist(watchlist);
      latestWatchlist = normalized;
      await localAdapter.saveWatchlist(normalized);

      const nextHash = computeWatchlistHash(normalized);
      if (nextHash !== state.lastSyncedHash) {
        state.dirty = true;
        persistMeta();
        notifyState();
        scheduleBatchPush();
      }
    }

    async function loadWatchlist() {
      const local = await localAdapter.loadWatchlist();
      latestWatchlist = local;
      if (!remoteUrl) return local;
      // Arayüz her yazmadan sonra listeyi yeniden okur; her seferinde ağa gitmemek için
      // uzaktan çekme en fazla pullIntervalMs'de bir yapılır (anlık tazeleme: syncNow).
      if (lastPullAt && Date.now() - lastPullAt < pullIntervalMs) return local;

      try {
        lastPullAt = Date.now();
        return await fetchRemoteAndMerge();
      } catch (err) {
        // Offline-first: fall back to local data without breaking app load
        state.lastError = err.message;
        notifyState();
        return local;
      }
    }

    async function syncNow() {
      if (!remoteUrl) return localAdapter.loadWatchlist();
      if (state.dirty) {
        await flush();
      }
      lastPullAt = Date.now();
      return fetchRemoteAndMerge();
    }

    function getSyncState() {
      return { ...state };
    }

    function destroy() {
      clearBatchTimers();
    }

    return {
      loadWatchlist,
      saveWatchlist,
      backupWatchlistBeforeImport: (...args) =>
        typeof localAdapter.backupWatchlistBeforeImport === 'function'
          ? localAdapter.backupWatchlistBeforeImport(...args)
          : false,
      loadSettings: (...args) => localAdapter.loadSettings(...args),
      saveSettings: (...args) => localAdapter.saveSettings(...args),
      getApiKeys: (...args) => localAdapter.getApiKeys(...args),
      saveApiKeys: (...args) => localAdapter.saveApiKeys(...args),
      getLastBackupDate: (...args) => localAdapter.getLastBackupDate(...args),
      setLastBackupDate: (...args) => localAdapter.setLastBackupDate(...args),
      flush,
      syncNow,
      getSyncState,
      destroy
    };
  }

  const SyncAdapter = {
    DEFAULT_DEBOUNCE_MS,
    DEFAULT_MAX_WAIT_MS,
    computeWatchlistHash,
    createSyncAdapter
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SyncAdapter;
  } else if (root) {
    root.SyncAdapter = SyncAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
