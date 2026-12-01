# Ответы vanessa-runner в открытом сеансе Vanessa Automation

Вывод `vrunner test vanessa-mcp run` в проекте `ssl_3_1`, сеанс открыт командой `test vanessa-mcp start`.

- `run-failed.txt` - сценарий «Открытие списка валют» без подключённого клиента тестирования: JSON, затем строка `ОШИБКА` с фигурными скобками.
- `run-passed.txt` - тот же сценарий после прогона файла целиком.

Путь проекта заменён на `C:\project`.

`VAParams.json` - настройки Vanessa Automation проекта `ssl_3_1` (`tools/VAParams.json`): из них пишется копия для сеанса.

Регенерация (из корня `ssl_3_1`, сеанс открыт):

```sh
oscript_modules/bin/vrunner test vanessa-mcp run --settings autumn-properties.json --feature-path features/Справочники/Валюты.feature --scenario "Открытие списка валют" > run.txt 2>&1
```
