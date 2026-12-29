# Изменения нашего форка NutriTrace

**База:** [TraceApps/nutritrace](https://github.com/TraceApps/nutritrace), ветка `main`, коммит `29aabe39` (11.10.2026).

**Форк:** [ButcchPro/nutritrace](https://github.com/ButcchPro/nutritrace) (публичный).

**Версия:** 2.0.0 — первый релиз форка; правила — [VERSIONING.md](VERSIONING.md).

**Состояние:** ветка `main` опубликована в форке; `origin` указывает на upstream, `fork` — на форк. Всего 36 коммитов поверх upstream: 23 функциональных, исправление виджета голодания, перевод AI на OpenAI-совместимый протокол, удаление Android-клиента и обслуживающие коммиты (документация, защита `.gitignore`).

**Объём:** 235 файлов, +11 609 / −8 065 строк (включая этот документ).

---

## Фокус форка

- **Только мобильный веб и PWA.** Android и iPhone используют один и тот же веб-клиент; нативные приложения не поддерживаются.
- **Android-клиент удалён из `main`.** Удалены каталог `android/`, `capacitor.config.ts`, Android/Capacitor-скрипты, корневые зависимости `@capacitor/android` и `@capacitor/cli`, postinstall-патчи нативных плагинов, генератор Kotlin-тестов и тесты, завязанные на Android/Kotlin-исходники. Ветка больше не собирает APK и не содержит Android-проекта.
- **Веб-клиент общий.** Android и iPhone используют один и тот же веб-клиент; удаление Android-платформы не меняло веб-функции. Ошибка жизненного цикла виджета голодания исправлена отдельным коммитом.
- **Остаточные нативные ветки.** В веб-исходниках сохраняются условные ветки и runtime-зависимости Capacitor, которые использует общий код; `@capacitor/android` остаётся транзитивной зависимостью плагина биометрии. Без `android/`, CLI, конфигурации и build-скриптов они не образуют Android-клиент; полная чистка этих веток в задачу не входила.
- **Документация.** README, CONTRIBUTING, ARCHITECTURE, DEPLOY, ROADMAP, PRIVACY и FORK_CHANGES описывают мобильный веб-фокус; Android-инструкции удалены или помечены как унаследованные от upstream.

---

## Крупные возможности

### Только OpenAI-совместимый AI

- В настройках AI остался один протокол — OpenAI-compatible Chat Completions: Base URL, API-ключ и модель. Селектор провайдера и варианты «Anthropic Claude», «Google Gemini» и отдельного «OpenAI» удалены; OpenAI доступен как Base URL по умолчанию.
- Base URL по умолчанию — `https://api.openai.com`. Для публичного OpenAI ключ обязателен; для локальных и кастомных OpenAI-совместимых endpoint'ов он опционален. Пустой Base URL сохраняет прежнюю прямую конфигурацию OpenAI; для официального OpenAI остаются алиасы моделей (например, `gpt-5.6` → `gpt-5.6-sol`).
- Удалены клиентские и серверные адаптеры Claude и Gemini, списки их моделей, Gemini-миграции и выбор провайдера в мастере. Переменная `AI_PROVIDER` теперь игнорируется.
- Текущая рабочая конфигурация через OpenAI-совместимый endpoint и сохранённые значения `aiBaseUrl`, `aiApiKey`, `aiModel` не менялись. Legacy-ключ `aiProvider` не удаляется и остаётся в `USER_PREFS` для старых клиентов, но новый код и интерфейс его не используют.
- Старые конфигурации Claude/Gemini без OpenAI-совместимого Base URL этим изменением не поддерживаются: им нужен совместимый endpoint.

### Trace: поиск в USDA и замена блюд

- Trace ищет продукты в USDA FoodData Central, запрашивает детали по FDC ID и может заменить приём пищи на USDA-продукты после подтверждения пользователем.
- Добавлены функции сопоставления USDA и пересчёта порций (`src/lib/usda-match.js`), новый инструмент замены блюда и тесты.
- Исправлены запрос к endpoint `/food` (единственное число) и масштабирование нутриентов к фактически съеденной порции.

### Trace: редактирование и удаление записей дневника

- Trace может удалить или изменить запись дневника только после диалога подтверждения.
- Логика вынесена в `src/lib/trace-diary-edit.js`, добавлены тесты.

### Omega-3

- Добавлены поля **EPA+DHA** и **ALA**: нутриенты, цели, отображение в интерфейсе, привязки USDA и Open Food Facts.
- Добавлена проверка `src/lib/omega-card.js`: карточка БАД не сохраняется без указания EPA/DHA/ALA.
- Добавлены тесты `scripts/omega3-epa-dha.test.js`, `scripts/omega-card.test.js` и проектные документы.

### Разбор фотографий блюд

- Фотография приёма пищи теперь разбивается на отдельные продукты: каждый компонент ищется и записывается в дневник отдельно, а не одной суммой калорий.
- Добавлен тест `scripts/photo-meal-breakdown.test.js`.

### Прогресс по БЖУ на экране «Цели»

- В карточке БЖУ появился блок **«Сегодня»**: по белкам, углеводам и жирам видны фактические граммы к цели и полосы прогресса.
- Целевые значения и пресеты макросов остались без изменений.

---

## Русская локализация

- Локализованы все экраны приложения, JS-сообщения, ошибки, подтверждения, уведомления, импорт, резервные копии, офлайн-страница и настройки.
- Переведены 36 названий встроенных нутриентов (`nutriments.*`), справочник активностей (147 записей и 10 категорий), подписи единиц измерения, подсказки zxcvbn и названия провайдеров/моделей ИИ.
- В поиск по настройкам добавлены русские синонимы (1 241 термин), английские запросы продолжают работать.
- `ru.json` доведён до **3668/3668 ключей (100%)**; относительно upstream добавлено 1 799 английских и 1 809 русских ключей. Английские строки и русские переводы хранятся в `en.json` и `ru.json`.
- Сохранённый язык теперь применяется до монтирования приложения.
- Учтены технические ограничения: ИИ-промпты, имена инструментов, внешние данные USDA/OFF и серверные письма/push не переводились.
- Добавлены проверки i18n: полнота ключей, ICU-синтаксис и плейсхолдеры, названия нутриентов, каталог активностей, безопасность разметки и офлайн-страница.

---

## Исправления

- В дневнике БЖУ в итогах приёма пищи и нижней сводке теперь показываются в граммах, а не в процентах; цветные полосы по-прежнему отражают распределение макронутриентов.
- Исправлена ошибка `lifecycle_outside_component` в виджете голодания: `onDestroy` регистрируется синхронно, а не после `await` в `onMount`. Ошибка унаследована от upstream и не связана с удалением Android; добавлен регрессионный тест `scripts/fasting-widget-lifecycle.test.js`.
- Закрыт XSS в предупреждении о несовпадении единиц измерения: `{@html}` заменён на отдельные переводы и обычный `<strong>`, значения экранируются Svelte.
- Убран английский fallback `Estimated meal` в Trace: название приводится к каноническому `Quick Calories` и отображается локализованно.
- Устранены ошибки языка при раннем монтировании приложения.
- Отправляются OpenCode session headers из AI-прокси.
- Подпись кнопки завершения голодания сокращена с «Завершить голодание» до «Завершить».
- Исправлены мелкие проблемы, найденные ревью локализации: неверные динамические ключи, отсутствующие переводы, неиспользуемые/лишние подстановки и т. п.

---

## Инфраструктура, тесты и документация

- Добавлена конфигурация Fly.io (`fly.toml`) и `.gitattributes`.
- Добавлен `AGENTS.md` с правилами работы для ИИ-агентов и людей: публикация и деплой только по команде, мобильный веб, OpenAI-only AI, версии, секреты, проверки и чеклист.
- Добавлены 16 новых тестовых файлов, в том числе по i18n, USDA, Omega-3, фото-разбору, редактированию дневника через Trace, жизненному циклу виджета голодания, OpenAI-совместимому AI, согласованности версий и отображению БЖУ в граммах; обновлены существующие UI-тесты.
- Добавлены заметки и планы в `docs/superpowers/specs` и `docs/superpowers/plans`.
- Расширен `.gitignore`: игнорируются все `.env*` (кроме `.env.example`), приватные ключи и credential-файлы, а также локальные базы данных и их WAL/SHM-файлы. Это снижает риск случайной публикации секретов.

---

## Коммиты

- `011f8e2` — docs: design for Trace USDA search and meal replacement
- `f3d3964` — docs: align USDA data-type order with existing ranking
- `71cb4a9` — docs: implementation plan for Trace USDA search
- `a41d16f` — feat: add pure USDA matching and portion-conversion helpers for Trace
- `83118e4` — feat: add USDA detail lookup for Trace
- `77a99de` — feat: Trace searches USDA and replaces a meal with confirmation
- `ccbb5d3` — fix: USDA detail lookup uses the singular /food endpoint
- `36fd2c9` — fix: scale Trace diary nutrition to the consumed portion
- `bd896ee` — feat: Trace can delete and edit diary entries with confirmation
- `025e47b` — docs: design and plan omega-3 EPA+DHA nutrient
- `f82fd74` — feat: add combined Omega-3 (EPA+DHA) nutrient
- `1394342` — docs: mark omega-3 EPA+DHA implementation complete
- `86c4d9a` — feat: add Omega-3 ALA nutrient with USDA and OFF mappings
- `28b43a5` — docs: record Omega-3 ALA follow-up
- `7b85fa1` — feat: decompose meal photos into separate database foods
- `a931fd8` — fix: require omega values on supplement food cards
- `33b3c6d` — fix: send OpenCode session headers from the AI proxy
- `480f01d` — chore: add Fly.io deployment configuration
- `d37d74d` — fix: apply saved language before mounting the app
- `c34d274` — i18n: add Russian sync dialogs and nutrient names
- `efa5857` — i18n: localize Russian interface and client messages
- `cfde822` — feat(goals): show today macro progress
- `1f39038` — i18n: shorten Russian fasting end button
- `2416a9c` — chore: remove Android client and native build
- `654d33e` — fix(fasting): register visibility cleanup outside async onMount
- `ac09fca` — feat(ai): use only the OpenAI-compatible protocol

---

## Примечания

- Полный diff относительно upstream: `git diff origin/main...main`.
- Список коммитов: `git log --oneline origin/main..main`.
- Изменения данных в рабочей базе (названия продуктов, контейнеры воды, профиль и цели пользователей) не входят в git и в этом файле не перечисляются.
- Проверка секретов: `.env` в репозитории отсутствует; в `.env.example` только шаблонные заглушки. Сканирование отслеживаемых файлов и истории `main` не выявило API-ключей; совпадения оказались тестовыми паролями, примерами proxy-URL и env-заглушками.
- Ветка опубликована в форке [ButcchPro/nutritrace](https://github.com/ButcchPro/nutritrace). `origin` указывает на upstream `TraceApps/nutritrace`, `fork` — на форк.
- На форке включены GitHub Secret scanning и push protection.
