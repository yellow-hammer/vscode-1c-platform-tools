---
description: "Правила для команд и работы с vrunner"
paths: ["src/commands/**/*.ts", "src/features/tools/**/*.ts", "src/features/skills/**/*.ts", "src/test/features/skills*.ts", "src/app/registerCoreCommands.ts"]
---

# Команды и vrunner

## Структура команд

Команды по доменам в `src/commands/`: `infobaseCommands`, `configurationCommands`, `extensionsCommands`, `artifactCommands`, `externalFilesCommands`, `dependenciesCommands`, `runCommands`, `testCommands`, `setVersionCommands`, `workspaceTasksCommands`, `oscriptTasksCommands`, `skillsCommands`. Классы, которые запускают `vrunner`, наследуют **BaseCommand** и используют `this.vrunner`; служебные команды (например skills) могут быть без наследования от `BaseCommand`. `ArtifactCommands` — точечная сборка/разборка из дерева «Артефакты 1С» и из editor/title. Команда открытия получает URI корневого файла (не каталог исходников); путь к каталогу/бинарнику — из `resourceUri` дерева.

## Обязательные паттерны

- **Проверка workspace**: всегда `this.ensureWorkspace()` (не вызывать напрямую `getWorkspaceRoot()`).
- **Выполнение в терминале**: `this.vrunner.executeVRunnerInTerminal(args)`; для проверок — `this.vrunner.executeVRunner()`.
- **Параметр ИБ**: `await this.vrunner.getIbConnectionParam()` → использовать как `...ibConnectionParam` в аргументах.

## Пути проекта

- Каталоги конфигурации, расширений, обработок и отчётов определяет `projectPaths()` в `src/shared/projectPaths.ts`. В командах `BaseCommand` используй `await this.paths()`.
- Результаты сборки: `this.vrunner.getOutPath()` (по умолчанию `build/out`)
- При создании исходников смотри `CONVENTIONAL_PATHS` (`src/cf`, `src/cfe`, `src/epf`, `src/erf`). При чтении используй только обнаруженные каталоги.
- `this.vrunner.getVRunnerPath()` ищет vrunner в `oscript_modules/bin` проекта, затем в PATH.

## Docker и ibcmd

- Режим Docker: `await this.vrunner.shouldUseDocker()`, настройка проекта `docker.enabled`. Внутри `this.vrunner.runOnThisMachine(...)` ответ отрицательный: так Предприятие и Конфигуратор с окном запускаются на этой машине, если на ней есть платформа.
- `docker run` для всех путей выполнения собирает `VRunnerManager`: пути внутри проекта переводятся в `/workspace`, выгрузка EDT монтируется в `/edt-staging`, файл или база вне проекта останавливают команду до запуска контейнера. Команды сами аргументы для Docker не переводят.
- Путь, который раннер прочитает из файла (конфиг YAxUnit, настройки Vanessa, отчёт xUnit), передавать через `await this.vrunner.runnerPath(path)`.
- `--ibcmd` задаёт профиль запуска, команды его не добавляют.
- `this.ensureOscriptAvailable()` в Docker локальный OneScript не требует; командам, которые сами запускают opm или oscript, нужен `this.ensureLocalOscriptAvailable()`.

## Именование методов

- `compile()` — сборка из исходников в бинарник; `decompile()` — разбор в исходники
- `loadFromSrc()` / `loadFromCf()` / `loadFromCfe()` — загрузка в ИБ; `dumpToSrc()` / `dumpToCf()` / `dumpToCfe()` — выгрузка из ИБ

## Добавление новых команд

Новую команду: добавить запись в соответствующую группу в `src/features/tools/treeStructure.ts` (`TREE_GROUPS`), зарегистрировать в `package.json` -> `contributes.commands` и в `src/commands/commandRegistry.ts` через `registerCommands()` (для доменных/базовых команд) или в `src/features/tools/registerMainTreeCommands.ts` (для runtime-команд дерева: oscript, launch/tasks, избранное). Названия — функции из `src/features/tools/commandNames.ts` (`get*CommandName()`); для узлов «Конфигурации запуска» (`env.json`, `launch.json`) допускаются фиксированные title/treeLabel.

## Навыки для AI (skills)

В проекты пользователей устанавливай только прикладные навыки. Исключи из установки инструкции разработки этого репозитория.

Состав источников и ветки поставки проверяй по [документации](../../../docs/ai-mcp.md) и обработчикам команд. Внешние тексты не хранятся в ресурсах расширения. Навыки тестирования не устанавливают соответствующий движок.

- Состав встроенного набора сверяй с каталогом `resources/skills/`, обработчики установки ищи в `src/commands/skillsCommands.ts`. Проверяй и установку полного набора в выбранную папку. Движок YAxUnit устанавливает отдельная команда `1c-platform-tools.test.addYaxunit`.
- Сохраняй публичные команды `1c-platform-tools.skills.add*` из `package.json` и вызовы с явной папкой назначения.
- Устанавливай выбранные навыки целиком, вместе со справкой и скриптами. Каталоги клиентов сверяй с документацией в `docs/ai-mcp.md`. Не изменяй инструкции и правила проекта пользователя. Не устанавливай хуки и субагентов.
- В `rules/*.mdc` издателей храни короткие ограничения для конкретных файлов. Подключай их по маске только в клиентах, которые это поддерживают. Не повторяй в них содержимое `SKILL.md`.
- При изменении загрузки сохраняй рабочие относительные пути справки и скриптов, условия ручного вызова и зависимости навыков. Установка не должна исполнять загруженные скрипты.
- Изменения менеджера сверяй с [задачей #664](https://github.com/yellow-hammer/vscode-1c-platform-tools/issues/664): проверка источника и ревизии, восстановление прерванной операции, миграция с резервной копией. Устанавливай и обновляй cc-1c-skills целиком из-за связей между скриптами. Для наборов с выборочной установкой сохраняй выбор пользователя. Не перезаписывай изменённые или неизвестные файлы и не присваивай их установщику.

**При добавлении новой команды в код** (TREE_GROUPS и commandRegistry) обязательно обновить навыки:

- Добавить строку в таблицу «Задача | Command ID» в **полном** навыке `resources/skills/1c-platform-tools/SKILL.md` в соответствующую секцию (Информационные базы, Конфигурация, Расширения и т.д.).
- Если команда относится к одному из доменов, добавить или обновить запись в доменном навыке `resources/skills/1c-platform-tools-<domain>/SKILL.md`: configuration, extensions, infobase, external, run, **test**, **dependencies**, **support**, **setversion**, **config**, mcp, edt, session, server, tasks, odata, pipelines, debug. Идентификатор команды: `1c-platform-tools.<domain>.<action>`. Имя MCP — то, которое получается из command id правилами сервера; скрытая от MCP команда в колонке инструмента помечается как отсутствующая.
