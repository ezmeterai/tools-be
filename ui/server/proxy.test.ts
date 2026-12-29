import { beforeAll, describe, expect, it, vi } from 'vitest';
import { handleApiRequest, type ProxyEnv } from './proxy';

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function jsonToBase64Url(obj: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

const TEAM_DOMAIN = 'ezmeterai.cloudflareaccess.com';
const EXPECTED_AUD = 'test-aud-recon-123';
const TEST_SECRET = 'super-secret-admin-token-do-not-leak';
const TEST_KID = 'test-key-1';

let privateKey: CryptoKey;
let publicJwk: JsonWebKey & { kid: string; alg: string; use: string };

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  privateKey = pair.privateKey;
  const exported = await crypto.subtle.exportKey('jwk', pair.publicKey);
  publicJwk = {
    ...exported,
    kid: TEST_KID,
    alg: 'RS256',
    use: 'sig',
  };
});

async function signJwt(
  payloadOverrides: Record<string, unknown> = {},
  kid = TEST_KID,
  key: CryptoKey = privateKey
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = jsonToBase64Url({ alg: 'RS256', typ: 'JWT', kid });
  const payloadB64 = jsonToBase64Url({
    iss: `https://${TEAM_DOMAIN}`,
    aud: [EXPECTED_AUD],
    email: 'finance@ezmeterai.id',
    iat: nowSec - 10,
    nbf: nowSec - 10,
    exp: nowSec + 300,
    ...payloadOverrides,
  });
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBuf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, signingInput);
  return `${headerB64}.${payloadB64}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
}

function makeProdEnv(overrides: Partial<ProxyEnv> = {}): ProxyEnv {
  return {
    ENVIRONMENT: 'production',
    CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
    CF_ACCESS_AUD: EXPECTED_AUD,
    MCP_UPSTREAM_URL: 'https://tools.ezmeterai.id',
    MCP_ADMIN_SECRET: TEST_SECRET,
    UPSTREAM_TIMEOUT_MS: '15000',
    ...overrides,
  };
}

function makeMockFetch(
  upstreamHandler: (url: string, init?: RequestInit) => Response | Promise<Response>
): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === `https://${TEAM_DOMAIN}/cdn-cgi/access/certs`) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return upstreamHandler(url, init);
  }) as unknown as typeof fetch;
}

describe('handleApiRequest proxy handler', () => {
  it('fails closed with 503 when Access config missing outside development', async () => {
    const req = new Request('https://recon.ezmeterai.id/api/health');
    const res = await handleApiRequest(req, {
      ENVIRONMENT: 'production',
      MCP_ADMIN_SECRET: TEST_SECRET,
    }, { logger: () => {} });

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('AUTH_MISCONFIGURED');
  });

  it('returns 401 when Cf-Access-Jwt-Assertion header is missing', async () => {
    const req = new Request('https://recon.ezmeterai.id/api/health');
    const res = await handleApiRequest(req, makeProdEnv(), { logger: () => {} });

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('UNAUTHORIZED');
  });

  it('returns 401 for malformed JWT assertion', async () => {
    const req = new Request('https://recon.ezmeterai.id/api/health', {
      headers: { 'Cf-Access-Jwt-Assertion': 'not-a-valid-jwt' },
    });
    const res = await handleApiRequest(req, makeProdEnv(), { logger: () => {} });

    expect(res.status).toBe(401);
  });

  it('returns 401 for expired JWT or wrong audience or wrong signature', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredToken = await signJwt({ exp: nowSec - 60 });
    const wrongAudToken = await signJwt({ aud: ['other-aud'] });
    const otherPair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify']
    );
    const badSigToken = await signJwt({}, TEST_KID, otherPair.privateKey);
    const mockFetch = makeMockFetch(() => new Response('{}', { status: 200 }));

    for (const token of [expiredToken, wrongAudToken, badSigToken]) {
      const req = new Request('https://recon.ezmeterai.id/api/health', {
        headers: { 'Cf-Access-Jwt-Assertion': token },
      });
      const res = await handleApiRequest(req, makeProdEnv(), {
        fetchFn: mockFetch,
        logger: () => {},
      });
      expect(res.status).toBe(401);
    }
  });

  it('proxies GET /api/health, /api/meta, and /api/me with valid RS256 JWT', async () => {
    const token = await signJwt({ email: 'ops@ezmeterai.id' });
    const seenAuthHeaders: Record<string, string | null> = {};

    const mockFetch = makeMockFetch((url, init) => {
      const headers = new Headers(init?.headers);
      seenAuthHeaders[url] = headers.get('Authorization');

      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({ ok: true, service: 'flip-recon', mode: 'http', environment: 'production' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/mcp')) {
        return new Response(
          JSON.stringify({
            ok: true,
            service: 'flip-recon-mcp',
            version: '2.0.0',
            protocolVersion: '2025-03-26',
            transport: 'streamable-http',
            tools: ['get_unsettled_funds'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const healthRes = await handleApiRequest(
      new Request('https://recon.ezmeterai.id/api/health', {
        headers: { 'Cf-Access-Jwt-Assertion': token },
      }),
      makeProdEnv(),
      { fetchFn: mockFetch, logger: () => {} }
    );
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ ok: true, service: 'flip-recon' });

    const metaRes = await handleApiRequest(
      new Request('https://recon.ezmeterai.id/api/meta', {
        headers: { 'Cf-Access-Jwt-Assertion': token },
      }),
      makeProdEnv(),
      { fetchFn: mockFetch, logger: () => {} }
    );
    expect(metaRes.status).toBe(200);
    expect(await metaRes.json()).toMatchObject({ version: '2.0.0' });
    expect(seenAuthHeaders['https://tools.ezmeterai.id/mcp']).toBe(`Bearer ${TEST_SECRET}`);

    const meRes = await handleApiRequest(
      new Request('https://recon.ezmeterai.id/api/me', {
        headers: { 'Cf-Access-Jwt-Assertion': token },
      }),
      makeProdEnv(),
      { fetchFn: mockFetch, logger: () => {} }
    );
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual({
      ok: true,
      email: 'ops@ezmeterai.id',
      environment: 'production',
    });
  });

  it('unwraps structuredContent for allowed tool calls and forwards Bearer secret', async () => {
    const token = await signJwt();
    let capturedRpcBody: unknown = null;
    let capturedAuth: string | null = null;

    const mockFetch = makeMockFetch(async (_url, init) => {
      capturedAuth = new Headers(init?.headers).get('Authorization');
      capturedRpcBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '1',
          result: {
            isError: false,
            content: [{ type: 'text', text: '{}' }],
            structuredContent: {
              as_of_wib: '2026-12-29',
              summary: {
                total_unsettled_count: 14,
                total_unsettled_amount_idr: 48200000,
                late_unsettled_count: 4,
                late_unsettled_amount_idr: 11500000,
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const res = await handleApiRequest(
      new Request('https://recon.ezmeterai.id/api/tools/get_unsettled_funds', {
        method: 'POST',
        headers: {
          'Cf-Access-Jwt-Assertion': token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sample_limit: 10 }),
      }),
      makeProdEnv(),
      { fetchFn: mockFetch, logger: () => {} }
    );

    expect(res.status).toBe(200);
    expect(capturedAuth).toBe(`Bearer ${TEST_SECRET}`);
    expect(capturedRpcBody).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'get_unsettled_funds', arguments: { sample_limit: 10 } },
    });
    expect(await res.json()).toMatchObject({
      as_of_wib: '2026-12-29',
      summary: { total_unsettled_count: 14 },
    });
  });

  it('rejects unknown tools and invalid mixed run_reconciliation params with 400', async () => {
    const token = await signJwt();
    const mockFetch = makeMockFetch(() => {
      throw new Error('Upstream should not be called');
    });

    const unknownRes = await handleApiRequest(
      new Request('https://recon.ezmeterai.id/api/tools/drop_database', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': token, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      makeProdEnv(),
      { fetchFn: mockFetch, logger: () => {} }
    );
    expect(unknownRes.status).toBe(400);

    const mixedRes = await handleApiRequest(
      new Request('https://recon.ezmeterai.id/api/tools/run_reconciliation', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice_id: 'INV-123', date: '2026-12-28' }),
      }),
      makeProdEnv(),
      { fetchFn: mockFetch, logger: () => {} }
    );
    expect(mixedRes.status).toBe(400);
  });

  it('logs structured audit entry with actor_email for write tools without leaking secret', async () => {
    const token = await signJwt({ email: 'auditor@ezmeterai.id' });
    const logs: string[] = [];
    const mockFetch = makeMockFetch(() =>
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '1',
          result: {
            isError: false,
            structuredContent: {
              invoice_id: 'INV2026122801',
              status: 'MATCHED',
              resolved_items_count: 1,
              live_checked: true,
              flip: null,
              system: null,
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const res = await handleApiRequest(
      new Request('https://recon.ezmeterai.id/api/tools/run_reconciliation', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice_id: 'INV2026122801' }),
      }),
      makeProdEnv(),
      { fetchFn: mockFetch, logger: (line) => logs.push(line) }
    );

    expect(res.status).toBe(200);
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toContain(TEST_SECRET);
    const parsed = JSON.parse(logs[0]) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      event: 'mcp_write_tool_audit',
      actor_email: 'auditor@ezmeterai.id',
      tool: 'run_reconciliation',
      status: 200,
      is_error: false,
    });
  });

  it('propagates upstream MCP isError as HTTP 422', async () => {
    const token = await signJwt();
    const mockFetch = makeMockFetch(() =>
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '1',
          result: {
            isError: true,
            content: [{ type: 'text', text: 'Rentang maksimal 7 hari' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const res = await handleApiRequest(
      new Request('https://recon.ezmeterai.id/api/tools/sync_transactions', {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: 2 }),
      }),
      makeProdEnv(),
      { fetchFn: mockFetch, logger: () => {} }
    );

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: 'TOOL_ERROR',
      message: 'Rentang maksimal 7 hari',
    });
  });
});
