# 1C: Platform Tools

Расширение VS Code на TypeScript. Вход через `src/extension.ts`, подключение функций в `src/app`, команды в `src/commands`, панели в `src/features`. Перед изменением компонента сверься с [картой проекта](CONTRIBUTING.md#архитектура-проекта) и соседней реализацией.

## Общие требования

- Сохраняй границы компонентов. XML метаданных читает и меняет md-sparrow, отладку ведёт onec-debug-adapter. Команды выполняет 1CPT, имена инструментов формирует MCP-сервер. Исправляй причину в том компоненте, который отвечает за данные. Проверяй актуальные сборки вместе. При правке канала окна сверь схему и фикстуры обеих сторон.
- Ограничься выбранным действием. Выясни, что уже делает внешний инструмент. Не добавляй без необходимости очистку файлов, установку пакетов или запуск процесса. При нескольких подходящих источниках не выбирай первый молча.
- Меняй разрабатываемый контракт, `package.json`, документацию и примеры workspace вместе. Старые ключи, алиасы, параллельное чтение и миграции нужны только по явному запросу или для защиты выпущенного публичного API. Ломающие изменения такого API сначала обсуди.
- Используй типы `@types/vscode`, избегай `any`. Пиши в `logger.scope('компонент')` из `src/shared/logger.ts`. Уровни `info`, `debug`, `warn`, `error` соответствуют событию, диагностике, проблеме без отказа и отказу. В рабочем коде исключи `console.log` и `console.error`.
- Реализуй действие одинаково в палитре, дереве, шапке и строке панели. Не ограничивай общую команду только проектами OneScript. Программу пакета ищи как vrunner, сначала в `oscript_modules/bin` проекта, затем в выбранной установке OneScript и PATH.
- Если пользователь попросил выполнить конкретную команду или MCP-инструмент, проверь схему и вызови по имени. Обход каталога и подбор навыка нужны только для задачи без указанной команды. По умолчанию используй текущий проект окна, для указанного передай `projectPath`, если он поддерживается. При инициализации путь обязателен.
- Для проверки зависимостей проекта 1С начни с доступности MCP и `deps_check`. Если `oscript` уже установлен, для пакетов достаточно `deps_install`. Для установки самого OneScript используй `deps_installOscript`. Без MCP доступны команды расширения и терминал.

## Тексты и интерфейс

- Комментарии и сообщения пиши по-русски. В новых текстах, включая документацию, навыки, walkthrough и коммиты, обойдись без длинного тире. Названия форматов пиши `1C:EDT` и `1C:Конфигуратор` с латинской C. «Запустить Конфигуратор» относится к приложению.
- В диалогах, деревьях, webview и `package.json` пиши кратко, не повторяй подписи и очевидный контекст. В ошибке укажи, что не получилось. Назови причину, если она известна и помогает решить проблему. Подскажи только неочевидный следующий шаг. Пути и технические детали оставь в журнале и документации.
- Спрашивай перед удалением и другими разрушительными действиями. Выбранную команду записи файла повторно не подтверждай. Вопрос занимает одну или две строки, кнопка называет действие. В меню из существительных `shortTitle` тоже существительное, полное имя в палитре начинается с глагола.
- Обычное подтверждение показывай через `notifyQuiet` из `src/shared/notify.ts`. Диалоги оставь для ошибок, предупреждений, выбора и следующего действия. Подсказка под формой нужна лишь для неочевидного сценария. При конфликте с открытым файлом выведи одно `showWarningMessage` в момент события.
- Для панелей соблюдай [общие настройки и состав помощи](CONTRIBUTING.md#панели). Документируй только то, чего не видно на экране. В `docs/` веди одну страницу на функцию. Для отдельной панели создай шаг walkthrough, изменения описанного вида проекта внеси в его шаг. Сочетания macOS указывай только в `docs/keyboard.md`.

## Проверка интерфейса

- Не фиксируй оформление интерфейса автотестами. Изменения подписей, значков и расположения элементов проверяй визуально. В тестах проверяй [доступность действий и результат их выполнения](.agents/rules/ui-testing.md).
- Проверь, где доступно действие до и после выполнения. Если состояние меняется вне VS Code, проверь и обратный переход.
- В редакторе проверь отмену, повтор, сохранение и повторное открытие. Если поддержка запрещает запись, используй общую жёлтую плашку. Убедись, что правка недоступна и в редакторе, и в палитре свойств, а файлы не изменились.

## Разработка WebView

Для новых и существующих экранов применяй [единый стандарт интерфейсов](docs/webview-ui.md). В пределах задачи оформляй однотипные элементы сразу по стандарту. За основу поведения бери действующий редактор. Сохраняй команды, разделы, колонки и флаги, даже если на макете их нет.

Выбери навыки по задаче, даже если пользователь не назвал их. Они нужны для работы с интерфейсом WebView. Для одной только регистрации команд и кнопок дерева достаточно правил по маскам. Если текст нужного навыка ещё не загружен, прочитай его по ссылке.

- Перед созданием или изменением WebView, CSS, панели или диалога примени [1c-webview-ui-design](.agents/skills/1c-webview-ui-design/SKILL.md).
- Для форм, редакторов настроек, полей, таблиц и сохранения дополнительно примени [1c-webview-form-design](.agents/skills/1c-webview-form-design/SKILL.md).
- После реализации и при аудите интерфейса примени [1c-webview-visual-review](.agents/skills/1c-webview-visual-review/SKILL.md). Если визуальная проверка недоступна, прямо укажи это.

Сверяй соседние экраны и общие компоненты. Сохраняй местные соглашения. Не меняй бизнес-логику ради оформления и не добавляй UI-фреймворки, внешние шрифты и зависимости без согласования.

## Проверка

- Запусти `npm test` (на Linux `xvfb-run -a npm test`). Для сайта выполни `npm run docs:build`.
- При изменении состава пакета собери VSIX локально (`npm run package`, Node.js 22 или новее). Проверь, что в него входят пользовательские `resources/skills/` и отсутствуют внутренние инструкции разработки.
- Если меняешь команду, её параметр или ответ, собери VSIX и сверь его с прошлым выпуском: `python tests/release_scan/scan.py --vsix путь/к/файлу.vsix --source .`. При коде 1 исправь то, что названо в сводке. Остальные коды описаны в [инструкции к сверке](tests/release_scan/README.md)
- Перед изменением метаданных проверь [эталоны и контракт CLI](CONTRIBUTING.md#метаданные). Используй снимки платформы для тестов. Большая конфигурация находится в подмодуле [fixtures/ssl31 репозитория md-sparrow](https://github.com/yellow-hammer/md-sparrow/tree/main/fixtures).
- Соблюдай [требования к коммитам и PR](CONTRIBUTING.md#коммиты-и-pull-request). Если попросили сжать историю, сгруппируй изменения по существующим темам журнала. Переписывай только ветку задачи с `--force-with-lease`.

## Правила по маскам

Перед правкой или ревью файла сопоставь его путь от корня проекта со всеми масками. Прочитай каждое совпавшее правило один раз. Файлы, которые открыты только для поиска примера или команды запуска, сами по себе не требуют загрузки правил.

- [code-style](.agents/rules/code-style.md) · `**/*.ts`
- [commands-and-vrunner](.agents/rules/commands-and-vrunner.md) · `src/commands/**/*.ts`, `src/features/tools/**/*.ts`, `src/features/serviceFiles/serviceFilesTree.ts`, `src/app/registerCoreCommands.ts`, `src/test/shared/skillMcpNames.node.ts`, `resources/skills/rules/*.mdc`
- [debug-adapter-and-dap](.agents/rules/debug-adapter-and-dap.md) · `src/features/debug/**/*.ts`, `package.json`
- [get-started-cursor-fallback](.agents/rules/get-started-cursor-fallback.md) · `src/features/tools/getStartedView.ts`
- [metadata-tree-visual-style](.agents/rules/metadata-tree-visual-style.md) · `src/features/metadata/metadataTreeView.ts`, `src/features/metadata/metadataObjectSectionProfiles.ts`, `resources/metadata-tree-icons/**/*.svg`, `resources/1c-icon.svg`, `package.json`
- [skills-style](.agents/rules/skills-style.md) · `resources/skills/**/SKILL.md`
- [test-fixtures-from-real-data](.agents/rules/test-fixtures-from-real-data.md) · `src/test/**/*.ts`
- [ui-testing](.agents/rules/ui-testing.md) · `src/test/**/*.ts`
- [view-containers-design](.agents/rules/view-containers-design.md) · `package.json`, `src/app/**/*.ts`, `src/features/**/*.ts`
- [walkthrough](.agents/rules/walkthrough.md) · `walkthrough/**/*.md`, `**/package.json`
- [webview-resources](.agents/rules/webview-resources.md) · `resources/webview/**`, `src/webviews/**/*.ts`, `src/shared/webviewTemplate.ts`, `src/features/editors/**/*.ts`, `src/features/**/*Panel.ts`, `src/features/**/*EditorProvider.ts`, `src/features/artifacts/artifactPreviewProvider.ts`, `src/features/clusters/connectionsEditor.ts`, `src/features/holiday/holidayGreeting.ts`, `src/features/metadata/metadataFilterView.ts`, `src/features/metadata/metadataSearchView.ts`, `src/features/properties/propertyPaletteView.ts`, `src/features/tools/getStartedView.ts`, `src/test/shared/editorWebviews.test.ts`
