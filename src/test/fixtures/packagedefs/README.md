# packagedef для разбора описания пакета

На этих файлах проверяется `src/shared/packagedef.ts`.

| Файл | Что в нём важно |
|------|-----------------|
| `fs.packagedef` | имя, версия и `ВключитьФайл` |
| `json.packagedef` | `lib.config` вместо `ОпределяетКласс` |
| `1testrunner.packagedef` | версия вычисляется сценарием, `ИсполняемыйФайл` с именем команды |
| `mutatos.packagedef` | `ВерсияСреды`, обычные и `РазработкаЗависитОт` с версиями |
| `autumn.packagedef` | пакет и в `ЗависитОт`, и в `РазработкаЗависитОт`, `ОпределяетКласс`, `ОпределяетМодуль` |
| `oneunit.packagedef` | имя и версия вычисляются, `ИсполняемыйФайл` без имени команды |
| `gitsync.packagedef` | `ВерсияСреды` из переменной, переменная с тем же именем |
| `vanessa-runner.packagedef` | две команды для `src/main.os`. Из [packagedef](https://github.com/vanessa-opensource/vanessa-runner/blob/ffab87a9261e72ef8fe283fa7381b89782df9938/packagedef#L65-L110) взять вызовы `Имя` и `ИсполняемыйФайл` |
