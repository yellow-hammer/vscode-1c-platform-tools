---
name: 1c-platform-tools-test
description: Тестирование 1С и OneScript. Используй, когда пользователь просит запустить тесты xUnit, Vanessa, YAxUnit, OneScript (OneUnit, 1testrunner), повторить сценарий в открытом сеансе Vanessa Automation, мутационное тестирование, синтаксический контроль, проверку проекта EDT, собрать тестовые обработки или построить отчёт Allure.
---

# Тестирование: команды и MCP

Выполняй прогон сам. `projectPath` передавай, только если пользователь назвал проект. `settingsFile` — файл настроек vanessa-runner на один вызов, без смены активного профиля. Другая база на этот прогон — `ibConnection`. У `test_validateEdt` строки подключения нет: параметр базу не меняет.

С `wait: true` проверь результат запуска и поле `tests` (`total`, `passed`, `failed`, `errors`, `skipped`, `reportPath`, `failedTests`). Сверь имена и число ожидаемых тестов в свежем отчёте. После ошибки старта не используй старые результаты. Пустой отбор, пропуск или код выхода 0 без подтверждения нужного теста не означают успех.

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

Если тестам требуется [подготовка ИБ](../1c-platform-tools-infobase/SKILL.md), сначала проверь состояние стенда. Для повтора на готовой базе обнови только изменённые компоненты. Не повторяй первичное заполнение из-за повторного запуска теста.

## Сеанс YAxUnit

Для повтора без перезапуска 1С вызови `test_yaxunitSessionRun`. Передай `modulePath` от корня проекта до `Module.bsl`, для отдельных тестов добавь `methods` со списком имён процедур без имени модуля. Сохрани файл. Проверь профиль и базу через `env_status`, сохраняй тот же `projectPath`.

Проверь `data.source`. Значение `infobase` означает первый запуск из ИБ. Если нужно проверить изменения на диске, вызови инструмент ещё раз и убедись, что получил `module`. Проверь `data.cases`, `passed` и `total`. Изменения других модулей требуют обновления ИБ. Отмена и таймаут прекращают ожидание, выполнение в 1С может продолжаться. Обычный запуск выполняет `test_yaxunit`.

## Сеанс Vanessa Automation

В панели «Тестирование» сверь проект, профиль, окружение и ИБ. Квадрат на кнопке VA означает, что для них найден открытый менеджер. Нажатие на квадрат закроет сеанс. Для повтора в свободном менеджере нажми «Запуск» у сценария в нужном файле. Сверь результат и шаги этого запуска. Если просили использовать открытый сеанс, а он недоступен или занят, не запускай второй клиент.

Через MCP проверь `test_vanessaSessionStatus` с исходными параметрами подключения и убедись, что менеджер свободен. 1CPT сопоставляет адрес менеджера и его файл запуска с настройками проекта. `runId` относится к одному прогону, выбрать им менеджер нельзя.

1. Новый сеанс при необходимости открывает `test_vanessaSessionStart`. Нужны vanessa-runner от 3.1, активное расширение client_mcp в ИБ и совместимая обработка Vanessa Automation от 1.2.043.47. Проверь фактическую EPF по `vanessa-path` и VRUNNER_VANESSA_AUTOMATION_PATH, при их отсутствии по `bddrunner-path` и VRUNNER_PATHVANESSA. Версия opm может отличаться. При прямой проверке сеанса вызови get_vanessa_automation_state на сервере VA. Открытого порта недостаточно. Параметры сеанса берутся из копии настроек проекта без автозапуска и закрытия 1С.
2. В `test_vanessaSessionRun` передай featurePath и точное имя scenario. Для всего файла убери поле scenario, пустое имя отклоняется. Именованный сценарий включает Контекст. Полный файл для подготовки клиента прогонять не требуется. Команда сама сеанс не открывает. Во всех вызовах сохраняй тот же projectPath и переданные при открытии settingsFile и ibConnection. При wait: false считай запуск принятым только после получения runId из data. При wait: true в data доступны results.status, results.failedStep (name, lineNumber, error.message) и results.steps. В tests приходит сводка отчёта, если сеанс его сформировал.
3. Получи итог через `test_vanessaSessionStatus` с тем же `runId`. В `data.results` сверь `runId`, имя выбранного сценария `scenarioName`, `isComplete: true`, `status` и шаги. Успешный запрос статуса не подтверждает успех сценария. Сеанс хранит только последний прогон.
4. Для остановки передай runId в `test_vanessaSessionStop`. При несовпадении не повторяй без runId, иначе остановишь другой прогон. Сеанс остаётся открытым. Проверь тот же runId через `test_vanessaSessionStatus`. Если isRunning и results.isComplete равны false, прогон не завершён. Успешные шаги «Контекста» в частичном отчёте не подтверждают успех сценария.

Сверь версию запущенной обработки Vanessa Automation и формат отчёта этого прогона. В Cucumber JSON проверь каждый шаг. При сочетании `passed` и `pending` сводка панели может показать успех, хотя шаг не реализован. Такой сценарий не засчитывай.

Если сеанс не отвечает, проверь останов отладчика и модальные окна. Если после долгой паузы VA не нашла окно, сверь длительность шага с лимитом ВыполнениеСценариев.МаксимальноеВремяВыполненияДействия в файле параметров VA (по умолчанию 600 секунд). При превышении предложи увеличить лимит для отладки и заново открыть сеанс. Время поиска окна задаётся отдельно.

Отладка Vanessa, xUnit и YAxUnit из панели использует конфигурацию с заданными `debugServerHost` и `debugServerPort` внешнего сервера отладки. Vanessa идёт через сеанс, открытый после старта отладки. OneScript и 1bdd выполняются без этой отладки. Для шагов по коду агент вызывает `start_debugging`, потом `test_vanessaSessionStart` и `test_vanessaSessionRun` с `wait: false`.

## OneScript тесты

`test_onescript` запускает каталог тестов движком проекта. В режиме auto 1CPT выбирает OneUnit, если программа установлена локально или зависимость объявлена в `packagedef`, иначе 1testrunner. После установки зависимостей проверь выбор заново.

OneUnit (`execute -d <каталог> -r`) включает подкаталоги, в том числе возможные отдельные тесты `tests/e2e`. Для 1testrunner (`-runall <каталог>`) проверь, попали ли вложенные каталоги в отчёт. Пропущенные наборы запусти отдельно, если они входят в задачу. Сравни охват с заданиями CI, включая отдельный запуск 1bdd. Проверь свежий JUnit в `build/out/onescript` и поле `tests`.

## Синтаксический контроль

`syntaxCheck_run` проверяет содержимое ИБ через Конфигуратор. Сверь подключение и цели в профиле. В runner 3 `main` означает основную конфигурацию, `AllExtensions` все расширения, имя расширения выбирает конкретное. Не приписывай результат изменениям, которые в проверяемую ИБ не загружены.

В `errors` приходят `filepath` (путь от корня проекта), `metadataPath`, `severity` и `message` из отчёта этой проверки. Неуспех без `errors` не означает, что ошибок нет: причина в `stderr` или в конце `stdout`. Отказ базы тоже приходит в `errors`, но без пути к модулю в `filepath`. Меняй код только по поручению. `syntaxCheck_refresh` и `syntaxCheck_clear` меняют только Problems.

## Allure и отчёт мутаций

`test_allure` при `wait: true` отвечает «Allure-отчёт открывается в браузере; wait: true недоступен» и отчёт не строит. С `wait: false` отчёт строится и открывается в браузере.

`test_mutatos` возвращает итог прогона и пути отчётов. Команда `1c-platform-tools.test.mutatosReport` открывает HTML у человека и в MCP не публикуется. `1c-platform-tools.test.mutatosItem` — пункт меню узла панели, инструмента нет.

## Фреймворки и тестовое окружение

`test_configure` с `frameworks`: `vanessa`, `xunit`, `yaxunit`, `onescript`, `onebdd`. Перечисленные включаются, остальные выключаются, недостающие каталоги создаются без вопроса. Без `frameworks` агентный вызов возвращает «Настройка тестов без параметра frameworks требует выбора в UI; передайте frameworks (vanessa, xunit, yaxunit, onescript, onebdd)», окно не открывается. Неизвестное имя возвращает список доступных ключей.

Проверь, какие расширения уже загружены в выбранную ИБ. Для исходников решения в `src/cfe` вызови `cfe_load` с `updateDb: true`, для тестовых в настроенном каталоге (обычно `tests/cfe`) вызови `test_loadExts`. Эта команда сама обновляет БД. Укажи нужные `extensions`. Без списка действует настройка отбора, затем сохранённый выбор, иначе возможна загрузка всех. Сверь имя из метаданных, версию и защиту после загрузки. `test_addYaxunit` и `test_addVanessaMcp` добавляют исходники движка и client_mcp, загрузка в базу выполняется отдельно.

`test_compileEpf` и `test_decompileEpf` собирают и разбирают тестовые обработки. Исходники — выгрузка конфигуратора или проект 1С:EDT под каталогом тестов, собранные `.epf` лежат в каталоге сборки и в git не входят. Обе команды возвращают результат. Там же скриптовые `.os`-тесты OneScript. Дымовые наборы Vanessa-ADD приходят пакетом add в каталоге oscript_modules.

В дереве «Инструменты 1С» сборка, разборка и тестовые расширения — группа «Тестовое окружение», прогон — группа «Тестирование».

`test_validateEdt` проверяет проект EDT через vanessa-runner 3.x и возвращает результат. На формате конфигуратора и на vanessa-runner 2.x команда возвращает ошибку. Это другая команда, чем `edt_validate`.

## epf_run

Служебный шаг (фикстуры, инициализация базы обработкой) — `epf_run`. `execute` — путь к `.epf` или `.erf`, `command` — строка `/C`. Нужен хотя бы один.

```
epf_run { "execute": "./build/out/epf/ЗагрузкаФикстур.epf", "command": "Путь=./fixtures/Константы.xml;ЗавершитьРаботуСистемы" }
```

## Панель «Тестирование»

Панель показывает отдельные тесты. Её узел нельзя передать в MCP. Проверь возможности конкретного фреймворка.

- Vanessa: файлы `.feature`. `test_vanessa` гоняет набор профиля. Файл и сценарий выполняет `test_vanessaSessionRun` в открытом сеансе. Панель запускает выбранные сценарии и умеет прогон в сеансе.
- xUnit. В панели выбери собранную обработку. Отдельный метод не выбирается. Для проверки набора [сверь путь запуска](#какие-тесты-xunit-выполнены).
- YAxUnit. Выбери модуль или тест в панели. В `test_yaxunit` передай через `settingsFile` профиль runner. При заданном `yaxunit-config` используй копию JSON с `filter.tests` и профиль, ссылающийся на неё. Дополнительный `--tests` готовый файл не изменит. Если результата нет, проверь по журналу 1С, не заблокировал ли безопасный режим чтение готового или созданного runner файла. Сверь расширение, `classname`, имя и `context` в свежем JUnit.
- OneScript. В панели OneUnit можно выбрать метод или профиль «Запуск по тегам OneUnit», у 1testrunner доступен файл. В `test_onescript` отбора по тегам нет.
- 1bdd: только панель, в проекте без конфигурации. Команды нет.

### Какие тесты xUnit выполнены

В runner 3 набор определяет последний аргумент `vrunner test xunit`. Сверь его в журнале с тем, откуда запущены тесты.

| Запуск | Откуда берётся путь |
| --- | --- |
| Общая команда 1CPT или `test_xunit` | Расширение подставляет `$addRoot/tests/smoke` даже при другом пути в профиле. У инструмента нет параметра `testsPath`. |
| Выбор в панели | Панель передаёт путь к EPF или каталогу выбранных обработок. |
| Самостоятельный запуск в CLI | Укажи свою EPF или каталог после всех опций. |

В runner 2 сверь команду `vrunner xunit` и профиль. В обеих версиях проверь каталог ADD, актуальность сборки и имена выполненных методов в свежем отчёте. Дымовой прогон сам по себе не подтверждает запуск своих EPF.

## Примеры

- Синтаксический контроль текущего проекта: `syntaxCheck_run`.
- Vanessa на файле `tools/vrunner.init.json`: `test_vanessa` с `settingsFile: "tools/vrunner.init.json"`.
- «Повтори сценарий изменения скидки в открытом сеансе VA». Найди файл и точное имя сценария. Если подходят несколько, уточни выбор. Через MCP после проверки сеанса передай в `test_vanessaSessionRun` и `featurePath`, и `scenario`.
- Дымовые тесты ADD в runner 3 через `test_xunit`.
