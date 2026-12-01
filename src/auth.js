const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const decoder = new TextDecoder();
const encoder = new TextEncoder();

function decode(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error('Invalid JWT encoding');
  return Uint8Array.from(atob(segment.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

export function localMode(url, env) {
  return env.MOMENTUM_LOCAL === '1' && loopback.has(url.hostname);
}

export async function authorize(request, env, now = Date.now(), fetchKeys = fetch) {
  const url = new URL(request.url);
  if (localMode(url, env)) return true;
  if (url.protocol !== 'https:' || url.host !== env.APP_HOST || !env.ACCESS_EMAIL || !env.ACCESS_AUD
      || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN ?? '')) return false;

  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || token.length > 16384) return false;

  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const [header, claims] = parts.slice(0, 2).map(part => JSON.parse(decoder.decode(decode(part))));
    const issuer = 'https://' + env.ACCESS_TEAM_DOMAIN;
    const seconds = now / 1000;
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || claims.iss !== issuer
        || !Array.isArray(claims.aud) || !claims.aud.includes(env.ACCESS_AUD)
        || !Number.isFinite(claims.exp) || claims.exp <= seconds
        || !Number.isFinite(claims.iat) || claims.iat > seconds + 30
        || (claims.nbf != null && (!Number.isFinite(claims.nbf) || claims.nbf > seconds))
        || typeof claims.email !== 'string' || claims.email.toLowerCase() !== env.ACCESS_EMAIL.toLowerCase()) return false;

    const response = await fetchKeys(issuer + '/cdn-cgi/access/certs');
    if (!response.ok) return false;
    const { keys } = await response.json();
    const jwk = keys.find(key => key.kid === header.kid && key.kty === 'RSA');
    if (!jwk) return false;
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
    return await crypto.subtle.verify(algorithm, key, decode(parts[2]), encoder.encode(parts[0] + '.' + parts[1]));
  } catch {
    return false;
  }
}
