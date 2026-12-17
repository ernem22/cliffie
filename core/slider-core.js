(function (root) {
  'use strict';

  const WatchlistCore =
    typeof require === 'function'
      ? require('./watchlist-core')
      : root && root.WatchlistCore;

  if (!WatchlistCore) {
    throw new Error('WatchlistCore yüklenmeden SliderCore başlatılamaz');
  }

  const {
    MEDIA_CATEGORIES,
    SLIDER_CATEGORIES,
    normalizeWatchlist,
    resolveNowIso,
    normalizeTurkishLower
  } = WatchlistCore;

  function resolveSeedMs(options) {
    if (options && typeof options === 'object' && typeof options.nowMs === 'number') {
      return options.nowMs;
    }
    if (options && typeof options === 'object' && typeof options.nowIso === 'string') {
      const parsed = Date.parse(options.nowIso);
      if (Number.isFinite(parsed)) return parsed;
    }
    if (typeof options === 'string' && options) {
      const parsed = Date.parse(options);
      if (Number.isFinite(parsed)) return parsed;
    }
    return Date.now();
  }

  function assertSliderCategory(category) {
    if (!SLIDER_CATEGORIES.includes(category)) {
      throw new Error(`Geçersiz slider kategorisi: ${category}`);
    }
  }

  function assertMediaCategory(mediaType) {
    if (!MEDIA_CATEGORIES.includes(mediaType)) {
      throw new Error(`Geçersiz medya türü: ${mediaType}`);
    }
  }

  function findSliderLocation(sliders, sliderId) {
    for (const category of SLIDER_CATEGORIES) {
      const list = sliders[category] || [];
      const index = list.findIndex(s => s.id === sliderId);
      if (index !== -1) {
        return { category, index, slider: list[index] };
      }
    }
    return null;
  }

  /**
   * Create a slider in the canonical category map (`homepage | movie | tv | anime`).
   * Legacy Shape A fields (`type`, `itemIds`) are ignored; missing category defaults to `'movie'`.
   * @param {Object} wl
   * @param {{id?: string, name: string, category?: string}|string} input
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function createSlider(wl, input, options) {
    const raw = typeof input === 'string' ? { name: input } : input;
    if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.trim()) {
      throw new Error('Slider adı boş olamaz');
    }

    const category = raw.category || 'movie';
    assertSliderCategory(category);

    const next = normalizeWatchlist(wl, options);
    const list = next.sliders[category];
    const maxIndex = list.reduce((max, s) => Math.max(max, Number.isFinite(s.index) ? s.index : -1), -1);
    const seedMs = resolveSeedMs(options);
    const sliderId = raw.id || `${category}-slider-${seedMs}`;

    list.push({
      id: sliderId,
      name: raw.name.trim(),
      index: maxIndex + 1
    });

    next.updatedAt = resolveNowIso(options);
    return next;
  }

  /**
   * Rename an existing slider by ID.
   * Accepts `(wl, sliderId, name, options)` or `(wl, { id, name }, options)`.
   * @param {Object} wl
   * @param {string|{id: string, name: string}} sliderIdOrObj
   * @param {string|Object} [nameOrOptions]
   * @param {string|Object} [maybeOptions]
   * @returns {Object} New watchlist copy
   */
  function updateSlider(wl, sliderIdOrObj, nameOrOptions, maybeOptions) {
    let sliderId;
    let name;
    let options;

    if (sliderIdOrObj && typeof sliderIdOrObj === 'object') {
      sliderId = sliderIdOrObj.id;
      name = sliderIdOrObj.name;
      options = nameOrOptions;
    } else {
      sliderId = sliderIdOrObj;
      name = nameOrOptions;
      options = maybeOptions;
    }

    if (!sliderId || typeof name !== 'string' || !name.trim()) {
      throw new Error('Geçersiz slider güncelleme verisi');
    }

    const next = normalizeWatchlist(wl, options);
    const loc = findSliderLocation(next.sliders, sliderId);
    if (!loc) {
      throw new Error('Güncellenecek slider bulunamadı');
    }

    loc.slider.name = name.trim();
    next.updatedAt = resolveNowIso(options);
    return next;
  }

  /**
   * Delete a slider by ID and re-index remaining sliders in its category.
   * Item statuses are left untouched per membership model.
   * @param {Object} wl
   * @param {string} sliderId
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function deleteSlider(wl, sliderId, options) {
    if (!sliderId) {
      throw new Error('Slider ID bilgisi eksik');
    }

    const next = normalizeWatchlist(wl, options);
    const loc = findSliderLocation(next.sliders, sliderId);
    if (!loc) {
      throw new Error('Silinecek slider bulunamadı');
    }

    const list = next.sliders[loc.category];
    list.splice(loc.index, 1);
    list.forEach((slider, idx) => {
      slider.index = idx;
    });

    next.updatedAt = resolveNowIso(options);
    return next;
  }

  /**
   * Reorder sliders within a category according to an ordered list of slider IDs.
   * @param {Object} wl
   * @param {string} category
   * @param {string[]} sliderOrder
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function reorderSliders(wl, category, sliderOrder, options) {
    assertSliderCategory(category);
    if (!Array.isArray(sliderOrder)) {
      throw new Error('Geçersiz slider sıralaması');
    }

    const next = normalizeWatchlist(wl, options);
    const currentList = next.sliders[category];
    const sliderMap = new Map(currentList.map(s => [s.id, s]));
    const seen = new Set();
    const reordered = [];

    for (const sliderId of sliderOrder) {
      const slider = sliderMap.get(sliderId);
      if (!slider) {
        throw new Error(`Slider bulunamadı: ${sliderId}`);
      }
      if (!seen.has(sliderId)) {
        seen.add(sliderId);
        reordered.push({ ...slider, index: reordered.length });
      }
    }

    // Keep any sliders omitted from `sliderOrder` at the end rather than silently dropping them.
    for (const slider of currentList) {
      if (!seen.has(slider.id)) {
        reordered.push({ ...slider, index: reordered.length });
      }
    }

    next.sliders[category] = reordered;
    next.updatedAt = resolveNowIso(options);
    return next;
  }

  /**
   * Assign an item to a slider by updating its `status` to the slider's name.
   * @param {Object} wl
   * @param {string} sliderId
   * @param {string|number} itemId
   * @param {string} mediaType
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function addItemToSlider(wl, sliderId, itemId, mediaType, options) {
    assertMediaCategory(mediaType);

    const next = normalizeWatchlist(wl, options);
    const loc = findSliderLocation(next.sliders, sliderId);
    if (!loc) {
      throw new Error('Slider bulunamadı');
    }

    const item = next[mediaType].find(entry => String(entry.id) === String(itemId));
    if (!item) {
      throw new Error('Öğe bulunamadı');
    }

    const nowIso = resolveNowIso(options);
    item.status = loc.slider.name;
    item.updatedAt = nowIso;
    next.updatedAt = nowIso;
    return next;
  }

  /**
   * Remove an item from a slider by moving its `status` back to the category's default "İzlenecek" slider.
   * @param {Object} wl
   * @param {string} sliderId
   * @param {string|number} itemId
   * @param {string} mediaType
   * @param {string|{nowIso?: string, nowMs?: number}|undefined} options
   * @returns {Object} New watchlist copy
   */
  function removeItemFromSlider(wl, sliderId, itemId, mediaType, options) {
    assertMediaCategory(mediaType);

    const next = normalizeWatchlist(wl, options);
    const loc = findSliderLocation(next.sliders, sliderId);
    if (!loc) {
      throw new Error('Slider bulunamadı');
    }

    const item = next[mediaType].find(entry => String(entry.id) === String(itemId));
    if (!item) {
      throw new Error('Öğe bulunamadı');
    }

    const categorySliders = next.sliders[mediaType] || [];
    const defaultToWatch = categorySliders.find(s =>
      normalizeTurkishLower(s.name).includes('izlenecek')
    );
    const nowIso = resolveNowIso(options);

    item.status = defaultToWatch ? defaultToWatch.name : 'İzlenecek';
    item.updatedAt = nowIso;
    next.updatedAt = nowIso;
    return next;
  }

  const SliderCore = {
    createSlider,
    updateSlider,
    deleteSlider,
    reorderSliders,
    addItemToSlider,
    removeItemFromSlider
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SliderCore;
  } else if (root) {
    root.SliderCore = SliderCore;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
