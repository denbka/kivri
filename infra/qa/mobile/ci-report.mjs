// Expose the failing test location to contributors without copying command
// output, paths under HOME, HTTP responses or generated access keys to a check.
export default async function* report(source) {
  for await (const event of source) {
    if (event.type !== 'test:fail') continue;
    const failure = event.data.details.error;
    const error = failure.cause ?? failure;
    const frames = [...(error.stack ?? '').matchAll(/init\.test\.mjs:(\d+):\d+/g)];
    const lines = [...new Set(frames.map((match) => match[1]))];
    const location = lines.at(-1) ?? event.data.line;
    const evidence = [error.message, error.stdout, error.stderr].join('\n');
    const symptoms = evidence.match(
      /ENOTCACHED|EACCES|EEXIST|ECONN\w+|ENOENT|ETIMEDOUT|EADDRINUSE|ERR_ASSERTION|TypeError|SyntaxError|TimeoutError|[Tt]imeout|npm could not install|Prisma setup failed|Local Metro build failed|[Ff]ingerprint|[Rr]untime|[Ss]ignature|[Ll]ocal [a-z]+ failed|[Ll]ocal port|[Ss]taging|[Ss]hutting down|[Ss]ymlink|[Nn]ot found|[Pp]rofile|[Pp]ermission denied|[Ii]nvalid JSON|[Pp]ublic key|[Ll]ocal [Cc]onsole|[Dd]eployment|[Mm]issing|[Ff]ile changed|[Aa]utolink|[Uu]nauthorized|[Cc]ompatibility|[Ss]erver|[Rr]elease|[Aa]ndroid|[Ii][Oo][Ss]/g,
    );
    const clues = [...new Set(symptoms)].join(', ') || 'See the job log';
    yield `::error file=infra/qa/mobile/init.test.mjs,line=${location}::Packaged CLI test failed at lines ${lines.join(', ')}. ${clues}\n`;
  }
}
