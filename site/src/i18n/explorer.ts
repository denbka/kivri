import type { Language } from './languages';

const en = {
  builder: 'Request builder',
  endpoint: 'Endpoint',
  example: 'Event example',
  body: 'JSON body',
  copy: 'Copy command',
  copied: 'Copied',
  manual: 'Select the command to copy',
  invalid: 'Enter valid JSON to generate a command.',
  examples: {
    moduleLoaded: 'Module loaded',
    moduleError: 'Module error',
    ready: 'Launch confirmed',
    waiting: 'Download pending',
    exhausted: 'Delivery failed after retry',
    exposure: 'Exposure',
    conversion: 'Conversion',
  },
  fields: {
    runtime: 'Runtime',
    name: 'Module ID',
    change: 'Change ID',
    version: 'Module version',
    before: 'Older than ID',
    after: 'Newer than ID',
    status: 'Status',
    requireReview: 'Require review',
    hash: 'Block or patch hash',
    id: 'Identity ID',
    app: 'App',
    deployment: 'Deployment',
    label: 'Release',
    target: 'Target deployment',
    limit: 'Entry limit',
    baseline: 'Baseline',
    days: 'Days',
    group: 'Group',
    page: 'Page',
    key: 'Setting key',
    revision: 'Revision',
    deploymentKey: 'Deployment key',
    appVersion: 'App version',
    blobId: 'Archive ID',
    projectId: 'Project ID',
    appId: 'App ID',
  },
};

const ru = {
  builder: 'Конструктор запросов',
  endpoint: 'Операция API',
  example: 'Пример события',
  body: 'Тело запроса в JSON',
  copy: 'Копировать команду',
  copied: 'Скопировано',
  manual: 'Выделите команду и скопируйте вручную',
  invalid: 'Для генерации команды введите корректный JSON.',
  examples: {
    moduleLoaded: 'Модуль загружен',
    moduleError: 'Ошибка модуля',
    ready: 'Запуск подтверждён',
    waiting: 'Ожидание загрузки',
    exhausted: 'Сбой после повторной загрузки',
    exposure: 'Показ варианта',
    conversion: 'Конверсия',
  },
  fields: {
    runtime: 'Runtime',
    name: 'ID модуля',
    change: 'ID заявки',
    version: 'Версия модуля',
    before: 'До записи с ID',
    after: 'После записи с ID',
    status: 'Статус',
    requireReview: 'Требовать согласования',
    hash: 'Хеш блока или патча',
    id: 'ID учётной записи',
    app: 'Приложение',
    deployment: 'Окружение',
    label: 'Релиз',
    target: 'Целевое окружение',
    limit: 'Лимит записей',
    baseline: 'Базовый релиз',
    days: 'Дни',
    group: 'Группа',
    page: 'Страница',
    key: 'Ключ настройки',
    revision: 'Ревизия',
    deploymentKey: 'Ключ окружения',
    appVersion: 'Версия приложения',
    blobId: 'ID архива',
    projectId: 'ID проекта',
    appId: 'ID приложения',
  },
} satisfies typeof en;

const de = {
  builder: 'Anfrage erstellen',
  endpoint: 'API-Endpunkt',
  example: 'Beispielereignis',
  body: 'JSON-Anfragetext',
  copy: 'Befehl kopieren',
  copied: 'Kopiert',
  manual: 'Befehl markieren und manuell kopieren',
  invalid: 'Geben Sie gültiges JSON ein, um den Befehl zu erzeugen.',
  examples: {
    moduleLoaded: 'Modul geladen',
    moduleError: 'Modulfehler',
    ready: 'Start bestätigt',
    waiting: 'Wartet auf Download',
    exhausted: 'Download erneut fehlgeschlagen',
    exposure: 'Variante angezeigt',
    conversion: 'Konversion',
  },
  fields: {
    runtime: 'Laufzeit',
    name: 'Modul-ID',
    change: 'Änderungs-ID',
    version: 'Modulversion',
    before: 'Älter als ID',
    after: 'Neuer als ID',
    status: 'Status',
    requireReview: 'Prüfung verlangen',
    hash: 'Hash des Blocks oder Patches',
    id: 'Identitäts-ID',
    app: 'App',
    deployment: 'Umgebung',
    label: 'Release',
    target: 'Zielumgebung',
    limit: 'Anzahl der Einträge',
    baseline: 'Vergleichsrelease',
    days: 'Tage',
    group: 'Gruppe',
    page: 'Seite',
    key: 'Einstellungsschlüssel',
    revision: 'Revision',
    deploymentKey: 'Umgebungsschlüssel',
    appVersion: 'App-Version',
    blobId: 'Archiv-ID',
    projectId: 'Projekt-ID',
    appId: 'App-ID',
  },
} satisfies typeof en;

export const explorer = { en, ru, de };
export type ExplorerLabels = typeof en;

// The English summaries come from OpenAPI. Match by name, never by display order.
const operations: Record<string, { ru: string; de: string }> = {
  'List module runtimes': { ru: 'Показать runtime модулей', de: 'Modullaufzeiten auflisten' },
  'Read versions and owners': {
    ru: 'Получить версии и команды',
    de: 'Versionen und Teams abrufen',
  },
  'Register a module policy': {
    ru: 'Настроить правила модулей',
    de: 'Modulrichtlinie einrichten',
  },
  'Check module versions': { ru: 'Проверить версии модулей', de: 'Modulversionen prüfen' },
  'Publish a signed module': {
    ru: 'Загрузить подписанный модуль',
    de: 'Signiertes Modul veröffentlichen',
  },
  'Fetch a signed artifact': {
    ru: 'Скачать подписанный артефакт',
    de: 'Signiertes Artefakt abrufen',
  },
  'Review as code owner': {
    ru: 'Проверить от лица команды',
    de: 'Als verantwortliches Team prüfen',
  },
  'Read settings review policy': {
    ru: 'Получить правила согласования настроек',
    de: 'Prüfrichtlinie für Einstellungen abrufen',
  },
  'Require settings review': {
    ru: 'Включить согласование настроек',
    de: 'Prüfung für Einstellungen verlangen',
  },
  'Inspect setting history': {
    ru: 'Показать историю настроек',
    de: 'Einstellungsverlauf anzeigen',
  },
  'Read a settings change': {
    ru: 'Открыть изменение настройки',
    de: 'Änderung einer Einstellung anzeigen',
  },
  'Review a settings change': {
    ru: 'Проверить изменение настройки',
    de: 'Änderung einer Einstellung prüfen',
  },
  'Restore a setting snapshot': {
    ru: 'Восстановить настройку из истории',
    de: 'Einstellung aus dem Verlauf wiederherstellen',
  },
  'Use the approved fallback': {
    ru: 'Включить согласованное резервное значение',
    de: 'Freigegebenen Ersatzwert anwenden',
  },
  'Resolve flags and updates': {
    ru: 'Получить флаги и обновления',
    de: 'Flags und Updates abrufen',
  },
  'Report launch or experiment event': {
    ru: 'Сообщить о запуске или событии эксперимента',
    de: 'Start oder Experimentereignis melden',
  },
  'Fetch a block or Hermes patch by hash': {
    ru: 'Скачать блок или патч Hermes по хешу',
    de: 'Block oder Hermes-Patch per Hash abrufen',
  },
  'Check enterprise sign-in availability': {
    ru: 'Проверить доступность корпоративного входа',
    de: 'Verfügbarkeit der Unternehmensanmeldung prüfen',
  },
  'Inspect identity and configuration key': {
    ru: 'Проверить учётную запись и ключ конфигурации',
    de: 'Identität und Konfigurationsschlüssel prüfen',
  },
  'List identities': {
    ru: 'Получить список учётных записей',
    de: 'Identitäten auflisten',
  },
  'Issue a personal key': {
    ru: 'Выпустить персональный ключ',
    de: 'Persönlichen Schlüssel ausstellen',
  },
  'Replace an access token': {
    ru: 'Заменить токен доступа',
    de: 'Zugriffstoken ersetzen',
  },
  'Revoke access': {
    ru: 'Отозвать доступ',
    de: 'Zugriff entziehen',
  },
  'Read the audit log': {
    ru: 'Открыть журнал аудита',
    de: 'Auditprotokoll abrufen',
  },
  'Check launches by runtime and binary version': {
    ru: 'Проверить запуски по runtime и версии приложения',
    de: 'Starts nach Runtime und App-Version prüfen',
  },
  'Project dashboard': { ru: 'Обзор проектов', de: 'Projektübersicht' },
  'Create a project': { ru: 'Создать проект', de: 'Projekt erstellen' },
  'Register initial signing keys': {
    ru: 'Зарегистрировать первые ключи подписи',
    de: 'Erste Signaturschlüssel registrieren',
  },
  'Rename a project': { ru: 'Переименовать проект', de: 'Projekt umbenennen' },
  'Add a platform': { ru: 'Добавить платформу', de: 'Plattform hinzufügen' },
  'Detach a platform': { ru: 'Отвязать платформу', de: 'Plattform trennen' },
  'Delete an empty project': { ru: 'Удалить пустой проект', de: 'Leeres Projekt löschen' },
  'List apps': {
    ru: 'Получить список приложений',
    de: 'Apps auflisten',
  },
  'Create an app': {
    ru: 'Создать приложение',
    de: 'App erstellen',
  },
  'Delete an app and deployments': {
    ru: 'Удалить приложение и его окружения',
    de: 'App und Umgebungen löschen',
  },
  'Inspect release key': {
    ru: 'Проверить ключ подписи релизов',
    de: 'Release-Schlüssel prüfen',
  },
  'Register a public release key': {
    ru: 'Зарегистрировать открытый ключ релизов',
    de: 'Öffentlichen Release-Schlüssel registrieren',
  },
  'Retire previous key': {
    ru: 'Вывести из обращения предыдущий ключ',
    de: 'Vorherigen Schlüssel deaktivieren',
  },
  'Remove signing in compatibility mode': {
    ru: 'Отключить подпись в режиме совместимости',
    de: 'Signatur im Kompatibilitätsmodus entfernen',
  },
  'List deployments': {
    ru: 'Получить список окружений',
    de: 'Umgebungen auflisten',
  },
  'Create a deployment': {
    ru: 'Создать окружение',
    de: 'Umgebung erstellen',
  },
  'Read deployment': {
    ru: 'Получить сведения об окружении',
    de: 'Umgebungsdaten abrufen',
  },
  'Delete deployment': {
    ru: 'Удалить окружение',
    de: 'Umgebung löschen',
  },
  'Rotate deployment key': {
    ru: 'Сменить ключ окружения',
    de: 'Umgebungsschlüssel wechseln',
  },
  'Require a second identity': {
    ru: 'Включить обязательное второе одобрение',
    de: 'Freigabe durch eine zweite Person verlangen',
  },
  'Read release history': {
    ru: 'Получить историю релизов',
    de: 'Release-Verlauf abrufen',
  },
  'Preview a release without upload': {
    ru: 'Проверить релиз без загрузки пакета',
    de: 'Release ohne Upload prüfen',
  },
  'Compare release outcomes': {
    ru: 'Сравнить результаты релизов',
    de: 'Release-Ergebnisse vergleichen',
  },
  'Check recovery after a failure': {
    ru: 'Проверить восстановление после сбоя',
    de: 'Wiederherstellung nach einem Fehler prüfen',
  },
  'Read deployment counters': {
    ru: 'Получить счётчики окружения',
    de: 'Zähler der Umgebung abrufen',
  },
  'Upload signed ZIP': {
    ru: 'Загрузить подписанный ZIP-архив',
    de: 'Signiertes ZIP-Archiv hochladen',
  },
  'Schedule staged rollout': {
    ru: 'Запланировать поэтапную раскатку',
    de: 'Stufenweisen Rollout planen',
  },
  'Approve exact revision': {
    ru: 'Одобрить конкретную ревизию',
    de: 'Bestimmte Revision freigeben',
  },
  'Promote latest release': {
    ru: 'Перенести последний релиз',
    de: 'Letztes Release übernehmen',
  },
  'Authorize rollback': {
    ru: 'Одобрить откат',
    de: 'Rollback freigeben',
  },
  'Read settings': {
    ru: 'Получить настройки',
    de: 'Einstellungen abrufen',
  },
  'Set a flag or JSON value': {
    ru: 'Задать флаг или значение JSON',
    de: 'Flag oder JSON-Wert setzen',
  },
  'Compare experiment outcomes': {
    ru: 'Сравнить результаты эксперимента',
    de: 'Experimentergebnisse vergleichen',
  },
  'Remove a setting': {
    ru: 'Удалить настройку',
    de: 'Einstellung entfernen',
  },
  'Read automatic stop policy': {
    ru: 'Получить правила автоматической остановки',
    de: 'Regeln für den automatischen Stopp abrufen',
  },
  'Set automatic stop policy': {
    ru: 'Задать правила автоматической остановки',
    de: 'Regeln für den automatischen Stopp festlegen',
  },
  'Read activity and adoption': {
    ru: 'Получить данные об активности и внедрении',
    de: 'Aktivität und Verbreitung abrufen',
  },
  'Read notification preferences': {
    ru: 'Получить настройки уведомлений',
    de: 'Benachrichtigungseinstellungen abrufen',
  },
  'Choose notification channels': {
    ru: 'Выбрать каналы уведомлений',
    de: 'Benachrichtigungskanäle auswählen',
  },
  'Confirm the next stage': { ru: 'Подтвердить следующий этап', de: 'Nächste Stufe bestätigen' },
  'Queue a test notification': {
    ru: 'Поставить тестовое уведомление в очередь',
    de: 'Testbenachrichtigung einreihen',
  },
  'Retry a failed notification': {
    ru: 'Повторить отправку уведомления',
    de: 'Fehlgeschlagene Benachrichtigung erneut senden',
  },
  'Read delivery attempts': {
    ru: 'Получить попытки доставки',
    de: 'Zustellversuche abrufen',
  },
  'Check server and database': {
    ru: 'Проверить сервер и базу данных',
    de: 'Server und Datenbank prüfen',
  },
  'Scrape Prometheus metrics': {
    ru: 'Собрать метрики Prometheus',
    de: 'Prometheus-Metriken abrufen',
  },
  'Check for an update (camelCase)': {
    ru: 'Проверить обновления (camelCase)',
    de: 'Auf Updates prüfen (camelCase)',
  },
  'Download an archive (legacy alias)': {
    ru: 'Скачать архив (старый адрес)',
    de: 'Archiv herunterladen (alter Alias)',
  },
  'Report installation (legacy alias)': {
    ru: 'Сообщить об установке (старый адрес)',
    de: 'Installation melden (alter Alias)',
  },
  'Report download (legacy alias)': {
    ru: 'Сообщить о загрузке (старый адрес)',
    de: 'Download melden (alter Alias)',
  },
  'Check for a legacy update': {
    ru: 'Проверить обновления по старому протоколу',
    de: 'Auf Updates prüfen (Legacy-Protokoll)',
  },
  'Fetch a legacy ZIP': {
    ru: 'Скачать ZIP по старому протоколу',
    de: 'ZIP abrufen (Legacy-Protokoll)',
  },
  'Report a legacy install': {
    ru: 'Сообщить об установке по старому протоколу',
    de: 'Installation melden (Legacy-Protokoll)',
  },
  'Report a legacy download': {
    ru: 'Сообщить о загрузке по старому протоколу',
    de: 'Download melden (Legacy-Protokoll)',
  },
};

export function operation(lang: Language, summary: string) {
  if (lang === 'en') return summary;
  const label = operations[summary]?.[lang];
  if (!label) throw new Error('Missing API explorer translation for ' + summary);
  return label;
}
