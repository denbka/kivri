import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { template } from './prepare.mjs';

// Start without the sample's manual SDK wiring, network exception or UUID.
export function stockApp(dir) {
  template(dir, false);
  function edit(name, transform) {
    const file = join(dir, name);
    writeFileSync(file, transform(readFileSync(file, 'utf8')));
  }
  edit('ios/CodePushExample/AppDelegate.swift', (text) =>
    text
      .replace(/import NowPush[\s\S]*?\/\/ now-codepush\n/, '')
      .replace(/  private func initialProperties[\s\S]*?  func application/, '  func application')
      .replace('      initialProperties: initialProperties(),\n', '')
      .replace(/nowPushRuntime\.flatMap .*? \?\? /, ''),
  );
  const base = 'android/app/src/main/';
  const pkg = base + 'java/com/codepushexample/';
  edit(pkg + 'MainApplication.kt', (text) =>
    text
      .replace(/import dev.nowpush.NowPush[\s\S]*?\/\/ now-codepush\n/, '')
      .replace(/ +jsBundleFilePath = .*\n/, ''),
  );
  edit(pkg + 'MainActivity.kt', (text) =>
    text
      .replace('import android.os.Bundle\n', '')
      .replace('import java.util.UUID\n', '')
      .replace(
        /object : DefaultReactActivityDelegate[\s\S]*/,
        'DefaultReactActivityDelegate(this, mainComponentName)\n}\n',
      ),
  );
  edit(base + 'AndroidManifest.xml', (text) =>
    text.replace(/\s+android:networkSecurityConfig="[^"]+"/, ''),
  );
  rmSync(join(dir, base, 'res/xml/network_security_config.xml'));
  edit(
    'App.tsx',
    () => `import React from 'react';
import { Text, View } from 'react-native';

export default function App() {
  return (
    <View style={{flex:1,alignItems:'center',justifyContent:'center'}}>
      <Text>Local bundle</Text>
    </View>
  );
}
`,
  );
}
