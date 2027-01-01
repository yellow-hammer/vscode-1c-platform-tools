# Метки в комментариях

`comments.os` воспроизводит [#838](https://github.com/yellow-hammer/vscode-1c-platform-tools/issues/838) и содержит многострочный литерал с комментарием между строками. Тест сканирует один текст как модуль BSL и OneScript.

`oscript src/test/fixtures/todo/comments.os` выводит строку запроса. В ней остаются обе строки с двойным слешем после `|`.
