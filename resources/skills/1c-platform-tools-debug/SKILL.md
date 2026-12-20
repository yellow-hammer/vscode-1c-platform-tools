---
name: 1c-platform-tools-debug
description: "Отладка 1С агентом: точки останова, шаги по коду, значения переменных, замер производительности. Используй, когда пользователь просит пройти код по шагам, остановиться на строке, посмотреть значения переменных в отладке, начать или остановить замер производительности, показать его результаты или значение переменной."
---

# Отладка 1С

## Шаги по коду

Точки останова, шаги и переменные дают инструменты сервера DebugMCP. У сервера mcp-1c-platform-tools их нет. Если инструментов DebugMCP в наборе нет, попроси пользователя выполнить `1c-platform-tools.mcp.configureDebugMcp` и включить сервер. Через канал агента команда не вызывается. Отладку выводом в журнал не заменяй.

Сеанс запускает конфигурация из launch.json с типом 1c-platform-tools. Без имени конфигурации DebugMCP модуль 1С не запустит.

1. Возьми имя существующей конфигурации проекта с типом `1c-platform-tools` из `.vscode/launch.json`. Для прогона Vanessa Automation нужна конфигурация `attach` или `launch` для серверной ИБ с заданными `debugServerHost` и `debugServerPort`. Если подходящей конфигурации нет, попроси пользователя указать её.
2. `add_breakpoint`: параметры `fileFullPath` (полный путь к модулю .bsl) и `line` (номер строки с 1). Условие пиши на языке 1С. Точку на пустой строке, комментарии или директиве расширение перенесёт на ближайшую исполняемую строку ниже.
3. `start_debugging`: workingDirectory это корень проекта, configurationName это имя из шага 1, fileFullPath это модуль с точкой. Откроется клиент 1С.
4. Код сам не выполняется. Сначала `start_debugging`, потом `test_vanessaSessionStart`: сеанс, открытый во время отладки, запускает клиента тестирования в этой отладке. Дальше `test_vanessaSessionRun` с featurePath и точным именем scenario, с `wait: false`. Контекст подключает клиента, шаг открывает форму и вызывает обработчик. Прогон останавливается на точке и с `wait: true` не возвращается. Жди останов через `get_debug_status` с `waitForPauseSeconds`, шагай, затем `continue_execution`. Сеанс, открытый до отладки, к ней не подключается: закрой окно менеджера тестирования и открой сеанс заново.
5. При останове: `list_variable_names`, затем `get_variables_values` с параметром `variableNames` (имена из списка, не `names`). `evaluate_expression` с выражением на языке 1С. Дальше `step_over`, `step_into`, `step_out`, `continue_execution`. Если после шага DebugMCP вернул `paused: true` с пустым `currentLine` или `fileFullPath`, запроси `get_debug_status` и сверь новую позицию перед следующим шагом или продолжением.
6. После продолжения проверь итог VA через `test_vanessaSessionStatus` с runId запуска. Если после долгого останова VA не нашла окно, проверь ВыполнениеСценариев.МаксимальноеВремяВыполненияДействия в параметрах VA. По умолчанию лимит составляет 600 секунд. Предложи увеличить его для отладки, не меняй автоматически.
7. В конце `stop_debugging`: клиент 1С, который открыла отладка, закроется.

Точка логирования без останова: `add_logpoint`, выражения в фигурных скобках. Точки смотри через `list_breakpoints`, снимай через `remove_breakpoint` и `clear_all_breakpoints`.

## Замер и значение переменной

Исход операции эти инструменты не возвращают. Подключение к предмету отладки из дерева сеансов в MCP нет.

| Задача | Command ID | MCP |
|---|---|---|
| Начать замер | `1c-platform-tools.debug.measure.start` | `debug_measure_start` |
| Закончить замер | `1c-platform-tools.debug.measure.stop` | `debug_measure_stop` |
| Очистить результаты | `1c-platform-tools.debug.measure.clear` | `debug_measure_clear` |
| Показать результаты | `1c-platform-tools.debug.measure.showResults` | `debug_measure_showResults` |
| Показать значение переменной | `1c-platform-tools.debug.showVariableInWindow` | `debug_showVariableInWindow` |

Замер относится к сеансу отладки 1С. `debug_showVariableInWindow` открывает значение переменной этого сеанса в отдельном редакторе. Без сеанса и переменной команде нечего показывать.

Для HTTP-сервиса поставь точку в обработчике, вызови `server_debug` и проверь адрес публикации. Отправь запрос в фоне, чтобы не блокировать работу на останове. После `continue_execution` сверь код и тело ответа. Подключение предмета отладки OData само по себе не подтверждает останов в BSL.

## Примеры

- Пройти обработку проведения по шагам: `add_breakpoint` на первой строке ОбработкаПроведения, `start_debugging` с configurationName «Отладка 1С (запуск)», `test_vanessaSessionStart`, `test_vanessaSessionRun` с `wait: false` по файлу фичи, который проводит документ, `get_debug_status` с waitForPauseSeconds, `step_over`, затем `continue_execution`.
- Значение выражения в точке останова: `evaluate_expression` с выражением Объект.Товары.Итог("Сумма").
- Начать замер в текущем сеансе отладки: `debug_measure_start`. Закончить: `debug_measure_stop`.
