import { readFileSync } from 'node:fs';
import { dependencies } from '../package.json';
import profiles from '../nowpush.config.json';

test('the sample installs its own SDK from the checkout', () => {
  expect(dependencies['@kivri/react-native-sdk']).toBe('file:../sdk');
});

test.each([
  [
    'ios',
    'ios/CodePushExample.xcodeproj/project.pbxproj',
    /MARKETING_VERSION = ([^;]+);/g,
    'ios/CodePushExample/AppDelegate.swift',
    'NowPush.bundleURL',
    'NowPush.prepareBundleURL',
    'nil',
  ],
  [
    'android',
    'android/app/build.gradle',
    /versionName "([^"]+)"/g,
    'android/app/src/main/java/com/codepushexample/MainApplication.kt',
    'NowPush.bundlePath',
    'NowPushReactHost.create',
    'null',
  ],
])(
  '%s native loader and binary version match the profile',
  (platform, file, pattern, host, loader, prepared, disabled) => {
    const profile = profiles[platform];
    const versions = Array.from(
      readFileSync(file, 'utf8').matchAll(pattern),
      (match) => match[1],
    );
    expect(new Set(versions)).toEqual(new Set([profile?.appVersion ?? '1.0.0']));
    const source = readFileSync(host, 'utf8');
    expect(source).toContain(profile?.delivery ? prepared : loader);
    expect(source).toContain(
      'nowPushRuntime: String? = ' + (profile ? JSON.stringify(profile.runtime) : disabled),
    );
  },
);
