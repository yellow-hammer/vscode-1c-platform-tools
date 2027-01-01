---
name: 1c-platform-tools-dependencies
description: Зависимости и структура проекта 1С и OneScript. Используй, когда пользователь просит установить зависимости, инициализировать packagedef, создать каталоги проекта, установить или выбрать версию OneScript, обновить opm, собрать или установить пакет OneScript, проверить версии зависимостей, диагностику пакетов или обновить версии в packagedef.
---

# Зависимости и проект: команды и MCP

При проверке зависимостей начни с доступности MCP и `deps_check`. Для диагностики используй `deps_doctor`. Различай отсутствие интерпретатора, opm, depos и пакетов проекта. Ошибка проверки или пустой ответ не подтверждают отсутствие пакета. При запросе о версиях сохрани манифест и окружение без изменений.

| Задача | Command ID | MCP | wait: true |
|---|---|---|---|
| Создать packagedef | `1c-platform-tools.dependencies.initializePackagedef` | `deps_initPackagedef` | результат |
| Создать packagedef (команда проекта) | `1c-platform-tools.project.initialize` | `project_init` | результат |
| Создать каталоги проекта | `1c-platform-tools.dependencies.initializeProjectStructure` | `deps_initProjStruct` | без исхода |
| Установить OneScript | `1c-platform-tools.dependencies.installOscript` | `deps_installOscript` | без исхода |
| Обновить пакетный менеджер | `1c-platform-tools.dependencies.updateOpm` | `deps_updateOpm` | без исхода |
| Установить зависимости | `1c-platform-tools.dependencies.install` | `deps_install` | без исхода |
| Проверить версии зависимостей | `1c-platform-tools.dependencies.check` | `deps_check` | результат |
| Диагностика зависимостей | `1c-platform-tools.dependencies.doctor` | `deps_doctor` | результат |
| Обновить версии | `1c-platform-tools.dependencies.upgrade` | `deps_upgrade` | результат |
| Удалить зависимости | `1c-platform-tools.dependencies.remove` | `deps_remove` | без исхода |
| Собрать пакет OneScript | `1c-platform-tools.package.build` | `package_build` | результат |
| Установить собранный пакет | `1c-platform-tools.package.install` | `package_install` | результат |
| Опубликовать пакет | `1c-platform-tools.package.push` | `package_push` | результат |
| Настроить Git | `1c-platform-tools.dependencies.setupGit` | нет | |

`project_init` и `deps_initPackagedef` создают `packagedef` в каталоге из обязательного `projectPath`. Пустой каталог получает описание проекта 1С, каталог со скриптами `.os` или каталогами классов и модулей получает описание пакета OneScript. Существующий файл не перезаписывается. Для Execute Command можно передать каталог в `root`.

Новый проект становится текущим. Вложенный каталог без своей конфигурации остаётся частью родительского проекта. Если команда сообщила об этом, перед загрузкой сверь указанный в ответе проект с целевым.

`deps_initProjStruct` у проекта OneScript создаёт каталоги `src/Классы`, `src/Модули`, `tests` и `tests/oscript.cfg`. Программу он не создаёт: файл `src/main.os` и строка `.ИсполняемыйФайл` добавляются отдельно. У проекта 1С — каталоги шаблона и README. Существующие файлы не перезаписываются. Класс клади в `src/Классы`, модуль в `src/Модули`: объявление в `packagedef` дописывает инициализация каталогов. Исход в ответ не входит.

При порученной подготовке `deps_install` ставит зависимости из `packagedef`. Если нет самого OneScript, для его установки используй `deps_installOscript`. У этих команд нет структурированного итога. Дождись завершения в терминале и повтори `deps_check`. Без MCP для локальных зависимостей пакета доступен `opm install --dev -l`.

Для `deps_check`, `deps_doctor` и `deps_upgrade` используй `wait: true`. Сверяй `data.packages` с манифестом и установленными версиями, учитывай `via` и проблемы. `deps_doctor` также проверяет использование пакетов в коде .os. Для depos нужен OneScript от 2.2.0. Ищи depos сначала в oscript_modules проекта, затем в установке OneScript. Если он недоступен, сообщи, что именно не удалось проверить.

Для обновления версий через `deps_upgrade` нужен depos от 0.9.0. Передай `dependencyTarget` (`latest`, `minor` или `patch`) и при необходимости `packageName`. Команда меняет только манифест. Установка новых версий выполняется отдельно.

Движок OneScript у каждого проекта свой: `components.path.oscript`; установка OVM, выбранная для проекта; движок машины (текущая установка OVM, иначе `oscript` из PATH), если он не ниже `ВерсияСреды` в `packagedef`; иначе установка версии из `ВерсияСреды` (если такой нет, самая новая той же старшей версии, но не ниже). Если подходящей установки нет, остаётся движок машины, и opm откажется ставить пакет: скажи человеку, что нужна версия не ниже `ВерсияСреды`. Версию проекта выбирает человек в палитре; `deps_installOscript` ставит версию рядом с остальными, а машину переключает только первая установка, когда `current` OVM ещё нет. Движок по пути агент задаёт настройкой `components.path.oscript`.

`package_build` собирает `<Имя>-<Версия>.ospx` по `packagedef` в `build/out/ospx` и возвращает путь в `artifact`. `package_install` ставит пакет в движок проекта (`opm install -f`). `package_push` публикует его (`opm push`). Перед публикацией сверь канал и сервер opm, включая OPM_HUB_CHANNEL и OPM_HUB_MIRROR. Значение токена не выводи. Обе команды заново ищут архив версии из `packagedef`, иначе берут самый новый. Перед вызовом сверь выбор с нужным файлом. При несовпадении остановись.

`1c-platform-tools.dependencies.setupGit` открывает мастер и агенту недоступен. Ответ: «Команда открывает окна VS Code и недоступна агенту. Мастер настройки git выполняется пользователем; для агента настройте git командами git config.» Настраивай git командами git.

## Примеры

- Установить объявленные пакеты текущего проекта через `deps_install`.
- Нет oscript: `deps_installOscript`, затем `deps_install`.
- Новый каталог сделать проектом: `project_init` с `projectPath`.
- Для сборки вызови `package_build` с `wait: true` и проверь `artifact`. Для проверки у отдельного потребителя установи этот архив локально через `opm install -l -f <файл.ospx>` и проверь публичный API. Для установки в движок проекта служит `package_install`.
- Узнать версии через `deps_check` с `wait: true`. При несовместимом ответе сверь версии OneScript и depos и фактическую схему результата.
