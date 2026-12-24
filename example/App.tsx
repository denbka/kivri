import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useLaunch, useOTA } from '@kivri/react-native-sdk/react';
import { profile, startClient, type Client } from './src/appConfig';
import { strings, systemLanguage, type Language } from './src/strings';
import { Timer } from './src/Timer';
import session from './src/session.json';

type Props = { installationId?: string };

function observeVisibility(notify: () => void) {
  const listener = AppState.addEventListener('change', notify);
  return () => listener.remove();
}

function isVisible() {
  return AppState.currentState === 'active';
}

export default function App({ installationId }: Props) {
  const [client, setClient] = useState<Client>();
  const [failed, setFailed] = useState(false);
  const visible = useSyncExternalStore(observeVisibility, isVisible);
  const [laidOut, setLaidOut] = useState(false);
  const [language, setLanguage] = useState(systemLanguage);
  const text = strings[language];

  useEffect(() => {
    void startClient(installationId).then(setClient, () => {
      setFailed(true);
      setClient(null);
    });
  }, [installationId]);

  const opened = useLaunch(client, AppState);
  // Only a usable, foreground screen can confirm a trial. The local timer needs no network.
  const updates = useOTA(client, opened && visible && laidOut, AppState);
  if (!opened) return null;

  const result = 'result' in updates ? updates.result : null;
  const running = client?.getConfirmedLabel();
  const staged = result?.status === 'staged' || result?.status === 'pending';
  const checking = updates.status === 'checking' || updates.status === 'idle';

  function status() {
    if (failed) return text.setup;
    if (!client) return __DEV__ ? text.debug : text.disabled;
    if (updates.status === 'error') return text.failed;
    if (staged) return result.label + ' · ' + text.staged;
    if (checking) return text.checking;
    if (updates.status === 'current') return text.current;
    return running ? text.confirmed : text.ready;
  }

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={s.page}>
        <ScrollView contentContainerStyle={s.body}>
          <View style={s.row}>
            <Text accessibilityRole="header" style={s.title}>
              Kivri
            </Text>
            <View style={s.languages}>
              {(['en', 'ru', 'de'] as Language[]).map((lang) => (
                <Pressable
                  key={lang}
                  accessibilityRole="button"
                  accessibilityState={{ selected: language === lang }}
                  onPress={() => setLanguage(lang)}
                  style={s.language}
                >
                  <Text style={[s.locale, language === lang && s.selected]}>
                    {lang.toUpperCase()}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
          <View testID="timer" onLayout={() => setLaidOut(true)}>
            <Timer text={text} />
          </View>
          <View style={s.panel}>
            <View style={s.row}>
              <Text accessibilityRole="header" style={s.heading}>
                {text.updates}
              </Text>
              <Text style={s.tag}>
                {running ??
                  (session.edition ? text.revision + ' ' + session.edition : text.bundled)}
              </Text>
            </View>
            <Text
              accessibilityLiveRegion="polite"
              style={[s.status, (failed || updates.status === 'error') && s.error]}
            >
              {status()}
            </Text>
            {result?.status === 'staged' && (
              <View style={s.row}>
                <View>
                  <Text style={s.detail}>{text.received}</Text>
                  <Text style={s.bytes}>{result.bytes.toLocaleString(language)} B</Text>
                </View>
                <View>
                  <Text style={s.detail}>{text.saved}</Text>
                  <Text style={s.bytes}>{result.saved.toLocaleString(language)} B</Text>
                </View>
              </View>
            )}
            {client && !staged && (
              <Pressable
                accessibilityRole="button"
                disabled={checking}
                onPress={updates.sync}
                style={({ pressed }) => [s.sync, (pressed || checking) && s.dim]}
              >
                <Text style={s.button}>
                  {updates.status === 'error' ? text.retry : text.check}
                </Text>
              </Pressable>
            )}
          </View>
          <Text style={s.footer}>
            {Platform.OS === 'ios' ? 'iOS' : 'Android'} · {__DEV__ ? 'Debug' : 'Release'}
            {profile &&
              ` · ${profile.appVersion}\n${profile.app} / ${profile.deployment} · ${profile.runtime}`}
          </Text>
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f4f5f7' },
  body: { padding: 20, gap: 20, width: '100%', maxWidth: 560, alignSelf: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  title: { color: '#171a22', fontWeight: '800', letterSpacing: -0.8, fontSize: 22 },
  languages: { flexDirection: 'row' },
  language: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  locale: { color: '#575f71', fontSize: 13, fontWeight: '600' },
  selected: { color: '#2137bb', textDecorationLine: 'underline', fontWeight: '800' },
  panel: { padding: 22, borderRadius: 24, gap: 14, backgroundColor: '#fff' },
  heading: { color: '#151923', fontWeight: '700', fontSize: 20, letterSpacing: -0.4 },
  tag: {
    color: '#31416a',
    fontWeight: '600',
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: '#edf0fa',
    borderRadius: 14,
    overflow: 'hidden',
  },
  status: { color: '#424b5f', fontSize: 16, lineHeight: 23 },
  detail: { color: '#40485c', fontSize: 14, lineHeight: 20 },
  bytes: { color: '#151923', fontSize: 16, fontWeight: '600', lineHeight: 24 },
  error: { color: '#a8321e' },
  sync: { backgroundColor: '#191d27', padding: 16, borderRadius: 28 },
  button: { color: '#fff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  dim: { opacity: 0.62 },
  footer: { color: '#555d71', fontSize: 13, lineHeight: 20, textAlign: 'center' },
});
