# Руководство для контрибьютеров

Спасибо за интерес к **1C: Platform Tools**. Проект развивается как расширение VS Code для повседневной разработки 1С: команды vanessa-runner, панели проектов и артефактов, дерево метаданных, TODO, отладка и интеграция с AI/MCP.

## Как помочь

- Сообщить об ошибке через [bug report](.github/ISSUE_TEMPLATE/bug_report.md).
- Предложить функцию через [feature request](.github/ISSUE_TEMPLATE/feature_request.md).
- Исправить баг, добавить тесты, улучшить фичу или документацию.
- Помочь проверить работу на разных версиях платформы 1С, ОС и сценариях запуска.

Проблемы безопасности отправляйте по правилам из [SECURITY.md](SECURITY.md), не через публичные Issues.

## Окружение разработки

- Node.js 20 или новее для тестов и 22 или новее для упаковки VSIX, VS Code `1.125.0` или новее, Git.
- Для ручной проверки команд 1С: платформа 1С:Предприятие, OneScript, OPM и vanessa-runner.
- Для отладки 1С: ничего ставить не нужно, расширение скачивает адаптер с рантаймом внутри; на Linux рантайму нужен системный пакет `libicu`.
- Для дерева метаданных: JDK/JRE версии из md-sparrow; при настройках по умолчанию расширение скачивает portable JRE само.

Рабочий цикл: `npm ci` → `F5` (Extension Development Host) → в новом окне открыть проект 1С с `packagedef`. Скрипты сборки и тестов — в `package.json` и задачах VS Code.

### Совместимость зависимостей

При изменении API или зависимостей проверьте минимум из `engines.vscode`, даже если он не менялся. После `npm ci` сверьте `npm ls @types/vscode` с заявленным минимумом. Если установлены более новые типы, повторите `npm run typecheck` в отдельной копии с точной минимальной версией типов.

Различайте требования к Node.js для сборки и для Extension Host. Если изменение затрагивает работу расширения, установите VSIX в минимальную и текущую стабильную версии редактора. Проверьте затронутую функцию на соответствующей ОС. Перед повышением минимума укажите, какая функция этого требует, с какой версии она доступна, какие редакторы потеряют поддержку и можно ли сохранить функцию на прежнем API.

## Архитектура проекта

### Где искать реализацию

Пути в таблице указаны от `src/`. Расширение активируется в том числе при наличии `packagedef` в корне или подпапке. `app/bootstrapApp.ts` подключает функции через `app/register*Flow.ts`. Настройки, представления, walkthrough и команды объявлены в `package.json`.

| Задача | Точки входа |
| --- | --- |
| Команды `1c-platform-tools.{domain}.{action}` | `app/registerCoreCommands.ts`, `commands/commandRegistry.ts`, `commands/baseCommand.ts`, `VRunnerManager` в `shared/vrunnerManager.ts` |
| Дерево инструментов | `features/tools/`. См. `PlatformTreeDataProvider` в `treeViewProvider.ts`, `registerMainTreeView.ts`, `registerMainTreeCommands.ts`, `commandNames.ts` и группы избранного в `treeStructure.ts` |
| Проекты | `app/registerProjectsFlow.ts`, `features/projects/registerProjectsBootstrap.ts` и `registerProjectsRuntime.ts`. В `shared/projectStructure.ts` находится `PROJECT_STRUCTURE` на основе vanessa-bootstrap |
| Создание и открытие проекта | `registerProjectCreatedHandler` и `runPostOpenProjectWorkflow` в `app/projectLifecycle.ts`, контекст `is1CProject`, события `shared/workspaceProjects.ts` |
| Метаданные, артефакты, список дел | `app/registerMetadataFlow.ts`, `app/registerArtifactsFlow.ts`, `app/registerTodoFlow.ts` и каталоги `features/metadata`, `features/artifacts`, `features/todo` |
| Администрирование | Контейнер `1c-platform-tools-admin` всегда виден. `bootstrapApp` подключает `registerIbasesFeature` и `registerClustersFeature`. Для запуска баз из `ibases.v8i` используется `1cestart`. См. `features/ibases` и `features/clusters` |
| Отладка и навыки | `features/debug/registerDebugFeature.ts` подключает адаптер, `commands/skillsCommands.ts` отвечает за установку навыков |
| MCP и команды из файла | `app/registerInfrastructure.ts`, `app/extensionApi.ts` и файлы `shared/channelServer.ts`, `shared/windowChannel.ts`, `shared/windowRegistration.ts`, `shared/windowRegistry.ts`, `shared/runCommandFromFileWatcher.ts` |

События расширения видны в Output → «1C: Platform Tools». В `src/shared/logger.ts` используется `LogOutputChannel`. Модуль добавляет свой префикс, например `[dap]`. Время, уровень и фильтрацию задаёт VS Code. Для трассировки адаптера выберите Debug в канале или через Developer: Set Log Level.

### Панели

- Для новой панели объявите контейнер и представление в `package.json`, зарегистрируйте их в `src/features/` и подключите через `src/app/`. У проектов в QuickPick сначала идёт «Избранное», затем разделитель и «Все проекты». Значение `1c-platform-tools.projects.maxDepthRecursion` задаёт глубину поиска, ноль снимает ограничение.
- Для кнопки настроек вызывайте `openExtensionSettings()` из `src/features/tools/settingsSections.ts`. Общий фильтр `@ext:yellow-hammer.1c-platform-tools` оставляет выбор раздела пользователю. Примеры команд `openSettings` есть в `src/features/tools/registerHelpAndSettingsCommands.ts`.
- Для «Помощи и поддержки» используйте группу `helpAndSupport` из `TREE_GROUPS` в `src/features/tools/treeStructure.ts` и `HelpAndSupportProvider` из `src/features/projects/helpAndSupportProvider.ts`. Для нового контейнера добавьте представление `{containerId}-help`. Провайдер подключайте при регистрации функции через `bootstrapApp`. Состав пунктов должен совпадать с деревом инструментов.

### Метаданные

md-sparrow обрабатывает XML через CLI. Из TypeScript вызывайте CLI, минуя ручной разбор и правку XML. [Описание cf-md-object](https://github.com/yellow-hammer/md-sparrow/blob/main/docs/cf-md-object.md) задаёт DTO и матрицу типов.

Для пустой базы `init-empty-cf` строит конфигурацию из `cf-bare-objects`. Сверяйте результат со снимками `snapshots/<формат>/cf-empty-infobase/Configuration.xml` в [samples-1c-platform](https://github.com/yellow-hammer/samples-1c-platform). В XSD атрибут `Configuration/@formatVersion` обязателен, но платформа может выгрузить версию только в `MetaDataObject/@version`. Подробнее см. [эталоны](https://github.com/yellow-hammer/md-sparrow/blob/main/docs/scaffold-golden.md) и [структуру выгрузки](https://github.com/yellow-hammer/md-sparrow/blob/main/docs/cf-layout.md).

### Справочные материалы

- Сверяйте API с [примерами расширений](https://github.com/microsoft/vscode-extension-samples), [исходниками VS Code](https://github.com/microsoft/vscode) и [типами TypeScript](https://github.com/microsoft/TypeScript).
- [Руководство пользователя](docs/README.md) включает [администрирование](docs/admin.md), [отладку](docs/debug.md) и [метаданные](docs/metadata.md). Установка зависимостей описана в [навыке 1CPT](resources/skills/1c-platform-tools/SKILL.md).

## Стандарты кода

Общие требования и правила для разных файлов перечислены в [AGENTS.md](AGENTS.md). Для основных задач используйте следующие разделы.

- [Стиль TypeScript и логирование](.claude/rules/1cpt/code-style.md)
- [Команды, vrunner и навыки](.claude/rules/1cpt/commands-and-vrunner.md)
- [Сообщения и уведомления](AGENTS.md#тексты-и-интерфейс)
- [Панели и настройки](#панели)

## Внешние компоненты

Часть инструментов не бандлится в VSIX: расширение скачивает их с GitHub Releases в рантайме и держит в globalStorage. Что это за компоненты, откуда берутся и какими настройками подставляется свой файл — [Внешние компоненты](docs/components.md).

Чтобы работать со своей сборкой, соберите компонент (`dotnet build -c Release` у адаптера отладки, `gradlew shadowJar` у md-sparrow) и укажите путь в `components.path.*`, выключив парную автозагрузку. Расширение переустанавливать не нужно: пересобранный адаптер подхватывается следующей сессией отладки, md-sparrow — обновлением дерева.

## Коммиты и Pull Request

Используйте [Conventional Commits](https://www.conventionalcommits.org/ru/v1.0.0/) на русском языке.

Текст после `type(scope):` — **что сделали**: прошедшее время, множественное число («обновили», «убрали», «добавили»). Не инфинитив («добавить», «исправить») и не повелительное. Без воды: строка должна читаться в `CHANGELOG.md` (его собирает [git-cliff](cliff.toml) при релизе; неконвенциональные коммиты и `chore(deps*)` / `chore(release)` в журнал не попадают или пропускаются).

```txt
feat(metadata): добавили фильтр по подсистемам
fix(projects): исправили открытие проекта из пустого окна
docs(readme): обновили описание панелей
```

Связь с issue — в описании PR (`Закрывает #…`), не через `Fixes #` / `Closes #` в тексте коммита, если об этом отдельно не просили.

### Перед публикацией

1. Дорабатывайте существующий PR в его ветке. Проверьте весь diff относительно актуальной базы. Уберите мёртвый код, повторы, рассуждения в комментариях и посторонние изменения.
2. Обновите тесты затронутого сценария и выполните [проверки проекта](AGENTS.md#проверка). Для спорного исправления попросите независимого ревьюера проверить, достижим ли исходный сбой и нужна ли правка. Расхождения разрешите повторным запуском на тех же данных.
3. Если изменились шаги, ограничения или последствия для файлов, дополните инструкцию в месте выбора действия и проверьте её на чистом проекте. Если исправление вернуло описанное поведение, текст оставьте прежним. В инструкции укажите обязательный минимум версий. Проверенные сборки и логи оставьте в отчёте. `CHANGELOG.md` формируется при релизе.
4. До коммита проверьте `git var GIT_AUTHOR_IDENT` и `git var GIT_COMMITTER_IDENT`. Сохраните чужое авторство и согласованное число коммитов. После публикации сверьте в GitHub автора, коммитера и состав PR. В описании свяжите изменение с задачей и укажите, как его проверили.

## Релизы

Релиз запускается вручную с ветки `main`: **Actions** → workflow **Release** → **Run workflow** (параметры: `version`, `skip_publish`, `draft`, `prerelease`). Свой тег пушить не нужно: workflow сам обновляет версию в `package.json`, генерирует `CHANGELOG.md` и ставит тег. Сайт публикуется в конце этого прогона, черновик сайт не обновляет.

Если `SIGNPATH_SIGNING_POLICY_SLUG` пуст, прогон публикует неподписанный VSIX. Если указана рабочая политика, заявка уходит в SignPath, ссылка пишется в итог прогона. Заявку подтверждают в SignPath, затем в GitHub подтверждают environment `signpath-publish`. Публикация скачивает подписанный VSIX. Если подтвердить GitHub раньше, чем SignPath закончит подпись, останавливается только этот job: его повторяют, новая заявка не создаётся. Политика `test-signing` подписывает VSIX из текущего `main` и кладёт файл в артефакты прогона. Версию, журнал, тег, сайт и магазины она не меняет.

Для публикации в секретах репозитория (**Settings** → **Secrets and variables** → **Actions**) должны быть заданы токены:

- `VSCE_PAT` — VS Code Marketplace: [Azure DevOps](https://dev.azure.com/) → Personal Access Tokens → New Token → Scopes: **Custom defined** → **Marketplace: Manage**;
- `OVSX_TOKEN` — Open VSX Registry: [open-vsx.org](https://open-vsx.org/) → [Access Tokens](https://open-vsx.org/user-settings/keys) → Generate Token (если namespace не создан — сначала создайте его в Namespaces и запросите ownership через issue в [EclipseFdn/open-vsx.org](https://github.com/EclipseFdn/open-vsx.org)).

## Вопросы и помощь

- [Discussions](https://github.com/yellow-hammer/vscode-1c-platform-tools/discussions)
- [Issues](https://github.com/yellow-hammer/vscode-1c-platform-tools/issues)
- Email: [i.karlo@outlook.com](mailto:i.karlo@outlook.com)

## Код поведения

Будьте вежливы, конструктивны и уважайте время других участников. Критика должна помогать улучшить проект.

## Лицензия

Внося вклад в проект, вы соглашаетесь с тем, что ваш вклад распространяется по [MIT License](LICENSE).

## Правила проекта

Общие требования храните в [AGENTS.md](AGENTS.md). Текст правила для отдельных файлов храните в `.claude/rules/1cpt/`. При изменении текста достаточно исправить этот файл.

При изменении набора правил или масок обновите [список в AGENTS.md](AGENTS.md#правила-по-маскам) и указатели в `.cursor/rules/`. Сверьте маски `paths` у правила и `globs` у указателя. В теле `.mdc` оставьте только путь к правилу и просьбу его прочитать.

Навыки разработки храните в `.agents/skills/<имя>/SKILL.md`. Для Claude Code укажите имя, описание и импорт исходного файла в [манифесте WebView](.claude/skills/1cpt-webview/.claude-plugin/plugin.json). Откройте доверенный корень репозитория в Claude Code для [автоматической загрузки плагина](https://code.claude.com/docs/en/plugins/loading#plugins-shared-through-a-repository). При запуске из подпапки клиент не ищет плагины в родительских папках.

Второй `SKILL.md` в `.claude/skills/` перекроет оригинал в Cursor. В `resources/skills/` находятся только пользовательские навыки.

### Как проверить загрузку

В отдельной сессии для каждого файла попросите агента прочитать файл, перечислить уже подключённые инструкции с путями и ничего не менять. Сравните показания самого клиента с таблицей. Ответ модели без списка источников или журнала чтения не подтверждает автоматическую загрузку.

| Файл | Что должно применяться помимо общих правил |
| --- | --- |
| `src/commands/skillsCommands.ts` | `code-style`, `commands-and-vrunner` |
| `src/test/features/cestart.test.ts` | `code-style`, `test-fixtures-from-real-data` |
| `src/features/metadata/metadataObjectPropertiesPanel.ts` | `code-style`, `view-containers-design`, `webview-resources` |
| `README.md` | Ни одно из указанных адресных правил |

В Claude Code проверьте `AGENTS.md` через `/memory`, в Copilot CLI проверьте источники через `copilot instruction list`. В Cursor проверьте список правил при добавлении файла в контекст. В Codex сверьте журнал чтения с масками в `AGENTS.md`.

Вызовите `1c-webview-visual-review` для ревью панели без правок. Проверьте, что клиент получил полный текст навыка один раз. В PR укажите версии клиентов и непроверенные сценарии.
