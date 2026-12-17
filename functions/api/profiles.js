import { corsHeaders, jsonResponse, optionsResponse, requireAuth } from '../_shared.js';

// Profil listesi: [{ id, name }]. Kütüphaneler /api/watchlist?profile=<id> altında ayrı tutulur;
// bu liste yalnız adları cihazlar arasında taşır (yeni cihaz, var olan profilleri görsün).
const PROFILE_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_PROFILES = 12;

function key(env) {
  const userId = env && env.DEFAULT_USER_ID ? String(env.DEFAULT_USER_ID) : 'default';
  return `user:${userId}:profiles`;
}

function clean(list) {
  const out = [];
  const seen = new Set();
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || typeof p !== 'object') continue;
    const id = String(p.id || '');
    const name = String(p.name || '').trim().slice(0, 40);
    if (!PROFILE_RE.test(id) || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name });
    if (out.length >= MAX_PROFILES) break;
  }
  return out;
}

function guard(request, env) {
  const denied = requireAuth(request, env);
  if (denied) return denied;
  if (!env || !env.WATCHFLOW_KV) {
    return jsonResponse({ error: 'WATCHFLOW_KV bağlantısı tanımlı değil', code: 'not_configured' }, 503, corsHeaders(request, env));
  }
  return null;
}

export async function onRequestOptions({ request, env }) {
  return optionsResponse(request, env);
}

export async function onRequestGet({ request, env }) {
  const denied = guard(request, env);
  if (denied) return denied;
  const raw = await env.WATCHFLOW_KV.get(key(env));
  let profiles = [];
  try { profiles = clean(JSON.parse(raw || '[]')); } catch (_err) { profiles = []; }
  return jsonResponse({ profiles }, 200, corsHeaders(request, env));
}

/** Gelen liste saklananla birleştirilir (aynı id'de gelen ad kazanır); profil silinmez. */
export async function onRequestPut({ request, env }) {
  const denied = guard(request, env);
  if (denied) return denied;
  const cors = corsHeaders(request, env);
  let body;
  try { body = await request.json(); } catch (_err) {
    return jsonResponse({ error: 'Geçersiz JSON gövdesi' }, 400, cors);
  }
  const incoming = clean(body && body.profiles);
  let stored = [];
  try { stored = clean(JSON.parse((await env.WATCHFLOW_KV.get(key(env))) || '[]')); } catch (_err) { stored = []; }
  const byId = new Map(stored.map(p => [p.id, p]));
  for (const p of incoming) byId.set(p.id, p);
  const profiles = clean([...byId.values()]);
  await env.WATCHFLOW_KV.put(key(env), JSON.stringify(profiles));
  return jsonResponse({ profiles }, 200, cors);
}
