# Накладная на перемещение

В `invoice.json` сохранены SHA-256 копии макета БСП 3.1 и срез ответа
`cf-spreadsheet-get`. Причина запрета правки взята у исходного макета на поддержке. В строке 22 после очистки подписи «Отпустил» ячейку 1
можно править, а ячейка 4 содержит только оформление. Координаты отсчитываются
от нуля. Строки 8 и 16 используют разные наборы колонок.

Для обновления запустите из корня расширения с путём к репозиторию md-sparrow
в `MD` и к собранному JAR в `JAR`.

```bash
dir=$(mktemp -d)
file="$dir/Template.xml"
sourceFile="$MD/fixtures/ssl31/src/cf/Documents/_ДемоПеремещениеТоваров/Templates/ПФ_MXL_НакладнаяНаПеремещение/Ext/Template.xml"
cp "$sourceFile" "$file"
jq -n --arg file "$sourceFile" '{op:"cf-support-object-get", objectXml:$file}' > "$dir/support.json"
reason=$(java -jar "$JAR" read-json --params "$dir/support.json" | jq -r '.reason')
jq -n --arg file "$file" '{op:"cf-spreadsheet-get", objectXml:$file, schemaVersion:"V2_20"}' > "$dir/get.json"
jq '.op="cf-spreadsheet-set-cell" | .payloadJson=({row:22, column:1, text:"", parameter:false} | tojson)' \
  "$dir/get.json" > "$dir/clear.json"
java -jar "$JAR" apply-mutation --params "$dir/clear.json"
java -jar "$JAR" read-json --params "$dir/get.json" |
  jq --tab --arg reason "$reason" --arg version "$(sha256sum "$file" | cut -d' ' -f1)" '{
    version: $version,
    readonlyReason: $reason,
    sheet: (
      .rows |= map(select(.index==8 or .index==16 or .index==22) | .cells |= map(select(.editable or .column==4))) |
      .areas |= map(select(.name=="Заголовок" or .name=="Товар" or .name=="Подписи")) |
      .merges |= map(select(.row==8 or .row==16 or .row==22))
    )
  }' > src/test/fixtures/spreadsheet/invoice.json
```

## Общая рамка

В `border.json` у параметров «ИмяРаздела» и «ФормулировкаВопроса» в строках 8 и 10 макета «МакетОтветы» разные общие рамки.
Индекс 0 соответствует линии толщиной 2, индекс 1 — толщиной 1.

```bash
file="$MD/fixtures/ssl31/src/cf/Reports/АнализОпроса/Templates/МакетОтветы/Ext/Template.xml"
params=$(mktemp)
jq -n --arg file "$file" '{op:"cf-spreadsheet-get", objectXml:$file, schemaVersion:"V2_20"}' > "$params"
java -jar "$JAR" read-json --params "$params" |
  jq --tab '{rowCount, columnSets: .columnSets[:1], lines, formats: .formats[:17],
    rows: [.rows[] | select(.index==8 or .index==10)],
    merges: [.merges[] | select(.row==8 or .row==10)]}' > src/test/fixtures/spreadsheet/border.json
```
