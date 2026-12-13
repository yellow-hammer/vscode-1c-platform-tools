---
description: "Правила для работы с DAP и onec-debug-adapter"
paths: ["src/features/debug/**/*.ts", "package.json"]
---

# DAP и onec-debug-adapter

## Общие принципы

- Адаптер отладки (`onec-debug-adapter`) — **внешний бинарь**, не часть исходников расширения и **не бандлится в VSIX**.
- Исходный код адаптера живёт в отдельном репозитории `yellow-hammer/onec-debug-adapter` и собирается/публикуется GitHub Actions там.

## Поставка адаптера

- Адаптер скачивается **в рантайме** с GitHub Releases в globalStorage (`src/features/debug/onecDebugAdapterBootstrap.ts`, общий загрузчик `src/shared/githubReleaseLoader.ts` — тот же механизм, что у md-sparrow); фоновая проверка обновлений — при регистрации debug feature.
- `DebugAdapterDescriptorFactory` запускает исполняемый файл для платформы или `dotnet <путь к OnecDebugAdapter.dll>`. Статический `program` в `package.json` не используется.
- Для локальной сборки укажи путь к исполняемому файлу или DLL в `1c-platform-tools.components.path.adapter`. Автозагрузкой управляет `1c-platform-tools.components.autoload.adapter` в разделе «Внешние компоненты».

## Использование DAP в расширении

- Тип дебаггера в `package.json` — `1c-platform-tools`.
- В debug feature (`src/features/debug/*`):
  - `platformPath`, если он не задан в `launch.json`, берётся из каталогов установки платформы проекта: настройка `1c-platform-tools.platform.path` или каталоги, найденные расширением (`resolveDebugPlatform`); жёсткого пути по умолчанию нет;
  - `debugSourceFields` в `src/features/debug/debugConfigurations.ts` получает каталоги из `projectPaths()`. Поле `rootProject` указывает на каталог исходников конфигурации, при его отсутствии используется корень проекта.
  - В `extensions` входят каталоги расширений решения и тестовых расширений.
  - В `externalFilesSrc` входят исходники обработок и отчётов, в `externalFilesBuilds` входят их сборки и сборки тестовых обработок из каталога `path.out`. См. `docs/debug.md`.

## Связь с активным профилем и VRunner

- Параметр `ibconnection` берётся из активного профиля запуска (`env.json` или `env.<id>.json` для vrunner 2, `autumn-properties.*` для vrunner 3).
  - Для файловой и серверной баз допустимы строки `/F...` и `/S...` соответственно.
  - В `resolveDebugConfiguration` строка проверяется. Путь после `/F` разрешается относительно корня проекта.
- Настройка `1c-platform-tools.path.out` и пути выгрузки в профиле должны быть согласованы:
  - VRunner (`VRunnerManager`) использует их для сборки и выгрузки конфигурации/расширений;
  - DAP ожидает, что `rootProject` и `extensions` указывают на те же выгрузки, которые использует VRunner.
