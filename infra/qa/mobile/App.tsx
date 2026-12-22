import React, { useEffect, useState } from 'react';
import { NativeModules, Platform, Text, View } from 'react-native';
import { createNativeClient, moduleScreen } from '@kivri/react-native-sdk/react';
import profiles from './nowpush.config.json';

// Hermes provides a monotonic clock without the browser DOM definitions.
declare const performance: { now(): number };

const Training = () => <Text style={{ fontSize: 24 }}>Training · built in</Text>;
const Progress = () => <Text style={{ fontSize: 24 }}>Progress · built in</Text>;
type Screens = { Training: React.ComponentType; Progress: React.ComponentType };
const builtIn = { Training, Progress };

// Disposable Release fixture. Use a random per-install ID in a real app.
export default function App() {
  const [screens, setScreens] = useState<Screens>(builtIn);
  const [status, setStatus] = useState('Starting');
  const [flag, setFlag] = useState('Waiting for signed settings');
  const [timing, setTiming] = useState('');
  const [transfer, setTransfer] = useState('');
  useEffect(() => {
    async function run() {
      const client = await createNativeClient(profiles, {
        platform: Platform.OS,
        module: NativeModules.NowPush,
        installationId: () => Platform.OS + '-simulator',
        debug: __DEV__,
      });
      if (!client) return;
      const host = client.modules({ react: React, 'react-native': { Text, View } });
      host.preload();
      setScreens({
        Training: moduleScreen(host, 'training', Training),
        Progress: moduleScreen(host, 'progress', Progress),
      });
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      await client.ready();
      setStatus('Checking');
      const started = performance.now();
      let previous = started;
      let gap = 0;
      const sample = () => {
        const now = performance.now();
        gap = Math.max(gap, now - previous);
        previous = now;
      };
      const timer = setInterval(sample, 16);
      const update = await client.sync().finally(() => {
        sample();
        clearInterval(timer);
      });
      setTiming(
        'Sync ' +
          Math.round(performance.now() - started) +
          ' ms · max tick ' +
          Math.round(gap) +
          ' ms',
      );
      setFlag(client.flag('trial') ? 'Signed flag on' : 'Flag off');
      if (update.status === 'staged')
        setTransfer(update.bytes + ' B received · ' + update.saved + ' B cached');
      setStatus(update.status + ('label' in update ? ' ' + update.label : ''));
      await client.flush();
    }
    run().catch((error) => setStatus('Held · ' + error.message));
  }, []);
  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        paddingHorizontal: 30,
        backgroundColor: '#edf3fa',
        gap: 15,
      }}
    >
      <Text style={{ fontSize: 15, color: '#486784' }}>
        NOW · {Platform.OS.toUpperCase()} / RELEASE
      </Text>
      <Text style={{ fontSize: 36, fontWeight: '700', color: '#11243c' }}>Learning</Text>
      <View style={{ padding: 18, gap: 12, borderRadius: 18, backgroundColor: 'white' }}>
        <screens.Training />
        <screens.Progress />
      </View>
      <Text style={{ fontSize: 18, color: '#166244' }}>{flag}</Text>
      <Text style={{ fontSize: 18, color: '#20354f' }}>{status}</Text>
      <Text style={{ fontSize: 13, color: '#395375' }}>{transfer}</Text>
      <Text style={{ fontSize: 13, color: '#395375' }}>{timing}</Text>
    </View>
  );
}
