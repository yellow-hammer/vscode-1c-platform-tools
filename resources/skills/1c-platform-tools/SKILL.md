---
name: 1c-platform-tools
description: "Операции с платформой 1С в этом проекте — командами расширения 1C: Platform Tools. Используй, когда пользователь просит загрузить или выгрузить конфигурацию, запустить Конфигуратор или Предприятие, установить зависимости, выполнить операцию с платформой 1С. Опубликованные команды выполняй сам. Мастера, которые открывают окно, не вызывай."
---

# Команды 1C: Platform Tools для агента

Для названной команды проверь доступность и схему, затем вызови её по имени в пределах запроса. Для выбора по задаче используй таблицы ниже.

Перед ответом сверь план или отчёт с запросом. Если неясно, как подтвердить результат, дополни только этот шаг. Сохрани верные действия, их порядок и ограничения. Не расширяй область работ и не заменяй действие описанием ожидаемого результата.

Команду с заполненной колонкой MCP выполняй сам, кроме тех, что ниже помечены «не вызывай»: у них окно, отказ при `wait: true` или нет параметра, без которого команда бессмысленна. `projectPath` передавай, только если пользователь назвал проект: без него вызов идёт в текущий и текущий не меняет. Исходники конфигурации и расширений расширение находит само.

Для `cf_loadByList` и `cfe_loadByList` проверь проект и содержимое `.1cpt/objlist.txt`. Восстановление заменяет содержимое ИБ. Покажи пользователю файл `dtFile` и целевую базу `ibConnection`, получи согласие на замену. Только после этого вызови `infobase_restoreDt` с `confirmRestore: true` и `wait: true`. Заимствование объекта и выбор сервисов публикации оставь пользователю. Задачи по имени пользователь запускает через `1c-platform-tools.tasks.run` или `1c-platform-tools.tasks.runOscript` в палитре.

Колонка «нет» — инструмента нет. Такую команду через канал агента не вызывай и имя инструмента не собирай. Подробности по доменам — в навыках `1c-platform-tools-*`. Полный список имён MCP и колонка `wait: true` — в навыке `1c-platform-tools-mcp`.

Вызовы MCP идут в окно VS Code или Cursor, из которого запущен агент. Отказы `WORKSPACE_MISMATCH`, `WINDOW_NOT_FOUND` и другие коды окна разобраны в навыке `1c-platform-tools-mcp`, раздел «Окно агента».

## Подготовка базы и тесты

При развёртывании, обновлении или продолжении после сбоя открой [порядок работы с ИБ](../1c-platform-tools-infobase/SKILL.md). Там описаны создание, загрузка, применение к БД, обработчики обновления и первичная подготовка данных. Выбери первый невыполненный шаг по состоянию ИБ. `run_enterprise` только открывает окно. Платформу, 1cv8 и ibcmd из терминала не запускай.

Проверь `projectKind` в `env_status`. Для designer и edt доступны операции с исходниками. Для onec без исходников конфигурации пропусти их загрузку и сборку. Проект onescript не требует подготовки ИБ.

Для повторного теста на готовой базе проверь целевую ИБ и запусти только нужный набор. Если нужно подготовить тесты, после применения конфигурации и расширений решения выполни необходимые шаги.

1. Недостающие или изменённые тестовые расширения из каталога тестов загрузи через `test_loadExts` с `extensions`.
2. Если есть исходники внешних файлов, для сборки используй `epf_compileProc`, `epf_compileReport`, `test_compileEpf`. Поддерживаются 1C:Конфигуратор и 1C:EDT.
3. До тестов заверши требуемое обновление данных и проектную подготовку ИБ.
4. Выбери нужные тесты и проверь их имена и результаты в свежем отчёте. В runner 3 `test_xunit` может запустить только smoke из ADD. Для своей EPF выбери обработку в панели тестирования. Отборы для `test_vanessa`, `test_yaxunit` и `test_onescript` описаны в [навыке тестирования](../1c-platform-tools-test/SKILL.md).

`syntaxCheck_run` проверяет конфигурацию и расширения в ИБ. Сверь, какие изменения туда попали. Для 1C:EDT на vanessa-runner 3 команда `test_validateEdt` возвращает результат. На выгрузке 1C:Конфигуратор и на runner 2 она отказывает. `edt_validate` показывает диагностику в Problems и TSV.

Список цепочек приходит в `env_status`, поле `pipelines`. До `pipelines_run` проверь реальные шаги, ветки ошибок, профиль и окружение в `.1cpt/pipelines.json`. Не запускай всю цепочку ради одного шага.

## Проекты окна

Проект определяет `packagedef`. `project_list` с `wait: true` возвращает пути, вид (`designer`, `edt`, `onec`, `onescript`) и текущий проект. При совпадении имён уточни путь. Для смены проекта окна вызови `project_select` с `root` и проверь выбор через `project_list`. Обе команды без `projectPath`. Для разовой операции передай `projectPath` самой команде, если она его поддерживает.

`project_init` и `deps_initPackagedef` создают `packagedef` в каталоге из обязательного `projectPath`. Пустой каталог получает описание проекта 1С, каталог со скриптами `.os` или каталогами классов и модулей получает описание пакета OneScript. Существующий файл не перезаписывается. Для Execute Command можно передать каталог в `root`.

Новый проект становится текущим. Вложенный каталог без своей конфигурации остаётся частью родительского проекта. Если команда сообщила об этом, перед загрузкой сверь указанный в ответе проект с целевым.

| Задача | Command ID | MCP |
|---|---|---|
| Список проектов | `1c-platform-tools.project.list` | `project_list` |
| Выбрать проект | `1c-platform-tools.project.select` | `project_select` |
| Создать packagedef | `1c-platform-tools.project.initialize` | `project_init` |
| Показать панель свойств | `1c-platform-tools.properties.show` | `properties_show` |

## Информационные базы

| Задача | Command ID | MCP |
|---|---|---|
| Создать пустую ИБ | `1c-platform-tools.infobase.create` | `infobase_create` |
| Инициализировать конфигурацию из исходного кода | `1c-platform-tools.infobase.initFromSrc` | `infobase_initFromSrc` |
| Обновить конфигурацию базы | `1c-platform-tools.infobase.updateDb` | `infobase_updateDb` |
| Выполнить обработчики обновления | `1c-platform-tools.infobase.runUpdateHandlers` | `infobase_runUpdateHandlers` |
| Инициализировать данные | `1c-platform-tools.infobase.initialize` | `infobase_init` |
| Выгрузить в dt | `1c-platform-tools.infobase.dumpDt` | `infobase_dumpDt` |
| Восстановить из DT | `1c-platform-tools.infobase.restoreDt` | `infobase_restoreDt` |
| Запретить внешние ресурсы | `1c-platform-tools.infobase.blockExternalResources` | `infobase_blockExtRes` |

## Конфигурация

| Задача | Command ID | MCP |
|---|---|---|
| Загрузить из исходного кода | `1c-platform-tools.cf.load` | `cf_load` |
| Загрузить изменения | `1c-platform-tools.cf.loadIncrement` | `cf_loadInc` |
| Загрузить из objlist.txt | `1c-platform-tools.cf.loadByList` | `cf_loadByList` |
| Загрузить из 1Cv8.cf | `1c-platform-tools.cf.loadFile` | `cf_loadFile` |
| Выгрузить в исходный код | `1c-platform-tools.cf.dump` | `cf_dump` |
| Выгрузить изменения | `1c-platform-tools.cf.dumpIncrement` | `cf_dumpInc` |
| Выгрузить в 1Cv8.cf | `1c-platform-tools.cf.unload` | `cf_unload` |
| Собрать 1Cv8.cf | `1c-platform-tools.cf.compile` | `cf_compile` |
| Разобрать 1Cv8.cf | `1c-platform-tools.cf.decompile` | `cf_decompile` |
| Конвертировать исходный код | `1c-platform-tools.cf.convert` | `cf_convert` |
| Выгрузить поставку | `1c-platform-tools.cf.makeDist` | `cf_makeDist` |

Для загрузки изменений проекта 1C:EDT нужен vanessa-runner 3 или новее. В 3.x загрузка изменений идёт по индексу. Для полной загрузки используй `cf_load`.

## Расширения

Тестовые расширения лежат в каталоге из настройки `1c-platform-tools.test.directoryName`.

| Задача | Command ID | MCP |
|---|---|---|
| Инициализировать каталоги из базы | `1c-platform-tools.cfe.initializeFromIb` | `cfe_initFromIb` |
| Загрузить из исходного кода | `1c-platform-tools.cfe.load` | `cfe_load` |
| Загрузить изменения | `1c-platform-tools.cfe.loadIncrement` | `cfe_loadInc` |
| Загрузить из objlist.txt | `1c-platform-tools.cfe.loadByList` | `cfe_loadByList` |
| Загрузить из *.cfe | `1c-platform-tools.cfe.loadFile` | `cfe_loadFile` |
| Выгрузить в исходный код | `1c-platform-tools.cfe.dump` | `cfe_dump` |
| Выгрузить изменения | `1c-platform-tools.cfe.dumpIncrement` | `cfe_dumpInc` |
| Выгрузить в *.cfe | `1c-platform-tools.cfe.unload` | `cfe_unload` |
| Собрать *.cfe | `1c-platform-tools.cfe.compile` | `cfe_compile` |
| Разобрать *.cfe | `1c-platform-tools.cfe.decompile` | `cfe_decompile` |
| Конвертировать исходный код | `1c-platform-tools.cfe.convert` | `cfe_convert` |
| Обновить расширения в базе | `1c-platform-tools.cfe.updateDb` | `cfe_updateDb` |
| Добавить объект в расширение | `1c-platform-tools.cfe.borrowObject` | нет |
| Загрузить тестовые расширения | `1c-platform-tools.test.loadExtensions` | `test_loadExts` |
| Выгрузить тестовые расширения | `1c-platform-tools.test.dumpExtensions` | `test_dumpExts` |
| Собрать тестовые расширения | `1c-platform-tools.test.compileExtensions` | `test_compileExts` |
| Разобрать тестовые расширения | `1c-platform-tools.test.decompileExtensions` | `test_decompileExts` |
| Добавить YAxUnit | `1c-platform-tools.test.addYaxunit` | `test_addYaxunit` |
| Добавить MCP Vanessa Automation | `1c-platform-tools.test.addVanessaMcp` | `test_addVanessaMcp` |

## Внешние обработки и отчёты

| Задача | Command ID | MCP |
|---|---|---|
| Собрать обработки | `1c-platform-tools.epf.compileProcessor` | `epf_compileProc` |
| Разобрать обработки | `1c-platform-tools.epf.decompileProcessor` | `epf_decompileProc` |
| Собрать отчёты | `1c-platform-tools.epf.compileReport` | `epf_compileReport` |
| Разобрать отчёты | `1c-platform-tools.epf.decompileReport` | `epf_decompileReport` |
| Удалить кэш | `1c-platform-tools.epf.clearCache` | `epf_clearCache` |
| Запустить обработку в Предприятии | `1c-platform-tools.epf.run` | `epf_run` |
| Добавить регистрацию БСП | `1c-platform-tools.epf.addBspRegistration` | `epf_addBspRegistration` |

Перед очисткой [проверь, какие файлы можно удалить](../1c-platform-tools-external/SKILL.md#очистка).

## Поддержка, поставка и версия

В MCP из поддержки есть только `cf_makeDist`. Остальное — мастера для человека.

| Задача | Command ID | MCP |
|---|---|---|
| Загрузить из cf/cfu | `1c-platform-tools.support.updateCfg` | нет |
| Снять с поддержки | `1c-platform-tools.support.disableCfgSupport` | нет |
| Файл описания шаблона | `1c-platform-tools.support.createDeliveryDescriptionFile` | нет |
| Файлы поставки и обновления | `1c-platform-tools.support.createDistributionFiles` | нет |
| Комплект поставки | `1c-platform-tools.support.createDistributivePackage` | нет |
| Файл списка шаблонов | `1c-platform-tools.support.createTemplateListFile` | нет |
| Версия конфигурации | `1c-platform-tools.cf.setVersion` | нет |
| Версия расширения | `1c-platform-tools.cfe.setVersion` | нет |
| Версия обработки | `1c-platform-tools.epf.setVersionProcessor` | нет |
| Версия отчёта | `1c-platform-tools.epf.setVersionReport` | нет |

Перед сменой версии обработки или отчёта [проверь поддержку способа регистрации и выбор объекта](../1c-platform-tools-setversion/SKILL.md).

## Зависимости

| Задача | Command ID | MCP |
|---|---|---|
| Создать packagedef | `1c-platform-tools.dependencies.initializePackagedef` | `deps_initPackagedef` |
| Создать каталоги проекта | `1c-platform-tools.dependencies.initializeProjectStructure` | `deps_initProjStruct` |
| Установить OneScript | `1c-platform-tools.dependencies.installOscript` | `deps_installOscript` |
| Обновить пакетный менеджер | `1c-platform-tools.dependencies.updateOpm` | `deps_updateOpm` |
| Установить зависимости | `1c-platform-tools.dependencies.install` | `deps_install` |
| Проверить версии зависимостей | `1c-platform-tools.dependencies.check` | `deps_check` |
| Диагностика зависимостей | `1c-platform-tools.dependencies.doctor` | `deps_doctor` |
| Обновить версии | `1c-platform-tools.dependencies.upgrade` | `deps_upgrade` |
| Удалить зависимости | `1c-platform-tools.dependencies.remove` | `deps_remove` |
| Настроить Git | `1c-platform-tools.dependencies.setupGit` | нет |
| Собрать пакет OneScript | `1c-platform-tools.package.build` | `package_build` |
| Установить собранный пакет | `1c-platform-tools.package.install` | `package_install` |
| Опубликовать пакет | `1c-platform-tools.package.push` | `package_push` |

`deps_initProjStruct` у проекта OneScript создаёт каталоги `src/Классы`, `src/Модули`, `tests` и `tests/oscript.cfg`. Программу он не создаёт: файл `src/main.os` и строка `.ИсполняемыйФайл` добавляются отдельно. У проекта 1С — каталоги шаблона и README. Существующие файлы не перезаписываются. Класс клади в `src/Классы`, модуль в `src/Модули`: объявление в `packagedef` дописывает инициализация каталогов. Исход в ответ не входит.

Для проверки версий используй `deps_check` с `wait: true`, для диагностики `deps_doctor`. Отказ проверки не доказывает отсутствие пакета. Не меняй `packagedef` и окружение при диагностике.

При подготовке проекта `deps_install` ставит объявленные пакеты. `deps_installOscript` нужен для установки самого OneScript. Дождись завершения в терминале и повтори проверку. Без MCP доступен `opm install`. `deps_upgrade` меняет версии в манифесте отдельным действием. Ограничения depos смотри в `1c-platform-tools-dependencies`.

Движок OneScript у каждого проекта свой: `components.path.oscript`; установка OVM, выбранная для проекта; движок машины (текущая установка OVM, иначе `oscript` из PATH), если он не ниже `ВерсияСреды` в `packagedef`; иначе установка по `ВерсияСреды`. Если подходящей установки нет, остаётся движок машины, и opm откажется ставить пакет: скажи человеку, что нужна версия не ниже `ВерсияСреды`. Версию проекта выбирает человек в палитре; `deps_installOscript` ставит версию рядом с остальными, а машину переключает только первая установка, когда `current` OVM ещё нет. Движок по пути агент задаёт настройкой `components.path.oscript`.

`package_build` собирает `<Имя>-<Версия>.ospx` в `build/out/ospx`. Перед установкой через `package_install` или публикацией через `package_push` проверь автоматически выбранный архив. Обе команды берут файл версии из `packagedef`, иначе самый новый. При несовпадении остановись. Перед публикацией сверь канал и сервер opm.

## Запуск, сервер, отладка

| Задача | Command ID | MCP |
|---|---|---|
| Обновить изменённое | `1c-platform-tools.tools.updateChanged` | только в VS Code, без MCP |
| Переключить автообновление | `1c-platform-tools.tools.toggleAutoUpdate` | только в VS Code, без MCP |
| Предприятие | `1c-platform-tools.run.enterprise` | `run_enterprise` |
| Конфигуратор | `1c-platform-tools.run.designer` | `run_designer` |
| EDT | `1c-platform-tools.run.edt` | `run_edt` |
| Запустить автономный сервер | `1c-platform-tools.server.start` | `server_start` |
| Остановить автономный сервер | `1c-platform-tools.server.stop` | `server_stop` |
| Перезапустить автономный сервер | `1c-platform-tools.server.restart` | `server_restart` |
| Отладка автономного сервера | `1c-platform-tools.server.debug` | `server_debug` |
| Журнал автономного сервера | `1c-platform-tools.server.showLogs` | `server_showLogs` |
| Конфиг публикации | `1c-platform-tools.server.openConfig` | `server_openConfig` |
| Открыть публикацию в браузере | `1c-platform-tools.server.openInBrowser` | `server_openInBrowser` возвращает отказ |
| Выбрать публикуемые сервисы | `1c-platform-tools.server.selectServices` | `server_selectServices` возвращает отказ |
| Начать замер | `1c-platform-tools.debug.measure.start` | `debug_measure_start` |
| Закончить замер | `1c-platform-tools.debug.measure.stop` | `debug_measure_stop` |
| Очистить замер | `1c-platform-tools.debug.measure.clear` | `debug_measure_clear` |
| Показать результаты замера | `1c-platform-tools.debug.measure.showResults` | `debug_measure_showResults` |
| Показать значение переменной | `1c-platform-tools.debug.showVariableInWindow` | `debug_showVariableInWindow` |

Точки останова, шаги и переменные дают инструменты сервера DebugMCP, порядок вызовов в навыке 1c-platform-tools-debug.

## Тестирование

| Задача | Command ID | MCP |
|---|---|---|
| xUnit | `1c-platform-tools.test.xunit` | `test_xunit` |
| Vanessa | `1c-platform-tools.test.vanessa` | `test_vanessa` |
| Открыть сеанс Vanessa Automation | `1c-platform-tools.test.vanessaSessionStart` | `test_vanessaSessionStart` |
| Выполнить фичу или сценарий в сеансе | `1c-platform-tools.test.vanessaSessionRun` | `test_vanessaSessionRun` |
| Состояние сеанса Vanessa Automation | `1c-platform-tools.test.vanessaSessionStatus` | `test_vanessaSessionStatus` |
| Остановить сценарии сеанса | `1c-platform-tools.test.vanessaSessionStop` | `test_vanessaSessionStop` |
| YAxUnit | `1c-platform-tools.test.yaxunit` | `test_yaxunit` |
| Повторить модуль или методы YAxUnit в сеансе | `1c-platform-tools.test.yaxunitSessionRun` | `test_yaxunitSessionRun` |
| OneScript тесты | `1c-platform-tools.test.onescript` | `test_onescript` |
| Мутационное тестирование | `1c-platform-tools.test.mutatos` | `test_mutatos` |
| Синтаксический контроль | `1c-platform-tools.syntaxCheck.run` | `syntaxCheck_run` |
| Обновить Problems | `1c-platform-tools.syntaxCheck.refresh` | `syntaxCheck_refresh` |
| Очистить Problems | `1c-platform-tools.syntaxCheck.clear` | `syntaxCheck_clear` |
| Allure | `1c-platform-tools.test.allure` | `test_allure` |
| Включить фреймворки | `1c-platform-tools.test.configure` | `test_configure` |
| Собрать unit-тесты | `1c-platform-tools.test.compileEpf` | `test_compileEpf` |
| Разобрать unit-тесты | `1c-platform-tools.test.decompileEpf` | `test_decompileEpf` |
| Проверить проект EDT | `1c-platform-tools.test.validateEdt` | `test_validateEdt` |
| Открыть отчёт мутаций в браузере | `1c-platform-tools.test.mutatosReport` | нет |

## EDT

| Задача | Command ID | MCP |
|---|---|---|
| Импорт в EDT | `1c-platform-tools.edt.import` | `edt_import` с именем проекта в `projectName` |
| Выгрузка EDT в XML | `1c-platform-tools.edt.export` | `edt_export` |
| Проверка EDT | `1c-platform-tools.edt.validate` | `edt_validate` |
| Форматировать модули | `1c-platform-tools.edt.formatModules` | `edt_formatModules` |
| Сортировать объекты | `1c-platform-tools.edt.sortProject` | `edt_sortProj` |
| Сведения о проекте EDT | `1c-platform-tools.edt.projectInfo` | `edt_projectInfo` |

Java для 1cedtcli: путь к java.exe в настройке 1c-platform-tools.edt.java. Пустое поле оставляет Java из установки EDT.

## Сеансы

| Задача | Command ID | MCP |
|---|---|---|
| Запретить начало сеансов | `1c-platform-tools.session.lock` | `session_lock` |
| Разрешить начало сеансов | `1c-platform-tools.session.unlock` | `session_unlock` |
| Запретить регламентные задания | `1c-platform-tools.session.lockJobs` | `session_lockJobs` |
| Разрешить регламентные задания | `1c-platform-tools.session.unlockJobs` | `session_unlockJobs` |
| Завершить сеансы | `1c-platform-tools.session.kill` | `session_kill` |
| Проверить, что сеансов нет | `1c-platform-tools.session.checkClosed` | `session_checkClosed` |
| Показать сеансы | `1c-platform-tools.session.list` | `session_list` |

При выборочном завершении сеансов сверь фильтр в навыке `1c-platform-tools-session`. Если новые входы должны оставаться открытыми, укажи `keepSessionsUnlocked: true`. В runner 3 режим `OFF` убирает отбор.

## OData и пайплайны

| Задача | Command ID | MCP |
|---|---|---|
| Запрос OData | `1c-platform-tools.odata.query` | `odata_query` |
| Состав OData | `1c-platform-tools.odata.setup` | `odata_setup` |

До вызова сверь фактическую публикацию с целевой ИБ. Для внешнего `url` разрешён только GET. При PATCH на ibsrv исключи `select` и `$select` в адресе. Условия изменения состава и проверки полей смотри в `1c-platform-tools-odata`.
| Запустить пайплайн | `1c-platform-tools.pipelines.run` | `pipelines_run` |

## Окружение, задачи, служебные файлы

| Задача | Command ID | MCP |
|---|---|---|
| Состояние окружения | `1c-platform-tools.env.status` | `env_status` |
| Выбрать профиль | `1c-platform-tools.env.selectProfile` | `env_selectProfile` |
| Выбрать окружение | `1c-platform-tools.env.selectEnvironment` | `env_selectEnvironment` |
| Сбросить временные параметры | `1c-platform-tools.env.clearOverrides` | `env_clearOverrides` |
| Определить версию vanessa-runner | `1c-platform-tools.env.refreshVersion` | `env_refreshVersion` |
| Открыть env.json | `1c-platform-tools.env.editSettingsFile` | `env_editSettingsFile` |
| Редактор профиля | `1c-platform-tools.env.openProfileEditor` | `env_openProfileEditor` |
| Создать профиль | `1c-platform-tools.env.createProfile` | нет |
| Временные параметры окном | `1c-platform-tools.env.setOverrides` | нет |
| Открыть launch.json | `1c-platform-tools.launch.editConfigurations` | нет |
| Открыть tasks.json | `1c-platform-tools.tasks.edit` | `tasks_edit` |
| Обновить дерево задач | `1c-platform-tools.tasks.view` | `tasks_view` |
| Запустить задачу | `1c-platform-tools.tasks.run` | нет |
| Запустить задачу OneScript | `1c-platform-tools.tasks.runOscript` | нет |
| Базовый набор служебных файлов | `1c-platform-tools.serviceFiles.createRecommendedSet` | `serviceFiles_createRecommendedSet` |
| Создать .gitignore | `1c-platform-tools.serviceFiles.createGitignore` | `serviceFiles_createGitignore` |
| Создать .gitattributes | `1c-platform-tools.serviceFiles.createGitattributes` | `serviceFiles_createGitattributes` |
| Создать env.json | `1c-platform-tools.serviceFiles.createEnvJson` | `serviceFiles_createEnvJson` |
| Меню служебных файлов | `1c-platform-tools.serviceFiles.create` | нет |

## Схема компоновки данных

Сначала проверь `inputSchema` инструмента. Если нужного поля нет, сервер может отбросить аргумент. Остановись до записи и назови недостающие поля. С совместимым сервером прочитай схему, после изменения перечитай и проверь её. Параметры приведены в `1c-platform-tools-mcp`.

| Задача | Command ID | MCP |
|---|---|---|
| Прочитать модель схемы | `1c-platform-tools.dcs.read` | `dcs_read` |
| Применить правку схемы | `1c-platform-tools.dcs.apply` | `dcs_apply` |
| Проверить схему | `1c-platform-tools.dcs.validate` | `dcs_validate` |
| Словарь типов значений схемы | `1c-platform-tools.dcs.typeDictionary` | `dcs_typeDictionary` |
| Разобрать, собрать или записать запрос набора схемы | `1c-platform-tools.dcs.query` | `dcs_query` |
| Добавить макет со схемой компоновки | `1c-platform-tools.dcs.templateAdd` | `dcs_templateAdd` |
| Удалить макет со схемой компоновки | `1c-platform-tools.dcs.templateRemove` | `dcs_templateRemove` |

## Метаданные и справка

Команды метаданных, ER-диаграммы и справки в MCP не публикуются. В том числе `1c-platform-tools.metadata.showReadErrors` (журнал ошибок чтения состава), `1c-platform-tools.metadata.getProjectTree`, `1c-platform-tools.metadata.er.openCanvas`, `1c-platform-tools.metadata.er.openForObject`, `1c-platform-tools.help.copyEnvironmentSummary`. Имя инструмента для них не собирай. Состояние окружения запуска читает `env_status`.

## Дополнительные навыки

| Задача | Command ID | MCP |
|---|---|---|
| Установить навыки 1Cpt | `1c-platform-tools.skills.add1cpt` | нет |
| Установить навык «Стандарты разработки 1С» | `1c-platform-tools.skills.addDevRules` | нет |
| Установить навыки конвертации данных 1С | `1c-platform-tools.skills.addDataConversion` | нет |

Для установки попроси пользователя выбрать проект в панели «1С: Служебные файлы» и нажать нужный набор в разделе «Навыки и AI». Если у набора уже есть галочка, попроси нажать «Пересоздать» рядом с ним. При каждой установке пользователь выбирает агента. Набор устанавливается целиком вместе с правилами. Не перезаписывай файлы навыков вручную.

Навык 1c-platform-tools отвечает за загрузку и выгрузку, сборку EPF/ERF и запуск. Свойства объектов меняй в панели свойств расширения, XML метаданных руками не правь. Для работы с формами, ролями и XML используй навыки вроде epf-build и cf-edit из набора «Навыки разработчика 1С» ([cc-1c-skills](https://github.com/Nikolay-Shirokov/cc-1c-skills)). Набор устанавливается целиком.

Диагностики, ссылки, иерархию вызовов и справку по типам и глобальному контексту платформы дают инструменты MCP-сервера bsl-language-server. Если их нет в наборе, попроси пользователя выполнить `1c-platform-tools.mcp.configureBslLanguageServer` (панель «1С: Служебные файлы», группа «Навыки и AI»): через канал агента команда не вызывается.

Доступные агенту команды выполняй сам. Для ручных операций укажи команду и требуемый выбор в окне. Не запускай 1cv8 и bat-файлы вручную.
