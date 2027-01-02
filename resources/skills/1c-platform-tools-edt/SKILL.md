---
name: 1c-platform-tools-edt
description: Команды 1С:EDT. Используй, когда пользователь просит импортировать или выгрузить проект EDT, отформатировать модули, отсортировать объекты, показать сведения о проекте или проверить проект EDT.
---

# EDT: команды и MCP

Команды работают с активной конфигурацией формата EDT и установленной EDT. `projectPath` передавай, только если пользователь назвал проект.

Java для 1cedtcli: путь к java.exe в настройке 1c-platform-tools.edt.java. Пустое поле оставляет Java из установки EDT.

Для `edt_import` выбери проект с выгрузкой конфигуратора и передай имя проекта EDT в `projectName`. При `wait: true` проверь результат импорта конфигурации и её расширений.

При `wait: true` дождись завершения команды и проверь результат. `edt_projectInfo` возвращает сведения о проекте. `edt_export` выгружает XML в `cf-designer` в каталоге сборки и возвращает путь к выгрузке.

| Задача | Command ID | MCP |
|---|---|---|
| Импортировать в проект EDT | `1c-platform-tools.edt.import` | `edt_import` |
| Выгрузить проект EDT в XML | `1c-platform-tools.edt.export` | `edt_export` |
| Проверить проект EDT | `1c-platform-tools.edt.validate` | `edt_validate` |
| Форматировать модули | `1c-platform-tools.edt.formatModules` | `edt_formatModules` |
| Сортировать объекты | `1c-platform-tools.edt.sortProject` | `edt_sortProj` |
| Сведения о проекте | `1c-platform-tools.edt.projectInfo` | `edt_projectInfo` |

`edt_validate` пишет `edt-validate.tsv` в каталог сборки и показывает замечания в Problems. В ответ инструмента таблица не входит. Проверка с разбором результата — `test_validateEdt` (`1c-platform-tools.test.validateEdt`): vanessa-runner 3.x, проект EDT.

Запуск IDE — `run_edt`, не команда из этой таблицы.

## Примеры

- Выгрузить XML командой `edt_export` и проверить путь в `artifact`.
- Узнать, что не так с проектом, и прочитать ответ: `test_validateEdt`.
