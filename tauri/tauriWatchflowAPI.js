(function (root) {
  'use strict';

  const WatchlistCore =
    typeof require === 'function'
      ? require('../core/watchlist-core')
      : root && root.WatchlistCore;
  const TauriFsAdapter =
    typeof require === 'function'
      ? require('../adapters/tauriFsAdapter')
      : root && root.TauriFsAdapter;
  const SwitchableAdapter =
    typeof require === 'function'
      ? require('../adapters/switchableAdapter')
      : root && root.SwitchableAdapter;
  const WatchflowAPIFactory =
    typeof require === 'function'
      ? require('../adapters/createWatchflowAPI')
      : root && root.WatchflowAPIFactory;

  if (!WatchlistCore || !TauriFsAdapter || !SwitchableAdapter || !WatchflowAPIFactory) {
    throw new Error('Gerekli core/adapter modülleri yüklenemedi');
  }

  /**
   * Create the Tauri desktop implementation of `window.watchflowAPI`.
   * Uses `@tauri-apps/plugin-http` fetch when available, native `dialog`/`fs`/`window`/`opener` plugins,
   * and `TauriFsAdapter` (optionally wrapped with `SyncAdapter`).
   *
   * @param {{
   *   tauri?: Object,
   *   fs?: Object,
   *   path?: Object,
   *   dialog?: Object,
   *   httpFetch?: Function,
   *   fetchFn?: Function,
   *   remoteUrl?: string,
   *   syncToken?: string,
   *   langBasePath?: string,
   *   appVersion?: string,
   *   baseDir?: string,
   *   initialSettings?: Object
   * }} [options]
   */
  function createTauriWatchflowAPI(options = {}) {
    const tauri = options.tauri || (typeof globalThis !== 'undefined' ? globalThis.__TAURI__ : null) || {};
    const fsApi = options.fs || tauri.fs;
    const pathApi = options.path || tauri.path;
    const dialogApi = options.dialog || tauri.dialog;
    const openerApi = tauri.opener || tauri.shell;
    const processApi = tauri.process;
    const appApi = tauri.app;
    const windowApi = tauri.window;

    const httpFetch =
      options.httpFetch ||
      options.fetchFn ||
      (tauri.http && typeof tauri.http.fetch === 'function' ? tauri.http.fetch : undefined);

    // Profil: ana profil watchlist.json, diğerleri watchlist.<id>.json (ayarlar ve anahtarlar ortak)
    const profile = options.profile && options.profile !== 'main' ? String(options.profile) : 'main';
    const localAdapter = TauriFsAdapter.createTauriFsAdapter({
      fs: fsApi,
      path: pathApi,
      baseDir: options.baseDir,
      files: profile === 'main' ? undefined : { watchlist: `watchlist.${profile}.json` }
    });

    // Senkron isteğe bağlı: bağlantı (sunucu adresi + token) WebView localStorage'ında tutulur,
    // Ayarlar'dan çalışırken açılıp kapatılabilir. Uzak değişiklik arayüze olayla bildirilir.
    const syncConfigStore =
      options.syncConfigStore || SwitchableAdapter.createSyncConfigStore({ storage: options.storage });
    const adapter = SwitchableAdapter.createSwitchableAdapter({
      localAdapter,
      fetchFn: httpFetch,
      metaStorage: options.storage,
      profile,
      onRemoteChange: () => {
        const w = typeof window !== 'undefined' ? window : null;
        if (w && typeof w.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          w.dispatchEvent(new CustomEvent('watchflow:remote-change'));
        }
      }
    });
    const savedSync =
      options.remoteUrl && options.syncToken
        ? { url: options.remoteUrl, token: options.syncToken }
        : syncConfigStore.load();
    if (savedSync) adapter.setRemote(savedSync);

    const langBasePath = String(options.langBasePath || '/lang').replace(/\/+$/, '');

    // ---- Electron sürümünden geçiş ----
    // Electron verisi %APPDATA%/watchflow altındadır; Tauri $APPDATA (com.macidko.watchflow) kullanır.
    const legacyDirName = options.legacyDirName || 'watchflow';

    async function legacyPaths() {
      if (!pathApi || typeof pathApi.dataDir !== 'function') return null;
      const dir = await pathApi.join(await pathApi.dataDir(), legacyDirName);
      return {
        dir,
        watchlist: await pathApi.join(dir, 'watchlist.json'),
        settings: await pathApi.join(dir, 'watchflow-settings.json')
      };
    }

    async function readLegacy() {
      const paths = await legacyPaths();
      if (!paths) return null;
      const hasWatchlist = await fsApi.exists(paths.watchlist).catch(() => false);
      let parsed = null;
      let modifiedAt = null;
      if (hasWatchlist) {
        try {
          parsed = WatchlistCore.importWatchlistData(await fsApi.readTextFile(paths.watchlist));
        } catch (_err) {
          parsed = null;
        }
        if (typeof fsApi.stat === 'function') {
          const info = await fsApi.stat(paths.watchlist).catch(() => null);
          if (info && info.mtime) modifiedAt = new Date(info.mtime).toISOString();
        }
      }
      let apiKey = '';
      if (await fsApi.exists(paths.settings).catch(() => false)) {
        try {
          const st = JSON.parse(await fsApi.readTextFile(paths.settings));
          if (st && typeof st.TMDB_API_KEY === 'string') apiKey = st.TMDB_API_KEY.trim();
        } catch (_err) {
          apiKey = '';
        }
      }
      if (!parsed && !apiKey) return null;
      return { paths, parsed, apiKey, modifiedAt };
    }

    function getCurrentTauriWindow() {
      if (!windowApi) return null;
      if (typeof windowApi.getCurrentWindow === 'function') {
        return windowApi.getCurrentWindow();
      }
      if (windowApi.appWindow) return windowApi.appWindow;
      return null;
    }

    const platform = {
      syncConfigStore,

      firstRunSetup: true,

      findLegacyData: async () => {
        const legacy = await readLegacy();
        if (!legacy) return null;
        return {
          path: legacy.paths.dir,
          counts: legacy.parsed ? legacy.parsed.counts : null,
          hasApiKey: Boolean(legacy.apiKey),
          modifiedAt: legacy.modifiedAt
        };
      },

      // Mevcut Tauri verisi silinmez: önce zaman damgalı .bak kopyası alınır.
      importLegacyData: async ({ watchlist = true, apiKey = true } = {}) => {
        const legacy = await readLegacy();
        if (!legacy) return { success: false, error: 'Önceki sürüm verisi bulunamadı' };
        let backupPath = null;
        let counts = null;
        if (watchlist && legacy.parsed) {
          const base = await pathApi.appDataDir();
          const target = await pathApi.join(base, 'watchlist.json');
          if (await fsApi.exists(target).catch(() => false)) {
            backupPath = `${target}.pre-electron-${Date.now()}.bak`;
            if (typeof fsApi.copyFile === 'function') await fsApi.copyFile(target, backupPath);
            else await fsApi.writeTextFile(backupPath, await fsApi.readTextFile(target));
          }
          await adapter.saveWatchlist(legacy.parsed.watchlist);
          counts = legacy.parsed.counts;
        }
        let keyImported = false;
        if (apiKey && legacy.apiKey) {
          const existing = await localAdapter.getApiKeys().catch(() => ({ TMDB_API_KEY: '' }));
          if (!existing.TMDB_API_KEY) {
            await localAdapter.saveApiKeys({ TMDB_API_KEY: legacy.apiKey });
            keyImported = true;
          }
        }
        return { success: true, counts, keyImported, backupPath };
      },

      getTranslations: async (language) => {
        const fetchImpl =
          options.fetchFn ||
          (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
            ? globalThis.fetch.bind(globalThis)
            : null);
        if (!fetchImpl) throw new Error('fetch bulunamadı');
        const res = await fetchImpl(`${langBasePath}/${encodeURIComponent(language)}.json`);
        if (!res.ok) {
          throw new Error(`${language} dili için çeviri dosyası bulunamadı.`);
        }
        return res.json();
      },

      getAppVersion: async () => {
        if (appApi && typeof appApi.getVersion === 'function') {
          return appApi.getVersion();
        }
        return options.appVersion || '1.0.0';
      },

      minimizeWindow: () => {
        const win = getCurrentTauriWindow();
        if (win && typeof win.minimize === 'function') {
          win.minimize().catch(() => {});
        }
      },

      closeWindow: () => {
        const flushAndClose = async () => {
          if (typeof adapter.flush === 'function') {
            await adapter.flush().catch(() => {});
          }
          const win = getCurrentTauriWindow();
          if (win && typeof win.close === 'function') {
            await win.close().catch(() => {});
          }
        };
        flushAndClose();
      },

      maximizeWindow: () => {
        const win = getCurrentTauriWindow();
        if (win && typeof win.toggleMaximize === 'function') {
          win.toggleMaximize().catch(() => {});
        }
      },

      onWindowMaximizeChange: (callback) => {
        const win = getCurrentTauriWindow();
        if (!win || typeof win.onResized !== 'function' || typeof win.isMaximized !== 'function') {
          return;
        }
        win.onResized(async () => {
          const isMax = await win.isMaximized().catch(() => false);
          callback(Boolean(isMax));
        });
      },

      restartApp: () => {
        if (processApi && typeof processApi.relaunch === 'function') {
          processApi.relaunch().catch(() => {});
        }
      },

      openExternalLink: (url) => {
        if (!url || !openerApi) return;
        if (typeof openerApi.openUrl === 'function') {
          openerApi.openUrl(url).catch(() => {});
        } else if (typeof openerApi.open === 'function') {
          openerApi.open(url).catch(() => {});
        }
      },

      showSaveDialog: async (dialogOptions = {}) => {
        if (!dialogApi || typeof dialogApi.save !== 'function') {
          return { canceled: true };
        }
        const filePath = await dialogApi.save({
          title: dialogOptions.title,
          defaultPath: dialogOptions.defaultPath,
          filters: dialogOptions.filters
        });
        return filePath ? { canceled: false, filePath } : { canceled: true };
      },

      showOpenDialog: async (dialogOptions = {}) => {
        if (!dialogApi || typeof dialogApi.open !== 'function') {
          return { canceled: true, filePaths: [] };
        }
        const selected = await dialogApi.open({
          title: dialogOptions.title,
          multiple: false,
          filters: dialogOptions.filters
        });
        if (!selected) return { canceled: true, filePaths: [] };
        const filePaths = Array.isArray(selected) ? selected : [selected];
        return { canceled: false, filePaths };
      },

      exportWatchlist: async (targetPath) => {
        try {
          if (!targetPath) throw new Error('Hedef dosya yolu belirtilmedi');
          const current = await adapter.loadWatchlist();
          const jsonText = WatchlistCore.serializeWatchlist(current);
          await fsApi.writeTextFile(targetPath, jsonText);
          await adapter.setLastBackupDate(new Date().toISOString());
          return { success: true, path: targetPath };
        } catch (error) {
          return { success: false, error: error.message };
        }
      },

      importWatchlist: async (sourcePath) => {
        try {
          if (!sourcePath) throw new Error('Kaynak dosya yolu belirtilmedi');
          const raw = await fsApi.readTextFile(sourcePath);
          const { watchlist, counts } = WatchlistCore.importWatchlistData(raw);
          await localAdapter.backupWatchlistBeforeImport();
          await adapter.saveWatchlist(watchlist);
          return { success: true, counts };
        } catch (error) {
          return { success: false, error: error.message };
        }
      }
    };

    return WatchflowAPIFactory.createWatchflowAPI({
      adapter,
      platform,
      initialSettings: options.initialSettings,
      fetchFn: httpFetch
    });
  }

  /**
   * Initialize `window.watchflowAPI` in Tauri WebView and mark `<body class="platform-tauri">`.
   * @param {Object} [options]
   */
  function initTauriWatchflowAPI(options = {}) {
    const win = options.windowObj || (typeof window !== 'undefined' ? window : null);
    const doc = options.documentObj || (typeof document !== 'undefined' ? document : null);

    if (doc && doc.body && doc.body.classList) {
      doc.body.classList.add('platform-tauri');
    }

    const api = createTauriWatchflowAPI(options);
    if (win) {
      win.watchflowAPI = api;
    }
    return api;
  }

  const TauriWatchflowAPI = {
    createTauriWatchflowAPI,
    initTauriWatchflowAPI
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = TauriWatchflowAPI;
  } else if (root) {
    root.TauriWatchflowAPI = TauriWatchflowAPI;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
