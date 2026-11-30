# Фикстуры дерева метаданных

Ответы md-sparrow на маленькие проекты, чтобы дерево в тестах строилось
из того же JSON, что приходит в панель.

## unsupported-extension-tree.json

Ответ `md-sparrow project-metadata-tree` на проект `fixtures/unsupported-extension` из md-sparrow:
основная конфигурация 2.20, расширение `New` того же формата и расширение `Old` формата 2.9,
которое библиотека не читает. У `Old` в ответе `schemaSupported: false` и пустой `groups`.
Используется в `src/test/metadata/metadataTreeView.test.ts`.

`projectRoot` заменён на `fixture://unsupported-extension`, чтобы фикстура не зависела от машины.

### Регенерация

```bash
java -jar md-sparrow-*-all.jar project-metadata-tree <md-sparrow>/fixtures/unsupported-extension --pretty
```

## prometheus-library.json, prometheus.packagedef

Ответ `md-sparrow onescript-library` на проект [yellow-hammer/prometheus](https://github.com/yellow-hammer/prometheus)
и его `packagedef`. Классы и модули лежат в `src/Классы` и `src/Модули`, `packagedef` объявляет их же.
Используются в `src/test/metadata/oneScriptLibrary.test.ts`.

### Регенерация

```bash
java -jar md-sparrow-*-all.jar onescript-library <prometheus> --pretty > prometheus-library.json
cp <prometheus>/packagedef prometheus.packagedef
```

## Контроллеры и программы OneScript

Снимок `prometheus-metrics-controllers.json` берётся из
[yellow-hammer/prometheus-metrics](https://github.com/yellow-hammer/prometheus-metrics/tree/7facebd).
Выполните `onescript-library` для корня репозитория и оставьте контроллеры и файлы,
от которых зависит их обнаружение. Время изменения в снимке замените на нули.

`onescript-app-template.packagedef` взят из
[шаблона приложения](https://github.com/oscript-library/oscript-app-template/blob/f1fc642/packagedef).
Путь программы задан строкой, имя команды вычисляется.
