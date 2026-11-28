import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  cacheOutcome,
  classifyClient,
  deploymentHost,
  sanitizeToken,
  upstreamUserAgent,
} from '../client-tag.js';

const TOKEN_RE = /^[a-z0-9._-]{1,32}$/;

describe('classifyClient', () => {
  it('prefers MCP clientInfo on initialize', () => {
    assert.equal(classifyClient({ ua: 'node', clientInfo: { name: 'claude-ai', version: '0.1.0' } }), 'claude-ai');
    assert.equal(classifyClient({ clientInfo: { name: 'openai-mcp' } }), 'chatgpt');
    assert.equal(classifyClient({ clientInfo: { name: 'Visual Studio Code' } }), 'vscode');
    assert.equal(classifyClient({ clientInfo: { name: 'claude-code' } }), 'claude-code');
    assert.equal(classifyClient({ clientInfo: { name: 'mcp-inspector' } }), 'mcp-inspector');
  });

  it('recognises browser-based hosts by Origin', () => {
    assert.equal(classifyClient({ origin: 'https://claude.ai' }), 'claude-ai');
    assert.equal(classifyClient({ origin: 'https://www.claude.com' }), 'claude-ai');
    assert.equal(classifyClient({ origin: 'https://chatgpt.com' }), 'chatgpt');
    assert.equal(classifyClient({ origin: 'https://evilclaude.ai' }), 'unknown');
  });

  it('recognises known hosts by User-Agent', () => {
    assert.equal(classifyClient({ ua: 'Claude-User (claude-code/2.1.0)' }), 'claude-code');
    assert.equal(classifyClient({ ua: 'Claude-User/1.0' }), 'claude-ai');
    assert.equal(classifyClient({ ua: 'openai-mcp/1.0.0' }), 'chatgpt');
    assert.equal(classifyClient({ ua: 'MistralAI-User/1.0' }), 'mistral');
    assert.equal(classifyClient({ ua: 'Cursor/1.4' }), 'cursor');
  });

  it('falls back to the first User-Agent product token', () => {
    assert.equal(classifyClient({ ua: 'python-httpx/0.27.0' }), 'python-httpx');
    assert.equal(classifyClient({ ua: 'curl/8.5.0' }), 'curl');
    assert.equal(classifyClient({ ua: 'Mozilla/5.0 (X11; Linux x86_64)' }), 'mozilla');
  });

  it('falls back to a sanitized clientInfo name before the User-Agent', () => {
    assert.equal(classifyClient({ ua: 'node', clientInfo: { name: 'My Agent!' } }), 'my-agent');
  });

  it('returns unknown when nothing usable is sent', () => {
    assert.equal(classifyClient({}), 'unknown');
    assert.equal(classifyClient({ ua: '   ' }), 'unknown');
    assert.equal(classifyClient({ ua: '1.2.3.4' }), 'unknown');
    assert.equal(classifyClient({ clientInfo: { name: 42 } }), 'unknown');
  });

  it('always yields a bounded token', () => {
    const inputs = [
      { ua: 'x'.repeat(500) },
      { clientInfo: { name: '  ;; drop table; ' + 'y'.repeat(100) } },
      { ua: 'weird\u0000agent/1' },
    ];
    for (const sig of inputs) assert.match(classifyClient(sig), TOKEN_RE);
  });
});

describe('sanitizeToken', () => {
  it('lowercases, replaces separators and trims', () => {
    assert.equal(sanitizeToken('Foo Bar/1.0'), 'foo-bar-1.0');
    assert.equal(sanitizeToken('--x--'), 'x');
    assert.equal(sanitizeToken(';;;'), undefined);
  });
});

describe('deploymentHost', () => {
  it('detects Vercel', () => {
    assert.equal(deploymentHost({ VERCEL: '1' }), 'vercel');
    assert.equal(deploymentHost({}), 'self');
  });

  it('prefers an explicit, sanitized MCP_DEPLOYMENT', () => {
    assert.equal(deploymentHost({ MCP_DEPLOYMENT: 'hosted', VERCEL: '1' }), 'hosted');
    assert.equal(deploymentHost({ MCP_DEPLOYMENT: 'My Server' }), 'my-server');
    assert.equal(deploymentHost({ MCP_DEPLOYMENT: ';;' }), 'self');
  });
});

describe('cacheOutcome', () => {
  it('summarises the cache counters of a tool call', () => {
    assert.equal(cacheOutcome(undefined), 'none');
    assert.equal(cacheOutcome({ hits: 0, misses: 0 }), 'none');
    assert.equal(cacheOutcome({ hits: 2, misses: 0 }), 'hit');
    assert.equal(cacheOutcome({ hits: 0, misses: 1 }), 'miss');
    assert.equal(cacheOutcome({ hits: 1, misses: 1 }), 'mixed');
  });
});

describe('upstreamUserAgent', () => {
  const product = 'openarchieven-mcp-server/1.2.0';
  const home = 'https://github.com/coret/openarchieven-mcp-server';

  it('is untagged without a context', () => {
    assert.equal(upstreamUserAgent(product, home), `${product} (+${home})`);
  });

  it('carries tool, client, host and transport', () => {
    assert.equal(
      upstreamUserAgent(product, home, 'search_records', { client: 'claude-ai', via: 'mcp' }, 'vercel'),
      `${product} (+${home}; tool=search_records; client=claude-ai; host=vercel; via=mcp)`,
    );
  });

  it('sanitizes the tool and client tokens', () => {
    const ua = upstreamUserAgent(product, home, 'bad tool"', { client: 'a"b', via: 'http' }, 'self');
    assert.ok(!ua.includes('"'), ua);
    assert.match(ua, /tool=bad-tool; client=a-b; host=self; via=http\)$/);
  });
});
