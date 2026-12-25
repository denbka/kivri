import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { createCatalog } from './catalog.mjs';

export const bodyLimit = 16 * 1024;
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const text = (value) => ({ type: 'text', text: value });
const answer = (message, data) => ({ content: [text(message)], structuredContent: data });

const searchInput = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe('Topic, CLI command or option, without credentials or personal data.'),
  lang: z.enum(['en', 'ru', 'de']).optional().describe('Result language. Defaults to English.'),
  limit: z.number().int().min(1).max(8).optional(),
});

const readInput = z.strictObject({
  slug: z
    .string()
    .max(80)
    .regex(/^(?:(?:ru|de)\/)?[a-z][a-z0-9-]*$/)
    .describe('Guide slug from search_docs, for example sdk, ru/sdk or de/sdk.'),
  section: z.string().min(1).max(180).optional().describe('Section ID, without the # character.'),
  offset: z.number().int().min(0).max(1000000).optional(),
});

const helpInput = z.strictObject({
  topic: z
    .enum([
      'overview',
      'deploy',
      'bundle',
      'console',
      'connect',
      'baseline',
      'check',
      'status',
      'trace',
      'push',
      'module',
      'all',
    ])
    .optional(),
});

function createServer(catalog) {
  const { version, pages, help } = catalog;
  const server = new McpServer(
    { name: 'kivri-docs', title: 'Kivri Docs', version },
    {
      maxToolInputElements: 12,
      logger: {},
      instructions:
        'Search the official Kivri guides. Read the relevant section before suggesting commands. Cite its URL. Keep secrets and project data out of search queries. These tools only read public documentation.',
    },
  );

  server.registerTool(
    'search_docs',
    {
      title: 'Search Kivri docs',
      description:
        'Find guide sections for React Native OTA, CLI commands, modules, flags and deployment. Use short terms. Choose en, ru or de with lang. Pass a result slug and section to read_doc.',
      annotations,
      inputSchema: searchInput,
    },
    ({ query, limit = 5, lang }) => {
      const results = catalog.search(query, limit, lang);
      const summary = results.map((item) =>
        [
          item.title + ' — ' + item.heading,
          'slug=' + item.slug + (item.section ? ' section=' + item.section : ''),
          item.url,
          item.excerpt,
        ].join('\n'),
      );
      return answer(
        summary.join('\n\n') || 'No results. Try a shorter query or list the resources.',
        { version, results },
      );
    },
  );

  server.registerTool(
    'read_doc',
    {
      title: 'Read an official guide',
      description:
        'Read Markdown from a published guide or an exact section. Use the slug and optional section ID from search_docs. Continue long guides with nextOffset.',
      annotations,
      inputSchema: readInput,
    },
    ({ slug, section, offset = 0 }) => {
      const result = catalog.read(slug, section, offset);
      if (!result)
        return {
          isError: true,
          content: [
            text(
              'Unknown guide, section or offset. Use search_docs to find the exact slug and section.',
            ),
          ],
        };
      const next = result.nextOffset ? '\n\nContinue with offset=' + result.nextOffset : '';
      return answer(result.url + '\n\n' + result.markdown + next, result);
    },
  );

  server.registerTool(
    'get_cli_help',
    {
      title: 'Read Kivri CLI help',
      description:
        'Read the packaged CLI help. Use "deploy" for app updates, "bundle" for history, "console" for local Staging, "baseline" and "check" for compatibility, "status" for launch reports or "all" for every command. This tool cannot run commands or inspect projects.',
      annotations,
      inputSchema: helpInput,
    },
    ({ topic = 'overview' }) => {
      const url = pages.get(topic === 'module' ? 'module-release' : 'cli').url;
      return answer('kivri ' + version + '\n' + url + '\n\n' + help[topic], {
        version,
        topic,
        url,
        help: help[topic],
      });
    },
  );

  for (const page of pages.values()) {
    const { slug, url, title, description } = page;
    const mimeType = 'text/markdown';
    server.registerResource(slug, url, { title, description, mimeType }, () => ({
      contents: [{ uri: url, mimeType, text: page.text }],
    }));
  }
  return server;
}

// Reuse the immutable index, never a connection or a client's capabilities.
export function createDocsService(snapshot) {
  const catalog = createCatalog(snapshot);
  return createMcpHandler(() => createServer(catalog), {
    legacy: 'stateless',
    logger: {},
    maxSubscriptions: 0,
    maxRequestBodySize: bodyLimit,
  });
}
