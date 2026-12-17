import { corsHeaders, jsonResponse, optionsResponse, requireAuth } from '../../_shared.js';

// Yalnız web sürümü (ve anahtarı olmayan, senkrona bağlı masaüstü) kullanır.
// TMDB anahtarı sunucuda gizli kalır; uç token ister, aksi halde kotan herkese açılırdı.
const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const ALLOWED_PREFIXES = ['search/', 'movie/', 'tv/', 'collection/'];

function resolveTmdbPath(params, requestUrl) {
  if (params && params.path) {
    const raw = Array.isArray(params.path) ? params.path.join('/') : String(params.path);
    return raw.replace(/^\/+/, '');
  }
  const url = new URL(requestUrl);
  return url.pathname.replace(/^\/api\/tmdb\/?/, '').replace(/^\/+/, '');
}

export async function onRequestOptions({ request, env }) {
  return optionsResponse(request, env);
}

export async function onRequestGet({ request, env, params }) {
  const denied = requireAuth(request, env);
  if (denied) return denied;
  const cors = corsHeaders(request, env);

  const apiKey = env && env.TMDB_API_KEY ? String(env.TMDB_API_KEY) : '';
  if (!apiKey) {
    return jsonResponse({ error: 'TMDB_API_KEY tanımlı değil', code: 'not_configured' }, 503, cors);
  }

  const tmdbPath = resolveTmdbPath(params, request.url);
  if (tmdbPath.includes('..') || !ALLOWED_PREFIXES.some(prefix => tmdbPath.startsWith(prefix))) {
    return jsonResponse({ error: 'Desteklenmeyen TMDB ucu' }, 400, cors);
  }

  const forwardParams = new URLSearchParams(new URL(request.url).searchParams);
  forwardParams.set('api_key', apiKey);

  const fetchImpl = env && typeof env.FETCH_FN === 'function' ? env.FETCH_FN : fetch;
  const upstream = await fetchImpl(`${TMDB_API_BASE}/${tmdbPath}?${forwardParams.toString()}`, {
    headers: { Accept: 'application/json' }
  });

  return new Response(await upstream.text(), {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
      // Yanıt token'a bağlı: yalnız tarayıcıda önbelleklensin, paylaşılan önbelleğe girmesin
      'Cache-Control': upstream.ok ? 'private, max-age=3600' : 'no-store',
      ...cors
    }
  });
}
