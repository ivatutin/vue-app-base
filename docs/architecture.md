# Архитектура `vue-app-base`

Цель документа — дать инженеру **достаточный** контекст, чтобы за час понять, как устроен проект, и не нарушить конвенции в первом же PR. Это **explanation**: тут «почему» и «как устроено», а не пошаговые рецепты (для них — [how-to/](how-to/)).

---

## Стек и принципы

| Слой | Технология | Документация |
|------|-----------|--------------|
| Каркас | Vue 3.5 (Composition API, `<script setup>`) | [vuejs.org](https://vuejs.org) |
| UI | shadcn-vue + reka-ui + Tailwind v4 + @lucide/vue + design tokens (всё приложение, включая shell) | [shadcn-vue.com](https://www.shadcn-vue.com/) / [ADR-0007](adr/0007-ui-stack-migration-from-vuetify.md) |
| Дизайн-язык | Inter Variable (self-hosted) + нейтральная база с emerald-акцентом `--brand`, surface/elevation + токен `--sidebar` | [ADR-0009](adr/0009-design-language-inter-brand-accent.md), [ADR-0014](adr/0014-brand-emerald-surface-elevation.md) |
| Тема | Собственный composable `useTheme()` в [shared/lib/theme/](../src/shared/lib/theme/) (mode + localStorage + `prefers-color-scheme` + `.dark` class) | — |
| State | Pinia 3 (setup-stores) | [pinia.vuejs.org](https://pinia.vuejs.org) |
| Routing | vue-router 4 + `unplugin-vue-router` | [router.vuejs.org](https://router.vuejs.org) |
| Layouts | `vite-plugin-vue-layouts-next` | |
| Валидация / типы | Zod 4 (источник истины для типов) | [zod.dev](https://zod.dev) |
| Сборка | Vite 7 + TypeScript 5.9 + `vue-tsc` | |
| DX | `unplugin-auto-import`, `unplugin-vue-components`, `@vueuse/core` | |

Псевдоним `@/` → `src/` ([tsconfig.app.json:11](../tsconfig.app.json#L11), [vite.config.mts:108-111](../vite.config.mts#L108-L111)).

Помимо базовых обёрток, в [shared/ui/base/](../src/shared/ui/base/) живут примитивы состояний `Skeleton` / `EmptyState` / `PageHeader` (единый паттерн loading/empty/заголовок страницы) и generic `CommandPalette` (cmdk на reka-ui Dialog + Listbox). Командная палитра ⌘K собирается в [widgets/app-command-palette](../src/widgets/app-command-palette/) (реестр навигации + действий с RBAC-фильтром), состояние открытия — singleton `useCommandPalette` в [shared/lib/command-palette/](../src/shared/lib/command-palette/).

### Главные принципы

1. **Feature-Sliced Design** для организации кода ([ADR-0001](adr/0001-feature-sliced-design.md)).
2. **Public API через `index.ts`** — каждый слайс отдаёт наружу только то, что нужно.
3. **Schema-first типизация** — типы выводятся из Zod-схем ([ADR-0003](adr/0003-zod-as-source-of-truth.md)).
4. **Setup-stores Pinia** — composition-style для всех сторов ([ADR-0002](adr/0002-pinia-setup-stores.md)).
5. **Auto-imports** — Vue/Pinia/vue-router глобально доступны.

---

## FSD-слои

Слои внутри [src/](../src/) сверху вниз. **Каждый слой может импортировать только из нижних**:

```
app/        ←  главный слой: composition root, провайдеры, лэйауты
processes/  ←  длительные многошаговые сценарии (bootstrap, auth-flow, ...)
pages/      ←  маршрутные страницы
widgets/    ←  самостоятельные UI-блоки (sidebar, header, footer, ...)
features/   ←  пользовательские сценарии (account: мастер смены контакта)
entities/   ←  бизнес-сущности (user, auth, settings, contact-change, bootstrap, notification, otp-challenge)
shared/     ←  переиспользуемая инфраструктура (utils, ui, схемы)
```

Назначение каждого слоя:

| Слой | Что лежит | Что **не** лежит |
|------|-----------|------------------|
| `shared/` | Чистые утилиты, базовые UI-примитивы, общие Zod-схемы (Phone), HTTP-клиент и session/refresh-инфраструктура | Бизнес-логика |
| `entities/` | Бизнес-сущности: схемы, сторы, API-доступ, RBAC-хелперы | UI-композиции, layout |
| `features/` | Пользовательские сценарии: `features/account` — мастер смены контакта (`useContactChangeWizard` + `ContactChangeCard`, оркестрация — через `actions`-prop) | Сущности, импорт `processes` |
| `widgets/` | Готовые блоки лэйаута: AppHeader, AppSidebar, AppNotifications | Доменная логика |
| `pages/` | Страницы маршрутов | Реиспользуемая логика (выносится в features/widgets) |
| `processes/` | Cross-entity сценарии: app-bootstrap (FSM-инициализация), auth-flow (вход/выход, регистрация email и телефона, восстановление пароля, общий финал `establishSession`) | Простая логика, помещающаяся в один стор |
| `app/` | Точка входа, провайдеры (Pinia, HTTP-клиент, error-handler, ThemeProvider, Router), layouts, `App.vue` | Бизнес-код |

Слой `features` появился при синхронизации auth-suite v1.12 (F5): страница передаёт в фичу
flow-действия через `actions`-prop, поэтому `features/account` не импортирует `processes` даже
типами. Запрет держат архитектурный тест [import-rules.test.ts](../src/shared/lib/architecture/import-rules.test.ts)
(«нижние слои не знают про верхние») и локальное ESLint-правило `no-restricted-imports` на
`@/processes/*` ([eslint.config.js](../eslint.config.js)).

### Запрещённые направления импортов

```
✅ entities/user      → shared/lib/utils
✅ widgets/app-header → entities/user
✅ processes/auth     → entities/auth + entities/user
✅ pages/users        → widgets/user-table + entities/user

❌ entities/user      → entities/auth        (соседи на одном слое)
❌ entities/user      → widgets/app-header   (нижний → верхний)
❌ shared/lib         → entities/user        (фундамент → бизнес)
```

Защищается автоматом в будущем — `eslint-plugin-boundaries` в Фазе 2 [ROADMAP](../ROADMAP.md).

---

## Сегментная конвенция

Внутри слайса (`entities/user/`, `widgets/app-sidebar/`, ...) используются стандартные сегменты:

```
entities/user/
├── ui/        ← Vue-компоненты
├── model/     ← сторы, типы, бизнес-логика
├── api/       ← запросы к backend
├── lib/       ← чистые функции, хелперы
├── schema/    ← Zod-схемы и выводимые типы
└── index.ts   ← публичный API (barrel)
```

Создавай только нужные сегменты. Например, [src/entities/bootstrap/](../src/entities/bootstrap/) имеет только `bootstrap.store.ts`, потому что больше ничего не требуется.

### Public API через `index.ts`

```ts
// src/entities/user/index.ts
export { useUserStore } from './model/user.store'
export { can } from './lib/can'
export type { User } from './schema/user.schema'
```

```ts
// ✅ потребление слайса
import { useUserStore, can, type User } from '@/entities/user'

// ❌ обход barrel
import { useUserStore } from '@/entities/user/model/user.store'
```

Внутренняя структура слайса может меняться без оповещения мира. Меняется только `index.ts` — это контракт.

---

## Bootstrap-поток

Главная архитектурная особенность приложения — **splash-first монтирование**: UI отрисовывается **до** того, как закончится инициализация. Это даёт мгновенную обратную связь пользователю даже на медленном backend.

Реализация в [src/app/main.ts](../src/app/main.ts):

```ts
async function bootstrapApplication() {
  const app = createApp(App)
  const { router } = setupProviders(app)
  app.mount('#app')                        // 1. UI на экране
  await runBootstrapProcess({ router })    // 2. Только потом — async init
}
```

В этот момент [src/app/App.vue](../src/app/App.vue) показывает `<AppPreloader/>`, потому что `useBootstrapStore().isReady === false`. Когда `runBootstrapProcess` ставит статус `ready`, рендерится `<router-view/>` (через layout — default.vue или auth.vue).

Состояние bootstrap — конечный автомат:

```
idle  →  initializing  →  ready
                       ↘  failed
```

Реализация в [src/entities/bootstrap/bootstrap.store.ts](../src/entities/bootstrap/bootstrap.store.ts) — это FSM с actions `start/finish/fail/reset`.

**Важно:** оркестрация (`processes/app-bootstrap`) и состояние (`entities/bootstrap`) **разделены**. Это каноническое FSD-решение. Многие проекты сливают это в один файл — у нас не так.

### Три исхода, а не два

Статусов в FSM по-прежнему два терминальных, но **решений** процесс принимает три ([ADR-0016](adr/0016-failure-classification-and-bootstrap-outcomes.md)):

| Ситуация | Исход | Почему так |
|---|---|---|
| Сессии нет / сессия истекла (401) | `ready` | Не отказ приложения, а нормальный путь: guard уведёт на login. Экран ошибки здесь был бы враньём |
| Профиля нет (404 `UserNotFound`) | `ready` + очистка токенов | Сессия бесполезна: guard уведёт на login |
| 403 (`Forbidden`) | `ready`, токены живы | Сессия валидна, не хватает роли: guard догрузит профиль и уведёт на `/system/forbidden` |
| Сеть, таймаут, 5xx | `failed`, `error.retryable === true` | Инфраструктура. Два тихих повтора (0.5 c, 2 c), затем экран с авто-повтором |
| Сломанный контракт (Zod), прочее | `failed`, `error.retryable === false` | Повтор бесполезен — кнопку «Повторить» не показываем |

При `failed` рендерится [widgets/app-bootstrap-error](../src/widgets/app-bootstrap-error/). Виджет живёт **вне** `<router-view>`, поэтому ему недоступны ни layout, ни `<AppNotifications/>` — он обязан быть самодостаточным. Это не стилистическое требование: раньше ошибка bootstrap попадала в notification-стор, который рендерится внутри layout'а, и показать её было физически нечем — пользователь видел вечный прелоадер.

Классификация причины отказа — общая для всего приложения, живёт в [shared/api/failure.ts](../src/shared/api/failure.ts) (`classifyFailure` / `isRetryableFailure`).

Полная sequence-диаграмма потока — [diagrams/bootstrap-flow.md](diagrams/bootstrap-flow.md).

---

## Routing

Маршруты — **file-based**, генерируются `unplugin-vue-router` из [src/pages/](../src/pages/).

### Кастомный path-resolver

В [vite.config.mts:18-46](../vite.config.mts#L18-L46) задан резолвер, который сворачивает FSD-структуру в URL:

```
src/pages/<group>/ui/<Name>Page.vue   →   /<group>
src/pages/<flat-file>.vue             →   /<flat-file>
```

Это позволяет странице быть **полноценным слайсом** со своими сегментами (`ui/`, `model/`, `api/`, ...), а не плоским файлом. Пример:

```
src/pages/dashboard/ui/DashboardPage.vue   →   /dashboard
src/pages/auth/login/ui/LoginPage.vue      →   /auth/login
src/pages/ui-kit/buttons.vue               →   /ui-kit/buttons
```

### Meta через `definePage`

Inside страницы meta задаётся через макрос (auto-imported):

```vue
<script setup lang="ts">
definePage({
  meta: {
    title: 'Dashboard',
    noAuth: true,                // не требует аутентификации
    permissions: ['user.read'],  // требуемые permissions, проверка в guard
    layout: 'auth',              // альтернативный layout (см. § Layouts)
  },
})
</script>
```

Типы маршрутов генерируются в [src/typed-router.d.ts](../src/typed-router.d.ts) — это закоммиченный файл, **не редактируется руками**. Поля `meta` (`title`, `noAuth`, `permissions`) типизированы через [src/router-meta.d.ts](../src/router-meta.d.ts) (extend `RouteMeta`).

### Auth-guard

[src/app/providers/setup-router.ts](../src/app/providers/setup-router.ts) — `router.beforeEach`:

```ts
router.beforeEach(async (to) => {
  await options.waitForSession?.()      // ← дождаться восстановления сессии
  const target = resolveGuard({ requiresAuth: !to.meta.noAuth, ... })
  return target ? { name: target } : undefined
})
```

Само решение вынесено чистой функцией `resolveGuard` ([app/providers/resolve-guard.ts](../src/app/providers/resolve-guard.ts)) — так его проверяют тесты без поднятия роутера, а `beforeEach` остаётся тонкой обёрткой. `useUserStore()` вызывается **внутри** guard'а, не на верхнем уровне `setupRouter`.

Если сессия жива (`session.isUsable`), а профиль не загружен (bootstrap уступил после
403/`UserNotFound`), guard **догружает профиль сам**: решение по ошибке принимает
`resolveProfileFetchError` ([resolve-guard.ts](../src/app/providers/resolve-guard.ts)) —
`UserNotFound` → очистка токенов + login; 403 → `/system/forbidden` (не разлогинивая);
сеть/5xx/битый ответ — токены **не стираем** (они сохранены refresh-путём), но профиль
остаётся пустым: guard ведёт на login **без разлогина** (при неустранимом отказе загрузки
профиля bootstrap уже завершился, экран ошибки показывает свою причину).

#### Три исхода, а не два

| Состояние | Куда ведём | Почему |
|---|---|---|
| Не аутентифицирован | `/auth/login` | Сессии нет — нужен вход |
| Аутентифицирован, статус ≠ `active` | `/system/account-status` | Вход уже пройден успешно; на форму его отправлять нельзя |
| Аутентифицирован, не хватает прав | `/system/forbidden` | Дело в правах, а не в аккаунте |

Различие между вторым и первым — не косметика. Пока они сливались в один редирект, пользователь со статусом `pending_verification` попадал в **бесконечный цикл**: логин проходил, guard возвращал на форму, форма снова принимала те же данные — и так без единого слова о причине. После запуска регистрации ([auth-roadmap](auth-roadmap.md), Phase 1) этот статус станет исходным у всех новых пользователей.

Порядок проверок значим: статус аккаунта проверяется **раньше** прав, иначе заблокированному пользователю сообщали бы про нехватку прав вместо настоящей причины.

Страница [`/system/account-status`](../src/pages/system/account-status/ui/AccountStatusPage.vue) помечена `noAuth: true` намеренно — она обязана быть достижимой для того, кого guard как раз не пускает, иначе редирект зациклится уже на ней. Активного пользователя и неаутентифицированного она уводит сама.

#### RBAC на маршрутах, а не только в меню

Фильтрация пунктов в [sidebar-items.ts](../src/widgets/app-sidebar/model/sidebar-items.ts) — это UX, а не защита: она прячет ссылку, но прямой ввод URL и `router.push` из кода её обходят. Поэтому каждая страница, чей пункт меню скрывается по праву, обязана объявить то же право в `meta.permissions`.

Инвариант закреплён тестом [sidebar-permissions.test.ts](../src/widgets/app-sidebar/model/sidebar-permissions.test.ts): он проверяет, что у каждого защищённого пункта есть страница и что она требует то же право. Он же ловит пункты, ведущие в никуда.

#### Catch-all

[`src/pages/[...path].vue`](../src/pages/%5B...path%5D.vue) (`noAuth: true`) ловит неизвестные URL. Без него `matched` пустой, `to.meta.noAuth` — `undefined`, и guard считает маршрут защищённым: вместо «404» пользователь получал форму входа. Страница не редиректит, поэтому введённый адрес остаётся в строке — так ошибку видно и в логах, и при шаринге ссылки.

#### Почему guard обязан ждать

Первая навигация стартует **синхронно внутри `app.use(router)`**, то есть до `app.mount()` и задолго до `runBootstrapProcess`. Реактивности `storeToRefs` здесь недостаточно: `beforeEach` — одноразовая функция на навигацию, она не перезапустится, когда стор позже наполнится. Guard принимал решение по пустому `user`-стору и уводил залогиненного пользователя на login при каждом F5.

Поэтому guard ждёт `whenSessionRestored()` из [processes/app-bootstrap](../src/processes/app-bootstrap/). Две неочевидные детали:

- **Внедряется через DI** (`setupRouter(app, { waitForSession })`), а не импортируется напрямую. Окружения без bootstrap — тесты, Storybook — иначе зависли бы на вечно ожидающем промисе.
- **Сигнал разрешается до `router.isReady()`**, а не после. Guard ждёт bootstrap, bootstrap ждёт `isReady()` — если совместить их в один сигнал, получится дедлок. Поэтому «сессия восстановлена» и «bootstrap завершён» — два разных события.

При retryable-отказе сигнал намеренно **остаётся неразрешённым**: успешный повтор должен перезапустить guard с уже восстановленным состоянием, иначе пользователь окажется на логине при живой сессии. Оба инварианта закреплены тестами в [bootstrap.process.test.ts](../src/processes/app-bootstrap/bootstrap.process.test.ts).

### Layouts

Подключает `vite-plugin-vue-layouts-next`, читая [src/app/layouts/](../src/app/layouts/). Доступны два layout'а:

- **`default.vue`** — sidebar + header + `<router-view/>` + footer + `<AppNotifications/>`. Используется для всех страниц по умолчанию.
- **`auth.vue`** — центрированная карточка без навигации + `<AppNotifications/>`. Подключается через `definePage({ meta: { layout: 'auth' } })` (login/logout страницы).

Указать другой layout: `definePage({ meta: { layout: 'auth' } })`. Сейчас существует только `default`; `auth` — в [ROADMAP](../ROADMAP.md), Фаза 1.

---

## State management

### Pinia setup-stores

Все сторы — в composition-style ([ADR-0002](adr/0002-pinia-setup-stores.md)):

```ts
export const useUserStore = defineStore('user', () => {
  const user = ref<User | null>(null)
  const isAuthorized = computed(() => user.value !== null && user.value.status === 'active')

  async function fetchCurrentUser() {
    user.value = await getCurrentUser()
  }

  return { user, isAuthorized, fetchCurrentUser }
})
```

Не Options API. Не классы. Доступные глобально без `import`: `defineStore`, `storeToRefs`.

### Schema-first типы

[src/entities/user/schema/user.schema.ts](../src/entities/user/schema/user.schema.ts) — Zod-схема, из неё выводится TS-тип:

```ts
export const userSchema = z.object({ /* ... */ })
export type User = z.infer<typeof userSchema>
```

Параллельный `interface User { ... }` **запрещён** — только `z.infer`. Подробнее — [ADR-0003](adr/0003-zod-as-source-of-truth.md).

### Валидация ответов API + разделение DTO ↔ Domain

Контракт backend и domain-модель **разделены** ([ADR-0005](adr/0005-dto-domain-mapping.md)). Для каждой сущности с API — три файла:

```
entities/<x>/
├── api/
│   ├── <x>.dto.ts      ← Zod-схема DTO: контракт backend «как есть» (snake_case, если backend snake_case)
│   ├── <x>.mapper.ts   ← to<X>(dto): <X>  — единственная точка преобразования
│   └── index.ts        ← async-функции запросов, возвращают Domain
└── schema/
    └── <x>.schema.ts   ← Zod-схема Domain: всегда camelCase, «правильные» типы
```

API-функция парсит raw-ответ через DTO-схему, гонит через mapper, возвращает Domain. **DTO дальше `api/`-сегмента не выходит** — сторы, UI, composables оперируют только Domain.

```ts
// src/entities/user/api/index.ts
return toUser(parseDto(userDtoSchema, rawResponse))
```

`parseDto` ([shared/api/parse-dto.ts](../src/shared/api/parse-dto.ts), с синхронизации v1.12) —
единая семантика разбора на границе API: успех — данные схемы, ошибка — исходный `ZodError`
(без ручного `if (!parsed.success)` в каждом модуле). Применяется точечно в API-модулях;
`user.mapper.ts`, UI-валидаторы, `env.ts` и `zod-validator.ts` им не затронуты.

Это защита от грязного контракта (баг в одном понятном месте) плюс изоляция UI от изменений backend (правка поля backend → правка mapper, остальной код не трогается).

### Brand-types

Для значений с дополнительной семантикой (валидированный телефон, ID сущности) используется `.brand<...>()`:

```ts
// src/shared/model/phone/phone.schema.ts
export const phoneSchema = z.string().trim()
  .transform(normalizePhone)
  .refine((v) => E164_REGEX.test(v))
  .brand<'Phone'>()

export type Phone = z.infer<typeof phoneSchema>
```

Функция, принимающая `Phone`, больше не примет произвольную строку — нужно явно провалидировать.

---

## RBAC

Модель прав разнесена по двум слоям ([ADR-0004](adr/0004-rbac-vocabulary-in-shared.md)):

- **Vocabulary прав** — `permissionSchema` (`z.enum` с фиксированным списком) и тип `PermissionCode` — живёт в [src/shared/model/permission/](../src/shared/model/permission/). Это словарное знание без бизнес-поведения, доступное любому слою (sidebar, guard, формы).
- **Бизнес-логика проверки** — функция `can(permission)` — в [src/entities/user/lib/can.ts](../src/entities/user/lib/can.ts). Завязана на `useUserStore()`, поэтому не может жить ниже `entities/user/`.
- **Роли пользователя** — `roles: string[]` в схеме `User`. Backend (`njs-server`) отдаёт только roles, без permissions.
- **Permissions — frontend-абстракция.** Считаются из ролей через `rolesToPermissions(roles)` (`shared/model/permission/role-permissions.ts`). `userStore.permissions` — computed-проекция. Расширение таблицы — добавление новой роли в `ROLE_PERMISSIONS`.

UI-фильтрация — пример в [src/widgets/app-sidebar/ui/AppSidebar.vue](../src/widgets/app-sidebar/ui/AppSidebar.vue):

```ts
// Навигация сгруппирована в секции; фильтруем пункты по permissions,
// затем выбрасываем пустые секции.
const visibleSections = computed(() =>
  sidebarSections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !item.permission || can(item.permission)),
    }))
    .filter((section) => section.items.length > 0),
)
```

Защита маршрутов — [src/app/providers/setup-router.ts](../src/app/providers/setup-router.ts):

```ts
router.beforeEach((to) => {
  const userStore = useUserStore()
  const { isAuthorized } = storeToRefs(userStore)
  if (!to.meta.noAuth && !isAuthorized.value) return { name: '/auth/login' }
  if (to.meta.permissions?.length && !to.meta.permissions.every(userStore.hasPermission)) {
    return { name: '/system/forbidden' }
  }
})
```

`meta.permissions: PermissionCode[]` типизирован в [src/router-meta.d.ts](../src/router-meta.d.ts) (extend `RouteMeta`).

Декларативный вариант (`<Can permission="...">`) — в [ROADMAP](../ROADMAP.md), Фаза 2.

---

## HTTP-клиент

[src/shared/api/](../src/shared/api/) содержит `class HttpClient` + `HttpError` + singleton-инстанс. Архитектура зафиксирована в [ADR-0006](adr/0006-fetch-based-http-client.md): fetch-обёртка с DI auth-interceptor и refresh-mutex.

Использование из API-функций сущностей:

```ts
// src/entities/<x>/api/index.ts
import { getHttpClient, parseDto } from '@/shared/api'

export async function getX(): Promise<X> {
  const client = getHttpClient()
  const dto = await client.get<unknown>('/x')
  // ... parseDto + mapper согласно ADR-0005
}
```

Ключевые свойства:

- **Bearer JWT** добавляется автоматически из `getAccessToken()`-коллбэка, если установлен токен и `RequestOptions.auth !== false`.
- **401 → refresh → retry** — single-flight: одновременные 401 ждут один и тот же refresh-вызов, повторяются ровно один раз.
- **HttpError** — типизированный класс ошибки со `status`, `statusText`, `errorName`, `message`, `details` (формат бэка `njs-server`, см. [integration-backend.md](integration-backend.md) § Формат ошибок).
- **Public endpoints** — передавать `{ auth: false }` (sign-in, refresh не нуждаются в access-token).

Инстанс собирается в [src/app/providers/setup-http-client.ts](../src/app/providers/setup-http-client.ts), который связывает клиент с session/refresh-слоем (см. ниже). Порядок провайдеров: pinia → http-client → error-handler → theme → router.

### Сессия и refresh (`shared/api/session.ts`, `refresh.ts`, `proactive-refresh.ts`)

С синхронизации auth-suite v1.12 токены живут в `shared/api`, а не в `entities/auth`:

- **`token-storage.ts`** — единственное место, которое трогает `localStorage`. Ключи — нейтральный
  префикс `app.*` (`app.access-token`, `app.refresh-token`, `app.access-expires-at`).
- **`session.ts`** — реактивная пара токенов + `expiresAt` + `generation` (поколение пары:
  logout/login/ротация в другой вкладке инвалидируют старый refresh). `isUsable` (есть и access, и
  refresh) смотрит guard; `storage`-событие синхронизирует вкладки; `onSessionExpired(handler)` —
  колбэк «сессии больше нет», который composition root регистрирует на
  `resetSessionStores()` ([processes/auth-flow/reset.ts](../src/processes/auth-flow/reset.ts) —
  user + contact-change + кэш TanStack Query).
- **`refresh.ts`** — единый путь обновления: `refreshSession()` single-flight внутри вкладки +
  межвкладочный лок (`navigator.locks` `app:auth-refresh` → localStorage-фолбэк `app.lock:*`).
  Ключевое правило: **сетевые сбои не разлогинивают** — токены стираются только при 400/401 от
  `/auth/refresh` (`invalid_grant`, по статусу, не по `errorName`). Транспорт настраивает
  `setRefreshRequest` в `setup-http-client`; `HttpClient.onUnauthorized` → `refreshSession()`.
- **`proactive-refresh.ts`** — таймер за 60 с до истечения (`SESSION_REFRESH_LEAD_MS`) и
  `visibilitychange`; при `unavailable` повтор через 30 с. Запускается в bootstrap-процессе.
- **`auth.store` — фасад**: отдаёт наружу ref'ы `session` (`accessToken`/`refreshToken`/
  `isSessionActive`/`isSessionUsable`), `applyTokenPair` → `session.setTokens`, `clearTokens` →
  `session.clear()`; UI нигде не читает storage напрямую.

Сброс сессии после отзывающих операций (logout, logout-all, смена/установка пароля, успешный
`verify` смены контакта) идёт через `clearSessionState()` = `clearTokens()` + `resetSessionStores()`
([reset.ts](../src/processes/auth-flow/reset.ts)).

---

## Error handling

Глобальный отлов — [src/app/providers/setup-error-handler.ts](../src/app/providers/setup-error-handler.ts):

- `app.config.errorHandler` — Vue-ошибки в шаблонах/setup.
- `window.unhandledrejection` — необработанные promise-rejection (типичный кейс — async-вызовы из template без try/catch).
- `window.error` — runtime-ошибки.

Все три события идут в `report(err, source)` → `console.error` + `useNotificationStore().notifyError(humanize(err))`. `humanize` для `HttpError` берёт `message` (от бэка), для `Error` — `message`, иначе `'Что-то пошло не так'`.

Notification-store — [src/entities/notification](../src/entities/notification/): простой setup-store с очередью. Default-timeout по kind (info/success — 4s, warning — 6s, error — sticky). Хост — [src/widgets/app-notifications/](../src/widgets/app-notifications/), стек на обёртке `Snackbar` ([shared/ui/base](../src/shared/ui/base/)), подключён в оба layout'а.

Дополнительно: ошибки внутри **бизнес-flow** (например, login form) ловятся **локально** через `try/catch` и показываются inline (например, `v-alert`). Глобальный handler нужен для не-обработанного: программных багов, выпавших promise'ов.

---

## Environment

Конфигурация рантайма читается из `import.meta.env.VITE_*` (объявлено в [env.d.ts](../env.d.ts), значения в [.env](../.env)). Валидация — Zod-схема в [src/shared/config/env.ts](../src/shared/config/env.ts), парсится при первом импорте, бросает Error со списком issues если что-то не так. Прямой `import.meta.env.VITE_*` использовать только внутри `shared/config/env.ts`; в коде — `env.VITE_API_URL`.

Полный список переменных и порядок добавления — [reference/env.md](reference/env.md).

---

## Provider-pattern в `app/`

[src/app/providers/](../src/app/providers/) — каждое глобальное расширение Vue в своём setup-модуле:

```
providers/
├── index.ts                  ← агрегатор: setupProviders(app)
├── setup-pinia.ts            ← createPinia + app.use
├── setup-http-client.ts      ← HttpClient + DI auth-interceptor
├── setup-error-handler.ts    ← app.config.errorHandler + unhandledrejection
├── setup-theme.ts            ← initThemeProvider (composable useTheme)
└── setup-router.ts           ← createRouter + guards
```

Добавляешь новую инфраструктуру (i18n, sentry, error-handler) — создаёшь `setup-<name>.ts` и подключаешь в `index.ts`. Это **composition root**: все зависимости собираются ровно здесь.

---

## Auto-imports

Включены в [vite.config.mts:56-69](../vite.config.mts#L56-L69) (`unplugin-auto-import`). Подробный список — [reference/auto-imports.md](reference/auto-imports.md).

Кратко:

- Vue Composition API — `ref`, `computed`, `watch`, `onMounted`, `useTemplateRef`, …
- vue-router — `useRoute`, `useRouter`, `definePage`, `useRouterEnter`, …
- Pinia — `defineStore`, `storeToRefs`

Генерируется `src/auto-imports.d.ts` (закоммичено, не редактировать).

**Что НЕ авто-импортируется:** компоненты из `widgets/` и `shared/ui/`. Их импортировать **только через barrel `index.ts`**:

```vue
<script setup lang="ts">
import { AppSidebar } from '@/widgets/app-sidebar'
import { CodeViewer } from '@/shared/ui/base/code-viewer'
</script>
```

Авто-сканирование компонентов настроено на `src/shared/components/` ([vite.config.mts:70-76](../vite.config.mts#L70-L76)).

---

## Backend

Контракт API живёт отдельно — см. [integration-backend.md](integration-backend.md). Кратко: NestJS на `http://localhost:3001/api/v1`, Bearer JWT через `Authorization` header, refresh через `POST /auth/refresh`. CORS на бэке не настроен, в dev фронт идёт через [Vite proxy](#environment) (`'/api'` → `localhost:3001`).

---

## Дальше

- Делаешь страницу — [how-to/add-page.md](how-to/add-page.md).
- Делаешь сущность — [how-to/add-entity.md](how-to/add-entity.md).
- Хочешь понять «почему так» — [adr/](adr/).
- Видишь, что можно улучшить — пиши пункт в [ROADMAP](../ROADMAP.md).
