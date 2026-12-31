---
name: 1c-platform-tools-session
description: Сеансы серверной информационной базы 1С. Используй, когда пользователь просит запретить или разрешить вход, завершить сеансы, проверить что сеансов нет, показать сеансы, запретить или разрешить регламентные задания.
---

# Сеансы информационной базы

Подключение к кластеру берётся из профиля запуска. В vanessa-runner 3.x для выбора другой базы передай `settingsFile` с настройками кластера. С `ibConnection` команда не запустится. `projectPath` передавай, только если пользователь назвал проект. `wait: true` возвращает результат у всех команд таблицы.

Параметры зависят от действия. Сообщение и время относятся к запрету входа, код доступа также к его снятию. Блокировка регламентных заданий управляется отдельно.

| Задача | Command ID | MCP | Дополнительно |
|---|---|---|---|
| Запретить начало сеансов | `1c-platform-tools.session.lock` | `session_lock` | `lockMessage`, `accessCode`, в 2.x также `lockStart` и `lockEnd` |
| Разрешить начало сеансов | `1c-platform-tools.session.unlock` | `session_unlock` | `accessCode` |
| Запретить регламентные задания | `1c-platform-tools.session.lockJobs` | `session_lockJobs` | |
| Разрешить регламентные задания | `1c-platform-tools.session.unlockJobs` | `session_unlockJobs` | |
| Завершить сеансы | `1c-platform-tools.session.kill` | `session_kill` | `sessionFilter`, `sessionFilterMode`, `keepSessionsUnlocked`, `sessionRetry`, `sessionTimeout` |
| Проверить, что сеансов нет | `1c-platform-tools.session.checkClosed` | `session_checkClosed` | `sessionFilter`, `sessionFilterMode`, `sessionTimeout` |
| Показать сеансы | `1c-platform-tools.session.list` | `session_list` | `sessionFilter`, `sessionFilterMode`, `sessionConnections` |

В 3.x перед выборочным завершением проверь `session_list` с тем же отбором. `ONLY` оставляет подходящие сеансы, `EXCEPT` исключает их. При `OFF` адаптер убирает весь фильтр, а условие с пустым значением пропускает. Если потеряно хоть одно условие, остановись до `session_kill`. Для завершения всех сеансов нужно отдельное явное поручение.

В 3.x условия по приложению и имени соединяются через ИЛИ. Если нужно их пересечение, такой фильтр захватит лишние сеансы. Не запускай завершение с более широким отбором.

Если поручено только завершить сеансы, передай `keepSessionsUnlocked: true`. Иначе runner по умолчанию блокирует новые входы во всю ИБ. После выполнения проверь оставшиеся сеансы и доступность входа.

`sessionTimeout` и `sessionRetry` действуют в 3.x, таймаут имеет приоритет. В 2.x нет `session_list`, дополнительные режимы `DEFAULT` и `ALL` относятся только к этой версии.

## Примеры

- Для сеансов Конфигуратора в 3.x передай `sessionFilter: "appid=Designer"` и `sessionFilterMode: "ONLY"`. Сверь `--filter-app Designer` и список сеансов перед `session_kill` с тем же отбором и `keepSessionsUnlocked: true`.
- Дождаться пустой базы: `session_checkClosed`.
- Показать сеансы и соединения: `session_list` с `sessionConnections: true`.
