# Open Archives MCP Server

Production-grade hybrid MCP + HTTP + SSE server generated from the Open Archives OpenAPI specification. Covers genealogical records (births, deaths, marriages, censuses), archive statistics, historical weather, and full-text page transcriptions of historical documents.

OpenAPI source used to generate tools:

```
../api/openapi.yaml   (local)
https://api.openarchieven.nl/openapi.yaml   (remote)
```

---

# Overview

A schema-aware server that automatically converts the OpenAPI specification into callable tools and exposes them through multiple transports:

* MCP Remote (JSON-RPC over Streamable HTTP), MCP spec **2026-07-28** and legacy **2025-11-25**, on the v2 TypeScript SDK
* 21 tools (20 generated from OpenAPI, plus the `view_transcription` MCP App), 14 with `structuredContent` (13 with a generated `outputSchema`)
* Record resources with completion, `resource_link` blocks in search results, three research prompts, server instructions
* HTTP JSON API
* SSE streaming with auto-pagination
* Chunked HTTP streaming with auto-pagination
* Redis caching (optional)
* Health checks

Video (Dutch): [Help AI met jouw erfgoedservices (via MCP)](https://www.youtube.com/watch?v=ZjEx1gW5_ws)

---

# Use with Claude

## Add as a custom connector

A hosted endpoint is available — no installation required.

In **claude.ai** or **Claude Desktop**:

1. Open **Settings → Connectors**.
2. Click **Add custom connector**.
3. Enter the URL: `https://mcp.openarchieven.nl/`
4. Save and approve when prompted.

No authentication is required — Open Archives is a public dataset.

## Example queries

Once the connector is added you can ask Claude, for example:

* *"Who are the ancestors of Johannes Gregorius Marinus Coret? Give me an overview, including source citations in markdown format with the links to the original archives if possible, otherwise provide the Open Archieven links and provide a tree in SVG."*
* *"Did Johannes Coret and Antonia Uphus have descendants? Give me an overview, including source citations in markdown format with the links to the original archives if possible, otherwise provide the Open Archieven links, include thumbnails from scans from archival sources if available and provide a tree in SVG."*
* *"Provide me with a list of sourcetypes per archive(name) where I can find information about the Coret family. Show the result in a markdown document including links to the search pages on Open Archieven. Instead of the archive code use the ISIL if available."*
* *"What was the weather in Amsterdam on 1953-02-01?"*
* *"What does the 1850 census say about Utrecht?"*

Claude will call the matching tool (`search_records`, `show_record`,
`get_marriages`, `get_historical_weather`, `get_census_data`, …) and
return links to the corresponding record pages on
`https://www.openarchieven.nl`.

## Self-hosted

The server speaks MCP over Streamable HTTP; there is no stdio distribution. To run
your own instance:

```bash
git clone https://github.com/coret/openarchieven-mcp-server.git
cd openarchieven-mcp-server
npm install
npm run generate      # builds generated/tools.json from openapi.yaml
npm run build:viewer  # builds dist/viewer.html (the MCP App)
npm start             # listens on http://localhost:3001/
```

Point your MCP client at `http://localhost:3001/` (or your own public URL) the same
way as the hosted endpoint above.

---

# Core Features

## OpenAPI Auto-Generation

Every API operation becomes a tool automatically via `generate.ts`.

All 21 operations:

| Tool Name | Description |
| ---------------------- | -------------------------------------------- |
| `search_records` | Search genealogical records |
| `show_record` | Show a single genealogical record |
| `match_record` | Match a person to birth and death records |
| `get_births_years_ago` | List births from N years ago |
| `get_births` | Find birth records |
| `get_deaths` | Find death records |
| `get_marriages` | Find marriage records |
| `get_archives` | List all archives with statistics |
| `get_record_stats` | Record count per archive |
| `get_source_type_stats` | Record count per source type |
| `get_event_type_stats` | Record count per event type |
| `get_comment_stats` | Comment count statistics |
| `get_family_name_stats` | Family name frequency |
| `get_profession_stats` | Profession frequency |
| `get_breakdown` | Cross-tabulation grouped by archive, source type, event type, place or year |
| `get_historical_weather` | Historical weather from KNMI |
| `get_census_data` | Dutch census data 1795–1899 |
| `search_transcriptions` | Full-text search across page transcriptions of historical documents |
| `browse_transcriptions` | Hierarchically browse transcriptions by source archive, archive number or inventory |
| `show_transcription` | Retrieve a single page transcription by id |

> **Note:** The `callback` (JSONP) parameter present in the upstream API is excluded from all tools — it is irrelevant in an MCP/JSON-RPC context.

---

## Interactive Transcription Viewer (MCP App)

Beyond the 21 auto-generated tools, the server registers one hand-written tool — **`view_transcription`** — that opens transcribed pages in an interactive [IIIF](https://iiif.io/api/image/) deep-zoom viewer ([OpenSeadragon](https://openseadragon.github.io/)) with the transcription text alongside, using the [MCP Apps](https://modelcontextprotocol.io/extensions/apps) extension (`io.modelcontextprotocol/ui`).

| Tool Name | Description |
| ---------------------- | -------------------------------------------- |
| `view_transcription` | Open one or more transcribed pages (`ids: ["NL-SdmGA_1504889_11", …]`) in a deep-zoom IIIF viewer with the transcript; optional `highlight_term` |

* **Apps-capable hosts** (Claude web/desktop, paid custom connectors) render the viewer (`ui://openarchieven/viewer.html`) in a sandboxed iframe that loads images directly from the transcription image hosts (CSP-allowlisted as `*.transkribus.eu`, `*.archief.nl`, `*.archieven.nl`, `*.memorix.nl`). Transkribus and the archief.nl iipsrv server provide true IIIF deep zoom; the `preserve*.archieven.nl` thumbnail hosts render as flat images.
* **Plain hosts** receive a graceful fallback: a text summary with the IIIF/source URLs plus a few inline preview images.

The viewer is a single self-contained `dist/viewer.html`, bundled at build time with `npm run build:viewer` (vite + `vite-plugin-singlefile`); it is **not** listed by the REST `GET /tools` endpoint, only via MCP `tools/list`.

---

## Schema-Perfect Validation

Uses actual OpenAPI parameter schemas. Validates:

* required parameters
* integer fields
* number fields
* enum values
* minimum / maximum constraints

---

## Multiple Interfaces

### MCP Remote (StreamableHTTP)

```text
POST /       ← canonical public endpoint (mcp.openarchieven.nl)
POST /mcp    ← local / legacy alias
```

Stateless Streamable HTTP: a new MCP server instance is created per request, and every response is a single JSON body (no SSE).

| Protocol revision | How it is served |
| --- | --- |
| **2026-07-28** (current) | `server/discover`, per-request `_meta` envelope (`io.modelcontextprotocol/protocolVersion`, `clientCapabilities`, `clientInfo`), `resultType`, `serverInfo` in result `_meta`, `Mcp-Method` / `Mcp-Name` headers, `ttlMs` / `cacheScope` ([`createMcpHandler`](https://ts.sdk.modelcontextprotocol.io/v2/) of the v2 TypeScript SDK) |
| **2025-11-25** and older (legacy) | `initialize`, then `tools/*` / `resources/*` on a fresh server per request (stateless `WebStandardStreamableHTTPServerTransport` with JSON responses) |

Behaviour worth knowing:

* JSON-RPC batches are rejected (`-32600`, HTTP 400); malformed JSON gives `-32700`; an unsupported `MCP-Protocol-Version` header gives HTTP 400.
* `GET /mcp` and `DELETE` return 405 (`GET /` serves the landing page, or 405 for `Accept: text/event-stream`).
* The `Accept` header is not required: requests without `text/event-stream` are treated as if they sent `application/json, text/event-stream`.
* `listChanged` is `false`: a stateless server never pushes list notifications.

> **Origin validation:** Browser requests must come from `claude.ai`,
> `claude.com`, or any domain listed in `ALLOWED_ORIGINS`. Requests with no
> `Origin` header (native MCP clients, `curl`, server-to-server) are
> accepted. Unknown origins receive **HTTP 403**.

### Server metadata and instructions

* **Identity** (`initialize` result / `_meta["io.modelcontextprotocol/serverInfo"]`): `title` "Open Archieven", `description`, `websiteUrl` and two `icons` (SVG logo, 180×180 PNG). The generated tools carry the same `icons`; `view_transcription` has none, because the ext-apps 2.0 `registerAppTool` config has no `icons` field.
* **Instructions** (`initialize.instructions` and `server/discover.instructions`): which tool to start with, how the tools combine, cite each record by its URL (or `/md` / the record resource), `lang` and pagination, never invent data, answer in the user's language. Edit `INSTRUCTIONS` in `server.ts`.
* **Annotations**: every tool is `readOnlyHint`, `idempotentHint` and `openWorldHint`, not `destructiveHint`.
* **Cache hints** (2026-07-28): `server/discover`, `tools/list`, `prompts/list`, `resources/list` and `resources/templates/list` answer with `ttlMs` 86 400 000 (one day) and `cacheScope: "public"`; the lists only change with a release.

### Structured output (`outputSchema` / `structuredContent`)

`generate.ts` derives an `outputSchema` (JSON Schema 2020-12) from each endpoint's 200 response in `openapi.yaml`, with `$ref`s resolved. The schema is **relaxed** so that it describes shape without becoming brittle: `required`, `enum`, `format`, `pattern`, size limits and `additionalProperties` are dropped and `oneOf` becomes `anyOf`. Only object-typed responses get one (array responses such as `get_archives` do not). Deprecated operations are skipped altogether. Tools with an `outputSchema` return the JSON both as text and as `structuredContent`; the SDK validates the latter.

`npm run check:output-schema` calls the live API for every such tool (a few fixed argument sets each); `npm run check:output-schema:sample` is the broad version (about 150 different records for `show_record`, collected from searches over 20 names, 18 archives and 7 source types; 20 variants each for `search_records`, `get_births`, `get_deaths`, `get_marriages` and `match_record`; more variants for the other tools). Run the sample check before giving a tool an `outputSchema`. Tools whose responses do not match the documented schema are listed in `NO_OUTPUT_SCHEMA` in `generate.ts`.

The server also validates each result against the `outputSchema` itself before returning it: the SDK would turn a mismatch into a tool error, and the handler logs that call as `ok:false`, `reason:"output_schema"` with the first validation messages, so it shows up as a failed call in the logs.

Observations on the API spec, found by these checks and fixed in the Open Archives API on 2026-11-28 (spec and code), after which every object response got an `outputSchema`:

* `eventplace` (`SearchDoc`, `MatchDoc`, `Search2Result`) was documented as a string; the API returns an **array of place names** or `null`. `match.json` returned `""` for a missing place and now returns `null` as well.
* `A2ARecord.Person` / `RelationEP` were documented as arrays, but a record with a **single** person or relation returned an object (XML-to-JSON collapses a single element), and empty XML elements came out as `[]`. `show.json` now always returns arrays and omits empty elements. (v2.0.0 declared an `outputSchema` for `show_record` before this fix and failed on about half of all records; v2.0.1 excluded it.)
* `stats/firstnames.json` is **deprecated**: its source (`test.forcnt`, a one-off 2019 count for Amsterdam only) no longer exists, and a leftover line pinned every request to Amsterdam. The endpoint now echoes the requested place and always returns `firstnames` as an object (empty); `get_first_name_stats` is no longer exposed, because `generate.ts` skips deprecated operations.

Tools with an `outputSchema` (13): `search_records`, `show_record`, `match_record`, `get_births`, `get_deaths`, `get_marriages`, `get_family_name_stats`, `get_profession_stats`, `get_breakdown`, `get_census_data`, `search_transcriptions`, `browse_transcriptions`, `show_transcription`; plus `view_transcription`, which always returned `structuredContent` for its viewer. The 7 tools with array responses (`get_archives`, the other stats lists, `get_births_years_ago`, `get_historical_weather`) have none.

### Records as resources

* **Resource template** `openarchieven://record/{archive}/{identifier}` (`text/markdown`): `resources/read` returns the Markdown rendering of a record (`https://www.openarchieven.nl/{archive}:{identifier}/md`: persons, event, source, link), cached in Redis like `show_record`. Unknown records (and malformed archive codes or identifiers) give `-32602` (resource not found). There is no `resources/list` entry for records: use the search tools.
* **Completion** (`completion/complete`, `ref/resource`): the `archive` variable completes to the 3-letter archive codes of `get_archives`.
* **Resource links**: `search_records`, `match_record`, `get_births`, `get_deaths` and `get_marriages` append up to 10 `resource_link` blocks (one per record, with a readable title) after the JSON text, so a client can open or attach the records.

### Prompts

Guided research workflows (`prompts/list`, `prompts/get`; [`prompts.ts`](prompts.ts)). Arguments are strings; `archive_code` completes to the archive codes.

| Prompt | Arguments (* required) | Workflow |
| --- | --- | --- |
| `research_ancestor` | `name`*, `place`, `period`, `archive_code` | search_records → show_record → births / marriages / deaths and match_record → timeline with record URLs |
| `search_transcriptions_topic` | `topic`*, `archive_code`, `period` | search_transcriptions → show_transcription → view_transcription, with an HTR-reliability caveat |
| `surname_analysis` | `surname`*, `place` | search_records, get_breakdown (place, year, sourcetype), get_family_name_stats, get_profession_stats |

Each prompt tells the model to report only what the records say, cite record URLs and answer in the user's language.

### HTTP JSON

```text
GET  /tools
POST /tools/:name
```

### SSE Streaming (auto-paginating)

```text
GET /events/:name
```

### Chunked HTTP Streaming (auto-paginating)

```text
POST /stream/:name
```

### Discovery Metadata (`/.well-known`)

Static, hand-editable JSON files served verbatim from `well-known/`:

```text
GET /.well-known/mcp/server-card.json   ← SEP-1649 MCP Server Card
GET /.well-known/mcp.json               ← alias of the server card
GET /.well-known/agent-card.json        ← A2A v0.3 Agent Card
GET /.well-known/agent.json             ← alias of the agent card
```

Edit `well-known/mcp-server-card.json` and `well-known/agent-card.json` directly — no restart required (files are read on each request). Responses are sent with `Content-Type: application/json; charset=utf-8` and `Cache-Control: public, max-age=3600`.

### llms.txt

The website publishes an [llms.txt](https://llmstxt.org/) at <https://www.openarchieven.nl/llms.txt> (also [`llms-full.txt`](https://www.openarchieven.nl/llms-full.txt) with every tool parameter and the FAQ answers, and a Dutch [`llms-nl.txt`](https://www.openarchieven.nl/llms-nl.txt)). Its tool list is generated from `well-known/agent-card.json` (names and short descriptions) and `generated/tools.json` (parameters), so it stays in sync with this server: keep the agent-card skills complete when you add a tool. This server answers `GET /llms.txt` (and the two variants) with a `302` to the website.

Every record is also available as Markdown at `https://www.openarchieven.nl/{archive}:{identifier}/md` (API: `/1.1/records/show.md`), which is handy for citing a record in an answer.

---

## Pagination

Streaming endpoints (`/events/:name`, `/stream/:name`) automatically paginate through results for endpoints that support a `start` offset:

* Increments `start` by `number_show` per page
* Stops when results are exhausted or after 20 pages (safety cap)
* SSE sends a `: heartbeat` comment every 10 seconds to keep connections alive

---

## Redis Cache

Optional Redis support.

If Redis is running, upstream responses are cached with a per-tool TTL tuned to
the data's volatility:

| Category | TTL | Tools |
|----------|-----|-------|
| Immutable historical | never expires | `get_historical_weather`, `get_census_data` |
| Slowly-changing metadata | 7 days | `get_archives` |
| Stats aggregations | 1 day | `get_record_stats`, `get_source_type_stats`, `get_event_type_stats`, `get_comment_stats`, `get_family_name_stats`, `get_profession_stats`, `get_breakdown` |
| Individual record lookups | 1 day | `show_record`, `show_transcription` |
| Search-style | 6 hours | `search_records`, `match_record`, `get_births`, `get_deaths`, `get_marriages`, `search_transcriptions`, `browse_transcriptions` |
| Date-bound | next UTC midnight | `get_births_years_ago` |

`CACHE_TTL` (default `3600`) is the fallback for any tool not in the map above.

If Redis is unavailable:

* server still runs normally (degraded mode)

---

## Rate Limiting

The upstream API enforces **4 requests per second per IP**. The server queues all upstream calls (cache hits skip the queue) through one process-wide rate limiter, `RATE_LIMIT_RPS` (default `4`). The hosted endpoint runs from IP addresses the API exempts from its throttle and uses `RATE_LIMIT_RPS=20`, so one busy caller does not stall the others; a JSON-RPC request gives up after 30 seconds.

---

## Health Checks

```text
GET /health
```

## Usage telemetry

The hosted endpoint `mcp.openarchieven.nl` runs on the Open Archives web server (systemd unit behind an Apache reverse proxy, listening on `127.0.0.1:3001`). Usage is visible in three places:

1. **Application log** (pino JSON on stdout, collected by journald): one `"tool call"` line per tool call and one `"request"` line per HTTP request, see below.
2. **Front-door access log** of the reverse proxy: source IP, User-Agent, path, status and latency of every request to `mcp.openarchieven.nl`.
3. **Upstream API access log**: every request that reaches `api.openarchieven.nl` carries a tagged User-Agent (since v1.2.0):

```text
openarchieven-mcp-server/1.3.0 (+https://github.com/coret/openarchieven-mcp-server; tool=search_records; client=claude-ai; host=hosted; via=mcp)
```

| Field | Values | Source |
| --- | --- | --- |
| `tool` | MCP tool name (`view_transcription` is reported as itself, although it calls `/transcriptions/show.json`) | the tool being executed |
| `client` | `claude-ai`, `claude-code`, `chatgpt`, `mistral`, `copilot`, `cursor`, `vscode`, `mcp-inspector`, `gemini`, `perplexity`, `windsurf`, otherwise the first product token of the caller's User-Agent (e.g. `python-httpx`), or `unknown` | `initialize` `clientInfo`, then the request `Origin`, then its `User-Agent` ([`client-tag.ts`](client-tag.ts)) |
| `host` | `MCP_DEPLOYMENT` when set (the hosted endpoint uses `hosted`), else `vercel` (`VERCEL` set) or `self` | environment |
| `via` | `mcp` (JSON-RPC), `http` (`POST /tools/:name`), `sse` (`GET /events/:name`), `stream` (`POST /stream/:name`) | the route |

Tokens are restricted to `[a-z0-9._-]{1,32}`: the tag never carries IP addresses, tool arguments or free text. Requests to third-party image hosts (IIIF scans in `view_transcription`) use the plain, untagged User-Agent.

Application log lines (since v1.3.0):

```json
{"msg":"tool call","tool":"search_records","client":"claude-ai","via":"mcp","cache":"miss","upstream_calls":1,"ms":84,"ok":true,"args":{"name":"Jansen"}}
{"msg":"request","method":"POST","path":"/","status":200,"ms":86,"rpc":"tools/call","tool":"search_records","client":"claude-ai"}
```

* `cache` is `hit`, `miss`, `mixed` (several upstream calls, e.g. `view_transcription` or a paginated stream) or `none`; failed calls are logged at `warn` with `ok:false`, `err` and the upstream `status`.
* `rpc` is the JSON-RPC method (`server/discover`, `initialize`, `tools/list`, `tools/call`, `resources/read`, `prompts/get`, ...), so handshakes and listings can be counted per client. 2026-07-28 clients have no `initialize`: count new conversations as `initialize` + `server/discover`.
* On `initialize` and `server/discover` the server also logs the raw `User-Agent`, `Origin` and `clientInfo` (`msg: "mcp handshake"`), so the client mapping can be refined. 2026-07-28 clients send `clientInfo` with every request (`_meta`), so their client tag no longer depends on the User-Agent.
* Reads of the record resource are logged as `msg: "resource read"` (archive, client, ok, ms).

Limits:

* With Redis (the hosted endpoint uses it), cache hits produce no upstream request: count tool calls from the application log, not from the upstream access log.
* Stateless transport: there is no session id, so calls cannot be grouped into conversations. For legacy clients `clientInfo` is only known on `initialize` (later requests are classified by `Origin` / `User-Agent`).

---

# Project Files

```text
generate.ts
server.ts
client-tag.ts      client classification + tagged upstream User-Agent
tests/golden/      capture.ts: structural snapshot of tools, prompts, templates + one call per tool
prompts.ts         MCP prompts (research workflows)
tsconfig.json
package.json
.env.example
generated/
  tools.json
  spec.json
```

---

# Requirements

* Node.js 20+
* npm
* MCP TypeScript SDK v2 (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`), zod 4
* optional Redis server

---

# Configuration

Copy `.env.example` to `.env` and adjust:

```bash
cp .env.example .env
```

| Variable | Default | Description |
|-----------------|--------------------------------------|-------------------------------|
| `PORT` | `3001` | HTTP port |
| `OPENAPI_PATH` | `../api/openapi.yaml` | Path or URL to OpenAPI spec |
| `UPSTREAM_BASE` | `https://api.openarchieven.nl/1.1` | Upstream API base URL |
| `RATE_LIMIT_RPS`| `4` | Upstream requests per second |
| `REDIS_URL` | `redis://localhost:6379/5` | Redis connection URL (db 5) |
| `CACHE_TTL` | `3600` | Fallback cache TTL in seconds (used for tools not in the per-tool map; see [Redis Cache](#redis-cache)) |
| `HOST` | `0.0.0.0` | Bind address (the hosted endpoint uses `127.0.0.1` behind its reverse proxy) |
| `MCP_DEPLOYMENT` | _(unset)_ | Deployment tag in the upstream User-Agent (`host=`); default `vercel` / `self` |
| `LOG_LEVEL` | `info` | `trace` `debug` `info` `warn` `error` `fatal` |
| `NODE_ENV` | _(unset)_ | Set to `production` for JSON logs (default: pretty-printed) |
| `ALLOWED_ORIGINS` | _(empty)_ | Extra Origin headers allowed on the MCP endpoint (comma-separated). Claude domains and requests without an Origin header are always allowed. |

---

# Install

```bash
npm install
```

---

# Generate Tools from OpenAPI YAML

Run from local spec:

```bash
npx tsx generate.ts
```

Or from remote URL:

```bash
npx tsx generate.ts https://api.openarchieven.nl/openapi.yaml
```

Expected result:

```text
Generated 20 tools (13 with outputSchema)
Output: generated/tools.json, generated/spec.json
```

Creates:

```text
generated/tools.json
generated/spec.json
```

---

# Start Server

```bash
npx tsx server.ts
```

Expected startup (development — pretty-printed):

```text
[12:00:00] INFO: Open Archieven MCP server started
    port: 3001
    tools: 21
    upstream: "https://api.openarchieven.nl/1.1"
    rateLimit: "4 req/s"
    redis: "redis://localhost:6379/5"
    env: "development"
```

In production (`NODE_ENV=production`) each log line is a single JSON object.

Server binds to `http://$HOST:$PORT` (default `http://0.0.0.0:3001`).

## Hosted endpoint (systemd)

`mcp.openarchieven.nl` runs from [`start.sh`](start.sh) (regenerates `generated/tools.json` and `dist/viewer.html`, then starts the server with `HOST=127.0.0.1`, `MCP_DEPLOYMENT=hosted` and `RATE_LIMIT_RPS=20`) as the systemd unit `openarchieven-mcp` behind an Apache reverse proxy. SSE (`/events/`) needs response buffering off, e.g. for Apache:

```apache
SetEnvIf Request_URI "^/events/" no-gzip=1
ProxyPass /events/ http://127.0.0.1:3001/events/ flushpackets=on
ProxyPass / http://127.0.0.1:3001/
ProxyPassReverse / http://127.0.0.1:3001/
```

```bash
sudo systemctl restart openarchieven-mcp
sudo systemctl status openarchieven-mcp      # logs: journalctl -u openarchieven-mcp
```

---

# Test All Features

---

# 1. Health Check

```bash
curl http://localhost:3001/health
```

Expected:

```json
{
  "ok": true,
  "tools": 20,
  "redis": false,
  "uptime": 1.23
}
```

---

# 2. List Tools

```bash
curl http://localhost:3001/tools
```

Expected:

```json
[
  "search_records",
  "show_record",
  "match_record",
  "get_births_years_ago",
  "get_births",
  "get_deaths",
  "get_marriages",
  "get_archives",
  "get_record_stats",
  "get_source_type_stats",
  "get_event_type_stats",
  "get_comment_stats",
  "get_family_name_stats",
  "get_profession_stats",
  "get_historical_weather",
  "get_census_data",
  "search_transcriptions",
  "browse_transcriptions",
  "show_transcription"
]
```

---

# 3. Tool Call

```bash
curl -X POST http://localhost:3001/tools/search_records \
-H "Content-Type: application/json" \
-d '{"name":"Coret"}'
```

---

# 4. Show a Single Record

```bash
curl -X POST http://localhost:3001/tools/show_record \
-H "Content-Type: application/json" \
-d '{"archive":"hua","identifier":"E13B9821-C0B0-4AED-B20B-8DE627ED99BD"}'
```

---

# 5. SSE Streaming

```bash
curl -N "http://localhost:3001/events/search_records?name=Coret"
```

Expected stream:

```text
event: page
data: {...}

event: page
data: {...}

event: done
data: {}
```

---

# 6. Heartbeat Test

Leave SSE open for 15+ seconds — expect periodic keep-alive lines:

```text
: heartbeat
```

---

# 7. Chunked HTTP Streaming

```bash
curl -N -X POST http://localhost:3001/stream/search_records \
-H "Content-Type: application/json" \
-d '{"name":"Coret"}'
```

Expected (newline-delimited JSON):

```text
{"query":{...},"response":{"number_found":...,"docs":[...]}}
{"query":{...},"response":{"number_found":...,"docs":[...]}}
```

---

# 8. MCP Initialize (legacy, 2025-11-25)

```bash
curl -X POST http://localhost:3001/ \
-H "Content-Type: application/json" \
-H "Accept: application/json, text/event-stream" \
-d '{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-11-25",
    "capabilities": {},
    "clientInfo": { "name": "test", "version": "1.0" }
  }
}'
```

---

# 8b. MCP Discover (2026-07-28)

```bash
curl -X POST http://localhost:3001/ \
-H "Content-Type: application/json" \
-H "MCP-Protocol-Version: 2026-07-28" \
-H "Mcp-Method: server/discover" \
-d '{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "server/discover",
  "params": { "_meta": {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
    "io.modelcontextprotocol/clientInfo": { "name": "test", "version": "1.0" }
  } }
}'
```

---

# 9. MCP List Tools

```bash
curl -X POST http://localhost:3001/ \
-H "Content-Type: application/json" \
-H "Accept: application/json, text/event-stream" \
-d '{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/list"
}'
```

---

# 10. MCP Call Tool

```bash
curl -X POST http://localhost:3001/ \
-H "Content-Type: application/json" \
-H "Accept: application/json, text/event-stream" \
-d '{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "search_records",
    "arguments": { "name": "Coret" }
  }
}'
```

---

# Redis Testing

## Start Redis

```bash
redis-server
```

Restart the MCP server. Expected in `/health`:

```json
{ "redis": true }
```

## Without Redis

Stop Redis and restart. Expected:

```json
{ "redis": false }
```

---

# Common Commands

## Regenerate after API changes

```bash
npx tsx generate.ts
```

## Restart server

```bash
npx tsx server.ts                         # local / development
sudo systemctl restart openarchieven-mcp  # hosted endpoint
```

## Run tests

```bash
npm test
```

Tests cover the per-tool TTL strategy (`cache-ttl.ts`) using Node's built-in test runner — no extra dependencies. The coverage test asserts every tool emitted by `generate.ts` has an explicit TTL entry, so re-running `npm run generate` after an upstream OpenAPI change will surface any new tool that needs a TTL decision.

---

# Troubleshooting

## Generated files missing

```bash
npx tsx generate.ts
```

## Port already in use

**Linux / macOS:**

```bash
lsof -i :3001
kill -9 <PID>
```

**Windows:**

```powershell
netstat -ano | findstr :3001
taskkill /PID <PID> /F
```

## Redis not connecting

Server runs normally without Redis. Check `REDIS_URL` in `.env`.

## Rate limit errors (429)

The upstream API allows 4 req/s per IP. The built-in rate limiter queues requests automatically. If you are running multiple server instances, reduce `RATE_LIMIT_RPS` or use a shared queue.

---

# Privacy Policy

This server is a thin proxy over the public
[Open Archives API](https://api.openarchieven.nl). It does not require user
authentication and does not collect personal data of its own.

The full privacy policies of the operators apply in addition to this section:

* [Open Archives — Disclaimer & Privacy](https://www.openarchieven.nl/disclaimer.php?lang=en)
* [Coret Genealogy — Privacy Policy](https://genealogie.coret.org/en/beleid/privacy.php)

## Data collection

* **Tool arguments** (e.g. a search name, an archive code, a record
  identifier) are received from the MCP client.
* **HTTP request metadata**: method, path, status code, latency, the
  source IP and the `User-Agent` are logged by the reverse proxy in front
  of the hosted endpoint at `mcp.openarchieven.nl`.
* **Client product name**: the server derives a short product tag (for
  example `claude-ai` or `chatgpt`) from the caller's `User-Agent`, `Origin`
  or MCP `clientInfo`, and includes it, with the tool name, in the
  User-Agent of its request to the Open Archives API. See
  [Usage telemetry](#usage-telemetry). It identifies the software, not
  the person.
* No accounts, cookies, tokens, or session identifiers are collected.
  The server is anonymous-by-design.

## Use and storage

* Tool arguments are forwarded verbatim over HTTPS to
  `https://api.openarchieven.nl/1.1` to fulfill the request, and the
  upstream response is returned to the caller.
* **Application logs** (tool name, arguments, client product tag,
  transport, cache outcome, status, latency; see
  [Usage telemetry](#usage-telemetry)) are written to `stdout` via
  [pino](https://github.com/pinojs/pino). On the hosted endpoint they are
  collected by the system journal and the operator's log monitoring, and
  used to operate and improve the service. They contain no IP addresses.
  Self-hosters can set `LOG_LEVEL=warn` to suppress them.
* **Cache** (optional): when Redis is configured, upstream responses are
  cached under keys of the form `mcp:<tool>:<sorted-params-json>`. The
  cache contains response bodies only; no user identifiers are stored.

## Third-party sharing

No data is sent to any service other than the upstream Open Archives API
listed above. There are no analytics, telemetry, advertising, or
observability third parties involved.

## Data retention

| Data | Retention |
| --- | --- |
| Tool arguments and responses | Not persisted by the application |
| Application logs (incl. tool arguments) | 30 days in the operator's log monitoring (Grafana Loki); the system journal rotates sooner |
| Redis cache entries | Per-tool TTL (6 hours – 7 days; immutable historical lookups never expire). See [Redis Cache](#redis-cache). |
| Reverse-proxy access logs of `mcp.openarchieven.nl` (IP address, User-Agent) | About 14 days as files, 30 days in the operator's log monitoring |
| Open Archives API access logs (incl. the tool arguments in the request URL and the client product tag) | About 14 days as files, 30 days in the operator's monitoring (Grafana Loki) |

## Security

The MCP endpoint validates the `Origin` header on every request and
rejects unknown browser origins (DNS-rebinding defense). All transport is
over HTTPS.

## External links surfaced to clients

Tool responses include URLs that point to record pages on
`https://www.openarchieven.nl`. The submission declares the following
allowed link URI so users are not prompted to confirm each link:

* `https://www.openarchieven.nl`

## Contact

For privacy questions or requests, contact:

* **Email:** `genealogie@coret.org`
* **GitHub:** [open an issue](https://github.com/coret/openarchieven-mcp-server/issues)

---

# Roadmap

- [x] MCP spec 2026-07-28 next to legacy 2025-11-25 (SDK v2)
- [x] Server instructions, identity metadata, icons, cache hints
- [x] `outputSchema` / `structuredContent` for object responses
- [x] Record resources, completion, `resource_link` in search results
- [x] Prompts for common research workflows
- [x] Fix `openapi.yaml` and the API (array-valued `eventplace`, `firstnames` object, `Person` / `RelationEP` always arrays), drop the `NO_OUTPUT_SCHEMA` exclusions
- [ ] A data source for first-name statistics (then un-deprecate `stats/firstnames.json`)
- [ ] `outputSchema` for the 7 array responses (2026-07-28 allows any JSON value as `structuredContent`; legacy clients expect an object)
- [ ] Icons on `view_transcription` once ext-apps' `registerAppTool` accepts them
- [ ] Progress notifications for paginated SSE/stream calls (needs `responseMode: 'sse'` for those requests)
- [ ] More MCP Apps (e.g. a record or family view)

---

# Recommended Production Upgrades

* HTTPS reverse proxy (Apache / nginx / caddy), with `HOST=127.0.0.1`
* systemd (or PM2) process manager
* Request tracing (OpenTelemetry)
* Auth middleware if server is public-facing
* Shared Redis for multi-instance deployments

---

# Version

```text
v2.1.0
```

Schema-perfect OpenAPI-generated MCP server for Open Archives.
