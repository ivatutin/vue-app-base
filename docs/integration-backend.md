# Интеграция с backend

Источник истины по контракту API. Все факты сверены с кодом репозитория [`njs-server`](https://github.com/ivatutin/njs-server) (локально: `C:/WORK/v1m/njs-server`). При расхождении документа и кода бэка побеждает **код бэка** — обновляй этот файл.

Этот документ — explanation, а не reference. Точное и интерактивное описание контракта — Swagger UI: `http://localhost:3001/api/v1/docs` (когда бэк запущен).

---

## Стек

| | |
|---|---|
| Framework | NestJS 11 + TypeScript 5.9 (SWC builder) |
| Node | 20 LTS |
| DB | PostgreSQL 16 + Prisma 7 (multiSchema) |
| Cache / blacklist | Redis 7 (ioredis) |
| Identity | Keycloak 24 (OpenID Connect) |
| Validation | Zod 4 (DTO + env) |
| Logging | Pino (structured JSON) |
| Зрелость | production-ready reference, 106 unit-тестов, 95%+ coverage |

Архитектура — DDD + Hexagonal, Modular Monolith. User и Auth — изолированные bounded contexts, общаются через domain events.

---

## URL и префикс

| | |
|---|---|
| Base URL (dev) | `http://localhost:3001/api/v1` |
| Префикс | `api/v1` (`APP_PATH_PREFIX` в `njs-server/.env.example:4`) |
| Swagger UI | `http://localhost:3001/api/v1/docs` |
| Health-check | `http://localhost:3001/api/v1/health` |
| WebSocket | **не реализован** (не плодить `VITE_WS_HOST` на фронте) |
| CORS | **не настроен** на бэке — для dev обязательно нужен Vite proxy (см. ROADMAP Фаза 1) |

---

## Auth-механика

**Bearer JWT в `Authorization` header — единственный способ.** Никакого httpOnly cookie бэк не выдаёт.

### Login

`POST /auth/sign-in` (public)

Body:
```json
{ "email": "user@example.com", "password": "..." }
```

Response 200 (`TokenPairResponseDto`):
```json
{ "accessToken": "...", "refreshToken": "...", "expiresIn": 3600 }
```

`expiresIn` — время жизни **access**-токена в секундах. Бэк аутентифицируется в Keycloak через password grant. При первом sign-in для пользователя бэк также создаёт local User-запись (через `UserSignedInEvent` — асинхронно).

### Refresh

`POST /auth/refresh` (public)

Body:
```json
{ "refreshToken": "..." }
```

Response 200 — новая пара токенов (тот же `TokenPairResponseDto`). 401 — токен истёк или был отозван.

Rotation: ожидаем, что бэк возвращает **новый** refresh-токен в ответе (нужно использовать его, не старый).

### Sign-out

`POST /auth/sign-out` (protected, требует **оба** токена)

Headers:
```
Authorization: Bearer <accessToken>
```

Body:
```json
{ "refreshToken": "..." }
```

Response 204. Бэк отзывает refresh в Keycloak и кладёт access в Redis-blacklist до его естественного истечения.

### JWT claims

```ts
{ sub: string, email: string, roles: string[] }
```

`sub` — стабильный ID от Keycloak, используется для поиска local User в `/users/me`. Источник: [`njs-server` `src/modules/auth/domain/ports/identity-provider.port.ts:11-16`].

### Поведение при 401

Любой protected endpoint без валидного `Authorization` возвращает 401 в общем формате ошибки (см. ниже). Это сигнал клиенту попробовать `refresh` → повторить запрос.

---

## Формат ответов

- **camelCase** (не snake_case).
- **Плоский ответ** — сразу сущность, без обёртки `{ data, meta }`.
- **Timestamps** — ISO8601 (`.toISOString()`).
- **Числа в JSON** — стандартные (без BigInt-сериализации).
- **Nullability** — поля типа `email`/`phone`/`firstName`/`lastName` могут быть `null`, **не `undefined`** (бэк явно мапит `?? null` в [`njs-server` `src/modules/user/interfaces/http/mappers/user-http.mapper.ts:14-15`]).

Пагинация — пока не нужна (User-list ещё не реализован), формат не зафиксирован.

---

## Формат ошибок

Единый формат от глобального filter'а [`njs-server` `src/shared/infrastructure/filters/all-exceptions.filter.ts:11-18`]:

```ts
interface ErrorResponseBody {
  statusCode: number
  timestamp: string        // ISO8601
  path: string             // request URL
  error: string            // контрактный код ошибки (ADR-0012): "ContactAlreadyExists", "OtpInvalid", ...; у Nest-исключений (400 от Zod) — строка от Nest
  message: string | string[]   // string обычно, string[] при Zod-валидации
  details?: unknown        // подробности (Zod errors, и т.п.) — отсутствует при 5xx
}
```

**Маппинг доменных ошибок на HTTP-статусы** (`all-exceptions.filter.ts:55-126`):

| Domain error | HTTP | Когда |
|---|---|---|
| `UnauthorizedError` | 401 | invalid credentials, протухший токен |
| `ForbiddenError` | 403 | роль/право не подходит |
| `EntityNotFoundError` | 404 | сущность не найдена |
| `ConflictError` | 409 | email/phone уже существуют |
| `RuleViolationError`, любая `DomainError` | 422 | нарушение бизнес-инварианта |
| `HttpException` (от Nest) | как было | напр. 400 от Zod-валидации |
| **5xx** | 500 | message в response затирается на `"Internal server error"`, `details` опускается |

**Что попадает в `error`:** у `DomainError`-наследников — **контрактный код** (`DomainError.code`), а не имя класса: по умолчанию это имя класса без суффикса `Error`, но наследники переопределяют его — `EmailAlreadyExistsError` → `ContactAlreadyExists`, `UserNotFoundError` → `UserNotFound`, `InvalidContactsError` → `InvalidContacts` ([`njs-server` `src/shared/infrastructure/filters/all-exceptions.filter.ts:95-107`]). Матчить ошибки нужно по реестру `ErrorCode` (`matchError`), а не по имени класса или тексту сообщения.

**Пример 400 (Zod-валидация)** — `message` массивом, `details` содержит подробности от Zod.

**Пример 409 (дубликат email)**:
```json
{
  "statusCode": 409,
  "timestamp": "2026-05-22T10:00:00.000Z",
  "path": "/api/v1/users",
  "error": "ContactAlreadyExists",
  "message": "Email already exists"
}
```

**Пример 422 (нарушение бизнес-правила)**:
```json
{
  "statusCode": 422,
  "timestamp": "2026-05-22T10:00:00.000Z",
  "path": "/api/v1/users/abc-123/suspend",
  "error": "RuleViolation",
  "message": "Can only suspend active users"
}
```

---

## Endpoints

### Auth (`/auth/*`)

| Метод + Path | Auth | Body | Response | Что |
|---|---|---|---|---|
| `POST /auth/sign-in` | public | `{ email, password }` | 200 → `TokenPair` |  |
| `POST /auth/refresh` | public | `{ refreshToken }` | 200 → `TokenPair` |  |
| `POST /auth/sign-out` | protected | `{ refreshToken }` + Bearer header | 204 |  |

Источник: [`njs-server` `src/modules/auth/interfaces/http/auth.controller.ts`].

### Users (`/users/*`) — все protected

| Метод + Path | Body | Response | Что |
|---|---|---|---|
| `POST /users` | `CreateUserDto` | 201 → `UserResponseDto` | Создаёт пользователя в `pending_verification`. 409 на дубликат email/phone. 422 если ни email ни phone не передан |
| `GET /users/me` | — | 200 → `UserResponseDto` | Текущий пользователь по `sub` из JWT. **Может вернуть 404**, если local user не создан (баг доставки `UserSignedInEvent`) |
| `GET /users/:id` | — | 200 → `UserResponseDto` | По UUID. 404 если нет |
| `PATCH /users/:id/profile` | `{ firstName?: string\|null, lastName?: string\|null }` (хотя бы одно) | 200 → `UserResponseDto` |  |
| `PATCH /users/:id/contacts` | `{ email?: string\|null, phone?: string\|null }` (хотя бы одно) | 200 → `UserResponseDto` | 409 на дубликат. 422 если контакт уже verified — менять нельзя напрямую |
| `POST /users/:id/email/verify` | `{ code }` (placeholder, не валидируется) | 200 → `UserResponseDto` | `emailVerified: true` |
| `POST /users/:id/phone/verify` | `{ code }` (placeholder) | 200 → `UserResponseDto` | `phoneVerified: true` |
| `POST /users/:id/suspend` | — | 200 → `UserResponseDto` | 422 если уже не active |
| `POST /users/:id/activate` | — | 200 → `UserResponseDto` | 422 если нет verified контакта |
| `DELETE /users/:id` | — | 204 |  |
| `POST /users/me/logout-all` ⟵ *v1.4* | — (тела нет) | 204 | Выход со **всех** устройств: гасит все сессии Keycloak + метка отзыва по `sub` (умирает и текущий access-токен). Без `X-Reauth-Token`, идемпотентно; отказ инфраструктуры → `503` (без нового кода). Реализация — [`njs-server` `src/modules/auth/interfaces/http/account-security.controller.ts`], см. также Phase 4 ниже |

Источник: [`njs-server` `src/modules/user/interfaces/http/user.controller.ts`].

---

## Auth endpoints planned (Phase 1-5 auth/registration suite)

> **Статус:** контракт заморожен — [auth-v1-contract.md](auth-v1-contract.md) **v1.12** (23.12.2026: синхронизация auth-suite v1.12 в шаблон; зеркало перекопировано, sha256 `D5E47FEA…`). Эндпоинты Phase 0-2 и Phase 4 **реализованы на backend** и проверены на живом стеке (в таблицах ниже — ✅); Phase 3 (соцвход) — **вне объёма Auth v1**, роутов на backend нет.
>
> ✅ в таблицах = «эндпоинт есть и работает на бэкенде» (сверено по роутам контроллеров; конвенция согласована 16.10.2026). После живой приёмки с фронта в разделе появляется строка «проверено с фронта <дата>».
>
> Архитектура — [ADR-0013 Keycloak Hybrid (Strategy C)](adr/0013-keycloak-hybrid-integration.md). Полные backend specs (Keycloak Admin calls, NestJS module structure, error mapping) — в [backend-auth-implementation.md](backend-auth-implementation.md). Timeline — в [auth-roadmap.md](auth-roadmap.md).
>
> Имя раздела оставлено историческим: на «Auth endpoints planned» ссылаются контракт (v1.4) и ADR-0013.
>
> **MSW-моки не используются.** Backend готов, фронт работает против живого API (dev — Vite-proxy `/api → http://localhost:3001`). Слоя `src/shared/lib/msw/` в проекте нет, `VITE_USE_MSW` не задействован (решение координатора, 16.10.2026).

### Foundation (Phase 0) — OTP service

| Метод + Path | Auth | Body | Response | Phase · backend |
|---|---|---|---|---|
| `POST /auth/otp/send` | public | `{ channel: 'phone', target, purpose }` | 200 → `OtpChallengeResponse` | 0 ✅ |
| `POST /auth/otp/verify` | public | `{ challengeId, code }` | 200 → `{ challengeId, verified: true, verificationToken }` | 0 ✅ |

`OtpChallengeResponse`:
```typescript
{
  challengeId: string,
  channel: 'phone',
  target: string,         // masked: '+7 (***) ***-12-34'
  expiresAt: string,      // ISO8601
  cooldownSeconds: number,
  codeLength: 6,
}
```

`purpose ∈ 'sign-up' | 'sign-in' | 'verify-contact' | 'change-contact-old' | 'change-contact-new' | 'set-password'`.

**Errors:**
- `409 ContactAlreadyExists` — при `purpose='sign-up'` если target уже зарегистрирован
- `422 OtpRateLimited` с `details: { retryAfter: number }` — слишком частые запросы
- Для `purpose='sign-in'` — **всегда 200** silently (anti-enumeration), реально OTP не шлём если phone не существует

**Verify errors:**
- `422 OtpInvalid` — wrong code (attempts++)
- `422 OtpExpired` — challenge не найден / TTL истёк
- `422 OtpTooManyAttempts` — ≥5 wrong → challenge locked

**Backend impl:** наш Redis (argon2id hash) + SMS provider abstraction (Twilio/SMS.ru). См. backend-auth-implementation.md § Phase 0.

### Email registration (Phase 1) — Keycloak magic link

| Метод + Path | Auth | Body | Response | Backend |
|---|---|---|---|---|
| `POST /auth/sign-up/email` | public | `{ email, password, acceptedTerms: true, firstName?, lastName? }` | 201 → `{ user: UserDto (pending_verification), verifyEmailSent: true }` | ✅ |
| `POST /auth/verify-email/resend` | public | `{ email }` | 202 Accepted (anti-enumeration: всегда 202) | ✅ |

> **Проверено с фронта 16.10.2026 (API-проба живого стенда):** `sign-up/email` → `201 { verifyEmailSent: true }`,
> `status: pending_verification`; письмо `VERIFY_EMAIL` появилось в Mailpit, ссылка внутри ведёт на Keycloak
> (`/realms/app/login-actions/action-token?key=…`), а не в наше приложение; `verify-email/resend` → `202`, причём
> и для несуществующего адреса тоже `202` (anti-enumeration подтверждена живьём). UI-прогон руками — при ручной приёмке.

**Backend impl:**
- `users.create({email, credentials: [{type:'password', value: password}], emailVerified: false, requiredActions: ['VERIFY_EMAIL']})` + `users.sendVerifyEmail(id)`
- Пользователь кликает в magic link → Keycloak `VERIFY_EMAIL` event → backend listener обновляет Postgres shadow
- Frontend на `/auth/verify-email` polling `GET /users/me` каждые 5s (TanStack Query `refetchInterval`)

**Errors:**
- `409 ContactAlreadyExists` — email занят
- `422 PasswordPolicyViolation` (Keycloak policy fail, `details.message`)
- `422 TermsNotAccepted` — если `acceptedTerms !== true`

### Forgot password (Phase 1.5) — Keycloak Required Action

| Метод + Path | Auth | Body | Response | Backend |
|---|---|---|---|---|
| `POST /auth/forgot-password` | public | `{ email }` | 202 Accepted (всегда, anti-enumeration) | ✅ |

> **Проверено с фронта 16.10.2026:** `POST /auth/forgot-password` → `202` и для существующего адреса, и для
> несуществующего (anti-enumeration живьём); письмо пришло в Mailpit (subject «Update Your Account»), ссылка внутри ведёт
> на **Keycloak** (`/realms/app/login-actions/action-token?key=…`) и в приложение не возвращает — поэтому экран нового
> пароля у нас не нужен, а обработчик `/auth/login?reset=success` оставлен заделом на случай `redirect_uri`.

**Backend impl:** `users.executeActionsEmail(id, ['UPDATE_PASSWORD'], { lifespan: 3600 })`. Keycloak шлёт magic link → пользователь устанавливает новый пароль на Keycloak page.

Frontend: одна страница `/auth/forgot-password` (email input + landing «Письмо отправлено»). После клика в magic link — redirect на `/auth/login?reset=success` с toast.

**Rate limit:** 3 запроса / час per email.

### Phone registration + Phone OTP login (Phase 2)

| Метод + Path | Auth | Body | Response | Backend |
|---|---|---|---|---|
| `POST /auth/sign-up/phone` | public | `{ phone (E.164), verificationToken, acceptedTerms: true, firstName?, lastName? }` | 201 → `{ user, tokens }` | ✅ |
| `POST /auth/sign-in/phone` | public | `{ phone, verificationToken (purpose='sign-in') }` | 200 → `TokenPair` | ✅ |

> **Проверено с фронта 16.10.2026 (живой стенд):** `otp/send` (sign-up) → `200` + код в логе бэкенда (`[dev-sms]`);
> `otp/verify` → `200 { verified: true, verificationToken }` (**1.6 с**); `sign-up/phone` → `201 { user, tokens }`
> (`status: active`, `phoneVerified: true`, **6.5 с**), выданный access-токен принят `GET /users/me`.
> Anti-enumeration: `otp/send` с `purpose='sign-in'` для незарегистрированного номера → `200`.
> **Тайминги:** первый (холодный) прогон цепочки занял **>30 с** — клиент отвалился по таймауту, а бэкенд операцию довёл
> (пользователь создан, CIBA-минт завершился); повторный прогон — 6.5 с. Для UI это значит: первый телефонный вход после
> холодного старта бэкенда может закончиться таймаутом (30 с — дефолт `HttpClient`), повторный запрос проходит.

**Backend impl:**
- Sign-up: validate verificationToken → `users.create({username: uuid(), attributes: {phoneNumber: [phone], phoneVerified: ['true']}, credentials: []})` (passwordless) → status `active` → auto-login через Token Exchange
- Sign-in: lookup user by `phoneNumber` attribute → если нет → 401 `InvalidCredentials` (anti-enumeration) → Token Exchange → TokenPair

**Errors:**
- `422 VerificationTokenInvalid` / `Expired`
- `409 ContactAlreadyExists` (race condition)
- `401 InvalidCredentials` (для sign-in — единый ответ для unknown phone и wrong OTP)

### Обратный звонок — второй канал подтверждения телефона (v1.2)

Тот же шаг, что и SMS-код, но пользователь **звонит на сервисный номер**. `verificationToken` — **тот же**, что выдаёт
`POST /auth/otp/verify`, и предъявляется в существующие `POST /auth/sign-up/phone` / `sign-in/phone` без изменений.

| Метод + Path | Auth | Body | Response | Backend |
|---|---|---|---|---|
| `POST /auth/phone/call` | public | `{ phone (E.164), purpose }` (enum как у `otp/send`) | 200 → `PhoneCallChallengeResponse` | ✅ |
| `GET /auth/phone/call/:challengeId` | public | — | **всегда 200** → `PhoneCallStatusResponse` | ✅ |

```typescript
type PhoneCallChallengeResponse = {
  challengeId: string,
  channel: 'phone',
  method: 'call',        // отличает звонковый челлендж от OTP; источник формы — спецификация v1.2 (контракт фиксирует пути, семантику и коды, а не поля DTO)
  callTo: string,        // общий сервисный номер, напр. '+7 (800) 500-8275'
  expiresAt: string,     // ISO; окно на звонок — 5 минут
  cooldownSeconds: number,
  otpFallback: true,     // SMS-код тем же номером: POST /auth/otp/send
}

type PhoneCallStatusResponse = {
  challengeId: string,
  status: 'pending' | 'verified' | 'expired' | 'failed',
  verificationToken?: string,  // только при status='verified'; повторный GET отдаёт тот же токен (TTL 10 мин)
  reason?: string,             // только при status='failed'
}
```

**Семантика (важно для фронта):**

- терминальные состояния — **200 + `status`**, а не ошибка → **новых кодов в реестре нет** (v1.2);
- polling `GET` — 3-5 с; `expired` (окно истекло, челлендж вытеснен новым стартом или неизвестен) → «начать заново»;
- опрос провайдера на бэкенде троттлится (`CALL_POLL_MIN_SECONDS`), на повторный `GET` при `verified` приходит тот же токен — polling 3-5 с безопасен;
- `failed` → показать `reason`; `otpFallback` → кнопка «получить код вместо звонка»;
- anti-enumeration: при `purpose='sign-in'` `POST` **всегда** 200, заявка создаётся и для незарегистрированного номера;
- `409 ContactAlreadyExists` (только `purpose='sign-up'`), `422 OtpRateLimited` (`details.retryAfter`) — как у `otp/send`;
- провайдер недоступен на старте → `503` **без нового кода** (generic-сообщение);
- UI: `callTo` + ссылка `tel:`, таймер до `expiresAt`, текст «звонить нужно с этого же номера».

> **Проверено с фронта 16.10.2026 (живой стенд):** `POST /auth/phone/call` (`purpose: 'sign-up'`) → `200` с
> `method: 'call'`, `callTo = +7 (800) 000-00-00` (dev-заглушка провайдера), `otpFallback: true` и окном 5 минут;
> опрос `GET /auth/phone/call/:id` → `pending`, `pending`, затем **`verified` + `verificationToken` (43 симв.)** на t+15 с
> (совпадает с `SMSRU_DEV_CONFIRM_AFTER_SECONDS=15`); этот токен принят `POST /auth/sign-up/phone` → `201`, пользователь
> `active`, `phoneVerified: true` (**5.2 с**), выданный access-токен принят `GET /users/me`.
> **Токен привязан к `purpose`:** токен, полученный звонком с `purpose: 'sign-in'`, в `sign-up/phone` даёт
> `422 VerificationTokenInvalid` — граница проверена живьём.
> **Rate limit звонкового канала** живой: повторный старт на тот же номер в пределах cooldown → `422 OtpRateLimited`
> с `details.retryAfter` (60 с на target).

> ⚠️ **Особенность стенда для приёмки звонкового канала (найдено 16.10.2026).**
> Провайдер звонка работает только у приложения **с хоста** (в контейнере `NODE_ENV=production` → `503` fail-closed),
> а CIBA-минт токенов (ADR-0015) требует, чтобы **Keycloak** дозвонился до канала аутентификации, а его адрес задан
> в `docker-compose.yml` как контейнерный: `KC_SPI_CIBA_AUTH_CHANNEL__CIBA_HTTP_AUTH_CHANNEL__HTTP_AUTHENTICATION_CHANNEL_URI`
> по умолчанию `http://app-backend:3001/api/v1/internal/ciba/channel`. Поэтому «хост вместо контейнера» ломает минт
> (`sign-up/phone` → `503`, если контейнер остановлен ради порта 3001).
> **Рабочий рецепт без правки конфигов:** держать контейнер `app` поднятым (Keycloak дозвонится до его канала) и
> поднять приложение с хоста на **другом порту** — `set APP_PORT=3101 && npm run start:dev`: состояние челленджей и
> метки минта живут в общем Redis, поэтому контейнерный инстанс подтверждает заявку, начатую хостовым. Так и сделана
> приёмка выше.
> **Альтернатива для бэкенда (одна строка):** дать `CIBA_CHANNEL_URL` указывать на хост
> (`http://host.docker.internal:3001/api/v1/internal/ciba/channel`) — тогда хватит одного хостового инстанса.

### Social auth (Phase 3) — вне объёма Auth v1

> Роутов на backend **нет**: Phase 3 закрыта решением координатора (15.10.2026), работы не открываются.
> Ниже — замороженная форма (контракт v1.3) на случай, если объём пересмотрят.

| Метод + Path | Auth | Body | Response |
|---|---|---|---|
| `GET /auth/providers` | public | — | 200 → `ProviderDescriptor[]` |
| `POST /auth/oidc/callback` | public | `{ code, state, codeVerifier, redirectUri }` | 200 → `{ user, tokens, needsContactCompletion? }` |
| `POST /auth/providers/:id/callback` | public | `<provider-specific raw payload>` | 200 → `{ user, tokens, needsContactCompletion? }` |

`/auth/oidc/callback` — универсальный для Keycloak-brokered providers (Google/GitHub/VK/Yandex если Generic OIDC работает).

`/auth/providers/:id/callback` — для custom flows. Контракт v1.3 фиксирует `:id = 'telegram-widget'`; `telegram-bot` / `vkid` / `yandex` — **зарезервированы** и добавляются аддитивно отдельными предложениями.

Provider payloads:
```typescript
// Telegram Login Widget
{ id: number, first_name: string, last_name?, username?, photo_url?, auth_date: number, hash: string }
// Telegram Bot OTP
{ botSessionToken: string, code: string }
// VK ID custom fallback
{ silentToken: string, uuid: string }
// Yandex custom fallback
{ code: string, state: string, codeVerifier: string }
```

**Backend impl:**
- Keycloak-brokered: standard OIDC token exchange через Keycloak
- Telegram Widget: validate HMAC SHA256 signature (Telegram docs), `users.create` + `addFederatedIdentity({identityProvider: 'telegram', userId, userName})`, Token Exchange
- Telegram Bot: бот хранит sessions в Redis, валидирует OTP, link user
- VK/Yandex fallback: validate через provider API, `users.create` + `addFederatedIdentity`, Token Exchange

**Errors:**
- `422 SocialAuthFailed` (wrong HMAC, expired token, provider rejected; контракт v1.3)
- `409 ProviderAccountLinked` (federated identity уже привязана к другому нашему аккаунту)
- `409 ContactAlreadyExists` (контакт занят другим аккаунтом)
- **Политика линковки (v1.3):** автоматическая привязка провайдера к существующему аккаунту по совпавшему контакту **запрещена** — пользователь входит прежним способом, отдельного эндпоинта привязки в v1.3 нет

`needsContactCompletion: true` если у user нет ни email ни phone (e.g., Telegram-only).

### Account security (Phase 4)

| Метод + Path | Auth | Body | Response | Backend |
|---|---|---|---|---|
| `POST /auth/reauth` | protected | `{ password }` | 200 → `{ reauthToken, expiresAt }` (TTL ~5min, one-shot) | ✅ |
| `POST /users/me/contact-change/request` ⟵ *v1.9* | protected + `X-Reauth-Token` | `{ channel: 'email' \| 'phone', newValue, method?: 'otp' \| 'call' }` | 201 → `{ changeToken, requiresOldChallenge, oldChallengeId?, newChallengeId, newMethod, oldMethod, newCallTo, oldCallTo }` | ✅ |
| `POST /users/me/contact-change/verify-old` ⟵ *v1.10* | protected | `{ changeToken, oldCode? }` | 200 → `{ oldVerified: true, alreadyVerified }` (идемпотентен) | ✅ |
| `POST /users/me/contact-change/verify` ⟵ *v1.9* | protected | `{ changeToken, oldCode?, newCode? }` (`newCode` обязателен только при `newMethod: 'otp'`) | 200 → `UserDto` (с новым контактом + verified) | ✅ |
| `POST /users/me/contact-change/resend` ⟵ *v1.10* | protected | `{ changeToken }` | 200 → `{ newChallengeId, newMethod, newCallTo, expiresAt }` | ✅ |
| `GET /users/me/contact-change/:changeToken/status` ⟵ *v1.9* | protected | — | 200 → статусы `newStatus`/`oldStatus` (`code\|none\|pending\|verified\|expired\|failed`) + `oldVerified`, `newVerified`, `newTargetMasked`, `oldTargetMasked`, `newCallTo`, `oldCallTo`, `expiresAt` | ✅ |
| `POST /users/me/contact-change/cancel` | protected | `{ changeToken }` | 204 | ✅ |
| `POST /users/me/password` | protected + `X-Reauth-Token` | `{ newPassword }` | 204 | ✅ |
| `PATCH /users/me/profile` ⟵ *v1.6* | protected | `{ firstName?, lastName? }` (1–100, хотя бы одно) | 200 → `UserDto` | ✅ |
| `POST /users/me/set-password` | protected | `{ verificationToken (purpose='set-password'), newPassword }` | 204 | ✅ |
| `POST /users/me/logout-all` ⟵ *v1.4* | protected | — (тела нет, **без** `X-Reauth-Token`) | 204 | ✅ |

**Backend impl:**
- Reauth: backend через Keycloak password grant verify current password → signed JWT reauthToken в Redis (one-shot)
- Contact-change: re-auth → OTP на new (опц. на old если verified) → `users.update({email \| attributes.phoneNumber})`
- Password change (frequent): re-auth → `users.resetPassword`
- Password change (forgot-style alternative): `users.executeActionsEmail(['UPDATE_PASSWORD'])` (без re-auth, magic link)
- Set password (passwordless user): OTP на phone → `users.resetPassword`

**Errors:**
- `401 InvalidCredentials` (reauth wrong password)
- `401 ReauthTokenInvalid` / `Expired`
- `422 ChangeTokenExpired` (TTL 10 мин), `OtpInvalid`, `OtpExpired`, `OtpRateLimited` (`details.retryAfter`)
- `422 CallVerificationPending` ⟵ *v1.10* (`details.retryAfter` — звонок ещё не зафиксирован провайдером)
- `422 OldContactNotVerified` ⟵ *v1.10* (применение смены без пройденного шага 1)
- `409 ContactAlreadyExists` (newValue занят)
- `422 ContactChangeAlreadyPending`
- `422 PasswordPolicyViolation`
- `503` (без нового кода) — Keycloak/провайдер недоступен: изменение **не применено**, `changeToken` жив, повтор безопасен (уважаем `Retry-After`)

**Поведенческие следствия (сверено с бэкендом; v1.9/v1.10 — по контракту [auth-v1-contract.md](auth-v1-contract.md) v1.12):**
- **повторный `request` при активной смене → `422 ContactChangeAlreadyPending`** ⇒ перевыпуск кода делается `resend` (новый контакт) или `cancel` → `request`;
- **мастер из двух шагов** (v1.10): шаг 1 (`verify-old`) подтверждает только текущий контакт; `verify` применяет смену только после шага 1 (`422 OldContactNotVerified` иначе); `oldCode` в `verify` принимается для обратной совместимости;
- **TTL челленджей смены контакта — 10 минут** (было 5): двухшаговый сценарий со звонком на старый номер не влезал в 5;
- **успешный `verify` отзывает доступ** (сессии Keycloak + метка по `sub`): приходит `200 UserDto`, но следующий запрос — `401` → увести на вход; факт смены пользователь подтверждает уже после входа;
- `requiresOldChallenge: true` ⇒ мастер собирает шаг 1 (подтверждение прежнего контакта);
- звонковый челлендж подтверждается **поллингом** `GET …/status` (интервал 5 с, кода нет); `CallVerificationPending` — не ошибка кода: «позвоните и подождите»;
- `logout-all` (v1.4): `204` — вышли **везде, включая это устройство** (сбросить токены **до** навигации); `503` — сессии **не** погашены, сессию и токены не трогать; тело пустое — «вышли N сессий» не показывать.

**Фронт (синхронизация v1.12, 23.12.2026):** реализовано полностью, живой smoke — после приёмки бэк-шаблона B0–B5.
- `entities/contact-change` (DTO v1.9/v1.10: `method`, `verify-old`, `resend`, `status`; FSM-стор с `step` (`form → old → new`), `oldVerified`, методами/номерами звонков; persist `app.contact-change.pending`, TTL 10 мин), `entities/auth/api/account.ts` (`reauth`, `changePassword`, `setPassword`, `logoutAll`);
- флоу: `requestContactChangeFlow` (reauth → request, `method` для phone), `confirmOldContactFlow`, `resendContactChangeFlow`, `verifyContactChangeFlow` (успех — `clearSessionState`, `503` — сессия и токен смены живы), `cancelContactChangeFlow`, `changePasswordFlow`, `setPasswordFlow`, `logoutAllFlow`;
- мастер — слой `features/account` (`useContactChangeWizard` + `ContactChangeCard`, оркестрация через `actions`-prop; страница `/account/security`);
- тесты: `src/entities/contact-change/**`, `src/processes/auth-flow/change-contact-flow.test.ts`, `src/features/account/**`.
- `PATCH /users/me/profile` (v1.6) пишет **и в Keycloak, и в shadow-БД** — имя переживает синхронизацию на входе.
  При недоступном Keycloak отвечает `503`; `Retry-After` бэкенд отдаёт на 503 `contact-change/verify` (живая проверка:
  `Retry-After: 3`), на 503 профиля заголовка нет — фронт показывает generic-текст.

### Product settings (v1.9) — флаги телефонных каналов

| Метод + Path | Auth | Body | Response | Backend |
|---|---|---|---|---|
| `GET /settings/public` ⟵ *v1.9* | public | — | 200 → `{ phone: { sms, call, auth, default } }` — **effective** (настройка ∩ провайдер); `auth = sms \|\| call`, `default = call ? 'call' : (sms ? 'otp' : null)`; `Cache-Control: public, max-age=60` | ✅ |
| `GET /admin/settings` ⟵ *v1.9* | `@Roles('admin')` | — | 200 → `{ phone: { requested, effective, reasons, version, updatedAt, updatedBy, default } }` | ✅ |
| `PATCH /admin/settings/:scope` ⟵ *v1.9* | `@Roles('admin')` | `{ value, version }` (`scope = 'phone'`) | 200 → как `GET /admin/settings` | ✅ |

**Ошибки:** `422 SettingInvalid` (`details.reason`), `409 SettingConflict` (`details.currentVersion`).

**Семантика (контракт v1.9, ADR-0026):**
- оба флага `false` ⇒ `POST /auth/sign-up/phone`, `POST /auth/sign-in/phone`,
  `POST /users/me/contact-change/request` (channel=phone) → **403 `PhoneAuthDisabled`**;
- выключенный канал по отдельности → **403 `VerificationChannelDisabled`** (`details.channel`,
  `details.reason`); email-путь не затрагивается;
- `POST /auth/phone/call`: поле `otpFallback` вычисляется (`false`, когда SMS выключен) — фронт
  скрывает «получить код вместо звонка» по `settings.smsEnabled` (гейтинг — по store, не по полю).

**Фронт (F4, 23.12.2026):** `entities/settings` (api/store: `phoneAuthEnabled`, `smsEnabled`,
`callEnabled`, `hasChannelChoice`, `defaultMethod`; fallback `{sms:false, call:true, auth:true,
default:'call'}`); гейтинг `LoginPage`/`RegisterPage` (вкладка «Телефон») и `PhoneVerificationForm`
(переключатель каналов, «код вместо звонка»); страница `/admin/settings`
(`AdminSettingsPage.vue`, permission `settings.manage`).

### Account Console (для advanced ops)

Не наши endpoints — Keycloak нативный self-service UI:

- Manage active sessions → `{KEYCLOAK_URL}/realms/{realm}/account/#/device-activity`
- Linked accounts (отвязать VK/Yandex/Telegram) → `/account/#/linked-accounts`
- Delete account (GDPR) → `/account/#/personal-info`
- MFA TOTP setup (future) → `/account/#/security/signing-in`
- Passkeys (future) → `/account/#/security/signing-in`

Frontend `/account/security` показывает links на эти страницы для advanced features.

### Error codes registry (полный)

Перечень `errorName` значений — см. [ADR-0012](adr/0012-error-coding-contract.md) и `src/shared/api/error-codes.ts` (реестр существует; сверен с контрактом [v1.12](auth-v1-contract.md) 23.12.2026).

Backend dev **обязан** использовать ровно эти `errorName` строки для согласованности с frontend `ErrorCode` registry. Добавление нового error → PR в `src/shared/api/error-codes.ts` параллельно backend изменениям.

| errorName | HTTP | Когда |
|---|---|---|
| `InvalidCredentials` | 401 | wrong password (login, reauth, phone sign-in при неверном коде) |
| `InvalidToken` ⟵ *v1.1* | 401 | невалидный / просроченный / отозванный access или refresh |
| `Unauthorized` ⟵ *v1.8* | 401 | запрос без валидной аутентификации: нет заголовка `Authorization`, пустой/битый токен (`JwtAuthGuard`). Отличать от `InvalidToken` |
| `Forbidden` ⟵ *v1.5* | 403 | RolesGuard: роли не хватает (`{"error":"Forbidden","message":"Required role: admin"}`). Фронт трактует 403 как отказ прав, **не** как истёкшую сессию (`classifyFailure` → `forbidden`) |
| `ServiceUnavailable` ⟵ *v1.6* | 503 | отказ инфраструктуры без доменного смысла (Keycloak/провайдер недоступен). NestJS отдаёт `{"error":"Service Unavailable"}`; до v1.6 фронт ловил такие ответы по статусу 5xx (fallback сохранён для чужих 5xx) |
| `ProfileNameInvalid` ⟵ *v1.7* | 422 | имя не проходит политику Keycloak (`error-user-attribute-required`, `person-name-prohibited-characters`): пусто там, где реалм требует, или запрещённые символы. До v1.7 приходил как ложный `503`; повтор бессмысленен — пользователь правит значение |
| `InvalidContacts` ⟵ *v1.1* | 422 | нарушен инвариант контактов: нет ни email, ни phone; прямая смена verified-контакта |
| `UserNotFound` ⟵ *v1.1* | 404 | локальной записи пользователя нет (в основном админские операции) |
| `ContactAlreadyExists` | 409 | email/phone уже зарегистрирован (sign-up, contact-change) |
| `ContactNotFound` | 404 | при verify-contact existing user, такого контакта нет |
| `ContactAlreadyVerified` | 422 | попытка verify уже verified контакт |
| `OtpInvalid` | 422 | wrong OTP code |
| `OtpExpired` | 422 | challenge не найден / TTL истёк |
| `OtpTooManyAttempts` | 422 | ≥5 wrong → challenge locked, нужен resend |
| `OtpRateLimited` | 422 | too many resend; `details: { retryAfter: number }` |
| `VerificationTokenInvalid` | 422 | JWT не парсится / wrong signature |
| `VerificationTokenExpired` | 422 | TTL истёк (10 min) |
| `ChangeTokenExpired` | 422 | change request не верифицирован за 10 min (TTL челленджей v1.10) |
| `ContactChangeAlreadyPending` | 422 | active change request уже есть |
| `PasswordPolicyViolation` | 422 | политика Keycloak не пройдена; `details.message` — **ключ/формулировка Keycloak** (напр. `invalidPasswordMinLengthMessage`), а не готовый текст → показываем свой текст, значение — в консоль |
| `TermsNotAccepted` | 422 | sign-up без `acceptedTerms: true` |
| `ReauthTokenInvalid` | 401 | X-Reauth-Token wrong / consumed |
| `ReauthTokenExpired` | 401 | 5 min TTL истёк |
| `SocialAuthFailed` ⟵ *v1.3* | 422 | provider не подтвердил доказательство (wrong HMAC, expired token) — роутов на backend пока нет (Phase 3 вне объёма) |
| `ProviderAccountLinked` | 409 | этот provider account уже привязан к другому local user |
| `PhoneAuthDisabled` ⟵ *v1.9* | 403 | телефонная авторизация выключена целиком: **оба** канала (`phone.sms`, `phone.call`) выключены админом. Переключаться некуда — остаётся email |
| `VerificationChannelDisabled` ⟵ *v1.9* | 403 | выключен конкретный канал подтверждения, `details.channel` = `sms\|call`, `details.reason` = `channel_disabled\|provider_not_configured` |
| `SettingInvalid` ⟵ *v1.9* | 422 | значение настройки не прошло схему раздела или инвариант (`details.reason`) — повтор не поможет |
| `SettingConflict` ⟵ *v1.9* | 409 | раздел настроек изменён в другой сессии, `details.currentVersion` — перечитать и повторить |
| `CallVerificationPending` ⟵ *v1.10* | 422 | звонок по контакту ещё не зафиксирован провайдером, `details.retryAfter` — секунды до конца окна. Не ошибка кода: позвонить и подождать |
| `OldContactNotVerified` ⟵ *v1.10* | 422 | попытка применить смену контакта, не подтвердив текущий контакт (шаг 1) |
| `PhoneNotRegistered` ⟵ *v1.12* | 404 | номер **подтверждён** (`verificationToken` purpose `sign-in`), но аккаунта с ним нет. Отдаётся только после доказанного владения — anti-enumeration не ослаблен. UI предлагает регистрацию, а не «неверные данные» |

> **Зарезервированные (спящие) коды:** `ContactNotFound` и `ContactAlreadyVerified` в проде не бросаются — проверено координатором по всему `njs-server` (16.10.2026). Из реестра не удаляем (удаление кода — формально ломающее изменение), **UI-веток под них не делаем**.

> Коды v1.11 (`StreamerRequest*`) и видео-коды в шаблон **не переносятся** (продуктовый домен, решение владельца от 23.12.2026).

### Anti-enumeration policy (важно)

Чтобы не палить наличие/отсутствие пользователей через timing и разные ответы:

- `POST /auth/forgot-password` — **всегда 202**, независимо от существования email
- `POST /auth/sign-in/phone` — **до подтверждения владения** — единый `401 InvalidCredentials` (тот же ответ что для wrong OTP); **после** предъявления валидного `verificationToken` для подтверждённого номера без аккаунта — `404 PhoneNotRegistered` (v1.12): граница не сдвинулась, клиент доказал владение номером, и UI честно предлагает регистрацию
- `POST /auth/otp/send { purpose: 'sign-in' }` — **всегда 200** silently если target не существует
- `POST /auth/verify-email/resend` — **всегда 202**

Исключения (где anti-enumeration **нарушается** осознанно, потому что UX confuses):
- `POST /auth/otp/send { purpose: 'sign-up' }` — `409 ContactAlreadyExists` если уже занято (иначе пользователь не понимает почему signup не работает)
- `POST /auth/sign-up/email` — `409 ContactAlreadyExists` (тот же ratio)

---

## `UserResponseDto`

Точная структура из [`njs-server` `src/modules/user/interfaces/http/dto/user-response.dto.ts`]:

```ts
class UserResponseDto {
  id: string                              // UUID
  email: string | null
  phone: string | null                    // E.164 (`+` + 8-15 цифр)
  emailVerified: boolean
  phoneVerified: boolean
  firstName: string | null
  lastName: string | null
  roles: string[]                         // коды ролей из Keycloak
  status: string                          // 'pending_verification' | 'active' | 'suspended' | 'deleted'
  createdAt: string                       // ISO8601
  updatedAt: string                       // ISO8601
}
```

Инвариант domain-сущности: **минимум один из `email`/`phone`** должен быть. Проверяется на HTTP DTO, domain entity, DB CHECK.

`status` — тип `string` в DTO, но реальные значения ограничены `UserStatus`-VO ([`njs-server` `src/modules/user/domain/value-objects/user-status.vo.ts:4`]):

```ts
type UserStatusType = 'pending_verification' | 'active' | 'suspended' | 'deleted'
```

**Permissions у бэка нет** — только `roles: string[]`. Маппинг ролей в permissions — задача фронта (см. [ROADMAP.md](../ROADMAP.md), Фаза 1, `[P1] roles→permissions mapping`).

---

## Особенности интеграции

- **E.164 для phone** — `^\+[1-9]\d{7,14}$`. Бэк отказывает 400 без этого. Фронт уже использует `phoneSchema` brand-type, формат совместим.
- **`/users/me` может вернуть 404** первые секунды после первого sign-in (асинхронное создание local user). Клиент это обрабатывает через `retryOn404(() => user.fetchCurrentUser(), { attempts: 3, delay: 500 })` в [bootstrap.process.ts](../src/processes/app-bootstrap/bootstrap.process.ts).
- **Sign-out требует и refresh, и access** — клиент должен корректно слать оба в одном запросе.
- **Refresh-rotation** — бэк отдаёт новый refresh в каждом ответе; старый отзывается. Клиент **обязан** заменять refresh в storage после успешного refresh.
- **Public endpoints** помечены `@Public()` — это login + refresh. Все остальные требуют Bearer JWT. Без него — 401.
- **Конкурентные 401** — клиент должен делать только один refresh-запрос на пакет упавших, остальные ждут результат (реализовано через `refreshPromise` mutex в HttpClient — см. Фаза 1.3).
- **Отозванный access после sign-out** — бэк держит access-blacklist в Redis. Использование уже отозванного токена → 401 с `error: "InvalidToken"` (контрактный код, ADR-0012; имя класса `InvalidTokenError` в тело не попадает). Обрабатывается тем же `onUnauthorized` → `refreshSession()` (shared/api/refresh); при `invalid_grant` токены очищаются, сброс session-сторов идёт через `onSessionExpired` → `resetSessionStores()`, guard уводит на login. Сетевые сбои refresh сессию **не** стирают.
- **Профиль НЕ синхронизируется автоматически с Keycloak.** Даже если в Keycloak заполнены `firstName`/`lastName`, в `/users/me` они приходят `null` после первого sign-in. Заполняются через `PATCH /users/:id/profile`. На фронте `userStore.fullName` имеет fallback на `email`/`phone` ([user.store.ts](../src/entities/user/model/user.store.ts)).
- **Roles в `/users/me` — это Keycloak roles**, не бизнес-роли. По умолчанию у нового user: `["offline_access", "uma_authorization", "default-roles-app"]`. Эти роли наш `ROLE_PERMISSIONS` ([shared/model/permission/role-permissions.ts](../src/shared/model/permission/role-permissions.ts)) не распознаёт → `userStore.permissions` пустой → permission-протектед маршруты редиректят на `/system/forbidden`. Чтобы получить permissions, нужно либо назначить realm-role `admin`/`manager`/`user` в Keycloak, либо настроить protocol mapper, чтобы бизнес-роли попадали в JWT claims.

## Подводные камни setup Keycloak (dev)

Зафиксированы в ходе первого smoke-теста (2026-05-28):

- **Client Secret в `njs-server/.env`** должен совпадать с актуальным в Keycloak `app-backend` client → Credentials. После пересоздания client'а — обязательно обновить `KEYCLOAK_CLIENT_SECRET` и перезапустить бэк.
- **VERIFY_PROFILE realm action** включён по умолчанию в Keycloak 24+ и требует заполненных `firstName`/`lastName` на user'е. Без них любой sign-in возвращает `invalid_grant: Account is not fully set up`, а бэк маскирует это под единый `InvalidCredentialsError`. Заполнить можно через UI (Users → user → Details → Save) или Admin API.
- **Password при создании user'а — temporary: OFF.** Иначе при первом sign-in Keycloak требует смены пароля (required action), что валит password grant.
- **Бэк маскирует разные причины ошибки auth** (плохой client secret, протухший password, неверный grant, неполный профиль) под единый 401 `InvalidCredentialsError`. Это правильное security-поведение в проде, но для dev-debug **всегда смотрим `docker logs app-backend` или вывод `npm run start:dev`** — там точное сообщение от Keycloak.
- **Локальный `npm run start:dev`** против **dockerized `app-backend`** — разные процессы на одном порту :3001. При переключении: `docker stop app-backend` перед локальным запуском (и наоборот), иначе порт занят.
- **На хост-порту 8088** маппится Keycloak (`docker-compose.yml`); порт 8080 был занят сторонним процессом в окружении разработчика, потому был перемаппен. В Keycloak Admin UI ходить по `http://127.0.0.1:8088`.

---

## Security implications

**Refresh-token хранится клиентом локально** (`localStorage` / `IndexedDB`) — бэк не выдаёт httpOnly cookie, контракт построен вокруг JSON-токенов в теле/header.

Это **архитектурный выбор бэка**, фронт его не меняет. Раньше [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) трактовал хранение в `localStorage` как баг фронта и предлагал «перейти на httpOnly cookie со стороны backend» — это устарело.

Митигация XSS-риска (обязанности фронта):
- Strict CSP (запрет inline-скриптов, ограничение sources) — Фаза 3 / observability.
- Никакого `eval` / `new Function` в коде.
- Sanitization любого user-generated content перед вставкой в DOM.
- Минимизация сторонних скриптов в `index.html`.

Это будет вынесено отдельным пунктом ROADMAP, когда дойдёт до Фазы 3.

---

## Изменения контракта

Если бэк меняет endpoint / схему / формат ошибок:

1. Обновляется этот документ (PR в этом репо).
2. Обновляются затронутые DTO-схемы и mapper'ы в `entities/<x>/api/`.
3. Тестируется fall-through: что произойдёт со старыми клиентами, если бэк выкатили раньше.

Бэк ведёт свой changelog в [`njs-server` `docs/DEVELOPER_GUIDE.md`](https://github.com/ivatutin/njs-server/blob/main/docs/DEVELOPER_GUIDE.md). Сверяйся с ним при апгрейдах.

**Синхронизация 16.10.2026 (контракт Auth v1.4):** добавлен звонковый канал подтверждения телефона (v1.2) и `POST /users/me/logout-all` (v1.4); в таблицу реестра внесены коды v1.1 (`InvalidToken`, `InvalidContacts`, `UserNotFound`), у `SocialAuthFailed` статус исправлен на 422 (v1.3); раздел «Auth endpoints planned» получил ✅ по реализованным на backend эндпоинтам, Phase 3 помечена как вне объёма Auth v1; снят абзац про MSW-моки (бэкенд готов, моков нет); уточнено, что в поле `error` уходит контрактный код, а не имя класса.

**Синхронизация 23.12.2026 (контракт Auth v1.12):** раздел «Account security» приведён к v1.9/v1.10 (мастер из двух шагов `verify-old`/`resend`/`status`, `method` в `request`, `newCode?` в `verify`, TTL 10 мин); таблица реестра дополнена кодами v1.8–v1.12 (`Unauthorized`, `PhoneAuthDisabled`, `VerificationChannelDisabled`, `SettingInvalid`, `SettingConflict`, `CallVerificationPending`, `OldContactNotVerified`, `PhoneNotRegistered`), `ChangeTokenExpired` — 10 мин; anti-enumeration дополнен семантикой `PhoneNotRegistered`; коды v1.11 (`StreamerRequest*`) и видео-коды в шаблон не переносятся. Зеркальные разделы `njs-server` — по согласованию с бэк-сессией.
