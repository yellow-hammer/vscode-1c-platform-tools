---
name: 1c-platform-tools-test
description: Тестирование 1С и OneScript. Используй, когда пользователь просит запустить тесты xUnit, Vanessa, YAxUnit, OneScript (OneUnit, 1testrunner), повторить сценарий в открытом сеансе Vanessa Automation, мутационное тестирование, синтаксический контроль, проверку проекта EDT, собрать тестовые обработки или построить отчёт Allure.
---

# Тестирование: команды и MCP

Выполняй прогон сам. `projectPath` передавай, только если пользователь назвал проект. `settingsFile` — файл настроек vanessa-runner на один вызов, без смены активного профиля. Другая база на этот прогон — `ibConnection`. У `test_validateEdt` строки подключения нет: параметр базу не меняет.

`wait: true` по умолчанию. Прогон с упавшими тестами приходит как ошибка вызова. Поле `tests`: `total`, `passed`, `failed`, `errors`, `skipped`, `reportPath`, `failedTests`.

| Задача | Command ID | MCP | wait: true |
|---|---|---|---|
| xUnit | `1c-platform-tools.test.xunit` | `test_xunit` | результат |
| Vanessa | `1c-platform-tools.test.vanessa` | `test_vanessa` | результат |
| Добавить MCP Vanessa Automation | `1c-platform-tools.test.addVanessaMcp` | `test_addVanessaMcp` | результат |
| Открыть сеанс Vanessa Automation | `1c-platform-tools.test.vanessaSessionStart` | `test_vanessaSessionStart` | результат |
| Выполнить фичу в сеансе | `1c-platform-tools.test.vanessaSessionRun` | `test_vanessaSessionRun` | результат |
| Состояние сеанса | `1c-platform-tools.test.vanessaSessionStatus` | `test_vanessaSessionStatus` | результат |
| Остановить сценарии сеанса | `1c-platform-tools.test.vanessaSessionStop` | `test_vanessaSessionStop` | результат |
| YAxUnit | `1c-platform-tools.test.yaxunit` | `test_yaxunit` | результат |
| Модуль или методы в сеансе YAxUnit | `1c-platform-tools.test.yaxunitSessionRun` | `test_yaxunitSessionRun` | результат |
| OneScript тесты | `1c-platform-tools.test.onescript` | `test_onescript` | результат |
| Мутационное тестирование | `1c-platform-tools.test.mutatos` | `test_mutatos` | результат |
| Синтаксический контроль | `1c-platform-tools.syntaxCheck.run` | `syntaxCheck_run` | результат |
| Обновить ошибки в Problems | `1c-platform-tools.syntaxCheck.refresh` | `syntaxCheck_refresh` | без исхода |
| Очистить ошибки в Problems | `1c-platform-tools.syntaxCheck.clear` | `syntaxCheck_clear` | без исхода |
| Отчёт Allure | `1c-platform-tools.test.allure` | `test_allure` | отказ |
| Включить фреймворки | `1c-platform-tools.test.configure` | `test_configure` | результат |
| Собрать unit-тесты | `1c-platform-tools.test.compileEpf` | `test_compileEpf` | результат |
| Разобрать unit-тесты | `1c-platform-tools.test.decompileEpf` | `test_decompileEpf` | результат |
| Проверить проект EDT | `1c-platform-tools.test.validateEdt` | `test_validateEdt` | результат |
| Загрузить тестовые расширения | `1c-platform-tools.test.loadExtensions` | `test_loadExts` | результат |
| Выгрузить тестовые расширения | `1c-platform-tools.test.dumpExtensions` | `test_dumpExts` | результат |
| Собрать тестовые расширения | `1c-platform-tools.test.compileExtensions` | `test_compileExts` | результат |
| Разобрать тестовые расширения | `1c-platform-tools.test.decompileExtensions` | `test_decompileExts` | результат |
| Добавить YAxUnit | `1c-platform-tools.test.addYaxunit` | `test_addYaxunit` | результат |
| Запустить EPF в Предприятии | `1c-platform-tools.epf.run` | `epf_run` | результат |

## Сеанс YAxUnit

Для повтора без перезапуска 1С вызови `test_yaxunitSessionRun`. Передай `modulePath` от корня проекта до `Module.bsl`, для отдельных тестов добавь `methods` со списком имён процедур без имени модуля. Сохрани файл. Проверь профиль и базу через `env_status`, сохраняй тот же `projectPath`.

Проверь `data.source`. Значение `infobase` означает первый запуск из ИБ. Если нужно проверить изменения на диске, вызови инструмент ещё раз и убедись, что получил `module`. Проверь `data.cases`, `passed` и `total`. Изменения других модулей требуют обновления ИБ. Отмена и таймаут прекращают ожидание, выполнение в 1С может продолжаться. Обычный запуск выполняет `test_yaxunit`.

## Сеанс Vanessa Automation

Для цикла «поправил шаг, перезапустил сценарий». Сеанс открывается один раз, дальше файл или сценарий выполняется за секунды без запуска 1С.

1. `test_vanessaSessionStart` открывает 1С в режиме менеджера тестирования с Vanessa Automation и сервером MCP и ждёт ответа. Открытый сеанс второй раз не открывается. Нужны vanessa-runner 3.1, обработка Vanessa Automation в профиле (bddrunner-path) и расширение MCP Vanessa Automation в базе, в конфигураторе client_mcp. Исходники добавляет `test_addVanessaMcp`, в базу загружает `test_loadExts`. Настройки сеанса: копия vanessasettings проекта без автозапуска сценариев и закрытия 1С. Если идёт отладка 1С, сеанс открывай после неё: клиент тестирования подключается к этой отладке и сценарий доходит до точки останова. Прогон в этом случае запускай с `wait: false`, останов ловит отладка. Сеанс, открытый раньше, к отладке не подключается.
2. В `test_vanessaSessionRun` передай featurePath и точное имя scenario. Для всего файла убери поле scenario, пустое имя отклоняется. Именованный сценарий включает Контекст. Полный файл для подготовки клиента прогонять не требуется. Команда сама сеанс не открывает. Во всех вызовах сохраняй тот же projectPath и переданные при открытии settingsFile и ibConnection. При wait: false считай запуск принятым только после получения runId из data. При wait: true в data доступны results.status, results.failedStep (name, lineNumber, error.message) и results.steps. В tests приходит сводка отчёта, если сеанс его сформировал.
3. `test_vanessaSessionStatus` с runId возвращает итог прогона. Сеанс хранит только последний прогон, более ранний вызов отклоняет.
4. Для остановки передай runId в `test_vanessaSessionStop`. При несовпадении не повторяй без runId, иначе остановишь другой прогон. Сеанс остаётся открытым. Проверь тот же runId через `test_vanessaSessionStatus`. Если isRunning и results.isComplete равны false, прогон не завершён. Успешные шаги «Контекста» в частичном отчёте не подтверждают успех сценария.

Если сеанс не отвечает, проверь останов отладчика и модальные окна. Если после долгой паузы VA не нашла окно, сверь длительность шага с лимитом ВыполнениеСценариев.МаксимальноеВремяВыполненияДействия в файле параметров VA (по умолчанию 600 секунд). При превышении предложи увеличить лимит для отладки и заново открыть сеанс. Время поиска окна задаётся отдельно.

Отладка Vanessa, xUnit и YAxUnit из панели использует конфигурацию с заданными `debugServerHost` и `debugServerPort` внешнего сервера отладки. Vanessa идёт через сеанс, открытый после старта отладки. Для шагов по коду агент вызывает `start_debugging`, потом `test_vanessaSessionStart` и `test_vanessaSessionRun` с `wait: false`.

## OneScript тесты

`test_onescript` прогоняет все тесты каталога тестов OneScript раннером проекта: OneUnit (`execute -d <каталог> -r`) или 1testrunner (`-runall <каталог>`), как в панели тестирования. Движок — движок проекта. jUnit-отчёт ложится в `build/out/onescript`, итог приходит в `tests`. Тесты OneUnit с тегами `&Тег` отбирает профиль панели тестирования «Запуск по тегам OneUnit», инструмента для него нет.

## Синтаксический контроль

`syntaxCheck_run` добавляет `errors`: `filepath` (модуль от корня проекта), `metadataPath`, `severity` (`error` или `warning`), `message`. Правь код по этому списку. `syntaxCheck_refresh` и `syntaxCheck_clear` только меняют панель Problems и исход прогона не возвращают.

## Allure и отчёт мутаций

`test_allure` при `wait: true` отвечает «Allure-отчёт открывается в браузере; wait: true недоступен» и отчёт не строит. С `wait: false` отчёт строится и открывается в браузере.

`test_mutatos` возвращает итог прогона и пути отчётов. Команда `1c-platform-tools.test.mutatosReport` открывает HTML у человека и в MCP не публикуется. `1c-platform-tools.test.mutatosItem` — пункт меню узла панели, инструмента нет.

## Фреймворки и тестовое окружение

`test_configure` с `frameworks`: `vanessa`, `xunit`, `yaxunit`, `onescript`, `onebdd`. Перечисленные включаются, остальные выключаются, недостающие каталоги создаются без вопроса. Без `frameworks` агентный вызов возвращает «Настройка тестов без параметра frameworks требует выбора в UI; передайте frameworks (vanessa, xunit, yaxunit, onescript, onebdd)», окно не открывается. Неизвестное имя возвращает список доступных ключей.

Тестовые расширения лежат под каталогом из настройки `1c-platform-tools.test.directoryName` (по умолчанию `tests`), собранные `*.cfe` — в каталоге сборки. Команды расширений решения их не трогают. Перед YAxUnit расширения должны быть в базе: `test_loadExts`. Параметр `extensions` есть у `test_loadExts`, `test_dumpExts`, `test_compileExts`, `test_decompileExts`. Явный список окно не открывает и сохранённый выбор не меняет. Без параметра сначала берётся непустая настройка `1c-platform-tools.test.cfe.selected`, иначе сохранённый выбор проекта, а если он пуст или уже не подходит составу — все тестовые расширения. У `test_addYaxunit` и `test_addVanessaMcp` параметра `extensions` нет: команда скачивает релиз и разбирает его в исходники.

`test_compileEpf` и `test_decompileEpf` собирают и разбирают тестовые обработки. Исходники — выгрузка конфигуратора или проект 1С:EDT под каталогом тестов, собранные `.epf` лежат в каталоге сборки и в git не входят. Обе команды возвращают результат. Там же скриптовые `.os`-тесты OneScript. Дымовые наборы Vanessa-ADD приходят пакетом add в каталоге oscript_modules.

В дереве «Инструменты 1С» сборка, разборка и тестовые расширения — группа «Тестовое окружение», прогон — группа «Тестирование».

`test_validateEdt` проверяет проект EDT через vanessa-runner 3.x и возвращает результат. На формате конфигуратора и на vanessa-runner 2.x команда возвращает ошибку. Это другая команда, чем `edt_validate`.

## epf_run

Служебный шаг (фикстуры, инициализация базы обработкой) — `epf_run`. `execute` — путь к `.epf` или `.erf`, `command` — строка `/C`. Нужен хотя бы один.

```
epf_run { "execute": "./build/out/epf/ЗагрузкаФикстур.epf", "command": "Путь=./fixtures/Константы.xml;ЗавершитьРаботуСистемы" }
```

## Панель «Тестирование»

Панель показывает отдельные тесты. Команды этого навыка гоняют набор целиком и узел панели не принимают.

- Vanessa: файлы `.feature`. `test_vanessa` гоняет набор профиля. Файл и сценарий выполняет `test_vanessaSessionRun` в открытом сеансе. Панель запускает выбранные сценарии и умеет прогон в сеансе.
- xUnit: обработки. Отдельный метод не запускается. `test_xunit` путь к обработке не принимает.
- YAxUnit: панель фильтрует выбранные модули и тесты. `test_yaxunit` берёт секцию профиля целиком.
- OneScript: `.os` в каталоге тестов. OneUnit умеет один метод и теги, 1testrunner гоняет файл. `test_onescript` гоняет каталог. Отбора по тегам в MCP нет.
- 1bdd: только панель, в проекте без конфигурации. Команды нет.

`test_configure` включает перечисленные в frameworks фреймворки и выключает остальные: vanessa, xunit, yaxunit, onescript, onebdd.

## Примеры

- Синтаксический контроль текущего проекта: `syntaxCheck_run`.
- Vanessa на файле `tools/vrunner.init.json`: `test_vanessa` с `settingsFile: "tools/vrunner.init.json"`.
- «Повтори сценарий изменения скидки в открытом сеансе VA». Найди в проекте файл и точное имя сценария. Если подходят несколько, уточни выбор. Проверь сеанс через `test_vanessaSessionStatus`. Если он закрыт, сообщи об этом. Для повтора передай в `test_vanessaSessionRun` и featurePath, и scenario.
- xUnit: `test_xunit`.
