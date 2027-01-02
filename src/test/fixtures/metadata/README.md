# Фикстуры дерева метаданных

Ответы md-sparrow на маленькие проекты, чтобы дерево в тестах строилось
из того же JSON, что приходит в панель.

## dynamic-list/Form.xml

Срез формы списка справочника «Валюты» из БСП 3.1, выгрузка 1C:Конфигуратор 2.20.
В `ssl_3_1` на ревизии `4a7dadde` взят файл `src/cf/Catalogs/Валюты/Forms/ФормаСписка/Ext/Form.xml`.
Команда `sed -n '1,2p;263,311p;349p' Form.xml` оставляет корневой элемент и реквизит «Список»
с произвольным запросом и настройками порядка.

## name-synonyms.json

Автозаполнение синонима справочника в Конфигураторе 8.3.27.2214. В пустой базе
последовательно вводили имена из ключей и записывали синоним после выхода из поля имени.

## validate-dump-with-snapshot.json

Срез ответа `md-sparrow` до отключения проверок снимка версий. В пустую выгрузку 2.19
добавили справочник командой `add-md-object` с `type=CATALOG` и `autoName=true`.
В копии пропустили каталог `Catalogs` и положили `ConfigDumpInfo.xml` из выгрузки
расширения БСП 3.1 формата 2.20 с тестовым справочником. Выполнили
`read-json --params params.json` с `op=cf-validate-dump` и путём к копии в `cfRoot`.
Из ответа оставили по одной находке каждого вида. В расширении должна остаться
только ошибка отсутствующего файла.

## journal-commands.json

В Конфигураторе 8.3.27.2214 на копии БСП открыта форма списка журнала
`_ДемоЖурналВсехДокументов`. На панель формы перенесли команду «Создать по параметру»,
на панель списка дважды перенесли одноимённую команду таблицы. В свойстве «Параметр»
выбрали три разных документа. В фикстуре оставлены список выбора в порядке Конфигуратора,
основная таблица, обе командные панели и три кнопки из ответа `cf-form-content-get` после выгрузки.

## service-structure.json

Срезы `cf-md-object-structure-get` из БСП 3.1 для `HTTPServices/Биллинг.xml`,
`WebServices/RemoteAdministrationOfExchange.xml` и `Sequences/_ДемоДвижениеТоваров.xml`.
Вызов `md-sparrow read-json --params params.json` с полями `op`, `objectXml`
и `schemaVersion: "V2_20"`. Для одноимённых файлов `.mdo` из проекта 1C:EDT
с пустой версией схемы состав совпал. Оставили два шаблона с методом «Добавить»
и две операции, одна из них без параметров.

## journal-list-bar.json

В той же форме журнала в Конфигураторе 8.3.27.2214 на скрытую командную панель списка
перетащили «Создать по параметру» и «Обновить». После сохранения и выгрузки через
`ibcmd infobase config export` получили `md-sparrow cf-form-content-get <Form.xml> -v V2_20`.
Оставили положение панели таблицы, автозаполнение и привязки кнопок.

## standard-button-drops.json

Конфигуратор 8.3.27.2214, копия БСП. В общей форме `НастройкаКомандПечати`
перенесли все стандартные команды дерева на его панель. В списке плана обмена
`_ДемоАвтономнаяРабота` перенесли в том числе «Обновить» с таблицы на форму
и «Скопировать» с формы на таблицу. Из выгрузки ИБ взяли имена панелей, кнопок
и ссылки на команды. Для воспроизведения оставили тип данных и панели до переноса
из ответов `cf-form-content-get` для дерева и списка плана обмена
`_ДемоОбменВРаспределеннойИнформационнойБазе`.

Из формы выбора справочника `_ДемоМестаХранения` оставили две панели и кнопки
«Создать». На верхнюю перенесли команду формы, на нижнюю с источником «Форма»
перенесли команду списка. Конфигуратор сохранил автозаполнение нижней панели.

## form-fill-checking.json

Срезы ответа `md-sparrow read-json` для `cf-form-content-get` с указанием `configurationXml`.
Оставлены пути проверки заполнения, привязки полей и явные настройки автоотметки.
В `fixtures/ssl31/src/cf` взяты `Catalogs/_ДемоМестаХранения/Forms/ФормаЭлемента/Ext/Form.xml`
и `CommonForms/НастройкаОтправкиSMS/Ext/Form.xml`. В `fixtures/ssl31-edt/ssl31/src` взяты
`Catalogs/_ДемоКонтрагенты/Forms/ФормаЭлемента/Form.form` и
`CommonForms/ДобавлениеЭлектроннойПодписиИзФайла/Form.form`.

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

## subsystems.json

Ответы `cf-md-subsystem-tree` для основной конфигурации и двух расширений
`workspace-templates/full-1c-project` и фрагмент «_ДемоАнкетирование»
из `fixtures/ssl31-edt/ssl31` в md-sparrow. В EDT оставлены два дочерних узла
и первая ссылка состава каждого узла. Пути записаны относительно проекта,
`sourceId` и `sourceLabel` взяты из `project-metadata-tree`.

## subsystem-visibility.json

Срез `fixtures/ssl31/src/cf` из md-sparrow. В копии
`Subsystems/_ДемоАнкетирование/Ext/CommandInterface.xml` дополните
`Visibility` первой команды двумя `xr:Value` из `Visible` формы
`Documents/_ДемоПоступлениеТоваров/Forms/ФормаДокумента/Ext/Form.xml`
для ролей «РедактированиеРеквизитовОбъектов» и «ПолныеПрава».

Выполните `java -jar md-sparrow-*-all.jar read-json --params params.json`
с `op: "cf-md-subsystem-command-interface-get"`, `schemaVersion: "V2_20"`
и путём к `Subsystems/_ДемоАнкетирование.xml` в `objectXml`.
Оставьте первые две записи `visibility` и `CommonCommand._ДемоПанельОтчетовАнкетирование`
из `contentCommands` под ключом `contentCommand`.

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


## command-interface-order.json

Модель вкладки «Командный интерфейс» для подсистемы «_ДемоАдресныйКлассификатор»
из БСП 3.1. Для регенерации прочитайте её через `cf-md-subsystem-command-interface-get`
в md-sparrow, в записях `order` перенесите `value` в `group`. Подпись этой группы
возьмите из `commandGroups` в `ui-labels.json`.

## catalog-without-file-children.json

Срез ответов `cf-md-object-get` и `cf-md-object-structure-get` для пустого справочника
`snapshots/2.22/cf-bare-objects/Catalogs/Справочник1.xml` из samples-1c-platform.
Фикстура проверяет доступность вкладок с пустыми списками форм и макетов.

Для регенерации вызовите `java -jar md-sparrow-*-all.jar read-json --params params.json`
с каждой из двух операций в поле `op`. В `objectXml` укажите путь к описанию справочника,
в `schemaVersion` укажите `V2_22`. Из первого ответа сохраните `kind`, `internalName`,
`catalog` и `attributes` под ключом `props`. Из второго сохраните `kind`, `forms` и
`templates` под ключом `structure`.

## catalog-tabular-synonyms.json

В БСП 3.1 выполните `md-sparrow cf-md-object-get -v=V2_20 src/cf/Catalogs/_ДемоНоменклатура.xml`.
Сохраните имена и синонимы всех реквизитов табличной части «Представления» и реквизита «Артикул» самого справочника.
Тест проверяет, что смена синонима «Артикула» в табличной части не затрагивает одноимённый реквизит справочника.

## role-rights.json

В md-sparrow выполните `java -jar md-sparrow-*-all.jar read-json --params params.json`
для трёх значений `op`. В `role` сохраните ответ `cf-role-rights-get` с путём к
`src/test/resources/object-rights/cf/Roles/Администратор.xml` в `objectXml`.
В копии той же конфигурации для `Roles/Кладовщик.xml` снимите `Read` у `Catalog.Товары`
через `apply-mutation --params params.json` с операцией `cf-role-rights-set`.
В `deniedRead` сохраните этот объект из ответа `cf-role-rights-get`.
Для `attributeRole` у Кладовщика разрешите `View` для `Catalog.Товары.Attribute.Цена`.
После загрузки и повторной выгрузки через 1С сохраните из `cf-role-rights-get`
флаги роли и строку этого реквизита.
В `labels` оставьте из `cf-enum-labels` права и зависимости
(`rightsByKind`, `requiresByKind`) для `Catalog`, `Report` и `Attribute`.
В `reportName` запишите `object` из `cf-object-rights-get` для
`fixtures/ssl31/src/cf/Reports/УниверсальныйОтчет.xml`.

## file-child-properties.json

Срезы `cf-md-object-get` для основного макета СКД отчёта
`Reports/_ДемоДинамикаИзмененийФайлов` из `fixtures/ssl31/src/cf`, формы
`Forms/ФормаОтчета.xml` из `snapshots/2.22/external-files/empty-full-objects/ВнешнийОтчет1/ВнешнийОтчет1`
и `CommonTemplates/ОбщийМакет1.xml` из `snapshots/2.22/cf-dcs`.
Снимки из `snapshots` лежат в `fixtures/samples-1c-platform` репозитория md-sparrow.
Для регенерации вызовите `read-json --params params.json` с операцией `cf-md-object-get`,
путём к описанию в `objectXml` и `schemaVersion: "V2_22"`. Сохраните поля
`kind`, `internalName`, `synonym`, `comment`, `languageCode`, `scalars` и `scalarMeta`.

## git-changes.json

Снимок `repository.state` из `vscode.git` при `git.untrackedChanges: separate`.
В тестовом репозитории с копиями `workspace-templates/full-1c-project`
и `projectLayout/edt-workspace/ssl31` переименуйте через `git mv` подсистему
первого расширения, измените модуль формы списка «Валюты» и добавьте
в каталог «Справочник1» новый модуль объекта без индексации. Сохраните
пути из `uri`, `originalUri` и `renameUri` относительно корня репозитория.

## edt-file-child-structure.json

Выгрузка `fixtures/ssl31-edt/ssl31/src` репозитория md-sparrow. Для регенерации
вызовите `read-json --params params.json` с операцией `cf-md-object-structure-get`
и путём к `.mdo` справочника «Валюты» или отчёта «_ДемоДинамикаИзмененийФайлов»
в `objectXml`. Сохраните запись «ФормаСписка» из `forms` и запись
«ОсновнаяСхемаКомпоновкиДанных» из `templates`. Из ответа `cf-enum-labels`
сохраните подписи типов под ключом `labels`.

## object-rights.json

Два ответа `cf-object-rights-get` для справочника «Товары» из
`src/test/resources/object-rights` в md-sparrow. В копии `cf` замените
`Roles/Кладовщик/Ext/Rights.xml` одноимённым файлом из `after-edits-2`.
До и после замены выполните `java -jar md-sparrow-*-all.jar read-json --params params.json`
с `op` выше и путём к `Catalogs/Товары.xml` из копии в `objectXml`.
В `before` и `after` сохраните поле `object` и записи «Гость» и «Кладовщик» из `roles`.

## currency-list-form.json

Срез формы списка справочника «Валюты» из БСП для проверки порядка элементов,
допустимых контейнеров и привязок к данным. Для регенерации выполните
`java -jar md-sparrow-*-all.jar read-json --params params.json` для операций
`cf-form-content-get` и `cf-form-item-kinds`. В обоих запросах укажите
`schemaVersion: "V2_20"` и путь к `Catalogs/Валюты/Forms/ФормаСписка/Ext/Form.xml`
в поле `formXml`. В дереве оставьте узлы с идентификаторами из среза, сохраняя
их порядок, вложенность, привязки и признак `attached`. В `catalog` сохраните
описания поля ввода, кнопки, таблицы и страницы вместе с допустимыми родителями.

## common-module-methods.json

В БСП 3.1 выполните `md-sparrow cf-md-object-get -v=V2_20 <файл>` для
`ScheduledJobs/ЗагрузкаКурсовВалют.xml` и
`EventSubscriptions/ПриОтправкеДанныхПодчиненному/ПриОтправкеДанныхПодчиненному.mdo`.
Сохраните значения `scheduledJob.methodName`, `eventSubscription.event` и `eventSubscription.handler`.

## subsystem-appearance.json

В копии БСП 3.1 у подсистемы `_ДемоАнкетирование` выберите общую картинку
`_ДемоРазделАнкетирование48`, укажите русское пояснение «Анкеты и проведение опросов».
Загрузите в ИБ и выгрузите конфигурацию. Выполните `md-sparrow cf-md-object-get -v=V2_20 <файл>`
для `Subsystems/_ДемоАнкетирование.xml` и исходного `CommonAttributes/КомментарийЯзык1.xml`.
Сохраните имя, вид, язык, картинку, пояснения и три настройки выбора.

### form-table-commands.json

Из ответа `md-sparrow cf-form-content-get -v=V2_22 EXAMPLES/Form3/Ext/Form.xml`
взяты таблица «ИтогиПоВыплатамАванс» и её автоматическая панель.
Набор `tableCommandBar.ObjectTablePart` получен командой `md-sparrow cf-form-standard-commands` версии 0.9.0.
