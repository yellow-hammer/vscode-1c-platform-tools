# Разбор feature-файлов

Примеры воспроизведения [#805](https://github.com/yellow-hammer/vscode-1c-platform-tools/issues/805).

- В `examples-ru.feature` и `examples-en.feature` использованы названия секций из [словаря Vanessa Automation](https://github.com/Pr-Mex/vanessa-automation/blob/b0cb6ca7983413918d48c4cfd820d058983a8603/lib/Keywords/keywords.json). Теги таблицы примеров не входят в теги сценария.
- В `docstrings.feature` параметр с указанием языка оформлен как в [тесте Vanessa Automation](https://github.com/Pr-Mex/vanessa-automation/blob/b0cb6ca7983413918d48c4cfd820d058983a8603/features/Support/Templates/FeatureReader/ПроверкаМногострочныхПараметров01.feature). Внутри каждого параметра есть разделитель другого вида.

Для проверки запустите `npm run compile`, затем `npx --no-install vscode-test --grep featureParser`.
