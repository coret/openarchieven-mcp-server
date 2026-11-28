/**
 * Client tagging for usage telemetry.
 *
 * The server is stateless (one JSON-RPC round-trip per HTTP request), so the
 * only thing that identifies the calling chatbot on a `tools/call` is the HTTP
 * request itself: its User-Agent and Origin headers. On `initialize` the MCP
 * `clientInfo` is available too.
 *
 * `classifyClient()` reduces those to a short, bounded token (e.g. `claude-ai`,
 * `chatgpt`, `python-httpx`) that is safe to put in the upstream User-Agent:
 * it never carries IP addresses, tool arguments or free text, only a product
 * name. `upstreamUserAgent()` builds the User-Agent the server sends to
 * api.openarchieven.nl, so the API access log can be aggregated per tool,
 * client, host and transport.
 */

export interface ClientSignals {
  /** HTTP User-Agent of the incoming request. */
  ua?: string;
  /** HTTP Origin of the incoming request (browser-based hosts). */
  origin?: string;
  /** MCP `initialize` params.clientInfo, when present. */
  clientInfo?: { name?: unknown; version?: unknown } | null;
}

export type Via = 'mcp' | 'http' | 'sse' | 'stream';

export interface TelemetryContext {
  client: string;
  via: Via;
  /** Upstream cache outcome of the current tool call (filled in by callUpstream). */
  cache?: { hits: number; misses: number };
}

/** Summarise the cache counters of one tool call: hit, miss, mixed or none. */
export function cacheOutcome(c?: { hits: number; misses: number }): 'hit' | 'miss' | 'mixed' | 'none' {
  if (!c || c.hits + c.misses === 0) return 'none';
  if (c.misses === 0) return 'hit';
  if (c.hits === 0) return 'miss';
  return 'mixed';
}

const TOKEN_RE = /^[a-z0-9._-]{1,32}$/;

/** Known hosts, checked in order against clientInfo.name and the User-Agent. */
const KNOWN: Array<[RegExp, string]> = [
  [/claude[ -_]?code/i, 'claude-code'],
  [/claude|anthropic/i, 'claude-ai'],
  [/openai|chatgpt/i, 'chatgpt'],
  [/mistral|le ?chat/i, 'mistral'],
  [/copilot/i, 'copilot'],
  [/cursor/i, 'cursor'],
  [/visual studio code|vscode/i, 'vscode'],
  [/mcp[ -_]?inspector/i, 'mcp-inspector'],
  [/gemini/i, 'gemini'],
  [/perplexity/i, 'perplexity'],
  [/windsurf|codeium/i, 'windsurf'],
];

const ORIGINS: Array<[RegExp, string]> = [
  [/^https:\/\/([a-z0-9-]+\.)*claude\.(ai|com)$/i, 'claude-ai'],
  [/^https:\/\/([a-z0-9-]+\.)*chatgpt\.com$/i, 'chatgpt'],
  [/^https:\/\/([a-z0-9-]+\.)*mistral\.ai$/i, 'mistral'],
];

function known(s: string): string | undefined {
  for (const [re, tag] of KNOWN) if (re.test(s)) return tag;
  return undefined;
}

/** Reduce arbitrary text to a token matching TOKEN_RE, or undefined. */
export function sanitizeToken(s: string): string | undefined {
  const t = s
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 32)
    .replace(/[-._]+$/, '');
  return TOKEN_RE.test(t) ? t : undefined;
}

/** First product token of a User-Agent ("python-httpx/0.27" → "python-httpx"). */
function firstProduct(ua: string): string | undefined {
  const m = /^\s*([A-Za-z][A-Za-z0-9._-]*)/.exec(ua);
  return m?.[1] ? sanitizeToken(m[1]) : undefined;
}

export function classifyClient(sig: ClientSignals): string {
  const name = typeof sig.clientInfo?.name === 'string' ? sig.clientInfo.name : '';
  const ua = sig.ua ?? '';
  const origin = sig.origin ?? '';

  if (name) {
    const k = known(name);
    if (k) return k;
  }
  for (const [re, tag] of ORIGINS) if (re.test(origin)) return tag;
  if (ua) {
    const k = known(ua);
    if (k) return k;
  }
  if (name) {
    const t = sanitizeToken(name);
    if (t) return t;
  }
  return (ua && firstProduct(ua)) || 'unknown';
}

/**
 * Where this process runs. MCP_DEPLOYMENT names it explicitly (the hosted
 * endpoint sets "hosted"); otherwise Vercel (VERCEL=1) or a self-hosted copy.
 */
export function deploymentHost(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env['MCP_DEPLOYMENT'] ? sanitizeToken(env['MCP_DEPLOYMENT']) : undefined;
  if (explicit) return explicit;
  return env['VERCEL'] ? 'vercel' : 'self';
}

/**
 * User-Agent for upstream API calls, e.g.
 *   openarchieven-mcp-server/1.2.0 (+https://github.com/coret/openarchieven-mcp-server;
 *   tool=search_records; client=claude-ai; host=hosted; via=mcp)
 * Without a context (startup, internal calls) only name/version and URL are sent.
 */
export function upstreamUserAgent(
  product: string,
  homepage: string,
  tool?: string,
  ctx?: TelemetryContext,
  host: string = deploymentHost(),
): string {
  if (!tool || !ctx) return `${product} (+${homepage})`;
  const toolTok = sanitizeToken(tool) ?? 'unknown';
  const clientTok = sanitizeToken(ctx.client) ?? 'unknown';
  return `${product} (+${homepage}; tool=${toolTok}; client=${clientTok}; host=${host}; via=${ctx.via})`;
}
