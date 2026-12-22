import { NativeModules, Platform } from 'react-native';
import { createNativeClient, type NativeConfig } from '@kivri/react-native-sdk/react';
import config from '../nowpush.config.json';

const platform = Platform.OS;
const profiles: NativeConfig = config;
export const profile =
  platform === 'ios' || platform === 'android' ? profiles[platform] : undefined;

export type Client = Awaited<ReturnType<typeof createNativeClient>>;

// The native host passes an app-local UUID. Never use a hardware ID or an account token.
let startup: ReturnType<typeof createNativeClient> | undefined;
export function startClient(installationId?: string) {
  startup ??= createNativeClient(profiles, {
    platform,
    debug: __DEV__,
    module: NativeModules.NowPush,
    installationId: () => {
      if (!installationId) throw new Error('Missing native installation ID');
      return installationId;
    },
  });
  return startup;
}
