import { startClient } from '../src/appConfig';

test('Debug skips OTA without requesting an installation ID or a native bridge', async () => {
  await expect(startClient()).resolves.toBeNull();
  expect(startClient()).toBe(startClient());
});
