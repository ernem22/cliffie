import WatchlistCore from '../../core/watchlist-core.js';
import { corsHeaders, hashText, jsonResponse, optionsResponse, requireAuth } from '../_shared.js';

// Tek hesaplı model: her dağıtım bir kişiye aittir; içinde birden çok profil olabilir.
// Ana profil eski anahtarda kalır (?profile yok), diğerleri ayrı anahtarda.
const PROFILE_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
function profileOf(request) {
  const p = new URL(request.url).searchParams.get('profile');
  return p && p !== 'main' ? p : '';
}
function getKvKey(env, profile) {
  const userId = env && env.DEFAULT_USER_ID ? String(env.DEFAULT_USER_ID) : 'default';
  return profile ? `user:${userId}:p:${profile}:watchlist` : `user:${userId}:watchlist`;
}
function badProfile(request, env) {
  const p = profileOf(request);
  if (!p || PROFILE_RE.test(p)) return null;
  return jsonResponse({ error: 'Geçersiz profil', code: 'bad_profile' }, 400, corsHeaders(request, env));
}

function buildEtag(version, watchlist) {
  return `"wl-${version}-${hashText(JSON.stringify(watchlist))}"`;
}

async function readStored(env, profile) {
  const raw = await env.WATCHFLOW_KV.get(getKvKey(env, profile));
  if (!raw) return { watchlist: null, updatedAt: null, version: 0 };
  const parsed = JSON.parse(raw);
  const candidate = parsed && parsed.watchlist ? parsed.watchlist : parsed;
  return {
    watchlist: WatchlistCore.normalizeWatchlist(candidate),
    updatedAt: parsed && parsed.updatedAt ? parsed.updatedAt : null,
    version: parsed && typeof parsed.version === 'number' ? parsed.version : 1
  };
}

function kvMissing(request, env) {
  if (env && env.WATCHFLOW_KV) return null;
  return jsonResponse(
    { error: 'WATCHFLOW_KV bağlantısı tanımlı değil', code: 'not_configured' },
    503,
    corsHeaders(request, env)
  );
}

export async function onRequestOptions({ request, env }) {
  return optionsResponse(request, env);
}

export async function onRequestGet({ request, env }) {
  const denied = requireAuth(request, env) || kvMissing(request, env) || badProfile(request, env);
  if (denied) return denied;
  const profile = profileOf(request);

  const stored = await readStored(env, profile);
  const watchlist = stored.watchlist || WatchlistCore.createEmptyWatchlist();
  const etag = buildEtag(stored.version, watchlist);
  const cors = corsHeaders(request, env);

  const ifNoneMatch = request.headers.get('If-None-Match');
  if (ifNoneMatch && ifNoneMatch === etag) {
    return new Response(null, { status: 304, headers: { ...cors, ETag: etag } });
  }

  return jsonResponse(
    { watchlist, updatedAt: stored.updatedAt, version: stored.version },
    200,
    { ...cors, ETag: etag }
  );
}

/**
 * Gelen liste saklananın ÜZERİNE YAZILMAZ, onunla birleştirilir (öğe bazında son yazan kazanır +
 * silme kayıtları). Böylece aynı anda iki cihazdan gelen değişikliklerin hiçbiri kaybolmaz.
 * Birleşim gönderilenden farklıysa (`merged: true`) istemci yanıttaki listeyi benimser.
 */
export async function onRequestPut({ request, env }) {
  const denied = requireAuth(request, env) || kvMissing(request, env) || badProfile(request, env);
  if (denied) return denied;
  const profile = profileOf(request);
  const cors = corsHeaders(request, env);

  let body;
  try {
    body = await request.json();
  } catch (_err) {
    return jsonResponse({ error: 'Geçersiz JSON gövdesi' }, 400, cors);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ error: 'Watchlist gövdesi bir JSON nesnesi olmalı' }, 400, cors);
  }

  let stored;
  try {
    stored = await readStored(env, profile);
  } catch (_err) {
    stored = { watchlist: null, version: 0 };
  }

  const incoming = WatchlistCore.normalizeWatchlist(body);
  const merged = stored.watchlist
    ? WatchlistCore.normalizeWatchlist(WatchlistCore.mergeWatchlists(incoming, stored.watchlist))
    : incoming;
  // İki taraf da normalize edildiği için alan sırası aynıdır; yalnız içerik farkı yakalanır.
  const changedByMerge = hashText(JSON.stringify(merged)) !== hashText(JSON.stringify(incoming));

  const updatedAt = new Date().toISOString();
  const version = stored.version + 1;
  const etag = buildEtag(version, merged);

  await env.WATCHFLOW_KV.put(getKvKey(env, profile), JSON.stringify({ watchlist: merged, updatedAt, version }));

  return jsonResponse(
    {
      success: true,
      updatedAt,
      version,
      merged: changedByMerge,
      ...(changedByMerge ? { watchlist: merged } : {})
    },
    200,
    { ...cors, ETag: etag }
  );
}
