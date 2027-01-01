import * as assert from 'node:assert';
import { resolveBslPathFromMetadata } from '../../features/diagnostics/metadataPathResolver';

suite('metadataPathResolver', () => {
	// Имена модулей из вывода /CheckConfig 8.3.27.2214.
	for (const [metadataPath, file] of [
		['Бот.Бот1.Модуль', 'Bots/Бот1/Ext/Module.bsl'],
		['СервисИнтеграции.СервисИнтеграции1.Модуль', 'IntegrationServices/СервисИнтеграции1/Ext/Module.bsl'],
		['Константа.Константа1.МодульМенеджераЗначения', 'Constants/Константа1/Ext/ValueManagerModule.bsl'],
		['Справочник.Справочник1.Команда.Команда1.МодульКоманды', 'Catalogs/Справочник1/Commands/Команда1/Ext/CommandModule.bsl'],
	]) {
		test(metadataPath, () => {
			assert.strictEqual(resolveBslPathFromMetadata(metadataPath), file);
			assert.strictEqual(resolveBslPathFromMetadata(metadataPath, 'edt'), file.replace('/Ext/', '/'));
		});
	}

	test('общий модуль → CommonModules/.../Ext/Module.bsl', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщийМодуль.РаботаСФайлами.Модуль'),
			'CommonModules/РаботаСФайлами/Ext/Module.bsl'
		);
	});

	test('HTTP-сервис → HTTPServices/.../Ext/Module.bsl', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('HTTPСервис.Биллинг.Модуль'),
			'HTTPServices/Биллинг/Ext/Module.bsl'
		);
	});

	test('общая форма → CommonForms/.../Ext/Form/Module.bsl', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщаяФорма.ВыборПутиКАрхивуФайловТомов.Форма'),
			'CommonForms/ВыборПутиКАрхивуФайловТомов/Ext/Form/Module.bsl'
		);
	});

	test('подчинённая форма справочника → Forms/.../Ext/Form/Module.bsl', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('Справочник.Файлы.Форма.ФормаЭлемента.Форма'),
			'Catalogs/Файлы/Forms/ФормаЭлемента/Ext/Form/Module.bsl'
		);
	});

	test('подчинённая форма обработки → DataProcessors/.../Forms/...', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('Обработка.Сканирование.Форма.НастройкаСканирования.Форма'),
			'DataProcessors/Сканирование/Forms/НастройкаСканирования/Ext/Form/Module.bsl'
		);
	});

	test('модуль менеджера и модуль объекта', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('Справочник.Файлы.МодульМенеджера'),
			'Catalogs/Файлы/Ext/ManagerModule.bsl'
		);
		assert.strictEqual(
			resolveBslPathFromMetadata('Документ.ЗаказПокупателя.МодульОбъекта'),
			'Documents/ЗаказПокупателя/Ext/ObjectModule.bsl'
		);
	});

	test('справка и неизвестные типы не раскладываются в .bsl', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщаяФорма._ДемоМоиНастройки.Справка'),
			undefined
		);
		assert.strictEqual(resolveBslPathFromMetadata('НеизвестныйТип.Имя.Модуль'), undefined);
		assert.strictEqual(resolveBslPathFromMetadata('Справочник'), undefined);
		// У справочника нет одиночного Ext/Module.bsl
		assert.strictEqual(resolveBslPathFromMetadata('Справочник.Файлы.Модуль'), undefined);
	});

	test('EDT: общий модуль без каталога Ext', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщийМодуль.РаботаСФайлами.Модуль', 'edt'),
			'CommonModules/РаботаСФайлами/Module.bsl'
		);
	});

	test('EDT: модуль объекта лежит в каталоге объекта', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('Справочник.Файлы.МодульОбъекта', 'edt'),
			'Catalogs/Файлы/ObjectModule.bsl'
		);
	});

	test('EDT: форма объекта без Ext/Form', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('Справочник.Файлы.Форма.ФормаЭлемента.Форма', 'edt'),
			'Catalogs/Файлы/Forms/ФормаЭлемента/Module.bsl'
		);
	});

	test('EDT: общая форма', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщаяФорма.ВыборПути.Форма', 'edt'),
			'CommonForms/ВыборПути/Module.bsl'
		);
	});

	test('формат по умолчанию — выгрузка конфигуратора', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщийМодуль.РаботаСФайлами.Модуль'),
			resolveBslPathFromMetadata('ОбщийМодуль.РаботаСФайлами.Модуль', 'designer')
		);
	});
	test('общая команда: файл CommandModule.bsl в обеих раскладках', () => {
		// Сверено с живыми проектами: у общей команды модуль называется иначе
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщаяКоманда.ОткрытьЖурнал.Модуль'),
			'CommonCommands/ОткрытьЖурнал/Ext/CommandModule.bsl'
		);
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщаяКоманда.ОткрытьЖурнал.Модуль', 'edt'),
			'CommonCommands/ОткрытьЖурнал/CommandModule.bsl'
		);
	});

	test('общая команда: суффикс МодульКоманды', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('ОбщаяКоманда.ОткрытьЖурнал.МодульКоманды', 'edt'),
			'CommonCommands/ОткрытьЖурнал/CommandModule.bsl'
		);
	});

	test('веб-сервис и HTTP-сервис остаются на Module.bsl', () => {
		assert.strictEqual(
			resolveBslPathFromMetadata('WebСервис.Обмен.Модуль', 'edt'),
			'WebServices/Обмен/Module.bsl'
		);
		assert.strictEqual(
			resolveBslPathFromMetadata('HTTPСервис.Биллинг.Модуль', 'edt'),
			'HTTPServices/Биллинг/Module.bsl'
		);
	});
});
