import assert from 'node:assert/strict';

// Keep cross-language searches useful even when the caller requests English results.
const aliases = new Map([
  ['rollback', /^(откат|откатить|вернуть|zurücksetzen|zurückrollen)$/u],
  ['selective', /^(выборочный|отдельный|einzelnes|selektiv)$/u],
  ['module', /^(модул\p{L}*|modul\p{L}*)$/u],
  ['flag', /^(флаг\p{L}*|flags|featureflags)$/u],
  ['release', /^(релиз\p{L}*|выпуск\p{L}*|releases|releasing|veröffentlichung)$/u],
  ['sign', /^(подпис\p{L}*|подпись|signatur\p{L}*|signieren|signed|signing)$/u],
  ['key', /^(ключ\p{L}*|schlüssel|keys)$/u],
  ['rollout', /^(раскат\p{L}*|ausrollen)$/u],
  ['install', /^(установ\p{L}*|подключ\p{L}*|installieren|installation|setup)$/u],
  ['migration', /^(перейти|переход|миграци\p{L}*|migrate|adopt|umstieg|wechseln)$/u],
  ['config', /^(configuration|configure|настройк\p{L}*|конфиг\p{L}*|konfiguration)$/u],
  ['approval', /^(согласован\p{L}*|одобрен\p{L}*|freigabe|approve|approvals)$/u],
]);

const ignored = new Set(
  'a an how can i do the for in on to with is of как и в для на die das wie ich und ein'.split(
    ' ',
  ),
);
function terms(text) {
  const tokens =
    text
      .toLowerCase()
      .replace(/\bnow[- ]codepush\b/g, ' ')
      .replace(/feature[ -]flags?/g, 'flag')
      .replace(/roll[ -]back/g, 'rollback')
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const unique = new Set(tokens.filter((token) => !ignored.has(token)));
  return [...unique].map((token) => {
    for (const [word, match] of aliases) if (match.test(token)) return word;
    return token;
  });
}

function snippet(lines, query) {
  let best = '';
  let score = -1;
  for (const { line, words } of lines) {
    const hits = query.filter((term) => words.has(term)).length;
    if (hits > score) {
      best = line;
      score = hits;
    }
    if (hits === query.length) break;
  }
  return best.length > 280 ? best.slice(0, 279) + '…' : best;
}

// Common entry points that teams describe differently from the page title.
const topics = new Map([
  ['ai', 'docs mcp'],
  ['modules', 'migration microfrontends'],
  ['signed-ota', 'install ota'],
  ['quick-start', 'legacy codepush'],
  ['code-signing', 'configure signing'],
]);

function indexedSection(guide, section) {
  const name = guide.slug.split('/').at(-1);
  const title = new Set(terms(guide.title + ' ' + name));
  const heading = new Set(terms(section.title));
  const topic = !section.id && topics.get(name);
  if (topic) {
    for (const word of terms(topic)) heading.add(word);
  }

  const lines = section.text
    .split('\n')
    .filter(Boolean)
    .map((line) => ({
      line,
      words: new Set(terms(line)),
    }));
  const body = new Set();
  for (const { words } of lines) {
    for (const word of words) body.add(word);
  }

  const slug = terms(name).join(' ');
  return { guide, section, title, heading, body, lines, slug };
}

function search(index, query, limit) {
  const words = [...new Set(terms(query))].slice(0, 16);
  if (!words.length) {
    if (!/now[- ]codepush/i.test(query)) return [];
    words.push('ota');
  }
  const phrase = query.trim().toLowerCase();
  const normalized = words.join(' ');
  const ranked = [];
  for (const item of index) {
    const { guide, section, title, heading, body } = item;
    let score = 0;
    let matched = 0;
    for (const word of words) {
      const weight =
        (heading.has(word) ? 5 : 0) + (title.has(word) ? 3 : 0) + (body.has(word) ? 2 : 0);
      if (weight) matched++;
      score += weight;
    }
    if (!score) continue;
    if (!section.id && item.slug === normalized) score += 14;
    if (section.title.toLowerCase().includes(phrase)) score += 12;
    if (section.text.toLowerCase().includes(phrase)) score += 6;
    ranked.push({ item, score: (score * matched) / words.length });
  }
  ranked.sort((a, b) => b.score - a.score);
  const hits = [];
  for (const { item } of ranked) {
    const { guide, section, lines } = item;
    if (hits.filter((hit) => hit.slug === guide.slug).length >= 2) continue;
    hits.push({
      slug: guide.slug,
      title: guide.title,
      section: section.id || undefined,
      heading: section.title,
      url: link(guide, section),
      excerpt: snippet(lines, words),
    });
    if (hits.length === limit) break;
  }
  return hits;
}

function link(guide, section) {
  return section?.id ? guide.url + '#' + section.id : guide.url;
}

export function createCatalog(snapshot) {
  const { version, guides, help } = snapshot;
  assert(
    snapshot.format === 1 &&
      version &&
      guides.length &&
      help.overview &&
      help.deploy &&
      help.bundle &&
      help.console &&
      help.connect &&
      help.baseline &&
      help.check &&
      help.status &&
      help.trace &&
      help.module &&
      help.push &&
      help.all,
    'Build the docs before starting MCP',
  );
  const pages = new Map();
  const indexes = { en: [], ru: [], de: [] };
  const origin = new URL(guides[0].url).origin;
  for (const guide of guides) {
    assert(!pages.has(guide.slug) && new URL(guide.url).origin === origin);
    assert(guide.sections.length && !guide.sections.some((section) => !section.text));
    pages.set(guide.slug, { ...guide, text: guide.sections.map((s) => s.text).join('\n\n') });
    const lang = guide.slug.includes('/') ? guide.slug.split('/')[0] : 'en';
    for (const section of guide.sections) indexes[lang].push(indexedSection(guide, section));
  }

  assert(pages.has('cli') && pages.has('module-release'), 'Missing CLI reference pages');
  return {
    version,
    origin,
    pages,
    help,
    search: (query, limit, lang = 'en') => search(indexes[lang], query, limit),
    read(slug, id, offset) {
      const page = pages.get(slug);
      if (!page) return;
      const section = id && page.sections.find((s) => s.id === id);
      if (id && !section) return;
      const text = section ? section.text : page.text;
      if (offset >= text.length) return;
      const end = offset + 12000;
      return {
        version,
        url: link(page, section),
        title: section?.title ?? page.title,
        markdown: text.slice(offset, end),
        nextOffset: end < text.length ? end : undefined,
      };
    },
  };
}
