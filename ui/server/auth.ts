export interface AuthEnv {
  ENVIRONMENT?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  DEV_USER_EMAIL?: string;
}

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
}

interface JwksResponse {
  keys: JwkKey[];
}

export interface AccessJwtPayload {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  email?: string;
  sub?: string;
}

export type AuthResult =
  | { ok: true; email: string }
  | { ok: false; response: Response };

type CfRequestInit = RequestInit & {
  cf?: { cacheTtl?: number; cacheEverything?: boolean };
};

function base64UrlToUint8Array(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + '='.repeat(padLen);
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart<T>(part: string): T {
  const bytes = base64UrlToUint8Array(part);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

async function fetchAccessJwks(
  certsUrl: string,
  bypassCache: boolean,
  fetchFn: typeof fetch
): Promise<JwksResponse> {
  const init: CfRequestInit = {
    signal: AbortSignal.timeout(5000),
    ...(bypassCache ? { cache: 'no-store' } : {}),
    cf: bypassCache
      ? { cacheTtl: 0, cacheEverything: false }
      : { cacheTtl: 300, cacheEverything: true },
  };
  const certsRes = await fetchFn(certsUrl, init);
  if (!certsRes.ok) {
    throw new Error(`Failed to fetch Access certs (${certsRes.status})`);
  }
  return (await certsRes.json()) as JwksResponse;
}

export async function verifyCloudflareAccessJwt(
  token: string,
  teamDomain: string,
  expectedAud: string,
  fetchFn: typeof fetch = fetch
): Promise<AccessJwtPayload> {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Malformed JWT assertion');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart<{ kid?: string; alg?: string }>(headerB64);
  const payload = decodeJwtPart<AccessJwtPayload>(payloadB64);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  const normalizedDomain = teamDomain.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const expectedIssuer = `https://${normalizedDomain}`;

  if (payload.iss !== expectedIssuer) {
    throw new Error('Invalid JWT issuer');
  }

  const audList = Array.isArray(payload.aud)
    ? payload.aud
    : payload.aud
      ? [payload.aud]
      : [];
  if (!audList.includes(expectedAud)) {
    throw new Error('Invalid JWT audience');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('JWT expired');
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) {
    throw new Error('JWT not yet valid');
  }

  const certsUrl = `${expectedIssuer}/cdn-cgi/access/certs`;
  let jwks = await fetchAccessJwks(certsUrl, false, fetchFn);
  let jwk = jwks.keys?.find((k) => k.kid === header.kid);
  if (!jwk) {
    jwks = await fetchAccessJwks(certsUrl, true, fetchFn);
    jwk = jwks.keys?.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Signing key not found in Cloudflare Access JWKS');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlToUint8Array(sigB64);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signature,
    signingInput
  );

  if (!valid) {
    throw new Error('Invalid JWT signature');
  }

  return payload;
}

function jsonError(status: number, error: string, message: string): Response {
  return new Response(JSON.stringify({ error, message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Authenticates requests via Cloudflare Zero Trust Access (fail-closed outside development).
 * Never trusts `Cf-Access-Authenticated-User-Email` alone outside local development.
 */
export async function authenticateAccessRequest(
  request: Request,
  env: AuthEnv,
  fetchFn: typeof fetch = fetch,
  logger: (line: string) => void = console.error
): Promise<AuthResult> {
  const jwtAssertion = request.headers.get('Cf-Access-Jwt-Assertion');
  const teamDomain = env.CF_ACCESS_TEAM_DOMAIN?.trim();
  const expectedAud = env.CF_ACCESS_AUD?.trim();
  const isDev = env.ENVIRONMENT === 'development';

  // Production / staging or configured Zero Trust path: verify cryptographic RS256 signature.
  if (teamDomain && expectedAud && (!isDev || jwtAssertion)) {
    if (!jwtAssertion) {
      return {
        ok: false,
        response: jsonError(401, 'UNAUTHORIZED', 'Header Cf-Access-Jwt-Assertion tidak ditemukan'),
      };
    }

    try {
      const payload = await verifyCloudflareAccessJwt(
        jwtAssertion,
        teamDomain,
        expectedAud,
        fetchFn
      );
      const email = payload.email || payload.sub;
      if (!email) {
        return {
          ok: false,
          response: jsonError(401, 'UNAUTHORIZED', 'Token Access valid namun tidak memuat email/sub'),
        };
      }
      return { ok: true, email };
    } catch (err) {
      logger(
        JSON.stringify({
          level: 'error',
          event: 'access_jwt_verification_failed',
          reason: err instanceof Error ? err.message : 'verification_error',
          timestamp: new Date().toISOString(),
        })
      );
      return {
        ok: false,
        response: jsonError(401, 'UNAUTHORIZED', 'Token Cloudflare Access tidak valid atau kedaluwarsa'),
      };
    }
  }

  // Local development fallback strictly limited to ENVIRONMENT === 'development'.
  if (isDev) {
    const devEmail =
      request.headers.get('X-Dev-User-Email') ||
      request.headers.get('Cf-Access-Authenticated-User-Email') ||
      env.DEV_USER_EMAIL ||
      'ops-local@ezmeterai.id';
    return { ok: true, email: devEmail };
  }

  // Fail closed when deployed without Access config.
  logger(
    JSON.stringify({
      level: 'error',
      event: 'access_config_missing',
      message: 'CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD must be configured outside development',
      timestamp: new Date().toISOString(),
    })
  );
  return {
    ok: false,
    response: jsonError(
      503,
      'AUTH_MISCONFIGURED',
      'Verifikasi Cloudflare Access belum dikonfigurasi pada environment ini'
    ),
  };
}
