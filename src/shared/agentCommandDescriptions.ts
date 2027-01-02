/**
 * Описания команд для агента.
 *
 * Заголовки команд рассчитаны на палитру и меню, где строка должна быть
 * короткой, а объект действия понятен из категории и места вызова. Агент
 * видит команду вне этого контекста: «Конфигурацию» или «Удалить кэш» ему
 * ничего не говорят. Здесь для таких команд лежит развёрнутое описание,
 * которое подставляется вместо заголовка при выдаче списка инструментов MCP.
 *
 * Команды, у которых заголовок и так самодостаточен, в таблице не нужны.
 */

/** Описание команды для списка инструментов MCP. */
export interface AgentCommandDescription {
	/** Что делает команда: одна фраза, понятная без интерфейса. */
	title: string;
	/** Раздел, к которому команда относится. */
	category: string;
}

const TESTING = '1С: Тестирование';
const INFOBASE = '1С: Информационная база';
const CONFIGURATION = '1С: Конфигурация';
const EXTENSIONS = '1С: Расширения';
const EXTERNAL = '1С: Внешние файлы';
const DEPENDENCIES = '1С: Зависимости';
const LAUNCH = '1С: Запуск';
const ENVIRONMENT = '1С: Окружение';
const SESSIONS = '1С: Сеансы';
const PIPELINES = '1С: Пайплайны';
const SERVER = '1С: Автономный сервер';
const PROJECT = '1С: Проект';
const ODATA = '1С: OData';
const EDT = '1С: EDT';
const ONESCRIPT = '1С: OneScript';
const DCS = '1С: Схема компоновки данных';

const INITIALIZE_PROJECT = 'Создать packagedef в каталоге из обязательного projectPath. Варианты каталогов есть в candidates у project_list. Новый проект станет текущим. Вложенный каталог без своей конфигурации останется частью родительского проекта. Существующий packagedef не перезаписывается.';

/** Описания команд, чей заголовок вне интерфейса непонятен. */
export const AGENT_COMMAND_DESCRIPTIONS: Record<string, AgentCommandDescription> = {
	// Команды, которых нет в палитре: заголовка у них нет вовсе
	'1c-platform-tools.env.status': {
		title: 'Показать состояние запуска: версия vanessa-runner, активный профиль, файл настроек, строка подключения к ИБ, вид проекта projectKind (designer, edt, onec, onescript), выбранное окружение (.env-файлы и имена переменных без значений), цепочки pipelines (id, name, description)',
		category: ENVIRONMENT,
	},
	'1c-platform-tools.epf.run': {
		title: 'Запустить внешнюю обработку или отчёт в Предприятии: путь в параметре execute, строка запуска в параметре command',
		category: LAUNCH,
	},
	'1c-platform-tools.env.refreshVersion': {
		title: 'Определить версию vanessa-runner заново',
		category: ENVIRONMENT,
	},

	// Тестирование: в палитре хватает названия фреймворка, агенту нужно действие
	'1c-platform-tools.test.xunit': {
		title: 'Запустить тесты xUnit; результат берётся из jUnit-отчёта прогона',
		category: TESTING,
	},
	'1c-platform-tools.test.vanessa': {
		title: 'Запустить сценарии Vanessa Automation; результат берётся из отчёта прогона',
		category: TESTING,
	},
	'1c-platform-tools.test.addVanessaMcp': {
		title: 'Добавить MCP Vanessa Automation в тестовые расширения: скачать релиз с GitHub и разобрать его в исходный код. В базу загружает «Загрузить тестовые расширения»',
		category: TESTING,
	},
	'1c-platform-tools.test.vanessaSessionStart': {
		title: 'Открыть сеанс Vanessa Automation с сервером MCP: 1С запускается один раз, дальше сценарии выполняет test_vanessaSessionRun; в базе нужно расширение MCP Vanessa Automation',
		category: TESTING,
	},
	'1c-platform-tools.test.vanessaSessionRun': {
		title: 'Выполнить файл .feature (featurePath) или один сценарий (scenario) в открытом сеансе Vanessa Automation выбранного профиля. При wait: false сохранить runId из data',
		category: TESTING,
	},
	'1c-platform-tools.test.vanessaSessionStatus': {
		title: 'Состояние открытого сеанса Vanessa Automation и результаты последнего прогона (runId)',
		category: TESTING,
	},
	'1c-platform-tools.test.vanessaSessionStop': {
		title: 'Остановить прогон в открытом сеансе Vanessa Automation. Передайте runId из test_vanessaSessionRun для проверки перед остановкой. Сеанс остаётся открытым',
		category: TESTING,
	},
	'1c-platform-tools.test.yaxunitSessionRun': {
		title: 'Запустить модуль YAxUnit (modulePath) или его методы (methods). Первый запуск из активной ИБ оставляет 1С открытой. Повтор передаёт сохранённый текст модуля в тот же сеанс. В data.source возвращается infobase или module.',
		category: TESTING,
	},
	'1c-platform-tools.test.yaxunit': {
		title: 'Запустить тесты YAxUnit; результат берётся из jUnit-отчёта прогона',
		category: TESTING,
	},
	'1c-platform-tools.test.mutatos': {
		title: 'Запустить мутационное тестирование OneScript: mutatos из зависимостей проекта правит исходники проекта по одной мутации и гоняет тесты OneUnit; в ответе индекс мутаций, число мутантов по исходам и выжившие мутанты с позициями, отчёты JSON, HTML и XML ложатся в каталог результатов сборки',
		category: TESTING,
	},
	'1c-platform-tools.test.onescript': {
		title: 'Запустить тесты OneScript',
		category: TESTING,
	},
	'1c-platform-tools.syntaxCheck.run': {
		title: 'Запустить синтаксический контроль конфигурации; ошибки возвращаются списком с путями к модулям',
		category: TESTING,
	},
	'1c-platform-tools.test.allure': {
		title: 'Построить отчёт Allure по результатам прогона. При ожидании возвращается путь к отчёту без открытия браузера',
		category: TESTING,
	},
	'1c-platform-tools.test.loadExtensions': {
		title: 'Загрузить тестовые расширения в ИБ из исходного кода: YAxUnit и расширение с тестами; параметр extensions отбирает нужные',
		category: TESTING,
	},
	'1c-platform-tools.test.compileExtensions': {
		title: 'Собрать тестовые расширения из исходного кода в *.cfe в каталоге результатов сборки; параметр extensions отбирает нужные',
		category: TESTING,
	},
	'1c-platform-tools.test.dumpExtensions': {
		title: 'Выгрузить установленные тестовые расширения из ИБ в исходный код: перенос существующего расширения с тестами под контроль версий',
		category: TESTING,
	},
	'1c-platform-tools.test.decompileExtensions': {
		title: 'Разобрать собранные тестовые *.cfe в исходный код тестовых расширений: так раскладывают полученный со стороны YAxUnit.cfe; параметр extensions отбирает нужные',
		category: TESTING,
	},
	'1c-platform-tools.test.addYaxunit': {
		title: 'Добавить YAxUnit в тестовые расширения: скачать последний стабильный релиз YAxUnit.cfe с GitHub и разобрать его в исходный код',
		category: TESTING,
	},
	'1c-platform-tools.test.compileEpf': {
		title: 'Собрать обработки с тестами из исходного кода',
		category: TESTING,
	},
	'1c-platform-tools.test.decompileEpf': {
		title: 'Разобрать обработки с тестами в исходный код',
		category: TESTING,
	},
	'1c-platform-tools.test.validateEdt': {
		title: 'Проверить проект EDT и вернуть результат; на выгрузке конфигуратора и на vanessa-runner 2 команда отказывает',
		category: TESTING,
	},
	'1c-platform-tools.edt.import': {
		title: 'Импортировать выгрузку конфигуратора вместе с расширениями в проект 1C:EDT. Имя проекта передайте в projectName',
		category: EDT,
	},
	'1c-platform-tools.edt.export': {
		title: 'Выгрузить проект 1C:EDT в XML в подкаталог cf-designer каталога сборки',
		category: EDT,
	},
	'1c-platform-tools.edt.validate': {
		title: 'Проверить проект EDT и показать замечания в Problems; таблица в ответ не входит',
		category: EDT,
	},
	'1c-platform-tools.test.configure': {
		title: 'Включить или выключить тестовые фреймворки в панели тестирования (параметр frameworks)',
		category: TESTING,
	},

	// Информационная база
	'1c-platform-tools.infobase.updateDb': {
		title: 'Обновить конфигурацию базы данных из конфигурации ИБ',
		category: INFOBASE,
	},
	'1c-platform-tools.infobase.runUpdateHandlers': {
		title: 'Выполнить обработчики обновления в Предприятии после смены конфигурации',
		category: INFOBASE,
	},
	'1c-platform-tools.infobase.initialize': {
		title: 'Инициализировать данные в информационной базе',
		category: INFOBASE,
	},
	'1c-platform-tools.infobase.dumpDt': {
		title: 'Выгрузить информационную базу в файл .dt',
		category: INFOBASE,
	},
	'1c-platform-tools.infobase.restoreDt': {
		title: 'Восстановить базу ibConnection из файла dtFile. Перед заменой содержимого получите согласие пользователя',
		category: INFOBASE,
	},
	'1c-platform-tools.infobase.blockExternalResources': {
		title: 'Запретить информационной базе работу с внешними ресурсами',
		category: INFOBASE,
	},

	// Сеансы: подключение к кластеру берётся из профиля запуска, поэтому в
	// описании только параметры разового вызова
	'1c-platform-tools.session.lock': {
		title: 'Запретить начало сеансов серверной информационной базы; подключение к кластеру берётся из профиля запуска, в вызове можно задать lockMessage (сообщение пользователю), accessCode (код допуска), lockStart и lockEnd (время блокировки, только vanessa-runner 2.x)',
		category: SESSIONS,
	},
	'1c-platform-tools.session.unlock': {
		title: 'Разрешить начало сеансов серверной информационной базы; параметр accessCode - код допуска',
		category: SESSIONS,
	},
	'1c-platform-tools.session.kill': {
		title: 'Завершить сеансы серверной информационной базы; параметры sessionFilter (например appid=Designer|name=Администратор), sessionFilterMode (ONLY, OFF, EXCEPT), keepSessionsUnlocked (не запрещать начало новых сеансов), а также sessionRetry и sessionTimeout - число попыток и ожидание, пока зависшие сеансы завершатся (только 3.x)',
		category: SESSIONS,
	},
	'1c-platform-tools.session.lockJobs': {
		title: 'Запретить выполнение регламентных заданий в серверной информационной базе: запрет входа сам по себе задания не останавливает',
		category: SESSIONS,
	},
	'1c-platform-tools.session.unlockJobs': {
		title: 'Разрешить выполнение регламентных заданий в серверной информационной базе',
		category: SESSIONS,
	},
	'1c-platform-tools.session.checkClosed': {
		title: 'Проверить, что сеансов нет: при найденных сеансах команда завершается ошибкой; параметры sessionFilter, sessionFilterMode и sessionTimeout - ожидание, пока сеансы закончатся (только 3.x)',
		category: SESSIONS,
	},
	'1c-platform-tools.session.list': {
		title: 'Показать сеансы информационной базы с детализацией; параметры sessionFilter, sessionFilterMode и sessionConnections (дополнительно показать соединения ИБ). Доступно только в vanessa-runner 3.x',
		category: SESSIONS,
	},

	// Конфигурация и расширения: каталоги настраиваются, поэтому в описании
	// говорится о смысле, а не о конкретном пути
	'1c-platform-tools.cf.load': {
		title: 'Загрузить конфигурацию в ИБ из исходного кода проекта',
		category: CONFIGURATION,
	},
	'1c-platform-tools.infobase.initFromSrc': {
		title: 'Загрузить конфигурацию в пустую ИБ из исходного кода проекта',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.loadIncrement': {
		title: 'Загрузить изменения конфигурации в ИБ. Параметр sha используется только в vanessa-runner 2.x',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.loadByList': {
		title: 'Загрузить в ИБ объекты конфигурации по списку из objlist.txt',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.loadFile': {
		title: 'Загрузить конфигурацию в ИБ из файла .cf',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.dump': {
		title: 'Выгрузить конфигурацию ИБ в исходный код проекта',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.dumpIncrement': {
		title: 'Выгрузить изменения конфигурации в исходный код',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.unload': {
		title: 'Выгрузить конфигурацию ИБ в файл .cf',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.makeDist': {
		title: 'Выгрузить конфигурацию поставки в файл .cf',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.compile': {
		title: 'Собрать файл .cf из исходного кода конфигурации, без загрузки в ИБ',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cf.decompile': {
		title: 'Разобрать файл .cf в исходный код конфигурации, без обращения к ИБ',
		category: CONFIGURATION,
	},
	'1c-platform-tools.cfe.initializeFromIb': {
		title: 'Создать в src/cfe каталоги расширений ИБ, которых ещё нет в проекте',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.load': {
		title: 'Загрузить расширения в ИБ из исходного кода проекта',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.loadIncrement': {
		title: 'Загрузить изменения расширений в ИБ с помощью vanessa-runner 3 или новее',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.loadByList': {
		title: 'Загрузить в ИБ объекты расширений по списку из objlist.txt',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.loadFile': {
		title: 'Загрузить расширения в ИБ из файлов .cfe',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.dump': {
		title: 'Выгрузить расширения ИБ в исходный код проекта; пустой каталог расширений заполняется по списку из базы',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.dumpIncrement': {
		title: 'Выгрузить изменения расширений в исходный код',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.unload': {
		title: 'Выгрузить расширения ИБ в файлы .cfe; при пустом src/cfe имена берутся из базы',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.compile': {
		title: 'Собрать файлы .cfe из исходного кода расширений, без загрузки в ИБ',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.decompile': {
		title: 'Разобрать файлы .cfe в исходный код расширений, без обращения к ИБ',
		category: EXTENSIONS,
	},
	'1c-platform-tools.cfe.updateDb': {
		title: 'Обновить расширения, уже установленные в информационной базе',
		category: EXTENSIONS,
	},

	// Внешние файлы
	'1c-platform-tools.epf.compileProcessor': {
		title: 'Собрать внешние обработки из исходного кода',
		category: EXTERNAL,
	},
	'1c-platform-tools.epf.decompileProcessor': {
		title: 'Разобрать внешние обработки в исходный код',
		category: EXTERNAL,
	},
	'1c-platform-tools.epf.compileReport': {
		title: 'Собрать внешние отчёты из исходного кода',
		category: EXTERNAL,
	},
	'1c-platform-tools.epf.decompileReport': {
		title: 'Разобрать внешние отчёты в исходный код',
		category: EXTERNAL,
	},
	'1c-platform-tools.epf.addBspRegistration': {
		title: 'Добавить регистрацию БСП в модуль внешней обработки или отчёта по пути objectPath к описанию объекта',
		category: EXTERNAL,
	},
	'1c-platform-tools.epf.clearCache': {
		title: 'Удалить кэш разбора внешних обработок и отчётов',
		category: EXTERNAL,
	},


	// Зависимости и задачи
	'1c-platform-tools.dependencies.initializePackagedef': {
		title: INITIALIZE_PROJECT,
		category: DEPENDENCIES,
	},
	'1c-platform-tools.dependencies.initializeProjectStructure': {
		title: 'Создать каталоги проекта',
		category: DEPENDENCIES,
	},
	'1c-platform-tools.dependencies.install': {
		title: 'Установить зависимости проекта по packagedef',
		category: DEPENDENCIES,
	},
	'1c-platform-tools.dependencies.remove': {
		title: 'Удалить установленные зависимости проекта',
		category: DEPENDENCIES,
	},
	'1c-platform-tools.dependencies.check': {
		title: 'Показать версии зависимостей из packagedef: что установлено и какая версия доступна',
		category: DEPENDENCIES,
	},
	'1c-platform-tools.dependencies.doctor': {
		title: 'Найти проблемы зависимостей: пакет не установлен, версия не совпадает, конфликт',
		category: DEPENDENCIES,
	},
	'1c-platform-tools.dependencies.upgrade': {
		title: 'Записать в packagedef более новые версии зависимостей. dependencyTarget обязателен: latest, minor или patch. packageName ограничивает один пакет. Пакеты не ставит',
		category: DEPENDENCIES,
	},
	'1c-platform-tools.dependencies.updateOpm': {
		title: 'Обновить пакетный менеджер',
		category: DEPENDENCIES,
	},
	'1c-platform-tools.dependencies.installOscript': {
		title: 'Установить OneScript',
		category: DEPENDENCIES,
	},
	'1c-platform-tools.package.build': {
		title: 'Собрать пакет OneScript',
		category: ONESCRIPT,
	},
	'1c-platform-tools.package.install': {
		title: 'Установить собранный пакет OneScript',
		category: ONESCRIPT,
	},
	'1c-platform-tools.package.push': {
		title: 'Опубликовать пакет OneScript',
		category: ONESCRIPT,
	},

	// Запуск платформы: vrunner отдаёт управление сразу после старта
	'1c-platform-tools.run.enterprise': {
		title: 'Запустить 1С:Предприятие на активном профиле; результат - удалось ли стартовать, окно платформы остаётся у пользователя',
		category: LAUNCH,
	},
	'1c-platform-tools.run.designer': {
		title: 'Запустить Конфигуратор на активном профиле; результат - удалось ли стартовать, окно платформы остаётся у пользователя',
		category: LAUNCH,
	},

	// Пайплайны: цепочки команд из .1cpt/pipelines.json
	'1c-platform-tools.pipelines.run': {
		title: 'Запустить пайплайн - граф шагов из .1cpt/pipelines.json; параметр pipeline - идентификатор или название цепочки, без него команда не выполняется; profile и environment - профиль и окружение на этот прогон вместо выбранных в редакторе, заданные в самом пайплайне сильнее; шаги идут по связям, упавший шаг без ветки error останавливает свою ветку, шаг с подтверждением в неинтерактивном запуске завершается ошибкой; возвращается пошаговый отчёт',
		category: PIPELINES,
	},

	// Автономный сервер: заголовки короткие, объект действия виден из категории
	'1c-platform-tools.server.start': {
		title: 'Запустить автономный сервер ibsrv на текущей информационной базе',
		category: SERVER,
	},
	'1c-platform-tools.server.stop': {
		title: 'Остановить автономный сервер ibsrv',
		category: SERVER,
	},
	'1c-platform-tools.server.restart': {
		title: 'Перезапустить автономный сервер ibsrv',
		category: SERVER,
	},
	'1c-platform-tools.server.showLogs': {
		title: 'Показать журнал автономного сервера ibsrv',
		category: SERVER,
	},
	'1c-platform-tools.server.debug': {
		title: 'Запустить отладку через автономный сервер ibsrv при включённой настройке server.debug',
		category: SERVER,
	},
	'1c-platform-tools.server.openInBrowser': {
		title: 'Открыть публикацию в браузере может только пользователь. Адрес доступен через env_status',
		category: SERVER,
	},
	'1c-platform-tools.server.selectServices': {
		title: 'Сервисы для публикации выбирает пользователь в меню автономного сервера',
		category: SERVER,
	},

	// Стандартный интерфейс OData: данные базы и состав интерфейса
	'1c-platform-tools.odata.query': {
		title: 'Запрос к данным информационной базы через стандартный интерфейс OData: resource - набор (Catalog_Номенклатура), элемент (Catalog_Номенклатура(guid\'…\')) или $metadata; method GET (по умолчанию), POST - создание, PATCH - изменение переданных полей, PUT - замена элемента целиком (поля не из body сбрасываются), DELETE; выборка параметрами filter, select, expand, orderby, top, skip; тело записи в body. Адрес - автономный сервер проекта или своя публикация из параметра url, учётная запись - из профиля запуска. POST, PUT, PATCH и DELETE меняют данные: вызывайте их только по явной просьбе пользователя. Возвращается код HTTP, тело ответа и понятная ошибка',
		category: ODATA,
	},
	'1c-platform-tools.odata.setup': {
		title: 'Показать состав OData или изменить его через include и exclude (Справочник.Номенклатура или Catalog_Номенклатура). При available: true вернуть и доступные объекты проекта. С settingsFile или ibConnection состав читает служебная обработка в указанной базе. Для неё нужны административные права, сервер этой базы может временно остановиться.',
		category: ODATA,
	},

	// Схема компоновки данных: команды правят файл макета без панели редактора
	'1c-platform-tools.dcs.read': {
		title:
			'Прочитать модель схемы компоновки данных. path: файл содержимого макета (Templates/<Имя>/Ext/Template.xml выгрузки конфигуратора, Template.dcs проекта EDT или описание макета рядом), относительный путь считается от корня проекта; без variant в ответе список вариантов настроек, с variant настройки названного варианта; последний ключ модели typeCompositions содержит составы определяемых типов и характеристик из типов значений полей, вычисляемых полей и параметров (source: UUID из typeIds с name либо cfg:DefinedType.X или cfg:Characteristic.X, плюс types и typeSets), по ним поле такого типа разыменовывается через точку и связывается со справочником состава; ключа нет, если составов нет или макет вне выгрузки конфигурации',
		category: DCS,
	},
	'1c-platform-tools.dcs.apply': {
		title:
			'Применить одну правку схемы компоновки данных и вернуть свежую модель. path: файл содержимого макета; op: операция из белого каталога правок (наборы данных, поля, связи, вычисляемые поля, ресурсы, параметры, варианты настроек, автозаполнение полей по запросу, добавление и удаление макета владельца); params: поля операции как у сообщений редактора; тип значения поля, вычисляемого поля и параметра задаётся в payload.valueType формой valueType из dcs.read, допустимые новые типы перечисляет dcs.typeDictionary; неизвестная операция отклоняется со списком доступных',
		category: DCS,
	},
	'1c-platform-tools.dcs.validate': {
		title:
			'Проверить схему компоновки данных: разбор модели и строгая XSD-проверка с поправками на платформу. path: файл содержимого макета; в ответе ошибки с позициями, где валидатор их знает',
		category: DCS,
	},
	'1c-platform-tools.dcs.typeDictionary': {
		title:
			'Словарь типов значений схемы компоновки данных: то, что можно записать новым типом в valueType правок dcs.apply (поля наборов, вычисляемые поля, параметры). path: файл содержимого макета; в ответе примитивы, «любая ссылка» формата файла (cfg:AnyIBRef в выгрузке конфигуратора, cfg:AnyRef в EDT), виды ссылок с объектами конфигурации, характеристики и определяемые типы с UUID; вне выгрузки конфигурации configurationFound: false, только примитивы и «любая ссылка»',
		category: DCS,
	},
	'1c-platform-tools.dcs.query': {
		title:
			'Запрос набора схемы компоновки данных моделью конструктора запроса. action: parse разбирает text или текст набора (path: файл содержимого макета, dataSet: имя набора верхнего уровня или путь «Объединение/Дочерний»), в ответе model, diagnostics и selfCheck (ok: false значит, что сборка не повторяет текст и править его моделью нельзя); у источника модели virtualTable это имя виртуальной таблицы (в том числе Границы последовательности: Последовательность.X.Границы, Sequence.X.Boundaries, без параметров), params это параметры в скобках (у критерия отбора КритерийОтбора.X(&Значение) они есть, а virtualTable нет), однословное Константы это общая таблица констант, а не временная таблица пакета; build собирает текст по model (lang ru|en, eol), неизменённые запросы пакета выходят исходным текстом, изменённые собираются заново без своих комментариев (в ответе comments.dropped, при потере предупреждение); apply записывает в набор text или model одним пакетом, как ОК конструктора: текст, объявление недостающих &-параметров (только имя, тип не задаётся) и автозаполнение полей, если оно включено у набора (autofill переопределяет); пустой текст не записывается; отказ называет номер и имя операции, файл тогда не меняется',
		category: DCS,
	},
	'1c-platform-tools.dcs.templateAdd': {
		title:
			'Добавить владельцу макет со схемой компоновки данных, как это делает конфигуратор. ownerPath: описание владельца (отчёт, обработка и другие виды с макетами, Configuration.xml или Configuration.mdo для общего макета); name: имя макета; makeMain: true назначает его основной схемой отчёта; создаются описание и содержимое макета и строка в составе владельца',
		category: DCS,
	},
	'1c-platform-tools.dcs.templateRemove': {
		title:
			'Удалить у владельца макет со схемой компоновки данных. ownerPath: описание владельца; name: имя макета; удаляются описание, каталог содержимого и строка состава, ссылка на основную схему очищается',
		category: DCS,
	},

	// Окружение
	'1c-platform-tools.env.selectProfile': {
		title: 'Переключить активный профиль запуска (параметр profile)',
		category: ENVIRONMENT,
	},
	'1c-platform-tools.env.selectEnvironment': {
		title: 'Выбрать окружение запуска из .env.<имя> для всех запусков проекта (параметр environment; пустая строка выбирает окружение по умолчанию, только общие .env и .env.local)',
		category: ENVIRONMENT,
	},
	'1c-platform-tools.env.clearOverrides': {
		title: 'Сбросить временные параметры запуска активного профиля',
		category: ENVIRONMENT,
	},

	// Проекты окна: команды без projectPath выполняются в текущем проекте
	'1c-platform-tools.project.list': {
		title: 'Показать проекты 1С в окне VS Code (каталоги с packagedef и подпроекты): корень, имя, вид проекта (kind: designer или edt по формату исходного кода 1С, onec без исходного кода, onescript), формат и имя конфигурации, именованный профиль и окружение, какой проект текущий; отдельно папки и конфигурации без packagedef. Команды без projectPath выполняются в текущем проекте',
		category: PROJECT,
	},
	'1c-platform-tools.project.select': {
		title: 'Сделать проект текущим: параметр root - корень проекта из списка проектов, неизвестный корень даёт ошибку со списком. Выбор меняется и у пользователя, следующие команды без projectPath выполняются в этом проекте; projectPath у других команд текущий проект не меняет',
		category: PROJECT,
	},
	'1c-platform-tools.project.initialize': {
		title: INITIALIZE_PROJECT + ' Пустой каталог получает описание проекта 1С, каталог с файлами .os или каталогами классов и модулей получает описание пакета OneScript.',
		category: PROJECT,
	},
};

/**
 * Возвращает описание команды для агента.
 *
 * @param commandId - Идентификатор команды расширения
 * @returns Описание или undefined, если хватает заголовка из package.json
 */
export function agentCommandDescription(commandId: string): AgentCommandDescription | undefined {
	return AGENT_COMMAND_DESCRIPTIONS[commandId];
}
