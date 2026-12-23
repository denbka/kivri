---
title: Флаги и эксперименты
description: Проверьте новый главный экран и измерьте частоту достижения цели.
---

Включите `newHome` для половины подходящих установок. Ревизия `0` создаёт ключ. Для правок укажите текущую ревизию. При включённом [согласовании](/ru/docs/settings-review/) дождитесь одобрения.

В [Console](/ru/docs/admin/) выберите **Флаги и настройки → + Флаг**. Задайте ключ на вкладке «Значения», долю 50% и эксперимент в «Доставке», владельца в «Свойствах». У вкладок один черновик. До сохранения проверьте аудиторию. Пустое условие допускает все подходящие устройства.

```sh
kivri settings Wallet-iOS Production newHome --revision 0 --set \
  '{"kind":"flag","owner":"Mobile","value":true,"fallback":false,"rollout":50,"experiment":{"goal":"finish","minDevices":20}}'
kivri settings Wallet-iOS Production --due-soon
kivri settings Wallet-iOS Production --stale
```

## Чтение флага и отправка результата [#read-a-flag-and-report-the-outcome]

Используйте постоянный случайный ID установки. Читайте флаг при показе экрана, чтобы зарегистрировать показ. Вызывайте `onFinished` в обеих группах. Для `convert` нужен соответствующий показ.

```ts
await client.refresh({ tier: 'pro' });
const screen = client.flag('newHome', false) ? 'new' : 'classic';

async function onFinished() {
  const reported = await client.convert('newHome', 'finish');
  return reported;
}
```

## Сравнение результатов [#compare-results]

```sh
kivri experiment Wallet-iOS Production newHome --json
```

В каждой группе установка учитывается один раз и даёт не более одной конверсии. Пока в каждой группе нет 20 установок, статус — `collecting`, а доли скрыты. `deltaPp` показывает разницу в процентных пунктах. Данные хранятся 30 дней. Изменение аудитории, значений, цели или минимума сбрасывает сравнение.

Отключённые, архивные и просроченные настройки возвращают резервное значение. `trackSettings: false` отключает отчёты о показах и конверсиях. Решения о доступе и платежах принимайте на сервере.
