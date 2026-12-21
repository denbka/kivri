import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import session from './session.json';
import type { Copy } from './strings';

const duration = session.minutes * 60;
const backgroundColor = ['#2C43CE', '#006451', '#943D23'][session.edition % 3];
const pad = (n: number) => String(n).padStart(2, '0');

export function Timer({ text }: { text: Copy }) {
  const [seconds, setSeconds] = useState(duration);
  const [end, setEnd] = useState<number | null>(null);

  // Recalculate from the deadline after backgrounding instead of counting ticks.
  useEffect(() => {
    if (end === null) return;
    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) setEnd(null);
    }, 250);
    return () => clearInterval(interval);
  }, [end]);

  function toggle() {
    if (!seconds) setSeconds(duration);
    setEnd(end === null ? Date.now() + (seconds || duration) * 1000 : null);
  }

  function reset() {
    setEnd(null);
    setSeconds(duration);
  }

  return (
    <View style={[s.face, { backgroundColor }]}>
      <View pointerEvents="none" style={s.orbit}>
        {[0, 1, 2, 3, 4].map((i) => (
          <View key={i} style={[s.ring, { left: i * 18, top: i * 18 }]} />
        ))}
      </View>
      <Text style={s.label}>{seconds ? text.focus : text.done}</Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={s.time}>
        {pad(Math.floor(seconds / 60))}:{pad(seconds % 60)}
      </Text>
      <View style={s.track}>
        <View style={[s.elapsed, { width: `${(seconds / duration) * 100}%` }]} />
      </View>
      <View style={s.controls}>
        <Pressable
          accessibilityRole="button"
          onPress={toggle}
          style={({ pressed }) => [s.toggle, pressed && s.pressed]}
        >
          <Text style={s.action}>{end === null ? text.start : text.pause}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={reset}
          style={({ pressed }) => [s.reset, pressed && s.pressed]}
        >
          <Text style={[s.action, s.white]}>{text.reset}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  face: { borderRadius: 28, padding: 26, overflow: 'hidden' },
  orbit: { position: 'absolute', top: -225, right: -100, width: 320, height: 320 },
  ring: {
    position: 'absolute',
    width: 320,
    height: 320,
    borderRadius: 160,
    borderWidth: 1.5,
    borderColor: '#ffffff35',
  },
  label: { fontSize: 18, fontWeight: '600', color: '#ffffff' },
  time: {
    color: '#fff',
    fontSize: 96,
    fontWeight: '600',
    letterSpacing: -4,
    fontVariant: ['tabular-nums'],
    marginVertical: 20,
  },
  track: { height: 4, backgroundColor: '#ffffff35', borderRadius: 2 },
  elapsed: { height: 4, backgroundColor: '#ceff86', borderRadius: 2 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 32 },
  toggle: {
    backgroundColor: '#ceff86',
    borderRadius: 30,
    flexGrow: 1,
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  reset: {
    borderRadius: 30,
    borderWidth: 1,
    borderColor: '#ffffff88',
    paddingHorizontal: 20,
    minHeight: 52,
    justifyContent: 'center',
  },
  action: { color: '#16231e', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  white: { color: '#fff' },
  pressed: { opacity: 0.72 },
});
