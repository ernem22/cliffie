// Pages Functions ortak yardımcıları.
// Web arayüzü API ile aynı kökten sunulur, Tauri ise yerel HTTP eklentisiyle (CORS'suz) çağırır;
// bu yüzden CORS varsayılan olarak KAPALIDIR. Başka bir kökten erişim gerekiyorsa
// ALLOWED_ORIGINS="https://a.example,https://b.example" ortam değişkeniyle açılır.

const BASE_CORS = {
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin'
};

export function corsHeaders(request, env) {
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  if (!origin) return {};
  const allowed = String((env && env.ALLOWED_ORIGINS) || '')
    .split(',')
    .map(s => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (!allowed.includes(origin)) return {};
  return { 'Access-Control-Allow-Origin': origin, ...BASE_CORS };
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

export function optionsResponse(request, env) {
  return new Response(null, { status: 204, headers: corsHeaders(request, env) });
}

/** Sabit zamanlı karşılaştırma (token uzunluğu dışında bilgi sızdırmaz). */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Erişim denetimi. Güvenli varsayılan: SYNC_TOKEN tanımlı değilse HİÇBİR istek kabul edilmez.
 * @returns {Response|null} Reddedilirse hazır yanıt, kabul edilirse null.
 */
export function requireAuth(request, env) {
  const cors = corsHeaders(request, env);
  const expected = env && env.SYNC_TOKEN ? String(env.SYNC_TOKEN) : '';
  if (!expected) {
    return jsonResponse({ error: 'SYNC_TOKEN tanımlı değil', code: 'not_configured' }, 503, cors);
  }
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || !safeEqual(token, expected)) {
    return jsonResponse({ error: 'Unauthorized', code: 'unauthorized' }, 401, {
      ...cors,
      'WWW-Authenticate': 'Bearer'
    });
  }
  return null;
}

export function hashText(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}
