---
name: 1c-platform-tools-server
description: Автономный сервер 1С (ibsrv). Используй, когда пользователь просит запустить, остановить или перезапустить автономный сервер, открыть публикацию, журнал, конфиг, отладку сервера или выбрать публикуемые сервисы.
---

# Автономный сервер

Команды управляют ibsrv проекта. Для серверной ИБ в профиле заполняют параметры СУБД. Передай `projectPath` для указанного проекта. Ответ подтверждает запуск команды. `server_showLogs` открывает журнал в окне. Если строки недоступны агенту, попроси пользователя сверить свежие сообщения запуска и адрес публикации. После смены ветки или профиля сравни путь работающего сервера с `effectiveIbConnection` из `env_status`. До совпадения не обращайся к данным.

| Задача | Command ID | MCP |
|---|---|---|
| Запустить | `1c-platform-tools.server.start` | `server_start` |
| Остановить | `1c-platform-tools.server.stop` | `server_stop` |
| Перезапустить | `1c-platform-tools.server.restart` | `server_restart` |
| Отладка | `1c-platform-tools.server.debug` | `server_debug` |
| Журнал | `1c-platform-tools.server.showLogs` | `server_showLogs` |
| Конфиг публикации | `1c-platform-tools.server.openConfig` | `server_openConfig` |
| Открыть публикацию в браузере | `1c-platform-tools.server.openInBrowser` | `server_openInBrowser` возвращает отказ |
| Выбрать публикуемые сервисы | `1c-platform-tools.server.selectServices` | `server_selectServices` возвращает отказ |

`server_debug` требует включённой настройки `1c-platform-tools.server.debug`, поднимает сервер с портом отладки и подключает отладчик. Проверь адрес публикации и вызови выбранный обработчик HTTP- или веб-сервиса. Для OData запрос метаданных проверяет доступность публикации. Подтверждай останов только по стеку в прикладном коде.

Для OData в составе публикации нужен отмеченный сервис OData. Отмечает его человек: `server_selectServices` открывает окно выбора и параметров не принимает, агенту его не вызывай. Адрес опубликованного OData виден в `env_status`, поле `odata`. Меню сервера в MCP нет.

## Примеры

- Поднять сервер: `server_start`.
- Остановить: `server_stop`.
