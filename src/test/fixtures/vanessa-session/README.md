# Ответы vanessa-runner в открытом сеансе Vanessa Automation

Вывод `vrunner test vanessa-mcp run` в проекте `ssl_3_1`, сеанс открыт командой `test vanessa-mcp start`.

- `run-failed.txt` - сценарий «Открытие списка валют» без подключённого клиента тестирования: JSON, затем строка `ОШИБКА` с фигурными скобками.
- `run-passed.txt` - тот же сценарий после прогона файла целиком.
- `status-stopped.json` и `cucumber-context.json` получены на БСП 20.12.2026. В открытом сеансе VA 1.2.043.52 запустите «Открытие списка валют повторно» из панели и вызовите `test_vanessaSessionStop` во время «Контекста». Сохраните поля ответа `test_vanessaSessionStatus` для того же runId и отчёт `build/out/cucumber/CucumberJson.json`. В отчёте успели пройти три шага подготовки.
- `status-stopped-after-step.json` получен из `test_vanessaSessionStatus` после отмены запущенного из панели сценария на той же БСП. В отличие от `status-stopped.json` в ответе есть и шаг на строке 23. В обоих ответах у шагов оставлены номер строки, текст и статус.
- `stop-progress.json` содержит два последовательных ответа VA 1.2.043.52 на этой БСП. Включите асинхронный запуск с интервалом 3 с, вызовите `stop_scenario` на строке 15. Снимите `get_vanessa_automation_state` и `get_test_results` сразу и после завершения шага. Сохраните поля в формате `vrunner test vanessa-mcp status`. В первом ответе `isRunning` уже равно `false`, но `finishedAt` ещё пусто.

- `state-running.json` содержит версии, runId и признаки состояния из ответа `get_vanessa_automation_state` при прогоне «Открытие списка валют повторно» на тестовой БСП в `ssl_3_1_edt`. Для повторения вызовите `test_vanessaSessionRun` с `wait: false` и возьмите поля из `state` в `test_vanessaSessionStatus` до завершения прогона.

Путь проекта заменён на `C:\project`.

`VAParams.json` - настройки Vanessa Automation проекта `ssl_3_1` (`tools/VAParams.json`): из них пишется копия для сеанса.

Файл `features/Справочники/Валюты.feature` и отчёт `cucumber-file.json` взяты из тестовой копии БСП в `ssl_3_1`. Для повторения запустите файл целиком из панели «Тестирование» в открытом сеансе VA и возьмите `build/out/cucumber/CucumberJson.json`. В отчёте путь проекта заменён на `C:\project`.

Регенерация (из корня `ssl_3_1`, сеанс открыт):

```sh
oscript_modules/bin/vrunner test vanessa-mcp run --settings autumn-properties.json --feature-path features/Справочники/Валюты.feature --scenario "Открытие списка валют" > run.txt 2>&1
```
