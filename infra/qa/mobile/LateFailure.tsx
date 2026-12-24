// Copied only into the disposable v2 of demo:project --after-ready.
// Keep the update controls outside the error boundary so a signed fix can arrive.
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Client } from './src/appConfig';
import type { Copy, Language } from './src/strings';
import { Timer } from './src/Timer';

const copy = {
  en: [
    'Timer stopped',
    'v2 failed after ready(). Restarting keeps v2. Send a signed rollback from Console.',
  ],
  ru: [
    'Таймер остановился',
    'Сбой v2 после ready(). Перезапуск сохранит v2. Выполните подписанный откат в Console.',
  ],
  de: [
    'Timer angehalten',
    'Fehler in v2 nach ready(). Ein Neustart behält v2. Starte ein signiertes Rollback in der Console.',
  ],
};

function Session({ confirmed, text }: { confirmed: boolean; text: Copy }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!confirmed) return;
    const timeout = setTimeout(() => setFailed(true), 15000);
    return () => clearTimeout(timeout);
  }, [confirmed]);

  if (failed) throw new Error('Deliberate timer failure after ready');
  return <Timer text={text} />;
}

type Props = { client: Client | undefined; text: Copy; language: Language };

export class LateFailure extends React.Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    void this.props.client?.reportRuntimeFailure();
  }
  render() {
    const { client, text, language } = this.props;
    if (!this.state.failed)
      return <Session confirmed={client?.getConfirmedLabel() === 'v2'} text={text} />;

    const [title, body] = copy[language];
    return (
      <View style={styles.panel}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Text style={styles.body}>{body}</Text>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  panel: { padding: 26, borderRadius: 28, gap: 12, backgroundColor: '#842f19' },
  title: { fontSize: 28, fontWeight: '700', color: '#fff' },
  body: { fontSize: 16, lineHeight: 24, color: '#fff' },
});
