# Руководство для контрибьютеров

Спасибо за интерес к **1C: Platform Tools**. Проект развивается как расширение VS Code для повседневной разработки 1С: команды vanessa-runner, панели проектов и артефактов, дерево метаданных, TODO, отладка и интеграция с AI/MCP.

## Как помочь

- Сообщить об ошибке через [bug report](.github/ISSUE_TEMPLATE/bug_report.md).
- Предложить функцию через [feature request](.github/ISSUE_TEMPLATE/feature_request.md).
- Исправить баг, добавить тесты, улучшить фичу или документацию.
- Помочь проверить работу на разных версиях платформы 1С, ОС и сценариях запуска.

Проблемы безопасности отправляйте по правилам из [SECURITY.md](SECURITY.md), не через публичные Issues.

## Окружение разработки

- Node.js `20.x` или новее, VS Code `1.125.0` или новее, Git.
- Для ручной проверки команд 1С: платформа 1С:Предприятие, OneScript, OPM и vanessa-runner.
- Для отладки 1С: ничего ставить не нужно, расширение скачивает адаптер с рантаймом внутри; на Linux рантайму нужен системный пакет `libicu`.
- Для дерева метаданных: JDK/JRE версии из md-sparrow; при настройках по умолчанию расширение скачивает portable JRE само.

Рабочий цикл: `npm ci` → `F5` (Extension Development Host) → в новом окне открыть проект 1С с `packagedef`. Скрипты сборки и тестов — в `package.json` и задачах VS Code.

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
| Отладка | `features/debug/registerDebugFeature.ts` подключает адаптер |
| «1С: Служебные файлы» → «Навыки и AI» | `features/serviceFiles/serviceFilesTree.ts` формирует группу команд. За установку пользовательских навыков и правил отвечает `commands/skillsCommands.ts` |
| MCP и команды из файла | `app/registerInfrastructure.ts`, `app/extensionApi.ts` и файлы `shared/channelServer.ts`, `shared/windowChannel.ts`, `shared/windowRegistration.ts`, `shared/windowRegistry.ts`, `shared/runCommandFromFileWatcher.ts` |

События расширения видны в Output → «1C: Platform Tools». В `src/shared/logger.ts` используется `LogOutputChannel`. Модуль добавляет свой префикс, например `[dap]`. Время, уровень и фильтрацию задаёт VS Code. Для трассировки адаптера выберите Debug в канале или через Developer: Set Log Level.

### Панели

- При создании и обновлении редакторов, панелей и диалогов используйте [единый стандарт интерфейсов 1CPT](docs/webview-ui.md). В нём собраны правила оформления, сценарии проверки редакторов 1С и чек-лист для PR.
- Для новой панели объявите контейнер и представление в `package.json`, зарегистрируйте их в `src/features/` и подключите через `src/app/`.
- В списке выбора проекта сначала покажите проекты окна в группе «Рабочая область» и исключите их из «Избранного» и «Всех проектов». Если проектов в окне нет, начните с «Избранного». Оба случая проверяет [тест списка проектов](src/test/projects/projectsStatusBarList.test.ts). Значение `1c-platform-tools.projects.maxDepthRecursion` задаёт глубину поиска, ноль снимает ограничение.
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

- [Стиль TypeScript и логирование](.agents/rules/code-style.md)
- [Команды, vrunner и навыки](.agents/rules/commands-and-vrunner.md)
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

Перед PR:

1. Проверьте, что изменения сфокусированы на одной задаче.
2. Запустите `npm run lint`, `npm run compile` и `npm test`. При изменении поведения добавьте или обновите тесты в `src/test/`. Если изменилось только оформление, проверьте его визуально. Не фиксируйте оформление [автотестами](.agents/rules/ui-testing.md).
3. Обновите документацию (`README.md`, `docs/`, walkthrough, навыки), если менялось пользовательское поведение. `CHANGELOG.md` формируется релизным процессом — вручную его менять не нужно.
4. Заполните шаблон PR: что изменилось, как проверено, какие issues связаны.

Мейнтейнеры могут попросить доработки или дополнительные проверки.

## Релизы

Релиз запускается вручную с ветки `main`: **Actions** → workflow **Release** → **Run workflow** (параметры: `version`, `skip_publish`, `draft`, `prerelease`, `skip_scan`). Свой тег пушить не нужно: workflow сам обновляет версию в `package.json`, генерирует `CHANGELOG.md` и ставит тег. Сайт публикуется в конце этого прогона, черновик не публикуется в маркетплейсы и сайт не обновляет. Повторный запуск с той же версией остановит проверка тега, поэтому после черновика VSIX публикуют в маркетплейсы вручную.

Перед публикацией задача `scan` сверяет собранный VSIX с прошлым выпуском. Если что-то работало и перестало, публикация не начинается: причина в сводке прогона, карта в артефакте `release-map`. Что делать дальше, описано в [инструкции к сверке](tests/release_scan/README.md). Для срочного выпуска есть параметр `skip_scan`.

Если `SIGNPATH_SIGNING_POLICY_SLUG` пуст, прогон публикует неподписанный VSIX. Если указана рабочая политика, заявка уходит в SignPath, ссылка пишется в итог прогона. Заявку подтверждают в SignPath, затем в GitHub подтверждают environment `signpath-publish`. Публикация скачивает подписанный VSIX. Если подтвердить GitHub раньше, чем SignPath закончит подпись, останавливается только этот job: его повторяют, новая заявка не создаётся. Политика `test-signing` подписывает VSIX из текущего `main` и кладёт файл в артефакты прогона. Версию, журнал, тег, сайт и магазины она не меняет.

Для публикации в секретах репозитория (**Settings** → **Secrets and variables** → **Actions**) должны быть заданы токены:

- `VSCE_PAT` — VS Code Marketplace: [Azure DevOps](https://dev.azure.com/) → Personal Access Tokens → New Token → Scopes: **Custom defined** → **Marketplace: Manage**;
- `OVSX_TOKEN` — Open VSX Registry: [open-vsx.org](https://open-vsx.org/) → [Access Tokens](https://open-vsx.org/user-settings/keys) → Generate Token (если namespace не создан — сначала создайте его в Namespaces и запросите ownership через issue в [EclipseFdn/open-vsx.org](https://github.com/EclipseFdn/open-vsx.org)).

## Вопросы и помощь

- [Issues](https://github.com/yellow-hammer/vscode-1c-platform-tools/issues)
- Email: [i.karlo@outlook.com](mailto:i.karlo@outlook.com)

## Код поведения

Будьте вежливы, конструктивны и уважайте время других участников. Критика должна помогать улучшить проект.

## Лицензия

Внося вклад в проект, вы соглашаетесь с тем, что ваш вклад распространяется по [MIT License](LICENSE).

## Инструкции для Codex

Общие требования и маски файлов храните в [AGENTS.md](AGENTS.md). У каждого правила один Markdown-файл в [.agents/rules](.agents/rules/). Чтобы добавить правило, укажите ссылку на него и маски в [списке правил](AGENTS.md#правила-по-маскам). Codex сопоставляет пути с масками по этой инструкции. Сам каталог правил автоматически не подключается.

Навыки разработки находятся в [.agents/skills](.agents/skills/). Для нового навыка создайте `.agents/skills/<имя>/SKILL.md` с полями `name` и `description`. В описании укажите задачи, для которых его следует выбрать. Если навык обязателен на определённом этапе работы, укажите этот этап в `AGENTS.md`. Пользовательские навыки расширения находятся отдельно в `resources/skills/`.

Для проверки откройте чистую сессию Codex и опишите задачу обычными словами, без названий навыков. Например, попросите проверить, удобно ли редактировать профиль запуска в узком окне. Сверьте прочитанные файлы в журнале с задачей и масками в `AGENTS.md`. Присутствие имени в списке навыков ещё не подтверждает чтение полного текста.
