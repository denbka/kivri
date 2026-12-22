import { Buffer } from 'node:buffer';

const name = 'kivri-docs';

// Only trusted build configuration can enter a shell command or editor link.
// Never derive an installer from a request, query parameter or browser host.
export function agentEndpoint(origin) {
  const base = new URL(origin);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  if (
    (base.protocol !== 'https:' && !(local && base.protocol === 'http:')) ||
    base.href !== base.origin + '/' ||
    (!local && !/^[a-z0-9.-]+$/.test(base.hostname))
  )
    throw Error('Docs MCP requires an HTTPS origin or an HTTP loopback origin');
  return base.origin + '/mcp';
}

export function agentOptions(origin, labels = {}) {
  const url = agentEndpoint(origin);
  // Brackets in the IPv6 loopback address are glob characters in some shells.
  const target = url.includes('[') ? "'" + url + "'" : url;
  const http = { type: 'http', url };
  const cursor = Buffer.from(JSON.stringify({ url })).toString('base64');

  return [
    {
      id: 'codex',
      label: 'Codex',
      hint: labels.codex,
      title: labels.terminal ?? 'Terminal',
      value: 'codex mcp add ' + name + ' --url ' + target,
    },
    {
      id: 'claude',
      label: 'Claude Code',
      hint: labels.claude,
      title: labels.terminal ?? 'Terminal',
      value: 'claude mcp add --transport http --scope local ' + name + ' ' + target,
    },
    {
      id: 'cursor',
      label: 'Cursor',
      hint: labels.editor,
      title: '.cursor/mcp.json',
      href:
        'cursor://anysphere.cursor-deeplink/mcp/install?name=' +
        name +
        '&config=' +
        encodeURIComponent(cursor),
      value: JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2),
    },
    {
      id: 'vscode',
      label: 'VS Code',
      hint: labels.editor,
      title: '.vscode/mcp.json',
      href: 'vscode:mcp/install?' + encodeURIComponent(JSON.stringify({ name, ...http })),
      value: JSON.stringify({ servers: { [name]: http } }, null, 2),
    },
    {
      id: 'other',
      label: labels.other ?? 'Other',
      hint: labels.otherHint,
      title: 'Streamable HTTP',
      value: url,
    },
  ];
}
