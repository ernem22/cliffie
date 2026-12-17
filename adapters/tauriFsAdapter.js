(function (root) {
  'use strict';

  const WatchlistCore =
    typeof require === 'function'
      ? require('../core/watchlist-core')
      : root && root.WatchlistCore;

  if (!WatchlistCore) {
    throw new Error('WatchlistCore yüklenmeden TauriFsAdapter başlatılamaz');
  }

  const DEFAULT_FILES = {
    watchlist: 'watchlist.json',
    config: 'config.json',
    apiKeys: 'api_keys.json',
    backupInfo: 'backup_info.json'
  };

  function resolveTauriApis(options = {}) {
    const tauri = typeof globalThis !== 'undefined' ? globalThis.__TAURI__ : null;
    const fsApi = options.fs || (tauri && tauri.fs);
    const pathApi = options.path || (tauri && tauri.path);

    if (!fsApi || !pathApi) {
      throw new Error('Tauri FS/Path API bulunamadı');
    }
    return { fsApi, pathApi };
  }

  /**
   * Create a Tauri file-system StorageAdapter storing JSON files under `appDataDir`.
   * @param {{
   *   fs?: {readTextFile: Function, writeTextFile: Function, exists: Function, mkdir?: Function, copyFile?: Function},
   *   path?: {appDataDir: Function, join: Function},
   *   files?: Partial<typeof DEFAULT_FILES>,
   *   baseDir?: string
   * }} [options]
   */
  function createTauriFsAdapter(options = {}) {
    const { fsApi, pathApi } = resolveTauriApis(options);
    const files = { ...DEFAULT_FILES, ...(options.files || {}) };
    let resolvedBaseDir = options.baseDir || null;

    async function getBaseDir() {
      if (!resolvedBaseDir) {
        resolvedBaseDir = await pathApi.appDataDir();
      }
      if (typeof fsApi.mkdir === 'function') {
        const dirExists = await fsApi.exists(resolvedBaseDir).catch(() => false);
        if (!dirExists) {
          await fsApi.mkdir(resolvedBaseDir, { recursive: true });
        }
      }
      return resolvedBaseDir;
    }

    async function resolveFilePath(fileName) {
      const base = await getBaseDir();
      return pathApi.join(base, fileName);
    }

    async function readJsonFile(fileName, fallback) {
      const filePath = await resolveFilePath(fileName);
      const fileExists = await fsApi.exists(filePath).catch(() => false);
      if (!fileExists) return fallback;
      try {
        const raw = await fsApi.readTextFile(filePath);
        return JSON.parse(raw);
      } catch (_err) {
        return fallback;
      }
    }

    async function writeJsonFile(fileName, data) {
      const filePath = await resolveFilePath(fileName);
      await fsApi.writeTextFile(filePath, JSON.stringify(data, null, 2));
    }

    async function loadWatchlist() {
      const filePath = await resolveFilePath(files.watchlist);
      const fileExists = await fsApi.exists(filePath).catch(() => false);
      if (!fileExists) {
        const empty = WatchlistCore.createEmptyWatchlist();
        await writeJsonFile(files.watchlist, empty);
        return empty;
      }
      const raw = await fsApi.readTextFile(filePath).catch(() => null);
      return WatchlistCore.normalizeWatchlist(raw);
    }

    async function saveWatchlist(watchlist) {
      const normalized = WatchlistCore.normalizeWatchlist(watchlist);
      await writeJsonFile(files.watchlist, normalized);
    }

    async function backupWatchlistBeforeImport() {
      const filePath = await resolveFilePath(files.watchlist);
      const fileExists = await fsApi.exists(filePath).catch(() => false);
      if (!fileExists) return false;

      const backupPath = `${filePath}.bak`;
      if (typeof fsApi.copyFile === 'function') {
        await fsApi.copyFile(filePath, backupPath);
      } else {
        const raw = await fsApi.readTextFile(filePath);
        await fsApi.writeTextFile(backupPath, raw);
      }
      return true;
    }

    async function loadSettings() {
      const parsed = await readJsonFile(files.config, {});
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }

    async function saveSettings(settings) {
      const next = settings && typeof settings === 'object' ? settings : {};
      await writeJsonFile(files.config, next);
    }

    async function getApiKeys() {
      const parsed = await readJsonFile(files.apiKeys, {});
      return {
        TMDB_API_KEY: parsed && typeof parsed.TMDB_API_KEY === 'string' ? parsed.TMDB_API_KEY : ''
      };
    }

    async function saveApiKeys(apiKeys) {
      const next = {
        TMDB_API_KEY:
          apiKeys && typeof apiKeys.TMDB_API_KEY === 'string' ? apiKeys.TMDB_API_KEY : ''
      };
      await writeJsonFile(files.apiKeys, next);
    }

    async function getLastBackupDate() {
      const info = await readJsonFile(files.backupInfo, null);
      return info && info.lastBackupDate ? info.lastBackupDate : null;
    }

    async function setLastBackupDate(iso = new Date().toISOString()) {
      await writeJsonFile(files.backupInfo, { lastBackupDate: String(iso) });
    }

    return {
      loadWatchlist,
      saveWatchlist,
      backupWatchlistBeforeImport,
      loadSettings,
      saveSettings,
      getApiKeys,
      saveApiKeys,
      getLastBackupDate,
      setLastBackupDate
    };
  }

  const TauriFsAdapter = {
    DEFAULT_FILES,
    createTauriFsAdapter
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = TauriFsAdapter;
  } else if (root) {
    root.TauriFsAdapter = TauriFsAdapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
