---
name: 1c-platform-tools-run
description: Запуск Конфигуратора, Предприятия и EDT. Используй, когда пользователь просит запустить Конфигуратор, Предприятие, открыть 1С или запустить EDT.
---

# Запуск 1С

Выполняй запуск сам. Подключение и платформа берутся из активного профиля проекта. Разовый запуск в другой базе — `settingsFile` или `ibConnection`. `projectPath` передавай, только если пользователь назвал проект.

| Запрос | Command ID | MCP | wait: true |
|---|---|---|---|
| Конфигуратор | `1c-platform-tools.run.designer` | `run_designer` | результат |
| Обновить изменённое | `1c-platform-tools.tools.updateChanged` | нет | только в VS Code |
| Переключить автообновление | `1c-platform-tools.tools.toggleAutoUpdate` | нет | только в VS Code |
| Предприятие | `1c-platform-tools.run.enterprise` | `run_enterprise` | результат |
| EDT | `1c-platform-tools.run.edt` | `run_edt` | без исхода |

`run_designer` и `run_enterprise` возвращают, удалось ли стартовать. Окно платформы остаётся у пользователя. Загрузку конфигурации, обработчики обновления, инициализацию данных и тесты эти команды не выполняют. Повторный вызов после старта или падения окна подготовку не продолжает.

`run_enterprise` принимает `execute` (путь к `.epf` или `.erf`) и `command` (строка `/C`). Запуск обработки как отдельная команда — `epf_run`.

`run_edt` открывает проект в 1C:EDT. Ответ подтверждает только запуск.

Для разового запуска с `settingsFile` проверь подключение в выбранном файле и его ссылку на файл vrunner, если она есть. При необходимости укажи согласованный `ibConnection` явно. 1cv8 вручную не запускай.

`launch.json` открывает человек командой `1c-platform-tools.launch.editConfigurations`. Редактор задач — `tasks_edit`.

## Примеры

- Конфигуратор текущего проекта: `run_designer`.
- Предприятие другого проекта: `run_enterprise` с `projectPath`.
- EDT: `run_edt` с `wait: false`.
