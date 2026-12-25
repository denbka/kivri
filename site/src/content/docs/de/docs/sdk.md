---
title: React-Native-SDK
description: Installieren Sie den nativen Loader, bestätigen Sie den Start und legen Sie den Downloadzeitpunkt fest.
---

## Erstes Bundle aus der Console [#first-bundle-from-console]

Verwenden Sie Node 24, CocoaPods und die Android-Werkzeuge mit Console, Server, CLI und SDK aus demselben Checkout. Nutzen Sie einen temporären Simulator und Emulator. Für eine Plattform ergänzen Sie den letzten Befehl um `-- ios` oder `-- android`.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:project
```

Öffnen Sie die angezeigte Console-URL und verwenden Sie den Schlüssel aus der angegebenen Datei. Erstellen Sie **Timer** mit iOS und Android. Wechseln Sie in einem zweiten Terminal zu **Release project**. Die temporäre CLI ist angemeldet. Führen Sie die Befehle **Plan** und **SDK anbinden** aus der Projektübersicht aus. Lassen Sie die Startprüfung aktiviert.

Geben Sie im Demo-Terminal `build` ein. Verwenden Sie je einen laufenden iOS-Simulator und Android-Emulator ohne installierten Timer. Bei mehreren Geräten setzen Sie vor dem Start der Demo `KIVRI_IOS_SIMULATOR` auf die UDID des Simulators und `ANDROID_SERIAL` auf die Seriennummer des Emulators. Die Demo erstellt und öffnet die Release-Apps und leitet den lokalen Android-Port weiter. Alternativ finden Sie die manuelle Anleitung bei der jeweiligen Plattform.

Warten Sie auf **25:00** auf jedem Gerät und auf beide SDK-Anfragen in der Übersicht. Geben Sie im Demo-Terminal `update` ein. Nur die temporäre Kopie von `src/session.json` ändert sich. Führen Sie in **Release project** beide Befehle aus der Übersicht aus und bestätigen Sie jeweils Staging.

Geben Sie nach der Veröffentlichung im Demo-Terminal `open` ein. Bei manuellen Builds schließen und öffnen Sie die Apps selbst. Prüfen Sie den grünen Timer **15:00** und `v1`. Dauert der Download länger als zwei Sekunden, öffnen Sie die Apps erneut. Prüfen Sie beide Startbestätigungen mit `stats`.

Geben Sie nach beiden Startbestätigungen für v1 `second` ein. Senden Sie über [Neues Bundle](/de/docs/rollout/#manual-rollout-in-console) v2 für beide Plattformen getrennt mit 5 % an Staging. Führen Sie nach jeder Änderung `open` und `stats` aus. Erhöhen Sie den Anteil in der Übersicht auf 25 %, 50 %, 75 % und 100 %. Geräte außerhalb der Gruppe zeigen weiter **15:00**. Prüfen Sie bei 100 % auf beiden Geräten **45:00** und `v2`. Setzen Sie beide Apps in den Releases auf v1 zurück. Prüfen Sie nach `open` den Timer **15:00** unter `v3`.

Mit `quit` entfernen Sie die Demo und ihre Android-Portweiterleitung. Entfernen Sie die Test-Apps separat.

Nach `ready()` liefert `client.getConfirmedLabel()` die bestätigte OTA-Version. Vor der Bestätigung und beim integrierten Bundle liefert die Methode `undefined`. Ein ausstehendes Update ändert die angezeigte Version nicht.

## Fehlstart testen [#failed-launch-drill]

Starten Sie mit diesem Befehl ein neues lokales Projekt. Wiederholen Sie die Einrichtung, `build` und `update` wie oben.

```sh
npm run demo:project -- both --recovery
```

Die temporäre Timer-Kopie verwendet neue Test-IDs aus den ersten 5 % beider Releases. Senden Sie v1 pausiert, wählen Sie für jedes Staging-Release **Mit Plan starten** und geben Sie `open` ein. Prüfen Sie **15:00** und warten Sie eine Minute, bis beide Plattformen 100 % erreicht haben. Geben Sie statt `second` den Befehl `broken` ein. Senden Sie beide v2-Bundles pausiert und starten Sie die Pläne. Mit `open` erscheint der Testbildschirm ohne `ready()`. Beim nächsten `open` startet wieder v1. Prüfen Sie `stats`, den [automatischen Stopp](/de/docs/rollout/#start-paused-and-monitor-a-stage) bei 5 % und den Bericht **Wiederherstellung**. Beenden Sie mit `quit`. Die Mindestanzahl von einem Gerät gilt nur für diesen Test.

## Fehler nach ready() [#after-ready]

Ein bestätigtes Bundle bleibt beim Neustart installiert. Wenn ein wichtiger Ablauf später ausfällt, rufen Sie `void client.reportRuntimeFailure()` in der Fehlerbehandlung auf. Bei einer Integration mit `withNowPush` holen Sie die Funktion in einer Komponente der App und übergeben sie an die Fehlerbehandlung.

```tsx
import { useReportRuntimeFailure } from '@kivri/react-native-sdk/react';

function Checkout() {
  const reportFailure = useReportRuntimeFailure();
  return (
    <CheckoutBoundary onError={reportFailure}>
      <PaymentScreen />
    </CheckoutBoundary>
  );
}
```

Die Methode benötigt keine Argumente. Das SDK meldet das Label des bestätigten OTA-Releases ohne Fehlermeldung oder Stacktrace. `true` bedeutet, dass der Bericht zum Versand gespeichert wurde. Offline ist ein erneuter Versuch beim nächsten Start oder Abgleich möglich. Vor `ready()`, bei der integrierten Version und bei erneutem Aufruf auf diesem Client wird `false` zurückgegeben. Endet der Prozess vor der Meldung und Speicherung, fehlt das Signal. Behalten Sie die externe Absturzüberwachung bei und melden Sie nur kritische Fehler.

```sh
npm run demo:project -- both --after-ready
```

Starten Sie den [Timer-Test](#failed-launch-drill) mit dem obigen Befehl für ein neues Projekt. Öffnen Sie nach `broken` die v2 mit **45:00**. Ein Renderfehler 15 Sekunden nach der Bestätigung führt auf jeder Plattform zu einer Meldung und zum [automatischen Stopp](/de/docs/rollout/#start-paused-and-monitor-a-stage). Beim Neustart bleibt v2 installiert. Signieren Sie in jeder Staging-Umgebung ein Rollback auf v1. Prüfen Sie mit `open` den Timer **15:00 · v3** und öffnen Sie **Wiederherstellung für v2**.

## Neue Architektur von React Native [#react-native-new-architecture]

Das SDK `@kivri/react-native-sdk` unterstützt iOS und Android über die Interop-Schicht für native Module. Nutzen Sie einen Release-Build. Debug-Builds überspringen OTA. [Bestehende CodePush-Clients](/de/docs/quick-start/) verwenden ein eigenes Protokoll.

## Beispiel-App [#sample-app]

Mit dem Timer in `example/` testen Sie ein signiertes Update und einen Rollback. Sie brauchen Node 24 und eine Build-Umgebung für React Native 0.87.1. Wählen Sie im Projektverzeichnis `ios`, `android` oder `both`.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:example -- both
```

Der Befehl erstellt eine temporäre Kopie der App, einen lokalen Server mit strikter Auslieferung und separate Signaturschlüssel. Lassen Sie den Prozess laufen. Wechseln Sie in einem zweiten Terminal in das Verzeichnis unter **Release project**. Verwenden Sie einen Testsimulator oder Emulator.

- **iOS** — führen Sie `(cd ios && pod install) && npm run ios:release` aus.
- **Android** — führen Sie den angezeigten Befehl `adb reverse` und dann `npm run android:release` aus.

Sobald **25:00** erscheint, geben Sie im ersten Terminal `ios` oder `android` ein. Tippen Sie auf **Nach Updates suchen**. Schließen Sie die App nach der Signaturprüfung vollständig und öffnen Sie sie erneut. Der grüne Timer zeigt **15:00**. Wiederholen Sie den Vorgang für **45:00** und dann für den signierten Rollback auf **15:00**. Mit `stats` prüfen Sie die Startberichte. Entfernen Sie unter Android die Portweiterleitung mit `adb reverse --remove tcp:PORT`. Setzen Sie den angezeigten Port ein. Mit `quit` löschen Sie die temporären Serverdaten, Schlüssel und Projektkopie.

Das Beispiel im Repository hat ein leeres Profil und funktioniert offline. Für Ihren eigenen Server folgen Sie den nächsten Schritten. Lassen Sie `--sdk` weg, wenn das SDK bereits installiert ist.

## Natives Projekt verbinden [#connect-a-native-project]

[Erstellen Sie das Deployment](/de/docs/signed-ota/#server-and-keys). Installieren Sie die [CLI](/de/docs/cli/#install-and-log-in) und wechseln Sie ins Stammverzeichnis Ihrer React-Native-App. Setzen Sie `IOS_STAGE_KEY` auf die öffentliche Deployment-ID und `CONFIG_PUBLIC_PEM` auf den Pfad zum öffentlichen Konfigurationsschlüssel. Ersetzen Sie die Geräte-URL.

Für signierte Einstellungen [richten Sie zuerst den Serverschlüssel ein](/de/docs/access/#pin-configuration-responses). Beim lokalen Minimalbetrieb lassen Sie `--config-public-key "$CONFIG_PUBLIC_PEM"` weg. Dann schützt nur HTTPS die Einstellungen.

Auf dem Rechner, auf dem Sie `kivri keygen Wallet-iOS` ausgeführt haben, findet `init` den öffentlichen Release-Schlüssel. Andernfalls ergänzen Sie `--public-key "$RELEASE_PUBLIC_PEM"` mit dem Pfad zur öffentlichen PEM-Datei.

Verwenden Sie [CLI](/de/docs/cli/#install-and-log-in) und SDK in Version 1.0.0. Erstellen Sie die native App nach der Installation neu.

Entfernen Sie beim Wechsel von 0.1.0 die alte SDK-Abhängigkeit, bevor Sie `@kivri/react-native-sdk` installieren. Aktualisieren Sie alle Importe einschließlich `/react`, aktualisieren Sie die nativen iOS-Abhängigkeiten und erstellen Sie neue native Builds. Behalten Sie Ihre Deployment- und Signaturschlüssel.

```sh
npm install --ignore-scripts --save-exact @kivri/react-native-sdk@1.0.0
kivri init Wallet-iOS Staging -p ios -t 1.0.0 --runtime ios-42 \
  --server https://updates.example.org --deployment-key="$IOS_STAGE_KEY" \
  --config-public-key "$CONFIG_PUBLIC_PEM"
```

Führen Sie für iOS nur den vom CLI angezeigten Befehl aus. Bei SwiftPM verwenden Sie `npx --no-install react-native spm update` im App-Verzeichnis. Bei CocoaPods verwenden Sie `(cd ios && pod install)`. React Native 0.89 kann die Podfile nach dem Wechsel zu SwiftPM behalten. Die Datei `.spm-injected.json` im Xcode-Projekt hat Vorrang.

Mit `--dry-run` sehen Sie Änderungen an `nowpush.config.json` und am Swift- oder Kotlin-Host. Wiederholen Sie `init` für Android mit `-p android`, eigener App, eigenen Schlüsseln und eigener Laufzeit. Prüfen Sie eigene Loader manuell, führen Sie [doctor](/de/docs/doctor/) aus und bauen Sie die App neu. Native Änderungen erfordern eine neue Laufzeit und einen neuen Build.

### Installierte App-Version [#installed-version]

Der native Loader 1.0.0 liefert `CFBundleShortVersionString` unter iOS und `versionName` unter Android. Das SDK vergleicht den Wert vor der Abfrage der Installations-ID mit `appVersion`. Verwenden Sie eine numerische Version wie `1.0.0`. Auch der native Wert `1.0` passt zu diesem Profil. Ein fehlender Wert oder ein Suffix blockiert die Verbindung. Korrigieren Sie Profil oder Build und wählen Sie eine neue Runtime.

Jedes neue Journal speichert den genauen nativen Wert. Fehlt der Wert nach einem App-Wechsel im Journal derselben Runtime oder weicht er ab, startet die App mit dem eingebetteten Bundle. Downloads und die Untergrenze der Sequenz bleiben erhalten. Lassen Sie das Verzeichnis unverändert. Erstellen Sie beim Wechsel von 0.3.0 oder bei nativen Änderungen auch bei gleichem Versionsnamen einen Build mit neuer Runtime. Die Prüfung umfasst keine Build-Nummern, Abhängigkeiten oder Architekturen. Installierte 0.3.0-Binärdateien behalten ihren bisherigen Loader. Eigene Speicher ohne `binaryVersion` überspringen diese Prüfung.

[Version aus der gebauten App](/de/docs/fingerprint/#built-version)

## React 18+ einbinden [#connect-react-18]

Erstellen Sie einen Client je JS-Laufzeit. Geben Sie in `getInstallationId` eine dauerhaft gespeicherte zufällige ID zurück. Verwenden Sie Ihren eigenen `Screen` und setzen Sie `healthy` erst, wenn der erste nutzbare Bildschirm seine lokalen Daten geladen hat.

```tsx
import { useEffect, useState } from 'react';
import { NativeModules, Platform } from 'react-native';
import {
  createNativeClient,
  useOTA,
  useFeatureFlag,
  useRemoteConfig,
} from '@kivri/react-native-sdk/react';
import config from './nowpush.config.json';

const startup = createNativeClient(config, {
  platform: Platform.OS,
  debug: __DEV__,
  module: NativeModules.NowPush,
  installationId: getInstallationId,
}).catch(() => null);

function Home({ healthy }: { healthy: boolean }) {
  const [client, setClient] = useState<Awaited<typeof startup>>(null);
  useEffect(() => {
    void startup.then(setClient);
  }, []);
  const updates = useOTA(client, healthy);
  const enabled = useFeatureFlag(client, 'newHome', false);
  const title = useRemoteConfig(
    client,
    'welcome',
    'Welcome',
    (value) => typeof value === 'string' && value.length <= 80,
  );

  return <Screen title={title} enabled={enabled} retry={updates.sync} />;
}
```

### Geräteanfragen [#device-requests]

Der Server signiert Einstellungen für fünf Minuten. Das SDK verwirft abgelaufene Antworten und Ablaufzeiten, die mehr als 330 Sekunden nach der Gerätezeit liegen. Prüfen Sie bei einer Zeitwarnung UTC auf Gerät und Server, die Netzwerklatenz und die [Monitoring-Regel](/de/docs/operations/#monitoring). Halten Sie bis zur nächsten geprüften Antwort lokale Standardwerte bereit.

Verwenden Sie die endgültige HTTPS-Adresse für Geräte, getrennt von Console und Anmeldeseiten. Für `resolve`, `events` und Blöcke setzt das SDK `credentials: 'omit'` und `redirect: 'error'`. Eine gemeldete Weiterleitung oder geänderte Ziel-URL führt vor der Verarbeitung der Antwort zum Abbruch. [React Native](https://reactnative.dev/docs/network) kann Weiterleitungen schon vorher folgen. Sperren Sie diese an jedem Proxy. Die Auslieferung braucht weder Cookies noch Benutzertoken.

Wenn Sie `fetch` an `createClient` oder `createNativeClient` übergeben, übernehmen Sie Abbruchsignale, Zeitlimits und die Vorgaben für Zugangsdaten und Weiterleitungen. Fügen Sie keine Autorisierungsheader, Analysekennungen oder Sitzungscookies hinzu. Prüfen Sie die Netzwerkadapter auf beiden Plattformen.

## Wiederherstellung beim Start [#launch-recovery]

Standardmäßig ruft `useOTA` zuerst `ready()` und dann `sync()` auf. Der nächste Kaltstart testet das geprüfte Update. Endet der Prozess vor der Bestätigung, lädt der nächste Start das letzte funktionierende oder das integrierte Bundle. Das gilt auch beim erzwungenen Schließen. Die Mindestsequenz bleibt bestehen.

## Zeitpunkt der Auslieferung [#delivery-timing]

Für Updates beim ersten Öffnen ergänzen Sie `init` bei einer neuen Laufzeit um `--delivery push,startup,foreground`. Bauen Sie die App neu und verwenden Sie die folgende Root-Komponente in jedem Bundle. Sie können einzelne Optionen wählen. Der generierte Android-Host benötigt Hermes und die neue Architektur von React Native.

- `push` bereitet ein geprüftes Update im Hintergrund vor. Der Hinweis kann ausbleiben.
- `startup` prüft den Cache und wartet dann höchstens **zwei Sekunden** auf das Netz, einschließlich eines laufenden Push-Downloads. Initialisierung und Neuladen dauern zusätzlich.
- `foreground` beendet längere Downloads und prüft beim Aktivieren sowie alle drei aktiven Minuten auf Updates. Ein spätes Update wartet auf den Neustart. Ohne diese Option endet die Startanfrage beim Zeitlimit.

```tsx
import { useEffect, useState } from 'react';
import { AppState, NativeModules, Platform } from 'react-native';
import { createNativeClient, useLaunch, useOTA } from '@kivri/react-native-sdk/react';
import config from './nowpush.config.json';

const startup = createNativeClient(config, {
  platform: Platform.OS,
  debug: __DEV__,
  module: NativeModules.NowPush,
  installationId: getInstallationId,
  onError: recordLocalError,
}).catch((error) => {
  recordLocalError(error);
  return null;
});

export function Root() {
  const [client, setClient] = useState<Awaited<typeof startup>>();
  const [healthy, setHealthy] = useState(false);
  useEffect(() => {
    void startup.then(setClient);
  }, []);

  const opened = useLaunch(client, AppState);
  useOTA(client, opened && healthy, AppState);
  if (!opened) return null;
  return <App onUsable={() => setHealthy(true)} />;
}

export async function onPushData(data: unknown) {
  const client = await startup;
  await client?.handlePush(data);
}
```

Platzieren Sie die Navigation in `App` und implementieren Sie `recordLocalError` lokal. Rufen Sie `onUsable` erst bei nutzbarem Bildschirm auf. Mit `delivery` bestätigt `useOTA` den Start ohne automatischen Pflichtdownload. `--delivery none` deaktiviert automatische Abrufe und behält den Loader. Ohne Angabe bleiben die Einstellungen erhalten.

Nach einem automatischen Download im selben JavaScript-Client meldet `useOTA` den Status `staged`. Unter `result.label`, `result.bytes` und `result.saved` finden Sie die Release-Kennung, die übertragenen und die eingesparten Bytes. Die aktuelle Ansicht bleibt geöffnet. Außerhalb von React registrieren Sie mit `const stop = client.onStaged(listener)` einen Listener für geprüfte automatische Downloads. Wenn bereits ein Ergebnis vorliegt, erhält der Listener es sofort. Mit `stop()` beenden Sie das Abonnement. Die Meldung bestätigt nur die lokale Vorbereitung. Ein manueller Aufruf von `sync()` liefert ein eigenes Ergebnis.

### Stille Push-Nachrichten [#connect-a-silent-push]

Warten Sie im [Push-Handler](/de/docs/notifications/#silent-update-hints) auf `onPushData(message.data)`. Senden Sie nur `{"type":"nowpush.update"}`. Starten Sie im Hintergrund keinen Testlauf und rufen Sie dort nie `ready()` auf. Testen Sie Offline-Starts, langsame Downloads und Startabbrüche auf beiden Plattformen.

### Zustellergebnis [#delivery-outcomes]

Das SDK erfasst automatische Versuche bei aktivem `startup`. Eine fehlende Push-Nachricht verursacht keine zusätzliche Wartezeit. Das SDK nutzt die laufende Übertragung eines Patches oder einzelner Blöcke. Nach zwei Sekunden kann die App öffnen, während der Download weiterläuft. Ein später fertiggestellter und geprüfter Patch startet beim nächsten sichtbaren Kaltstart.

Ein Zustellfehler setzt ein bekanntes Angebot und zwei erfolglose Versuche bei verschiedenen App-Starts voraus. Wiederholte Push-Signale, Hintergrundprüfungen, der Ablauf von zwei Sekunden oder ausbleibende Meldungen reichen dafür nicht aus. Ein neues Angebot beginnt von vorn. Ein fehlgeschlagener Teststart zählt separat und löst weiterhin ein Rollback aus.

Mit `delivery` sendet das SDK bis zu sechs ausstehende Meldungen der Reihe nach, sobald der Bildschirm nutzbar ist. Die Warteschlange gilt nur für diese Installation und dieses Profil. Bei Abbruch vor dem Speichern, vollem Speicher oder dauerhaft fehlender Verbindung kann der Verlauf Lücken enthalten. Fehlermeldungstexte werden nicht gesendet. Siehe [Wiederherstellung](/de/docs/admin/#recovery-after-a-failure).

## Signierte Einstellungen ohne React [#signed-settings-without-react]

Verwenden Sie einen [fest hinterlegten Konfigurationsschlüssel](/de/docs/access/#pin-configuration-responses) und eine stabile zufällige Installations-ID. Dieses Node-Beispiel braucht keinen nativen Speicher. [Aktualisieren Sie Einstellungen](/de/docs/settings-review/#refresh-on-active-devices) unabhängig vom Code.

```js
import { verify } from 'node:crypto';
import { createClient } from '@kivri/react-native-sdk';

const client = createClient({
  server: 'https://updates.example.org',
  deploymentKey,
  clientUniqueId: installationId,
  appVersion: '1.0.0',
  configPublicKey: pinnedPem,
  verifyConfig: async (key, message, signature) =>
    verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')),
});

await client.refresh({ tier: 'pro' });
const showPreview = client.flag('routePreview', false);
await client.flush();
```

## Hermes und Kaltstarts [#hermes-and-cold-starts]

Mit einem neuen nativen Build und [CLI und SDK derselben Version](/de/docs/cli/#hermes-patches) ist schon beim ersten OTA ein Binärpatch möglich. Das SDK verwendet das integrierte oder das zuletzt bestätigte Bundle nur bei passender SHA-256-Prüfsumme. Ein [Split-Host](/de/docs/modules/) benötigt unverändertes JavaScript von Metro.

## Wiederverwendung von Blöcken [#block-reuse]

Das SDK vergleicht die Patchgröße mit der Größe der fehlenden Blöcke im Cache. Fehlt der Patch, ist er beschädigt oder inkompatibel, lädt das SDK im selben Versuch geprüfte Blöcke. Assets werden weiter blockweise übertragen. Ohne wiederverwendbare Daten kann das gesamte Paket erforderlich sein.

Bei einem schnellen Start-Update meldet der neue Host den Download nach dem Neustart von JavaScript. Erst `ready` bestätigt den erfolgreichen Start. `bytes` zählt die Nutzdaten der Patches und Blöcke einschließlich eingebetteter Patches. `saved` ist die Größe der fertigen Dateien abzüglich dieser Bytes, mindestens null. Protokolldaten sind ausgenommen.

Beim ersten lokalen Update änderten wir den Beispiel-Timer von 25 auf 26 Minuten. Im iOS-Simulator ergab der **6.035 Byte große Patch** ein Hermes-Bundle mit 1.468.892 Byte. Im Android-Emulator genügten **4.866 Byte** für 1.175.260 Byte. Die separate Update-Abfrage lieferte zusätzlich 3.696 bzw. 3.354 Byte. Die Größen hängen von App und Build ab.

## Startkontext [#launch-context]

Rufen Sie `client.getReleaseContext()` auf, sobald `launch()` das Rendern erlaubt, und erneut nach `ready()` auf dem sichtbaren Bildschirm. Der Aufruf ist optional, lokal und unabhängig vom Monitoring. Das Ergebnis lässt sich als JSON speichern. Bei bestehender Sentry-Integration setzen Sie die Tags im aktuellen Startkontext. Legen Sie den Kontext bei einem Neustart neu an, damit sich Starts nicht vermischen.

```ts
const context = await client.getReleaseContext();
Sentry.setTags(context.tags);
```

`unknown` bedeutet, dass der aktive Code unklar ist. `embedded` steht für das eingebaute Bundle. `trial` kennzeichnet einen Teststart, `starting` ein zuvor akzeptiertes Bundle vor der Bestätigung und `confirmed` einen bestätigten OTA-Start auf diesem Client. Ein ausstehender Download ändert das aktive Label nicht. Unbekannte Kennungen fehlen. Prüfen Sie Datenumfang und Einwilligungen im Monitoring separat. JavaScript kann einen Absturz vor seinem Start nicht erfassen. Nutzen Sie zusätzlich natives Crash-Monitoring. [Quellzeile lokal ermitteln](/de/docs/signed-ota/#incident).
