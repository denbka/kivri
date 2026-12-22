---
title: Fingerabdruck des nativen Builds
description: Erkennen Sie native Änderungen vor dem Signieren eines JavaScript-Updates.
---

Erfassen Sie nach [init](/de/docs/sdk/) und der Installation nativer Abhängigkeiten den Fingerabdruck je Plattform. Speichern Sie `nowpush.config.json` mit `nativeFingerprint` zusammen mit den Build-Quellen im Repository.

```sh
kivri fingerprint -p ios --record
kivri fingerprint -p android --record
```

[Doctor](/de/docs/doctor/) und `release` prüfen den Wert auch mit `--input`. Bewahren Sie in CI eine separate Kopie aus dem vertrauenswürdigen Build auf und übergeben Sie sie mit `--expected-fingerprint`. Verwenden Sie dieselben CLI- und Abhängigkeitsversionen.

Stellen Sie bei Abweichungen die ursprünglichen Dateien wieder her oder führen Sie `init` mit neuer Laufzeit aus und veröffentlichen Sie einen neuen Build. `--record` überschreibt abweichende Werte nicht.
