(function (root) {
  'use strict';

  const MEDIA_CATEGORIES = ['movie', 'tv', 'anime'];
  const SLIDER_CATEGORIES = ['homepage', 'movie', 'tv', 'anime'];
  // Dizi/anime yayın bilgisi: kullanıcı değişikliğinden bağımsız, arka planda tazelenir.
  // seenAired: "yeni bölüm" sinyalinin taban çizgisi (o ana dek yayınlanmış bölüm sayısı).
  const AIR_FIELDS = ['seasons', 'totalSeasons', 'airStatus', 'airSig', 'airSyncedAt', 'seenAired'];

  const DEFAULT_SLIDER_NAMES = {
    homepage: ['İzlenen Animeler', 'İzlenen Diziler', 'İzlenecek Filmler'],
    movie: ['İzleniyor', 'İzlenecek', 'İzlendi'],
    tv: ['İzleniyor', 'İzlenecek', 'İzlendi'],
    anime: ['İzleniyor', 'İzlenecek', 'İzlendi']
  };

  /**
   * Deep-clone a JSON-compatible value so core operations never mutate inputs.
   * @template T
   * @param {T} value
   * @returns {T}
   */
  function cloneValue(value) {
    if (typeof structuredClone === 'function') {
      return structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value));
  }

  /**
   * Resolve an ISO timestamp string from options or fallback to current time.
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} optionsOrIso
   * @returns {string}
   */
  function resolveNowIso(optionsOrIso) {
    if (typeof optionsOrIso === 'string' && optionsOrIso) {
      return optionsOrIso;
    }
    if (optionsOrIso && typeof optionsOrIso === 'object') {
      if (typeof optionsOrIso.nowIso === 'string' && optionsOrIso.nowIso) {
        return optionsOrIso.nowIso;
      }
      if (typeof optionsOrIso.nowMs === 'number') {
        return new Date(optionsOrIso.nowMs).toISOString();
      }
    }
    return new Date().toISOString();
  }

  /**
   * Resolve a numeric millisecond seed for default IDs.
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} optionsOrIso
   * @returns {number}
   */
  function resolveNowMs(optionsOrIso) {
    if (optionsOrIso && typeof optionsOrIso === 'object' && typeof optionsOrIso.nowMs === 'number') {
      return optionsOrIso.nowMs;
    }
    if (typeof optionsOrIso === 'string' && optionsOrIso) {
      const parsed = Date.parse(optionsOrIso);
      if (Number.isFinite(parsed)) return parsed;
    }
    if (optionsOrIso && typeof optionsOrIso === 'object' && typeof optionsOrIso.nowIso === 'string') {
      const parsed = Date.parse(optionsOrIso.nowIso);
      if (Number.isFinite(parsed)) return parsed;
    }
    return Date.now();
  }

  /**
   * Build default sliders for a single category.
   * @param {string} category
   * @param {number} seedMs
   * @returns {Array<{id: string, name: string, index: number}>}
   */
  function createDefaultCategorySliders(category, seedMs = Date.now()) {
    const names = DEFAULT_SLIDER_NAMES[category] || [];
    return names.map((name, idx) => ({
      id: `${category}-slider-${seedMs}-${idx + 1}`,
      name,
      index: idx
    }));
  }

  /**
   * Build the full default sliders object across all canonical categories.
   * @param {number} seedMs
   * @returns {{homepage: Array, movie: Array, tv: Array, anime: Array}}
   */
  function createDefaultSliders(seedMs = Date.now()) {
    const sliders = {};
    for (const category of SLIDER_CATEGORIES) {
      sliders[category] = createDefaultCategorySliders(category, seedMs);
    }
    return sliders;
  }

  /**
   * Build an empty canonical watchlist object.
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {{movie: Array, tv: Array, anime: Array, sliders: Object}}
   */
  function createEmptyWatchlist(options) {
    const seedMs = resolveNowMs(options);
    return {
      movie: [],
      tv: [],
      anime: [],
      sliders: createDefaultSliders(seedMs)
    };
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  // ---- Silme kayıtları (tombstone) ----
  // Senkronda silinen bir yapımın diğer cihazdan geri gelmemesi için `deleted[category][id] = ISO`
  // tutulur. Kayıt, yapımın son değişikliğinden yeniyse birleştirmede yapım düşürülür.
  // Çok eski kayıtlar budanır (bu süreden uzun çevrimdışı kalan cihazda silme geri dönebilir).
  const TOMBSTONE_TTL_MS = 400 * 24 * 60 * 60 * 1000;

  function normalizeDeleted(raw, nowMs) {
    const out = {};
    if (!isPlainObject(raw)) return out;
    for (const category of MEDIA_CATEGORIES) {
      const src = raw[category];
      if (!isPlainObject(src)) continue;
      for (const [id, iso] of Object.entries(src)) {
        const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
        if (!Number.isFinite(ms) || nowMs - ms > TOMBSTONE_TTL_MS) continue;
        (out[category] = out[category] || {})[String(id)] = iso;
      }
    }
    return out;
  }

  function setDeleted(wl, category, id, iso) {
    wl.deleted = wl.deleted || {};
    (wl.deleted[category] = wl.deleted[category] || {})[String(id)] = iso;
  }

  function clearDeleted(wl, category, id) {
    if (!wl.deleted || !wl.deleted[category]) return;
    delete wl.deleted[category][String(id)];
    if (!Object.keys(wl.deleted[category]).length) delete wl.deleted[category];
    if (!Object.keys(wl.deleted).length) delete wl.deleted;
  }

  function normalizeCategorySliders(rawList, category, seedMs) {
    if (!Array.isArray(rawList)) {
      return createDefaultCategorySliders(category, seedMs);
    }
    return rawList
      .filter(s => isPlainObject(s) && typeof s.id === 'string' && typeof s.name === 'string')
      .map((s, index) => withSliderIcon({ id: s.id, name: s.name, index }, s));
  }

  /** Liste ikonu (isteğe bağlı): yalnız ikon adı biçimindeki dizgeler korunur. */
  const SLIDER_ICON_RE = /^[a-z][a-z0-9_]{0,23}$/;
  function withSliderIcon(target, source) {
    if (source && typeof source.icon === 'string' && SLIDER_ICON_RE.test(source.icon)) target.icon = source.icon;
    return target;
  }

  /**
   * Normalize raw input (object or JSON string) into the canonical watchlist schema.
   * Never mutates input; invalid or unparseable input yields an empty canonical watchlist.
   * @param {unknown} input
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {{movie: Array, tv: Array, anime: Array, sliders: Object, updatedAt?: string}}
   */
  function normalizeWatchlist(input, options) {
    const seedMs = resolveNowMs(options);
    let parsed = input;

    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch (_err) {
        return createEmptyWatchlist({ nowMs: seedMs });
      }
    }

    if (!isPlainObject(parsed)) {
      return createEmptyWatchlist({ nowMs: seedMs });
    }

    const result = {
      movie: Array.isArray(parsed.movie) ? cloneValue(parsed.movie) : [],
      tv: Array.isArray(parsed.tv) ? cloneValue(parsed.tv) : [],
      anime: Array.isArray(parsed.anime) ? cloneValue(parsed.anime) : [],
      sliders: {}
    };

    if (typeof parsed.updatedAt === 'string' && parsed.updatedAt) {
      result.updatedAt = parsed.updatedAt;
    }

    if (typeof parsed.slidersUpdatedAt === 'string' && parsed.slidersUpdatedAt) {
      result.slidersUpdatedAt = parsed.slidersUpdatedAt;
    }

    const deleted = normalizeDeleted(parsed.deleted, seedMs);
    if (Object.keys(deleted).length) {
      result.deleted = deleted;
    }

    const rawSliders = parsed.sliders;
    if (!isPlainObject(rawSliders)) {
      // Missing or legacy array sliders -> generate canonical defaults
      result.sliders = createDefaultSliders(seedMs);
    } else {
      for (const category of SLIDER_CATEGORIES) {
        result.sliders[category] = normalizeCategorySliders(rawSliders[category], category, seedMs);
      }
    }

    return result;
  }

  function assertMediaCategory(category) {
    if (!MEDIA_CATEGORIES.includes(category)) {
      throw new Error(`Geçersiz medya türü: ${category}`);
    }
  }

  function findItemIndex(list, id) {
    return list.findIndex(item => String(item.id) === String(id));
  }

  function buildItemToSave(item, category, nowIso) {
    const itemToSave = {
      id: item.id,
      title: item.title,
      year: item.year || '',
      imageUrl: item.imageUrl,
      dateAdded: item.dateAdded || nowIso
    };

    if (item.status !== undefined) {
      itemToSave.status = item.status;
    }

    if (item.rating !== undefined && item.rating !== null) {
      itemToSave.rating = item.rating;
    }

    const optionalFields = [
      'userRating',
      'overview',
      'backdropUrl',
      'genres',
      'notes',
      'rewatchCount',
      'episodeWatchedAt',
      'watchedAt',
      'journal',
      'resumedAt',
      'partialEps'
    ];
    for (const field of optionalFields) {
      if (item[field] !== undefined) {
        itemToSave[field] = cloneValue(item[field]);
      }
    }

    if (category === 'tv' || category === 'anime') {
      if (item.totalSeasons) itemToSave.totalSeasons = item.totalSeasons;
      if (item.seasons) itemToSave.seasons = cloneValue(item.seasons);
      if (item.watchedEpisodes !== undefined) {
        itemToSave.watchedEpisodes = cloneValue(item.watchedEpisodes);
      }
      for (const field of ['airStatus', 'airSig', 'airSyncedAt', 'seenAired']) {
        if (item[field] !== undefined) itemToSave[field] = cloneValue(item[field]);
      }
    }

    return itemToSave;
  }

  /**
   * Add or merge-update an item in the watchlist.
   * @param {Object} wl
   * @param {Object} item
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function addToWatchlist(wl, item, options) {
    if (!isPlainObject(item)) {
      throw new Error('Geçersiz içerik verisi');
    }
    const category = item.type || item.mediaType;
    assertMediaCategory(category);
    if (item.id === undefined || item.id === null) {
      throw new Error('İçerik ID bilgisi eksik');
    }

    const nowIso = resolveNowIso(options);
    const next = normalizeWatchlist(wl, options);
    const itemToSave = buildItemToSave(item, category, nowIso);
    const existingIndex = findItemIndex(next[category], item.id);
    // Yalnız meta yazımı (yayın bilgisi, özet, tür): kullanıcı değişikliği sayılmaz.
    // updatedAt korunur; böylece senkron birleştirmesinde başka cihazdaki gerçek
    // değişikliği (ör. bölüm işaretleme) ezmez. Öğe yoksa (silinmişse) geri eklenmez.
    const metaOnly = item.metaOnly === true;
    if (metaOnly && existingIndex === -1) {
      return next;
    }

    if (existingIndex !== -1) {
      const existing = next[category][existingIndex];
      next[category][existingIndex] = {
        ...existing,
        ...itemToSave,
        updatedAt: metaOnly ? (existing.updatedAt || existing.dateAdded || nowIso) : nowIso
      };
      if (metaOnly && existing.dateAdded) {
        next[category][existingIndex].dateAdded = existing.dateAdded;
      }
    } else {
      if ((category === 'tv' || category === 'anime') && !itemToSave.watchedEpisodes) {
        itemToSave.watchedEpisodes = [];
      }
      itemToSave.updatedAt = itemToSave.updatedAt || nowIso;
      next[category].push(itemToSave);
    }
    clearDeleted(next, category, item.id);

    next.updatedAt = nowIso;
    return next;
  }

  /**
   * Sequentially apply multiple items to the watchlist.
   * @param {Object} wl
   * @param {Array<Object>} items
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {{watchlist: Object, successCount: number, errorCount: number, errors: string[]}}
   */
  function bulkAddToWatchlist(wl, items, options) {
    if (!Array.isArray(items)) {
      throw new Error('Geçersiz toplu ekleme listesi');
    }

    let current = normalizeWatchlist(wl, options);
    let successCount = 0;
    let errorCount = 0;
    const errors = [];

    for (const item of items) {
      try {
        current = addToWatchlist(current, item, options);
        successCount++;
      } catch (err) {
        errorCount++;
        const title = item && item.title ? item.title : 'Bilinmeyen içerik';
        errors.push(`${title}: ${err.message}`);
      }
    }

    return {
      watchlist: current,
      successCount,
      errorCount,
      errors
    };
  }

  function normalizeTurkishLower(value) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function isCompletedStatus(status) {
    const normalized = normalizeTurkishLower(status);
    return normalized.includes('izlendi') || normalized.includes('completed');
  }

  /**
   * Apply a full watchlist update while tracking completion transitions (`watchedAt` / `episodeWatchedAt`).
   * @param {Object} wl Previous watchlist
   * @param {Object} nextWatchlist Next watchlist
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function updateWatchlist(wl, nextWatchlist, options) {
    const nowIso = resolveNowIso(options);
    const previous = normalizeWatchlist(wl, options);
    const updated = normalizeWatchlist(nextWatchlist, options);

    // Önceki silme kayıtları korunur; tam liste güncellemesinde kaybolan yapımlar silinmiş sayılır.
    if (previous.deleted) {
      for (const [category, ids] of Object.entries(previous.deleted)) {
        for (const [id, iso] of Object.entries(ids)) {
          const cur = updated.deleted && updated.deleted[category] && updated.deleted[category][id];
          if (!cur || Date.parse(cur) < Date.parse(iso)) setDeleted(updated, category, id, iso);
        }
      }
    }

    for (const category of MEDIA_CATEGORIES) {
      const prevById = new Map(previous[category].map(item => [String(item.id), item]));
      const nextIds = new Set(updated[category].map(item => String(item.id)));
      for (const id of prevById.keys()) {
        if (!nextIds.has(id)) setDeleted(updated, category, id, nowIso);
      }

      for (const item of updated[category]) {
        const old = prevById.get(String(item.id));
        if (!old) {
          if (!item.updatedAt) item.updatedAt = nowIso;
          clearDeleted(updated, category, item.id);
          continue;
        }

        const wasCompleted = isCompletedStatus(old.status);
        const nowCompleted = isCompletedStatus(item.status);

        if (nowCompleted && !wasCompleted) {
          if (!item.watchedAt) item.watchedAt = nowIso;
          if ((category === 'tv' || category === 'anime') && Array.isArray(item.watchedEpisodes)) {
            if (!isPlainObject(item.episodeWatchedAt)) {
              item.episodeWatchedAt = {};
            }
            for (const epId of item.watchedEpisodes) {
              if (!item.episodeWatchedAt[epId]) {
                item.episodeWatchedAt[epId] = item.watchedAt;
              }
            }
          }
        } else if (!nowCompleted && wasCompleted) {
          delete item.watchedAt;
        }

        if (JSON.stringify(old) !== JSON.stringify(item)) {
          item.updatedAt = nowIso;
        }
      }
    }

    updated.updatedAt = nowIso;
    return updated;
  }

  function addWatchedEpisode(item, episodeId, nowIso) {
    if (!item.watchedEpisodes.includes(episodeId)) {
      item.watchedEpisodes.push(episodeId);
    }
    if (!item.episodeWatchedAt[episodeId]) {
      item.episodeWatchedAt[episodeId] = nowIso;
    }
  }

  function removeWatchedEpisode(item, episodeId) {
    const idx = item.watchedEpisodes.indexOf(episodeId);
    if (idx !== -1) {
      item.watchedEpisodes.splice(idx, 1);
    }
    delete item.episodeWatchedAt[episodeId];
  }

  /**
   * Update an episode's watched state with forward/backward season cascade.
   * @param {Object} wl
   * @param {{mediaId: string|number, mediaType: string, seasonNumber: number, episodeNumber: number, isWatched: boolean}} data
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function updateEpisodeStatus(wl, data, options) {
    if (!isPlainObject(data)) {
      throw new Error('Geçersiz bölüm güncelleme verisi');
    }
    const { mediaId, mediaType, seasonNumber, episodeNumber, isWatched } = data;
    assertMediaCategory(mediaType);

    const next = normalizeWatchlist(wl, options);
    const itemIndex = findItemIndex(next[mediaType], mediaId);
    if (itemIndex === -1) {
      throw new Error('Öğe bulunamadı');
    }

    const currentItem = next[mediaType][itemIndex];
    if (!Array.isArray(currentItem.watchedEpisodes)) {
      currentItem.watchedEpisodes = [];
    }
    if (!isPlainObject(currentItem.episodeWatchedAt)) {
      currentItem.episodeWatchedAt = {};
    }

    const nowIso = resolveNowIso(options);
    const episodeId = `s${seasonNumber}e${episodeNumber}`;
    const seasons = Array.isArray(currentItem.seasons) ? currentItem.seasons : [];

    if (isWatched) {
      addWatchedEpisode(currentItem, episodeId, nowIso);
      for (const season of seasons) {
        if (season.seasonNumber < seasonNumber) {
          for (let i = 1; i <= season.episodeCount; i++) {
            addWatchedEpisode(currentItem, `s${season.seasonNumber}e${i}`, nowIso);
          }
        } else if (season.seasonNumber === seasonNumber) {
          for (let i = 1; i < episodeNumber; i++) {
            addWatchedEpisode(currentItem, `s${seasonNumber}e${i}`, nowIso);
          }
        }
      }
    } else {
      removeWatchedEpisode(currentItem, episodeId);
      for (const season of seasons) {
        if (season.seasonNumber > seasonNumber) {
          for (let i = 1; i <= season.episodeCount; i++) {
            removeWatchedEpisode(currentItem, `s${season.seasonNumber}e${i}`);
          }
        } else if (season.seasonNumber === seasonNumber) {
          for (let i = episodeNumber + 1; i <= season.episodeCount; i++) {
            removeWatchedEpisode(currentItem, `s${seasonNumber}e${i}`);
          }
        }
      }
    }

    currentItem.updatedAt = nowIso;
    next.updatedAt = nowIso;
    return next;
  }

  /**
   * Update the user's rating for an item in the watchlist.
   * @param {Object} wl
   * @param {{mediaId: string|number, mediaType: string, rating: number|null}} data
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function updateContentRating(wl, data, options) {
    if (!isPlainObject(data)) {
      throw new Error('Geçersiz puan güncelleme verisi');
    }
    const { mediaId, mediaType, rating } = data;
    assertMediaCategory(mediaType);

    const nowIso = resolveNowIso(options);
    const next = normalizeWatchlist(wl, options);
    const itemIndex = findItemIndex(next[mediaType], mediaId);
    if (itemIndex === -1) {
      throw new Error('Öğe bulunamadı');
    }

    next[mediaType][itemIndex].userRating = rating;
    next[mediaType][itemIndex].updatedAt = nowIso;
    next.updatedAt = nowIso;
    return next;
  }

  /**
   * Remove an item from its media category in the watchlist.
   * @param {Object} wl
   * @param {{id: string|number, mediaType: string}} data
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function removeFromWatchlist(wl, data, options) {
    if (!isPlainObject(data) || data.id === undefined || data.id === null) {
      throw new Error('Geçersiz parametreler');
    }
    const { id, mediaType } = data;
    assertMediaCategory(mediaType);

    const nowIso = resolveNowIso(options);
    const next = normalizeWatchlist(wl, options);
    const itemIndex = findItemIndex(next[mediaType], id);
    if (itemIndex === -1) {
      throw new Error('İzleme listesinden kaldırılacak öğe bulunamadı');
    }

    next[mediaType].splice(itemIndex, 1);
    setDeleted(next, mediaType, id, nowIso);
    next.updatedAt = nowIso;
    return next;
  }

  /**
   * Parse and normalize imported watchlist JSON. Throws on invalid JSON or non-object payload.
   * @param {string|Object} raw
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {{watchlist: Object, counts: {movie: number, tv: number, anime: number}}}
   */
  function importWatchlistData(raw, options) {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!isPlainObject(parsed)) {
      throw new Error('Geçersiz watchlist dosyası');
    }

    const watchlist = normalizeWatchlist(parsed, options);
    return {
      watchlist,
      counts: {
        movie: watchlist.movie.length,
        tv: watchlist.tv.length,
        anime: watchlist.anime.length
      }
    };
  }

  /**
   * Serialize a watchlist into formatted canonical JSON.
   * @param {Object} wl
   * @returns {string}
   */
  function serializeWatchlist(wl) {
    return JSON.stringify(normalizeWatchlist(wl), null, 2);
  }

  function parseTimestampMs(iso) {
    if (typeof iso !== 'string' || !iso) return 0;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  }

  function pickNewerItem(localItem, remoteItem) {
    const localMs = parseTimestampMs(localItem.updatedAt || localItem.dateAdded);
    const remoteMs = parseTimestampMs(remoteItem.updatedAt || remoteItem.dateAdded);
    const remoteWins = remoteMs > localMs;
    const winner = cloneValue(remoteWins ? remoteItem : localItem);
    const loser = remoteWins ? localItem : remoteItem;
    // Yayın bilgisi (sezonlar vb.) kullanıcı değişikliğinden bağımsız tazelenir:
    // hangi taraf daha yeni tazelendiyse onunki alınır.
    if (parseTimestampMs(loser.airSyncedAt) > parseTimestampMs(winner.airSyncedAt)) {
      for (const field of AIR_FIELDS) {
        if (field !== 'seenAired' && loser[field] !== undefined) winner[field] = cloneValue(loser[field]);
      }
    }
    // "Yeni bölüm" taban çizgisi yalnız ileri gider (yoksayılan sinyal geri gelmesin)
    const seen = Math.max(Number(winner.seenAired) || 0, Number(loser.seenAired) || 0);
    if (seen > 0) winner.seenAired = seen;
    return winner;
  }

  const sliderNameKey = name => normalizeTurkishLower(name).trim();

  /**
   * Liste yapısı birleştirme. Listeler adlarıyla anlam taşır (yapımın `status` alanı liste adıdır),
   * bu yüzden: liste düzeni son değiştirilen taraftan BÜTÜN olarak alınır (yeniden adlandırma/silme/
   * sıralama geri gelmez), aynı adlı listeler teke indirilir (her cihazın kendi varsayılan listeleri
   * farklı kimlikle doğar) ve birleşik yapımların kullandığı ama düzende olmayan liste diğer
   * taraftan eklenir (hiçbir yapım listesiz kalmaz).
   */
  function mergeCategorySliders(localList, remoteList, remoteNewer, usedNames) {
    const primary = remoteNewer ? remoteList : localList;
    const secondary = remoteNewer ? localList : remoteList;

    const merged = [];
    const seen = new Set();
    const push = slider => {
      const key = sliderNameKey(slider.name);
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(withSliderIcon({ id: slider.id, name: slider.name }, slider));
    };

    primary.forEach(push);
    if (usedNames) {
      for (const slider of secondary) {
        if (usedNames.has(sliderNameKey(slider.name))) push(slider);
      }
    }

    return merged.map((slider, index) => withSliderIcon({ id: slider.id, name: slider.name, index }, slider));
  }

  /**
   * Liste düzeni değiştiyse `slidersUpdatedAt` damgası basar (senkronda liste düzeninin
   * hangi cihazdan alınacağını belirler). Önceki belge yoksa dokunmaz.
   */
  function stampSliders(previous, next, options) {
    if (!previous || !isPlainObject(next)) return next;
    const prevSliders = JSON.stringify(normalizeWatchlist(previous, options).sliders);
    const nextSliders = JSON.stringify(normalizeWatchlist(next, options).sliders);
    if (prevSliders !== nextSliders) {
      return { ...next, slidersUpdatedAt: resolveNowIso(options) };
    }
    if (previous.slidersUpdatedAt && !next.slidersUpdatedAt) {
      return { ...next, slidersUpdatedAt: previous.slidersUpdatedAt };
    }
    return next;
  }

  /**
   * Last-write-wins merge of two watchlists at item granularity (`updatedAt`)
   * and slider granularity (`id` match with document `updatedAt` tie-break).
   * @param {Object} local
   * @param {Object} remote
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} Merged watchlist copy
   */
  function mergeWatchlists(local, remote, options) {
    const localNorm = normalizeWatchlist(local, options);
    const remoteNorm = normalizeWatchlist(remote, options);
    const localDocMs = parseTimestampMs(localNorm.updatedAt);
    const remoteDocMs = parseTimestampMs(remoteNorm.updatedAt);
    const remoteDocNewer = remoteDocMs > localDocMs;

    const merged = {
      movie: [],
      tv: [],
      anime: [],
      sliders: {}
    };

    for (const category of MEDIA_CATEGORIES) {
      const remoteById = new Map(remoteNorm[category].map(item => [String(item.id), item]));
      const seenIds = new Set();
      const candidates = [];

      for (const localItem of localNorm[category]) {
        const key = String(localItem.id);
        seenIds.add(key);
        const remoteItem = remoteById.get(key);
        candidates.push(remoteItem ? pickNewerItem(localItem, remoteItem) : cloneValue(localItem));
      }

      for (const remoteItem of remoteNorm[category]) {
        const key = String(remoteItem.id);
        if (!seenIds.has(key)) {
          candidates.push(cloneValue(remoteItem));
        }
      }

      // Silme kayıtlarını birleştir (en yeni kazanır) ve uygula
      const tombs = {};
      for (const src of [localNorm.deleted, remoteNorm.deleted]) {
        const ids = src && src[category];
        if (!ids) continue;
        for (const [id, iso] of Object.entries(ids)) {
          if (!tombs[id] || parseTimestampMs(iso) > parseTimestampMs(tombs[id])) tombs[id] = iso;
        }
      }
      for (const item of candidates) {
        const key = String(item.id);
        const tomb = tombs[key];
        if (!tomb) {
          merged[category].push(item);
          continue;
        }
        const itemMs = parseTimestampMs(item.updatedAt || item.dateAdded);
        if (itemMs > parseTimestampMs(tomb)) {
          // silindikten sonra yeniden eklenmiş / değiştirilmiş
          delete tombs[key];
          merged[category].push(item);
        }
      }
      if (Object.keys(tombs).length) {
        merged.deleted = merged.deleted || {};
        merged.deleted[category] = tombs;
      }
    }

    // Liste düzeni: son düzenlenen taraf kazanır. Damgası olmayan taraf listeye hiç dokunmamış
    // sayılır (en eski); iki tarafta da damga yoksa belge zamanına bakılır.
    const localSlidersMs = parseTimestampMs(localNorm.slidersUpdatedAt);
    const remoteSlidersMs = parseTimestampMs(remoteNorm.slidersUpdatedAt);
    const remoteSlidersNewer =
      localSlidersMs || remoteSlidersMs ? remoteSlidersMs > localSlidersMs : remoteDocNewer;
    for (const category of SLIDER_CATEGORIES) {
      const used = MEDIA_CATEGORIES.includes(category)
        ? new Set(merged[category].filter(i => i.status).map(i => sliderNameKey(i.status)))
        : null;
      merged.sliders[category] = mergeCategorySliders(
        localNorm.sliders[category],
        remoteNorm.sliders[category],
        remoteSlidersNewer,
        used
      );
    }
    const slidersStamp = remoteSlidersNewer ? remoteNorm.slidersUpdatedAt : localNorm.slidersUpdatedAt;
    if (slidersStamp) merged.slidersUpdatedAt = slidersStamp;

    if (remoteDocNewer && remoteNorm.updatedAt) {
      merged.updatedAt = remoteNorm.updatedAt;
    } else if (localNorm.updatedAt) {
      merged.updatedAt = localNorm.updatedAt;
    } else if (remoteNorm.updatedAt) {
      merged.updatedAt = remoteNorm.updatedAt;
    }

    return merged;
  }

  const WatchlistCore = {
    MEDIA_CATEGORIES,
    SLIDER_CATEGORIES,
    cloneValue,
    resolveNowIso,
    normalizeTurkishLower,
    createDefaultCategorySliders,
    createDefaultSliders,
    createEmptyWatchlist,
    normalizeWatchlist,
    addToWatchlist,
    bulkAddToWatchlist,
    updateWatchlist,
    updateEpisodeStatus,
    updateContentRating,
    removeFromWatchlist,
    importWatchlistData,
    stampSliders,
    serializeWatchlist,
    mergeWatchlists
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WatchlistCore;
  } else if (root) {
    root.WatchlistCore = WatchlistCore;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
