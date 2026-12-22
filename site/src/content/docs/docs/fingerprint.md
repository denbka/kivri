---
title: Native fingerprint
description: Detect native changes before signing a JavaScript update.
---

After [init](/docs/sdk/) and installation of native dependencies, record the fingerprint for each platform you ship. Commit the resulting `nativeFingerprint` in `nowpush.config.json` with the binary sources.

```sh
kivri fingerprint -p ios --record
kivri fingerprint -p android --record
```

[Doctor](/docs/doctor/) and `release` verify the saved value even with `--input`. In CI keep a separate copy from the trusted binary job and pass it as `--expected-fingerprint`. Use the same CLI and dependency versions.

On mismatch, restore the original inputs or run `init` with a new runtime and ship a new binary. Repeating `--record` cannot overwrite a mismatch.
