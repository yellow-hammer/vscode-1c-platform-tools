# Фикстуры табличного документа

`border.json`: ответ `cf-spreadsheet-get` md-sparrow на макет `src/test/resources/spreadsheet/border.xml`
репозитория md-sparrow. У первой ячейки формат с рамкой `border` без рамок сторон, у второй формат
со своими рамками левой и нижней сторон без `border`.

Фикстуру использует `src/test/spreadsheet/spreadsheetHtml.node.ts`.

## Регенерация

Из корня клона md-sparrow после `./gradlew shadowJar`:

```bash
echo '{"op":"cf-spreadsheet-get","objectXml":"src/test/resources/spreadsheet/border.xml","schemaVersion":"V2_20"}' > params.json
java -Dstdout.encoding=UTF-8 -jar build/libs/md-sparrow-*-all.jar read-json --params params.json \
  | node -e "process.stdout.write(JSON.stringify(JSON.parse(require('fs').readFileSync(0, 'utf8')), null, '\t') + '\n')" \
  > "<клон расширения>/src/test/fixtures/spreadsheet/border.json"
```
