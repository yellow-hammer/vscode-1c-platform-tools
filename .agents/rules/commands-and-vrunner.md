# Команды и vrunner

## Регистрация и точки входа

- Перед выбором ID команды сверь домен с соседними командами и [проверкой идентификаторов](../../src/test/shared/identifiers.test.ts). Имя панели может отличаться от домена. Новый домен вводи только при необходимости и обнови список разрешённых доменов в тесте.
- Объяви публичную команду `1c-platform-tools.<domain>.<action>` в `package.json` в разделе `contributes.commands`. Обработчик добавь в соответствующий класс в `src/commands/`. Новые классы подключай в `src/app/registerCoreCommands.ts`, команды регистрируй через `registerCommands()` в `src/commands/commandRegistry.ts`.
- Для панели «1С: Инструменты» добавь команду в подходящую группу `TREE_GROUPS` в `src/features/tools/treeStructure.ts`. Названия бери из `commandNames.ts` (`get*CommandName()`). Команды самого дерева, в том числе задачи и избранное, регистрируй в `registerMainTreeCommands.ts` в том же каталоге.
- Для действий над артефактом из дерева и `editor/title` используй `ArtifactCommands` и проект файла (`inProjectOf`). Сборка и разборка из дерева получают `resourceUri`. Для открытия передай URI корневого файла (`openTargetUri ?? resourceUri`).
- Называй сборку и разборку `compile` и `decompile`, загрузку в ИБ и выгрузку из неё `loadFrom*` и `dumpTo*`. Указывай формат в имени, например `loadFromSrc`, `dumpToCfe`.

## Выполнение vrunner

Команды vrunner наследуют [BaseCommand](../../src/commands/baseCommand.ts). Для служебных команд без vrunner, например установки навыков, наследование необязательно.

1. Доменные команды с `CommandExecutionOptions` регистрируй через `registerVRunnerCommand`, чтобы сохранить проверку доверия к рабочей области и контекст проекта. Передавай опции из обработчика до запуска.
2. Если корень нужен до запуска, вызови `this.getExecutionCwd(opts)`. Явный `projectPath` имеет приоритет. При отсутствии корня верни `this.missingWorkspace(opts)` до вопросов пользователю. Для интерактивного действия без опций подходит `this.ensureWorkspace()`.
3. Опиши одну операцию как `VRunnerIntent` и верни результат `this.runIntent(intent, opts, title, artifact, commandId)`. Метод проверяет профиль, при необходимости готовит выгрузку 1C:EDT и освобождает ИБ, затем строит план для версии vrunner. Прямой вызов `executeVRunnerInTerminal` обходит эти шаги. Пример есть в [loadFromSrc](../../src/commands/configurationCommands.ts).
4. Передавай `settingsFile` и `ibConnection` через `opts`. Не дублируй подключение из профиля в аргументах. Без явной строки подключения `await this.vrunner.getIbConnectionParam()` возвращает пустой массив.
5. При `wait: true` верни `StructuredCommandResult` без диалогов. Если нужен выбор пользователя, верни ошибку до изменения данных. Для `wait: false` различай запуск и завершение операции. Проверь вызов без проекта, с явным проектом и из интерфейса.

## Пути проекта и Docker

- Каталоги исходников определяет `projectPaths()` в `src/shared/projectPaths.ts`. В `BaseCommand` используй `await this.paths()`. Читай только обнаруженные каталоги. Для создания исходников используй `CONVENTIONAL_PATHS`. Каталог сборки возвращает `this.vrunner.getOutPath()` (по умолчанию `build/out`).
- `this.vrunner.getVRunnerPath()` сначала ищет программу в `oscript_modules/bin` проекта. Для запуска по имени в начале PATH используется каталог выбранной установки OneScript.
- Режим определяет `await this.vrunner.shouldUseDocker()` по настройке `docker.enabled`. Внутри `this.vrunner.runOnThisMachine(...)` Docker отключён для запуска Предприятия и Конфигуратора с окном на этой машине. Задавай `--ibcmd` в профиле запуска.
- Команду `docker run` и пути аргументов готовит `VRunnerManager`. Проект монтируется в `/workspace`. Файловая ИБ должна находиться внутри проекта. Для выгрузки 1C:EDT метод `dockerPlan` при необходимости монтирует отдельный каталог `/edt-staging`. Обычные файлы за пределами подключённых каталогов блокируют запуск. Абсолютный путь файла проекта внутри настроек или составного аргумента передавай через `await this.vrunner.runnerPath(path)`.
- Для vrunner в Docker достаточно OneScript из образа. Для прямого запуска opm или oscript проверь локальную установку через `await this.ensureLocalOscriptForExecution(opts)`. Для интерактивной команды без опций подходит `await this.ensureLocalOscriptAvailable()`.

## MCP и описание команд

- Видимость инструмента и поддержку ожидания проверь по `isCommandExposedToMcp` и `commandSupportsWait` в [mcpCommandPolicy.ts](../../src/shared/mcpCommandPolicy.ts). Имена инструментов формирует сервер. При изменении параметров сверь описание в `src/shared/agentCommandDescriptions.ts` и схему в `mcp-1c-platform-tools/src/toolParams.ts`.
- Обычная команда без `projectPath` работает в текущем проекте окна. Явный путь действует на один вызов. Для `project_init` и `deps_initPackagedef` обязателен `projectPath` каталога создания `packagedef`. У `project_list` и `project_select` нет `projectPath`. Выбор через `project_select` с параметром `root` меняет текущий проект пользователя.
- Новую команду дерева внеси в таблицу задач [полного навыка](../../resources/skills/1c-platform-tools/SKILL.md) и в соответствующие доменные навыки. Для скрытой от MCP команды отметь отсутствие инструмента.
- Для каждого опубликованного инструмента добавь его точное имя в [навык MCP](../../resources/skills/1c-platform-tools-mcp/SKILL.md), полный и применимые доменные навыки. В полном навыке укажи и ID команды. Выдели каждое имя и ID отдельно обратными кавычками. Состав проверяет [skillMcpNames.node.ts](../../src/test/shared/skillMcpNames.node.ts).

## Навыки и AI

Команды настройки MCP и установки навыков находятся в группе «Навыки и AI» панели «1С: Служебные файлы». Состав группы для проектов 1С и OneScript задаёт `skillsNodes` в [serviceFilesTree.ts](../../src/features/serviceFiles/serviceFilesTree.ts). Эти команды скрыты от MCP. Сохрани вызов команд расширения `1c-platform-tools.skills.add*` с назначением в виде строки (`cursor`, `claude`, `copilot` или путь к каталогу).

Проверяй установку по [skillsCommands.ts](../../src/commands/skillsCommands.ts) и [руководству](../../docs/ai-mcp.md).

- «Добавить навыки 1Cpt» (`1c-platform-tools.skills.add1cpt`) копирует полный набор из `resources/skills/` в выбранную папку и за тот же вызов устанавливает правила из `resources/skills/rules/*.mdc` для того же агента. Сверь набор с `ONE_CPT_SKILL_IDS` и проверь установку правила отладки для `**/*.bsl`.
- `addDevSkills()` скачивает [cc-1c-skills](https://github.com/Nikolay-Shirokov/cc-1c-skills) и копирует содержимое `.claude/skills/` целиком из-за связей между скриптами. Наборы из `AGENT_CATALOGS` загружаются из ветки `main` при каждом вызове вместе с правилами из `rules/*.mdc`. Внешние тексты в VSIX не включай. Движок YAxUnit устанавливает отдельная команда `1c-platform-tools.test.addYaxunit`.
- Для правил сверяй `rulePlacement` и `writeAgentRule`. Cursor получает `.cursor/rules/*.mdc`, Claude Code получает `.claude/rules/*.md` с `paths`, GitHub Copilot получает `.github/instructions/*.instructions.md` с `applyTo`. Для произвольной папки сохраняй `.mdc` в соседнем каталоге `rules`. Правило по маске должно кратко дополнять навык.
- Сохраняй справку, скрипты, относительные пути и условия ручного вызова. Не запускай загруженные скрипты и не устанавливай хуки, субагентов или инструкции разработки этого репозитория. Не меняй собственные инструкции и правила пользователя.
