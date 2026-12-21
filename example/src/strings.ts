export const strings = {
  en: {
    focus: 'Focus timer',
    done: 'Session complete',
    start: 'Start',
    pause: 'Pause',
    reset: 'Reset',
    updates: 'App updates',
    bundled: 'Built in',
    revision: 'Sample',
    debug: 'Debug uses Metro. Open a Release build to test updates.',
    disabled: 'No profile for this platform. Run npm run demo:example from the repository root.',
    setup: 'Could not start the SDK. Check the profile with doctor and rebuild the app.',
    checking: 'Checking for signed updates…',
    ready: 'Ready to check for updates.',
    current: 'You’re up to date.',
    staged: 'Verified. Close the app completely and reopen it to apply the update.',
    failed: 'Could not verify or download the update. Check your connection and server.',
    received: 'Downloaded',
    saved: 'From cache',
    check: 'Check for updates',
    retry: 'Try again',
  },
  ru: {
    focus: 'Время для фокуса',
    done: 'Сессия завершена',
    start: 'Старт',
    pause: 'Пауза',
    reset: 'Сбросить',
    updates: 'Обновления',
    bundled: 'Встроено',
    revision: 'Пример',
    debug: 'В Debug работает Metro. Для проверки обновлений откройте сборку Release.',
    disabled: 'Для этой платформы нет профиля. Запустите npm run demo:example из корня проекта.',
    setup: 'SDK не запустился. Проверьте профиль командой doctor и пересоберите приложение.',
    checking: 'Проверяем подписанные обновления…',
    ready: 'Можно проверить обновления.',
    current: 'У вас актуальная версия.',
    staged: 'Подпись проверена. Полностью закройте и снова откройте приложение для установки.',
    failed: 'Не удалось скачать или проверить обновление. Проверьте подключение и сервер.',
    received: 'Загружено',
    saved: 'Из кеша',
    check: 'Проверить обновления',
    retry: 'Повторить',
  },
  de: {
    focus: 'Fokuszeit',
    done: 'Sitzung beendet',
    start: 'Start',
    pause: 'Pause',
    reset: 'Zurücksetzen',
    updates: 'App-Updates',
    bundled: 'Integriert',
    revision: 'Beispiel',
    debug: 'Debug verwendet Metro. Öffnen Sie zum Testen einen Release-Build.',
    disabled:
      'Kein Profil für diese Plattform. Starten Sie npm run demo:example im Projektverzeichnis.',
    setup:
      'SDK-Start fehlgeschlagen. Prüfen Sie das Profil mit doctor und bauen Sie die App neu.',
    checking: 'Suche nach signierten Updates…',
    ready: 'Bereit für die Update-Suche.',
    current: 'Die App ist aktuell.',
    staged: 'Signatur geprüft. Schließen Sie die App vollständig und öffnen Sie sie erneut.',
    failed: 'Download oder Prüfung fehlgeschlagen. Prüfen Sie die Verbindung und den Server.',
    received: 'Geladen',
    saved: 'Aus dem Cache',
    check: 'Nach Updates suchen',
    retry: 'Erneut versuchen',
  },
};

export type Language = keyof typeof strings;
export type Copy = typeof strings.en;

export function systemLanguage(): Language {
  const language = Intl.DateTimeFormat().resolvedOptions().locale.split('-')[0];
  return language === 'ru' || language === 'de' ? language : 'en';
}
