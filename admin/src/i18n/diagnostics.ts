import type { Language } from './format';

// The API returns English diagnostics. Match only known messages and retain
// unknown technical details as plain text, including from older servers.
const messages: Record<string, { ru: string; de: string }> = {
  'Project changed. Refresh and retry.': {
    ru: 'Проект изменился. Обновите страницу и повторите.',
    de: 'Projekt geändert. Aktualisieren und erneut versuchen.',
  },
  'Invalid project name': {
    ru: 'Начните название с буквы или цифры. Допустимы пробел, точка, дефис и подчёркивание.',
    de: 'Mit Buchstabe oder Zahl beginnen. Leerzeichen, Punkt, Bindestrich und Unterstrich sind erlaubt.',
  },
  'Project, platform or app already exists. Refresh and check the names.': {
    ru: 'Проект, платформа или приложение уже существуют. Обновите список и проверьте имена.',
    de: 'Projekt, Plattform oder App existiert bereits. Liste aktualisieren und Namen prüfen.',
  },
  // Sign-in, network and client validation
  'invalid or missing access key': {
    ru: 'Неверный или отсутствующий ключ доступа.',
    de: 'Der Zugriffsschlüssel ist ungültig oder fehlt.',
  },
  'Outside access key scope': {
    ru: 'У ключа нет прав на это действие.',
    de: 'Dieser Schlüssel erlaubt die Aktion nicht.',
  },
  'not signed in': { ru: 'Войдите в систему.', de: 'Bitte melden Sie sich an.' },
  Unauthorized: { ru: 'Нужно войти в систему.', de: 'Bitte melden Sie sich an.' },
  Forbidden: { ru: 'Недостаточно прав.', de: 'Keine Berechtigung.' },
  'Not Found': {
    ru: 'Запрошенные данные не найдены.',
    de: 'Die angeforderten Daten wurden nicht gefunden.',
  },
  'Internal server error': { ru: 'Внутренняя ошибка сервера.', de: 'Interner Serverfehler.' },
  'Bad Request': { ru: 'Проверьте параметры запроса.', de: 'Prüfen Sie die Anfragedaten.' },
  'Failed to fetch': {
    ru: 'Сервер недоступен. Проверьте подключение и адрес API.',
    de: 'Der Server ist nicht erreichbar. Prüfen Sie die Verbindung und die API-Adresse.',
  },
  'Load failed': {
    ru: 'Не удалось загрузить данные. Проверьте подключение.',
    de: 'Laden fehlgeschlagen. Prüfen Sie Ihre Verbindung.',
  },
  'NetworkError when attempting to fetch resource.': {
    ru: 'Ошибка сети. Проверьте подключение.',
    de: 'Netzwerkfehler. Prüfen Sie Ihre Verbindung.',
  },
  'Transport error': { ru: 'Ошибка соединения.', de: 'Verbindungsfehler.' },
  'Verify the SSO session first.': {
    ru: 'Сначала подтвердите сеанс SSO.',
    de: 'Bestätigen Sie zuerst die SSO-Sitzung.',
  },
  'Session expired or changed. Sign in again.': {
    ru: 'Сеанс истёк или изменился. Войдите снова.',
    de: 'Die Sitzung ist abgelaufen oder hat sich geändert. Melden Sie sich erneut an.',
  },
  'Could not confirm SSO sign-out. Clear site cookies before leaving this browser.': {
    ru: 'Не удалось подтвердить выход из SSO. Перед закрытием браузера удалите cookie этого сайта.',
    de: 'SSO-Abmeldung nicht bestätigt. Löschen Sie die Cookies dieser Website, bevor Sie den Browser verlassen.',
  },
  'Use a personal access key to sign in. CI keys are scoped to the CLI and API.': {
    ru: 'Войдите с личным ключом доступа. Ключи CI подходят только для CLI и API.',
    de: 'Melden Sie sich mit einem persönlichen Zugriffsschlüssel an. CI-Schlüssel gelten nur für CLI und API.',
  },
  'SSO identity changed. Sign in again.': {
    ru: 'Учётная запись SSO изменилась. Войдите снова.',
    de: 'Die SSO-Identität hat sich geändert. Melden Sie sich erneut an.',
  },
  'No active SSO session': { ru: 'Нет активного сеанса SSO.', de: 'Keine aktive SSO-Sitzung.' },
  'Single sign-on discovery failed.': {
    ru: 'Не удалось проверить доступность SSO.',
    de: 'SSO-Verfügbarkeit konnte nicht geprüft werden.',
  },
  'Use the API on the same origin as Console.': {
    ru: 'Используйте API на том же домене, порте и протоколе, что и Console.',
    de: 'Verwenden Sie für die API dasselbe Protokoll, denselben Host und Port wie für die Console.',
  },
  'Expiry must be a future date within 90 days': {
    ru: 'Выберите дату в будущем в пределах 90 дней.',
    de: 'Wählen Sie ein Datum innerhalb der nächsten 90 Tage.',
  },
  'Enter an API base URL without credentials, query or fragment.': {
    ru: 'Укажите базовый URL API без учётных данных, параметров и фрагмента.',
    de: 'Geben Sie eine API-Basis-URL ohne Anmeldedaten, Abfrage oder Fragment an.',
  },
  'Use HTTPS for the management API outside localhost.': {
    ru: 'Вне localhost используйте HTTPS для API управления.',
    de: 'Verwenden Sie außerhalb von localhost HTTPS für die Verwaltungs-API.',
  },
  'Unexpected response. Check the API base URL.': {
    ru: 'Неожиданный ответ. Проверьте базовый URL API.',
    de: 'Unerwartete Antwort. Prüfen Sie die Basis-URL der API.',
  },
  'Management API unavailable': {
    ru: 'API управления недоступен.',
    de: 'Die Verwaltungs-API ist nicht erreichbar.',
  },
  'Fix the JSON syntax and try again.': {
    ru: 'Исправьте синтаксис JSON и повторите попытку.',
    de: 'Korrigieren Sie die JSON-Syntax und versuchen Sie es erneut.',
  },
  'Use a JSON object for package metadata.': {
    ru: 'Укажите метаданные пакета в виде объекта JSON.',
    de: 'Geben Sie die Paketmetadaten als JSON-Objekt an.',
  },
  'Remove the private key from package metadata.': {
    ru: 'Удалите закрытый ключ из метаданных пакета.',
    de: 'Entfernen Sie den privaten Schlüssel aus den Paketmetadaten.',
  },
  'Key already exists': {
    ru: 'Такой ключ уже существует.',
    de: 'Dieser Schlüssel existiert bereits.',
  },
  'This setting changed. Check the latest revision before trying again.': {
    ru: 'Настройка изменилась. Проверьте последнюю ревизию и повторите попытку.',
    de: 'Die Einstellung wurde geändert. Prüfen Sie vor dem nächsten Versuch die aktuelle Revision.',
  },

  // Preview and release verification
  'Strict delivery requires runtime metadata.': {
    ru: 'В строгом режиме нужны метаданные среды выполнения.',
    de: 'Die strikte Auslieferung erfordert Laufzeit-Metadaten.',
  },
  'Register a release signing key before publishing.': {
    ru: 'Перед публикацией зарегистрируйте ключ подписи релизов.',
    de: 'Registrieren Sie vor dem Veröffentlichen einen Signaturschlüssel für Releases.',
  },
  'No release key': { ru: 'Нет ключа подписи релизов.', de: 'Kein Release-Schlüssel vorhanden.' },
  'Invalid content hash': { ru: 'Некорректный хеш содержимого.', de: 'Ungültiger Inhalts-Hash.' },
  'Package hash differs from proof': {
    ru: 'Хеш пакета отличается от подписанного.',
    de: 'Der Paket-Hash weicht vom Nachweis ab.',
  },
  'Platform differs from proof': {
    ru: 'Платформа не совпадает с указанной в подписи.',
    de: 'Die Plattform weicht vom Nachweis ab.',
  },
  'Sequence differs from proof': {
    ru: 'Порядковый номер не совпадает с подписанным.',
    de: 'Die Sequenznummer weicht vom Nachweis ab.',
  },
  'A scoped proof requires runtime metadata': {
    ru: 'Для подписи с ограниченной областью действия укажите среду выполнения.',
    de: 'Ein eingeschränkter Nachweis erfordert Laufzeit-Metadaten.',
  },
  'Release signature verification failed.': {
    ru: 'Проверка подписи релиза не пройдена.',
    de: 'Die Release-Signatur konnte nicht bestätigt werden.',
  },
  'Proof absent. The upload must contain a valid signature.': {
    ru: 'Подписанное подтверждение отсутствует. Загружаемый архив должен содержать действительную подпись.',
    de: 'Kein Nachweis vorhanden. Das hochgeladene Archiv muss eine gültige Signatur enthalten.',
  },
  'Signing is disabled on this compatibility app.': {
    ru: 'Для этого приложения в режиме совместимости проверка подписи отключена.',
    de: 'Die Signaturprüfung ist für diese App im Kompatibilitätsmodus deaktiviert.',
  },
  'Sequence will be checked on upload.': {
    ru: 'Порядковый номер будет проверен при загрузке.',
    de: 'Die Sequenznummer wird beim Hochladen geprüft.',
  },
  'Sequence must increase within the deployment and runtime.': {
    ru: 'Порядковый номер должен увеличиваться в пределах окружения и среды выполнения.',
    de: 'Die Sequenznummer muss innerhalb derselben Umgebung und Laufzeit steigen.',
  },
  'This package is already the latest legacy release.': {
    ru: 'Этот пакет уже выпущен последним по старому протоколу.',
    de: 'Dieses Paket ist bereits das neueste Release im alten Protokoll.',
  },
  'Disabled releases receive no new offers.': {
    ru: 'Отключённые релизы больше не предлагаются устройствам.',
    de: 'Deaktivierte Releases werden nicht mehr angeboten.',
  },
  'Reach estimates only cover SDK clients.': {
    ru: 'Оценка охвата доступна только для клиентов с SDK.',
    de: 'Die Reichweitenschätzung umfasst nur SDK-Clients.',
  },
  'Reach collection is disabled.': {
    ru: 'Сбор данных для оценки охвата отключён.',
    de: 'Die Erfassung der Reichweite ist deaktiviert.',
  },
  'No recent runtime observations from the SDK.': {
    ru: 'Нет недавних данных о средах выполнения от SDK.',
    de: 'Keine aktuellen Laufzeitdaten vom SDK.',
  },
  'Provide a platform for a rollout estimate.': {
    ru: 'Для оценки охвата укажите платформу.',
    de: 'Geben Sie für die Reichweitenschätzung eine Plattform an.',
  },
  'Audience attributes are not stored. Use synthetic profiles to check targeting.': {
    ru: 'Атрибуты аудитории не сохраняются. Проверьте выбор аудитории на тестовых профилях.',
    de: 'Zielgruppenmerkmale werden nicht gespeichert. Prüfen Sie die Auswahl mit Testprofilen.',
  },
  'Invalid runtime': { ru: 'Некорректная среда выполнения.', de: 'Ungültige Laufzeitumgebung.' },
  'Invalid platform': { ru: 'Некорректная платформа.', de: 'Ungültige Plattform.' },
  'Invalid package hash': { ru: 'Некорректный хеш пакета.', de: 'Ungültiger Paket-Hash.' },
  'Invalid sequence': { ru: 'Некорректный порядковый номер.', de: 'Ungültige Sequenznummer.' },
  'Invalid proof': { ru: 'Некорректное подписанное подтверждение.', de: 'Ungültiger Nachweis.' },
  'Invalid isDisabled': {
    ru: 'Поле isDisabled должно содержать true или false.',
    de: 'Das Feld isDisabled muss true oder false enthalten.',
  },
  'Signature rejected': { ru: 'Подпись отклонена.', de: 'Signatur abgelehnt.' },
  'Signature scope mismatch': {
    ru: 'Область действия подписи не соответствует релизу.',
    de: 'Der Geltungsbereich der Signatur passt nicht zum Release.',
  },
  'Expired or invalid release metadata': {
    ru: 'Метаданные релиза недействительны или просрочены.',
    de: 'Die Release-Metadaten sind ungültig oder abgelaufen.',
  },
  'Release proof differs from archive': {
    ru: 'Подпись релиза отличается от подписи в архиве.',
    de: 'Der Release-Nachweis weicht vom Archiv ab.',
  },
  'Strict mode requires signed runtime metadata': {
    ru: 'В строгом режиме нужны подписанные метаданные среды выполнения.',
    de: 'Der strikte Modus erfordert signierte Laufzeit-Metadaten.',
  },
  'runtime is required for scoped packages': {
    ru: 'Для пакетов с ограниченной областью действия укажите runtime.',
    de: 'Für Pakete mit eingeschränktem Geltungsbereich ist runtime erforderlich.',
  },
  'Provide a valid runtime and signature': {
    ru: 'Укажите корректную среду выполнения и подпись.',
    de: 'Geben Sie eine gültige Laufzeitumgebung und Signatur an.',
  },
  'Sequence differs from archive': {
    ru: 'Порядковый номер не совпадает с указанным в архиве.',
    de: 'Die Sequenznummer weicht vom Archiv ab.',
  },
  'Platform differs from archive': {
    ru: 'Платформа не совпадает с указанной в архиве.',
    de: 'Die Plattform weicht vom Archiv ab.',
  },
  'Package hash differs from archive': {
    ru: 'Хеш пакета не совпадает с хешем архива.',
    de: 'Der Paket-Hash weicht vom Archiv ab.',
  },
  'Package does not match the current key': {
    ru: 'Пакет не соответствует текущему ключу.',
    de: 'Das Paket passt nicht zum aktuellen Schlüssel.',
  },
  'Signed runtime metadata required': {
    ru: 'Требуются подписанные метаданные среды выполнения.',
    de: 'Signierte Laufzeit-Metadaten sind erforderlich.',
  },
  'appVersion (target binary version) is required': {
    ru: 'Укажите целевую версию приложения в appVersion.',
    de: 'Geben Sie die Zielversion der App in appVersion an.',
  },
  'rollout must be an integer between 1 and 100': {
    ru: 'Доля раскатки должна быть целым числом от 1 до 100.',
    de: 'Der Rollout-Anteil muss eine ganze Zahl zwischen 1 und 100 sein.',
  },

  // Settings and policies
  'Invalid key': {
    ru: 'Проверьте ключ. Используйте латинские буквы, цифры, точку, дефис или подчёркивание. Начните с буквы.',
    de: 'Beginnen Sie den Schlüssel mit einem lateinischen Buchstaben. Zulässig sind Buchstaben, Ziffern, Punkt, Bindestrich und Unterstrich.',
  },
  'Audience must be an object with up to 25 attributes': {
    ru: 'Аудитория задаётся объектом с 25 атрибутами или меньше.',
    de: 'Die Zielgruppe muss ein Objekt mit höchstens 25 Attributen sein.',
  },
  'Use nonempty lists of strings, booleans or numbers': {
    ru: 'Укажите непустые списки строк, логических значений или чисел.',
    de: 'Verwenden Sie nicht leere Listen mit Zeichenketten, Wahrheitswerten oder Zahlen.',
  },
  'Expected kind flag or config': {
    ru: 'Выберите тип flag или config.',
    de: 'Wählen Sie den Typ flag oder config.',
  },
  'Invalid enabled or rollout': {
    ru: 'Проверьте состояние и долю раскатки.',
    de: 'Prüfen Sie Status und Rollout-Anteil.',
  },
  'Flags need boolean values': {
    ru: 'Значения флага должны быть true или false.',
    de: 'Flag-Werte müssen true oder false sein.',
  },
  'Invalid appVersion': {
    ru: 'Некорректный диапазон версий приложения.',
    de: 'Ungültiger App-Versionsbereich.',
  },
  'Invalid description': {
    ru: 'Проверьте описание. Допускается до 500 символов.',
    de: 'Prüfen Sie die Beschreibung. Maximal 500 Zeichen sind zulässig.',
  },
  'Setting too large': {
    ru: 'Значение настройки слишком велико.',
    de: 'Die Einstellung ist zu groß.',
  },
  'Invalid threshold or time window': {
    ru: 'Проверьте порог и период наблюдения.',
    de: 'Prüfen Sie Grenzwert und Zeitfenster.',
  },
  'Use a team name of up to 80 characters or null': {
    ru: 'Введите до 80 символов в названии команды или оставьте поле пустым.',
    de: 'Geben Sie einen Teamnamen mit höchstens 80 Zeichen ein oder lassen Sie das Feld leer.',
  },
  'Invalid calendar date': { ru: 'Некорректная дата.', de: 'Ungültiges Kalenderdatum.' },
  'Experiments require a flag with distinct values and a 1–99% rollout': {
    ru: 'Для эксперимента нужны разные значения флага и доля раскатки от 1 до 99 %.',
    de: 'Ein Experiment erfordert unterschiedliche Flag-Werte und einen Rollout-Anteil von 1 bis 99 %.',
  },
  'Set minDevices to 5..1000000': {
    ru: 'Укажите от 5 до 1 000 000 устройств.',
    de: 'Wählen Sie zwischen 5 und 1.000.000 Geräten.',
  },
  'Unknown setting': { ru: 'Настройка не найдена.', de: 'Einstellung nicht gefunden.' },
  'Setting changed. Refresh and retry.': {
    ru: 'Настройка изменилась. Обновите список и повторите попытку.',
    de: 'Die Einstellung wurde geändert. Aktualisieren Sie die Liste und versuchen Sie es erneut.',
  },
  'No experiment for this setting': {
    ru: 'Для этой настройки нет эксперимента.',
    de: 'Für diese Einstellung gibt es kein Experiment.',
  },
  'Unsupported stage sequence': {
    ru: 'Недопустимый порядок этапов.',
    de: 'Nicht unterstützte Stufenfolge.',
  },
  'Do not override an automatic rollout percentage': {
    ru: 'Нельзя вручную менять долю автоматической раскатки.',
    de: 'Der Anteil eines automatischen Rollouts kann nicht manuell geändert werden.',
  },

  // Identity, signing and delivery
  'Invalid key name': {
    ru: 'Задайте имя ключа латиницей. Допускается до 80 символов.',
    de: 'Verwenden Sie für den Schlüsselnamen lateinische Buchstaben und maximal 80 Zeichen.',
  },
  'Invalid role': { ru: 'Недопустимая роль.', de: 'Ungültige Rolle.' },
  'Expiry must be a future date': {
    ru: 'Выберите дату в будущем.',
    de: 'Wählen Sie ein Datum in der Zukunft.',
  },
  'Key name already used': {
    ru: 'Это имя ключа уже занято.',
    de: 'Dieser Schlüsselname ist bereits vergeben.',
  },
  'Active key not found': {
    ru: 'Активный ключ не найден.',
    de: 'Aktiver Schlüssel nicht gefunden.',
  },
  'app name is required': {
    ru: 'Укажите название приложения.',
    de: 'Geben Sie einen App-Namen ein.',
  },
  'deployment name is required': {
    ru: 'Укажите название окружения.',
    de: 'Geben Sie einen Umgebungsnamen ein.',
  },
  'app name contains invalid characters': {
    ru: 'В названии приложения допустимы латинские буквы, цифры, пробелы, точки, дефисы и подчёркивания. Максимум 100 символов.',
    de: 'Im App-Namen sind lateinische Buchstaben, Ziffern, Leerzeichen, Punkte, Binde- und Unterstriche zulässig. Maximal 100 Zeichen.',
  },
  'deployment name contains invalid characters': {
    ru: 'В названии окружения допустимы латинские буквы, цифры, пробелы, точки, дефисы и подчёркивания. Максимум 100 символов.',
    de: 'Im Umgebungsnamen sind lateinische Buchstaben, Ziffern, Leerzeichen, Punkte, Binde- und Unterstriche zulässig. Maximal 100 Zeichen.',
  },
  'publicKey (PEM) is required': {
    ru: 'Укажите открытый ключ в формате PEM.',
    de: 'Geben Sie den öffentlichen Schlüssel im PEM-Format an.',
  },
  'Use separate release and config keys': {
    ru: 'Используйте разные ключи для релизов и настроек.',
    de: 'Verwenden Sie getrennte Schlüssel für Releases und Konfiguration.',
  },
  'Signing is required in strict mode': {
    ru: 'В строгом режиме подпись обязательна.',
    de: 'Im strikten Modus ist eine Signatur erforderlich.',
  },
  'Register the signing key first': {
    ru: 'Сначала зарегистрируйте ключ подписи.',
    de: 'Registrieren Sie zuerst den Signaturschlüssel.',
  },
  'Release changed, refresh history': {
    ru: 'Релиз изменился. Обновите историю.',
    de: 'Das Release wurde geändert. Aktualisieren Sie den Verlauf.',
  },
  'Source release changed. Refresh and verify the release before promoting.': {
    ru: 'Исходный релиз изменился. Обновите историю и проверьте релиз перед переносом.',
    de: 'Das Quell-Release wurde geändert. Aktualisieren und prüfen Sie es vor der Übernahme.',
  },
  'Source release is not approved': {
    ru: 'Исходный релиз не одобрен.',
    de: 'Das Quell-Release ist nicht freigegeben.',
  },
  'Auto-stopped releases cannot be promoted': {
    ru: 'Нельзя переносить автоматически остановленные релизы.',
    de: 'Automatisch gestoppte Releases können nicht übernommen werden.',
  },
  'Choose a different deployment': {
    ru: 'Выберите другое окружение.',
    de: 'Wählen Sie eine andere Umgebung.',
  },
  'nothing to roll back to': {
    ru: 'Нет релиза для отката.',
    de: 'Es gibt kein früheres Release für einen Rollback.',
  },
  'Target release is not approved': {
    ru: 'Целевой релиз не одобрен.',
    de: 'Das Ziel-Release ist nicht freigegeben.',
  },
  'Select an earlier release': {
    ru: 'Выберите более ранний релиз.',
    de: 'Wählen Sie ein früheres Release aus.',
  },
  'Signed rollback requires a fresh signed authorization': {
    ru: 'Для отката подписанного релиза нужно новое подписанное разрешение.',
    de: 'Für ein signiertes Rollback ist eine neue signierte Genehmigung nötig.',
  },
  'Invalid rollback authorization': {
    ru: 'Недействительное разрешение на откат.',
    de: 'Ungültige Rollback-Genehmigung.',
  },
  'Release not found': { ru: 'Релиз не найден.', de: 'Release nicht gefunden.' },
  'Deployment not found': { ru: 'Окружение не найдено.', de: 'Umgebung nicht gefunden.' },
  'Review requires a different identity': {
    ru: 'Для проверки нужна другая учётная запись.',
    de: 'Die Prüfung erfordert eine andere Identität.',
  },
  'Refresh the pending release': {
    ru: 'Обновите данные релиза, ожидающего проверки.',
    de: 'Aktualisieren Sie das zur Prüfung anstehende Release.',
  },
  'Release already reviewed': {
    ru: 'Релиз уже проверен.',
    de: 'Das Release wurde bereits geprüft.',
  },
};

export function diagnostic(language: Language, message: string | null) {
  if (!message || language === 'en') return message;
  const key =
    message === 'Sequence must increase within the deployment and runtime'
      ? message + '.'
      : message;
  if (Object.hasOwn(messages, key)) return messages[key][language];

  const ru = language === 'ru';
  const app = /^app "([^"]+)" (already exists|not found)$/.exec(message);
  if (app) {
    if (app[2] === 'already exists')
      return ru
        ? `Приложение «${app[1]}» уже существует.`
        : `Die App „${app[1]}“ existiert bereits.`;
    return ru
      ? `Приложение «${app[1]}» не найдено.`
      : `Die App „${app[1]}“ wurde nicht gefunden.`;
  }
  const deployment = /^deployment "([^"]+)" (already exists|not found) for app "([^"]+)"$/.exec(
    message,
  );
  if (deployment) {
    const [, name, status, appName] = deployment;
    if (status === 'already exists')
      return ru
        ? `В «${appName}» уже есть окружение «${name}».`
        : `Die Umgebung „${name}“ existiert in „${appName}“ bereits.`;
    return ru
      ? `В «${appName}» нет окружения «${name}».`
      : `Die Umgebung „${name}“ fehlt in „${appName}“.`;
  }
  if (/^appVersion ".*" is not a valid semver version or range$/.test(message))
    return ru
      ? 'Укажите версию приложения или диапазон в формате SemVer.'
      : 'Geben Sie eine App-Version oder einen Versionsbereich im SemVer-Format an.';
  const duplicate = /^identical package already released as (v\d+)$/.exec(message);
  if (duplicate)
    return ru
      ? `Этот пакет уже выпущен как ${duplicate[1]}.`
      : `Dieses Paket wurde bereits als ${duplicate[1]} veröffentlicht.`;
  const reason =
    /^(invalid public key|invalid release archive|release signature rejected): (.+)$/.exec(
      message,
    );
  if (reason) {
    const [, type, detail] = reason;
    if (type === 'invalid public key')
      return (
        (ru ? 'Некорректный открытый ключ. ' : 'Ungültiger öffentlicher Schlüssel. ') + detail
      );
    if (type === 'invalid release archive')
      return (ru ? 'Некорректный архив релиза. ' : 'Ungültiges Release-Archiv. ') + detail;
    return (ru ? 'Подпись релиза отклонена. ' : 'Release-Signatur abgelehnt. ') + detail;
  }
  return message;
}
