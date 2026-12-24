# Применимость записей Debian к Kivri

24 декабря 2026 · Debian 13 Trixie · Linux arm64 и amd64 · локальный кандидат 0.3.0-rc.1. [Общий реестр и U30](security.md#components) · [Прогон](../../VERIFICATION.md#debian-review) · [Как повторить](../../DEVELOPMENT.md#проверка-образов).

**Из 223 исходных записей 48 закрыты установленными версиями, 97 больше не сопоставляются с пакетами образов и 78 остаются в выдаче.** На Trixie добавились ещё три. Всего проверено 226 уникальных идентификаторов. Среди 81 актуального совпадения 80 имеют статус `open` и одно `undetermined` (CVE-2025-8941). Для 52 нет приоритета, для 29 указан `unimportant`. Переход на gcc-14 учтён по идентификатору, без повторного подсчёта одинаковых предупреждений gcc-12 и gcc-14.

| Основание решения | Из 226 | В выдаче Debian по текущему составу | Вне выдачи |
| --- | ---: | ---: | ---: |
| Исправлено. Debian указывает исправление, версия проверена | 48 | 0 | 48 |
| Нет компонента. Отсутствует конкретный модуль, служба или программа | 96 | 32 | 64 |
| Версия. Не совпадает диапазон версий или реализация платформы | 7 | 4 | 3 |
| Не используется. В штатном профиле не найден требуемый вызов или вход | 66 | 37 | 29 |
| Снижен. Сохраняются условия безопасного использования | 6 | 5 | 1 |
| Платформа. Есть ограничения защит ОС, требуется проверка хоста | 3 | 3 | 0 |
| Всего | 226 | 81 | 145 |

Исходное сравнение Debian 12 дало 223 совпадения. После сокращения рабочих слоёв на той же системе оставалось 141. Исчезновение пакета из ведомости не доказывает отсутствие встроенного кода. В частности, контроль SQLite в Prisma сохраняется отдельно. Ни для одной из 81 записи не подтверждён способ вызвать описанный дефект через штатные запросы устройства, Console или CLI. Смена сборки или конфигурации требует нового разбора.

## 11 записей glibc и libstdc++ <a id="native"></a>

**Одна исправлена, у пяти нет требуемого компонента, реализации или вызова в проверенном профиле, две требуют ограничений для Node и три относятся к защите памяти на уровне платформы.** Установлены glibc `2.41-12+deb13u6` и libstdc++ из gcc-14 `14.2.0-19`. В Debian шесть исходных записей GCC по-прежнему открыты. Исправление в исходниках GCC само по себе не обновляет готовые бинарники сторонних проектов и шаблоны, встроенные при компиляции.

| Запись и компонент | Решение | Основание |
| --- | --- | --- |
| [CVE-2026-19542](https://security-tracker.debian.org/tracker/CVE-2026-19542) · [tdelete](https://security-tracker.debian.org/tracker/CVE-2026-19542) | Исправлено | В BP и DB libtinfo импортирует tdelete. В пяти образах и Docs MCP установлена glibc 2.41-12+deb13u6, выше порога deb13u5. |
| [CVE-2026-114691](https://security-tracker.debian.org/tracker/CVE-2026-114691) · [vector&lt;bool&gt;](https://github.com/gcc-mirror/gcc/commit/2fd8866591b5aea7098835f80ab7e176382175ae) | Снижен | В Node встречается vector&lt;bool&gt;. В найденных конструкторах длина получается из уже созданного массива или ограниченных данных V8. Прямой вход Kivri с произвольным числом элементов не выявлен. |
| [CVE-2026-125709](https://security-tracker.debian.org/tracker/CVE-2026-125709) · [basic_filebuf](https://github.com/gcc-mirror/gcc/commit/2d296e9f024edbb49cad1f3ebb5ae34c71ea5f7a) | Снижен | Node импортирует basic_filebuf::overflow. Обработка пакетов не использует этот интерфейс. Не включать диагностические записи и отладку по сигналу на рабочих узлах. |
| [CVE-2019-1010022](https://security-tracker.debian.org/tracker/CVE-2019-1010022) · glibc | Платформа | Свойство защиты стека NPTL. Нужна отдельная ошибка памяти. Включены изоляция процессов и неисполняемый стек. |
| [CVE-2019-1010024](https://security-tracker.debian.org/tracker/CVE-2019-1010024) · glibc | Платформа | Кэш стеков pthread отключён и проверен через загрузчик. Это не исключает повторного использования адресов другими механизмами. |
| [CVE-2019-1010025](https://security-tracker.debian.org/tracker/CVE-2019-1010025) · glibc | Платформа | Рандомизация адресов и поведение куч потоков зависят от ОС. На стенде randomize_va_space=2. Нужна проверка на целевом хосте. |
| [CVE-2019-1010023](https://security-tracker.debian.org/tracker/CVE-2019-1010023) · glibc | Нет компонента | В рабочих образах нет ldd. На сборке зависимости определяются только у бинарников из доверенных баз и Node. |
| [CVE-2026-102010](https://security-tracker.debian.org/tracker/CVE-2026-102010) · [PBDS](https://github.com/gcc-mirror/gcc/commit/aaa8351f4d2e636f9680a1f0a8ebc2f0a60611e6) | Не используется | Шаблон PBDS binary_heap::erase_if. В коде Node и ICU нет подключения PBDS. Среди проверенных ELF нет соответствующих символов. |
| [CVE-2026-114690](https://security-tracker.debian.org/tracker/CVE-2026-114690) · [parallel search](https://github.com/gcc-mirror/gcc/commit/c1f32b67510f6f9998deadaef5090b6663adb979) | Не используется | Нет параллельного поиска GNU, импорта OpenMP и библиотек libgomp/libomp в проверенных процессах. |
| [CVE-2026-115456](https://security-tracker.debian.org/tracker/CVE-2026-115456) · [from_chars](https://gcc.gnu.org/pipermail/libstdc%2B%2B-cvs/2026q4/045443.html) | Не используется | Исправление касается from_chars для дробных чисел. В Node и Ada найдены целочисленные варианты. Импорт затронутой перегрузки отсутствует. |
| [CVE-2026-95619](https://security-tracker.debian.org/tracker/CVE-2026-95619) · [aligned new](https://github.com/gcc-mirror/gcc/commit/59d235ffa5a69231eb42e5290d52dc8c90d28b7a) | Версия | Для Linux в проверенной libstdc++ используется posix_memalign. Нет импорта aligned_alloc и вызовов выровненного new со стороны потребителей. |

### Что проверено в бинарниках и исходниках

- [Ведомость ELF](native-components.mjs) строится из готового контейнера. Вычисляется SHA-256, отдельно рассматриваются зависимости, импорты и определения. На arm64 просмотрено 16 файлов в каждом API, 20 и 38 в копировании, 81 в PostgreSQL и 12 в Console. На amd64 под эмуляцией проверено 17 файлов в каждом API, 21 и 39 в копировании, 81 в PostgreSQL и 12 в Console. Итого 183 и 187 с повторами между образами. На amd64 обе сборки Prisma также требуют librt.so.1. Наличие движков проверяется при сборке без сети. В Console стоит musl. Определение tdelete в musl не относится к glibc. Стек всех проверенных ELF имеет разрешения RW. Отсутствие символа не исключает встраивание, динамическую загрузку и удалённые таблицы символов.
- [Node 22.24.0](https://nodejs.org/dist/v22.24.0/SHASUMS256.txt) из API совпал по SHA-256 с официальными бинарниками обеих архитектур. Для amd64 хеш файла `72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e`, для arm64 `1c6d564647e74cc38562d7d7b163a7bd81261a67a2adbe2b535129f0b560a7a4`. Проверены [исходники](https://nodejs.org/dist/v22.24.0/node-v22.24.0.tar.xz) и зависимости, включая V8, Ada и simdjson. В [ICU 76.1-4 из Debian](https://deb.debian.org/debian/pool/main/i/icu/icu_76.1-4.dsc) просмотрены 991 файл библиотек и пять файлов в каталоге патчей. Нет подключения GNU PBDS или [Parallel Mode](https://gcc.gnu.org/onlinedocs/libstdc++/manual/parallel_mode_using.html), извлечения bitset из широкого потока и явного вызова выровненного new в этих путях.
- В `node` виден `vector<bool>::_M_fill_insert`. Это не доказательство вызова уязвимого конструктора. В `deps/v8/src/wasm/wasm-disassembler.cc` размер получен из уже построенного списка тегов. Декодер `module-decoder-impl.h` ограничивает число тегов через `kV8MaxWasmTags` в `wasm-limits.h`. В `deps/simdjson/simdjson.h` размер равен количеству уже созданных столбцов. В API загружаемый код приложений не исполняется.
- В Node виден импорт `basic_filebuf<char>::overflow`. Вывод в файл встречается в `src/node_report.cc` и `src/node_snapshotable.cc`. Данные бандлов обрабатываются через файловый API Node, генерацию диагностических отчётов и снимков из запросов Kivri не запускает. В образах отключён запуск отладчика по сигналу, из отчётов исключены переменные окружения и сетевые сведения, включена инициализация Buffer нулями. [Параметры Node](https://nodejs.org/api/cli.html). Ограничения уменьшают последствия, исправление библиотеки всё ещё требуется.
- Четыре записи glibc 2019 года отмечены Debian как `unimportant`. Поставщик не считает их самостоятельными дефектами безопасности. Работа кэша стеков отключена [параметром glibc](https://sourceware.org/glibc/manual/latest/html_node/POSIX-Thread-Tunables.html) и проверена через загрузчик. Лимит файлов core равен нулю. На хосте отдельно проверить обработчики дампов, в том числе перенаправление в службу сбора, ASLR и изоляцию процессов. Смена TLS, libc, ICU или ядра требует пересмотра. Параметр кэша не устраняет все способы повторного выделения памяти.
- Сопоставление применимо к контейнерам. Установленный локально CLI использует Node и ОС оператора. Отдельно проверять окружение CI, нативные модули, среду Metro и устройства. Нельзя переносить этот вывод на другой образ по одному номеру пакета.

## Что требует контроля

| Записи | Ответственный и срок | Действие |
| --- | --- | --- |
| [CVE-2026-148716](https://security-tracker.debian.org/tracker/CVE-2026-148716) | Эксплуатация до запуска и при изменении DNS | Оставить доверенный резолвер. Не задавать no-aaaa, RES_OPTIONS и LOCALDOMAIN. Ограничения и содержимое resolv.conf проверить на узле. CVE-2026-8674 закрыта пакетом glibc. |
| [CVE-2026-5704](https://security-tracker.debian.org/tracker/CVE-2026-5704) и [CVE-2005-2541](https://security-tracker.debian.org/tracker/CVE-2005-2541) | Владелец копий перед восстановлением | Только собственные аутентифицированные архивы. Приватный tmpfs, запрет сохранения владельца и прав, сверка состава и содержимого после распаковки. Архиватор не получает секрет БД. |
| [CVE-2026-119375](https://security-tracker.debian.org/tracker/CVE-2026-119375) | Владелец БД до подключения тома | Системная SQLite удалена. В Prisma 5.22.0 осталась SQLite 3.45.0. В Node 22.24.0 используется отдельная SQLite 3.54.1. [Проверяются](../images/sqlite.cjs) владелец, ссылки, разрешения на запись и журналы. В [локальной Console](../../cli/src/local/state.mjs) перед запуском также проверяются ссылки, файлы журналов и доступ только для владельца в Unix. Не импортировать чужие базы и WAL. Запретить доступ недоверенным процессам с тем же UID. Для пилота предпочтителен PostgreSQL. |
| CVE-2026-114691, CVE-2026-125709 и три ограничения платформы | Сборка и эксплуатация до запуска и при изменении digest | См. [проверку нативного кода](#native). Повторить проверку на узлах назначения и пересобрать образы с исправлениями поставщиков при их появлении. |

## Основания

- [Снимок Debian](https://security-tracker.debian.org/tracker/data/json) SHA-256 `96a3a3f2aa3d0a16e619e5d8fd8e695ee48f855862ab79e03f47604ade6781cb`. Сравнение выполняется для Trixie. Для исторических строк без исходного пакета в текущих образах сохранены версия и оценка из предыдущего среза. Для CVE-2026-144715 использовано [описание MIT Kerberos](https://www.mit.edu/~kerberos/krb5-latest/).
- [Состав слоёв](../images/runtime.sh), [точки запуска](../../Dockerfile), [профиль PostgreSQL](../../docker-compose.postgres.yml), [роль БД](../postgres/init.sql), [изоляция](../../docker-compose.yml), [ведомости](image-inventory.mjs) и [проверка стенда](production.mjs).
- [Снимок](../backup/snapshot.mjs), [распаковка](../backup/backup.mjs), [тест старых копий](legacy-snapshot.cjs), [схема](../../server/prisma/schema.prisma) и [запросы](../../server/src/). Системная библиотека OpenSSL 3.5.10 и OpenSSL в Node учитываются раздельно.
- Смена локали может повлиять на индексы. Существующую базу PostgreSQL на Debian 12 нужно [восстановить в свежий том](../../site/src/content/docs/ru/docs/operations.md#back-up-and-restore). Проверка `.kivri-platform` отсеивает немаркированные и несовместимые кластеры, но не заменяет проверку индексов.

## Состав по исходным пакетам

S и P обозначают API с SQLite и PostgreSQL, BS и BP — их резервные копии, DB — сервер PostgreSQL. Для источников без замечаний в исходной выборке «До» может быть не заполнено. Для шести прежних записей gcc-12 указан текущий источник gcc-14. В итогах из новой выборки добавлены CVE-2026-115455, CVE-2026-107161 и CVE-2026-86141. Прочерк в столбце «Сейчас» означает отсутствие пакета в текущем рабочем слое.

| Источник | Версия сейчас или последняя учтённая | До | Сейчас | Бинарные пакеты сейчас |
| --- | --- | --- | --- | --- |
| acl | 2.3.2-2 | S, P, BS, BP, DB | BS, BP | libacl1 |
| apparmor | 3.0.8-3 | BS, BP, DB | — | — |
| apt | 2.6.2 | S, P, BS, BP, DB | — | — |
| attr | 1:2.5.1-4 | S, P, BS, BP, DB | — | — |
| audit | 1:4.0.2-2+deb13u1 | — | DB | libaudit1 |
| base-files | 13.8+deb13u8 | — | S, P, BS, BP, DB | base-files |
| bash | 5.2.37-2 | — | DB | bash |
| bzip2 | 1.0.8-5 | S, P, BS, BP, DB | — | — |
| ca-certificates | 20250419+deb13u1 | — | S, P, BS, BP, DB | ca-certificates |
| coreutils | 9.7-3 | S, P, BS, BP, DB | DB | coreutils |
| cryptsetup | 2:2.6.1-4~deb12u2 | BS, BP, DB | — | — |
| cyrus-sasl2 | 2.1.28+dfsg1-9 | BS, BP, DB | BP, DB | libsasl2-2 |
| dash | 0.5.12-2 | S, P, BS, BP, DB | — | — |
| diffutils | 1:3.8-4 | S, P, BS, BP, DB | — | — |
| dpkg | 1.21.23 | S, P, BS, BP, DB | — | — |
| e2fsprogs | 1.47.2-3 | — | BP, DB | libcom-err2 |
| gcc-12 | 12.2.0-14+deb12u1 | S, P, BS, BP, DB | — | — |
| gcc-14 | 14.2.0-19 | S, P, BS, BP, DB | S, P, BS, BP, DB | libgcc-s1, libstdc++6 |
| glibc | 2.41-12+deb13u6 | S, P, BS, BP, DB | S, P, BS, BP, DB | libc-bin, libc6 |
| gnupg2 | 2.2.40-1.1+deb12u2 | S, P, BS, BP, DB | — | — |
| gnutls28 | 3.7.9-2+deb12u7 | S, P, BS, BP, DB | — | — |
| gzip | 1.12-1 | S, P, BS, BP, DB | — | — |
| icu | 76.1-4 | — | DB | libicu76 |
| iptables | 1.8.9-2 | BS, BP, DB | — | — |
| keyutils | 1.6.3-6 | — | BP, DB | libkeyutils1 |
| krb5 | 1.21.3-5+deb13u2 | BS, BP, DB | BP, DB | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 |
| less | 590-2.1~deb12u2 | BS, BP, DB | — | — |
| libcap-ng | 0.8.5-4 | — | DB | libcap-ng0 |
| libcap2 | 1:2.75-10+deb13u1 | — | DB | libcap2 |
| libgcrypt20 | 1.10.1-3+deb12u1 | S, P, BS, BP, DB | — | — |
| libselinux | 3.8.1-1 | — | BS, BP, DB | libselinux1 |
| libtasn1-6 | 4.19.0-2+deb12u1 | S, P, BS, BP, DB | — | — |
| libxml2 | 2.12.7+dfsg+really2.9.14-2.1+deb13u3 | BS, BP, DB | DB | libxml2 |
| libxslt | 1.1.35-1+deb12u4 | BS, BP, DB | — | — |
| libzstd | 1.5.7+dfsg-1+deb13u1 | — | S, P, BS, BP, DB | libzstd1 |
| llvm-toolchain-19 | 1:19.1.7-3~deb12u1 | BS, BP, DB | — | — |
| lvm2 | 2.03.16-2 | BS, BP, DB | — | — |
| lz4 | 1.10.0-4 | — | BP, DB | liblz4-1 |
| ncurses | 6.5+20250216-2 | S, P, BS, BP, DB | BP, DB | libtinfo6 |
| openldap | 2.6.10+dfsg-1 | BS, BP, DB | BP, DB | libldap2 |
| openssl | 3.5.10-1~deb13u1 | S, P, BS, BP, DB | S, P, BS, BP, DB | libssl3t64, openssl |
| p11-kit | 0.24.1-2 | S, P, BS, BP, DB | — | — |
| pam | 1.7.0-5 | S, P, BS, BP, DB | DB | libpam0g |
| pcre2 | 10.46-1~deb13u3 | — | BS, BP, DB | libpcre2-8-0 |
| perl | 5.36.0-7+deb12u4 | S, P, BS, BP, DB | — | — |
| postgresql-17 | 17.12-1.pgdg13+1 | — | BP, DB | postgresql-17, postgresql-client-17 |
| postgresql-19 | 19.0-2.pgdg13+1 | — | BP, DB | libpq5 |
| readline | 8.2-6 | — | BP, DB | libreadline8t64 |
| shadow | 1:4.13.1+dfsg1-0+deb12u1 | S, P, BS, BP, DB | — | — |
| sqlite3 | 3.40.1-2+deb12u2 | BS, BP, DB | — | — |
| systemd | 257.13-1~deb13u1 | S, P, BS, BP, DB | DB | libsystemd0 |
| tar | 1.35+dfsg-3.1 | S, P, BS, BP, DB | BS, BP | tar |
| tzdata | 2026f-0+deb13u1 | — | S, P, BS, BP, DB | tzdata |
| util-linux | 2.38.1-5+deb12u4 | S, P, BS, BP, DB | — | — |
| xxhash | 0.8.3-2 | — | BP, DB | libxxhash0 |
| xz-utils | 5.8.1-1+deb13u2 | — | DB | liblzma5 |
| zlib | 1:1.3.dfsg+really1.3.1-1+deb13u1 | S, P, BS, BP, DB | S, P, BS, BP, DB | zlib1g |

## Решение по каждой записи

Столбец Debian содержит статус и приоритет для открытых записей, границу исправления для закрытых и метку «вне образа» для исключённых пакетов. Оценка использования встроенных SQLite и OpenSSL остаётся обязательной независимо от наличия системного пакета.

| Запись | Источник | Debian | Решение | Основание и границы |
| --- | --- | --- | --- | --- |
| [CVE-2026-54369](https://security-tracker.debian.org/tracker/CVE-2026-54369) | acl | open, not yet assigned | Не используется | libacl связана с tar. Расширенные ACL не включены, рабочий каталог создаётся отдельно с umask 077. Не давать соседним процессам доступ к нему. |
| [CVE-2026-54370](https://security-tracker.debian.org/tracker/CVE-2026-54370) | acl | open, not yet assigned | Не используется | libacl связана с tar. Расширенные ACL не включены, рабочий каталог создаётся отдельно с umask 077. Не давать соседним процессам доступ к нему. |
| [CVE-2016-1585](https://security-tracker.debian.org/tracker/CVE-2016-1585) | apparmor | вне образа | Нет компонента | Компилятор mount-правил AppArmor отсутствует. Политики ядра проверяет владелец хоста. |
| [CVE-2011-3374](https://security-tracker.debian.org/tracker/CVE-2011-3374) | apt | вне образа | Нет компонента | apt-key отсутствует. В сборке используется подписанный архив с ключами базового образа, без импорта через apt-key. |
| [CVE-2026-54371](https://security-tracker.debian.org/tracker/CVE-2026-54371) | attr | вне образа | Нет компонента | Утилит getfattr и setfattr нет, наличие libattr не означает их установку. |
| [CVE-2026-42250](https://security-tracker.debian.org/tracker/CVE-2026-42250) | bzip2 | вне образа | Нет компонента | bzip2recover отсутствует. Сервер не восстанавливает повреждённые bzip2 этим инструментом. |
| [CVE-2016-2781](https://security-tracker.debian.org/tracker/CVE-2016-2781) | coreutils | resolved, 9.4-1 | Исправлено | Debian указывает исправление с 9.4-1. В образе установлена 9.7-3. |
| [CVE-2017-18018](https://security-tracker.debian.org/tracker/CVE-2017-18018) | coreutils | open, unimportant | Нет компонента | Убраны chown и chgrp. Раньше точка входа БД могла менять владельца от root. Теперь том и запуск принадлежат UID 999. |
| [CVE-2025-5278](https://security-tracker.debian.org/tracker/CVE-2025-5278) | coreutils | open, unimportant | Нет компонента | sort с выбором поля отсутствует. Сортировка в сборщике получает только список библиотек. |
| [CVE-2026-56391](https://security-tracker.debian.org/tracker/CVE-2026-56391) | coreutils | open, unimportant | Нет компонента | Нет uniq с ограничением числа символов. |
| [CVE-2026-56392](https://security-tracker.debian.org/tracker/CVE-2026-56392) | coreutils | open, unimportant | Нет компонента | Нет unexpand и пользовательских таблиц табуляции. |
| [CVE-2026-154191](https://security-tracker.debian.org/tracker/CVE-2026-154191) | cryptsetup | вне образа | Нет компонента | Компоненты LUKS исключены. Ни один сервис не получает сырое блочное устройство или заголовок тома. |
| [CVE-2026-154192](https://security-tracker.debian.org/tracker/CVE-2026-154192) | cryptsetup | вне образа | Нет компонента | Компоненты LUKS исключены. Ни один сервис не получает сырое блочное устройство или заголовок тома. |
| [CVE-2026-154194](https://security-tracker.debian.org/tracker/CVE-2026-154194) | cryptsetup | вне образа | Нет компонента | Нет cryptsetup и операций с ключами разблокировки томов. |
| [CVE-2026-154196](https://security-tracker.debian.org/tracker/CVE-2026-154196) | cryptsetup | вне образа | Нет компонента | Компоненты LUKS исключены. Ни один сервис не получает сырое блочное устройство или заголовок тома. |
| [CVE-2026-154197](https://security-tracker.debian.org/tracker/CVE-2026-154197) | cryptsetup | вне образа | Нет компонента | Компоненты LUKS исключены. Ни один сервис не получает сырое блочное устройство или заголовок тома. |
| [CVE-2026-154198](https://security-tracker.debian.org/tracker/CVE-2026-154198) | cryptsetup | вне образа | Нет компонента | Компоненты LUKS исключены. Ни один сервис не получает сырое блочное устройство или заголовок тома. |
| [CVE-2026-107161](https://security-tracker.debian.org/tracker/CVE-2026-107161) | cyrus-sasl2 | open, not yet assigned | Нет компонента | В BP и DB включена libsasl2, отсутствует модуль DIGEST-MD5. Подключение к встроенной БД использует SCRAM. |
| [CVE-2026-129483](https://security-tracker.debian.org/tracker/CVE-2026-129483) | cyrus-sasl2 | open, unimportant | Нет компонента | Включена клиентская библиотека SASL, серверного плагина SRP нет. БД использует SCRAM. |
| [CVE-2026-102473](https://security-tracker.debian.org/tracker/CVE-2026-102473) | dash | вне образа | Нет компонента | Нет dash и его встроенного сопоставления шаблонов. В БД используется bash. |
| [CVE-2026-102474](https://security-tracker.debian.org/tracker/CVE-2026-102474) | dash | вне образа | Нет компонента | Нет встроенного printf из dash. |
| [CVE-2026-53910](https://security-tracker.debian.org/tracker/CVE-2026-53910) | diffutils | вне образа | Нет компонента | diff3 отсутствует. Патчи приложения этот инструмент не вызывают. |
| [CVE-2026-91094](https://security-tracker.debian.org/tracker/CVE-2026-91094) | dpkg | вне образа | Нет компонента | Нет dpkg-source. Сборка не распаковывает исходные пакеты quilt. |
| [CVE-2022-27943](https://security-tracker.debian.org/tracker/CVE-2022-27943) | gcc-12 | вне образа | Нет компонента | В Trixie используется gcc-14. В рабочих слоях нет libiberty и инструмента разбора имён Rust. |
| [CVE-2026-102010](https://security-tracker.debian.org/tracker/CVE-2026-102010) | gcc-14 | open, not yet assigned | Не используется | Шаблон PBDS binary_heap::erase_if. В коде Node и ICU нет подключения PBDS. Среди проверенных ELF нет соответствующих символов. |
| [CVE-2026-114690](https://security-tracker.debian.org/tracker/CVE-2026-114690) | gcc-14 | open, not yet assigned | Не используется | Нет параллельного поиска GNU, импорта OpenMP и библиотек libgomp/libomp в проверенных процессах. |
| [CVE-2026-114691](https://security-tracker.debian.org/tracker/CVE-2026-114691) | gcc-14 | open, not yet assigned | Снижен | В Node встречается vector&lt;bool&gt;. В найденных конструкторах длина получается из уже созданного массива или ограниченных данных V8. Прямой вход Kivri с произвольным числом элементов не выявлен. |
| [CVE-2026-115455](https://security-tracker.debian.org/tracker/CVE-2026-115455) | gcc-14 | open, not yet assigned | Не используется | В V8 встречается bitset, чтение из широкого потока не обнаружено. Такое извлечение из пользовательских данных не используется. |
| [CVE-2026-115456](https://security-tracker.debian.org/tracker/CVE-2026-115456) | gcc-14 | open, not yet assigned | Не используется | Исправление касается from_chars для дробных чисел. В Node и Ada найдены целочисленные варианты. Импорт затронутой перегрузки отсутствует. |
| [CVE-2026-125709](https://security-tracker.debian.org/tracker/CVE-2026-125709) | gcc-14 | open, not yet assigned | Снижен | Node импортирует basic_filebuf::overflow. Обработка пакетов не использует этот интерфейс. Не включать диагностические записи и отладку по сигналу на рабочих узлах. |
| [CVE-2026-95619](https://security-tracker.debian.org/tracker/CVE-2026-95619) | gcc-14 | open, not yet assigned | Версия | Для Linux в проверенной libstdc++ используется posix_memalign. Нет импорта aligned_alloc и вызовов выровненного new со стороны потребителей. |
| [CVE-2010-4756](https://security-tracker.debian.org/tracker/CVE-2010-4756) | glibc | open, unimportant | Не используется | Сетевые операции не принимают glob-шаблоны путей. Перечисление объектов использует имена и префиксы. |
| [CVE-2018-20796](https://security-tracker.debian.org/tracker/CVE-2018-20796) | glibc | open, unimportant | Не используется | Пользователь не задаёт шаблоны для POSIX regcomp и regexec. Регулярные выражения JS выполняет V8, запросы БД задаёт приложение. |
| [CVE-2019-1010022](https://security-tracker.debian.org/tracker/CVE-2019-1010022) | glibc | open, unimportant | Платформа | Свойство защиты стека NPTL. Нужна отдельная ошибка памяти. Включены изоляция процессов и неисполняемый стек. |
| [CVE-2019-1010023](https://security-tracker.debian.org/tracker/CVE-2019-1010023) | glibc | open, unimportant | Нет компонента | В рабочих образах нет ldd. На сборке зависимости определяются только у бинарников из доверенных баз и Node. |
| [CVE-2019-1010024](https://security-tracker.debian.org/tracker/CVE-2019-1010024) | glibc | open, unimportant | Платформа | Кэш стеков pthread отключён и проверен через загрузчик. Это не исключает повторного использования адресов другими механизмами. |
| [CVE-2019-1010025](https://security-tracker.debian.org/tracker/CVE-2019-1010025) | glibc | open, unimportant | Платформа | Рандомизация адресов и поведение куч потоков зависят от ОС. На стенде randomize_va_space=2. Нужна проверка на целевом хосте. |
| [CVE-2019-9192](https://security-tracker.debian.org/tracker/CVE-2019-9192) | glibc | open, unimportant | Не используется | Пользователь не задаёт шаблоны для POSIX regcomp и regexec. Регулярные выражения JS выполняет V8, запросы БД задаёт приложение. |
| [CVE-2026-100290](https://security-tracker.debian.org/tracker/CVE-2026-100290) | glibc | resolved, 2.41-12+deb13u6 | Исправлено | Debian указывает исправление с 2.41-12+deb13u6. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-121757](https://security-tracker.debian.org/tracker/CVE-2026-121757) | glibc | resolved, 2.41-12+deb13u6 | Исправлено | Debian указывает исправление с 2.41-12+deb13u6. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-124024](https://security-tracker.debian.org/tracker/CVE-2026-124024) | glibc | resolved, 2.41-12+deb13u6 | Исправлено | Debian указывает исправление с 2.41-12+deb13u6. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-145112](https://security-tracker.debian.org/tracker/CVE-2026-145112) | glibc | open, not yet assigned | Не используется | Пользователь не задаёт шаблоны для POSIX regcomp и regexec. Регулярные выражения JS выполняет V8, запросы БД задаёт приложение. |
| [CVE-2026-146837](https://security-tracker.debian.org/tracker/CVE-2026-146837) | glibc | open, not yet assigned | Не используется | Приложение не передаёт пользовательский LANG в catopen. Каталоги сообщений не монтируются извне. |
| [CVE-2026-146838](https://security-tracker.debian.org/tracker/CVE-2026-146838) | glibc | open, not yet assigned | Нет компонента | Нет локали CP1255 или соответствующего модуля gconv. Рабочие локали UTF-8 и C. |
| [CVE-2026-148716](https://security-tracker.debian.org/tracker/CVE-2026-148716) | glibc | open, not yet assigned | Снижен | Резолвер используется. Compose не задаёт RES_NOAAAA. Проверяется отсутствие no-aaaa и поисковых доменов хоста. Обязателен доверенный DNS. |
| [CVE-2026-18374](https://security-tracker.debian.org/tracker/CVE-2026-18374) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-19499](https://security-tracker.debian.org/tracker/CVE-2026-19499) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-19542](https://security-tracker.debian.org/tracker/CVE-2026-19542) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | В BP и DB libtinfo импортирует tdelete. В пяти образах и Docs MCP установлена glibc 2.41-12+deb13u6, выше порога deb13u5. |
| [CVE-2026-5435](https://security-tracker.debian.org/tracker/CVE-2026-5435) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-5450](https://security-tracker.debian.org/tracker/CVE-2026-5450) | glibc | resolved, 2.41-12+deb13u4 | Исправлено | Debian указывает исправление с 2.41-12+deb13u4. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-5928](https://security-tracker.debian.org/tracker/CVE-2026-5928) | glibc | resolved, 2.41-12+deb13u4 | Исправлено | Debian указывает исправление с 2.41-12+deb13u4. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-6238](https://security-tracker.debian.org/tracker/CVE-2026-6238) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-6368](https://security-tracker.debian.org/tracker/CVE-2026-6368) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-6791](https://security-tracker.debian.org/tracker/CVE-2026-6791) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-77117](https://security-tracker.debian.org/tracker/CVE-2026-77117) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-80489](https://security-tracker.debian.org/tracker/CVE-2026-80489) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-84243](https://security-tracker.debian.org/tracker/CVE-2026-84243) | glibc | resolved, 2.41-12+deb13u6 | Исправлено | Debian указывает исправление с 2.41-12+deb13u6. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-8674](https://security-tracker.debian.org/tracker/CVE-2026-8674) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-86805](https://security-tracker.debian.org/tracker/CVE-2026-86805) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-89092](https://security-tracker.debian.org/tracker/CVE-2026-89092) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-95818](https://security-tracker.debian.org/tracker/CVE-2026-95818) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2026-97399](https://security-tracker.debian.org/tracker/CVE-2026-97399) | glibc | resolved, 2.41-12+deb13u5 | Исправлено | Debian указывает исправление с 2.41-12+deb13u5. В образе установлена 2.41-12+deb13u6. |
| [CVE-2022-3219](https://security-tracker.debian.org/tracker/CVE-2022-3219) | gnupg2 | вне образа | Нет компонента | GnuPG не поставляется. Импорта ключей и сертификатов GPG нет. |
| [CVE-2025-30258](https://security-tracker.debian.org/tracker/CVE-2025-30258) | gnupg2 | вне образа | Нет компонента | GnuPG не поставляется. Импорта ключей и сертификатов GPG нет. |
| [CVE-2025-68972](https://security-tracker.debian.org/tracker/CVE-2025-68972) | gnupg2 | вне образа | Нет компонента | Нет GnuPG для проверки открытого текста. |
| [CVE-2026-105712](https://security-tracker.debian.org/tracker/CVE-2026-105712) | gnupg2 | вне образа | Нет компонента | gpgtar отсутствует. Архив резервной копии обрабатывает GNU tar. |
| [CVE-2026-57062](https://security-tracker.debian.org/tracker/CVE-2026-57062) | gnupg2 | вне образа | Нет компонента | Нет gpgsm и его обработчика CMS. |
| [CVE-2011-3389](https://security-tracker.debian.org/tracker/CVE-2011-3389) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-127039](https://security-tracker.debian.org/tracker/CVE-2026-127039) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-127040](https://security-tracker.debian.org/tracker/CVE-2026-127040) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-127231](https://security-tracker.debian.org/tracker/CVE-2026-127231) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-67693](https://security-tracker.debian.org/tracker/CVE-2026-67693) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-88647](https://security-tracker.debian.org/tracker/CVE-2026-88647) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-88648](https://security-tracker.debian.org/tracker/CVE-2026-88648) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-95184](https://security-tracker.debian.org/tracker/CVE-2026-95184) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-95210](https://security-tracker.debian.org/tracker/CVE-2026-95210) | gnutls28 | вне образа | Нет компонента | В рабочих слоях Trixie нет GnuTLS. Для соединений используются библиотеки OpenSSL. |
| [CVE-2026-41991](https://security-tracker.debian.org/tracker/CVE-2026-41991) | gzip | вне образа | Нет компонента | Утилиты gzexe нет. |
| [CVE-2026-41992](https://security-tracker.debian.org/tracker/CVE-2026-41992) | gzip | вне образа | Нет компонента | Нет gzip с декодером LZH. Архив копии не сжат этим способом. |
| [CVE-2012-2663](https://security-tracker.debian.org/tracker/CVE-2012-2663) | iptables | вне образа | Нет компонента | Нет iptables и расширения xt_tcp. Правила межсетевого экрана задаются на хосте. |
| [CVE-2018-5709](https://security-tracker.debian.org/tracker/CVE-2018-5709) | krb5 | open, unimportant | Нет компонента | Отсутствует kadmin/dbutil для выгрузки базы Kerberos. |
| [CVE-2024-26458](https://security-tracker.debian.org/tracker/CVE-2024-26458) | krb5 | open, unimportant | Нет компонента | Нет libgssrpc и сервисов RPCSEC_GSS. libgssapi_krb5 не является службой RPC. |
| [CVE-2024-26461](https://security-tracker.debian.org/tracker/CVE-2024-26461) | krb5 | open, unimportant | Не используется | Библиотека GSS доступна, обмен защищёнными сообщениями Kerberos не настроен. Копирование отключает GSS-шифрование. |
| [CVE-2026-107364](https://security-tracker.debian.org/tracker/CVE-2026-107364) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-107708](https://security-tracker.debian.org/tracker/CVE-2026-107708) | krb5 | open, not yet assigned | Нет компонента | Нет KDC, обработки AS-REQ и TGS-REQ. Включены только библиотеки Kerberos, связанные с PostgreSQL. |
| [CVE-2026-107778](https://security-tracker.debian.org/tracker/CVE-2026-107778) | krb5 | open, not yet assigned | Не используется | Нет ключей службы и приёма делегированных KRB-CRED. Не включать GSS-аутентификацию без пересмотра. |
| [CVE-2026-107884](https://security-tracker.debian.org/tracker/CVE-2026-107884) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-111423](https://security-tracker.debian.org/tracker/CVE-2026-111423) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112314](https://security-tracker.debian.org/tracker/CVE-2026-112314) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112315](https://security-tracker.debian.org/tracker/CVE-2026-112315) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112316](https://security-tracker.debian.org/tracker/CVE-2026-112316) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112317](https://security-tracker.debian.org/tracker/CVE-2026-112317) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112318](https://security-tracker.debian.org/tracker/CVE-2026-112318) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112319](https://security-tracker.debian.org/tracker/CVE-2026-112319) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112320](https://security-tracker.debian.org/tracker/CVE-2026-112320) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112321](https://security-tracker.debian.org/tracker/CVE-2026-112321) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112322](https://security-tracker.debian.org/tracker/CVE-2026-112322) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-112323](https://security-tracker.debian.org/tracker/CVE-2026-112323) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-118380](https://security-tracker.debian.org/tracker/CVE-2026-118380) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-11850](https://security-tracker.debian.org/tracker/CVE-2026-11850) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-119079](https://security-tracker.debian.org/tracker/CVE-2026-119079) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-131917](https://security-tracker.debian.org/tracker/CVE-2026-131917) | krb5 | open, not yet assigned | Нет компонента | Нет kadmin, kadmind, административных RPC и службы смены паролей Kerberos. |
| [CVE-2026-131918](https://security-tracker.debian.org/tracker/CVE-2026-131918) | krb5 | open, not yet assigned | Нет компонента | Нет KDC, обработки AS-REQ и TGS-REQ. Включены только библиотеки Kerberos, связанные с PostgreSQL. |
| [CVE-2026-137717](https://security-tracker.debian.org/tracker/CVE-2026-137717) | krb5 | open, not yet assigned | Нет компонента | Нет KDC, обработки AS-REQ и TGS-REQ. Включены только библиотеки Kerberos, связанные с PostgreSQL. |
| [CVE-2026-138338](https://security-tracker.debian.org/tracker/CVE-2026-138338) | krb5 | open, not yet assigned | Нет компонента | Нет KDC, обработки AS-REQ и TGS-REQ. Включены только библиотеки Kerberos, связанные с PostgreSQL. |
| [CVE-2026-144713](https://security-tracker.debian.org/tracker/CVE-2026-144713) | krb5 | open, not yet assigned | Не используется | Нет правил auth_to_local, доверенных доменов Kerberos и сопоставления учётных записей по билетам. |
| [CVE-2026-144714](https://security-tracker.debian.org/tracker/CVE-2026-144714) | krb5 | open, not yet assigned | Нет компонента | Нет KDC, обработки AS-REQ и TGS-REQ. Включены только библиотеки Kerberos, связанные с PostgreSQL. |
| [CVE-2026-144715](https://security-tracker.debian.org/tracker/CVE-2026-144715) | krb5 | open, not yet assigned | Нет компонента | Базы KDB и управляющих сервисов KDC и kadmind нет. Для CVE-2026-144715 использовано описание MIT. |
| [CVE-2026-144716](https://security-tracker.debian.org/tracker/CVE-2026-144716) | krb5 | open, not yet assigned | Нет компонента | Нет kadmin, kadmind, административных RPC и службы смены паролей Kerberos. |
| [CVE-2026-71199](https://security-tracker.debian.org/tracker/CVE-2026-71199) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-71200](https://security-tracker.debian.org/tracker/CVE-2026-71200) | krb5 | resolved, 1.21.3-5+deb13u2 | Исправлено | Debian указывает исправление с 1.21.3-5+deb13u2. В образе установлена 1.21.3-5+deb13u2. |
| [CVE-2026-145754](https://security-tracker.debian.org/tracker/CVE-2026-145754) | less | вне образа | Нет компонента | Нет программы less и разбора escape-последовательностей в режиме -R. |
| [CVE-2018-6829](https://security-tracker.debian.org/tracker/CVE-2018-6829) | libgcrypt20 | вне образа | Нет компонента | В рабочих слоях Trixie нет libgcrypt. |
| [CVE-2024-2236](https://security-tracker.debian.org/tracker/CVE-2024-2236) | libgcrypt20 | вне образа | Нет компонента | В рабочих слоях Trixie нет libgcrypt. |
| [CVE-2025-13151](https://security-tracker.debian.org/tracker/CVE-2025-13151) | libtasn1-6 | вне образа | Не используется | Разбор ASN.1 через libtasn1 для GnuTLS в LDAP не настроен. При смене TLS-стека требуется новая оценка. |
| [CVE-2026-11979](https://security-tracker.debian.org/tracker/CVE-2026-11979) | libxml2 | open, unimportant | Нет компонента | Утилита xmlcatalog отсутствует. |
| [CVE-2026-137067](https://security-tracker.debian.org/tracker/CVE-2026-137067) | libxml2 | open, not yet assigned | Не используется | Библиотека доступна PostgreSQL. Kivri не передаёт документы, DTD или сущности в SQL/XML и не проверяет их валидатором libxml2. |
| [CVE-2026-137068](https://security-tracker.debian.org/tracker/CVE-2026-137068) | libxml2 | open, not yet assigned | Не используется | Нет обработки пользовательских XML через повторное использование xmlTextReader. |
| [CVE-2026-137069](https://security-tracker.debian.org/tracker/CVE-2026-137069) | libxml2 | open, not yet assigned | Версия | Нижняя граница libxml2 2.13.0 выше установленной 2.9.14. Штатного SQL/XML нет. |
| [CVE-2026-137072](https://security-tracker.debian.org/tracker/CVE-2026-137072) | libxml2 | open, not yet assigned | Не используется | Библиотека доступна PostgreSQL. Kivri не передаёт документы, DTD или сущности в SQL/XML и не проверяет их валидатором libxml2. |
| [CVE-2026-137073](https://security-tracker.debian.org/tracker/CVE-2026-137073) | libxml2 | open, unimportant | Не используется | Нет обработки пользовательских XML через повторное использование xmlTextReader. |
| [CVE-2026-137074](https://security-tracker.debian.org/tracker/CVE-2026-137074) | libxml2 | open, unimportant | Версия | Нижняя граница libxml2 2.12.6 выше установленной 2.9.14. |
| [CVE-2026-137075](https://security-tracker.debian.org/tracker/CVE-2026-137075) | libxml2 | open, not yet assigned | Версия | Нижняя граница libxml2 2.14.0 выше установленной 2.9.14. |
| [CVE-2026-137082](https://security-tracker.debian.org/tracker/CVE-2026-137082) | libxml2 | open, not yet assigned | Не используется | Нет повторного использования контекста SAX1 для XML от клиентов. |
| [CVE-2026-156182](https://security-tracker.debian.org/tracker/CVE-2026-156182) | libxml2 | open, not yet assigned | Не используется | Шаблоны регулярных выражений libxml2 из запросов пользователей не выполняются. |
| [CVE-2026-6653](https://security-tracker.debian.org/tracker/CVE-2026-6653) | libxml2 | open, not yet assigned | Не используется | Библиотека доступна PostgreSQL. Kivri не передаёт документы, DTD или сущности в SQL/XML и не проверяет их валидатором libxml2. |
| [CVE-2026-74860](https://security-tracker.debian.org/tracker/CVE-2026-74860) | libxml2 | open, not yet assigned | Нет компонента | Python и привязки libxml2 для него отсутствуют. |
| [CVE-2026-76781](https://security-tracker.debian.org/tracker/CVE-2026-76781) | libxml2 | open, not yet assigned | Не используется | Нет загрузки внешних XML-каталогов с nextCatalog. |
| [CVE-2026-86138](https://security-tracker.debian.org/tracker/CVE-2026-86138) | libxml2 | open, not yet assigned | Не используется | Нет XML с задаваемыми клиентом квалифицированными именами в словаре libxml2. |
| [CVE-2026-86140](https://security-tracker.debian.org/tracker/CVE-2026-86140) | libxml2 | open, not yet assigned | Не используется | Библиотека доступна PostgreSQL. Kivri не передаёт документы, DTD или сущности в SQL/XML и не проверяет их валидатором libxml2. |
| [CVE-2026-86141](https://security-tracker.debian.org/tracker/CVE-2026-86141) | libxml2 | open, not yet assigned | Не используется | Библиотека libxml2 входит в DB. Kivri не передаёт XML-схемы и регулярные выражения в xmlregexp или SQL/XML. |
| [CVE-2026-86142](https://security-tracker.debian.org/tracker/CVE-2026-86142) | libxml2 | open, not yet assigned | Не используется | Выражения XPointer не принимаются и не выполняются. |
| [CVE-2026-86143](https://security-tracker.debian.org/tracker/CVE-2026-86143) | libxml2 | open, not yet assigned | Не используется | Произвольные XML callback-функции вывода не задаются. Приложение не использует SQL/XML. |
| [CVE-2026-86144](https://security-tracker.debian.org/tracker/CVE-2026-86144) | libxml2 | open, not yet assigned | Не используется | Обработка XInclude для пользовательских документов отсутствует. |
| [CVE-2015-9019](https://security-tracker.debian.org/tracker/CVE-2015-9019) | libxslt | вне образа | Нет компонента | Исключена libxslt, EXSLT math.random не используется. |
| [CVE-2025-10911](https://security-tracker.debian.org/tracker/CVE-2025-10911) | libxslt | вне образа | Нет компонента | Нет libxslt и расширения xml2 с pgxml.so. XSLT не принимается. |
| [CVE-2025-11731](https://security-tracker.debian.org/tracker/CVE-2025-11731) | libxslt | вне образа | Нет компонента | Нет libxslt и расширения xml2 с pgxml.so. XSLT не принимается. |
| [CVE-2024-7883](https://security-tracker.debian.org/tracker/CVE-2024-7883) | llvm-toolchain-19 | вне образа | Версия | Нет целевого Arm Cortex-M с CMSE. LLVM удалён из среды PostgreSQL. |
| [CVE-2026-13573](https://security-tracker.debian.org/tracker/CVE-2026-13573) | llvm-toolchain-19 | вне образа | Нет компонента | Нет компилятора LLVM и чтения пользовательского bitcode. JIT PostgreSQL отключён. |
| [CVE-2026-13574](https://security-tracker.debian.org/tracker/CVE-2026-13574) | llvm-toolchain-19 | вне образа | Нет компонента | Нет компилятора LLVM и чтения пользовательского bitcode. JIT PostgreSQL отключён. |
| [CVE-2026-19617](https://security-tracker.debian.org/tracker/CVE-2026-19617) | lvm2 | вне образа | Нет компонента | Нет libdevmapper и управления LVM из контейнера. |
| [CVE-2023-50495](https://security-tracker.debian.org/tracker/CVE-2023-50495) | ncurses | resolved, 6.4+20230625-1 | Исправлено | Debian указывает исправление с 6.4+20230625-1. В образе установлена 6.5+20250216-2. |
| [CVE-2025-6141](https://security-tracker.debian.org/tracker/CVE-2025-6141) | ncurses | open, not yet assigned | Не используется | libtinfo связана с терминальными программами. Сервисы не принимают описания termcap и исходники terminfo. |
| [CVE-2025-69720](https://security-tracker.debian.org/tracker/CVE-2025-69720) | ncurses | open, not yet assigned | Нет компонента | Нет infocmp. |
| [CVE-2015-3276](https://security-tracker.debian.org/tracker/CVE-2015-3276) | openldap | open, unimportant | Не используется | Нет TLS-бэкенда NSS у OpenLDAP. LDAP не настроен. |
| [CVE-2017-14159](https://security-tracker.debian.org/tracker/CVE-2017-14159) | openldap | open, unimportant | Нет компонента | Сервер slapd и модули slapd отсутствуют. |
| [CVE-2017-17740](https://security-tracker.debian.org/tracker/CVE-2017-17740) | openldap | open, unimportant | Нет компонента | Сервер slapd и модули slapd отсутствуют. |
| [CVE-2020-15719](https://security-tracker.debian.org/tracker/CVE-2020-15719) | openldap | open, unimportant | Не используется | Клиентская libldap присутствует, соединения LDAP и аутентификация через неё не настроены. |
| [CVE-2023-2953](https://security-tracker.debian.org/tracker/CVE-2023-2953) | openldap | resolved, 2.5.16+dfsg-1 | Исправлено | Debian указывает исправление с 2.5.16+dfsg-1. В образе установлена 2.6.10+dfsg-1. |
| [CVE-2026-22185](https://security-tracker.debian.org/tracker/CVE-2026-22185) | openldap | open, unimportant | Нет компонента | Нет библиотеки LMDB и её файлов базы. |
| [CVE-2025-27587](https://security-tracker.debian.org/tracker/CVE-2025-27587) | openssl | resolved, 3.5.0-1 | Исправлено | Debian указывает исправление с 3.5.0-1. В образе установлена 3.5.10-1~deb13u1. |
| [CVE-2026-107493](https://security-tracker.debian.org/tracker/CVE-2026-107493) | openssl | resolved, 3.5.10-1~deb13u1 | Исправлено | Debian указывает исправление с 3.5.10-1~deb13u1. В образе установлена 3.5.10-1~deb13u1. |
| [CVE-2026-107496](https://security-tracker.debian.org/tracker/CVE-2026-107496) | openssl | resolved, 3.5.10-1~deb13u1 | Исправлено | Debian указывает исправление с 3.5.10-1~deb13u1. В образе установлена 3.5.10-1~deb13u1. |
| [CVE-2026-120664](https://security-tracker.debian.org/tracker/CVE-2026-120664) | openssl | open, not yet assigned | Не используется | Для описанного сценария callback должен принимать ошибки проверки X.509. Штатный клиент не игнорирует все ошибки цепочки. |
| [CVE-2026-120666](https://security-tracker.debian.org/tracker/CVE-2026-120666) | openssl | resolved, 3.5.10-1~deb13u1 | Исправлено | Debian указывает исправление с 3.5.10-1~deb13u1. В образе установлена 3.5.10-1~deb13u1. |
| [CVE-2026-121481](https://security-tracker.debian.org/tracker/CVE-2026-121481) | openssl | open, not yet assigned | Не используется | Нет вызовов EVP_EncodeBlock на буферах около INT_MAX в коде Kivri. Размеры входных запросов ограничены. |
| [CVE-2026-84786](https://security-tracker.debian.org/tracker/CVE-2026-84786) | openssl | resolved, 3.5.10-1~deb13u1 | Исправлено | Debian указывает исправление с 3.5.10-1~deb13u1. В образе установлена 3.5.10-1~deb13u1. |
| [CVE-2026-95690](https://security-tracker.debian.org/tracker/CVE-2026-95690) | openssl | open, not yet assigned | Не используется | Нет DTLS. Сеть приложения использует TCP. |
| [CVE-2026-13757](https://security-tracker.debian.org/tracker/CVE-2026-13757) | p11-kit | вне образа | Нет компонента | Библиотека p11-kit связана с GnuTLS. Нет сервера, клиента или канала RPC для токенов. |
| [CVE-2026-18938](https://security-tracker.debian.org/tracker/CVE-2026-18938) | p11-kit | вне образа | Нет компонента | Библиотека p11-kit связана с GnuTLS. Нет сервера, клиента или канала RPC для токенов. |
| [CVE-2024-10041](https://security-tracker.debian.org/tracker/CVE-2024-10041) | pam | resolved, 1.7.0-2 | Исправлено | Debian указывает исправление с 1.7.0-2. В образе установлена 1.7.0-5. |
| [CVE-2025-8941](https://security-tracker.debian.org/tracker/CVE-2025-8941) | pam | undetermined, not yet assigned | Нет компонента | pam_namespace не поставляется. |
| [CVE-2026-137898](https://security-tracker.debian.org/tracker/CVE-2026-137898) | pam | open, unimportant | Не используется | Нет загрузки конфигурации PAM через libeconf. Входит только библиотека PAM для связей PostgreSQL. |
| [CVE-2026-54411](https://security-tracker.debian.org/tracker/CVE-2026-54411) | pam | open, not yet assigned | Нет компонента | Модуль pam_userdb отсутствует. |
| [CVE-2011-4116](https://security-tracker.debian.org/tracker/CVE-2011-4116) | perl | вне образа | Нет компонента | Нет Perl и File::Temp. |
| [CVE-2023-31486](https://security-tracker.debian.org/tracker/CVE-2023-31486) | perl | вне образа | Нет компонента | Нет Perl HTTP::Tiny. Сетевые запросы приложения выполняет Node. |
| [CVE-2026-139841](https://security-tracker.debian.org/tracker/CVE-2026-139841) | perl | вне образа | Нет компонента | Нет File::Path. Копирование запускает нативные программы PostgreSQL напрямую, без Perl-обёртки. |
| [CVE-2026-139842](https://security-tracker.debian.org/tracker/CVE-2026-139842) | perl | вне образа | Нет компонента | Нет File::Path. Копирование запускает нативные программы PostgreSQL напрямую, без Perl-обёртки. |
| [CVE-2026-139843](https://security-tracker.debian.org/tracker/CVE-2026-139843) | perl | вне образа | Нет компонента | Нет File::Path. Копирование запускает нативные программы PostgreSQL напрямую, без Perl-обёртки. |
| [CVE-2026-139845](https://security-tracker.debian.org/tracker/CVE-2026-139845) | perl | вне образа | Нет компонента | Нет File::Path. Копирование запускает нативные программы PostgreSQL напрямую, без Perl-обёртки. |
| [CVE-2026-148636](https://security-tracker.debian.org/tracker/CVE-2026-148636) | perl | вне образа | Нет компонента | Нет CPAN::Meta::YAML и обработки метаданных CPAN. |
| [CVE-2026-151128](https://security-tracker.debian.org/tracker/CVE-2026-151128) | perl | вне образа | Нет компонента | Нет Perl Module::Load. |
| [CVE-2026-151129](https://security-tracker.debian.org/tracker/CVE-2026-151129) | perl | вне образа | Нет компонента | Нет Perl Module::Load. |
| [CVE-2026-15534](https://security-tracker.debian.org/tracker/CVE-2026-15534) | perl | вне образа | Нет компонента | Нет движка регулярных выражений Perl. |
| [CVE-2026-40558](https://security-tracker.debian.org/tracker/CVE-2026-40558) | perl | вне образа | Нет компонента | Нет Net::FTP и пассивных FTP-соединений. |
| [CVE-2026-82560](https://security-tracker.debian.org/tracker/CVE-2026-82560) | perl | вне образа | Нет компонента | Нет форматировщика Pod::Text. |
| [CVE-2026-9538](https://security-tracker.debian.org/tracker/CVE-2026-9538) | perl | вне образа | Нет компонента | Нет Archive::Tar из Perl. Резервные копии используют отдельный GNU tar. |
| [CVE-2007-5686](https://security-tracker.debian.org/tracker/CVE-2007-5686) | shadow | вне образа | Нет компонента | Нет сценариев инициализации журнала btmp. |
| [CVE-2024-56433](https://security-tracker.debian.org/tracker/CVE-2024-56433) | shadow | вне образа | Нет компонента | Нет shadow-utils и назначения диапазонов subuid. |
| [CVE-2021-45346](https://security-tracker.debian.org/tracker/CVE-2021-45346) | sqlite3 | вне образа | Не используется | Указаны SQL и правка файла БД. Настройки и запросы устройств не принимают файлы базы или текст SQL. |
| [CVE-2025-29088](https://security-tracker.debian.org/tracker/CVE-2025-29088) | sqlite3 | вне образа | Версия | Указана 3.49.0. Обе встроенные версии вне этого интервала. Нет вызова sqlite3_db_config из Kivri. |
| [CVE-2025-70873](https://security-tracker.debian.org/tracker/CVE-2025-70873) | sqlite3 | вне образа | Не используется | Нет использования SQL-расширения zipfile. Пакеты приложения обрабатываются отдельно. |
| [CVE-2025-7458](https://security-tracker.debian.org/tracker/CVE-2025-7458) | sqlite3 | вне образа | Версия | Диапазон до 3.41.1 пересекался с системной 3.40.1, исключённой из образов. Обе встроенные версии новее. |
| [CVE-2026-11822](https://security-tracker.debian.org/tracker/CVE-2026-11822) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-11824](https://security-tracker.debian.org/tracker/CVE-2026-11824) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-119371](https://security-tracker.debian.org/tracker/CVE-2026-119371) | sqlite3 | вне образа | Не используется | Нет произвольных вложенных CTE. Структуру запросов задаёт сервер, параметры передаются отдельно. |
| [CVE-2026-119372](https://security-tracker.debian.org/tracker/CVE-2026-119372) | sqlite3 | вне образа | Не используется | FTS3 скомпилирован. Таблицы FTS3 и FTS4, сниппеты и поиск MATCH не используются. |
| [CVE-2026-119373](https://security-tracker.debian.org/tracker/CVE-2026-119373) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-119375](https://security-tracker.debian.org/tracker/CVE-2026-119375) | sqlite3 | вне образа | Снижен | В Prisma 5.22.0 встроена SQLite 3.45.0. В контейнерах и локальной Console проверяются ссылки, журналы и права владельца в Unix. База и WAL должны поступать из доверенного источника. Для пилота предпочтителен PostgreSQL. |
| [CVE-2026-119376](https://security-tracker.debian.org/tracker/CVE-2026-119376) | sqlite3 | вне образа | Не используется | Произвольные цепочки COLLATE не включаются в шаблоны запросов. |
| [CVE-2026-119377](https://security-tracker.debian.org/tracker/CVE-2026-119377) | sqlite3 | вне образа | Не используется | Разграничение прав выполняет сервер. Нет политик sqlite3_set_authorizer, которые можно было бы обойти. |
| [CVE-2026-119378](https://security-tracker.debian.org/tracker/CVE-2026-119378) | sqlite3 | вне образа | Не используется | Оба движка собраны с R-Tree. Таблицы R-Tree, пользовательские схемы и прямые записи в индексы отсутствуют. |
| [CVE-2026-119379](https://security-tracker.debian.org/tracker/CVE-2026-119379) | sqlite3 | вне образа | Не используется | У Node доступен ENABLE_SESSION, у Prisma его нет. Копирование не применяет и не объединяет внешние changeset. |
| [CVE-2026-119586](https://security-tracker.debian.org/tracker/CVE-2026-119586) | sqlite3 | вне образа | Нет компонента | Нет консоли sqlite3 с командой .recover. |
| [CVE-2026-119591](https://security-tracker.debian.org/tracker/CVE-2026-119591) | sqlite3 | вне образа | Не используется | Нет пользовательских представлений или произвольного SQL с count над VALUES. Файлы базы доверенные. |
| [CVE-2026-145576](https://security-tracker.debian.org/tracker/CVE-2026-145576) | sqlite3 | вне образа | Не используется | Нет использования SQL-расширения zipfile. Пакеты приложения обрабатываются отдельно. |
| [CVE-2026-145577](https://security-tracker.debian.org/tracker/CVE-2026-145577) | sqlite3 | вне образа | Не используется | Разграничение прав выполняет сервер. Нет политик sqlite3_set_authorizer, которые можно было бы обойти. |
| [CVE-2026-152923](https://security-tracker.debian.org/tracker/CVE-2026-152923) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-154739](https://security-tracker.debian.org/tracker/CVE-2026-154739) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-154740](https://security-tracker.debian.org/tracker/CVE-2026-154740) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-154741](https://security-tracker.debian.org/tracker/CVE-2026-154741) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-154742](https://security-tracker.debian.org/tracker/CVE-2026-154742) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-156327](https://security-tracker.debian.org/tracker/CVE-2026-156327) | sqlite3 | вне образа | Не используется | Нет вызовов расширения sha1_query. |
| [CVE-2026-156328](https://security-tracker.debian.org/tracker/CVE-2026-156328) | sqlite3 | вне образа | Не используется | Оба движка собраны с R-Tree. Таблицы R-Tree, пользовательские схемы и прямые записи в индексы отсутствуют. |
| [CVE-2026-156329](https://security-tracker.debian.org/tracker/CVE-2026-156329) | sqlite3 | вне образа | Не используется | Копия SQLite создаётся через node:sqlite backup. Команда VACUUM над внешней базой не выполняется. |
| [CVE-2026-156330](https://security-tracker.debian.org/tracker/CVE-2026-156330) | sqlite3 | вне образа | Не используется | FTS5 скомпилирован в обоих движках, таблиц FTS5 и запросов MATCH в схеме и коде Kivri нет. Внешний SQL не принимается. |
| [CVE-2026-156331](https://security-tracker.debian.org/tracker/CVE-2026-156331) | sqlite3 | вне образа | Не используется | Node 3.54.1 попадает в диапазон, но копирует страницы и не исполняет вложенный RIGHT JOIN. Prisma 3.45.0 старше диапазона. |
| [CVE-2026-156332](https://security-tracker.debian.org/tracker/CVE-2026-156332) | sqlite3 | вне образа | Нет компонента | Нет sqlite3 CLI с обработчиком qrf. |
| [CVE-2026-156333](https://security-tracker.debian.org/tracker/CVE-2026-156333) | sqlite3 | вне образа | Не используется | FTS3 скомпилирован. Таблицы FTS3 и FTS4, сниппеты и поиск MATCH не используются. |
| [CVE-2026-156334](https://security-tracker.debian.org/tracker/CVE-2026-156334) | sqlite3 | вне образа | Не используется | FTS3 скомпилирован. Таблицы FTS3 и FTS4, сниппеты и поиск MATCH не используются. |
| [CVE-2026-156335](https://security-tracker.debian.org/tracker/CVE-2026-156335) | sqlite3 | вне образа | Нет компонента | Ни один из двух встроенных движков не объявляет ENABLE_HIDDEN_COLUMNS. В схеме нет таких столбцов. |
| [CVE-2026-50812](https://security-tracker.debian.org/tracker/CVE-2026-50812) | sqlite3 | вне образа | Не используется | У Node доступен ENABLE_SESSION, у Prisma его нет. Копирование не применяет и не объединяет внешние changeset. |
| [CVE-2026-50813](https://security-tracker.debian.org/tracker/CVE-2026-50813) | sqlite3 | вне образа | Не используется | У Node доступен ENABLE_SESSION, у Prisma его нет. Копирование не применяет и не объединяет внешние changeset. |
| [CVE-2013-4392](https://security-tracker.debian.org/tracker/CVE-2013-4392) | systemd | open, unimportant | Нет компонента | Включена libsystemd, отсутствуют демон и программы systemd для управления правами файлов. |
| [CVE-2023-31437](https://security-tracker.debian.org/tracker/CVE-2023-31437) | systemd | open, unimportant | Нет компонента | Нет journald и механизма запечатывания журналов systemd в контейнере. Сбор логов хоста проверяется отдельно. |
| [CVE-2023-31438](https://security-tracker.debian.org/tracker/CVE-2023-31438) | systemd | open, unimportant | Нет компонента | Нет journald и механизма запечатывания журналов systemd в контейнере. Сбор логов хоста проверяется отдельно. |
| [CVE-2023-31439](https://security-tracker.debian.org/tracker/CVE-2023-31439) | systemd | open, unimportant | Нет компонента | Нет journald и механизма запечатывания журналов systemd в контейнере. Сбор логов хоста проверяется отдельно. |
| [CVE-2026-15059](https://security-tracker.debian.org/tracker/CVE-2026-15059) | systemd | open, not yet assigned | Нет компонента | Нет systemd-oomd и его канала IPC. |
| [CVE-2026-16742](https://security-tracker.debian.org/tracker/CVE-2026-16742) | systemd | open, not yet assigned | Нет компонента | Нет systemd-homed и управляемых им пользователей. |
| [CVE-2005-2541](https://security-tracker.debian.org/tracker/CVE-2005-2541) | tar | open, unimportant | Снижен | Описание относится к tar 1.15.1. В комплекте 1.35, отказ от сохранения владельца и прав, umask 077 и закрытый tmpfs с nosuid. Проверку сохраняем как предосторожность. |
| [CVE-2026-18477](https://security-tracker.debian.org/tracker/CVE-2026-18477) | tar | open, not yet assigned | Не используется | Нет инкрементальных архивов dumpdir. Полная копия распаковывается в приватный каталог после проверки тега. |
| [CVE-2026-18508](https://security-tracker.debian.org/tracker/CVE-2026-18508) | tar | open, not yet assigned | Не используется | Не используется --one-top-level. Дополнительно отклоняются файлы с несколькими жёсткими ссылками. |
| [CVE-2026-5704](https://security-tracker.debian.org/tracker/CVE-2026-5704) | tar | open, not yet assigned | Снижен | Архив целиком аутентифицируется до запуска tar. После извлечения в отдельный tmpfs проверяются имена, типы, ссылки, перечень объектов и хеши. Доверять только собственным копиям. |
| [CVE-2022-0563](https://security-tracker.debian.org/tracker/CVE-2022-0563) | util-linux | вне образа | Нет компонента | Нет chfn и chsh. |
| [CVE-2025-14104](https://security-tracker.debian.org/tracker/CVE-2025-14104) | util-linux | вне образа | Нет компонента | Нет привилегированных программ login-utils для изменения базы пользователей. |
| [CVE-2026-3184](https://security-tracker.debian.org/tracker/CVE-2026-3184) | util-linux | вне образа | Нет компонента | Нет login с параметром -h. |
| [CVE-2023-45853](https://security-tracker.debian.org/tracker/CVE-2023-45853) | zlib | resolved, 1:1.3.dfsg-2 | Исправлено | Debian указывает исправление с 1:1.3.dfsg-2. В образе установлена 1:1.3.dfsg+really1.3.1-1+deb13u1. |

## Контроль повторного прогона

[Скрипт сверки](debian-review.mjs) проверяет платформу, ведомости, видимые зависимости и символы, состав по ролям, границы исправлений и открытые записи. Любое отличие нужно разобрать. Совпадение хешей этих файлов не подтверждает неизменность всего приложения. Идентификаторы конкретной сборки записаны отдельно в images.json.

| Ведомость | SHA-256 |
| --- | --- |
| arm64/admin.native.json | ee167ef57059cdbbf80abe9efc1d4798ba4549286d22213177cd8c26c1732f67 |
| arm64/admin.packages | 6341547d65982ecba5847e0c82ea3a923e5ee4ae5628611affea39dac1199661 |
| arm64/backup-postgres.files | 2a99d2595ff43084736c46340bfaff1c6d0d2016a4b0580582b18c91bb8f7f83 |
| arm64/backup-postgres.native.json | 367f41bb835deb45c9d27e83e3c47c1c7912e75995238d0429c928064e2d5a2b |
| arm64/backup-postgres.packages | 1d0d2c53cfaff073c80dd2dc53bc75114db6a76756f077d41405677dcdef91a0 |
| arm64/backup-postgres.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| arm64/backup-sqlite.files | a3c10906ad48304557f74f1bdab37e61bbea10d1729a70f93b280689f1436a4e |
| arm64/backup-sqlite.native.json | d8735ca1ebdc2006958d5c314f540967d63baca191f55a885f8c47ea7f5d8672 |
| arm64/backup-sqlite.packages | f8edbfc6442e217267794d84adba602143acb5658a4ffa7b5e2496d41f80275f |
| arm64/backup-sqlite.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| arm64/database.files | f69cde229079ccbf6d36a4b39b21d816182e15ff0690360b47a8295d01b007d8 |
| arm64/database.native.json | 1b59acfe62140f5f912fbd5a2fe84275e07ea6a13aead98e8b44e9e4dba5c20d |
| arm64/database.packages | 7b7a7cea3ead66c40c6945e5e123d1b8eb0ab7b35f317f197800419486985612 |
| arm64/database.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| arm64/postgres.files | 84be38f7f5feb26c775ad15489120b1146d7ced1f63184c66cb18042877c3f8c |
| arm64/postgres.native.json | 4d74a877c8da6df27654c1e5f78336bc0dbb2f0608f54383445aa52f6daecd0e |
| arm64/postgres.packages | a24aa4c06ce5020ec251480713f3ab532538fba794fa2e92831607c9accb7c02 |
| arm64/postgres.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| arm64/sqlite.files | 84be38f7f5feb26c775ad15489120b1146d7ced1f63184c66cb18042877c3f8c |
| arm64/sqlite.native.json | 4d74a877c8da6df27654c1e5f78336bc0dbb2f0608f54383445aa52f6daecd0e |
| arm64/sqlite.packages | a24aa4c06ce5020ec251480713f3ab532538fba794fa2e92831607c9accb7c02 |
| arm64/sqlite.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| amd64/admin.native.json | ff10577ad346f5c96a2ba106e835b80e10fc6ae876eb41cb481c92cd47101517 |
| amd64/admin.packages | f7c5814ae386ef7d2f23b4518c2d760e3dfa0d46ae1650a64fe22e96d0bd2820 |
| amd64/backup-postgres.files | 1ecc99c9988a5d86c0533f1e812c6d2d31c26060db99199e85f00fe4db7b1fdc |
| amd64/backup-postgres.native.json | e97aa98b2e6d4180aeb7bade7a5cc4ac042213a05f5c1f6a866203ac0890f58b |
| amd64/backup-postgres.packages | c09b76a15a288437631e190a77fba479bb42cbac0d9e807ad4b8b34ace7ca82f |
| amd64/backup-postgres.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| amd64/backup-sqlite.files | 770454744b535b2fbe1074af3454f1a5645b6e504d3a8e096c81030d139fe700 |
| amd64/backup-sqlite.native.json | f381d4cd1c024cd293142fb2eb152d7d162600fa81c0aa9e7e5f3d9e7da8ee9f |
| amd64/backup-sqlite.packages | d621c6d5bcaad659d6ba45fb11eaad548a697fa5e04e3e1f6f33e573f3c1521e |
| amd64/backup-sqlite.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| amd64/database.files | 00c7eb190145299e0373bb145ac693ee09387273a4f29a8da9e30d2c06e2f9fa |
| amd64/database.native.json | 62e15c42bf68b37b58c1fa2918d2dfe890dacc499291630317abf548832e47ac |
| amd64/database.packages | c0fafba390014f1b6bf40238cc9189c4bb839a29229461eb3a7903da72ca653d |
| amd64/database.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| amd64/postgres.files | b9e426df905c48aba9b1baf2955cd73b43a2180250024accce36da573fdc0fc2 |
| amd64/postgres.native.json | 0cc79ee29ea4aae9335fec1b3153abdec19e9e8c3ce81a0e1806f8a6b89f1cc4 |
| amd64/postgres.packages | 38f021e798346942b26425944d31a006ca075efc77b263968c389505fd27345a |
| amd64/postgres.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |
| amd64/sqlite.files | b9e426df905c48aba9b1baf2955cd73b43a2180250024accce36da573fdc0fc2 |
| amd64/sqlite.native.json | 0cc79ee29ea4aae9335fec1b3153abdec19e9e8c3ce81a0e1806f8a6b89f1cc4 |
| amd64/sqlite.packages | 38f021e798346942b26425944d31a006ca075efc77b263968c389505fd27345a |
| amd64/sqlite.release | dc9c3051d3ba0ff2fd430e1698fa4e223e4a20625fbc200975cb5c3ed56dff79 |

### Источники без автоматического сопоставления

Для каждой архитектуры проверены версии 40 бинарных пакетов из 33 исходных. Версии исходных пакетов всех 37 позиций Debian и трёх позиций PGDG совпали с кандидатами подписанных индексов [Debian 13](https://packages.debian.org/trixie/) и [PGDG](https://www.postgresql.org/download/linux/debian/). Среди них семь источников без карточки в снимке трекера (ca-certificates, keyutils, libcap-ng, libselinux, readline, tzdata, xxhash). [Клиент libpq 19.0](https://www.postgresql.org/support/security/19/) используется с [сервером и клиентом 17.12](https://www.postgresql.org/support/security/17/). [Nginx 1.30.9](https://nginx.org/en/security_advisories.html) получен отдельно от системных библиотек. Эти десять источников остаются вне автоматического сопоставления CVE. Сравнение версий не заменяет проверку бюллетеней и происхождения бинарников.

| Роль | Проверить отдельно |
| --- | --- |
| admin.unknown | nginx |
| backup-postgres.unknown | ca-certificates, keyutils, libselinux, postgresql-17, postgresql-19, readline, tzdata, xxhash |
| backup-sqlite.unknown | ca-certificates, libselinux, tzdata |
| database.unknown | ca-certificates, keyutils, libcap-ng, libselinux, postgresql-17, postgresql-19, readline, tzdata, xxhash |
| postgres.unknown | ca-certificates, tzdata |
| sqlite.unknown | ca-certificates, tzdata |
