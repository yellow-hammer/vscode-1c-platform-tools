---
name: 1c-platform-tools-config
description: Профили запуска 1С и служебные файлы 1CPT. Используй для создания, выбора и изменения профиля vanessa-runner 3 (autumn-properties*.json, секция vrunner) или 2 (env*.json), окружений .env и файлов tools/vrunner*.json, launch.json, .gitignore и .gitattributes.
---

# Конфигурации запуска и служебные файлы

Профиль задаёт настройки vanessa-runner. Выбор хранится в состоянии проекта, виден в строке состояния и не попадает в Git.

- vanessa-runner 2.x: `env.json` — базовый, `env.<id>.json` — именованный (`env.dev.json`);
- vanessa-runner 3.x: `autumn-properties.json` и `autumn-properties.<id>.json`;
- Файлы `tools/vrunner*.json` соответствующей схемы ищи среди `profiles`. Файл может также подключаться по ссылке из другого профиля.
- Инициализация данных использует свой файл из настройки `vrunner.path.initSettings`, по умолчанию `tools/vrunner.init.json`.
- `env.local.json` задаёт личные перекрытия для обеих схем. Плоский объект с флагами `--ibconnection`, `--db-user`, `--db-pwd`, `--v8version`, `--additional`. Допустимы обёртки `default` (2.x) и `vrunner` (3.x).
- Для личных настроек runner 3 без явного `--settings` проверь VRUNNER_SETTINGS, затем `vrunner.settings` в `autumn-properties.json`. Так может подключаться `autumn-properties.local.json`. Оба файла с суффиксом `local` исключены из профилей независимо от регистра. Имя `default` зарезервировано для базового профиля.

Для обычного профиля проверь сначала временные параметры, затем `env.local.json`, потом сам профиль. При подстановке `${gitBranch}` значение `feature/RS-123` становится `feature-RS-123`. Например, `/F./build/${gitBranch}` даёт отдельную базу на ветку.

## Смена профиля

Перед операцией, которая зависит от окружения, вызови `env_status`. В ответе: `activeProfileId`, `settingsFile`, `settingsFileExists`, `settingsFiles` (найденные файлы настроек профиля), `settingsSchema` (`v2` или `v3`), `profiles` (`id`, `fileName`, `label`), `activeEnvironment`, `environment` (`files`, `variables` — имена без значений), `environments` (`id`, `files`), `launchProblem` (почему запуск не начнётся), `overrides`, `localOverrides`, `localOverridesFile`, `gitBranch`, `effectiveIbConnection` (уже с подстановкой ветки, перекрытиями и переменными окружения), `vrunnerVersion`, `odata`, `projectKind` (`designer`, `edt`, `onec`, `onescript`), `pipelines` (`id`, `name`, `description`). Пароль замаскирован. У проекта OneScript профиль один — `autumn-properties.json`, если он есть.

Для одного запуска с другим профилем найди его файл в `profiles` и передай `settingsFile`, если команда его принимает. В `pipelines_run` передай `profile` и проверь переопределения шагов. Меняй активный профиль через `env_selectProfile` только по просьбе переключиться. После смены проверь `activeProfileId` и `effectiveIbConnection` без раскрытия пароля.

`env_selectProfile` и Execute Command `1c-platform-tools.env.selectProfile` принимают id (`dev`), имя файла (`env.dev.json`, `autumn-properties.ci.json`, `tools/vrunner.json`) или подпись (`По умолчанию`). У MCP это параметр `profile`, у Execute Command — строка-аргумент. Без имени агентный вызов окно не открывает и возвращает ошибку со списком `available`. Успех: «Активирован профиль «id» (файл fileName).» Неизвестный профиль: «Профиль запуска «…» не найден. Доступные профили: …».

Окружение — переменные среды из `.env` и `.env.<имя>` для всех запусков проекта — выбирается отдельно от профиля, у проекта любого вида. `env_selectEnvironment` (параметр `environment`) и Execute Command `1c-platform-tools.env.selectEnvironment` (строка-аргумент) принимают имя (`ci`) или имя файла (`.env.ci`); пустая строка — «По умолчанию», только общие `.env` и `.env.local`. Какие окружения есть и какое выбрано — `environments` и `activeEnvironment` в `env_status` (`null` — по умолчанию), переменные там только именами, без значений. Окружение из запроса пользователя («запусти тесты в окружении ci») переключай, неназванное не трогай. Для одного прогона пайплайна — параметр `environment` у `pipelines_run`.

| Задача | Command ID | MCP | wait: true |
|---|---|---|---|
| Состояние окружения | `1c-platform-tools.env.status` | `env_status` | результат |
| Выбрать профиль | `1c-platform-tools.env.selectProfile` | `env_selectProfile` | результат |
| Выбрать окружение | `1c-platform-tools.env.selectEnvironment` | `env_selectEnvironment` | результат |
| Сбросить временные параметры | `1c-platform-tools.env.clearOverrides` | `env_clearOverrides` | результат |
| Определить версию vanessa-runner заново | `1c-platform-tools.env.refreshVersion` | `env_refreshVersion` | результат |
| Открыть env.json | `1c-platform-tools.env.editSettingsFile` | `env_editSettingsFile` | пустой |
| Открыть редактор профиля | `1c-platform-tools.env.openProfileEditor` | `env_openProfileEditor` | пустой |
| Создать базовый набор служебных файлов | `1c-platform-tools.serviceFiles.createRecommendedSet` | `serviceFiles_createRecommendedSet` | результат |
| Создать .gitignore | `1c-platform-tools.serviceFiles.createGitignore` | `serviceFiles_createGitignore` | пустой |
| Создать .gitattributes | `1c-platform-tools.serviceFiles.createGitattributes` | `serviceFiles_createGitattributes` | пустой |
| Создать env.json | `1c-platform-tools.serviceFiles.createEnvJson` | `serviceFiles_createEnvJson` | пустой |
| Создать профиль | `1c-platform-tools.env.createProfile` | нет | |
| Задать временные параметры окном | `1c-platform-tools.env.setOverrides` | нет | |
| Открыть launch.json | `1c-platform-tools.launch.editConfigurations` | нет | |
| Меню выбора служебного файла | `1c-platform-tools.serviceFiles.create` | нет | |

`serviceFiles_createRecommendedSet` с обычным ожиданием возвращает список созданных файлов. Для OneScript набор включает .gitignore, .gitattributes и .bsl-language-server.json. Для проекта 1С в набор входит также основной профиль со всеми секциями команд. Если набор уже есть, команда сообщает об этом.

`env_editSettingsFile` и `env_openProfileEditor` открывают файл и исход не возвращают. Для создания отдельного файла используй `wait: false`. Команда открывает существующий файл или создаёт отсутствующий. При создании `serviceFiles_createEnvJson` предлагает выбрать секции `vanessa`, `xunit`, `syntax-check` в редакторе.

Явный `settingsFile` снимает временные и локальные перекрытия активного профиля. Отдельно проверь ссылку `$vrunnerFile` (v2) или `vrunner.serviceFile` (v3) у активного профиля. Подключение из этого файла может попасть в команду даже при другом `settingsFile`. Сопоставь его с целевой ИБ до запуска. Если адрес известен и схема позволяет, передай `ibConnection` явно. Он имеет приоритет и исключает подключение, пользователя и пароль из перекрытий. Сверь строки `[контекст]` без раскрытия секретов.

`1c-platform-tools.env.createProfile` требует окна. При создании профиля файлом сверь `settingsSchema` и регистр имени. Для dev создай свободный `env.dev.json` в v2 или `autumn-properties.dev.json` в v3 по образцу той же схемы. Сохрани остальные профили и проверь, что dev появился в `env_status`.

`1c-platform-tools.env.setOverrides` агенту недоступен: «Команда открывает окна VS Code и недоступна агенту. Временные параметры задаются в окнах VS Code; для агента передавайте settingsFile или ibConnection в вызове.» Другую версию платформы или другую базу на один запуск передавай `settingsFile` или `ibConnection` в `run_enterprise`, `run_designer` или команду тестов.

`1c-platform-tools.launch.editConfigurations` в MCP нет. `tasks_edit` открывает `tasks.json`, не `launch.json`.

`1c-platform-tools.serviceFiles.create` — меню. Агентный вызов отвечает: «Команда открывает окна VS Code и недоступна агенту. Используйте serviceFiles.createRecommendedSet, createGitignore, createGitattributes, createEnvJson или serviceFiles.ensure с id файла.» В MCP есть четыре команды создания из таблицы. `1c-platform-tools.serviceFiles.ensure` в MCP нет.

## Что лежит в файлах

- `env.json` (v2) или `autumn-properties.json` (v3) содержит подключение, платформу и секции команд.
- `.gitignore` — `/build/`, `/oscript_modules/`, `env.local.json`, `lastUploadedCommit.txt`, бинарники конфигурации.
- `.gitattributes` — текст и переводы строк для исходников 1С, бинарные cf и epf.
- `lastUploadedCommit.txt` хранит SHA для загрузки изменений конфигурации в vanessa-runner 2.x.

## Примеры

- Какой профиль активен: `env_status`.
- Переключить на dev: `env_selectProfile` с `profile: "dev"`.
- Gitignore проекта: `serviceFiles_createGitignore` с `wait: false`.
