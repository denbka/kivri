# Documentation and landing page

Use Node 24. From the repository root, run `npm ci --ignore-scripts` for the Console and `npm ci --ignore-scripts --prefix site` for Astro.

| Target | Command | Static root |
|---|---|---|
| Local preview | `npm run site:dev` | `/`, `/demo/` and `/docs/` |
| Combined | `SITE_URL=https://example.org npm run site:build` | `site/dist` |
| Landing with external docs links | `SITE_URL=https://example.org DOCS_URL=https://docs.example.org npm run site:build` | `site/dist` |
| Documentation at the root of a subdomain | `SITE_URL=https://example.org DOCS_URL=https://docs.example.org npm run docs:build` | `site/dist-docs` |

Point each host at its static root and provide TLS. Set `VITE_DOCS_URL=https://docs.example.org/` at Console build time. For a permanent split, redirect old paths on the landing host, including the language prefix. The Nginx rule `location ~ ^/((?:de/|ru/)?)docs/(.*)$ { return 301 https://docs.example.org/$1$2$is_args$args; }` preserves each language. Keep the two outputs separate. The docs build generates its own search index, canonical URLs, sitemap and `/openapi.json`.

Starlight renders the search control. The build hook in `src/search-index.mjs` obtains the index through [Pagefind's Node API](https://pagefind.app/docs/node-api/) and writes each asset before returning. This keeps both targets free of zero-length worker files. After building both, run `npm run docs:check` from the repository root to verify compressed files, language indexes and counts.

## SVG build dependency

Astro uses SVGO 4.1.0, whose selector engine depends on domutils 3. The site scopes a css-select 7.0.0 override to SVGO so the lockfile resolves domutils 4.1.2. The upstream SVGO range still specifies css-select 6. Revisit this override when SVGO updates. Run `npm run docs:check` after both builds to check styled paths with Astro's optimizer. Rerun the browser and Pages tests after a dependency change.

## GitHub Pages

[The public site](https://madreir.github.io/kivri/) includes all three languages, [documentation](https://madreir.github.io/kivri/docs/) and the [Console demo](https://madreir.github.io/kivri/demo/). Run these commands from the repository root after installing the dependencies above.

```sh
npm run site:pages
PLAYWRIGHT_CHANNEL=chrome npm run test:pages
```

The [Pages workflow](../.github/workflows/pages.yml) checks pushes to main and pull requests. Only main deploys `site/dist-pages/`. The output is separate from the self-hosted builds. The project path comes from `pagesUrl` in `src/origins.mjs`. The build adjusts guide links in a temporary copy and preserves code blocks. GitHub Pages serves static files, so the agent link opens the local setup guide. The public site runs no management API or remote Docs MCP service.

After deployment, run `PLAYWRIGHT_CHANNEL=chrome npm run test:pages -- --live` to check the published language switcher, search, guide links and demo in Chrome.

## Discovery without MCP

Set the same `SITE_URL` for both builds. Set `DOCS_URL` only for a separate documentation host. Both accept HTTPS origins or HTTP loopback origins with no path. Build and publish the matching outputs together. The example domains in the packaged files need replacing before public use.

- The header, feature links and footer link to the documentation. Every guide links back to the product overview and the language selector has ordinary links. The first visit respects the requested URL.
- `/robots.txt` points to `/sitemap-index.xml`. Each translation has its own canonical URL with reciprocal [language alternates](https://developers.google.com/search/docs/specialty/international/localized-versions). A separate documentation host owns the article URLs when configured.
- [llms.txt](https://llmstxt.org/) links to Markdown by topic and language. The landing page uses `/index.md` and the SDK guide uses `/docs/sdk.md` or `/sdk.md` on a dedicated host. Each page advertises its Markdown URL in the HTML head. Read a full set at `/llms-full.txt`, `/ru/llms-full.txt` or `/de/llms-full.txt`. These files and `/openapi.json` are static.
- Serve `.md` as `text/markdown`, `.txt` as `text/plain` with UTF-8, and XML and JSON with their respective MIME types. Return an HTTP 404 for missing pages. Leave public reads accessible without sign-in or a browser challenge. Keep Console and management API on their own protected origins.

For a local crawl, set `SITE_URL=http://127.0.0.1:4321` for both builds, omit `DOCS_URL`, and run `npm run docs:check`. Serve the combined build with `npm --prefix site run preview -- --host 127.0.0.1 --port 4321`. Follow links from `/llms.txt` and `/robots.txt` with a plain HTTP client. After deployment verify the public pages, status codes, canonical addresses and sitemap for each host. Check [crawler access](https://developers.openai.com/api/docs/bots) at the CDN as well.

## Landing page

**Try the Console demo** opens a static build at `/demo/`. Serve `demo/index.html` at that path. The demo loads only when opened and keeps sample changes in memory. Both `site:dev` and `site:build` build it first. After editing Console code, run `npm --prefix site run console:demo` and refresh the dev preview. The standalone docs link back to the demo on `SITE_URL`.

[Landing.astro](src/components/Landing.astro) links the feature list to the guides. [Examples.astro](src/components/Examples.astro) switches between the terminal demo, [React Native sample](../example/README.md), React hooks and the target plan and signed preview in the CLI. Keep the commands in sync with the [CLI guide](src/content/docs/docs/cli.md#deploy-from-the-app). Native radio buttons work without JavaScript. Keep the byte counts in sync with [the SDK measurement](src/content/docs/docs/sdk.md#block-reuse) and DOC-17.

## Implementation and support

Edit the public links in [contact.ts](src/contact.ts). Rebuild both targets after a contact change. [Support.astro](src/components/Support.astro) renders the offer after the landing feature list and a compact version before article navigation. No contact form or tracking service is required.

## Docs MCP

[Install for AI agent](src/content/docs/docs/ai.mdx) appears on the landing page and in the setup section. Both use the same commands and editor links. The installer uses the configured build origin. Replace the example hosts before sharing links.

To try the full flow locally, install the site's dependencies and run these commands from the repository root.

```sh
npm ci --ignore-scripts --prefix site/mcp
npm run demo:mcp
```

Open the printed loopback URL and choose a client. The demo uses port 8787 or a free port if it is busy. Set `DOCS_MCP_PORT` to request a specific port. It serves the combined site from memory with local commands and links. If the combined build is missing, it builds a disposable copy. Use `npm run demo:mcp -- --fresh` after editing the docs. Ctrl+C stops the preview. The regular Astro development server serves pages only.

### Publish the service

Build the site and service from the same revision. For split hosting, set `DOCS_URL` for **both** builds. For one origin, omit `DOCS_URL`, build the combined target and pass `--build-arg DOCS_BUILD=dist` to Docker.

```sh
export SITE_URL=https://example.org
export DOCS_URL=https://docs.example.org
npm run site:build
npm run docs:build
npm run docs:check
npm run test:mcp

docker build -f site/mcp/Dockerfile -t kivri-docs:local .
docker run --rm --name kivri-docs --read-only --cap-drop=ALL \
  --security-opt=no-new-privileges:true --pids-limit=64 --memory=192m \
  -p 127.0.0.1:8787:8787 kivri-docs:local
```

Without Docker, run `npm run docs:mcp` for `dist-docs` or `npm run docs:mcp -- dist` for `dist`. The process binds to `127.0.0.1` by default. Reserve `DOCS_MCP_BIND=0.0.0.0` for isolated container networks. Keep the service separate from management, block outbound traffic and supply no secrets or writable volumes.

In Nginx place `limit_req_zone $binary_remote_addr zone=docs_mcp:10m rate=10r/s;` in the `http` block. Include [nginx-location.conf](mcp/nginx-location.conf) in the TLS server for the docs origin. Tune the per-IP limit for shared networks. Preserve Host, Origin and the MCP headers. Use a public address without a trailing slash after `/mcp`. Disable request body logging and avoid query strings. The device and management listeners need no changes.

Serve the certificate for the docs hostname and its intermediate chain. For a private CA, trust the root in each client and issue a separate server certificate. Keep TLS verification enabled.

Check discovery through the proxy. The following request returns `kivri-docs`, its version and public capabilities.

```sh
curl -fsS "$DOCS_URL/mcp" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"check","version":"1"}}}'
```

For the combined site use `$SITE_URL/mcp`. A GET returns 405. A foreign Origin, unexpected Host or Authorization header gives 403. Roll back the static build and service image together.

### Public data boundary

`src/public-docs.ts` converts guides to Markdown for static files and MCP. Review the conversion when introducing a new MDX component. `scripts/build-mcp.mjs` packages the three languages, canonical links, section IDs and original CLI help. The runtime reads `mcp-docs.json` once at startup.

Use `search_docs` with `lang` set to `en` (default), `ru` or `de`. Pass the returned slug to `read_doc`, for example `ru/sdk`. The service also exposes `get_cli_help` (topics `overview`, `deploy`, `bundle`, `console`, `push`, `module` and `all`) and published Markdown resources. It has no project reader, network fetcher, shell or OTA credentials. Keep queries free of private information.

The pinned [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) handles [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) and [2025 initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). This listener accepts one POST per message, up to 16 KiB, without persistent sessions. `npm run test:mcp` checks both revisions. `npm run test:browser` covers the client chooser and fallback.

## Languages

The unprefixed site is English. Russian and German use `/ru/` and `/de/`. The combined site serves Russian docs at `/ru/docs/` and the separate documentation host serves them at `/ru/`. For a split deployment, forward both localized prefixes as well as `/docs/`. For example, `/de/docs/sdk/` maps to `https://docs.example.org/de/sdk/`. Hosts supporting localized error pages can serve `/ru/404/index.html` and `/de/404/index.html` for their respective prefixes.

The language selector stores only the language code in `kivri.locale`. The site root uses that preference or the first supported browser language. Translated paths open directly. Changing the website language loads the corresponding page. The explorer does not store drafts.

Edit each guide in `src/content/docs/docs/`, `src/content/docs/ru/docs/` and `src/content/docs/de/docs/`. Register navigation in `astro.config.mjs`. Prefix links by language, e.g. `/ru/docs/sdk/`. The standalone build removes the `docs/` segment. Reuse English section IDs in translated headings, e.g. `## Выбор времени [#delivery-timing]`. The build removes these markers from visible text. Keep code blocks identical across languages.

Landing and explorer labels live in `src/i18n/`. Add endpoints in `src/api.mjs` and translate their summaries in `src/i18n/explorer.ts`. All locales use the same routes, examples and OpenAPI download.

Use `npm run docs:check` after both builds to verify internal links and Pagefind. With Playwright installed, run `node site/scripts/browser-check.cjs` to exercise the search, API form, validation and narrow layouts in both builds. Set `PLAYWRIGHT_CHANNEL=chrome` to use an installed Chrome browser.

## Recording E2E cases

Add a row with a stable ID, steps and expected result to [End-to-end tests](../infra/qa/e2e.md). Tag each new top-level test with `// E2E ABC-01` on the preceding line. In a long flow, put further IDs above the relevant steps. `npm run docs:check` compares the catalog and test markers in CI.

For mobile, infrastructure and manual checks use [Release checks](../infra/qa/field-checks.md). After a run, record the date, scope, environment, outcomes, fixes and any skipped checks in the E2E run history. Do not publish tokens, internal hostnames, raw device identifiers or customer data.
