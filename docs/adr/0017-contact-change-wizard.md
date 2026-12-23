# 0017. Мастер смены контакта: два шага, TTL 10 минут, отзыв доступа

- **Status:** accepted
- **Date:** 2026-10-15 (перенесено в шаблон 2026-12-23, синхронизация auth-suite v1.12; ред. 3/5 контракта v1.10)
- **Связанные:** ADR-0011 (OTP/звонок), ADR-0012 (коды ошибок), ADR-0016 (классификация отказов), ADR-0026 (настройки телефонных каналов)
- **Контракт:** `docs/auth-v1-contract.md` v1.12, § «Смена контакта — мастер из двух шагов (v1.10)»

## Контекст

Смена контакта (`POST /users/me/contact-change/request|verify|cancel`) требует подтверждения **двух** сторон:
нового контакта (куда переезжаем) и текущего (защита от угона аккаунта — иначе украденный пароль
превращается в постоянный захват). На живой приёмке (27.10.2026) выяснилось, что одновременное
подтверждение обеих сторон невыполнимо при звонковом канале: код на новый контакт жил 5 минут, а шаг
«позвоните со старого номера» съедал это время; «ещё не позвонили» отдавалось как `OtpExpired`
(сообщение про код, которого в сценарии нет), а перевыпуска кода без `cancel` + повторного reauth не было.

Контракт v1.10 (ADR-0017 ред. 3) развёл подтверждения по разным вызовам. Фронт перенёс это решение
в шаблон (блок F5 синхронизации v1.12).

## Решение (фронт)

### 1. Шаги мастера вычисляются из состояния, а не хранятся

`useContactChangeStore` (`entities/contact-change`) держит смену и вычисляет шаг:

```
form → old → new
```

- `form` — новое значение + текущий пароль (`reauth` → `request`);
- `old` — шаг 1, подтверждение **текущего** контакта (`verify-old`), только при `requiresOldChallenge`
  и пока `oldVerified === false`; после успеха шаг переключается сам (`markOldVerified`);
- `new` — шаг 2, подтверждение **нового** контакта (`resend` / `verify`).

Шаг не хранится отдельным полем: он производный от `requiresOldChallenge` + `oldVerified`, поэтому
после перезагрузки вкладки восстанавливается из ответа `GET .../status` (бэкенд — источник правды).

### 2. `changeToken` в sessionStorage, TTL 10 минут

`changeToken` нужен `verify-old`, `verify`, `resend` и `cancel` (не одноразовый). Хранится только в
**sessionStorage** (на вкладку, умирает с ней) под ключом `app.contact-change.pending`, TTL равен
TTL записи смены на бэке (10 минут). Это не credential чужой сессии: токен привязан к
`(userId, channel, newValue, oldValueAtRequest)` и после `verify`/`cancel` бесполезен.

### 3. Поллинг звонковых челленджей

Кода в звонковом сценарии нет — подтверждение появляется на стороне провайдера. Мастер
(`features/account`, `useContactChangeWizard`) опрашивает `GET .../status` раз в 5 секунд
(интервал безопасен: бэкенд троттлит опрос), пока шаг — звонковый:

- `oldStatus === 'verified'` → авто-завершение шага 1 (`confirmOld`);
- `newStatus === 'verified'` → авто-применение (`verify`);
- `422 CallVerificationPending` (`details.retryAfter`) — не ошибка кода: hint «позвоните и подождите
  N», опрос продолжается.

### 4. Успех `verify` отзывает доступ — локальная сессия сбрасывается сразу

Бэкенд при применении смены гасит сессии Keycloak и ставит метку по `sub` (ADR-0018 бэка):
следующий запрос получит `401`. Поэтому фронт после успешного `verify` делает `clearSessionState()`
(токены + user + contact-change + кэш TanStack Query) **до** навигации, иначе guard дёрнет
`/users/me` уже отозванным токеном. Пользователь входит заново новым контактом.

`503` на `verify` = «ничего не применено», `changeToken` жив: сессию не трогаем, повтор безопасен
(уважаем `Retry-After`).

### 5. Оркестрация через `actions`-prop

Мастер живёт в слое `features/account` (`useContactChangeWizard` + `ContactChangeCard`) и получает
flow-действия (`requestContactChangeFlow`, `confirmOldContactFlow`, `resendContactChangeFlow`,
`verifyContactChangeFlow`, `cancelContactChangeFlow`, `onVerified`) от страницы `/account/security`
через `actions`-prop. Слой `features` не импортирует `processes` даже типами — запрет держат
`import-rules.test.ts` и ESLint `no-restricted-imports`.

### 6. Обратная совместимость контракта

`verify` принимает `oldCode` (старый клиент) и в этом случае сам закрывает шаг 1; `newCode`
обязателен только при `newMethod: 'otp'`. Мастер всегда идёт через `verify-old` — шаг 1 явный.

## Последствия

- Появляется слой `features/account` — первый feature-слайс шаблона; конвенция «страница передаёт
  действия» закреплена для будущих фич.
- Поле контакта в мастере — `TextField` с `inputmode`/`readonly` (+`contactUnlocked`): форма содержит
  пароль, и readonly до первого взаимодействия защищает от автозаполнения логина менеджером паролей;
  `PhoneInput` (RU-маска) в мастере не используется.
- Уведомления на оба контакта — обязанность бэкенда (best-effort), фронт их не показывает.

## Ссылки

- `docs/integration-backend.md` § Account security (таблица эндпоинтов v1.9/v1.10)
- `docs/auth-v1-contract.md` v1.12 — семантика `verify-old`/`resend`/`status`, TTL 10 минут
- `src/features/account/`, `src/entities/contact-change/`
