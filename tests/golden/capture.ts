#!/usr/bin/env tsx
/**
 * Golden capture: record the observable MCP surface of a running server so a
 * new version can be compared against it.
 *
 *   npx tsx tests/golden/capture.ts http://127.0.0.1:3001/ tests/golden/v1.3.0.json [2025-11-25|2026-07-28]
 *
 * For every tool it calls tools/call with the arguments in EXAMPLES and keeps a
 * structural summary (isError, content block types, top-level keys of the JSON
 * payload, presence of structuredContent), not the data itself, so the file
 * stays stable while the archive data changes.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const EXAMPLES: Record<string, Record<string, unknown>> = {
  search_records: { name: 'Coret', number_show: 3 },
  show_record: { archive: 'zar', identifier: 'AFB4EB38-067D-4B3B-AC9B-DCF1FDB06962' },
  match_record: { name: 'Jan Rogmans', birthyear: 1790 },
  get_births_years_ago: { years: 200, number_show: 3 },
  get_births: { name: 'Coret', number_show: 3 },
  get_deaths: { name: 'Coret', number_show: 3 },
  get_marriages: { name1: 'Coret', name2: 'Jansen', number_show: 3 },
  get_archives: {},
  get_record_stats: { archive_code: 'prs' },
  get_source_type_stats: { archive_code: 'prs' },
  get_event_type_stats: { archive_code: 'zar' },
  get_comment_stats: {},
  get_family_name_stats: { eventplace: 'Gouda', number_show: 5 },
  get_first_name_stats: { eventplace: 'Gouda', eventyear: 1850, number_show: 5 },
  get_profession_stats: { eventplace: 'Gouda', number_show: 5 },
  get_breakdown: { group_by: 'sourcetype', archive_code: 'zar', number_show: 5 },
  get_historical_weather: { date: '1850-01-01', longitude: 4.71, latitude: 52.01 },
  get_census_data: { year: 1859, place: 'Gouda' },
  search_transcriptions: { q: 'Coret', number_show: 3 },
  browse_transcriptions: { archive_code: 'NL-HaNA' },
  show_transcription: { id: 'NL-HaNA_1.04.02_7935_0263' },
  view_transcription: { ids: ['NL-HaNA_1.04.02_7935_0263'] },
};

const MODERN = '2026-07-28';

async function rpc(url: string, version: string, method: string, params: Record<string, unknown> = {}) {
  const modern = version === MODERN;
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method,
    params: modern
      ? {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': MODERN,
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/clientInfo': { name: 'golden-capture', version: '1' },
          },
        }
      : params,
  };
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'User-Agent': 'golden-capture/1',
    'MCP-Protocol-Version': version,
  };
  if (modern) {
    headers['Mcp-Method'] = method;
    const name = (params as { name?: unknown; uri?: unknown }).name ?? (params as { uri?: unknown }).uri;
    if (typeof name === 'string' && ['tools/call', 'resources/read', 'prompts/get'].includes(method)) {
      headers['Mcp-Name'] = name;
    }
  }
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  try {
    return { status: res.status, json: JSON.parse(text) as Record<string, any> };
  } catch {
    return { status: res.status, json: { raw: text.slice(0, 200) } as Record<string, any> };
  }
}

function summarize(result: Record<string, any> | undefined) {
  if (!result) return null;
  const content = (result['content'] as Array<Record<string, any>> | undefined) ?? [];
  const firstText = content.find((c) => c['type'] === 'text')?.['text'];
  let payloadKeys: string[] | string | null = null;
  if (typeof firstText === 'string') {
    try {
      const v = JSON.parse(firstText);
      payloadKeys = Array.isArray(v) ? `array(${v.length > 0 ? 'non-empty' : 'empty'})` : Object.keys(v).sort();
    } catch {
      payloadKeys = 'non-json';
    }
  }
  return {
    isError: result['isError'] === true,
    contentTypes: content.map((c) => c['type']),
    payloadKeys,
    structuredContent: result['structuredContent'] !== undefined,
  };
}

async function main() {
  const [url = 'http://127.0.0.1:3001/', out = 'tests/golden/capture.json', version = '2025-11-25'] =
    process.argv.slice(2);
  const list = await rpc(url, version, 'tools/list');
  const tools = ((list.json['result']?.['tools'] ?? []) as Array<Record<string, any>>).map((t) => ({
    name: t['name'],
    title: t['title'],
    annotations: t['annotations'],
    inputProperties: Object.keys(t['inputSchema']?.['properties'] ?? {}).sort(),
    required: (t['inputSchema']?.['required'] ?? []).slice().sort(),
    hasOutputSchema: t['outputSchema'] !== undefined,
    uiResource: t['_meta']?.['ui']?.['resourceUri'] ?? null,
  }));
  const calls: Record<string, unknown> = {};
  for (const t of tools) {
    const args = EXAMPLES[t.name as string];
    if (!args) {
      calls[t.name as string] = 'no example';
      continue;
    }
    const r = await rpc(url, version, 'tools/call', { name: t.name, arguments: args });
    calls[t.name as string] = r.json['error'] ? { error: r.json['error']['code'] } : summarize(r.json['result']);
  }
  const prompts = (await rpc(url, version, 'prompts/list')).json['result']?.['prompts'] ?? null;
  const templates = (await rpc(url, version, 'resources/templates/list')).json['result']?.['resourceTemplates'] ?? null;
  const doc = {
    url,
    version,
    capturedAt: new Date().toISOString(),
    tools,
    calls,
    prompts: Array.isArray(prompts)
      ? prompts.map((p: Record<string, any>) => ({
          name: p['name'],
          arguments: (p['arguments'] ?? []).map((a: Record<string, any>) => `${a['name']}${a['required'] ? '*' : ''}`),
        }))
      : null,
    resourceTemplates: Array.isArray(templates) ? templates.map((t: Record<string, any>) => t['uriTemplate']) : null,
  };
  fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
  console.log(`wrote ${out}: ${tools.length} tools`);
}

// Run only as a script, not when another check imports EXAMPLES.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
