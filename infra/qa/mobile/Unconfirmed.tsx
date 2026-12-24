// Only copied into the disposable timer for the failed-launch drill.
// Open the real SDK journal, but leave the trial unconfirmed.
import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { useLaunch } from '@kivri/react-native-sdk/react';
import { startClient, type Client } from './src/appConfig';

export default function App({ installationId }: { installationId?: string }) {
  const [client, setClient] = useState<Client>();
  useEffect(() => {
    void startClient(installationId).then(setClient);
  }, [installationId]);
  const opened = useLaunch(client, AppState);
  if (!opened) return null;
  return (
    <View style={s.screen}>
      <Text style={s.label}>Timer / Staging / v2</Text>
      <Text style={s.title}>Timer failed to open</Text>
      <Text style={s.copy}>
        This test bundle skips ready(). Reopen the app to restore the last working timer.
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', backgroundColor: '#fff7f4', padding: 32, gap: 18 },
  label: { fontSize: 16, color: '#993b25', fontWeight: '600' },
  title: { fontSize: 36, lineHeight: 40, fontWeight: '700', color: '#36140c' },
  copy: { fontSize: 18, lineHeight: 26, color: '#6e3224' },
});
