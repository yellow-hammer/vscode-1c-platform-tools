# Отчёты Depos

Для пересборки нужен Depos 0.9.0. Запускайте команды в копии проекта с исходниками. `upgrade` меняет `packagedef`.

```sh
depos check --manifest packagedef --engine auto --format json --output check.json
depos doctor --manifest packagedef --strict --format json --output doctor.json
depos upgrade --manifest packagedef --engine 2.0.0 --target latest -f native-errors,autumn --format json --output upgrade.json
```

| Файл | Исходные данные и параметры |
| --- | --- |
| `check`, `doctor` | Установить `opm install -l depos@0.9.0`, скопировать содержимое `oscript_modules/ip` (0.2.0) в корень проекта. Для дерева оставить метаданные `errors` и `asserts`. У `doctor --strict` ожидается код 1. |
| `upgrade` | Копия манифеста пакета `depos@0.8.0`. Команда выше подбирает новую версию `native-errors`, но не находит `autumn`. |
| `check-unresolved`, `check-snapshot`, `check-dynamic` | Выполнить `check` в каталогах `1commands`, `snapshot`, `dynamic`. |
| `*-empty` | Взять [packagedef-no-deps](https://github.com/Stivo182/depos/tree/v0.9.0/tests/fixtures) как `packagedef`. Для `doctor` убрать `--strict`, для `upgrade` оставить `--engine auto --target latest`. |
| `doctor-usage` | В тех же фикстурах Depos взять `ПроектСоСтруктурнымиРекомендациями`. Вместо `--strict` указать `--checks usage -x redundant,move_to_dev,implicit_dev,stale,root,transitive_candidate`. |
| `doctor-corrupted` | `ПроектСПоврежденнымиПакетами`, `--checks installed -x empty-version,invalid-version,invalid-xml`. |
| `doctor-context` | `ПроектДляАнализа`, `--checks usage -x '/^(?!missing_manifests_present_src_tests$).+/'`. |
| `check-error` | Запустить `check` на `yard@1.14.0` с версией среды `1.6`. |
| `restore-failed` | В копии `ip` без прав записи в файл `packagedef` выполнить `upgrade --engine auto --target latest -f errors` с теми же параметрами отчёта. |

При ошибке сохранить stdout. Заменить абсолютный путь к проекту на `/project`, имя резервной копии на `packagedef_backup`.
