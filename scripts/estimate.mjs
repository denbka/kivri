// Accept only a small, explicit JSON profile. Never inspect a .env file.
import { estimate } from '../site/src/estimate.mjs';

let result;
try {
  const buffers = [];
  let size = 0;
  if (process.argv.length !== 2 || process.stdin.isTTY) throw Error();
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 16384) throw Error();
    buffers.push(chunk);
  }
  result = estimate(JSON.parse(Buffer.concat(buffers).toString('utf8')));
} catch {
  result = { error: 'profile' };
}
if (result.error) process.exitCode = 1;
console.log(JSON.stringify(result));
