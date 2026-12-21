// Named destinations are managed by the host. Never expose their URLs or credentials to clients.
const { secretConflicts } = require('./environment');

function alertDestinations(env, production = false) {
  if (!env.ALERT_DESTINATIONS) return [];
  try {
    const input = JSON.parse(env.ALERT_DESTINATIONS);
    if (!Array.isArray(input) || input.length > 12) throw Error();
    const names = new Set(['webhook', 'sentry', 'filters', 'starts']);
    const secrets = {};
    const destinations = input.map(
      ({ name, type, app, deployment, url, secret, token, chatId }) => {
        if (
          typeof name !== 'string' ||
          !/^[a-z][a-z0-9_-]{0,39}$/.test(name) ||
          name in Object.prototype ||
          names.has(name) ||
          ![app, deployment].every(
            (value) =>
              typeof value === 'string' &&
              /^[\w .-]{1,100}$/.test(value) &&
              value.trim() === value,
          )
        )
          throw Error();
        names.add(name);
        if (type === 'telegram') {
          if (
            typeof token !== 'string' ||
            !/^\d+:[\w-]{25,}$/.test(token) ||
            typeof chatId !== 'string' ||
            !/^-?\d{1,20}$/.test(chatId) ||
            url
          )
            throw Error();
          url = 'https://api.telegram.org/bot' + token + '/sendMessage';
        } else if (!['slack', 'mattermost', 'webhook'].includes(type)) throw Error();
        const dest = new URL(url);
        const local =
          !production &&
          dest.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(dest.hostname);
        if ((!local && dest.protocol !== 'https:') || dest.username || dest.password || dest.hash)
          throw Error();
        if (type === 'webhook') {
          if (typeof secret !== 'string' || !/^[!-~]{32,}$/.test(secret)) throw Error();
          secrets['ALERT_' + name] = secret;
        }
        return { name, type, app, deployment, url: dest.href, secret, chatId };
      },
    );
    const keys = Object.keys(secrets);
    if (
      keys.length &&
      secretConflicts({ ...env, ...secrets }, [
        'BACKUP_ENCRYPTION_KEY',
        'POSTGRES_PASSWORD',
        'GRAFANA_ADMIN_PASSWORD',
        ...keys,
      ]).length
    )
      throw Error();
    return destinations;
  } catch {
    throw Error('Check ALERT_DESTINATIONS names, scope, HTTPS URLs and separate credentials');
  }
}
module.exports = { alertDestinations };
