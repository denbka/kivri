# Release checks

## Kivri 0.2.0 on 2026-12-23 <a id="release-020"></a>

| ID | Reproduce | Observed |
| --- | --- | --- |
| KIVRI-PACK-020 | On macOS arm64 with Node 24, inspect both release tarballs, compare SHA-256, modes, manifests, license files and the nested SDK. Review paths for local data. | The CLI has 127 files and the SDK has 64. Package metadata, repository, iOS URL, executable hooks, native patch sources and notices matched. The embedded SDK was identical to the separate package. |
| KIVRI-DOC-020 | Check anchors from the release notes and READMEs in the Pages build. Inspect install, deployment and recovery commands in all locales. | Links resolved on 11 pages. All three languages contained 0.2.0, the deployment plan, preview, recovery and the opt-out for patch generation. |
| KIVRI-PAGES-020 | Fetch all live sitemap entries and the demo after deploying Pages. Compare document text, anchors, link destinations, OpenAPI and agent files with the local Pages build. Run `test:pages -- --live` in Chrome. | All 102 canonical URLs and the demo loaded. Text, anchors and 6,231 links matched. The OpenAPI document, sitemaps, robots and both LLM files matched byte for byte. Search, navigation and demo isolation passed. |
| KIVRI-GITHUB-020 | Compare the annotated tag with the verified main commit. Fetch the source tarball and all three public release assets without credentials, including the archive URL resolved by CocoaPods. | The tag points to `b0bd821`. All 678 files and executable flags matched the tested snapshot. The release was marked latest. Its notes, both packages and SHA256SUMS matched the local build. The packaged CLI passed `test:init` against the source downloaded from GitHub. |
| KIVRI-NPM-020 | From a credential-free environment, check both npm tags, direct tarballs, registry integrity and attestation payloads. Compare the workflow path, tag, repository, owner, run and source commit. | CLI metadata appeared before its archive. Within about five minutes both latest versions were 0.2.0 and each download matched the GitHub asset. Both provenance statements identify `publish.yml`, run `51367950837`, attempt 1 and commit `b0bd821`. The npm website returned HTTP 403 to the HTML checks. Version checks used the public registry and npm CLI. |

## Hermes delivery on 2026-12-23 <a id="hermes"></a>

All runs used disposable profiles, a loopback API, synthetic data and separate signing and approval identities. [Reproduction](mobile/README.md#hermes) · [metrics](../../METRICS.md#hermes).

| ID | Reproduce | Observed |
| --- | --- | --- |
| KIVRI-HBC-COMPILER | macOS arm64, Node 24, Hermes v98. Compile the timer twice, edit the label and color, try a compiler build with and without the old bytecode as input. Inspect the resulting strings. | The smaller experimental output retained removed strings. The CLI uses clean builds. Repeated clean compilation of identical input produced identical bytes. |
| KIVRI-HBC-DECODE | Generate six pairs per platform and compare bytes against `@hot-updater/bsdiff` 1.2.10. Apply each with the actual Kivri decoder and the C++ or Kotlin control from the pinned React Native package. Validate an unchanged source, signed digests, truncation, invalid length, changed base, altered patch, wrong target and recovered content-defined blocks. | 12/12 byte-identical deltas. The first implementation re-read the full cache and was slower. Retested one-pass output with and without the reference, then five paired series. During Android tuning compared a byte cursor and a second buffered stream. Direct decoding saved a buffer without introducing a custom stream. Host-only Foundation and JDK 17 results exclude the bridge. |
| KIVRI-HBC-IOS | Xcode 26.6, arm64 iPhone 16 Pro Simulator, iOS 18.6, React Native 0.87.1 Release. Capture the standard Xcode output. Update the session length, follow with a tiny edit and continue to v12. Skip three versions before v16. | The first delta was 5,982 B for 1,468,674 B. The next 168 B were in the proof. v16 used the 67,047 B embedded-base patch. All 12 consecutive launches reported ready, at most 612 ms from the command. |
| KIVRI-HBC-ANDROID | Same scenario with Gradle 9.4.1 on an isolated AOSP API 35 arm64 emulator and the stock bundle task. | The first delta was 4,868 B for 1,175,060 B. The next 184 B were in the proof. v16 used the 63,571 B embedded-base patch. All 12 consecutive launches reported ready, at most 531 ms from the command. |
| KIVRI-HBC-HOST | In an early instrumented iOS run, send a diagnostic request around a JS reload. Check the crash report, the launch journal and the next signed release. Remove the extra probe and defer the startup receipt to the new host. | One SIGABRT during React Native networking setup after v6. The loader returned to confirmed v4 and later reached v7. No recurrence in clean runs. The exact cause is unconfirmed. |
| KIVRI-HBC-FALLBACK | On both platforms return 503 for just the v17 patch, flip a byte of the v18 patch, then hold the v19 patch response for 3.4 s. | Both rejected patches fell back to verified blocks within the same transfer. No delivery failure was counted. At 2.4 s the old screen was usable. A late staged v19 became ready after reopening. Rejected transfer bytes count toward usage. Savings bottom out at zero. |
| KIVRI-HBC-RECOVER | Return 503 for the v20 patch and all blocks, omit the push, open twice, retry once more, then restore service. | The first visible attempt remained pending. The second exhausted the retry. No duplicate failure on the third opening. Both platforms later reported ready for the same v20. The iOS journal advanced its floor from 19 to 20 after recovery. No APNs or FCM delivery was assumed. |
| KIVRI-HBC-NET | Compare a first delivery on the same clean binaries and signed release. Alternate five runs per platform and mode at 20/30, 4/90 and 1.5/160 Mbps/ms. For the block-only mode strip only the optional block lengths and patch hash hints. Use a separate response queue per platform. | 30/30 delta and 10/30 block transfers reported their download within two seconds of resolve. All 60 eventually reported ready. This is a local shaped link between two Kivri versions of the transport. |
| KIVRI-HBC-RETEST | Repeat all 60 network tests after accounting for asset overlaps and removing the redundant Android buffer. Build twice with Gradle configuration cache, then install the optimized APK. | A hand-built HTTP test endpoint correctly failed the deploy local-link guard. Used push on the isolated device proxy. Packaged deploy is checked on managed Staging. Both native builds captured their bases. Same 30/30 vs 10/30 result. First delta 6,035 B on iOS, 4,866 B on Android. The next 170 B and 165 B needed no GET, including the R8 build. A subsequent external 54,919 B and 46,651 B patch restored v3 on both platforms. |
| KIVRI-HBC-START | Install the previous and current Release example in a balanced order, five cold opens per install, discard the first. Verify the SDK path in native autolinking before comparing. | A stale native path invalidated the first control build. After a clean rebuild 96 of 120 launches entered the statistics, all responses were 423 B. Android p95 before the first request rose by 39 ms. The p95 of first draw decreased. |
| KIVRI-HBC-SIZE | Assemble an arm64 APK with and without shrinking. Check runtime dependencies, repeat after excluding unused codec and language libraries and install the minified APK. | R8 increase 24,056 B and 597,492 B without shrinking after dependency pruning. The next build increased by 24,244 B and 597,684 B. After the last transport selection change the increases were 24,504 B and 597,944 B. The optimized app applied a subsequent inline patch. These are sample sizes, not store download estimates. |
| KIVRI-HBC-APK | Check the packaged license files and memory use with large confirmed bundles. Try plain random reads, four local buffers, then the same file channel for normal and uncompressed APK sources. | The original mapping increased peak RSS by a median 18,418 KiB for the large catalog, compared to 10,250 for the reference. Direct seeks slowed typical changes. The buffered prototypes reduced that increase to 10,844 and 10,988 KiB in two short series. APK metadata dropped dependency notices by default. A dedicated 4,524 B compressed asset survived both Release builds. Final size increases 29,157 B with R8 and 602,597 B without. |
| KIVRI-HBC-INFRA | Run the isolated restricted production fixture with Console, SQLite and PostgreSQL. Rebuild and restore, test object failure, encrypted backup verification, review resumption and multipart proxy upload. | An outdated test expected an earlier release on the main screen. After opening Release history with Enter both configurations passed, four archives each, a 2,173,360 B upload through each proxy, no errors in 1,400 requests. This fixture uses standard packages. Patch references are covered by HBC-03. |
| KIVRI-HBC-RUNTIME | Compile both original decoders using Xcode for iOS Simulator 18.6 and Kotlin plus R8 for Android 15 ART on the isolated ARM64 emulator. Run the same paired file tests, three series in each environment, four warmups and 30 measured pairs per case. | 2,160 timed results verified. Kivri median for five typical changes 5.55 ms against 6.21 on iOS, 11.03 ms against 11.68 on Android. On the catalog Android p95 was slower, 76.01 ms vs 66.38. These measurements exclude the RN bridge and network. |
| KIVRI-HBC-WINDOWS | Repeat the host and ART suites after adding positional reads and testing a non-zero base offset inside a synthetic APK. Attempt out-of-bounds reads and a short file. Verify closure of the stream and equality with the source and output digests. | JVM 1,800 measurements and ART 1,080. All file checks passed. On ART all six medians were below the control. On JVM the catalog p95 was higher, 191.94 ms against 183.06 ms. An intermediate harness run repeated the paired mode because the shell consumed its argument. Its output is excluded. Mode is now read before argument expansion. |
| KIVRI-HBC-COLD | Run one verified update in each fresh ART process on Android 15. Alternate 60 pairs for a label change, skipped releases and a large catalog. Use android.util.Base64, compare processed output, input integrity, VmHWM and ART allocation counters. Repeat all 360 after changing the reader. | For the 7.88 MB case the median increase in peak RSS fell from 18,418 KiB to 10,988 KiB. Control 10,236 KiB in the second series. Kivri median and p95 were lower for all three changes, including 91.15 and 107.20 ms against 98.58 and 117.20 for the catalog. These figures do not measure app startup or radio use. |
| KIVRI-HBC-REBUILD | Rebuild both controls and the candidate on iOS 18.6 Simulator and Android 15 Emulator, inspect the installed binary and DEX contents, compare 240 cold launches in alternating blocks. | 48 measured launches per build and platform after warmup. Responses stayed at 423 B. First request p50 rose 4 ms and 4.5 ms respectively. Android first draw p50 438.5 to 441 ms, p95 566 to 599 ms. The previous run had lower p95 with the change. |
| KIVRI-HBC-START-R8 | Compare two SDKs with and without shrinking on a dedicated Android API 35 emulator. 20 balanced rounds, four installs per round, nine cold starts per install, one excluded. Record process memory after each block. | One 423 B resolve per launch in all 720 runs. First draw p50 399.5 to 398 ms without R8 and 394.5 to 395 ms with R8. P95 moved in opposite directions, +11 and −13 ms. Paired bootstrap intervals include zero. Median PSS increased 572.5 and 101 KiB respectively, measured at rest. |
| KIVRI-HBC-RECHECK | After changing inline priority and fallback, rebuild both Release apps with the same profile. Repeat 240 paired cold starts. | Xcode initially used the old control's Pods project. After a fresh pod install the build included the patch source. Both native executables and both DEX sets matched the preceding candidate. 240/240 returned 423 B with no download. Per variant, 48 measured starts on each platform. Android first draw p50 430 to 425 ms, p95 567 to 571 ms. |
| KIVRI-HBC-FINAL | Rebuild iOS Release and Android arm64 with R8 and the final decoder, then publish six new versions. Flip a byte on v4, hold v5 for 3.4 s and return 503 for v6 on two opens. | Both platforms confirmed 6/6. Initial patches 5,905 and 5,402 B. v2 used 170 and 168 B in the proof. v4 needed 23 and 22 verified blocks after the bad patch. Previous screens remained available on v5 and the next open needed no more bytes for it. v6 recovered on the same release. Five ready receipts preceded download receipts, covered by HBC-09. |
| KIVRI-HBC-PAIRS | Feed raw iOS, Android and host logs to patch-results.mjs. Recalculate times and memory independently with Python. Remove a row, duplicate a row and repeat a log path. | The summaries reproduced all 35 rows across the three modes to within 0.0005 ms. All three malformed inputs were rejected without emitting a partial table. |
| KIVRI-HBC-NET-CATALOG | Fresh arm64 Release for iOS Simulator and Android with R8. Add 4,000 deterministic records, skip v1 and compare first delivery of v2 with and without patch metadata at 4/90, 1.5/160 and 0.75/220 Mbps/ms. Three repeats per mode, channel and platform. | Excluded a preliminary two-mode test because 14 shared blocks were misattributed by the test proxy. Separate data sets fixed the accounting. The two earlier small-update tests had no shared blocks. Verified received bytes against the signed artifact and the SDK receipt. The patches were 196,787 and 191,967 B. 12/18 first-open confirmations with patches and 0/18 with blocks. The other 24 runs confirmed after reopening without fetching files a second time. At 2.25 s from the OS command iOS still showed the launch screen in one capture. The SDK limit starts later. |
| KIVRI-HBC-BYTES | Extract the embedded bytes from the actual Release app and APK. Reassemble the local targets from the server blocks. Run hdiff on the six pairs per platform and the two embedded-to-catalog pairs. | All 14 outputs matched the originally signed patch bytes, including both inline patches and both v4 patches before corruption at the proxy. The controlled file benchmark separately covered 12/12 pairs. |
| KIVRI-HBC-NOTICE | Repeat the four-way Android startup check using the APKs with bounded file reads and bundled notices. Eight rounds, 288 cold opens, the first per installation excluded. | First draw p50 532.5 to 521.5 ms without shrinking and 456 to 493 ms with R8. P95 765 to 807 ms and 754 to 807 ms respectively. Both paired intervals for the median include zero. Measured on an emulator subject to host load. |
| KIVRI-HBC-INSTALLED | Keep the same confirmed v6 in app storage and replace only the APK between 20 balanced rounds. Check 720 cold opens, including the first after each installation. Compare time over 160 starts per variant. | Exactly 720 responses of 423 B, no events or blocks. With R8, first draw p50 467.5 to 469.5 ms, p95 649 to 660 ms, median PSS +61 KiB. Without shrinking, first draw p50 448.5 to 476 ms, p95 643 to 659 ms, PSS +454 KiB. Both paired intervals include zero. Needs a physical device. |
| KIVRI-HBC-CONSOLE | Open Analytics with Enter on the local Chrome demo in EN, RU and DE, both themes, at 1,360, 390 and 320 px on macOS arm64. Check the three usage totals, keyboard focus, document and label widths. | All 18 views showed localized savings, 89.33% for the demo. No additional network calls, overflow or axe violations. Near-full savings are separately tested against a live local API in HBC-06. |
| KIVRI-HBC-REPORT | Open the offline report directly and after extracting the portable ZIP with Chrome. Switch the app, platform, network, decoder, percentile and recovery views via keyboard at 1,360, 820, 390, 360 and 320 px. View screenshots and CSV links. | Per run, 151 layout states, 21 axe checks, 23 local links, zero issues or external requests. Confirmed the data ZIP checksum list. The chart uses the network interval for each scenario. The simulator launch screen is separate. |
| KIVRI-HBC-DOCS | Start a fresh Docs MCP server on loopback. Read the updated public guides and CLI help over POST, following continuation offsets. | 99 guides. Seven content checks passed. No connection to a deployment or customer data. |

## Packaged Console on 2026-12-23

| ID | Reproduce | Observed |
| --- | --- | --- |
| KIVRI-RECOVERY-IOS | Release timer, iPhone 16 Pro simulator iOS 18.6, RN 0.87.1 Hermes, Xcode 26.6. Enable push, startup and foreground on a fresh runtime. Use a test-only loopback proxy and an injected handlePush hint. See [procedure](mobile/README.md#recovery). | v1 waited after push and one opening. Next failed opening counted one network error. With a 3500 ms delay the current timer laid out at 1997 ms from resolve reaching the proxy. The package was ready at 3706 ms. Dropped ready left the server staged until next opening. v2 downloaded one 66106 B block, reusing 902198 B. Interrupted trial returned to v1. A 700 ms delay still opened v4. A slow retry of v5 staged at 3577 ms, no failure. Killing a late v6 left the first attempt on disk. A later unsuccessful opening counted one incident, eventually recovered on v6. No APNs or physical device. |
| KIVRI-RECOVERY-ANDROID | Same Release timer and fault sequence on a private ARM64 AOSP Android 15 emulator, API 35. First build detected conflicting Android home settings, used one temporary SDK user home. Built with Gradle 9.4.1 and JDK 17. Verified test APK signature. | Same 16 visible screens and 15 attempted receipt sends as iOS, including one lost ready. Current timer laid out at 2041 ms and kept counting through staging at 3840 ms. v2 used 65353 B over the network and 908507 B from cache. Forced stop before ready reverted to v1. v4 recovered the installation. Slow v5 retry displayed v4 at 2075 ms and staged v5 at 3605 ms without a failure. Interrupted v6 followed by a network error, later push, then confirmation produced one recovery. No FCM or physical device. |
| KIVRI-RECOVERY | Local Chrome, macOS arm64. Open Analytics → Recovery, expand with Enter, change to waiting and back with Space. Inspect 1250, 390 and 320 px layouts in both themes. Reopen offline. | Desktop focus stays on the selected group. Mobile uses one selector, the path to the v3 confirmation stays readable. v1 shows a later v2 confirmation. v3 has a different runtime. The counts are demo fixtures, not a rollout. |
| KIVRI-BUNDLE-COMPARE | Chrome and Node 24.24.0, macOS arm64. Try bundle compare on a fresh two-platform Staging checkout with zero, one and two signed versions. Send 20 launch reports per version and two duplicates, with three failures for v2. Repeat on 13 releases per platform with 1, 7 and 365 days. | Both low-sample outcomes used five lines without a verdict. The 20th report switched to regression, 3/20 vs 0/20 and +15 pp. v13 selected v12 and v10 selected v9. Misses, disabled and mandatory versions, reverse order and v1 as a baseline passed. Synthetic reports only. No changes to rollout or history. |
| KIVRI-APP-BASELINE | On macOS arm64, pack both ac1d246 and the candidate from scratch. Open empty Staging on iOS and Android at three widths and in three languages. | 9/18 correct examples originally, 18/18 with the candidate. At 320 × 840, the original Android block ended at 1,172/1,217/1,193 px in EN/RU/DE and the revised one at 778/810/810. The later intermediate version in KIVRI-EMPTY showed both commands before the picker was introduced. |
| KIVRI-OFFLINE-DEMO | Inspect the local review files in Chrome, macOS arm64. Open the two-width comparison, inspect a full-size capture, follow a guide and navigate back to Console. | Russian captions and separate baseline labels. The desktop and phone layouts fit the viewport. The local demo embeds the same screens and fixtures in one script, with file links and Russian as default. The release build uses separate scripts. This file preview is separate from the deployment kit. |
| KIVRI-EDITORS | Local Chrome, macOS arm64. Open the four dialogs at 1360, 390 and 320 × 840 on the original and updated demo. Inspect Russian labels, long hashes and the English and German translations. | Four initial inputs each for the flag and config editors with no scroll. On the original ac1d246 sample at 320 px a Russian reviewer needed 335 px of scrolling and the two editors needed 319 and 383. The revised sample needed 260, 0 and 0 respectively. The archive digest is still accessible. Long real metadata and other device heights can require more scrolling. |
| KIVRI-PACKED-FLAG | Local Chrome at 320 × 840 on macOS arm64. Use the archive on a temporary app, start the iOS Staging Console and create payInApp. Set the rollout to 90%, audience tier pro and owner Checkout. Reload and sign in. | Four inputs on entry. The preview and saved fields matched, including fallback. The full navigation, static file isolation and interactive release checks passed. Stopped the temporary service and undid init. |
| KIVRI-EDIT-PTY | Node 24.24.0, macOS arm64. Install offline, init a temporary RN app and deploy a signed input at 5%. In a terminal request 25%, press Enter. Repeat and edit the message from a second process before accepting. Submit again. Disable, repeat, use the stale revision, enable and search. | Enter preserved revision 1. The second process wrote revision 2 and the first saw 409. Confirmation applied 25% in revision 3. Repeated and stale requests preserved revision 4. Search returned the enabled revision 5 with the original package hash. Both temporary services stopped and the connection was undone. |
| KIVRI-EMPTY | Install the CLI tarball on macOS arm64, open two empty deployments in local Chrome at 1360, 390 and 320 × 840 in English, Russian and German. Compare the command with the actual platform and count the header once. | Before the change Android showed iOS in 9 cases. All 18 examples now match. The Russian sample with the heading dropped from 104 words in the two-command prototype to 31. At 320 px the first block ends at 810 px instead of 1381. Copy fits on all three locales. Measurements depend on app names, fonts and viewport. |
| KIVRI-PACKED-SECTIONS | macOS arm64, Node 24.24.0 and local Chrome. Install the CLI tarball offline with a fresh HOME, init two platforms, preview, decline and confirm an interactive deploy at 5%. Open iOS Staging v1 and history, visit all six tabs, request the same named assets on the device port. | The message and rollout matched the submission. One script loaded initially, eight in the first split build and twelve in the final build. All scripts returned 200 on the Console port and 404 on the isolated device port. Stopped the service and undid init. Prepared input only. |

## Console on 2026-12-22

| ID | Reproduce | Observed |
| --- | --- | --- |
| KIVRI-SCREENS | macOS arm64, local Chrome. Compare the archived ac1d246 sample and the changed six tabs at 1360 × 900. Inspect labelled controls, images at mobile widths and both themes. | Closed details included 19 hidden controls in an initial count. After filtering, three runs on the original gave 918 words and 136 visible controls. The revised sample gave 359 and 95, with one primary action at most per screen. These counts measure initial content, not human task time. |
| KIVRI-FORMS | At 1360, 390 and 320 × 840 in the English local demo, open review, upload, flag and config with Enter. Inspect the visible inputs, buttons and scroll area. | Before simplifying the dialogs, flag and config showed 11 and 10 fields. The 320 px viewport needed 279 and 377 px of scrolling. The approval action was below the fold at all three widths. Upload fit at each width. |

## Local CLI on 2026-12-22

| ID | Reproduce | Observed |
| --- | --- | --- |
| KIVRI-DEPLOY-PTY | macOS arm64, Node 24.24.0. Install the CLI tarball offline in an isolated two-platform fixture. Run init with a dry run first, then console --check, deploy --plan, a Staging preview at 5% and deploy -i with a prepared bundle. Select iOS and press Enter, then repeat with yes. | Both runs before and after the output revision left preview history empty. Enter cancelled, yes created v1. The revised preview printed six lines including both warnings, down from 27. No native build or real device. |
| KIVRI-BUNDLE-HISTORY | From the same revised fixture, submit Android v1 and 12 more distinct bundles per platform, including mandatory and disabled updates. Use bundle list and bundle show. | 13 ordered labels per platform. All 24 additional signed submissions matched their history, hashes, messages and rollout. Limits 3, 10 and 100 returned 3, 10 and 13 rows. Stopped the temporary services and undid both connections. |

## Kivri 0.1.3 on 2026-12-22

| ID | Reproduce | Observed |
| --- | --- | --- |
| KIVRI-NPM-013 | On macOS, compare the npm package pages with their 0.1.3 versions, including Repository, Homepage and the Versions tab. | The CLI page and the SDK 0.1.3 page linked to madreir/kivri. The SDK page without a version initially showed 0.1.2 with the previous owner even after the 0.1.3 page listed the new version as latest. |
| KIVRI-TRUST-013 | In Chrome on macOS, check the Trusted Publisher list under Settings for both packages and compare it with the release workflow. | The old connection was already absent from the SDK. npm confirmed its deletion for the CLI. Each list showed only madreir/kivri, publish.yml, npm-production, Valid, with npm publish and npm stage publish. The SDK page now showed 0.1.3 and the new links. No new release was triggered. |

## GitHub owner rename on 2026-12-22

| ID | Reproduce | Observed |
| --- | --- | --- |
| KIVRI-GH | In Chrome on macOS, check the About link and release descriptions against the public GitHub API. Compare existing releases before and after the link update. | About uses the new Pages address. Only 12 Pages URLs changed across the three descriptions. All nine assets retained their IDs, sizes and digests. The latest release is still v0.1.2. Reading both npm publisher settings required a new one-time code. No trust changes or uploads. |

## Rovi Console on 2026-12-21

| ID | Reproduce | Observed |
| --- | --- | --- |
| ROVI-01 | On macOS arm64, visit the landing page in Chrome via Astro dev and via the static preview. Open the demo in Russian at 1360 px, German at 390 px and English at 320 px. | The first dev URL returned 404 for the directory index. The preview hook now serves the entry with its original CSP. Both previews show Rovi and the selected language. After reducing the select padding, Production is fully visible at 320 px. All data was simulated. |
| ROVI-02 | Compare the local README with the tree fetched from the default branch of denbka/rovi. | After HTTPS authentication failed, the configured SSH account pushed 95c2438. Remote HEAD pointed to main. Its tree held only README.md, matching the local blob. |
| ROVI-03 | Visit the [deployed site](https://madreir.github.io/kivri/) on macOS with Chrome and Node 24. Follow the README links, then inspect each URL from sitemap-0.xml. | 22 sampled URLs returned HTTP 200, including the demo, Markdown, OpenAPI and Open Graph image. All 102 sitemap URLs responded successfully with the expected language, canonical URL and en, ru, de and x-default alternatives. Only static resources were requested. |

## Review of 0.1.0 on 2026-12-20

Local macOS arm64 with Node 24.24.0, React Native 0.87.1 and Hermes. The iOS 26.5 iPhone 13 mini simulator and Android 14 ARM64 emulator used disposable keys, homes and data. Android used a smaller temporary data partition to fit the available disk. No physical device, public push service, customer data or live notification endpoints.

| ID | Reproduce | Observed |
| --- | --- | --- |
| RECHECK-01 | Inspect the signed preview at 390 px and the Russian module, flag and regression views in temporary Chrome sessions. Run both native journal scripts. | Hash, audience and both actions were visible. Objective-C on macOS and Kotlin on the JVM passed. The JVM test substitutes file I/O. |
| RECHECK-02 | Run the restricted Docker profiles twice with the console, image inventories and the simulated S3 mirror. Restore and resume review. | All four runs passed. No errors in 2,000 resolve, 400 settings and 400 comparison requests. Services and test volumes removed. See [measurements and remaining vendor records](../../VERIFICATION.md). |
| RECHECK-03 | Build Release for both targets with the example fixture and packaged SDK and CLI. Verify the temporary APK signature, start the timer, break and restore the Android connection and cold launch each update. | Both showed 25 → 15 → 45 → 15 minutes. Six downloads and confirmations. The Android timer kept running during the connection error and retry. iOS confirmed sequence and floor 3. |
| RECHECK-04 | Repeat with the two-module fixture and signed flag. Update each screen, roll back Training, stage the unhealthy candidate and relaunch. Finish with the repair and local screens. | Each runtime progressed from 1 to 7. At 4, Training 1.0 ran with Progress 1.1. Both rejected 5 before ready and reported DeploymentFailed on recovery to 4. Versions 6 and 7 confirmed. The selective rollback fetched 3,026 bytes on iOS and 3,048 on Android. |
| RECHECK-05 | Use an isolated copy with automatic delivery and delay the local resolve response by 700 or 3,200 ms. Check the first screen, warm resume, pending receipt, restart and offline Android launch. | Android initially showed a ready status for a staged update. After the SDK fix and a Release rebuild on both targets, fast v1 appeared on opening. A delayed update left the existing timer active and displayed the verified version and transfer. Six confirmations across both targets. Android warm resume preserved the countdown. The timing budget covers SDK waiting only. Push hints were simulated in tests. |
| RECHECK-06 | Run `node infra/qa/management-history.mjs` three times with a synthetic 250-release history. Alternate full and selected Prisma reads, then pad each manifest with 64 KiB of JSON whitespace. | All response objects were identical. Padded p95 fell from 165.72–174.35 ms to 6.13–6.45 ms. This excludes HTTP and authorization. |
| RECHECK-07 | Start a fresh Docs MCP demo. Load the landing page, multilingual CLI guides and llms.txt. Initialize MCP via loopback and list the tools. | English, Russian and German included the late port recovery instructions. The client parsed the event stream and received search_docs, read_doc and get_cli_help. The temporary server stopped. |
| RECHECK-08 | Use stockApp in an isolated npm checkout. Install the final CLI tarball, run init with dry run, setup and check, build both Release apps, install once and push v1 and v2 separately. Cold launch each before and after application, stop the API, relaunch offline, resume, undo and refresh dependencies. | Each platform switched from Local bundle to Signed update and Second update. All four updates reported download and success. Offline v2 remained visible. Reopening kept the endpoint and history. Undo restored six files byte for byte, removed three additions, kept App.tsx and stopped the service. An offline npm install removed the SDK and tsc passed. No physical devices. |
| RECHECK-09 | Run `sh infra/edge/check.sh` with the disposable certificate and local upstream. | Allowed device requests passed. Private routes, method checks, header filtering, 413, 429 and suppressed proxy logs passed. No public domain. |
| RECHECK-10 | Run the seven synthetic rules in [promtool](../../DEVELOPMENT.md#дополнительные-стенды). On an isolated Compose project with the restricted API, Prometheus and Grafana, check the provisioned dashboard, stop only the fixture API, then start it again. | Configuration and rules passed. Metrics returned 401 without a token and 200 with the designated token. All seven dashboard queries returned numeric results. Observed pending at 17.7 s, firing at 76.8 s after the stop command. Observed inactive 15.8 s after starting, up at 1, active alerts at 0. No external notification receiver. Removed the test services, networks and volumes. |

The separate presentation was checked offline in Chrome. Thirteen slides at ten viewport widths from 320 to 1,920 px passed. Checked timer pause, delay and reset, keyboard navigation, the last slide, the synchronized audience window, the eight printed pages of the talk and Q&A, and no outbound requests. All PowerPoint notes and timings were checked after export. Both tables remained editable. The handout PDF was rendered and checked separately. The separate A4 script passed text checks for each timed segment and answer. All eight pages were rendered for review, with fourteen bookmarks and a pilot worksheet. Repeated the browser check after extracting the presentation archive. No physical projector or Microsoft PowerPoint session.

Fresh Release runs used prebuilt React Native CocoaPods and offline Android build dependencies. Gradle warned about future compatibility, and Metro fell back to resolving two imports as files. All temporary simulators, emulators, services and fixture data were removed. The delayed response test was confined to a temporary copy. It did not modify the shipping protocol.

These are recorded release exercises from local builds. Previous runs reflect the client and API used at the time, including earlier device endpoints. Use the [E2E catalog](e2e.md) for automated suites and the run history. The scenarios below use isolated environments. Keep evidence private and record only anonymized results here.

## React Native timer

2026-12-18, local macOS arm64, Node 24.24.0, npm 10.9.7, React Native 0.87.1 and Hermes. Run the [sample](../../example/README.md) with a new test simulator or emulator. The loopback server uses strict delivery, signed configuration, encrypted temporary storage, separate CI and review credentials and a disposable database. No physical devices, external delivery service, real user data or production credentials. Byte counts below are SDK counters from one run. They exclude transport overhead and can vary by build.

| ID | Reproduce | Observed |
| --- | --- | --- |
| TIMER-01 | Install the example with lifecycle scripts disabled. Run npm ls, audit, signature checks and React Native config. Run tsc, lint and Jest. | The lock dropped from 1,032 to 1,007 entries, including the root and local SDK. Autolinking selected NowPush and safe area context. All 974 installed registry packages had verified signatures and 258 had attestations. No npm audit findings. TypeScript, lint and nine tests passed. |
| TIMER-02 | Run the demo for both platforms. Build iOS Release on Xcode 26.6 for an iPhone 13 mini simulator with iOS 26.5. Enter ios three times with checks and cold launches, then compare stats and the native journal. | The 25-minute timer changed to 15, 45 and 15. All three versions reported Downloaded and DeploymentSucceeded. The journal confirmed v3 with floor 3. The first run downloaded 961,946 bytes for v1. Both v2 and the signed rollback downloaded 65,554 bytes and reused 896,392. |
| TIMER-03 | Run the Android demo on a fresh Android 14 ARM64 emulator. Map the printed port and build Release with Gradle for arm64-v8a. Verify the APK with apksigner, install once and repeat the three releases and cold launches. | The app showed 25 → 15 → 45 → 15 minutes. All three versions reported download and success. v1 downloaded 966,674 bytes. v2 and v3 each downloaded 65,117 bytes and reused 901,557. The APK used a disposable key. The first lint run required an explicit loopback subdomain policy. The final build passed with includeSubdomains false. |
| TIMER-04 | Start the Android timer, remove adb reverse and request an update. Reconnect and retry. Switch among all languages at 360 × 800 dp and use German at 320 × 600 dp with 1.25 font scale. | The timer kept running during the error and retry. v1 staged with a restart prompt. Controls wrapped on the narrow screen, and scrolling exposed the transfer details. The port mapping, test app and temporary emulator were removed. |
| TIMER-05 | Publish one platform while another native build uses the same template. Compare the embedded and OTA presets. Repeat using independent Metro entries. Run the separate module demo for both platforms and request one release each. | A shared preset could change while Gradle was still bundling. After isolating both entries, the embedded preset stayed at 25. Both module bundles compiled and one candidate per platform was approved. This module check stopped before device installation. Metro used file resolution for two dependency imports. |
| TIMER-06 | Rebuild after separating both Metro entry points. Run Release on a fresh iOS 26.5 simulator, inspect each pending and confirmed journal entry, then repeat the documented npm command with the simulator UDID. | The clean Release and both subsequent bundles ran. v3 restored the 15-minute screen at floor 3. Downloads were 961,118 bytes and twice 65,870 bytes with 895,248 reused. The initial concurrent build and boot exhausted local disk space. After cleaning disposable builds, the standard CLI build installed and ran successfully. The optional CLI flags for a prebuilt binary and a custom build folder failed at installation, so use the default Xcode output path. |
| TIMER-07 | In a clean checkout without SDK dist, run the [manual setup](../../example/CODEPUSH_SETUP.md) on iOS against temporary loopback Staging. Use a CI token scoped to the app, a separate settings key and a temporary CLI home. Preview, push and list two editions, restore the first hash under v3 and disable the profile. | The SDK was copied, the native loader matched the profile, both previews were signed and matched the actual uploads. Simulated storage confirmed all three bundles. Disabling restored the empty profile. HTTP was allowed only for this local test. |
| TIMER-08 | Start the Docs MCP demo with the fresh build. Read the sample-app section in all languages and follow its citations. Inspect the landing tab and copy action at 29 widths between 320 and 1,600 px per language in Chrome. | All 87 layouts fit. At 320 px a line break split an option. After grouping options, each stayed intact. The smallest measured gap between tabs and the copy control was over 16 px. The copied command, guide, Markdown, full text and MCP citation matched in all three languages. |
| TIMER-09 | Generate CycloneDX reports from the clean checkout, pack the kit and check its inventory. | The first pack correctly rejected an absolute local SDK path expanded by npm. After checking the source and restoring the relative reference, packaging passed. The example report has 1,006 components including @now-codepush/sdk 0.1.0 at file:../sdk. |
| TIMER-10 | Verify the SHA-256 of the sample kit and run the complete kit script in a fresh directory. Rebuild both sites with separate example origins and rerun browser and MCP checks. | The archive had 1,267 entries including the contents manifest. All five dependency checks, tests, demos, site builds, the new consumer and offline publishing dry runs passed. Both npm packages reproduced byte for byte with file creation masks 077 and 022. The split build needed its own site installation after an Astro cache error with linked dependencies. A clean site install passed with 11 MCP tests and Chrome in all languages. |

## One-command signed updates

2026-12-18, macOS, Node 24.24.0, npm 10.9.7, React Native 0.87.1. A temporary copy, separate HOME, fresh SQLite database, short-lived test keys and strict loopback API. No native build, device launch, real AWS call or production traffic. Durations include the CLI process and Metro. These individual measurements do not establish throughput.

| ID | Reproduce | Observed |
| --- | --- | --- |
| METRO-01 | Pack the SDK and CLI. Use the template and offline install in `infra/qa/mobile/prepare.mjs`. From the temporary app run iOS init, record the fingerprint, link the project with a separate PEM, run doctor and preview. Submit by name and version under scoped CI access and repeat offline with the expected hash. | The installed CLI archive matched the packaged tarball byte for byte. The server verified the signature and held the 241,316-byte Prod candidate for independent approval. The three hashes agreed. Initial preview took 4,359 ms, warm upload 851 ms and offline check 860 ms. |
| METRO-02 | Add Android to the same checkout with its own app, deployment, runtime, signing key and CI scope. Repeat the preview, two-argument push and offline check without the version. | Android Staging accepted the signed 243,133-byte ZIP without an extra approval. The hash and recorded fingerprint matched. The three runs took 3,764, 945 and 989 ms. Both platforms also passed the explicit dry-run forms in an earlier run. |
| METRO-03 | Start `npm run demo:mcp -- --fresh` on loopback. Compare all four help topics with the installed command source. Read the one-time setup and push section in all three languages and load the cited pages. | Topics matched CLI output. All three anchors resolved, the instructions included link, preview and push, and the pages returned HTTP 200. The demo was stopped after the check. |
| METRO-04 | In an empty checkout with spaces in the path, install both archived npm packages and React 18.3.1 offline with scripts disabled. Generate an app key with default settings, run init without a public key flag and link just the input directory and 5% rollout. From outside the checkout check offline and export, then unlink. | The RSA-4096 key stayed in the temporary user home, doctor passed and the local package hash, signing ID, target version and rollout matched the export. Unlink left the files intact. The minimal fixture deliberately omitted a separate settings pin and kept its SDK tarball outside the checkout. Doctor warned about both. |
| METRO-05 | Inspect the ZIP inventory and execute the full clean kit check with `KIT_VARIANT=push` and the expected SHA-256. Include the packaged overview and push help in the new-consumer check. | No local login files, links, private key files, database or dependency tree were packaged. The five installs, audit, signatures, example checks, verification, both demos, sites, MCP and Chrome passed. Both npm tarballs were byte-identical across file creation masks. Publishing was simulated offline with a loopback URL. |

## Localized guides

2026-12-18, macOS, Node 24.24.0, local builds, temporary keys and isolated SQLite. No public deployment, external notification or mobile installation.

| ID | Reproduce | Observed |
| --- | --- | --- |
| SITE-09 | In Chrome without JavaScript, open every guide from the combined build at 320, 390 and 1440 px. Compare the language, title, links and page width. Inspect the introduction, SDK, configuration and first release. | All 297 views matched their language and title without page overflow. Switched the variable table to a list to avoid scrolling past the first column on narrow screens. |
| SITE-10 | Start the Docs MCP demo with `--fresh`. Fetch every guide, Markdown file and full text. Read the SDK block reuse section in three languages. Request the old QA and roadmap paths as HTML and Markdown. | The 99 pages, Markdown files and three MCP citations matched. All 18 removed routes returned 404 on loopback. |
| SITE-11 | Use the CLI examples with a synthetic iOS bundle and separate CI, operator and approver keys. Verify preview, upload, promote, review, disable v2, sign a rollback, then review, disable and restore a flag. | Preview verified the signature. Production approval used revision 2. Staging rolled back to v1 under v3. Restore needed the action ID from `setting-history --status disabled`. After including that step a new review was pending. |
| SITE-12 | Parse all shell and JSON blocks. Run the offline signing example and `production:check` with temporary values for SQLite and bundled PostgreSQL, with and without the restricted profile. | 63 shell blocks and three JSON blocks parsed. The local package was signed without upload. All four configuration checks passed. No live container, volume or PostgreSQL service was tested here. |

## Delivery before the first screen

2026-12-18 on macOS. Isolated React Native 0.87.1 Release build on an iPhone 17 simulator with iOS 26.5. The fixture used the three [delivery options](../../site/src/content/docs/docs/sdk.md#delivery-timing), local HTTP, disposable RSA release and configuration keys and synthetic signed responses. Timings are local observations from individual runs.

| ID | Reproduce | Observed |
| --- | --- | --- |
| START-01 | Preload a verified pending bundle, open the app and leave the trial unconfirmed. Kill and reopen it. | React Native switched in the same process, the previous host could not confirm and the next launch returned to the built-in version with the sequence floor intact. |
| START-02 | Delay resolve by 700 ms and serve 942,290 bytes of JS in eight blocks. Observe the launch and check the journal. | The sampled frames showed the launch storyboard followed by the new screen. From resolve to ready the local receiver measured 957 ms. The journal confirmed v2. |
| START-03 | Delay resolve by 3.2 s, let the app stay open and restart after download. Repeat with a 1.1 s delay while moving the app to the background. | In the slow run the current screen was visible about 2.2 s after resolve. The next process confirmed v2. In the background run the patch remained pending on return and the session kept its previous screen. |
| START-04 | Delay client initialization to 5.7 s. | The iOS launch cover released automatically. The late candidate stayed pending. |
| START-05 | Run `sh infra/qa/mobile/journal.sh` and `sh infra/qa/mobile/android-journal.sh` with local build tools. | Both journal fixtures passed, including damaged candidates, recovery, failed writes and retired hosts. Android used JVM test storage. SDK Kotlin compiled against Android API 36 with RN 0.81.6, 0.87.1 and 0.88.1. |
| START-06 | Compile the Release host with Gradle 9.4.1, JDK 17, Android API 37 and RN 0.87.1. Simulate activity lifecycle events on the JVM. | Compilation passed. The first React activity held the starting window. Finishing, destroying the activity or reaching the safety timeout released it. |

These checks did not exercise external push delivery, production traffic, physical devices or a running Android host with the new loader. Test real background limits, custom startup UI, memory pressure and the first visible frame on each target before rollout.

## Local device API and site checks

2026-12-18, macOS, Node 24.24.0, local services only. Results below this section refer to earlier local builds.

| ID | Reproduce | Observed |
| --- | --- | --- |
| SITE-05 | Walk ordinary HTML links from the combined home page with a local HTTP client. Check the sitemap and fetch all Markdown links from the text index. | The client reached all 43 canonical pages in at most two hops. The 43 Markdown files linked to existing internal targets and section IDs. No script or MCP request was needed. |
| SITE-06 | In Chrome with JavaScript disabled, intercept both test origins and serve their separate static builds. At 320, 390 and 1440 px, open the product, documentation, SDK article, product again, then the guide index and SDK Markdown. | Every step used local GET requests. The landing sitemap listed three pages, the documentation sitemap listed 40. Public DNS, TLS and crawler indexing were outside this test. |
| SITE-07 | In a disposable copy add a draft, an article excluded from site search and a public article containing a hidden HTML comment. Build each case separately. Try invalid origins. | Both exclusions stayed out of Markdown, sitemaps and MCP. The draft had no HTML page. The search-excluded HTML page was marked noindex. The comment stopped generation. Remote HTTP, credentials and path prefixes were rejected. |
| SITE-08 | Inspect the footer and guides on Chrome across three locales, both color schemes and narrow and wide layouts. Sign in to the temporary local console and inspect releases, analytics, projects and the mobile menu. | The landing fit 336 combinations of width, locale and font. Eleven guides across nine widths and three languages fit the viewport. The outline at 1440 px measured about 202 px. Console checks covered 320, 390, 1024 and 1440 px. The account role and sample Android name fit the narrower navigation. |
| SITE-02 | Inspect the compact landing page in Chrome. Check all three languages, both color schemes and the SDK guide. Repeat at widths from 320 to 1920 px. | After shortening the Russian button and wrapping the CLI example, all 336 combinations of width, locale and font fit. The Russian page measured 1,637 px tall at 1440 px wide and 2,540 px at 390 px. The cache and delta refer to [one iOS text edit](../../site/src/content/docs/docs/sdk.md#block-reuse). |
| SITE-03 | In a clean checkout run the demo commands, type-check the hooks and try the release command with a temporary key, a synthetic bundle and `--dry-run --offline --input`. | The local demo and TypeScript check passed. The CLI signed the test package for 1% in staging and uploaded nothing. With no native profile in this fixture the CLI warned that app compatibility still needs checking. |
| SITE-04 | Start a fresh Docs MCP demo on loopback. Open the Russian landing page and call `read_doc` for `sdk`, section `block-reuse`. | The local landing showed both rounded sizes. The event stream returned the section with the exact byte counts and no contact banner. |
| SITE-01 | Inspect the earlier landing page and SDK guide in Chrome, in light and dark modes. Open the FAQ, check the rollout, local demo and the support links. | Checked English, Russian and German layouts. The offer follows the FAQ and appears before article navigation. No message was sent. |
| DEVICE-01 | Run `sh infra/edge/check.sh` against disposable Nginx and synthetic upstream containers. | TLS, method and path filtering, header removal, log suppression and request limits passed. |
| DEVICE-02 | Run `node infra/qa/history.mjs` with 250 synthetic releases and 200 requests per scenario at concurrency eight. | Local resolve p95 was 38.62 ms for a fresh installation and 45.50 ms for an up-to-date installation. Excludes remote networks and package downloads. |
| DEVICE-03 | Prepare both platforms with `npm run demo:mobile -- both`, check the Kotlin bridge with RN 0.87.1 and Android API 36, then run `sh infra/qa/mobile/journal.sh`. | TypeScript, both Metro bundles, Kotlin compilation and the Foundation recovery harness passed. Metro fell back to file resolution for two dependency imports. Kotlin reported deprecated registration and parameter names. No new native launch or physical device run. |
| DEVICE-04 | Run `node src/demo.mjs` and `node src/demo-modules.mjs` against the built SDK and server. Install all five projects offline with scripts disabled and package the CLI, SDK and site in a temporary copy. | A pending release stayed blocked until independent approval. Selective rollback kept the second module unchanged. Both demos simulated device restarts. The local package and kit builds passed. |

## License files

On 2026-12-18, the following checks passed on macOS with Node 24 and local Docker on Apple Silicon. They verify packaging and attribution. They do not establish ownership of contributions or cover all third-party licensing obligations.

| ID | Steps | Observed result |
| --- | --- | --- |
| LIC-02 | Verify the kit manifest, unpack both npm archives and inspect the SDK with `pod ipc spec`. Repeat packaging with older archives and their matching checksums. | Both packages contained MIT text. CocoaPods reported MIT and the file `LICENSE`. The previous archives lacked the license metadata and were rejected. A clean offline consumer installed both new packages. |
| LIC-03 | Build the server, backup, admin and Docs MCP images. Copy the license files out of stopped containers. | FSL matched the root file in all four. The console included dependency notices and Docs MCP included the MIT text for CLI help. For backup, registry metadata stalled, so the build used local OCI copies with the pinned Node and PostgreSQL digests. No workloads were started. |
| LIC-04 | Run `npm run demo:mcp -- --fresh` on loopback. Fetch the licensing guide and all three linked license files. Request an unknown license and private project files. | License responses matched the source files. Unknown and private paths returned 404. No production service was queried. |

## Projects on fresh databases

On 2026-12-17 the project lifecycle, scoped statistics and pending signed release scenarios passed on clean SQLite and PostgreSQL 17.12 instances. A separate local SQLite fixture created 20 two-platform projects and one standalone app. The standalone app had 50,000 running events from 10,000 reporting installations and 50,000 successful reports. After two warm-ups, 20 sequential authenticated dashboard requests on loopback measured 42.66 ms p50 and 43.87 ms p95. This exercise used Node 24.24.0 on macOS and excluded concurrent writers and real network traffic.

In Chrome on macOS, the Russian project overview at 1,350 px and the detail view at 390 px showed two synthetic projects, a signed release at 10% and a reported installation failure. The first full-page capture repeated part of the viewport. A direct capture at 390 px confirmed that the layout displayed each deployment once. No external traffic or physical phone was used.

## Post-review checks

On 2026-12-17 both isolated upgrade rehearsals passed using SQLite and PostgreSQL. The restricted Compose check with the admin proxy, encrypted backups and restore passed on both local disk and replicated HTTPS object storage. The container run used Node 22.24.0 on Docker Desktop, Apple Silicon. Each resolve sample used 500 requests at concurrency 10, with zero errors. Other local tests ran concurrently. These results exclude bundle transfer and do not establish [hardware requirements](../../site/src/content/docs/docs/server.mdx#server-sizing).

| Database and storage | Resolve p95 | Restore time for the test data |
| --- | ---: | ---: |
| SQLite and disk | 390.78 ms | 6.15 s |
| PostgreSQL and S3-compatible storage | 16.65 ms | 32.34 s |

On macOS, `sh infra/qa/mobile/journal.sh` ran the iOS loader with Foundation, a temporary storage root and a React Native bridge stub. During a denied write the fallback could not read a stale trial. After write access returned, the journal retained the failed trial and the last confirmed release. Damaging that release forced embedded fallback without lowering the sequence floor. The Android loader compiled against API 36 and React Native 0.87.1. This run did not exercise the changed loaders on a phone, simulator or emulator.

## Mobile

On 2026-12-16 we tested a React Native 0.88.1 Release fixture on an iPhone 17 simulator running iOS 26.3 and an Android API 35 ARM64 emulator. Each platform used an isolated app ID, deployment and runtime. A local test server signed settings with a separate key. Cases cover both platforms unless marked otherwise.

| ID | Steps | Expected result |
| --- | --- | --- |
| MOB-01 | Configure the Swift and Kotlin hosts with `init`. Build and launch the fixture. Set the preview flag to false and supply a signed caption. Open the first setup screen. | The preview disappears, the caption changes and analytics records an exposure for each key. |
| MOB-02 | Publish signed JS release v1 to the matching runtime. Launch the app, wait for the download event, then cold-start it again. | The running screen stays on the embedded version until restart. The v1 marker appears after restart and the server records `ready` for v1. |
| MOB-03 | Publish v2 with a visible trial screen that omits `ready()`. After staging, restart into v2, stop the process and relaunch. | The app restores v1, records one `crash` for v2 and never confirms v2. The stop simulates an interrupted launch. |
| MOB-04 | On Android, background the app. Enable the preview and change the caption to an object. Bring the same activity to the foreground. | The preview returns and the validator selects the local caption. The app records the new revisions without a process restart. |
| MOB-05 | On iOS, compile the fixture with the matching Hermes compiler. Publish signed v3 with `--input`, including Metro dependency images. Stage and restart. | The compiled bundle starts, displays the v3 marker and reports `ready`. |
| MOB-06 | After recovery, publish the next signed JS build, v4 on iOS and v3 on Android. Stage and restart. | Each platform confirms its new version and reports the matching release label. |
| MOB-07 | On iOS, change one visible label in v4 and publish v5. Keep the existing cache, stage the update and restart. | The app confirms v5. Download telemetry shows both fetched and reused bytes. This run fetched 41,917 bytes and reused 4,502,467. |
| MOB-08 | On iOS, time five cold launches per build from process start until the first usable screen commits. Compare the original binary, the integrated binary, signed JS and signed Hermes. | Each build reaches the usable screen. See [Hermes and cold starts](../../site/src/content/docs/docs/sdk.md#hermes-and-cold-starts) for the measured ranges and medians. |

After these device runs, Node.js regression tests verified that the settings verifier rejects the string `'false'` and rejects a proof that expires during verification. The final change was not rerun on the simulator or emulator.

## Infrastructure

Executed on 2026-12-16 in isolated Docker Compose projects on Docker Desktop (Apple Silicon). See [Operations](../../site/src/content/docs/docs/operations.md) for environment variables and commands. Use disposable databases, storage paths, deployment keys and loopback ports.

| ID | Steps | Expected result |
| --- | --- | --- |
| INF-01 | Build and start the default SQLite stack and the PostgreSQL 17 overlay separately. Request `GET /health` on each. | Both services become healthy and report `db: ok`. The bundled PostgreSQL application role has no superuser privileges. |
| INF-02 | On each stack, use the CLI to register a signing key and upload two signed Android releases to Stage. Resolve the second release, fetch its chunks, reconstruct the files, report readiness and query analytics. | The API offers `v2`. Chunk and file SHA-256 hashes match the manifest. Daily installs and active device counts include the report and resolve. |
| INF-03 | Use a private SeaweedFS S3 bucket with an encryption key. Reuse the same bundle across two uploads and change one asset. Inspect stored objects and chunk rows. | All objects have the encrypted `NCPE1` header. The test fixture produced 13 unique chunks from 24 references, plus two archives. |
| INF-04 | Index the same single-block package six times concurrently. Remove its test object and repeat the six operations. | Each round leaves one chunk row and one readable object for the hash. Repair replaces the missing object and preserves the original bytes. |
| INF-05 | Run `backup save` on SQLite with disk storage, then restore into an empty data directory. Compare package files and count release rows. | Files match byte for byte and both releases are present. |
| INF-06 | Back up PostgreSQL and S3. Restore into an empty database and a fresh prefix with the original keys. Read and hash each restored chunk. Repeat the database restore with disk storage using the non-superuser role. | Both restores recover two releases. All 13 S3 chunks authenticate and match their stored hashes. |
| INF-07 | Append a byte to a copy of an encrypted snapshot and attempt recovery. Separately, restore a valid snapshot over an existing SQLite database. | Both commands exit nonzero. The altered snapshot fails authentication and the populated target is refused. |
| INF-08 | Set `BACKUP_INTERVAL_SECONDS=60` and `BACKUP_KEEP=2`. Start the scheduled worker with a prior snapshot and observe two more saves. | The worker saves on startup and again after the interval. Only the two latest snapshots remain. |
| INF-09 | Start monitoring. Request `/metrics` without and with its bearer token, inspect the Prometheus target and open the provisioned Grafana dashboard. | The unauthenticated request returns 401. Authorized metrics include latency and device reports. The target is up and **CodePush operations** has seven panels. |
| INF-10 | Run `promtool check config` on the mounted Prometheus configuration and `promtool test rules alerts.test.yml` in the monitoring directory. | Configuration loads five rules. Synthetic cases pass for availability, HTTP failures, slow responses, failed installs and automatic stops. |
| INF-11 | Run `node infra/load.mjs` against each local signed deployment with 500 requests, concurrency 10 and a 1,000 ms p95 budget. | All 500 calls to `POST /device/resolve` succeed on each stack and p95 stays within budget. |

**Benchmark notes for 2026-12-16.** PostgreSQL recorded 116 successful requests/s and 179 ms p95. SQLite with `connection_limit=1` recorded 79 requests/s and 256 ms p95. The initial SQLite run with the default pool completed all requests but exceeded the budget at 1,502 ms p95. These single-host measurements cover resolve calls and their analytics writes. They exclude package downloads and external network latency.

## Operator walkthroughs

Run on 2026-12-16 with local fixtures. These walkthroughs supplement the [automated Console flow](e2e.md#console-browser).

| ID | Steps | Expected result |
| --- | --- | --- |
| OPS-01 | Issue, rotate and revoke a personal key in the panel. Inspect audit filters and sign in as a viewer. | The key lifecycle is visible in the log. The viewer has read-only controls. |
| OPS-02 | Replace a release key, retire the previous one and review a pending release signed by the retired key. | The panel identifies a key mismatch and the old release cannot be approved. |
| OPS-03 | Change protection, automatic stop thresholds and a targeted JSON setting. Check the flags and analytics views. | Saved policy, targeting and analytics are visible after navigation. |
| OPS-04 | Upload a pre-signed release, edit targeting, promote it and perform a rollback using a fresh proof. | The target history contains the promoted label. The rollback creates a new label using earlier content. Review protected revisions before expecting delivery. |
| OPS-05 | Inspect desktop, narrow and dark layouts with release history, pending review and automatic rollout. | The eligible share, pause and review states stay legible. The Safety tab remains reachable on mobile. |

## Packages and hosting

Run on 2026-12-16. Use Node 24 from the repository root. No registry publication or public DNS change is required.

| ID | Steps | Expected result |
| --- | --- | --- |
| PKG-01 | Run `npm run pack:release`, then `cd artifacts` and `shasum -a 256 -c SHA256SUMS`. | Both SDK and CLI tarballs match the recorded checksums. |
| PKG-02 | Install both tarballs in an empty npm project. Run the installed CLI with `--help` and import `createClient` from the SDK. | The binary prints usage and the SDK exports a function. |
| PKG-03 | Run `npm publish --dry-run --access public <archive.tgz>` separately for each archive. | Both previews identify the intended package and version. No package is published. |
| PKG-04 | Reinstall the mobile fixture from its lockfile with the local SDK archive. Run the app’s check command. | Clean offline install, type checks, lint, five mini-app builds and seven app tests pass. |
| HOST-01 | Build the landing with `DOCS_URL=https://docs.example.org`. Build the standalone docs with the same origin. | Landing links target the configured host. The standalone home has its own canonical URL, search index and sitemap. |

## Release preview verification

Run on 2026-12-17 in isolated environments. The simulator and emulator results above are from the preceding release. Repeated PKG-01 through PKG-03 for CLI and SDK. Checksums, installation in an empty project and npm dry runs passed. The SDK archive matched the previous mobile fixture byte for byte.

| ID | Steps | Expected result |
| --- | --- | --- |
| HOST-02 | Mount `admin/nginx.conf` in an isolated nginx 1.29.1 container. Run `nginx -t`, request a normal path, then send a synthetic code to `/api/auth/oidc/callback` with the API unreachable. Inspect access and error logs. | The configuration passes. The normal probe appears in the logs. The synthetic callback code is absent even on upstream failure. |
| OPS-06 | Inspect Chrome screenshots at 1280 × 840 and 390 × 844. Check a signed preview, a blocked runtime and the two-release comparison in dark mode. | Approval and estimated reach are legible, a signature scope mismatch disables upload, and the sample sizes and percentage-point changes stay aligned on a phone. |
| OPS-07 | Run `doctor --json` in the integrated React Native fixture with OTA disabled. | The CLI reports inactive profiles without modifying configuration or starting the app. |
| INF-12 | Build the production image separately for SQLite and PostgreSQL 17.12. Start each with an empty database and no OIDC settings. | Both report healthy with `db: ok`. `GET /auth/oidc` returns `enabled: false`, sign-in returns 404 and the generated session table stays empty. |
| INF-13 | Preview a signed Android release with 100 synthetic profiles (166,091 bytes). Send the same profiles to resolve and a payload over 2 MiB to preview. | Preview verifies the proof and evaluates all 100 profiles. Both oversized requests return 413. Preview creates no release. |
| INF-14 | Publish two signed releases to Stage, set the minimum to two devices and report two successes per release followed by one v2 crash from a successful device. | Default comparison selects v2 against v1. The crash takes precedence. Failure rate rises by 50 percentage points and status is `regression`. |
| INF-15 | Run `infra/load.mjs` with Reach enabled, 500 unique devices and concurrency 10. Preview a 50% rollout, then resolve twice with one new device ID. | Both stacks serve 500/500 requests within the 1,000 ms p95 budget. Preview estimates 250 of 500 compatible devices. The final database contains 502 running events and 501 Reach rows. |

**Load check on 2026-12-17.** Isolated Docker Desktop projects on Apple Silicon ran Node 22.24.0 with strict delivery, encrypted local package storage and two signed Android releases. Loopback resolve requests including Reach writes measured 28 ms p95 on SQLite with one connection and 13 ms on PostgreSQL 17.12. Each figure is from one local run without package downloads.

## Mobile delivery with SDK and CLI

On 2026-12-17 we ran a React Native 0.88.1 Release fixture on an iPhone 17 simulator (iOS 26.3.1) and an Android 14 ARM64 emulator (API 34). Each used its own runtime, protected QA deployment and disposable installation. The local server required signed settings and used separate temporary RSA keys for releases and configuration. HTTP was restricted to loopback, with `adb reverse` on Android. All rows cover both platforms.

| ID | Steps | Expected result |
| --- | --- | --- |
| MOB-09 | Pack the SDK and CLI with `npm pack --offline --pack-destination "$TMP"` in their package directories. Install the SDK archive, run `npm ci --offline --ignore-scripts`, `pod install --no-repo-update`, `init`, `fingerprint -p <platform> --record` and `doctor`. Build with Xcode 26.6 `xcodebuild -configuration Release -sdk iphonesimulator` and Gradle 9.4.1 `./gradlew --offline :app:assembleRelease -PreactNativeArchitectures=arm64-v8a`. | Both binaries launch and the native fingerprints still match after the builds. |
| MOB-10 | Set a signed flag to true and a second flag to 50% with the goal `finish`. Read both with `useFeatureFlag`, then call `client.convert('beta', 'finish')` after the screen commits. Relaunch and run `experiment <app> QA beta`. | The UI shows the signed flag and an accepted conversion. Storage contains one converted participant per deployment across launches. The report stays at `collecting` and hides conversion counts below five devices per arm. |
| MOB-11 | Make a JS-only edit. Run `release --dry-run --preview --expected-fingerprint <digest>` and submit v1 with the reviewed `--expected-hash`. Restart while approval is pending. | Preview verifies the signature and requires review. The apps keep the embedded version with no download. |
| MOB-12 | As a separate approver run `review <app> QA v1 approve --revision 1`. Launch twice. | The first launch stages v1 while showing the embedded screen. The next shows the v1 marker and reports one `ready`. |
| MOB-13 | Give the signed flag a false fallback and a UTC expiry 16 seconds ahead. Launch v1 once. Leave the screen open past the deadline and inspect `settings`. | The flag changes from on to off without restarting, and the CLI shows `expired`. |
| MOB-14 | Clear the expiry. Sign and approve v2 with `useOTA(client, false)`. Stage it, start the unconfirmed screen, stop the process and relaunch. | Both apps return to v1 with the flag on. Each reports one `crash` and no `ready` for v2. |
| MOB-15 | Sign and approve a healthy v3, stage and restart. Inspect download and launch events. | Both confirm v3. iOS fetched 19,934 bytes and reused 911,547. Android fetched 19,946 and reused 915,521. |
| MOB-16 | Restart the isolated server with a configuration key outside the pinned set and cold-start both apps. Restore the original key and relaunch. | Both keep v3, reject the settings with `bad config signature`, use local defaults and send no new exposures. Valid settings and exposure reporting return with the original key. |

## Native bridge regression

On 2026-12-17 we repeated the delivery test after splitting the SDK modules and refactoring the Kotlin and Objective-C bridges. We used Node.js 24.24.0, SDK and CLI, React Native 0.88.1, a fresh iPhone 17 simulator (iOS 26.3.1) and an Android 14 ARM64 emulator (API 34). Both used the isolated loopback setup from MOB-09.

| ID | Steps | Expected result |
| --- | --- | --- |
| MOB-17 | Pack the SDK again and repeat the Release builds from MOB-09. Run `fingerprint` after CocoaPods finishes. | An early iOS pin failed after the native inputs changed. With a new runtime and final pin, both builds passed. ReactPackage deprecation and Metro module-resolution warnings remained. |
| MOB-18 | Launch, read signed flags, convert, preview v1 with the saved fingerprint and approve under a separate identity. Stage and restart. | Both show v1, report one `ready` and retain one converted participant each. |
| MOB-19 | Approve v2 without a health acknowledgment, stop during its trial and relaunch. | Each restores v1, reports one v2 `crash` and never confirms v2. |
| MOB-20 | Approve v3, stop while the UI still shows `checking`, resume until `staged`, then cold-start. | Both confirm v3. The final attempt reused 932,986 bytes on iOS and 936,972 on Android. These counts describe the retry only. |

## Infrastructure and release checks

| ID | Reproduce | Observed |
| --- | --- | --- |
| INF-16 | On isolated SQLite and PostgreSQL 17.12, create test data with a revision 37 setting, a staged release at 5% and audit history. Apply the updated schema. | Data, revision and rollout percentage survived. The new comparison guard is inactive by default. |
| INF-17 | Repeat the lifecycle suite on an isolated PostgreSQL 17.12 server with a regenerated client. | All eight FLAG cases passed, including conditional writes and sample cleanup. |
| OPS-08 | On 2026-12-17, run `fingerprint -p ios` and `fingerprint -p android` on an existing React Native app. Repeat each with `--expected-fingerprint` and `--json`. | Both read-only checks reproduced their platform digest. The iOS scan covered 2,623 files and Android covered 3,291. Neither profile was modified. |
| OPS-09 | Use Chrome with the built console. Inspect the first app and deployment, prepare an Android example at 320 px and review signed release and experiment screens at 390 px and 1280 px in dark and light modes. | The example is scoped to the selected deployment. Controls remain visible. Review and promotion show the delivery impact before confirmation. |
| OPS-10 | Set `ADMIN_TEST_AXE` to the absolute path of a local axe-core 4.14.1 `axe.min.js` and `ADMIN_TEST_SCREENSHOTS` to an empty temporary directory. Repeat the browser tests with Chrome. | No automated violations on 27 checkpoints using WCAG 2 A/AA, 2.1 A/AA and 2.2 AA tags. The first run identified an invalid list role in preview errors and scroll areas without keyboard access. Both were fixed. This sample covers only the tested screens. |
| OPS-11 | Use the production build with Vite preview on loopback. Return disabled SSO discovery locally. Open the sign-in page in five fresh Chrome contexts. Read first contentful paint from the Paint Timing API and measure the main assets using Node gzip. | On Chrome 159 the median was 76 ms (64–148 ms). Gzip sizes were 91,376 bytes of JavaScript and 4,727 bytes of CSS. The WOFF2 font was 22,288 bytes. This excludes real network and authentication latency. |
| DEMO-01 | On 2026-12-17, run `npm run demo` with Node.js 22.22.2. Repeat `node src/demo.mjs` (then `scripts/demo.mjs`) with a disposable CLI profile, database and webhook listener in the parent environment. Interrupt one run with SIGINT after setup. | Preview verifies the signature. The SDK reads the signed flag while v1 is pending, then downloads and verifies the bundle after a separate reviewer approves it. A simulated restart records `ready`. Analytics confirms the exposure and download. The parent database is unchanged, the listener receives no requests, and both normal and interrupted runs remove the temporary files. |
| PKG-05 | Install from clean lockfiles with lifecycle scripts disabled. Build both tarballs with `npm run pack:release`, check SHA-256, run npm publication in dry-run mode only and install the archives in a temporary project. | The checksums match. The CLI shows release, comparison and fingerprint commands. The SDK exposes createClient. No package was published. |
| PKG-06 | Run `npm run deps:check` and `npm run deps:sbom` for the workspace, SDK, site and example. | All four audits returned zero known vulnerabilities. Registry signatures and available attestations passed. Four CycloneDX lockfile inventories were generated. |
| HOST-03 | Build the admin image with pinned Nginx 1.30.9 and run it against a synthetic host entry. Check its configuration and request the root page on loopback. | The HTML loads, CSP restricts scripts to the same origin and framing is denied. |
| PKG-07 | Parse both GitHub workflows. Check SHA pins and OIDC job isolation. Pack each project separately and use the workflow's dry-run command. Inspect both tarball file lists and compare with SHA256SUMS. | The packages match the checksums. No credentials, databases, dependency trees or tests are present. This local exercise does not cover a GitHub runner or npm trust exchange. |
| OPS-12 | Run the [production examples](../../site/src/content/docs/docs/production.md) with fresh temporary credentials in an empty shell. Validate both Compose configurations with `config --quiet`. | SQLite and the PostgreSQL overlay pass the reference profile. Both include the backup and monitoring services. |
| OPS-13 | On 2026-12-17, inspect the built console with a viewer account, a signed release, a flag and analytics. Open all five tabs in English, Russian and German at 320, 390 and 1280 px in Chrome 159. Check the landing page and localized documentation from 320 to 1280 px. | All 45 console tab and width combinations fit the viewport. The compact flag label and localized counters were checked in light and dark mode. Landing, explorer and guide screenshots showed no page overflow. Local fixtures only. Native OS pickers and physical devices were outside this run. |
| PKG-08 | Extract the release kit into an empty directory, verify its SHA-256 manifest and nested tarballs, then install the workspace and SDK with scripts disabled and run the demo. | The kit excludes operational data and private keys. Both checksums match. The isolated demo finishes with a confirmed download and healthy launch. |

## Legacy React Native example

Historical results from the removed compatibility example. For the current SDK use [the timer](#react-native-timer). The following commands and dependency counts describe the earlier checkout.

| ID | Reproduce | Observed |
| --- | --- | --- |
| EX-01 | From `example/` on Node 24, run `npm ci --ignore-scripts`, `npm ls --all`, `npm audit`, `npm audit --omit=dev` and `npm audit signatures`. Inspect lockfile origins, SHA-512 digests and install hooks. | The clean install resolved all peers. Both audits returned zero findings, down from 54 overall. npm verified 1,000 registry signatures and 258 attestations on macOS. The only install hooks were @parcel/watcher and fsevents. |
| EX-02 | Run `npm run tsc`, `npm run lint` and the Jest coverage command in `example/README.md`. | Four tests passed. They check masking, manual sync progress, deferred restart and exact iOS and Android release targets. Statement coverage was 86% overall and 100% in `src/appConfig.ts`. |
| EX-03 | Run `node node_modules/react-native/cli.js config` and both Metro builds in `example/README.md`. Compile each bundle on macOS with `node_modules/hermes-compiler/hermesc/osx-bin/hermesc -O -emit-binary -out app.hbc app.bundle` using the respective output paths. | Autolinking reported the CodePush podspec and Android import. Metro and Hermes completed both platforms. Metro reported a private ReactNativeFeatureFlags import in virtualized-lists and used file resolution. |
| EX-04 | Use the two release scripts in `example/CODEPUSH_SETUP.md` with temporary keys. Run offline dry runs and then publish to isolated loopback Staging with encrypted storage. Use RevoPush AcquisitionManager 4.7.0 in Node to check before and after each release, fetch the archive, report download and deployment success and check again with the returned package. Discard the temporary server, DB, archives and keys. | Dry runs were signed with no upload and a legacy runtime warning. Both clients received v1 for 1.0.0, a platform bundle and the signature file. Neither got the same package again. Metrics showed one download, one simulated install and zero failures per platform. This checks the protocol without launching native apps. |

## Production images and public device ingress

Checked on 2026-12-17. Run from the checkout with CLI dependencies installed, Node 22, local Docker Compose v2, OpenSSL with `req -addext` and curl. Each invocation generates temporary keys, builds production images from selected source files and uses isolated local projects. The scripts take no credentials or service URLs.

```sh
node infra/qa/production.mjs
node infra/qa/production.mjs --sqlite-study
node infra/qa/production.mjs
sh infra/edge/check.sh
```

| ID | Steps | Expected result |
| --- | --- | --- |
| INF-18 | Start both production builds with strict delivery, signed configuration, Reach and encryption. Check health, OIDC discovery and the active database user or connection string. | Database healthy, OIDC disabled. SQLite uses one connection. PostgreSQL uses a non-superuser and a local HTTPS S3 endpoint. |
| INF-19 | Seed 10 flags and 2 configs. Preview, upload and resolve two signed Android releases. Fetch their chunks and rebuild both files. | Separate RSA keys verify the scoped release and nonce-bound configuration. Both files match the originals byte for byte. |
| INF-20 | Record 25 ready devices per release and one crash on v2. Warm up 10 devices, then measure resolve, comparison and settings. | 510 Reach rows, 512 running events including the two release checks, 51 reports, a +4 pp regression and 12 active settings. Every resolve verifies both signatures. |
| INF-21 | Save an encrypted backup, restore it into a fresh database and storage project, then inspect decrypted objects and resolve v2. | SHA-256 matches both original ZIPs and all five unique chunks. Row counts, comparison, settings, v2 signatures and downloaded files match. |
| INF-22 | Repeat the same SQLite workflow with a host bind mount and then a Docker volume. | Both pass all functional and restore checks. Compare timings without assuming either mount is faster. |
| INF-23 | Run `nginx -t` and the TLS listener check with a local synthetic upstream. Exercise the three public routes, private paths, query strings, method and body limits, and a short burst. | Only valid device requests reach the fixture. The proxy strips authorization, cookies and session headers. Denied routes return 404, oversized bodies 413 and excessive requests 429. Proxy logs stay empty. |
| INF-24 | Inspect the [Prometheus 3.13.7](https://github.com/prometheus/prometheus/releases/tag/v3.13.7) and [Grafana 12.4.17](https://github.com/grafana/grafana/releases/tag/v12.4.17) image indexes with `docker buildx imagetools inspect`. Start the pinned overlay with fresh loopback ports and independent credentials. | Both SHA-256 indexes cover Linux amd64 and arm64. The running arm64 services report the pinned versions. |
| INF-25 | Run `promtool check config /etc/prometheus/prometheus.yml` and `promtool check rules /etc/prometheus/alerts.yml` inside the pinned image. Request API health during two scrapes. Check targets and rules. | Authenticated metrics succeed. Without a token the API returns 401. The single CodePush target is up and all five rules evaluate successfully. |
| INF-26 | Read the provisioned dashboard by UID `codepush`, check datasource `codepush-prometheus` and run each panel query through the Grafana proxy. | Grafana reports a healthy datasource. All seven panels return data and API availability is 1. |
| INF-27 | Repeat the Docker workload and restore drill twice after pinning the base images, first during concurrent builds and again after the mobile builds. | Four additional restores pass. The final two runs give different tail latencies under host contention. See rows 3 and 4 below. |

Each cell gives p50 / p95 / p99 in milliseconds, then successful requests per second. Each row covers 500 resolves at concurrency 10, followed by 100 comparisons and 100 settings reads at concurrency 5 per group. All 18 groups had **0% errors** across 4,200 measured requests.

| Run and database | Resolve | Comparison | Settings |
| --- | --- | --- | --- |
| 1 · SQLite bind | 175.52 / 401.02 / 815.52 · 52 | 8.38 / 11.04 / 12.70 · 574 | 5.53 / 7.87 / 8.54 · 873 |
| 1 · PostgreSQL | 11.96 / 21.16 / 27.33 · 766 | 2.80 / 4.89 / 5.04 · 1581 | 2.48 / 4.83 / 6.05 · 1741 |
| Study · SQLite bind | 28.06 / 31.52 / 33.37 · 353 | 3.54 / 4.89 / 4.97 · 1350 | 2.51 / 3.93 / 4.37 · 1857 |
| Study · SQLite volume | 23.76 / 32.04 / 43.51 · 413 | 2.13 / 3.93 / 4.49 · 2067 | 2.13 / 4.00 / 4.82 · 2100 |
| 2 · SQLite bind | 28.49 / 32.48 / 42.80 · 345 | 3.89 / 5.15 / 5.66 · 1259 | 2.52 / 4.21 / 4.64 · 1797 |
| 2 · PostgreSQL | 11.83 / 18.98 / 34.96 · 772 | 2.52 / 4.88 / 5.92 · 1739 | 2.25 / 5.78 / 7.79 · 1810 |
| 3 · SQLite bind | 51.68 / 105.17 / 119.83 · 164 | 6.43 / 9.06 / 9.37 · 775 | 4.64 / 10.73 / 13.29 · 946 |
| 3 · PostgreSQL | 76.84 / 277.40 / 406.13 · 98 | 28.36 / 62.67 / 70.33 · 143 | 27.40 / 83.56 / 98.03 · 142 |
| 4 · SQLite bind | 26.64 / 29.58 / 31.86 · 373 | 3.57 / 4.88 / 5.45 · 1328 | 2.41 / 3.68 / 4.28 · 1957 |
| 4 · PostgreSQL | 11.70 / 15.70 / 25.24 · 815 | 2.64 / 5.42 / 6.66 · 1607 | 2.70 / 4.61 / 6.17 · 1674 |

Local Docker Desktop on Apple M4 Pro, Node 22.24.0 server, Prisma 5.22.0, PostgreSQL 17.12 and local SeaweedFS 3.96 over TLS. Timings include client verification over loopback HTTP. Chunk downloads, backups and the separate TLS proxy fixture were outside timed groups. The first SQLite run was substantially slower than later repeats. Concurrent builds overlapped run 3. These results describe one shared machine and a small dataset.


## Build-time module selection

2026-12-17, macOS, Node 24, React Native 0.87.1. These exploratory checks preceded the repeatable [two-screen exercise](e2e.md#single-bundle-composition).

| ID | Reproduce | Observed |
| --- | --- | --- |
| BUILD-01 | Keep a progress screen fixed and swap one typed training screen export. Build both versions with Metro for iOS and Android and compile both to Hermes. Sign the original, replacement and returning original with increasing sequences. Use the server block splitter and SDK verifier and downloader with a memory cache. | All four combinations reconstructed the original bytes at the third sequence. On the first change the JS builds reused about 93% of their bytes. Hermes reused about 5% on iOS and 9% on Android. This isolated check used no server or device. |

## Split delivery on Hermes

2026-12-17. Node 24, React Native 0.87.1 Release with Hermes, iPhone 17 simulator on iOS 26.3.1 and Android 14 ARM64 emulator. A temporary copy of the example used `infra/qa/mobile/App.tsx`, a distinct application ID and the packaged SDK. The strict loopback API used encrypted storage, signed settings, separate app and team credentials, owner approvals and an independent reviewer. The shell went into the binary as bytecode. OTA used a plain minified Metro production JS host plus CommonJS screens. Tests used two fresh runtime pairs for the portable and native assembly paths.

| ID | Reproduce | Observed |
| --- | --- | --- |
| HERMES-01 | Install the SDK archive offline. Run CocoaPods, initialize both loaders, record the native fingerprints and build Release with Xcode and offline Gradle. | Both launched with built-in Training and Progress and a verified flag. A pin captured before a changed Podfile.lock was rejected. Recording after installing pods with a fresh runtime succeeded. |
| HERMES-02 | Register both screens at 1.0.0, preview the exact package and approve all three teams plus final review. Stage, then cold-start. | Both rendered the downloaded screens. The server recorded installation and per-screen loads. |
| HERMES-03 | Update Training alone to 1.1.0, then Progress alone to 1.1.0. | Only the changed team needed owner review. The previous good pair remained visible during staging. Each update was confirmed on restart. |
| HERMES-04 | Select only Training from the first approved combination and sign a higher sequence. | Both devices displayed Training 1.0 and Progress 1.1. |
| HERMES-05 | Publish a Training factory that throws on preload. Leave the launch unconfirmed. Stop and start again. | Built-in screens remained available during the failed trial. The next launch restored the last good pair. One failed deployment was recorded per platform and affected module events appeared in analytics. |
| HERMES-06 | Publish a healthy replacement at 1.3.0. Remove both pins in a later reviewed update. | Training 1.3 and Progress 1.1 ran first. Both local screens returned after removal. With native assembly the removal transferred only the 87-byte graph on both platforms. |
| HERMES-07 | Stop the first iOS implementation while sync is still in progress, then restart and finish staging. | The previous good pair launched. The retry reused all 940,789 bytes and the new pair ran on the following cold start. The earlier capture had been taken before sync finished. |
| HERMES-08 | Restore both modules, then switch only Training three times. Record elapsed sync time and maximum gap of a JS interval scheduled every 16 ms. Repeat with native cache verification and assembly. | The earlier JS-only median was 4,544 ms on iOS and 4,139 ms on Android. Native assembly measured 96, 134, 96 ms on iOS and 143, 140, 143 ms on Android. Maximum timer gaps for these three runs were 32 and 34 ms respectively. |

The fixture measures `sync()` through staging and reporting. The timer gap indicates JS scheduling delay. Neither metric measures frame rate or complete cold-start time. This is a small local example with roughly 940 kB of uncompressed content and a warm cache. Real binaries, phones, memory pressure, device storage and network latency need separate measurements. Metro emitted export-resolution warnings for the hash library and an internal React Native import. Gradle also reported deprecations.

### Block verification and recovery

We moved verification of fresh blocks into the native store too. We repeated HERMES-01 through HERMES-06 and the warm sequence of HERMES-08 with new runtime IDs. Each platform ran eleven signed releases on the final pair of binaries. The release labels were shared across both platforms.

| ID | Reproduce | Observed |
| --- | --- | --- |
| HERMES-09 | Change profile and native runtime on an existing Gradle checkout and rebuild without cleaning. Inspect the bundled runtime and cold-start. | An earlier Android build had reused stale JS and the loader refused it. Adding the profile and SDK sources to the Gradle bundle inputs rebuilt the correct JS on two successive builds. Both final fingerprints still matched after building. |
| HERMES-10 | Install on an empty runtime. Stage a pair and repeat three Training switches after restoring the pair. | First sync took 250 ms on iOS and 312 ms on Android. Warm times were 99, 93, 93 ms on iOS and 129, 153, 165 ms on Android. Warm payloads were 3,020–3,021 and 3,042–3,043 bytes respectively. |
| HERMES-11 | Stop the isolated iOS fixture after staging sequence 12. Append a comment to the pending entry in the simulator container and restart. | Native verification refused the file. Sequence 11 remained good, the anti-replay floor stayed at 12 and a failure was recorded. |
| HERMES-12 | Replace one 131,072-byte cache block with invalid data and publish sequence 13. | The client downloaded 134,093 bytes, reused 808,873 and successfully activated the repaired set. |
| HERMES-13 | Remove the Android test server port forwarding, restart while disconnected, restore the forwarding and restart again. | Both verified screens rendered offline. The sync surfaced a network error. Signed settings and a current result returned on reconnect. |

These are separate single-device runs. No production service, personal installation or physical device was involved.

## Replicated deployment and recovery

Initial replication exercise with two whole bundles. The current `node infra/qa/production.mjs` includes [two additional modular releases](#modular-recovery). Both environments use strict delivery and 12 reviewed settings. Local loopback, Node 22.24.0 inside Docker, two separate fixture hosts for S3, no real regions or production credentials.

| ID | Reproduce | Observed |
| --- | --- | --- |
| MIRROR-01 | Deploy SQLite and encrypted disk, exercise the API, back up and restore into a fresh environment. | Two archives, five chunks, all settings and 51 status reports matched. 500 signed resolves at concurrency 10 reached 334 requests/s with p95 33.99 ms and no errors. |
| MIRROR-02 | Repeat with PostgreSQL 17 and two HTTPS SeaweedFS instances. Delete one primary object in the isolated bucket. | Verified failover and a one-object repair. All hashes matched. 500 resolves reached 836 requests/s with p95 15.68 ms and no errors. |
| MIRROR-03 | Restore the PostgreSQL backup to a separate database and empty primary, rebuild the empty secondary with `storage repair` and check for orphans. | Seven objects rebuilt. No orphans. Archive digests, client reconstruction, settings, reach, status reports and comparison matched. |
| MIRROR-04 | Measure 100 comparisons and 100 setting lists at concurrency five on each source. | Zero errors. SQLite p95 was 5.55 and 3.11 ms. PostgreSQL p95 was 4.55 and 3.08 ms. |

## Historical upgrade rehearsal

On 2026-12-17 an isolated rehearsal passed with SQLite and PostgreSQL 17.12. This retired fixture predates the current device API. Start with a clean database and matching SDK for the local demo.

| ID | Steps | Expected result |
| --- | --- | --- |
| MIGRATE-01 | Install the previous kit. Create a protected deployment, reviewer, signed flag and signed release. Confirm a launch with the original SDK. | The original app stages the expected JS and reports ready. |
| MIGRATE-02 | Apply the updated schema to the populated store without a reset or accepting data loss. Start the new service with the same keys and blobs. | The original SDK on a second installation verifies the same bundle and flag. Both ready events, signature, release sequence, access key, audit record and revision survive. |
| MIGRATE-03 | Enable flag review and use the original reviewer to approve a setting proposal. | Review starts off by default in this environment. The previous SDK reads the new value after approval. |
| MIGRATE-04 | Register the existing runtime as a managed bundle. | The registry adopts v1 as its base with no fabricated module versions. |
| MIGRATE-05 | On the upgraded database, submit two signed candidates against the adopted base simultaneously. | One candidate enters review. A conflict or stale sequence blocks the other. |
| MIGRATE-06 | Collect platform and final approvals and sync the winning managed bundle through the original SDK. | The original loader stages the new host plus the receipt. No assembled launch file is needed. A second cold start can be confirmed. |

## Console accessibility

On 2026-12-17 the browser suite passed in Chrome with a separately verified local copy of axe-core 4.14.1. Set `ADMIN_TEST_AXE` to an absolute path to its `axe.min.js` when running the admin browser suite. The scanner is optional and is never shipped with the console.

| ID | Steps | Expected result |
| --- | --- | --- |
| ACCESS-01 | Exercise the release, settings, monitoring and access views with the browser suite and run automated WCAG A and AA rules through 2.2 at screenshot checkpoints. | No violations reported by the selected rules. |
| ACCESS-02 | Repeat for module policies, signing, review, rollback and module health at the tested screen widths. | No violations reported. Keyboard checks in the browser suite supplement the scan. Manual screen reader assessment is still needed. |

## Large release history

Run `node infra/qa/history.mjs` after the server build. The local SQLite fixture signs 250 synthetic release records, warms each cohort with 10 requests, then checks 200 responses at concurrency 8. This measures loopback resolve and verification, excluding package transfer and native startup. These single-run results from 2026-12-17 are illustrative.

| ID | Steps | Expected result |
| --- | --- | --- |
| HISTORY-01 | Request from new installations and verify every configuration signature and offered label. | All select v250. Before paging, 91 requests/s and p95 93.80 ms. With paging and the runtime index, 574 requests/s and p95 43.48 ms. |
| HISTORY-02 | Repeat from installations at the latest sequence and digest. | Every offer is empty. Before paging, 426 requests/s and p95 47.43 ms. After, 706 requests/s and p95 40.96 ms. |

## Reproducible React Native example

On 2026-12-17 the local `npm run demo:mobile -- both` fixture passed on an iPhone 17 simulator running iOS 26.3.1 and an Android 14 ARM64 emulator. A temporary copy of the RN 0.87.1 app used the packaged CLI, SDK and separate public pins per module. See `infra/qa/mobile/README.md` in the source kit for Release build commands. Each step uses two cold starts per platform unless noted. Counters measure downloaded blocks only.

| ID | Steps | Expected result |
| --- | --- | --- |
| MOBILE-01 | Prepare the isolated project, verify the dependencies, run diagnostics, type-check the project, build both platforms and launch. | Signed settings are active. Training and Progress are local. |
| MOBILE-02 | Enter the platform name to publish both modules at 1.0.0. Use `stats` to check the reports. | The next cold launch stages 946,553 bytes on iOS and 952,123 bytes on Android. Both modules load on the following launch. |
| MOBILE-03 | Publish Training 1.1.0, then Progress 1.1.0. Repeat for both platforms. | Each update fetches 3,010 bytes on iOS and 3,032 bytes on Android. Both versions appear in analytics. |
| MOBILE-04 | Select Training from the first approved release. | Training rolls back to 1.0.0. Progress remains 1.1.0. Only the Practice owner and final reviewer vote. |
| MOBILE-05 | Introduce a factory failure at 1.2.0 before ready. Perform a third cold start. | Both devices show Held, then recover to the previous confirmed set. Each reports a failed launch and the Training error. |
| MOBILE-06 | Release Training 1.3.0, then remove both module pins from the composition. | The repair succeeds. The final update fetches 87 bytes per platform and the app renders both local screens. |
| MOBILE-07 | Use `quit`, confirm that the port closes and the temporary project is removed. Cold start the two installed apps once more. | Both apps render the last confirmed screens. The fixture displays the offline sync error and receives no fresh settings. |

## Modular recovery

Run `npm run sdk:build && node infra/qa/production.mjs` with local Docker Compose and OpenSSL. On 2026-12-17 both isolated profiles passed. The driver creates temporary secrets and a separate target on loopback. It uses the SDK with a test device store. The native cold-start checks above cover the actual device loaders.

| ID | Steps | Expected result |
| --- | --- | --- |
| RECOVER-01 | Seed two whole bundles, a signed split release, a new candidate endorsed by the module owner and twelve reviewed settings. | Four archives, two independent artifacts, ten indexed blocks and the pending endorsement are present. |
| RECOVER-02 | Stop the primary HTTPS object store. Resolve, download, verify and assemble the first split release with an empty client cache. | The mirror alone supplies the exact approved code. No pending version is offered. Restart and probe the primary. |
| RECOVER-03 | Restore the disk and PostgreSQL profiles into empty projects. Rebuild the second S3 copy and check storage. | All references, archive digests, policy, approvals and artifact proofs match. The prune plan is empty. |
| RECOVER-04 | Check health, settings, comparison and the whole bundle. Launch the same approved split release on the recovered instance. | Analytics and targeting survive. The verified bytes match the source. |
| RECOVER-05 | Finish approval on the recovered instance using the independent reviewer. Sync again. | The existing owner vote counts. The new module version activates with a different verified assembly. |
| RECOVER-06 | Set retention to one. Save and verify. On a disposable SQLite volume move a module file aside and try another save. | The job fails on the missing reference. The last good archive is the only file left and restores successfully. Return the original file. |
| RECOVER-07 | Stop the primary S3 service during a PostgreSQL backup. Verify with the original keys, then restart and probe the primary. | The saved snapshot is complete using only the mirror. Both the dump and the list of required objects come from the same transaction snapshot. |
| RECOVER-08 | In both profiles change the last byte in a copy of the archive. Run `verify` and `restore` against that copy, then restore the authentic file. | Both commands reject authentication failure. The empty target still accepts the original. |

In one local run recovery took 5.2 seconds with SQLite on disk and 30.9 seconds with PostgreSQL and HTTPS object storage. Timing starts before empty target preparation and ends after verification of the first restored split launch. It excludes builds, backup time, DNS and routing. A simulated cold download from the mirror alone took 399 ms. These are fixture observations, not production objectives.

## Console in Docker

On 2026-12-17 `node infra/qa/production.mjs --console` passed the recovery checks and the following checks on each restored target. Build the SDK and install the site's dev dependencies first. The runner uses local Chrome through the production Nginx container.

| ID | Steps | Expected result |
| --- | --- | --- |
| PROXY-01 | Run the Nginx config test, open the login page, fetch JS and CSS and request an absent asset. | Frame, MIME, referrer and CSP headers remain on the assets. The missing file returns 404 without immutable caching. |
| PROXY-02 | Request the app list unauthenticated. Create an isolated scoped viewer, log in on a deployment deep link and inspect the documentation target. | The API returns 401 with no-store before login. The viewer sees the right deployment. The external docs link has opener isolation. |
| PROXY-03 | Visit Modules, Flags & config and Releases. Sign out. | Training, k11 and v4 are visible. Upload controls are absent. Sign-out returns to the login form without console errors. |
| PROXY-04 | Repeat the signed load sample before recovery. | No errors on 500 resolves per target at concurrency 10. SQLite reached 387 requests/s, p95 28.10 ms. PostgreSQL reached 790 requests/s, p95 16.12 ms. |

## Clean install of the local kit

For the Docs MCP edition, set `KIT_VARIANT=docs-mcp` for both packaging and verification to keep the original archive. The first clean run exposed a missing MCP lockfile in the offline test fixture. The checker, inventory and fixture now use the same project list. The repeated clean install passed. See DEP-05 in the [automated catalog](e2e.md).

On 2026-12-17 the local archive was tested on macOS ARM64 with Node 24, npm and Chrome. To repeat, build the packages, site and inventory, run `npm run pack:kit`, then use `bash infra/qa/kit.sh` in the trusted checkout. Verify the expected digest through a separate trusted channel before running any code from an external archive. The script needs access to npm for the fresh build.

| ID | Steps | Result |
| --- | --- | --- |
| KIT-01 | Supply a wrong `KIT_SHA256`. Repeat with the correct digest and check the archive, CRCs, file manifest, both npm packages and executable bits. | A mismatch stops before extraction. A verified kit unpacks into an empty directory with the expected SHA-256 values. |
| KIT-02 | Install the dependency trees with lifecycle scripts disabled. The Docs MCP edition has a fifth lockfile under `site/mcp`. Verify signatures and audits. Rebuild the products, run the tests and both terminal demos, check both sites in Chrome, then repack. | The clean builds and browser exercises pass. The rebuilt SDK and CLI tarballs match the original package hashes. |
| KIT-03 | In another empty project, install the two tarballs with React 18 from the offline cache. Check the installed CLI version and module help. Import the SDK and its React entry point and resolve a local fallback screen. | The executable reports the packaged version. The expected APIs and the fallback are callable outside the workspace. |
| KIT-04 | Ask npm to preview each tarball with `--dry-run --offline --ignore-scripts` against a fixed loopback address without credentials. | Both manifests and file lists are accepted. The missing-login warning is expected. Neither package is published. |
| KIT-05 | Put a stale file in the disposable SDK output directory. Package twice with `umask 077` and `022`, comparing both digests. | The original SDK tarball varied with the generated file modes. Packaging now builds in a temporary directory, normalizes modes there and omits the stale file. Both package digests match. |

## Container isolation and image checks

Run `node infra/qa/production.mjs --console --restricted` as a non-root user on a local Docker host. Add `--inventory=NEW_DIR` to export the six inventories. The optional `--sbom` flag uses the local Docker SBOM plugin. The following checks used Linux ARM64 containers on 2026-12-17.

| ID | Steps | Result |
| --- | --- | --- |
| ISOLATE-01 | Inspect the live Nginx process from a read-only helper sharing its PID namespace. Check the process status, root mount and temporary directory. | UID 101, no effective or bounding capabilities, no new privileges, a read-only root and a temporary filesystem with no execution, devices or setuid. |
| ISOLATE-02 | Inspect the API and a one-off backup command using the non-root UID and GID from the host. Repeat on the restored installation. | The same restrictions hold on SQLite and PostgreSQL. Backup and restore work with private mounts. |
| ISOLATE-03 | Start the minimal Nginx image and check the configuration using its own executable. Repeat PROXY-01 through PROXY-03. | Authentication, deep links, HTTP security headers and the console work without a shell in the running image. |
| ISOLATE-04 | After recovery, upload a signed v5 containing a 2 MiB incompressible asset through the console API. Retrieve the blocks and reconstruct the package. | Request buffering works on temporary storage. The block hashes and resulting package match on both profiles. |
| IMAGE-01 | Record the installed source versions on the previous images. Compare a sample containing the old BusyBox and zlib versions and the two Debian lists against the [Debian tracker](https://security-tracker.debian.org/tracker/) and [Alpine v3.24](https://secdb.alpinelinux.org/v3.24/). | The comparison exits with an error. It detects six Debian sources behind published fixes on each profile, plus three BusyBox thresholds and one zlib threshold. |
| IMAGE-02 | Build from pinned images with signed distribution indexes. Collect the installed versions again and compare both API profiles and the database and backup images. | API lists match each other. Both backup lists match the database. All six Debian update floors are satisfied. The console contains the pinned Nginx binary and five shared library packages. |
| IMAGE-03 | Run `node infra/qa/image-advisories.mjs NEW_DIR FEEDS` on snapshots named `debian.json` and `main.json`. Review the report including unresolved items. | No newer listed fix in 542 API, 778 database and 63 Alpine library comparisons. The report retains open entries and gaps. Review Node, PGDG and Nginx separately. |
| IMAGE-04 | Generate CycloneDX component inventories for six disposable image tags. Compare OS components against the package lists. Repeat the signed release, load and backup checks after removing global package managers from the API. | The service runs with its installed Prisma CLI. The runtime inventories contain no npm, Yarn, Corepack or BusyBox packages. Standalone executables require separate checks. |

These checks cover the local images built for the fixture. The distributions can publish a fix after a build. Repeat for the target platform and review optional services separately. No open advisory is cleared solely by a version comparison.

## Documentation search

The release builds on 2026-12-17 used Node 24, Starlight and Pagefind 1.5.2. Run `npm run site:build && npm run docs:build && npm run docs:check` from the repository root. Run the browser checks against both outputs with Chrome.

| ID | Steps | Result |
| --- | --- | --- |
| SEARCH-01 | Inspect both search directories after a build reported success. Run the file checks before packaging. | A previous build left an empty worker and several empty JS and CSS files. The check blocked it. The build now uses `getFiles()` and writes the returned bytes before exiting. |
| SEARCH-02 | In a disposable copy of each output, truncate the worker to zero bytes. Separately truncate a WASM file and a result fragment by half. Restore the files between attempts. Finally remove a fragment. Run `checkSearch` from `site/scripts/check-search.mjs` after each change. | Each damaged copy is rejected. Each restored copy passes. |
| SEARCH-03 | Build both targets five times. Decompress the search files and check language metadata and fragment counts on each run. Run DOC-10 in Chrome. | Both targets have a complete index for each language. The migration guide is reachable from search in each language and URL layout. |

## Docs MCP

On 2026-12-17 we exercised [the installer](../../site/src/content/docs/docs/ai.mdx) on loopback with isolated client profiles and no production credentials. Repeat against your own HTTPS origin before sharing the installer. Automated protocol and browser coverage is in the [MCP catalog](e2e.md#docs-mcp).

| ID | Steps | Result |
| --- | --- | --- |
| AGENT-01 | Start `npm run demo:mcp`. Run the displayed add commands in empty Codex and Claude Code profiles. Repeat via Nginx with a trusted local root and a separate server certificate. List the MCP inventory, remove the server and list again. | Codex CLI 0.174.0 discovered three tools and 34 resources. Claude Code 2.1.316 showed Connected with local project scope. A first HTTPS fixture used the CA certificate as the leaf and Codex listed no tools. Both clients succeeded with a separate server certificate and verification enabled. Both profiles returned to an empty list. No model session or personal profile was used. |
| AGENT-02 | Connect the official TypeScript SDK 1.32.2 and client 2.5.0 over HTTP, then HTTPS. Try automatic discovery and a pinned 2026-07-28 connection. Search in Russian for a module rollback, read the section, request module help and read a resource. | The 2025-11-25 and 2026-07-28 exchanges returned the same guide, section, source URL and help for each target. |
| AGENT-03 | Build landing and standalone docs for different HTTPS origins. Run the read-only, non-root service container with all capabilities dropped. Terminate TLS in Nginx with a temporary local certificate. Follow Setup guide and a search result. Build the combined image with `DOCS_BUILD=dist`, wait for the listener, then test on loopback with the external network disabled. | Both variants return links on the configured host. The combined image answers locally. The Node permission policy denied a child process and a read outside the application. The image contains no shell, CLI or OTA mounts. |
| AGENT-04 | Check the proxy with a GET, foreign origin, authorization, body over 16 KiB, query string, unrelated routes and a burst of 42 requests. | The proxy and service returned 405, 403, 413 and 404 for the respective invalid cases. The configured limiter returned 429 during the burst. Valid POST requests succeeded. |
| AGENT-05 | Inspect desktop and narrow layouts in Chrome, then check the dialog and embedded controls with axe-core 4.14.1 across three languages and five choices. Decode the editor links without launching an external app. | No automated WCAG A or AA findings in the 30 tested states. This does not cover a real screen reader, OS protocol handlers or acceptance in Cursor or VS Code. |
| AGENT-06 | Warm up with 80 requests and interleave two searches, module help and one section read. Run 8,000 calls across eight workers on loopback, checking each response ID and version. | No incorrect responses. One local Node 24 run returned 95% of responses within 4.5 ms. The client shared the process with the listener. This excludes TLS and external infrastructure. |
| AGENT-07 | Repeat the mixed workload directly against the Linux ARM64 container with a 192 MiB memory limit. Use eight workers in three runs of 2,000 calls after 80 warm-up requests. Validate IDs, source, versions and content. | All 6,000 requests passed. The local p95 figures were 12.69, 8.29 and 6.08 ms. This direct measurement excludes proxy and TLS costs. |
| AGENT-08 | In a clean copy of the kit install only `site/mcp`. With the default port occupied, run the prebuilt demo on Node 22.22.2. Repeat browser installation checks and both official protocol clients. Force a new build on Node 24. | The original Astro-only demo required a newer Node version. The revised demo reused the combined build, selected an available port and kept every installer and citation local. Rebuilding requires the supported build toolchain. |
