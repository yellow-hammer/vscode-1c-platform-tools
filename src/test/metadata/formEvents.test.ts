import * as assert from 'node:assert/strict';
import { formEventChoices, formHandlerProcedures, formHandlerStub } from '../../features/metadata/formEvents';

suite('Обработчики управляемой формы', () => {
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
			/^&НаСервере\nПроцедура ПриПолученииДанных\(ИмяЭлемента, Настройки, Строки\)/);
	});

	test('события записи привязаны к форме объекта', () => {
		assert.ok(!formEventChoices([], { type: 'Form' }).some((choice) => choice.name === 'BeforeWriteAtServer'));
		assert.ok(formEventChoices([], { type: 'Form', formKind: 'object' })
			.some((choice) => choice.name === 'BeforeWriteAtServer'));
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
