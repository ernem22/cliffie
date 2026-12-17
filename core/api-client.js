(function (root) {
  'use strict';

  const DEFAULT_TMDB_BASE_URL = 'https://api.themoviedb.org/3';
  const DEFAULT_ANILIST_BASE_URL = 'https://graphql.anilist.co';
  const DEFAULT_KITSU_BASE_URL = 'https://kitsu.io/api/edge';
  const DEFAULT_JIKAN_BASE_URL = 'https://api.jikan.moe/v4';
  const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

  function resolveFetch(fetchFn) {
    if (typeof fetchFn === 'function') {
      return fetchFn;
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function') {
      return globalThis.fetch.bind(globalThis);
    }
    throw new Error('fetch fonksiyonu bulunamadı');
  }

  function resolveSleep(sleepFn) {
    if (typeof sleepFn === 'function') {
      return sleepFn;
    }
    return (ms) => new Promise(resolve => setTimeout(resolve, ms));
  }

  function stripTrailingSlash(url) {
    return String(url || '').replace(/\/+$/, '');
  }

  function extractYear(dateString) {
    if (!dateString) return null;
    const year = new Date(dateString).getFullYear();
    return Number.isFinite(year) ? year : null;
  }

  async function fetchJson(fetchFn, url, options, apiLabel) {
    const response = await fetchFn(url, options);
    if (!response.ok) {
      throw new Error(`${apiLabel} API Hata: ${response.status}`);
    }
    return response.json();
  }

  /**
   * Pick the best matching anime item from search results by exact title or synonym match.
   * @param {string} searchText
   * @param {Array<Object>} results
   * @returns {Object|null}
   */
  function findBestMatch(searchText, results) {
    if (!Array.isArray(results) || results.length === 0) return null;
    const normalized = String(searchText || '').toLowerCase().trim();

    for (const result of results) {
      const title = String(result.title || '').toLowerCase().trim();
      const originalTitle = String(result.original_title || '').toLowerCase().trim();
      if (title === normalized || originalTitle === normalized) {
        return result;
      }
      if (Array.isArray(result.synonyms)) {
        for (const synonym of result.synonyms) {
          if (String(synonym || '').toLowerCase().trim() === normalized) {
            return result;
          }
        }
      }
    }

    return results[0];
  }

  /**
   * Run candidate async API functions in order until one succeeds.
   * @param {Function[]} apiFunctions
   * @param {any[]} args
   * @returns {Promise<any>}
   */
  async function runWithFallback(apiFunctions, args) {
    let lastError = null;
    for (const apiFunction of apiFunctions) {
      try {
        return await apiFunction(...args);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("Tüm API'ler başarısız oldu");
  }

  // ==================== TMDB Client ====================

  const TMDB_SEASON_CHUNK = 10;
  const TMDB_ONGOING = ['Returning Series', 'In Production', 'Planned', 'Pilot'];

  /**
   * TMDB dizi yanıtından yayın özeti. `airSig` yayın tarafında anlamlı bir şey değiştiğinde
   * (yeni sezon/bölüm, sıradaki bölümün tarihi, durum) değişir.
   */
  function tmdbAirInfo(showData) {
    const d = showData || {};
    const next = d.next_episode_to_air || null;
    const last = d.last_episode_to_air || null;
    const airStatus = TMDB_ONGOING.includes(d.status) ? 'ongoing' : d.status ? 'ended' : null;
    return {
      airStatus,
      airSig: [
        d.status || '',
        d.number_of_seasons || 0,
        d.number_of_episodes || 0,
        last ? last.id : '',
        next ? next.id : '',
        next ? next.air_date || '' : ''
      ].join('|'),
      nextEpisode: next
        ? { season: next.season_number, episode: next.episode_number, airDate: next.air_date || null }
        : null
    };
  }

  function normalizeTmdbSearchItem(item, fallbackType) {
    return {
      id: item.id,
      title: item.title || item.name,
      type: item.media_type || fallbackType,
      overview: item.overview,
      year: extractYear(item.release_date || item.first_air_date),
      imageUrl: item.poster_path ? `${TMDB_IMAGE_BASE}/w500${item.poster_path}` : null,
      backdropUrl: item.backdrop_path ? `${TMDB_IMAGE_BASE}/original${item.backdrop_path}` : null,
      voteAverage: item.vote_average
    };
  }

  /**
   * Create a fetch-based TMDB client with explicit config injection.
   * @param {{apiKey?: string, baseUrl?: string, fetchFn?: Function, proxyMode?: boolean}} [config]
   */
  function createTmdbClient(config = {}) {
    const apiKey = config.apiKey || '';
    const baseUrl = stripTrailingSlash(config.baseUrl || DEFAULT_TMDB_BASE_URL);
    const proxyMode = Boolean(config.proxyMode);
    const fetchFn = resolveFetch(config.fetchFn);

    function assertApiKey() {
      if (!proxyMode && !apiKey) {
        throw new Error('TMDB API anahtarı tanımlanmamış. Lütfen ayarlarınızı kontrol edin.');
      }
    }

    function buildTmdbUrl(endpoint, extraParams = {}) {
      assertApiKey();
      const params = new URLSearchParams();
      if (!proxyMode && apiKey) {
        params.set('api_key', apiKey);
      }
      for (const [k, v] of Object.entries(extraParams)) {
        if (v !== undefined && v !== null) {
          params.set(k, String(v));
        }
      }
      return `${baseUrl}${endpoint}?${params.toString()}`;
    }

    async function searchMedia(searchText, type = 'multi') {
      let endpoint = '/search/multi';
      if (type === 'movie') endpoint = '/search/movie';
      else if (type === 'tv') endpoint = '/search/tv';

      const url = buildTmdbUrl(endpoint, { query: searchText, language: 'en-US' });
      const data = await fetchJson(fetchFn, url, undefined, 'TMDB');
      const results = Array.isArray(data && data.results) ? data.results : [];
      return results.map(item => normalizeTmdbSearchItem(item, type));
    }

    async function getDetails(id, type = 'movie') {
      if (id === undefined || id === null) {
        throw new Error('TMDB içerik ID bilgisi eksik');
      }
      if (type !== 'movie' && type !== 'tv') {
        throw new Error(`Geçersiz TMDB içerik türü: ${type}`);
      }
      const url = buildTmdbUrl(`/${type}/${id}`, { language: 'en-US' });
      return fetchJson(fetchFn, url, undefined, 'TMDB');
    }

    /** Dizinin yayın durumu (tek istek). `airSig` değişmediyse sezonları yeniden çekmeye gerek yok. */
    async function getTvAirInfo(tvId) {
      const showData = await fetchJson(fetchFn, buildTmdbUrl(`/tv/${tvId}`, { language: 'en-US' }), undefined, 'TMDB');
      return tmdbAirInfo(showData);
    }

    /**
     * Tüm sezonlar ve bölümleri. Sezonlar `append_to_response` ile 10'arlı gruplar halinde
     * çekilir (TMDB tek istekte en çok 20 ek kabul eder): 10 sezona kadar 2 istek.
     * Bir grup alınamazsa hata fırlatılır; yarım sezon listesi kaydedilip ilerleme bozulmasın.
     */
    async function getTvShowSeasons(tvId) {
      const showUrl = buildTmdbUrl(`/tv/${tvId}`, { language: 'en-US' });
      const showData = await fetchJson(fetchFn, showUrl, undefined, 'TMDB');
      const wanted = (showData.seasons || []).filter(season => season.season_number !== 0 && season.episode_count >= 1);
      const details = {};
      for (let i = 0; i < wanted.length; i += TMDB_SEASON_CHUNK) {
        const chunk = wanted.slice(i, i + TMDB_SEASON_CHUNK);
        const url = buildTmdbUrl(`/tv/${tvId}`, {
          language: 'en-US',
          append_to_response: chunk.map(season => `season/${season.season_number}`).join(',')
        });
        const data = await fetchJson(fetchFn, url, undefined, 'TMDB');
        for (const season of chunk) {
          details[season.season_number] = data[`season/${season.season_number}`] || null;
        }
      }

      const seasons = [];
      for (const season of wanted) {
        const seasonData = details[season.season_number];
        if (!seasonData) {
          continue;
        }
        const episodes = (seasonData.episodes || []).map(ep => ({
          episodeId: ep.id,
          episodeNumber: ep.episode_number,
          title: ep.name,
          overview: ep.overview,
          stillUrl: ep.still_path ? `${TMDB_IMAGE_BASE}/original${ep.still_path}` : null,
          airDate: ep.air_date,
          voteAverage: ep.vote_average
        }));

        seasons.push({
          seasonNumber: season.season_number,
          seasonName: season.name,
          episodeCount: episodes.length,
          overview: season.overview,
          posterUrl: season.poster_path ? `${TMDB_IMAGE_BASE}/w500${season.poster_path}` : null,
          airDate: season.air_date,
          episodes
        });
      }

      return {
        id: showData.id,
        title: showData.name,
        overview: showData.overview,
        posterUrl: showData.poster_path ? `${TMDB_IMAGE_BASE}/w500${showData.poster_path}` : null,
        backdropUrl: showData.backdrop_path
          ? `${TMDB_IMAGE_BASE}/original${showData.backdrop_path}`
          : null,
        totalSeasons: seasons.length,
        seasons,
        ...tmdbAirInfo(showData)
      };
    }

    /**
     * TMDB koleksiyon + öneri grupları.
     * @param {number|string} id
     * @param {'movie'|'tv'} [type]
     * @param {{light?: boolean}} [opts] light: yalnız koleksiyon (tarama modu)
     */
    async function getMediaRelations(id, type = 'movie', opts = {}) {
      const kind = type === 'tv' ? 'tv' : 'movie';
      const get = (endpoint) =>
        fetchJson(fetchFn, buildTmdbUrl(endpoint, { language: 'en-US' }), undefined, 'TMDB');
      const toEntry = r => ({
        id: r.id,
        title: r.title || r.name,
        type: kind,
        year: extractYear(r.release_date || r.first_air_date),
        imageUrl: r.poster_path ? `${TMDB_IMAGE_BASE}/w500${r.poster_path}` : null,
        rating: r.vote_average || null
      });

      const groups = [];
      const detail = await get(`/${kind}/${id}`);
      const collection = detail && detail.belongs_to_collection;
      if (kind === 'movie' && collection && collection.id) {
        try {
          const col = await get(`/collection/${collection.id}`);
          const parts = (col.parts || [])
            .filter(p => p.id !== Number(id))
            .sort((a, b) =>
              String(a.release_date || '9999').localeCompare(String(b.release_date || '9999'))
            )
            .map(toEntry);
          if (parts.length) {
            groups.push({ relation: 'COLLECTION', collectionName: col.name, entries: parts });
          }
        } catch (_err) {
          // koleksiyon alınamazsa öneriler yine gösterilir
        }
      }
      if (opts && opts.light) return groups;
      try {
        const rec = await get(`/${kind}/${id}/recommendations`);
        const entries = (rec.results || []).slice(0, 12).map(toEntry);
        if (entries.length) groups.push({ relation: 'RECOMMENDATION', entries });
      } catch (_err) {
        // öneri yoksa sorun değil
      }
      return groups;
    }

    return {
      searchMedia,
      getTvAirInfo,
      getTvShowSeasons,
      getDetails,
      getMediaRelations
    };
  }

  // ==================== AniList Client ====================

  const ANILIST_SEARCH_QUERY = `
query ($search: String) {
  Page(page: 1, perPage: 10) {
    media(search: $search, type: ANIME, sort: POPULARITY_DESC) {
      id
      title { romaji english }
      coverImage { large medium }
      startDate { year }
      format
      episodes
      status
      averageScore
    }
  }
}`;

  const ANILIST_DETAILS_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    title { romaji english native }
    coverImage { large medium }
    bannerImage
    format
    episodes
    duration
    status
    season
    seasonYear
    description
    averageScore
    genres
    studios { nodes { name } }
    startDate { year month day }
    endDate { year month day }
  }
}`;

  const ANILIST_RELATIONS_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    relations {
      edges {
        id
        relationType
        node {
          id
          title { romaji english }
          format
          type
          status
          episodes
          coverImage { medium }
          startDate { year }
        }
      }
    }
  }
}`;

  const ANILIST_AIRING_QUERY = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    title { romaji english }
    episodes
    status
    nextAiringEpisode { episode airingAt }
    airingSchedule(notYetAired: true, perPage: 50) { nodes { episode airingAt } }
  }
}`;

  /** AniList yanıtından tek sezonluk bölüm yapısı + yayın özeti. */
  function anilistSeasons(anime) {
    const title = (anime.title && (anime.title.romaji || anime.title.english)) || '';
    const next = anime.nextAiringEpisode || null;
    const schedule = ((anime.airingSchedule && anime.airingSchedule.nodes) || [])
      .filter(node => node && node.episode > 0 && node.airingAt);
    if (next && !schedule.some(node => node.episode === next.episode)) schedule.push(next);
    schedule.sort((a, b) => a.episode - b.episode);
    const lastScheduled = schedule.length ? schedule[schedule.length - 1].episode : 0;
    const known = Math.max(anime.episodes || 0, lastScheduled);
    const episodes = schedule
      .filter(node => node.episode <= known)
      .map(node => ({ episodeNumber: node.episode, airDate: new Date(node.airingAt * 1000).toISOString() }));
    const ongoing = anime.status === 'RELEASING' || anime.status === 'NOT_YET_RELEASED' || anime.status === 'HIATUS';
    return {
      id: anime.id,
      title,
      totalSeasons: 1,
      airStatus: anime.status ? (ongoing ? 'ongoing' : 'ended') : null,
      airSig: [anime.status || '', anime.episodes || 0, next ? next.episode : '', next ? next.airingAt : ''].join('|'),
      seasons: known > 0
        ? [{ seasonNumber: 1, episodeCount: known, name: title, ...(episodes.length ? { episodes } : {}) }]
        : []
    };
  }

  function normalizeAnilistItem(item, preferEnglish = false) {
    const titleObj = item.title || {};
    const cover = item.coverImage || {};
    return {
      id: item.id,
      title: preferEnglish ? (titleObj.english || titleObj.romaji) : (titleObj.romaji || titleObj.english),
      original_title: titleObj.romaji,
      type: 'anime',
      year: item.startDate ? item.startDate.year : null,
      imageUrl: cover.large || cover.medium || null,
      score: item.averageScore ? item.averageScore / 10 : null,
      status: item.status,
      episodes: item.episodes,
      ...(Array.isArray(item.synonyms) ? { synonyms: item.synonyms } : {})
    };
  }

  /**
   * Create a fetch-based AniList GraphQL client.
   * @param {{baseUrl?: string, fetchFn?: Function, sleepFn?: Function}} [config]
   */
  function createAnilistClient(config = {}) {
    const baseUrl = stripTrailingSlash(config.baseUrl || DEFAULT_ANILIST_BASE_URL);
    const fetchFn = resolveFetch(config.fetchFn);
    const sleep = resolveSleep(config.sleepFn);

    async function fetchGraphQL(query, variables = {}) {
      return fetchJson(
        fetchFn,
        baseUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({ query, variables })
        },
        'AniList'
      );
    }

    async function searchAnime(searchText) {
      const data = await fetchGraphQL(ANILIST_SEARCH_QUERY, { search: searchText });
      const media = data && data.data && data.data.Page && data.data.Page.media;
      if (!Array.isArray(media)) return [];
      return media.map(item => normalizeAnilistItem(item, false));
    }

    async function getAnimeDetails(animeId) {
      const data = await fetchGraphQL(ANILIST_DETAILS_QUERY, { id: parseInt(animeId, 10) });
      const anime = data && data.data && data.data.Media;
      if (!anime) {
        throw new Error('Anime detayları alınamadı');
      }
      return {
        id: anime.id,
        title: anime.title.romaji || anime.title.english,
        original_title: anime.title.romaji,
        native_title: anime.title.native,
        overview: anime.description,
        imageUrl: anime.coverImage ? anime.coverImage.large || anime.coverImage.medium : null,
        backdrop_path: anime.bannerImage || null,
        year: anime.startDate ? anime.startDate.year : null,
        score: anime.averageScore ? anime.averageScore / 10 : null,
        status: anime.status,
        totalEpisodes: anime.episodes,
        genres: anime.genres || []
      };
    }

    /**
     * Tek sezon + yayın takvimi. Yayını süren animede `episodes` boş gelir; bu durumda bilinen
     * bölüm sayısı sıradaki/planlanmış bölümlerden türetilir. Yayınlanmamış bölümler
     * `episodes` dizisinde tam zaman damgasıyla (airDate) yer alır.
     */
    async function getAnimeSeasons(animeId) {
      const data = await fetchGraphQL(ANILIST_AIRING_QUERY, { id: parseInt(animeId, 10) });
      const anime = data && data.data && data.data.Media;
      if (!anime) {
        throw new Error('Anime detayları alınamadı');
      }
      return anilistSeasons(anime);
    }

    async function batchSearchAnime(searchTexts) {
      if (!Array.isArray(searchTexts) || searchTexts.length === 0) return {};

      const batchSize = 20;
      const results = {};

      for (let i = 0; i < searchTexts.length; i += batchSize) {
        const batch = searchTexts.slice(i, i + batchSize);
        const queryBody = batch
          .map(
            (_, idx) => `
          search${idx}: Page(page: 1, perPage: 5) {
            media(search: $search${idx}, type: ANIME, sort: POPULARITY_DESC) {
              id
              title { romaji english }
              coverImage { large medium }
              startDate { year }
              format
              episodes
              status
              averageScore
              synonyms
            }
          }`
          )
          .join('\n');

        const varDecls = batch.map((_, idx) => `$search${idx}: String`).join(', ');
        const fullQuery = `query(${varDecls}) {\n${queryBody}\n}`;
        const variables = {};
        batch.forEach((text, idx) => {
          variables[`search${idx}`] = text;
        });

        const data = await fetchGraphQL(fullQuery, variables);
        if (data && data.data) {
          batch.forEach((searchText, idx) => {
            const entry = data.data[`search${idx}`];
            if (entry && Array.isArray(entry.media)) {
              const normalized = entry.media.map(item => normalizeAnilistItem(item, true));
              const bestMatch = findBestMatch(searchText, normalized);
              results[searchText] = bestMatch ? [bestMatch] : [];
            } else {
              results[searchText] = [];
            }
          });
        }

        if (i + batchSize < searchTexts.length) {
          await sleep(1000);
        }
      }

      return results;
    }

    async function getAnimeRelations(animeId) {
      const data = await fetchGraphQL(ANILIST_RELATIONS_QUERY, { id: parseInt(animeId, 10) });
      const edges =
        data && data.data && data.data.Media && data.data.Media.relations
          ? data.data.Media.relations.edges
          : null;

      if (!Array.isArray(edges)) return [];

      const grouped = {};
      for (const relation of edges) {
        const node = relation.node;
        if (!node || node.type !== 'ANIME') continue;

        const relationType = relation.relationType;
        if (!grouped[relationType]) grouped[relationType] = [];
        grouped[relationType].push({
          id: node.id,
          title: node.title.english || node.title.romaji,
          type: 'anime',
          format: node.format,
          episodes: node.episodes,
          year: node.startDate ? node.startDate.year : null,
          imageUrl: node.coverImage ? node.coverImage.medium : null
        });
      }

      return Object.entries(grouped).map(([relation, entries]) => ({ relation, entries }));
    }

    return {
      searchAnime,
      getAnimeDetails,
      getAnimeSeasons,
      batchSearchAnime,
      getAnimeRelations
    };
  }

  // ==================== Kitsu Client ====================

  const KITSU_HEADERS = {
    Accept: 'application/vnd.api+json',
    'Content-Type': 'application/vnd.api+json'
  };

  function normalizeKitsuSearchItem(item) {
    const attrs = item.attributes || {};
    const titles = attrs.titles || {};
    const poster = attrs.posterImage || {};
    return {
      id: item.id,
      title: titles.ja_jp || titles.en_jp || attrs.canonicalTitle || titles.en,
      original_title: titles.ja_jp,
      type: 'anime',
      year: extractYear(attrs.startDate),
      imageUrl: poster.medium || poster.original || null,
      score: attrs.averageRating ? parseFloat(attrs.averageRating) / 10 : null,
      status: attrs.status,
      episodes: attrs.episodeCount
    };
  }

  /**
   * Create a fetch-based Kitsu REST client.
   * @param {{baseUrl?: string, fetchFn?: Function, sleepFn?: Function}} [config]
   */
  function createKitsuClient(config = {}) {
    const baseUrl = stripTrailingSlash(config.baseUrl || DEFAULT_KITSU_BASE_URL);
    const fetchFn = resolveFetch(config.fetchFn);
    const sleep = resolveSleep(config.sleepFn);

    async function searchWithLimit(searchText, limit) {
      const params = new URLSearchParams({
        'filter[text]': searchText,
        'page[limit]': String(limit),
        sort: '-userCount'
      });
      const data = await fetchJson(
        fetchFn,
        `${baseUrl}/anime?${params.toString()}`,
        { headers: KITSU_HEADERS },
        'Kitsu'
      );
      if (!data || !Array.isArray(data.data)) return [];
      return data.data.map(normalizeKitsuSearchItem);
    }

    async function searchAnime(searchText) {
      return searchWithLimit(searchText, 10);
    }

    async function batchSearchAnime(searchTexts) {
      if (!Array.isArray(searchTexts) || searchTexts.length === 0) return {};

      const results = {};
      const batchSize = 5;

      for (let i = 0; i < searchTexts.length; i += batchSize) {
        const batch = searchTexts.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (searchText) => {
            try {
              const normalized = await searchWithLimit(searchText, 5);
              const bestMatch = findBestMatch(searchText, normalized);
              return { searchText, results: bestMatch ? [bestMatch] : [] };
            } catch (_err) {
              return { searchText, results: [] };
            }
          })
        );

        for (const entry of batchResults) {
          results[entry.searchText] = entry.results;
        }

        if (i + batchSize < searchTexts.length) {
          await sleep(1000);
        }
      }

      return results;
    }

    async function getAnimeDetails(animeId) {
      const payload = await fetchJson(
        fetchFn,
        `${baseUrl}/anime/${animeId}`,
        { headers: KITSU_HEADERS },
        'Kitsu'
      );
      const anime = payload && payload.data;
      if (!anime || !anime.attributes) {
        throw new Error('Anime detayları alınamadı');
      }
      const attrs = anime.attributes;
      const titles = attrs.titles || {};
      const poster = attrs.posterImage || {};
      const cover = attrs.coverImage || {};

      return {
        id: anime.id,
        title: titles.ja_jp || titles.en_jp || attrs.canonicalTitle || titles.en,
        original_title: titles.ja_jp,
        native_title: titles.ja_jp,
        overview: attrs.synopsis,
        imageUrl: poster.large || poster.medium || null,
        backdrop_path: cover.large || cover.original || null,
        year: extractYear(attrs.startDate),
        score: attrs.averageRating ? parseFloat(attrs.averageRating) / 10 : null,
        status: attrs.status,
        totalEpisodes: attrs.episodeCount,
        genres: [],
        episodeLength: attrs.episodeLength
      };
    }

    async function getAnimeSeasons(animeId) {
      const details = await getAnimeDetails(animeId);
      const episodes = details.totalEpisodes || 0;
      return {
        id: animeId,
        title: details.title,
        totalSeasons: 1,
        seasons: [
          {
            seasonNumber: 1,
            episodeCount: episodes,
            name: details.title
          }
        ]
      };
    }

    return {
      searchAnime,
      getAnimeDetails,
      getAnimeSeasons,
      batchSearchAnime
    };
  }

  // ==================== Jikan Client ====================

  /**
   * Create a fetch-based Jikan REST client with retry/backoff handling.
   * @param {{baseUrl?: string, fetchFn?: Function, sleepFn?: Function, requestDelayMs?: number}} [config]
   */
  function createJikanClient(config = {}) {
    const baseUrl = stripTrailingSlash(config.baseUrl || DEFAULT_JIKAN_BASE_URL);
    const fetchFn = resolveFetch(config.fetchFn);
    const sleep = resolveSleep(config.sleepFn);
    const requestDelayMs = typeof config.requestDelayMs === 'number' ? config.requestDelayMs : 1000;

    async function fetchWithRetry(url, maxRetries = 3) {
      let retries = 0;
      let lastError = null;

      while (retries <= maxRetries) {
        try {
          if (retries > 0) {
            const delay = 4000 * Math.pow(2, retries - 1);
            await sleep(delay);
          }

          const response = await fetchFn(url);
          if (response.status === 429) {
            const retryAfter = response.headers && typeof response.headers.get === 'function'
              ? parseInt(response.headers.get('Retry-After') || '5', 10)
              : 5;
            await sleep((Number.isFinite(retryAfter) ? retryAfter : 5) * 1000);
            retries++;
            continue;
          }
          if (!response.ok) {
            throw new Error(`Jikan API Hata: ${response.status}`);
          }
          return await response.json();
        } catch (error) {
          lastError = error;
          if (error && error.name === 'TypeError') {
            retries++;
            continue;
          }
          if (error && String(error.message).includes('429')) {
            retries++;
            await sleep(5000 * retries);
            continue;
          }
          if (error && String(error.message).includes('Jikan API Hata')) {
            retries++;
            await sleep(2000 * retries);
            continue;
          }
          throw error;
        }
      }

      throw lastError || new Error('Jikan API maksimum deneme sayısına ulaşıldı');
    }

    async function searchAnime(searchText) {
      if (requestDelayMs > 0) await sleep(requestDelayMs);
      const data = await fetchWithRetry(
        `${baseUrl}/anime?q=${encodeURIComponent(searchText)}&sfw=true`
      );
      if (!data || !Array.isArray(data.data)) return [];

      return data.data.map(anime => ({
        id: anime.mal_id,
        title: anime.title_japanese || anime.title,
        original_title: anime.title_japanese || anime.title,
        type: 'anime',
        imageUrl: anime.images && anime.images.jpg ? anime.images.jpg.image_url : null,
        year: extractYear(anime.aired && anime.aired.from),
        score: anime.score,
        status: anime.status,
        episodes: anime.episodes,
        synopsis: anime.synopsis
      }));
    }

    async function getAnimeSeasons(animeId) {
      if (requestDelayMs > 0) await sleep(requestDelayMs);
      const data = await fetchWithRetry(`${baseUrl}/anime/${animeId}/episodes`);
      if (!data || !Array.isArray(data.data)) return [];

      return [
        {
          seasonNumber: 1,
          episodeCount: data.data.length,
          episodes: data.data.map(ep => ({
            number: ep.mal_id,
            title: ep.title,
            aired: ep.aired
          }))
        }
      ];
    }

    async function getAnimeDetails(animeId) {
      if (requestDelayMs > 0) await sleep(requestDelayMs);
      const data = await fetchWithRetry(`${baseUrl}/anime/${animeId}/full`);
      if (!data || !data.data) return null;

      const anime = data.data;
      return {
        id: anime.mal_id,
        title: anime.title_japanese || anime.title,
        original_title: anime.title_japanese || anime.title,
        type: 'anime',
        imageUrl: anime.images && anime.images.jpg ? anime.images.jpg.image_url : null,
        year: anime.year ?? extractYear(anime.aired && anime.aired.from),
        score: anime.score,
        status: anime.status,
        episodes: anime.episodes,
        synopsis: anime.synopsis,
        genres: Array.isArray(anime.genres) ? anime.genres.map(g => g.name) : [],
        studios: Array.isArray(anime.studios) ? anime.studios.map(s => s.name) : [],
        duration: anime.duration,
        rating: anime.rating,
        popularity: anime.popularity,
        members: anime.members,
        favorites: anime.favorites,
        season: anime.season
      };
    }

    async function getAnimeRelations(animeId) {
      if (requestDelayMs > 0) await sleep(requestDelayMs);
      const data = await fetchWithRetry(`${baseUrl}/anime/${animeId}/relations`);
      if (!data || !Array.isArray(data.data)) return [];

      const relationGroups = {};
      for (const relation of data.data) {
        const relationType = String(relation.relation || '').toUpperCase().replace(/\s+/g, '_');
        if (!relationGroups[relationType]) relationGroups[relationType] = [];

        for (const entry of relation.entry || []) {
          if (entry.type === 'anime') {
            relationGroups[relationType].push({
              id: entry.mal_id,
              title: entry.name,
              type: 'anime',
              imageUrl: entry.images && entry.images.jpg ? entry.images.jpg.image_url : undefined
            });
          }
        }
      }

      return Object.entries(relationGroups)
        .filter(([, entries]) => entries.length > 0)
        .map(([relation, entries]) => ({ relation, entries }));
    }

    return {
      searchAnime,
      getAnimeSeasons,
      getAnimeDetails,
      getAnimeRelations
    };
  }

  // ==================== Anime Fallback Orchestration ====================

  /**
   * Create the anime fallback client orchestrating AniList -> Kitsu -> Jikan.
   * @param {{anilist?: Object, kitsu?: Object, jikan?: Object, fetchFn?: Function, sleepFn?: Function, jikanDelayMs?: number}} [config]
   */
  function createAnimeClient(config = {}) {
    const sleep = resolveSleep(config.sleepFn);
    const jikanDelayMs = typeof config.jikanDelayMs === 'number' ? config.jikanDelayMs : 1000;
    const anilist = config.anilist || createAnilistClient({ fetchFn: config.fetchFn, sleepFn: sleep });
    const kitsu = config.kitsu || createKitsuClient({ fetchFn: config.fetchFn, sleepFn: sleep });
    const jikan = config.jikan || createJikanClient({
      fetchFn: config.fetchFn,
      sleepFn: sleep,
      requestDelayMs: jikanDelayMs
    });

    function searchAnime(searchText) {
      return runWithFallback(
        [anilist.searchAnime, kitsu.searchAnime, jikan.searchAnime],
        [searchText]
      );
    }

    function getAnimeDetails(animeId) {
      return runWithFallback(
        [anilist.getAnimeDetails, kitsu.getAnimeDetails, jikan.getAnimeDetails],
        [animeId]
      );
    }

    function getAnimeSeasons(animeId) {
      return runWithFallback(
        [anilist.getAnimeSeasons, kitsu.getAnimeSeasons, jikan.getAnimeSeasons],
        [animeId]
      );
    }

    function getAnimeRelations(animeId) {
      return runWithFallback(
        [anilist.getAnimeRelations, jikan.getAnimeRelations],
        [animeId]
      );
    }

    async function batchSearchAnime(searchTexts) {
      if (!Array.isArray(searchTexts) || searchTexts.length === 0) return {};

      const results = {};
      const anilistResults = await anilist.batchSearchAnime(searchTexts).catch(() => ({}));
      Object.assign(results, anilistResults);

      const missingTitles = searchTexts.filter(
        title => !results[title] || !Array.isArray(results[title]) || results[title].length === 0
      );

      if (missingTitles.length > 0) {
        const kitsuResults = await kitsu.batchSearchAnime(missingTitles).catch(() => ({}));
        Object.assign(results, kitsuResults);

        const stillMissing = missingTitles.filter(
          title => !results[title] || !Array.isArray(results[title]) || results[title].length === 0
        );

        for (const title of stillMissing) {
          try {
            if (jikanDelayMs > 0) await sleep(jikanDelayMs);
            const jikanResults = await jikan.searchAnime(title);
            const bestMatch = findBestMatch(title, jikanResults);
            results[title] = bestMatch ? [bestMatch] : [];
          } catch (_err) {
            results[title] = [];
          }
        }
      }

      return results;
    }

    return {
      searchAnime,
      batchSearchAnime,
      getAnimeDetails,
      getAnimeSeasons,
      getAnimeRelations,
      anilist,
      kitsu,
      jikan
    };
  }

  const ApiClient = {
    DEFAULT_TMDB_BASE_URL,
    DEFAULT_ANILIST_BASE_URL,
    DEFAULT_KITSU_BASE_URL,
    DEFAULT_JIKAN_BASE_URL,
    findBestMatch,
    runWithFallback,
    createTmdbClient,
    createAnilistClient,
    createKitsuClient,
    createJikanClient,
    createAnimeClient
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ApiClient;
  } else if (root) {
    root.ApiClient = ApiClient;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
