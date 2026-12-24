import React from 'react';
import { AppState, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { startClient, type Client } from '../src/appConfig';
import { strings } from '../src/strings';
import App from '../App';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../src/appConfig', () => ({ startClient: jest.fn() }));

let screen: ReactTestRenderer;
const words = strings.en;
const content = () =>
  screen.root
    .findAllByType(Text)
    .map((node) => React.Children.toArray(node.props.children).join(''))
    .join(' ');
const start = jest.mocked(startClient);

async function render() {
  await act(async () => {
    screen = create(<App installationId="private-installation" />);
  });
  await press('EN');
}

async function press(label: string) {
  const button = screen.root
    .findAll(
      (node) =>
        node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function',
    )
    .find((node) => node.findByType(Text).props.children === label);
  expect(button).toBeDefined();
  await act(async () => {
    button?.props.onPress();
  });
}

async function layout() {
  await act(async () => screen.root.findByProps({ testID: 'timer' }).props.onLayout());
}

function connected(label?: string) {
  const ready = jest.fn().mockResolvedValue(undefined);
  const sync = jest.fn().mockResolvedValue({ status: 'current' });
  start.mockResolvedValue({ ready, sync, getConfirmedLabel: () => label } as unknown as Client);
  return { ready, sync };
}

beforeEach(() => {
  AppState.currentState = 'active';
  start.mockReset();
});

afterEach(() => {
  act(() => screen?.unmount());
  jest.useRealTimers();
});

test('the offline timer starts, pauses and resets without an OTA profile', async () => {
  jest.useFakeTimers();
  start.mockResolvedValue(null);
  await render();
  expect(content()).toContain(words.debug);
  expect(content()).not.toContain('private-installation');
  expect(content()).not.toContain(words.check);
  expect(content()).toContain('25:00');
  await press(words.start);
  act(() => {
    jest.advanceTimersByTime(2000);
  });
  expect(content()).toContain('24:58');
  await press(words.pause);
  act(() => {
    jest.advanceTimersByTime(2000);
  });
  expect(content()).toContain('24:58');
  await press(words.reset);
  expect(content()).toContain('25:00');
  await press('RU');
  expect(content()).toContain(strings.ru.focus);
  await press('DE');
  expect(content()).toContain(strings.de.focus);
});

test('the real SDK hook confirms one usable launch and stages without replacing the running timer', async () => {
  const { ready, sync } = connected();
  await render();
  expect(ready).not.toHaveBeenCalled();
  await layout();
  expect(ready).toHaveBeenCalledTimes(1);
  expect(ready.mock.invocationCallOrder[0]).toBeLessThan(sync.mock.invocationCallOrder[0]);
  expect(content()).toContain(words.current);

  sync.mockResolvedValueOnce({ status: 'staged', label: 'v7', bytes: 240, saved: 2048 });
  await press(words.check);
  expect(content()).toContain('v7');
  expect(content()).toContain('240 B');
  expect(content()).toContain('2,048 B');
  expect(content()).toContain(words.staged);
  expect(content()).toContain('25:00');
  expect(ready).toHaveBeenCalledTimes(1);
  expect(start).toHaveBeenCalledWith('private-installation');
});

test('a pending download keeps the confirmed release label visible', async () => {
  const { sync } = connected('v6');
  sync.mockResolvedValueOnce({ status: 'pending', label: 'v7' });
  await render();
  await layout();
  expect(content()).toContain('v6');
  expect(content()).toContain('v7');
  expect(content()).not.toContain(words.bundled);
});

test('background rendering never confirms a trial', async () => {
  const { ready, sync } = connected();
  AppState.currentState = 'background';
  await render();
  await layout();
  expect(ready).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
});

test('a failed check can be retried without repeating ready or exposing the error payload', async () => {
  const { ready, sync } = connected();
  sync
    .mockRejectedValueOnce(new Error('private-detail'))
    .mockResolvedValueOnce({ status: 'pending', label: 'v4' });
  await render();
  await layout();
  expect(content()).toContain(words.failed);
  expect(content()).not.toContain('private-detail');
  await press(words.retry);
  expect(content()).toContain('v4');
  expect(content()).toContain(words.staged);
  expect(ready).toHaveBeenCalledTimes(1);
});

test('a missing native bridge leaves the built-in timer usable', async () => {
  start.mockRejectedValue(new Error('private-detail'));
  await render();
  expect(content()).toContain(words.setup);
  expect(content()).not.toContain('private-detail');
  await press(words.start);
  expect(content()).toContain(words.pause);
});
