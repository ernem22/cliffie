(function (root) {
  'use strict';

  const WatchlistCore =
    typeof require === 'function'
      ? require('../core/watchlist-core')
      : root && root.WatchlistCore;
  const BrowserLocalAdapter =
    typeof require === 'function'
      ? require('../adapters/browserLocalAdapter')
      : root && root.BrowserLocalAdapter;
  const SwitchableAdapter =
    typeof require === 'function'
      ? require('../adapters/switchableAdapter')
      : root && root.SwitchableAdapter;
  const WatchflowAPIFactory =
    typeof require === 'function'
      ? require('../adapters/createWatchflowAPI')
      : root && root.WatchflowAPIFactory;

  if (!WatchlistCore || !BrowserLocalAdapter || !SwitchableAdapter || !WatchflowAPIFactory) {
    throw new Error('Gerekli core/adapter modülleri yüklenemedi');
  }

  const VIRTUAL_IMPORT_TOKEN = '__watchflow_web_import__';

  /**
   * Create the browser/Cloudflare implementation of `window.watchflowAPI`.
   * @param {{
   *   storage?: Storage,
   *   fetchFn?: Function,
   *   remoteUrl?: string,
   *   syncToken?: string,
   *   defaultSyncUrl?: string,
   *   tmdbProxyUrl?: string,
   *   langBasePath?: string,
   *   appVersion?: string,
   *   documentObj?: Document,
   *   windowObj?: Window
   * }} [options]
   */
  function createWebWatchflowAPI(options = {}) {
    const doc = options.documentObj || (typeof document !== 'undefined' ? document : null);
    const win = options.windowObj || (typeof window !== 'undefined' ? window : null);
    const langBasePath = String(options.langBasePath || '/lang').replace(/\/+$/, '');
    const appVersion = options.appVersion || '0.9.2';

    // Profil: ana profil eski anahtarı kullanır, diğerleri ayrı anahtarda (ayarlar ortak)
    const profile = options.profile && options.profile !== 'main' ? String(options.profile) : 'main';
    const localAdapter = BrowserLocalAdapter.createBrowserLocalAdapter({
      storage: options.storage,
      keys:
        profile === 'main'
          ? undefined
          : { watchlist: `${BrowserLocalAdapter.DEFAULT_KEYS.watchlist}:${profile}` }
    });

    // Read initial settings synchronously from storage if available
    let initialSettings = {};
    try {
      const storageRef =
        options.storage || (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
      const rawCfg = storageRef ? storageRef.getItem(BrowserLocalAdapter.DEFAULT_KEYS.config) : null;
      if (rawCfg) initialSettings = JSON.parse(rawCfg);
    } catch (_err) {
      initialSettings = {};
    }

    // Cloudflare Pages'te API aynı kökte: varsayılan sunucu adresi sayfanın kendisi (yalnız token sorulur).
    const syncConfigStore = SwitchableAdapter.createSyncConfigStore({
      storage: options.storage,
      defaultUrl: options.defaultSyncUrl || ''
    });
    const adapter = SwitchableAdapter.createSwitchableAdapter({
      localAdapter,
      fetchFn: options.fetchFn,
      metaStorage: options.storage,
      profile,
      onRemoteChange: () => {
        if (win && typeof win.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          win.dispatchEvent(new CustomEvent('watchflow:remote-change'));
        }
      }
    });
    const savedSync =
      options.remoteUrl && options.syncToken
        ? { url: options.remoteUrl, token: options.syncToken }
        : syncConfigStore.load();
    if (savedSync) adapter.setRemote(savedSync);

    let pendingImportText = null;

    const platform = {
      syncConfigStore,
      firstRunSetup: true,

      // Eski yapılandırma: sabit vekil adresi (token'sız)
      ...(options.tmdbProxyUrl
        ? { isTmdbProxyEnabled: () => true, getTmdbBaseUrl: () => options.tmdbProxyUrl }
        : {}),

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

      getAppVersion: async () => appVersion,

      openExternalLink: (url) => {
        if (win && typeof win.open === 'function' && url) {
          win.open(url, '_blank', 'noopener,noreferrer');
        }
      },

      showSaveDialog: async (dialogOptions = {}) => {
        const defaultPath = dialogOptions.defaultPath || 'watchflow-backup.json';
        return { canceled: false, filePath: defaultPath };
      },

      showOpenDialog: async () => {
        if (!doc || typeof doc.createElement !== 'function') {
          return { canceled: true, filePaths: [] };
        }

        return new Promise((resolve) => {
          const input = doc.createElement('input');
          input.type = 'file';
          input.accept = '.json,application/json';
          input.style.display = 'none';

          const cleanup = () => {
            if (input.parentNode) input.parentNode.removeChild(input);
          };

          input.addEventListener('change', async () => {
            const file = input.files && input.files[0];
            if (!file) {
              cleanup();
              resolve({ canceled: true, filePaths: [] });
              return;
            }
            try {
              pendingImportText = await file.text();
              cleanup();
              resolve({ canceled: false, filePaths: [VIRTUAL_IMPORT_TOKEN] });
            } catch (_err) {
              pendingImportText = null;
              cleanup();
              resolve({ canceled: true, filePaths: [] });
            }
          });

          input.addEventListener('cancel', () => {
            cleanup();
            resolve({ canceled: true, filePaths: [] });
          });

          if (doc.body) doc.body.appendChild(input);
          input.click();
        });
      },

      exportWatchlist: async (targetPath) => {
        try {
          const current = await adapter.loadWatchlist();
          const jsonText = WatchlistCore.serializeWatchlist(current);
          const filename = String(targetPath || 'watchflow-backup.json').split(/[\\/]/).pop();

          if (doc && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
            const blob = new Blob([jsonText], { type: 'application/json' });
            const objectUrl = URL.createObjectURL(blob);
            const anchor = doc.createElement('a');
            anchor.href = objectUrl;
            anchor.download = filename || 'watchflow-backup.json';
            if (doc.body) doc.body.appendChild(anchor);
            anchor.click();
            if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
            URL.revokeObjectURL(objectUrl);
          }

          const nowIso = new Date().toISOString();
          await adapter.setLastBackupDate(nowIso);
          return { success: true, path: filename };
        } catch (error) {
          return { success: false, error: error.message };
        }
      },

      importWatchlist: async (sourceInput) => {
        try {
          const raw =
            sourceInput === VIRTUAL_IMPORT_TOKEN
              ? pendingImportText
              : typeof sourceInput === 'string'
                ? sourceInput
                : JSON.stringify(sourceInput);
          pendingImportText = null;

          if (!raw) {
            throw new Error('İçe aktarılacak dosya içeriği bulunamadı');
          }

          const { watchlist, counts } = WatchlistCore.importWatchlistData(raw);
          await adapter.saveWatchlist(watchlist);
          return { success: true, counts };
        } catch (error) {
          return { success: false, error: error.message };
        }
      }
    };

    if (typeof adapter.flush === 'function') {
      const flushKeepalive = () => {
        adapter.flush({ keepalive: true }).catch(() => {});
      };
      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('visibilitychange', () => {
          if (doc.visibilityState === 'hidden') flushKeepalive();
        });
      }
      if (win && typeof win.addEventListener === 'function') {
        win.addEventListener('pagehide', flushKeepalive);
      }
    }

    return WatchflowAPIFactory.createWatchflowAPI({
      adapter,
      platform,
      initialSettings,
      fetchFn: options.fetchFn
    });
  }

  /**
   * Initialize `window.watchflowAPI` in the browser and mark `<body class="platform-web">`.
   * @param {Object} [options]
   */
  function initWebWatchflowAPI(options = {}) {
    const win = options.windowObj || (typeof window !== 'undefined' ? window : null);
    const doc = options.documentObj || (typeof document !== 'undefined' ? document : null);

    if (doc && doc.body && doc.body.classList) {
      doc.body.classList.add('platform-web');
    }

    const api = createWebWatchflowAPI(options);
    if (win) {
      win.watchflowAPI = api;
    }
    return api;
  }

  const WebWatchflowAPI = {
    VIRTUAL_IMPORT_TOKEN,
    createWebWatchflowAPI,
    initWebWatchflowAPI
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WebWatchflowAPI;
  } else if (root) {
    root.WebWatchflowAPI = WebWatchflowAPI;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
