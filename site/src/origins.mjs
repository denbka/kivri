import { agentEndpoint } from './agent-config.mjs';

// Build-time values only. These URLs also appear in copyable shell commands.
const origin = (value) => new URL(agentEndpoint(value)).origin;
export const pagesUrl = new URL('https://denbka.github.io/rovi/');
export const sitePath = process.env.ROVI_PAGES === 'true' ? pagesUrl.pathname.slice(0, -1) : '';
export const standalone = process.env.DOCS_ONLY === 'true';
export const split = !standalone && Boolean(process.env.DOCS_URL);
export const landingOrigin = origin(process.env.SITE_URL || 'https://rovi.example');
export const docsOrigin =
  standalone || split
    ? origin(process.env.DOCS_URL || 'https://docs.rovi.example')
    : landingOrigin;
if ((standalone || split) && landingOrigin === docsOrigin)
  throw Error('Leave DOCS_URL empty to serve documentation at /docs/ on SITE_URL.');
export const site = standalone ? docsOrigin : landingOrigin;
