#!/usr/bin/env tsx
/**
 * Broad sample check of the outputSchemas against the live API: show_record for
 * many different records (collected from searches over names and archives), and
 * more argument variants for the other tools with an outputSchema.
 *
 *   npx tsx tests/output-schema.sample.ts [records=150]
 *
 * Prints per tool how many responses validated; exit code 1 when any failed.
 * Complements tests/output-schema.check.ts (a few fixed examples per tool).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromJsonSchema } from '@modelcontextprotocol/server';
import type { ToolDef } from '../generate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API = process.env['UPSTREAM_BASE'] ?? 'https://api.openarchieven.nl/1.1';
const UA = { 'User-Agent': 'openarchieven-mcp-server/output-schema-sample' };
const WANT = parseInt(process.argv[2] ?? '150', 10);

const NAMES = ['Jansen', 'de Vries', 'Bakker', 'Visser', 'Smit', 'Meijer', 'Mulder', 'Bos', 'Peeters', 'Maes',
  'Coret', 'Hendriks', 'van Dijk', 'Willems', 'Claes', 'Goossens', 'Schmidt', 'Müller', 'Smith', 'Kowalski'];
const ARCHIVES = ['', 'frl', 'zar', 'ghn', 'nha', 'rhl', 'srt', 'bhi', 'eal', 'saa', 'wba', 'gra', 'rat', 'abl', 'abb', 'ins', 'ihc', 'brd'];
const SOURCETYPES = ['', 'BS Geboorte', 'BS Huwelijk', 'Bevolkingsregister', 'DTB Dopen', 'Notariële archieven', 'Militaire registers'];

const OTHER_VARIANTS: Record<string, Array<Record<string, unknown>>> = {
  get_family_name_stats: [{ eventplace: 'Amsterdam' }, { eventplace: 'Leeuwarden', eventyearstart: 1800, eventyearend: 1850 }, { eventplace: 'Brugge', lang: 'en' }],
  get_profession_stats: [{ eventplace: 'Rotterdam' }, { eventplace: 'Groningen', eventyearstart: 1880, eventyearend: 1920, lang: 'en' }],
  get_breakdown: [{ group_by: 'archive' }, { group_by: 'sourcetype' }, { group_by: 'eventtype', archive_code: 'zar' },
    { group_by: 'place', sourcetype: 'BS Huwelijk' }, { group_by: 'year', archive_code: 'frl', year_start: 1811, year_end: 1830 }],
  get_census_data: [{ year: 1795 }, { year: 1849, place: 'Leiden' }, { year: 1899, province: 'Zeeland' }, { year: 1930, richness: 'high' }],
  search_transcriptions: [{ q: 'testament' }, { q: 'slaaf', number_show: 25 }, { q: 'Amsterdam', archive_code: 'NL-HaNA', year_start: 1700, year_end: 1750 }],
  browse_transcriptions: [{ lang: 'en' }],
  show_transcription: [{ id: 'NL-SdmGA_1504889_11' }],
};

async function get(endpoint: string, args: Record<string, unknown>): Promise<unknown | null> {
  const url = new URL(API + endpoint);
  for (const [k, v] of Object.entries(args)) if (v !== '' && v !== undefined) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: UA });
  if (!res.ok) return null;
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return null; // empty or non-JSON body: counted as skip
  }
}

async function main() {
  const tools: ToolDef[] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'generated', 'tools.json'), 'utf8'));
  const byName = new Map(tools.map((t) => [t.name, t]));
  const stats: Record<string, { ok: number; fail: number; skip: number; examples: string[] }> = {};
  const note = (tool: string, ok: boolean | null, msg?: string) => {
    const s = (stats[tool] ??= { ok: 0, fail: 0, skip: 0, examples: [] });
    if (ok === null) s.skip++;
    else if (ok) s.ok++;
    else {
      s.fail++;
      if (msg && s.examples.length < 5) s.examples.push(msg);
    }
  };
  const validate = async (tool: ToolDef, args: Record<string, unknown>) => {
    if (!tool.outputSchema) return;
    const data = await get(tool.endpoint, args);
    if (data === null) return note(tool.name, null);
    const r = await fromJsonSchema(tool.outputSchema as never)['~standard'].validate(data);
    if ('issues' in r && r.issues) {
      const first = r.issues.slice(0, 2).map((i) => i.message).join('; ');
      note(tool.name, false, `${JSON.stringify(args)}: ${first.slice(0, 300)}`);
    } else note(tool.name, true);
  };

  // show_record over many records from varied searches.
  const show = byName.get('show_record');
  const ids = new Map<string, { archive: string; identifier: string }>();
  outer: for (const st of SOURCETYPES) {
    for (const arch of ARCHIVES) {
      for (const name of NAMES) {
        if (ids.size >= WANT) break outer;
        const res = (await get('/records/search.json', { name, archive_code: arch, sourcetype: st, number_show: 3 })) as
          | { response?: { docs?: Array<{ archive_code?: string; identifier?: string }> } }
          | null;
        for (const d of res?.response?.docs ?? []) {
          if (d.archive_code && d.identifier) ids.set(`${d.archive_code}:${d.identifier}`, { archive: d.archive_code, identifier: d.identifier });
        }
        if (ids.size % 3 === 0) break; // move on to another archive/sourcetype for variety
      }
    }
  }
  if (show) {
    let n = 0;
    for (const { archive, identifier } of ids.values()) {
      await validate(show, { archive, identifier, lang: ['nl', 'en', 'de', 'fr'][n++ % 4] });
    }
  }
  // Search-style tools over all names: eventplace and docs vary most here.
  const searchVariants: Array<[string, Record<string, unknown>]> = [];
  NAMES.forEach((name, i) => {
    const archive = ARCHIVES[i % ARCHIVES.length];
    searchVariants.push(['search_records', { name, number_show: 50, archive_code: archive, lang: ['nl', 'en'][i % 2] }]);
    searchVariants.push(['get_births', { name, number_show: 25 }]);
    searchVariants.push(['get_deaths', { name, number_show: 25, eventplace: ['Amsterdam', 'Leiden', 'Gent', ''][i % 4] }]);
    searchVariants.push(['match_record', { name: `Jan ${name}`, birthyear: 1800 + (i * 7) % 120 }]);
    searchVariants.push(['get_marriages', { name1: ['Jan', 'Pieter', 'Klaas', 'Hendrik'][i % 4], name2: name, number_show: 25 }]);
  });
  for (const [name, args] of searchVariants) {
    const tool = byName.get(name);
    if (tool) await validate(tool, args);
  }
  for (const [name, variants] of Object.entries(OTHER_VARIANTS)) {
    const tool = byName.get(name);
    if (tool) for (const v of variants) await validate(tool, v);
  }

  let failed = 0;
  for (const [tool, s] of Object.entries(stats)) {
    failed += s.fail;
    console.log(`${tool.padEnd(24)} ok=${s.ok} fail=${s.fail} skip=${s.skip}`);
    for (const e of s.examples) console.log(`    ${e}`);
  }
  console.log(`\nshow_record sample: ${ids.size} distinct records from ${new Set([...ids.values()].map((i) => i.archive)).size} archives`);
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
