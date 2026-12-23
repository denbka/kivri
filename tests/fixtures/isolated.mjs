import { createSandbox } from '../../src/sandbox.mjs';
export { deviceStore } from '../../src/sandbox.mjs';

export async function isolated(t, options) {
  const sandbox = await createSandbox(options);
  t.after(sandbox.close);
  return sandbox;
}
