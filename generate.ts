#!/usr/bin/env tsx
/**
 * Reads the Open Archieven OpenAPI YAML and generates:
 *   generated/tools.json  — tool definitions for server.ts
 *   generated/spec.json   — full parsed spec (reference)
 *
 * Usage:
 *   npx tsx generate.ts [path-or-url]
 *   npx tsx generate.ts ../api/openapi.yaml
 *   npx tsx generate.ts https://api.openarchieven.nl/openapi.yaml
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import { parse as parseYaml } from 'yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ParamDef {
  name: string;
  description: string;
  required: boolean;
  type: 'string' | 'integer' | 'number' | 'boolean';
  enum?: (string | number)[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
}

export interface ToolDef {
  name: string;
  description: string;
  endpoint: string;
  method: 'GET';
  /** Parameters that support pagination via `start` offset */
  pageable: boolean;
  params: ParamDef[];
  /**
   * JSON Schema (2020-12) of the 200 response, derived from the OpenAPI spec and
   * relaxed (see relaxSchema); only for object-typed responses. Absent when the
   * response is an array or the tool is listed in NO_OUTPUT_SCHEMA.
   */
  outputSchema?: Record<string, unknown>;
}

/**
 * Tools whose real responses do not (yet) conform to the OpenAPI response schema.
 * The SDK validates structuredContent against outputSchema at runtime, so an
 * outputSchema that the API does not honour would turn successful calls into
 * errors. Found by tests/output-schema.check.ts; fix the spec, then remove here.
 */
export const NO_OUTPUT_SCHEMA = new Set<string>([
  // SearchDoc.eventplace is documented as a string, the API returns an array of
  // strings (or null): search, match and the births/deaths/marriages tools.
  'search_records',
  'match_record',
  'get_births',
  'get_deaths',
  'get_marriages',
  // response.firstnames is documented as an object; an empty result is [] (PHP).
  'get_first_name_stats',
  // A2ARecord.Person / RelationEP are documented as arrays; a record with a single
  // person or relation returns an object (XML-to-JSON collapses one element).
  // Found by tests/output-schema.sample.ts: 76 of 147 sampled records.
  'show_record',
]);

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Convert camelCase / PascalCase operationId to snake_case */
function toSnakeCase(s: string): string {
  return s
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase();
}

/** Fetch text from a URL or file path */
async function readSource(src: string): Promise<string> {
  if (src.startsWith('http://') || src.startsWith('https://')) {
    const res = await axios.get<string>(src, { responseType: 'text' });
    return res.data;
  }
  const resolved = path.isAbsolute(src) ? src : path.resolve(__dirname, src);
  return fs.readFileSync(resolved, 'utf8');
}

/** Map OpenAPI schema type to our simplified ParamDef type */
function mapType(schema: Record<string, unknown>): ParamDef['type'] {
  const t = schema['type'] as string | undefined;
  if (t === 'integer') return 'integer';
  if (t === 'number') return 'number';
  if (t === 'boolean') return 'boolean';
  return 'string';
}

/** Resolve local $refs (#/components/schemas/X) into a self-contained schema. */
function deref(
  node: unknown,
  schemas: Record<string, unknown>,
  seen: Set<string> = new Set(),
): unknown {
  if (Array.isArray(node)) return node.map((n) => deref(n, schemas, seen));
  if (!node || typeof node !== 'object') return node;
  const obj = node as Record<string, unknown>;
  const ref = obj['$ref'];
  if (typeof ref === 'string' && ref.startsWith('#/components/schemas/')) {
    const name = ref.slice('#/components/schemas/'.length);
    if (seen.has(name)) return {}; // recursive schema: accept anything below this point
    const target = schemas[name];
    if (!target) return {};
    const { $ref: _ignored, ...rest } = obj;
    return { ...(deref(target, schemas, new Set([...seen, name])) as object), ...rest };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = deref(v, schemas, seen);
  return out;
}

/**
 * Make a documentation schema safe as a runtime contract: drop `required`, `enum`,
 * `format`, `pattern`, length/size limits and examples, and allow extra
 * properties, so that a field the API leaves out or adds does not fail the call.
 * Types stay, so the schema still tells a client what shape to expect.
 */
const DROP = new Set([
  'required', 'enum', 'const', 'format', 'pattern', 'minLength', 'maxLength',
  'minItems', 'maxItems', 'minimum', 'maximum', 'example', 'examples', 'additionalProperties',
]);
function relaxSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(relaxSchema);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (DROP.has(k)) continue;
    // A relaxed value may match several branches; oneOf would then reject it.
    if (k === 'oneOf') {
      out['anyOf'] = relaxSchema(v);
      continue;
    }
    // `properties` maps names to schemas: relax the values, keep the keys.
    if (k === 'properties' && v && typeof v === 'object') {
      out[k] = Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, relaxSchema(pv)]));
      continue;
    }
    out[k] = relaxSchema(v);
  }
  return out;
}

function outputSchemaFor(op: Record<string, unknown>, spec: Record<string, unknown>): Record<string, unknown> | undefined {
  const responses = op['responses'] as Record<string, Record<string, unknown>> | undefined;
  const content = responses?.['200']?.['content'] as Record<string, { schema?: unknown }> | undefined;
  const schema = content?.['application/json']?.schema;
  if (!schema) return undefined;
  const schemas = ((spec['components'] as Record<string, unknown> | undefined)?.['schemas'] ?? {}) as Record<string, unknown>;
  const resolved = relaxSchema(deref(schema, schemas)) as Record<string, unknown>;
  // MCP (2025-11-25 and the legacy clients we serve) wants an object-typed output schema.
  if (resolved['type'] !== 'object') return undefined;
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', ...resolved };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const src = process.argv[2] ?? '../api/openapi.yaml';
  console.log(`Reading spec from: ${src}`);

  const raw = await readSource(src);
  const spec = src.endsWith('.json')
    ? (JSON.parse(raw) as Record<string, unknown>)
    : (parseYaml(raw) as Record<string, unknown>);

  const paths = spec['paths'] as Record<string, Record<string, unknown>>;
  const tools: ToolDef[] = [];

  for (const [endpoint, methods] of Object.entries(paths)) {
    const op = methods['get'] as Record<string, unknown> | undefined;
    if (!op) continue;

    const operationId = op['operationId'] as string;
    const summary = (op['summary'] as string) ?? '';
    const description = (op['description'] as string) ?? '';
    const rawParams = (op['parameters'] as Record<string, unknown>[]) ?? [];

    // Exclude JSONP callback — irrelevant in MCP context
    const params: ParamDef[] = rawParams
      .filter((p) => p['name'] !== 'callback')
      .map((p) => {
        const schema = (p['schema'] as Record<string, unknown>) ?? {};
        const enumVals = schema['enum'] as (string | number)[] | undefined;
        const def: ParamDef = {
          name: p['name'] as string,
          description: ((p['description'] as string) ?? '').replace(/\s+/g, ' ').trim(),
          required: (p['required'] as boolean) ?? false,
          type: mapType(schema),
        };
        if (enumVals !== undefined) def.enum = enumVals;
        if (schema['default'] !== undefined) def.default = schema['default'];
        if (schema['minimum'] !== undefined) def.minimum = schema['minimum'] as number;
        if (schema['maximum'] !== undefined) def.maximum = schema['maximum'] as number;
        return def;
      });

    const descText = [summary, description.replace(/\s+/g, ' ').trim()]
      .filter(Boolean)
      .join('\n\n');

    const name = toSnakeCase(operationId);
    const outputSchema = NO_OUTPUT_SCHEMA.has(name) ? undefined : outputSchemaFor(op, spec);
    tools.push({
      name,
      description: descText,
      endpoint,
      method: 'GET',
      pageable: params.some((p) => p.name === 'start'),
      params,
      ...(outputSchema ? { outputSchema } : {}),
    });
  }

  // Write generated output
  const outDir = path.join(__dirname, 'generated');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'tools.json'), JSON.stringify(tools, null, 2));
  fs.writeFileSync(path.join(outDir, 'spec.json'), JSON.stringify(spec, null, 2));

  console.log(`Generated ${tools.length} tools (${tools.filter((t) => t.outputSchema).length} with outputSchema)`);
  console.log('Output: generated/tools.json, generated/spec.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
