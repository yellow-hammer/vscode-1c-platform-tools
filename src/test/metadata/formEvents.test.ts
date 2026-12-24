import * as assert from 'node:assert/strict';
import { formEventChoices, formHandlerProcedures, formHandlerStub } from '../../features/metadata/formEvents';

suite('Обработчики управляемой формы', () => {
	test('имена событий поля совпадают с контекстным меню платформы', () => {
		const context = { type: 'InputField' };
		const events = formEventChoices([], context);
		assert.deepEqual(events.slice(0, 4).map((entry) => entry.nativeName),
			['ПриИзменении', 'НачалоВыбора', 'НачалоВыбораИзСписка', 'Очистка']);
		assert.equal(events.find((entry) => entry.name === 'AutoComplete')?.nativeName, 'АвтоПодбор');
	});

	test('перед закрытием форма получает сигнатуру платформы 8.3.8 и новее', () => {
		const stub = formHandlerStub('ПередЗакрытием', { type: 'Form', event: 'BeforeClose' });
		assert.match(stub ?? '', /^&НаКлиенте\nПроцедура ПередЗакрытием\(Отказ, ЗавершениеРаботы, ТекстПредупреждения, СтандартнаяОбработка\)/);
	});

	test('одноимённое событие выбора получает сигнатуру своего вида элемента', () => {
		assert.match(formHandlerStub('Выбор', { type: 'Table', event: 'Selection' }) ?? '',
			/Процедура Выбор\(Элемент, ВыбраннаяСтрока, Поле, СтандартнаяОбработка\)/);
		assert.match(formHandlerStub('Выбор', { type: 'CalendarField', event: 'Selection' }) ?? '',
			/Процедура Выбор\(Элемент, ВыбраннаяДата\)/);
	});

	test('серверное событие есть у таблицы динамического списка', () => {
		const context = { type: 'Table', dynamicList: true };
		assert.ok(formEventChoices([], context).some((choice) => choice.name === 'OnGetDataAtServer'));
		assert.ok(!formEventChoices([], { type: 'Table' }).some((choice) => choice.name === 'OnGetDataAtServer'));
		assert.match(formHandlerStub('ПриПолученииДанных', { ...context, event: 'OnGetDataAtServer' }) ?? '',
			/^&НаСервереБезКонтекста\nПроцедура ПриПолученииДанных\(ИмяЭлемента, Настройки, Строки\)/);
	});

	test('остальные серверные события формы остаются с контекстом', () => {
		assert.match(formHandlerStub('ПриСозданииНаСервере', { type: 'Form', event: 'OnCreateAtServer' }) ?? '',
			/^&НаСервере\nПроцедура ПриСозданииНаСервере\(/);
	});

	test('события записи привязаны к форме объекта', () => {
		assert.ok(!formEventChoices([], { type: 'Form' }).some((choice) => choice.name === 'BeforeWriteAtServer'));
		assert.ok(formEventChoices([], { type: 'Form', formKind: 'object' })
			.some((choice) => choice.name === 'BeforeWriteAtServer'));
	});

	test('в списке новой формы есть неназначенные клиентские и серверные события', () => {
		const events = formEventChoices([], { type: 'Form' });
		for (const name of ['OnCreateAtServer', 'OnOpen', 'URLProcessing', 'OnMainServerAvailabilityChange']) {
			assert.ok(events.some((event) => event.name === name && !event.handler && event.canCreate));
		}
	});

	test('шаблон начала выбора учитывает расширенное редактирование множественных значений', () => {
		const context = { type: 'InputField', event: 'StartChoice', compatibilityMode: 'VERSION_8_3_24' };
		assert.match(formHandlerStub('КодНачалоВыбора', context) ?? '',
			/КодНачалоВыбора\(Элемент, ДанныеВыбора, СтандартнаяОбработка\)/);
		assert.match(formHandlerStub('КодНачалоВыбора', { ...context, extendedMultipleValues: true }) ?? '',
			/КодНачалоВыбора\(Элемент, ДанныеВыбора, ВыборДобавлением, СтандартнаяОбработка\)/);
		assert.match(formHandlerStub('КодНачалоВыбора', {
			...context, compatibilityMode: 'Version8_3_22', extendedMultipleValues: true,
		}) ?? '', /КодНачалоВыбора\(Элемент, ДанныеВыбора, СтандартнаяОбработка\)/);
	});

	test('незнакомое записанное событие можно назначить существующей процедуре без шаблона', () => {
		const context = { type: 'InputField' };
		assert.ok(formEventChoices([{ name: 'NewPlatformEvent', handler: 'Обработчик' }], context)
			.some((choice) => choice.name === 'NewPlatformEvent' && choice.handler === 'Обработчик'));
		assert.equal(formHandlerStub('Обработчик', { ...context, event: 'NewPlatformEvent' }), undefined);
		assert.equal(formHandlerStub('Обработчик', { ...context, event: 'AutoComplete' }), undefined);
	});

	test('два вызова обработчика расширения представлены отдельными назначениями', () => {
		const choices = formEventChoices([
			{ name: 'OnOpen', handler: 'ПередОткрытием', callType: 'Before' },
			{ name: 'OnOpen', handler: 'ПослеОткрытия', callType: 'After' },
		], { type: 'Form' }).filter((choice) => choice.name === 'OnOpen');
		assert.deepEqual(choices.map(({ key, handler }) => [key, handler]), [
			['OnOpen.Before', 'ПередОткрытием'], ['OnOpen.After', 'ПослеОткрытия'],
		]);
	});

	test('выбор назначения показывает процедуры, включая английские и асинхронные объявления', () => {
		assert.deepEqual(formHandlerProcedures([
			'Процедура Русская(Отказ)',
			'КонецПроцедуры',
			'  Async Procedure English(Cancel)',
			'EndProcedure',
			'Функция Посчитать()',
			'КонецФункции',
			'// Процедура Комментарий()',
			'Процедура РУССКАЯ(Отказ)',
		].join('\r\n')), [
			{ name: 'Русская', line: 0 },
			{ name: 'English', line: 2 },
		]);
	});
});
