import { createSandbox } from '../../scripts/sandbox.mjs';
export { deviceStore } from '../../scripts/sandbox.mjs';

export async function isolated(t, options) {
  const sandbox = await createSandbox(options);
  t.after(sandbox.close);
  return sandbox;
}
