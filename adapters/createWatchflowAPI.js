(function (root) {
  'use strict';

  const WatchlistCore =
    typeof require === 'function'
      ? require('../core/watchlist-core')
      : root && root.WatchlistCore;
  const SliderCore =
    typeof require === 'function'
      ? require('../core/slider-core')
      : root && root.SliderCore;
  const ApiClient =
    typeof require === 'function'
      ? require('../core/api-client')
      : root && root.ApiClient;

  if (!WatchlistCore || !SliderCore || !ApiClient) {
    throw new Error('Core modülleri yüklenmeden watchflowAPI oluşturulamaz');
  }

  /**
   * Build the shared `window.watchflowAPI` surface backed by core modules and a StorageAdapter.
   * Platform-specific hooks handle window controls, native/blob dialogs, and HTTP/translation transport.
   *
   * @param {{
   *   adapter: Object,
   *   platform?: Object,
   *   initialSettings?: Object,
   *   fetchFn?: Function,
   *   tmdbBaseUrl?: string,
   *   tmdbProxyMode?: boolean,
   *   supportedLanguages?: string[]
   * }} config
   */
  function createWatchflowAPI(config) {
    if (!config || !config.adapter) {
      throw new Error('createWatchflowAPI için adapter gereklidir');
    }

    const adapter = config.adapter;
    const platform = config.platform || {};
    const supportedLanguages = Array.isArray(config.supportedLanguages)
      ? config.supportedLanguages
      : ['tr', 'en'];
    const fetchFn =
      typeof config.fetchFn === 'function'
        ? config.fetchFn
        : typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
          ? globalThis.fetch.bind(globalThis)
          : null;

    let cachedSettings = {
      language: 'tr',
      theme: 'default',
      ...(config.initialSettings || {})
    };
    let settingsLoaded = Boolean(config.initialSettings);

    async function ensureSettingsLoaded() {
      if (!settingsLoaded && typeof adapter.loadSettings === 'function') {
        const loaded = await adapter.loadSettings().catch(() => ({}));
        cachedSettings = { ...cachedSettings, ...(loaded || {}) };
        settingsLoaded = true;
      }
      return cachedSettings;
    }

    // Tüm okuma/yazma buradan geçer: liste düzeni (sliders) değiştiyse senkron için damgalanır.
    let lastDoc = null;
    async function loadDoc() {
      lastDoc = await adapter.loadWatchlist();
      return lastDoc;
    }
    async function saveDoc(next) {
      const stamped = WatchlistCore.stampSliders(lastDoc, next);
      lastDoc = stamped;
      return adapter.saveWatchlist(stamped);
    }

    function updateSettingsAsync(patch) {
      cachedSettings = { ...cachedSettings, ...patch };
      settingsLoaded = true;
      Promise.resolve(adapter.saveSettings(cachedSettings)).catch(() => {});
    }

    // ---- Senkron (isteğe bağlı): adaptör çalışırken uzak sunucuya bağlanıp ayrılabilir ----
    const syncStore = platform.syncConfigStore || null;
    const syncCapable = Boolean(syncStore && typeof adapter.setRemote === 'function');

    function currentSync() {
      return syncCapable && adapter.getRemoteConfig ? adapter.getRemoteConfig() : null;
    }

    // Token'lı vekil isteği: Authorization başlığını ekler
    function authedFetch(token) {
      return (url, init = {}) =>
        fetchFn(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
    }

    /**
     * TMDB erişim yolu: kendi anahtarın varsa doğrudan, yoksa bağlı senkron sunucusunun vekili.
     * @returns {Promise<{mode: 'key'|'proxy'|'none', apiKey?: string, proxy?: {baseUrl: string, token: string}}>}
     */
    async function resolveTmdbAccess() {
      const keys = await adapter.getApiKeys().catch(() => ({ TMDB_API_KEY: '' }));
      const apiKey = keys && keys.TMDB_API_KEY ? keys.TMDB_API_KEY : '';
      if (apiKey) return { mode: 'key', apiKey };
      const sync = currentSync();
      if (sync) return { mode: 'proxy', proxy: { baseUrl: `${sync.url}/api/tmdb`, token: sync.token } };
      // Eski yapılandırma (sabit vekil adresi)
      if (typeof platform.isTmdbProxyEnabled === 'function' && platform.isTmdbProxyEnabled(cachedSettings)) {
        return { mode: 'proxy', proxy: { baseUrl: platform.getTmdbBaseUrl(cachedSettings), token: '' } };
      }
      return { mode: 'none' };
    }

    async function getTmdbClient() {
      const access = await resolveTmdbAccess();
      if (access.mode === 'proxy') {
        return ApiClient.createTmdbClient({
          baseUrl: access.proxy.baseUrl,
          proxyMode: true,
          fetchFn: access.proxy.token ? authedFetch(access.proxy.token) : fetchFn
        });
      }
      return ApiClient.createTmdbClient({
        apiKey: access.apiKey || '',
        baseUrl: config.tmdbBaseUrl || ApiClient.DEFAULT_TMDB_BASE_URL,
        fetchFn
      });
    }

    async function getTmdbAccess() {
      const access = await resolveTmdbAccess();
      return { mode: access.mode };
    }

    function getSyncConfig() {
      const sync = currentSync();
      return {
        supported: syncCapable,
        connected: Boolean(sync),
        url: sync ? sync.url : '',
        defaultUrl: syncStore ? syncStore.defaultUrl : '',
        urlEditable: !(syncStore && syncStore.defaultUrl),
        state: typeof adapter.getSyncState === 'function' ? adapter.getSyncState() : { enabled: false }
      };
    }

    /**
     * Sunucuyu dener; başarılıysa bağlantıyı kaydeder ve yerel listeyle birleştirir.
     * @returns {Promise<{success: boolean, reason?: 'invalid_url'|'unauthorized'|'not_configured'|'network'|'server', counts?: Object}>}
     */
    async function connectSync({ url, token } = {}) {
      if (!syncCapable) return { success: false, reason: 'server' };
      const target = String(url || (syncStore && syncStore.defaultUrl) || '').trim().replace(/\/+$/, '');
      const tok = String(token || '').trim();
      if (!/^https?:\/\/[^\s/]+/i.test(target)) return { success: false, reason: 'invalid_url' };
      if (!tok) return { success: false, reason: 'unauthorized' };
      let res;
      try {
        res = await fetchFn(`${target}/api/watchlist`, { headers: { Authorization: `Bearer ${tok}` } });
      } catch (_err) {
        return { success: false, reason: 'network' };
      }
      if (res.status === 401) return { success: false, reason: 'unauthorized' };
      if (res.status === 503) return { success: false, reason: 'not_configured' };
      if (!res.ok) return { success: false, reason: res.status === 404 ? 'invalid_url' : 'server' };

      syncStore.save({ url: target, token: tok });
      adapter.setRemote({ url: target, token: tok });
      try {
        const wl = await adapter.syncNow();
        return {
          success: true,
          counts: { movie: wl.movie.length, tv: wl.tv.length, anime: wl.anime.length }
        };
      } catch (_err) {
        return { success: true, counts: null };
      }
    }

    /** Sunucudaki profil listesi ([{id, name}]); bağlı değilse null. */
    async function getRemoteProfiles() {
      const sync = currentSync();
      if (!sync) return null;
      const res = await authedFetch(sync.token)(`${sync.url}/api/profiles`);
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      return data && Array.isArray(data.profiles) ? data.profiles : null;
    }
    async function saveRemoteProfiles(profiles) {
      const sync = currentSync();
      if (!sync) return false;
      const res = await authedFetch(sync.token)(`${sync.url}/api/profiles`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profiles })
      });
      return res.ok;
    }

    async function disconnectSync() {
      if (!syncCapable) return { success: false };
      // Bekleyen değişiklikleri göndermeyi dene; başarısız olsa da yerel veri durur
      await Promise.resolve(adapter.flush()).catch(() => {});
      syncStore.save(null);
      adapter.setRemote(null);
      return { success: true };
    }

    function getAnimeClient() {
      return ApiClient.createAnimeClient({ fetchFn });
    }

    function findSliderById(watchlist, sliderId) {
      for (const category of WatchlistCore.SLIDER_CATEGORIES) {
        const found = (watchlist.sliders[category] || []).find(s => s.id === sliderId);
        if (found) return found;
      }
      return null;
    }

    // ==================== Settings & Translations ====================

    function getLanguage() {
      return cachedSettings.language || 'tr';
    }

    function setLanguage(language) {
      if (!supportedLanguages.includes(language)) return false;
      updateSettingsAsync({ language });
      return true;
    }

    function setTheme(themeName) {
      updateSettingsAsync({ theme: themeName });
      return true;
    }

    async function getApiKeys() {
      try {
        return await adapter.getApiKeys();
      } catch (_err) {
        return { TMDB_API_KEY: '' };
      }
    }

    async function saveApiKeys(keys) {
      try {
        await adapter.saveApiKeys(keys || {});
        return { success: true };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function getTranslations(language) {
      if (typeof platform.getTranslations === 'function') {
        return platform.getTranslations(language);
      }
      if (!fetchFn) {
        throw new Error('Çeviri yüklemek için fetch bulunamadı');
      }
      const res = await fetchFn(`/lang/${encodeURIComponent(language)}.json`);
      if (!res.ok) {
        throw new Error(`${language} dili için çeviri dosyası bulunamadı.`);
      }
      return res.json();
    }

    async function listLanguages() {
      return [...supportedLanguages];
    }

    function listAvailableLanguages() {
      return [...supportedLanguages];
    }

    // ==================== Watchlist Operations ====================

    async function getWatchlist() {
      await ensureSettingsLoaded();
      return loadDoc();
    }

    async function addToWatchlist(item) {
      try {
        const current = await loadDoc();
        const next = WatchlistCore.addToWatchlist(current, item);
        await saveDoc(next);
        return { success: true };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function bulkAddToWatchlist(items) {
      try {
        const current = await loadDoc();
        const result = WatchlistCore.bulkAddToWatchlist(current, items);
        await saveDoc(result.watchlist);
        return {
          success: true,
          successCount: result.successCount,
          errorCount: result.errorCount,
          errorMessages: result.errors.length > 0 ? result.errors : null
        };
      } catch (error) {
        return {
          success: false,
          successCount: 0,
          errorCount: Array.isArray(items) ? items.length : 0,
          error: error.message
        };
      }
    }

    async function updateWatchlist(watchlist) {
      try {
        const previous = await loadDoc();
        const next = WatchlistCore.updateWatchlist(previous, watchlist);
        await saveDoc(next);
        return { success: true };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function updateEpisodeStatus(data) {
      const current = await loadDoc();
      const next = WatchlistCore.updateEpisodeStatus(current, data);
      await saveDoc(next);

      const updatedItem = next[data.mediaType].find(
        item => String(item.id) === String(data.mediaId)
      );
      return {
        success: true,
        watchedEpisodes: updatedItem ? updatedItem.watchedEpisodes : [],
        episodeWatchedAt: updatedItem ? updatedItem.episodeWatchedAt : {}
      };
    }

    async function updateContentRating(data) {
      const current = await loadDoc();
      const next = WatchlistCore.updateContentRating(current, data);
      await saveDoc(next);
      return {
        success: true,
        userRating: data.rating
      };
    }

    async function removeFromWatchlist(idOrData, maybeMediaType) {
      try {
        const payload =
          idOrData && typeof idOrData === 'object'
            ? idOrData
            : { id: idOrData, mediaType: maybeMediaType };
        const current = await loadDoc();
        const next = WatchlistCore.removeFromWatchlist(current, payload);
        await saveDoc(next);
        return { success: true };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function markAsWatched(_data) {
      return { success: true };
    }

    // ==================== Slider Operations ====================

    async function createCustomSlider(sliderInput) {
      try {
        const current = await loadDoc();
        const next = SliderCore.createSlider(current, sliderInput);
        await saveDoc(next);

        const category =
          sliderInput && typeof sliderInput === 'object' && sliderInput.category
            ? sliderInput.category
            : 'movie';
        const list = next.sliders[category] || [];
        return { success: true, slider: list[list.length - 1] || null };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function updateCustomSlider(sliderInput) {
      try {
        const current = await loadDoc();
        const next = SliderCore.updateSlider(current, sliderInput);
        await saveDoc(next);

        const id = sliderInput && typeof sliderInput === 'object' ? sliderInput.id : null;
        return { success: true, slider: id ? findSliderById(next, id) : null };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function deleteCustomSlider(sliderId) {
      try {
        const current = await loadDoc();
        const next = SliderCore.deleteSlider(current, sliderId);
        await saveDoc(next);
        return { success: true };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function addItemToSlider(sliderId, itemId, mediaType) {
      try {
        const current = await loadDoc();
        const next = SliderCore.addItemToSlider(current, sliderId, itemId, mediaType);
        await saveDoc(next);
        return { success: true, slider: findSliderById(next, sliderId) };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function removeItemFromSlider(sliderId, itemId, mediaType) {
      try {
        const current = await loadDoc();
        const next = SliderCore.removeItemFromSlider(current, sliderId, itemId, mediaType);
        await saveDoc(next);
        return { success: true };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    // ==================== Search & Details ====================

    async function searchTMDB(query, type = 'multi') {
      const tmdb = await getTmdbClient();
      return tmdb.searchMedia(query, type);
    }

    async function searchJikan(query) {
      return getAnimeClient().searchAnime(query);
    }

    async function searchMedia(query, type = 'multi') {
      if (type === 'anime') {
        return searchJikan(query);
      }
      return searchTMDB(query, type);
    }

    async function batchSearchAnime(searchTexts) {
      return getAnimeClient().batchSearchAnime(searchTexts);
    }

    async function getMovieTVDetails(id, type) {
      try {
        const tmdb = await getTmdbClient();
        return await tmdb.getDetails(id, type);
      } catch (_err) {
        return null;
      }
    }

    async function getAnimeDetails(id) {
      try {
        return await getAnimeClient().getAnimeDetails(id);
      } catch (_err) {
        return null;
      }
    }

    async function getTvAirInfo(tvId) {
      const tmdb = await getTmdbClient();
      return tmdb.getTvAirInfo(tvId);
    }

    async function getTvShowSeasons(tvId) {
      const tmdb = await getTmdbClient();
      return tmdb.getTvShowSeasons(tvId);
    }

    async function getAnimeSeasons(animeId) {
      return getAnimeClient().getAnimeSeasons(animeId);
    }

    async function getAnimeRelations(animeId) {
      return getAnimeClient().getAnimeRelations(animeId);
    }

    async function getMediaRelations(id, type, opts) {
      const tmdb = await getTmdbClient();
      return tmdb.getMediaRelations(id, type, opts || {});
    }

    // ==================== File Export / Import & Dialogs ====================

    async function getLastBackupDate() {
      try {
        return await adapter.getLastBackupDate();
      } catch (_err) {
        return null;
      }
    }

    async function exportWatchlist(targetPath) {
      if (typeof platform.exportWatchlist === 'function') {
        return platform.exportWatchlist(targetPath, { adapter, WatchlistCore });
      }
      return { success: false, error: 'Dışa aktarma bu platformda yapılandırılmamış' };
    }

    async function importWatchlist(sourcePath) {
      if (typeof platform.importWatchlist === 'function') {
        return platform.importWatchlist(sourcePath, { adapter, WatchlistCore });
      }
      return { success: false, error: 'İçe aktarma bu platformda yapılandırılmamış' };
    }

    async function showSaveDialog(dialogOptions) {
      if (typeof platform.showSaveDialog === 'function') {
        return platform.showSaveDialog(dialogOptions);
      }
      return { canceled: true };
    }

    async function showOpenDialog(dialogOptions) {
      if (typeof platform.showOpenDialog === 'function') {
        return platform.showOpenDialog(dialogOptions);
      }
      return { canceled: true, filePaths: [] };
    }

    // ==================== İlk Açılış Kurulumu ====================

    /**
     * TMDB anahtarını kaydetmeden önce dener.
     * @returns {Promise<{valid: boolean, reason?: 'invalid'|'network'}>}
     */
    async function validateApiKey(key) {
      const trimmed = String(key || '').trim();
      if (!trimmed) return { valid: false, reason: 'invalid' };
      if (!fetchFn) return { valid: false, reason: 'network' };
      try {
        const res = await fetchFn(
          `${ApiClient.DEFAULT_TMDB_BASE_URL}/configuration?api_key=${encodeURIComponent(trimmed)}`
        );
        if (res.ok) return { valid: true };
        return { valid: false, reason: res.status === 401 ? 'invalid' : 'network' };
      } catch (_err) {
        return { valid: false, reason: 'network' };
      }
    }

    async function getSetupState() {
      await ensureSettingsLoaded();
      let legacy = null;
      if (typeof platform.findLegacyData === 'function') {
        legacy = await platform.findLegacyData().catch(() => null);
      }
      let current = { movie: 0, tv: 0, anime: 0 };
      try {
        const wl = await loadDoc();
        current = { movie: wl.movie.length, tv: wl.tv.length, anime: wl.anime.length };
      } catch (_err) {
        // okunamazsa boş sayılır; kurulum veri dosyasına dokunmaz
      }
      const keys = await getApiKeys();
      return {
        done: Boolean(cachedSettings.setupDone),
        language: getLanguage(),
        hasApiKey: Boolean(keys && keys.TMDB_API_KEY),
        tmdb: (await getTmdbAccess()).mode,
        sync: syncCapable ? getSyncConfig() : null,
        current,
        legacy
      };
    }

    async function importLegacyData(options) {
      if (typeof platform.importLegacyData !== 'function') {
        return { success: false, error: 'Bu platformda eski veri aktarımı yok' };
      }
      try {
        return await platform.importLegacyData(options || {});
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    async function completeSetup() {
      await ensureSettingsLoaded();
      cachedSettings = { ...cachedSettings, setupDone: true };
      await adapter.saveSettings(cachedSettings);
      return { success: true };
    }

    // ==================== Window & System Controls ====================

    async function checkServerStatus() {
      return { status: 'API bağlantısı hazır' };
    }

    async function getAppVersion() {
      if (typeof platform.getAppVersion === 'function') {
        return platform.getAppVersion();
      }
      return '0.9.2';
    }

    function minimizeWindow() {
      if (typeof platform.minimizeWindow === 'function') platform.minimizeWindow();
    }

    function closeWindow() {
      if (typeof platform.closeWindow === 'function') platform.closeWindow();
    }

    function maximizeWindow() {
      if (typeof platform.maximizeWindow === 'function') platform.maximizeWindow();
    }

    function onWindowMaximizeChange(callback) {
      if (typeof platform.onWindowMaximizeChange === 'function') {
        platform.onWindowMaximizeChange(callback);
      }
    }

    function restartApp() {
      if (typeof platform.restartApp === 'function') platform.restartApp();
    }

    function openExternalLink(url) {
      if (typeof platform.openExternalLink === 'function') platform.openExternalLink(url);
    }

    const api = {
      getLanguage,
      setLanguage,
      setTheme,
      checkServerStatus,
      getTranslations,
      listLanguages,
      listAvailableLanguages,
      getAppVersion,
      minimizeWindow,
      closeWindow,
      maximizeWindow,
      onWindowMaximizeChange,
      searchMedia,
      searchTMDB,
      searchJikan,
      batchSearchAnime,
      getMovieTVDetails,
      getAnimeDetails,
      getTvAirInfo,
      getTvShowSeasons,
      getAnimeSeasons,
      getAnimeRelations,
      getMediaRelations,
      addToWatchlist,
      bulkAddToWatchlist,
      getWatchlist,
      updateWatchlist,
      updateEpisodeStatus,
      saveApiKeys,
      updateContentRating,
      removeFromWatchlist,
      markAsWatched,
      exportWatchlist,
      importWatchlist,
      getLastBackupDate,
      showSaveDialog,
      showOpenDialog,
      getApiKeys,
      restartApp,
      openExternalLink,
      createCustomSlider,
      updateCustomSlider,
      deleteCustomSlider,
      addItemToSlider,
      removeItemFromSlider,
      getTmdbAccess,
      // Kalıcı ayarlar (dil vb.) okunana kadar bekler; renderer açılmadan önce çağrılır.
      ready: () => ensureSettingsLoaded().then(() => undefined)
    };

    if (syncCapable) {
      api.getSyncConfig = getSyncConfig;
      api.connectSync = connectSync;
      api.disconnectSync = disconnectSync;
      api.getRemoteProfiles = getRemoteProfiles;
      api.saveRemoteProfiles = saveRemoteProfiles;
    }

    if (platform.firstRunSetup) {
      api.getSetupState = getSetupState;
      api.validateApiKey = validateApiKey;
      api.importLegacyData = importLegacyData;
      api.completeSetup = completeSetup;
    }

    if (typeof adapter.flush === 'function') {
      api.flushSync = () => adapter.flush();
    }
    if (typeof adapter.syncNow === 'function') {
      api.syncNow = () => adapter.syncNow();
    }
    if (typeof adapter.getSyncState === 'function') {
      api.getSyncState = () => adapter.getSyncState();
    }

    return api;
  }

  const WatchflowAPIFactory = {
    createWatchflowAPI
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WatchflowAPIFactory;
  } else if (root) {
    root.WatchflowAPIFactory = WatchflowAPIFactory;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
