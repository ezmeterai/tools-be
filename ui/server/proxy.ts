import { authenticateAccessRequest, type AuthEnv } from './auth';
import {
  isAllowedTool,
  summarizeWriteParams,
  TOOL_ARG_SCHEMAS,
  WRITE_TOOLS,
} from './tool-schemas';

export interface ProxyEnv extends AuthEnv {
  MCP_UPSTREAM_URL?: string;
  MCP_ADMIN_SECRET?: string;
  UPSTREAM_TIMEOUT_MS?: string;
}

export interface ProxyDeps {
  fetchFn?: typeof fetch;
  logger?: (line: string) => void;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: {
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: unknown;
    isError?: boolean;
  };
  error?: {
    code?: number;
    message?: string;
  };
}

const DEFAULT_UPSTREAM_URL = 'https://tools.ezmeterai.id';
const DEFAULT_TIMEOUT_MS = 85_000;
const MAX_REQUEST_BODY_BYTES = 512 * 1024; // 512 KiB

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function getUpstreamBaseUrl(env: ProxyEnv): string {
  const raw = env.MCP_UPSTREAM_URL?.trim() || DEFAULT_UPSTREAM_URL;
  return raw.replace(/\/+$/, '');
}

function getTimeoutMs(env: ProxyEnv): number {
  const parsed = Number(env.UPSTREAM_TIMEOUT_MS);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(Math.trunc(parsed), 1000), 120_000);
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === 'TimeoutError' || err.name === 'AbortError';
}

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function readBodyLimited(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false; response: Response }> {
  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        response: jsonResponse(
          { error: 'PAYLOAD_TOO_LARGE', message: 'Ukuran body melebihi batas 512 KiB' },
          413
        ),
      };
    }
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'PAYLOAD_TOO_LARGE', message: 'Ukuran body melebihi batas 512 KiB' },
        413
      ),
    };
  }

  return { ok: true, text: new TextDecoder().decode(bytes) };
}

/**
 * Web-standard API proxy handler.
 * Portable across Cloudflare Pages Functions and Cloudflare Workers Static Assets.
 */
export async function handleApiRequest(
  request: Request,
  env: ProxyEnv,
  deps: ProxyDeps = {}
): Promise<Response> {
  const fetchFn = deps.fetchFn ?? fetch;
  const logger = deps.logger ?? console.log;
  const requestId = generateRequestId();

  const auth = await authenticateAccessRequest(request, env, fetchFn, logger);
  if (!auth.ok) {
    return auth.response;
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  const upstreamBase = getUpstreamBaseUrl(env);
  const timeoutMs = getTimeoutMs(env);

  // GET /api/me — return authenticated operator identity
  if (path === '/api/me') {
    if (method !== 'GET') {
      return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: 'Gunakan GET untuk /api/me' }, 405);
    }
    return jsonResponse({
      ok: true,
      email: auth.email,
      environment: env.ENVIRONMENT || 'production',
    });
  }

  // GET /api/health — proxy GET /health
  if (path === '/api/health') {
    if (method !== 'GET') {
      return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: 'Gunakan GET untuk /api/health' }, 405);
    }
    try {
      const upstreamRes = await fetchFn(`${upstreamBase}/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 10_000)),
      });
      const data: unknown = await upstreamRes.json().catch(() => ({
        ok: false,
        error: 'INVALID_UPSTREAM_JSON',
      }));
      return jsonResponse(data, upstreamRes.status);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: isTimeoutError(err) ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE',
          message: isTimeoutError(err)
            ? 'Pemeriksaan kesehatan mcp-go melebihi batas waktu'
            : 'Tidak dapat terhubung ke layanan mcp-go',
        },
        isTimeoutError(err) ? 504 : 502
      );
    }
  }

  // GET /api/meta — proxy GET /mcp with MCP_ADMIN_SECRET
  if (path === '/api/meta') {
    if (method !== 'GET') {
      return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: 'Gunakan GET untuk /api/meta' }, 405);
    }
    const secret = env.MCP_ADMIN_SECRET?.trim();
    if (!secret) {
      return jsonResponse(
        { error: 'UPSTREAM_SECRET_MISSING', message: 'MCP_ADMIN_SECRET belum dikonfigurasi pada server proxy' },
        503
      );
    }
    try {
      const upstreamRes = await fetchFn(`${upstreamBase}/mcp`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${secret}`,
        },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 10_000)),
      });
      const data: unknown = await upstreamRes.json().catch(() => ({
        ok: false,
        error: 'INVALID_UPSTREAM_JSON',
      }));
      if (!upstreamRes.ok) {
        return jsonResponse(
          {
            error: 'UPSTREAM_ERROR',
            message: `Upstream /mcp mengembalikan HTTP ${upstreamRes.status}`,
          },
          upstreamRes.status >= 500 ? 502 : upstreamRes.status
        );
      }
      return jsonResponse(data, 200);
    } catch (err) {
      return jsonResponse(
        {
          error: isTimeoutError(err) ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE',
          message: isTimeoutError(err)
            ? 'Permintaan metadata MCP melebihi batas waktu'
            : 'Tidak dapat terhubung ke endpoint metadata mcp-go',
        },
        isTimeoutError(err) ? 504 : 502
      );
    }
  }

  // POST /api/tools/:tool — translate REST call to MCP JSON-RPC tools/call
  const toolMatch = /^\/api\/tools\/([a-z0-9_]+)$/i.exec(path);
  if (toolMatch) {
    if (method !== 'POST') {
      return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: 'Gunakan POST untuk /api/tools/:tool' }, 405);
    }
    const toolName = toolMatch[1];
    if (!isAllowedTool(toolName)) {
      return jsonResponse(
        { error: 'UNKNOWN_TOOL', message: `Tool '${toolName}' tidak diizinkan atau tidak terdaftar` },
        400
      );
    }

    const secret = env.MCP_ADMIN_SECRET?.trim();
    if (!secret) {
      return jsonResponse(
        { error: 'UPSTREAM_SECRET_MISSING', message: 'MCP_ADMIN_SECRET belum dikonfigurasi pada server proxy' },
        503
      );
    }

    const bodyRead = await readBodyLimited(request, MAX_REQUEST_BODY_BYTES);
    if (!bodyRead.ok) {
      return bodyRead.response;
    }

    let rawArgs: unknown = {};
    if (bodyRead.text.trim() !== '') {
      try {
        rawArgs = JSON.parse(bodyRead.text);
      } catch {
        return jsonResponse({ error: 'INVALID_JSON', message: 'Body request harus berupa JSON valid' }, 400);
      }
    }

    if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      return jsonResponse(
        { error: 'INVALID_PARAMS', message: 'Body request harus berupa objek JSON' },
        400
      );
    }

    const parsed = TOOL_ARG_SCHEMAS[toolName].safeParse(rawArgs);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message || 'Parameter tool tidak valid',
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
        400
      );
    }

    const isWriteTool = WRITE_TOOLS.has(toolName);
    const startedAt = Date.now();
    const emitWriteAudit = (status: number, isError: boolean) => {
      if (!isWriteTool) return;
      logger(
        JSON.stringify({
          level: isError ? 'warn' : 'info',
          event: 'mcp_write_tool_audit',
          request_id: requestId,
          actor_email: auth.email,
          tool: toolName,
          params: summarizeWriteParams(toolName, parsed.data),
          status,
          is_error: isError,
          duration_ms: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
        })
      );
    };

    try {
      const rpcPayload = {
        jsonrpc: '2.0',
        id: requestId,
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: parsed.data,
        },
      };

      const upstreamRes = await fetchFn(`${upstreamBase}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify(rpcPayload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!upstreamRes.ok) {
        const status = upstreamRes.status >= 500 ? 502 : upstreamRes.status;
        emitWriteAudit(status, true);
        return jsonResponse(
          {
            error: 'UPSTREAM_ERROR',
            message: `Layanan mcp-go mengembalikan HTTP ${upstreamRes.status}`,
          },
          status
        );
      }

      const rpc = (await upstreamRes.json()) as JsonRpcResponse;
      if (rpc.error) {
        const isClientErr = rpc.error.code === -32602 || rpc.error.code === -32600;
        const status = isClientErr ? 400 : 502;
        emitWriteAudit(status, true);
        return jsonResponse(
          {
            error: isClientErr ? 'INVALID_PARAMS' : 'RPC_ERROR',
            message: rpc.error.message || 'Upstream JSON-RPC error',
          },
          status
        );
      }

      const result = rpc.result;
      if (!result) {
        emitWriteAudit(502, true);
        return jsonResponse(
          { error: 'INVALID_UPSTREAM_RESPONSE', message: 'Respons MCP tidak memuat result' },
          502
        );
      }

      if (result.isError) {
        const textMsg =
          result.content?.find((c) => typeof c.text === 'string')?.text ||
          'Tool mengembalikan kesalahan';
        emitWriteAudit(422, true);
        return jsonResponse({ error: 'TOOL_ERROR', message: textMsg }, 422);
      }

      let payloadData: unknown = result.structuredContent;
      if (payloadData === undefined) {
        const textBlock = result.content?.find((c) => typeof c.text === 'string')?.text;
        if (textBlock) {
          try {
            payloadData = JSON.parse(textBlock);
          } catch {
            payloadData = { text: textBlock };
          }
        } else {
          payloadData = {};
        }
      }

      emitWriteAudit(200, false);
      return jsonResponse(payloadData, 200);
    } catch (err) {
      const timedOut = isTimeoutError(err);
      const status = timedOut ? 504 : 502;
      emitWriteAudit(status, true);
      return jsonResponse(
        {
          error: timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE',
          message: timedOut
            ? `Pemanggilan tool ${toolName} melebihi batas waktu ${Math.round(timeoutMs / 1000)} detik`
            : 'Gagal menghubungi layanan mcp-go',
        },
        status
      );
    }
  }

  return jsonResponse({ error: 'NOT_FOUND', message: `Endpoint '${path}' tidak ditemukan` }, 404);
}
