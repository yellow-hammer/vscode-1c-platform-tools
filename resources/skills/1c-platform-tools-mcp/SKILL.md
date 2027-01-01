---
name: 1c-platform-tools-mcp
description: Инструменты MCP сервера mcp-1c-platform-tools. Используй, когда нужно вызвать операцию 1С через MCP. Сверяй имена и параметры с доступной схемой.
---

# MCP: инструменты mcp-1c-platform-tools

Если пользователь назвал инструмент, сверь его схему и вызови по имени в рамках запроса. Для выбора по задаче используй таблицы ниже.

Состав зависит от окна и версии сервера. Сверяй точное имя и `inputSchema` в `tools/list`, включая обязательные поля. Не выводи имя из command id. Лишнее поле может исчезнуть до передачи в расширение. При отсутствии нужного параметра укажи ограничение до вызова.

Установка навыков через MCP недоступна. Попроси пользователя выбрать проект в панели «1С: Служебные файлы». В разделе «Навыки и AI» ему нужно нажать набор со значком «+» или кнопку «Пересоздать» у набора с галочкой.

## Проекты окна и projectPath

Проект — каталог с `packagedef`. В окне их может быть несколько.

| Инструмент | Параметры | Что делает |
|---|---|---|
| `project_list` | `wait` | Проекты окна: корень, имя, `kind` (`designer`, `edt`, `onec`, `onescript`), текущий проект и `candidates` без `packagedef`. `projectPath` нет |
| `project_select` | `root`, `wait` | Делает проект текущим, в том числе у пользователя. `root` — корень из `project_list`. `projectPath` нет |
| `project_init` | `projectPath`, `wait` | Создаёт `packagedef` в каталоге `projectPath`. Пустой каталог получает описание проекта 1С, каталог со скриптами `.os` или каталогами классов и модулей получает описание пакета OneScript. `projectPath` обязателен. Существующий `packagedef` не перезаписывается |

Новый проект становится текущим. Вложенный каталог без своей конфигурации остаётся частью родительского проекта. Если команда сообщила об этом, перед загрузкой сверь указанный в ответе проект с целевым.

Для `deps_initPackagedef` также обязателен `projectPath`. Для разовой операции передавай путь только при поддержке в схеме. Относительный путь считается от текущего проекта. Вызов без пути обычно использует текущий проект. При совпадении имён уточни корень. Явный `project_select` с `root` меняет выбор пользователя.

## Окно агента

Сервер выполняет вызовы в окне VS Code или Cursor, из которого запущен агент: в его проектах и текущем проекте. Проект другого окна окно отклоняет кодом `WORKSPACE_MISMATCH` и называет окно, где проект открыт. Скажи пользователю, что этот проект ведёт агент того окна, и вызов не повторяй.

Агенту вне окон окно выбирается по `projectPath`: передавай абсолютный путь проекта. Без него приходит `PROJECT_PATH_REQUIRED` со списком открытых окон и проектов.

| Код | Что делать |
|---|---|
| `WINDOW_NOT_FOUND` | Проект не открыт ни в одном окне. Открой его: `code <путь>` или `cursor <путь>`, дождись, пока окно загрузится, и повтори вызов |
| `WINDOW_AMBIGUOUS` | Папка открыта в нескольких окнах: попроси пользователя оставить одно |
| `WINDOW_CLOSED` | Окно, из которого запущен сервер, закрыто или перезагружено: нужен перезапуск MCP-сервера |
| `VERSION_MISMATCH` | Версии расширений не совпадают: попроси обновить 1C: Platform Tools и 1C: Platform Tools MCP |
| `WORKSPACE_NOT_TRUSTED` | Папка не доверенная. Команды не выполняй, в том числе в других окнах. Попроси подтвердить доверие папке |

`onec_platform_tools_status` остаётся в списке. Если кроме него инструментов 1С нет, окно ещё не открыто: вызови его, сервер повторит подключение и пришлёт новый список. Инструмент не пропадает.

## Параметр wait

`wait: true` по умолчанию. В ответе `success`, `exitCode`, `stdout`, `stderr`, при необходимости `artifact`, `artifacts`, `tests`, `errors`, `data`.

`wait: false` запускает команду без ожидания структурированного исхода.

Колонка «wait: true» в таблицах:

- **результат** — жди ответ и читай его;
- **без исхода** — ответ только подтверждает запуск, stdout операции нет;
- **отказ** означает, что операция не выполнена. Для ручного выбора в окне смена `wait` не даёт агенту недостающих параметров.
- **пустой** — обработчик ничего не возвращает. При `wait: true` канал отвечает, что wait не поддерживается, хотя действие уже могло выполниться. Вызывай с `wait: false` и не повторяй вызов из-за этой фразы.

При ошибке запуска не используй старый отчёт. Для тестов сверь `tests` (`total`, `passed`, `failed`, `errors`, `skipped`, `reportPath`, `failedTests`) со свежим отчётом и ожидаемыми именами. Успех вызова без подтверждения нужного теста не доказывает его прохождение. Для `syntaxCheck_run` проверь целевую ИБ. В `errors` приходят `filepath`, `metadataPath`, `severity` и `message` из отчёта этой проверки. Неуспех без `errors` не означает, что ошибок нет. Исправляй исходники только по поручению.

## Общие параметры

`settingsFile` и `ibConnection` есть у команд vanessa-runner. Их нет у `env_status`, `env_selectProfile`, `env_selectEnvironment`, `env_clearOverrides`, `env_refreshVersion`, `env_editSettingsFile`, `env_openProfileEditor`, `deps_initPackagedef`, `deps_initProjStruct`, `deps_install`, `deps_installOscript`, `deps_updateOpm`, `deps_remove`, `deps_check`, `deps_doctor`, `deps_upgrade`, `pipelines_run`, `project_list`, `project_select` и `project_init`. У `odata_query` есть `settingsFile` и нет `ibConnection`.

Каталоги исходников инструменты не принимают: конфигурацию, расширения и внешние файлы расширение находит в проекте само.

`settingsFile` выбирает профиль на один вызов без временных и локальных перекрытий активного профиля. Учитывается ссылка `$vrunnerFile` (v2) или `vrunner.serviceFile` (v3) выбранного файла. Явный `ibConnection` имеет приоритет и исключает подключение, пользователя и пароль из перекрытий. Замечания ищи в строках `[контекст]` stdout. Длинный вывод обрезается до хвоста.

Условия и параметры уточняй в таблицах команд. Если результат неясен, проверь последствия предыдущего вызова до повтора.

`outputName` — имя файла без расширения. Переменные: `${name}`, `${folder}`, `${version}`, `${gitBranch}`. Одно имя без переменных на несколько объектов команду не запускает.

## Конфигурация

В vanessa-runner 3 `cf_loadInc` и `cfe_loadInc` работают по индексу без `sha`. Для полной загрузки конфигурации используй `cf_load`. В 2.x для `cf_loadInc` с обновлением БД передай `sha` предыдущей загрузки либо пустую строку для полной загрузки. Без обновления БД загрузка в 2.x полная. Инкрементальная загрузка расширений и проектов 1C:EDT требует runner 3. При выгрузке изменений с версии 3.2.0 проверь `--sync` и каталог назначения.

| Инструмент | Command ID | wait: true | Параметры |
|---|---|---|---|
| `cf_load` | `1c-platform-tools.cf.load` | результат | `updateDb` |
| `cf_loadInc` | `1c-platform-tools.cf.loadIncrement` | результат | `sha`, `updateDb` |
| `cf_loadFile` | `1c-platform-tools.cf.loadFile` | результат | `updateDb` |
| `cf_loadByList` | `1c-platform-tools.cf.loadByList` | отказ | «Загрузка по objlist.txt требует подготовки списка в UI; wait: true недоступен» |
| `cf_dump` | `1c-platform-tools.cf.dump` | результат | |
| `cf_dumpInc` | `1c-platform-tools.cf.dumpIncrement` | результат | |
| `cf_unload` | `1c-platform-tools.cf.unload` | результат | `outputDirectory`, `outputName` |
| `cf_compile` | `1c-platform-tools.cf.compile` | результат | `outputDirectory`, `outputName` |
| `cf_decompile` | `1c-platform-tools.cf.decompile` | результат | |
| `cf_convert` | `1c-platform-tools.cf.convert` | результат | |
| `cf_makeDist` | `1c-platform-tools.cf.makeDist` | результат | `outputDirectory`, `outputName` |

`infobase_updateDb` обновляет конфигурацию базы отдельно от загрузки. `updateDb: true` у `cf_load`, `cf_loadInc` и `cf_loadFile` делает это тем же запуском. Без параметра загрузка не обновляет базу, если в настройках проекта не задано иное.

При сборке и разборке CF или CFE в runner 3 проверь `temp-db` в секции конкретной операции и итоговое подключение. Если задана ИБ и временная база не выбрана, в указанную ИБ загружаются исходники или файл. Настройки сборки не распространяются на разборку.

## Расширения

`extensions` — имя каталога, путь от корня проекта или имя из метаданных. Явный список окно не открывает и сохранённый выбор не меняет. Без параметра сначала берётся непустая настройка (`1c-platform-tools.cfe.selected` у расширений решения, `1c-platform-tools.test.cfe.selected` у тестовых), иначе сохранённый выбор проекта, а если он пуст или уже не подходит составу — все расширения.

`cfe_initFromIb` создаёт каталоги расширений базы, которых нет в проекте. Без `extensions` список базы проходит тот же выбор: настройка `1c-platform-tools.cfe.selected`, затем сохранённый выбор, иначе все. В `extensions` имя расширения в базе.

| Инструмент | Command ID | wait: true | Параметры |
|---|---|---|---|
| `cfe_initFromIb` | `1c-platform-tools.cfe.initializeFromIb` | результат | `extensions` |
| `cfe_load` | `1c-platform-tools.cfe.load` | результат | `extensions`, `updateDb` |
| `cfe_loadInc` | `1c-platform-tools.cfe.loadIncrement` | результат | `extensions`, `updateDb` |
| `cfe_loadFile` | `1c-platform-tools.cfe.loadFile` | результат | `extensions` |
| `cfe_loadByList` | `1c-platform-tools.cfe.loadByList` | отказ | «Частичная загрузка расширений по objlist — несколько шагов; wait: true недоступен» |
| `cfe_dump` | `1c-platform-tools.cfe.dump` | результат | `extensions` |
| `cfe_dumpInc` | `1c-platform-tools.cfe.dumpIncrement` | результат | `extensions` |
| `cfe_unload` | `1c-platform-tools.cfe.unload` | результат | `extensions`, `outputDirectory`, `outputName` |
| `cfe_compile` | `1c-platform-tools.cfe.compile` | результат | `extensions`, `outputDirectory`, `outputName` |
| `cfe_decompile` | `1c-platform-tools.cfe.decompile` | результат | `extensions` |
| `cfe_convert` | `1c-platform-tools.cfe.convert` | результат | `extensions` |
| `cfe_updateDb` | `1c-platform-tools.cfe.updateDb` | результат | `extensions` |
| `cfe_borrowObject` | `1c-platform-tools.cfe.borrowObject` | пустой | нужен выделенный узел основной конфигурации, при нескольких подходящих расширениях выбор в окне. Через MCP не вызывай |

Тестовые расширения (каталог задаёт настройка `1c-platform-tools.test.directoryName`, отбор — `1c-platform-tools.test.cfe.selected`):

| Инструмент | Command ID | wait: true |
|---|---|---|
| `test_loadExts` | `1c-platform-tools.test.loadExtensions` | результат |
| `test_dumpExts` | `1c-platform-tools.test.dumpExtensions` | результат |
| `test_compileExts` | `1c-platform-tools.test.compileExtensions` | результат |
| `test_decompileExts` | `1c-platform-tools.test.decompileExtensions` | результат |
| `test_addYaxunit` | `1c-platform-tools.test.addYaxunit` | результат |
| `test_addVanessaMcp` | `1c-platform-tools.test.addVanessaMcp` | результат |

У четырёх команд с `Exts` в имени есть параметр `extensions`. У `test_addYaxunit` и `test_addVanessaMcp` его нет.

## Информационная база

Для развёртывания, обновления и продолжения после сбоя сверяй [порядок работы с ИБ](../1c-platform-tools-infobase/SKILL.md). `infobase_create` и `infobase_initFromSrc` могут удалить существующий каталог файловой ИБ при создании. Сверь путь и намерение заменить базу. Для применения уже загруженных изменений используй `infobase_updateDb` для основной конфигурации или `cfe_updateDb` с выбранными расширениями. `infobase_runUpdateHandlers` запускает обработчики обновления данных в Предприятии. `infobase_init` запускает Vanessa с профилем из `vrunner.path.initSettings` вместо переданного `settingsFile`.

| Инструмент | Command ID | wait: true |
|---|---|---|
| `infobase_create` | `1c-platform-tools.infobase.create` | результат |
| `infobase_initFromSrc` | `1c-platform-tools.infobase.initFromSrc` | результат |
| `infobase_updateDb` | `1c-platform-tools.infobase.updateDb` | результат |
| `infobase_runUpdateHandlers` | `1c-platform-tools.infobase.runUpdateHandlers` | результат |
| `infobase_init` | `1c-platform-tools.infobase.initialize` | результат |
| `infobase_dumpDt` | `1c-platform-tools.infobase.dumpDt` | результат |
| `infobase_restoreDt` | `1c-platform-tools.infobase.restoreDt` | отказ при обоих значениях `wait`. Восстановление заменяет содержимое ИБ, файл выбирает пользователь в окне |
| `infobase_blockExtRes` | `1c-platform-tools.infobase.blockExternalResources` | результат |

## Внешние обработки и отчёты

| Инструмент | Command ID | wait: true | Параметры |
|---|---|---|---|
| `epf_compileProc` | `1c-platform-tools.epf.compileProcessor` | результат | `outputDirectory`, `outputName` |
| `epf_decompileProc` | `1c-platform-tools.epf.decompileProcessor` | результат | |
| `epf_compileReport` | `1c-platform-tools.epf.compileReport` | результат | `outputDirectory`, `outputName` |
| `epf_decompileReport` | `1c-platform-tools.epf.decompileReport` | результат | |
| `epf_clearCache` | `1c-platform-tools.epf.clearCache` | отказ | С `wait: false` удаляет файл кэша, собранные файлы оставляет |
| `epf_run` | `1c-platform-tools.epf.run` | результат | `execute`, `command`; нужен хотя бы один |
| `epf_addBspRegistration` | `1c-platform-tools.epf.addBspRegistration` | пустой | спрашивает представление и пишет в выделенный объект; для агента не вызывай |

## Запуск, сервер, отладка

`run_designer` и `run_enterprise` возвращают, удалось ли стартовать; окно платформы остаётся у пользователя. `run_enterprise` принимает `execute` и `command`, как `epf_run`.

| Инструмент | Command ID | wait: true |
|---|---|---|
| `run_designer` | `1c-platform-tools.run.designer` | результат |
| `run_enterprise` | `1c-platform-tools.run.enterprise` | результат |
| `run_edt` | `1c-platform-tools.run.edt` | пустой |
| `server_start` | `1c-platform-tools.server.start` | без исхода |
| `server_stop` | `1c-platform-tools.server.stop` | без исхода |
| `server_restart` | `1c-platform-tools.server.restart` | без исхода |
| `server_debug` | `1c-platform-tools.server.debug` | нужен включённый `server.debug`, без исхода |
| `server_showLogs` | `1c-platform-tools.server.showLogs` | без исхода |
| `server_openConfig` | `1c-platform-tools.server.openConfig` | без исхода |
| `server_openInBrowser` | `1c-platform-tools.server.openInBrowser` | отказ, адрес доступен через `env_status` |
| `server_selectServices` | `1c-platform-tools.server.selectServices` | отказ, сервисы выбирает пользователь |
| `debug_measure_start` | `1c-platform-tools.debug.measure.start` | без исхода |
| `debug_measure_stop` | `1c-platform-tools.debug.measure.stop` | без исхода |
| `debug_measure_clear` | `1c-platform-tools.debug.measure.clear` | без исхода |
| `debug_measure_showResults` | `1c-platform-tools.debug.measure.showResults` | без исхода |
| `debug_showVariableInWindow` | `1c-platform-tools.debug.showVariableInWindow` | без исхода |

`debug_showVariableInWindow` открывает значение переменной текущего сеанса отладки. Замер относится к сеансу отладки 1С. Точек останова, шагов и переменных у этого сервера нет: их дают инструменты сервера DebugMCP, порядок вызовов в навыке 1c-platform-tools-debug. `server_selectServices` открывает окно выбора сервисов и параметров не принимает: состав публикации отмечает человек, агенту инструмент не вызывай.

## Зависимости

| Инструмент | Command ID | wait: true |
|---|---|---|
| `deps_initPackagedef` | `1c-platform-tools.dependencies.initializePackagedef` | результат |
| `deps_initProjStruct` | `1c-platform-tools.dependencies.initializeProjectStructure` | без исхода |
| `deps_install` | `1c-platform-tools.dependencies.install` | без исхода |
| `deps_installOscript` | `1c-platform-tools.dependencies.installOscript` | без исхода |
| `deps_updateOpm` | `1c-platform-tools.dependencies.updateOpm` | без исхода |
| `deps_remove` | `1c-platform-tools.dependencies.remove` | без исхода |
| `deps_check` | `1c-platform-tools.dependencies.check` | результат |
| `deps_doctor` | `1c-platform-tools.dependencies.doctor` | результат |
| `deps_upgrade` | `1c-platform-tools.dependencies.upgrade` | результат |
| `package_build` | `1c-platform-tools.package.build` | результат |
| `package_install` | `1c-platform-tools.package.install` | результат |
| `package_push` | `1c-platform-tools.package.push` | результат |

Для проверки версий вызови `deps_check`, при необходимости `deps_doctor`. Отказ или пустой ответ требуют сверки версий OneScript и depos. При диагностике сохрани манифест и окружение. `deps_upgrade` меняет манифест (`dependencyTarget` и необязательный `packageName`).

`deps_initPackagedef` совпадает с `project_init`. `deps_initProjStruct` создаёт структуру каталогов проекта. По задаче установки `deps_install` ставит объявленные пакеты, `deps_installOscript` устанавливает сам OneScript. Проверь итог в терминале и повтори `deps_check`.

`package_build` возвращает в `artifact` путь к собранному пакету. Для установки в движок проекта (`package_install`) и публикации (`package_push`) сверяй выбор заново. Обе команды ищут архив версии из `packagedef`, иначе берут самый новый. Если он не совпадает с запрошенным, остановись. Перед публикацией сверь канал и сервер opm, включая OPM_HUB_CHANNEL и OPM_HUB_MIRROR. Значение токена не выводи.

## Окружение и служебные файлы

`env_status` возвращает JSON: `activeProfileId`, `settingsFile`, `settingsFileExists`, `settingsFiles`, `settingsSchema`, `profiles`, `activeEnvironment`, `environment` (файлы и имена переменных без значений), `environments`, `launchProblem`, `overrides`, `localOverrides`, `gitBranch`, `effectiveIbConnection`, `vrunnerVersion`, `odata`, `projectKind` (`designer`, `edt`, `onec`, `onescript`), `pipelines` (`id`, `name`, `description`). Пароль замаскирован. Перед операцией, которая зависит от окружения, смотри этот ответ.

| Инструмент | Command ID | wait: true |
|---|---|---|
| `env_status` | `1c-platform-tools.env.status` | результат |
| `env_selectProfile` | `1c-platform-tools.env.selectProfile` | результат |
| `env_selectEnvironment` | `1c-platform-tools.env.selectEnvironment` | результат |
| `env_clearOverrides` | `1c-platform-tools.env.clearOverrides` | результат |
| `env_refreshVersion` | `1c-platform-tools.env.refreshVersion` | результат |
| `env_editSettingsFile` | `1c-platform-tools.env.editSettingsFile` | пустой |
| `env_openProfileEditor` | `1c-platform-tools.env.openProfileEditor` | пустой |
| `serviceFiles_createRecommendedSet` | `1c-platform-tools.serviceFiles.createRecommendedSet` | список созданных файлов |
| `serviceFiles_createGitignore` | `1c-platform-tools.serviceFiles.createGitignore` | пустой |
| `serviceFiles_createGitattributes` | `1c-platform-tools.serviceFiles.createGitattributes` | пустой |
| `serviceFiles_createEnvJson` | `1c-platform-tools.serviceFiles.createEnvJson` | пустой |

Для смены активного профиля вызови `env_selectProfile` с `profile` (id, имя файла или подпись). Без параметра получишь ошибку со списком доступных профилей. Для одного запуска найди файл в `profiles` и передай `settingsFile` рабочей команде либо `profile` в `pipelines_run`. Проверь переопределения шагов.

`env_selectEnvironment`: параметр `environment` — имя окружения (`ci`) или файла (`.env.ci`), пустая строка — «По умолчанию», только общие `.env` и `.env.local`. Без `environment` вызов возвращает ошибку и список доступных имён.

## Тестирование

| Инструмент | Command ID | wait: true |
|---|---|---|
| `test_xunit` | `1c-platform-tools.test.xunit` | результат |
| `test_vanessa` | `1c-platform-tools.test.vanessa` | результат |
| `test_vanessaSessionStart` | `1c-platform-tools.test.vanessaSessionStart` | результат |
| `test_vanessaSessionRun` | `1c-platform-tools.test.vanessaSessionRun` | результат |
| `test_vanessaSessionStatus` | `1c-platform-tools.test.vanessaSessionStatus` | результат |
| `test_vanessaSessionStop` | `1c-platform-tools.test.vanessaSessionStop` | результат |
| `test_yaxunit` | `1c-platform-tools.test.yaxunit` | результат |
| `test_yaxunitSessionRun` | `1c-platform-tools.test.yaxunitSessionRun` | результат |
| `test_onescript` | `1c-platform-tools.test.onescript` | результат |
| `test_mutatos` | `1c-platform-tools.test.mutatos` | результат |
| `syntaxCheck_run` | `1c-platform-tools.syntaxCheck.run` | результат |
| `syntaxCheck_refresh` | `1c-platform-tools.syntaxCheck.refresh` | без исхода |
| `syntaxCheck_clear` | `1c-platform-tools.syntaxCheck.clear` | без исхода |
| `test_allure` | `1c-platform-tools.test.allure` | отказ |
| `test_configure` | `1c-platform-tools.test.configure` | результат |
| `test_compileEpf` | `1c-platform-tools.test.compileEpf` | результат |
| `test_decompileEpf` | `1c-platform-tools.test.decompileEpf` | результат |
| `test_validateEdt` | `1c-platform-tools.test.validateEdt` | результат |

`test_yaxunitSessionRun` принимает `modulePath` до `Module.bsl` и необязательный массив имён процедур `methods`. В `data.source` значение `infobase` означает код из ИБ. Повторный вызов для того же проекта, профиля и окружения выполняет сохранённый модуль (`module`). Для проверки правок нужен результат `module`.

Для открытого сеанса Vanessa сначала проверь `test_vanessaSessionStatus`, проект, профиль и занятость. В `test_vanessaSessionRun` передай `featurePath` и точное имя `scenario`. Для всего файла опусти `scenario`. При `wait: false` сохрани `runId` из `data`. В статусе сверь `results.runId`, `scenarioName`, `isComplete` и `status`. В `test_vanessaSessionStop` передавай тот же `runId`. При отказе не повторяй без него.

`test_xunit` не принимает `testsPath`. В 3.x 1CPT подставляет дымовые тесты ADD, для собственной EPF используй выбор обработки в панели. `test_yaxunit` использует профиль runner, `test_onescript` запускает каталог. Отбор и критерии результата смотри в `1c-platform-tools-test`.

При отладке VA запускай сценарий с wait: false и сохрани runId. Если после долгого останова VA не нашла окно, сверь шаг через `test_vanessaSessionStatus` с этим runId и проверь ВыполнениеСценариев.МаксимальноеВремяВыполненияДействия в параметрах VA. По умолчанию клиенту даётся 600 секунд на действие. Без просьбы пользователя лимит не меняй.

`test_allure` при `wait: true` отвечает «Allure-отчёт открывается в браузере; wait: true недоступен» и отчёт не строит. Вызов с `wait: false` строит отчёт и открывает его в браузере.

`test_configure`: `frameworks` — `vanessa`, `xunit`, `yaxunit`, `onescript`, `onebdd`. Перечисленные включаются, остальные выключаются. Без `frameworks` агентный вызов возвращает ошибку.

`test_validateEdt` — проверка проекта EDT через vanessa-runner 3.x, с результатом. Команда `edt_validate` — другая.

## EDT

Импорт принимает выгрузку конфигуратора, остальные команды работают с проектом EDT. Для проверки с результатом используй `test_validateEdt`.

| Инструмент | Command ID | wait: true |
|---|---|---|
| `edt_import` | `1c-platform-tools.edt.import` | итог импорта, имя проекта в `projectName` |
| `edt_export` | `1c-platform-tools.edt.export` | пустой |
| `edt_validate` | `1c-platform-tools.edt.validate` | пустой |
| `edt_formatModules` | `1c-platform-tools.edt.formatModules` | пустой |
| `edt_sortProj` | `1c-platform-tools.edt.sortProject` | пустой |
| `edt_projectInfo` | `1c-platform-tools.edt.projectInfo` | пустой |

## Сеансы

Сверь подключение к кластеру и ИБ в профиле. Указаны параметры, которые реально применяет команда. Блокировки заданий и входа независимы.

| Инструмент | Command ID | Дополнительно |
|---|---|---|
| `session_lock` | `1c-platform-tools.session.lock` | `lockMessage`, `accessCode`, в 2.x также `lockStart` и `lockEnd` |
| `session_unlock` | `1c-platform-tools.session.unlock` | `accessCode` |
| `session_lockJobs` | `1c-platform-tools.session.lockJobs` | |
| `session_unlockJobs` | `1c-platform-tools.session.unlockJobs` | |
| `session_kill` | `1c-platform-tools.session.kill` | `sessionFilter`, `sessionFilterMode`, `keepSessionsUnlocked`, `sessionRetry`, `sessionTimeout` |
| `session_checkClosed` | `1c-platform-tools.session.checkClosed` | `sessionFilter`, `sessionFilterMode`, `sessionTimeout` |
| `session_list` | `1c-platform-tools.session.list` | `sessionFilter`, `sessionFilterMode`, `sessionConnections`; только vanessa-runner 3.x |

`wait: true` возвращает результат. При выборочном завершении в 3.x сначала сверь `session_list` с тем же отбором. `ONLY` оставляет подходящие сеансы, `EXCEPT` исключает их. При `OFF` пропадает весь фильтр, пустые значения условий отбрасываются. При потере условия не вызывай `session_kill`. В 3.x условия по имени и приложению соединяются через ИЛИ. Чтобы завершить сеансы без блокировки новых входов во всю ИБ, передай `keepSessionsUnlocked: true`. Режимы `DEFAULT` и `ALL` относятся к 2.x, `sessionRetry` и `sessionTimeout` к 3.x.

## Пайплайны, задачи, панель свойств

| Инструмент | Command ID | wait: true |
|---|---|---|
| `pipelines_run` | `1c-platform-tools.pipelines.run` | результат |
| `tasks_edit` | `1c-platform-tools.tasks.edit` | без исхода |
| `tasks_view` | `1c-platform-tools.tasks.view` | без исхода |
| `properties_show` | `1c-platform-tools.properties.show` | пустой |

`pipelines_run`: параметр `pipeline` обязателен (id или название из `env_status`, поле pipelines). Без него команда не выбирает цепочку сама. `profile` и `environment` задают профиль и окружение на этот прогон вместо выбранных в редакторе; свои у цепочки и шагов в файле остаются.

`tasks_edit` открывает `tasks.json`. `tasks_view` обновляет дерево задач. Запуск задачи по имени в MCP нет: `1c-platform-tools.tasks.run` и `1c-platform-tools.tasks.runOscript` выполняет человек из палитры. `properties_show` только показывает панель свойств.

## Схема компоновки данных

Таблица описывает вход обработчиков расширения. Сверь `tools/list` до вызова. Если схема MCP не содержит предметных полей, например `path` для `dcs_validate`, остановись и сообщи, каких параметров не хватает. В таком случае даже успешный ответ без пути не подтверждает проверку. Для диагностики сопоставь переданные обработчику аргументы с выбранным файлом по доступному журналу или трассировке.

В `path` передай файл содержимого макета или его описание. В `ownerPath` передай описание объекта, для общего макета описание конфигурации. Относительные пути считай от корня проекта.

| Задача | Инструмент MCP | Параметры |
|---|---|---|
| Прочитать схему или настройки варианта | `dcs_read` | path, variant |
| Применить одну операцию | `dcs_apply` | path, op, params |
| Проверить схему | `dcs_validate` | path |
| Получить допустимые типы значений | `dcs_typeDictionary` | path |
| Разобрать, собрать или записать запрос | `dcs_query` | action, path, dataSet, text, model, lang, eol, autofill |
| Создать макет СКД | `dcs_templateAdd` | ownerPath, name, makeMain |
| Удалить макет СКД | `dcs_templateRemove` | ownerPath, name |

- Прочитай схему через `dcs_read`. Перед изменением типа проверь допустимые значения через `dcs_typeDictionary`. Передай в `dcs_apply` точное имя операции и её параметры по [контракту md-sparrow](https://github.com/yellow-hammer/md-sparrow/blob/main/docs/cf-dcs.md). После правки перечитай изменённую схему, вызови `dcs_validate` и прочитай ошибки и предупреждения.
- Перед правкой запроса вызови `dcs_query` с action = parse. При успешном разборе поправь модель. При ошибке правь текст запроса. Запиши результат с action = apply, указав имя набора или путь вида «Объединение/Дочерний».

### Примеры вызовов

- `dcs_read` с path = Reports/Продажи/Templates/Схема/Ext/Template.xml и variant = Основной.
- `dcs_query` с action = parse, path = Reports/Продажи/Templates/Схема/Ext/Template.xml и dataSet = Объединение/Дочерний.
- `dcs_templateAdd` с ownerPath = Reports/Продажи.xml, name = Схема и makeMain = true.

## Данные базы через OData

| Задача | Инструмент MCP |
|---|---|
| Прочитать, создать, изменить, удалить данные | `odata_query` |
| Показать или изменить состав интерфейса | `odata_setup` |

**`odata_query`** обращается к `…/odata/standard.odata/`:

- адрес — публикация запущенного автономного сервера проекта (`server_start`, в составе публикации нужен OData) либо своя публикация из параметра `url` (корень публикации, например `http://srv/base`);
- `resource` — набор (`Catalog_Номенклатура`), элемент (`Catalog_Номенклатура(guid'…')`), свойство или `$metadata`;
- `method` — `GET` по умолчанию; `POST` создаёт, `PATCH` меняет переданные поля, `PUT` заменяет элемент целиком (поля не из `body` сбрасываются — для правки не используй), `DELETE` удаляет: вызывай их только по явной просьбе пользователя;
- выборка — `filter`, `select`, `expand`, `orderby`, `top`, `skip`; тело записи — `body`: строка с JSON объекта (`{"Description":"Стол"}`);
- учётная запись — `db-user` и `db-pwd` активного профиля (или `settingsFile`), пароль в вызов не передаётся.

Для `url` разрешён только GET с учётными данными из указанного `settingsFile`. Для коллекций ограничь `top` и `select`. Для списка наборов читай `$metadata`, в большом ответе проверь `entitySets`. `settingsFile` не переключает адрес публикации. `odata_setup` к внешнему адресу не применяется.

На ibsrv при ответе 405 на PATCH клиент переходит к GET и PUT. Чтобы не потерять поля при замене, исключи `select` в параметрах и `$select` в `resource`. Сверь всю запись до и после изменения.

С `settingsFile` или `ibConnection` инструмент `odata_setup` читает состав служебной обработкой в указанной ИБ. Даже для чтения может потребоваться временная остановка сервера этой базы. Без этих параметров проверь, что сервер публикует нужную ИБ.

- без `include` и `exclude` возвращает текущий состав именами наборов OData (`Catalog_Номенклатура`): при запущенном сервере из `$metadata`, без него — запуском Предприятия;
- `include` / `exclude` точечно включают и исключают объекты, остальной состав не меняется; имена полные (`Справочник.Номенклатура`) или как набор OData (`Catalog_Номенклатура`);
- `available: true` добавляет объекты проекта вне состава; у большой конфигурации список может быть неполным — это сказано в ответе.

Изменение состава выполняет служебная обработка в Предприятии: нужны административные права. Автономный сервер этой базы на время запуска останавливается и поднимается снова.

## Команды без инструмента

Мастера открывают окна и агентный вызов отклоняют. В MCP их нет, command id через канал агента не выполняется:

- поддержка и поставка, кроме `cf_makeDist`: `1c-platform-tools.support.updateCfg`, `1c-platform-tools.support.disableCfgSupport`, `1c-platform-tools.support.createDeliveryDescriptionFile`, `1c-platform-tools.support.createDistributionFiles`, `1c-platform-tools.support.createDistributivePackage`, `1c-platform-tools.support.createTemplateListFile`;
- версия: `1c-platform-tools.cf.setVersion`, `1c-platform-tools.cfe.setVersion`, `1c-platform-tools.epf.setVersionProcessor`, `1c-platform-tools.epf.setVersionReport`;
- `1c-platform-tools.dependencies.setupGit`, `1c-platform-tools.env.createProfile`, `1c-platform-tools.env.setOverrides`, `1c-platform-tools.launch.editConfigurations`, `1c-platform-tools.serviceFiles.create`;
- метаданные, кластер, список баз, панели проектов и дел, артефакты, справка.

Для разового вызова выбери `settingsFile` либо `ibConnection` согласно схеме. При создании профиля сверь `settingsSchema` в `env_status`. В v2 используй `env.<id>.json`, в v3 `autumn-properties.<id>.json`.

## Примеры

- Загрузка конфигурации текущего проекта: `cf_load`.
- Загрузка и обновление базы тем же запуском: `cf_load` с `updateDb: true`.
- Конфигуратор: `run_designer`.
- Узнать версии зависимостей через `deps_check`. Для установки объявленных пакетов используй `deps_install`.
- Для разовой операции в другом проекте передай `projectPath`. Для смены проекта окна вызови `project_list`, затем `project_select` с `root`.
- Для десяти товаров в локальном проекте вызови `odata_query` с `resource: "Catalog_Номенклатура"`, `top: 10`, `select: "Ref_Key,Description"`. Если публикация и имя верны, набор отсутствует и настройка с перерывом разрешена, вызови `odata_setup` с `include: ["Catalog_Номенклатура"]`. Проверь ответ и повтори GET.
- Синтаксический контроль: `syntaxCheck_run`.
