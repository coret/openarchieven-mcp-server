#!/usr/bin/env tsx
/**
 * Check that real Open Archives API responses conform to the outputSchema that
 * generate.ts derives for each tool. The SDK validates structuredContent against
 * outputSchema at runtime, so a mismatch would turn successful calls into errors.
 *
 *   npx tsx tests/output-schema.check.ts            # all tools with an outputSchema
 *
 * Exit code 1 when any response does not validate; add such tools to
 * NO_OUTPUT_SCHEMA in generate.ts (and fix openapi.yaml), then regenerate.
 * Calls the live API (UPSTREAM_BASE, default https://api.openarchieven.nl/1.1).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromJsonSchema } from '@modelcontextprotocol/server';
import type { ToolDef } from '../generate.js';
import { EXAMPLES } from './golden/capture.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPSTREAM = process.env['UPSTREAM_BASE'] ?? 'https://api.openarchieven.nl/1.1';

/** Extra argument sets per tool, to cover empty results, other languages and errors. */
const VARIANTS: Record<string, Array<Record<string, unknown>>> = {
  search_records: [{ name: 'Jansen', number_show: 25, lang: 'en' }, { name: 'zzqxqx' }],
  show_record: [{ archive: 'frl', identifier: 'ea149510-90aa-f7e4-912c-490912446250', lang: 'en' }],
  get_marriages: [{ name1: 'Klaas', name2: 'Froukje', number_show: 20 }],
  get_breakdown: [{ group_by: 'year', number_show: 10 }, { group_by: 'place', archive_code: 'frl' }],
  search_transcriptions: [{ q: 'notaris', number_show: 10 }],
  browse_transcriptions: [{}],
  get_census_data: [{ year: 1920 }],
};

async function main() {
  const tools: ToolDef[] = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'generated', 'tools.json'), 'utf8'),
  );
  let failed = 0;
  for (const tool of tools.filter((t) => t.outputSchema)) {
    const schema = fromJsonSchema(tool.outputSchema as never);
    const sets = [EXAMPLES[tool.name] ?? {}, ...(VARIANTS[tool.name] ?? [])];
    for (const args of sets) {
      const url = new URL(UPSTREAM + tool.endpoint);
      for (const [k, v] of Object.entries(args)) url.searchParams.set(k, String(v));
      const res = await fetch(url, { headers: { 'User-Agent': 'openarchieven-mcp-server/output-schema-check' } });
      if (!res.ok) {
        console.log(`skip  ${tool.name} ${JSON.stringify(args)}: HTTP ${res.status}`);
        continue;
      }
      const data = await res.json();
      const result = await schema['~standard'].validate(data);
      if ('issues' in result && result.issues) {
        failed++;
        const first = result.issues.slice(0, 3).map((i) => `${(i.path ?? []).join('.')}: ${i.message}`);
        console.log(`FAIL  ${tool.name} ${JSON.stringify(args)}\n      ${first.join('\n      ')}`);
      } else {
        console.log(`ok    ${tool.name} ${JSON.stringify(args)}`);
      }
    }
  }
  if (failed) {
    console.log(`\n${failed} response(s) do not match their outputSchema`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
