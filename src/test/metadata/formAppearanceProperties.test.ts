import * as assert from 'node:assert/strict';
import { formItemProperties } from '../../features/metadata/formViewerPanel';
import { formAppearanceChange } from '../../features/metadata/formAppearanceProperties';

suite('Оформление элементов управляемой формы', () => {
	test('цвет из DTO виден в палитре как редактируемое значение', () => {
		const color = { variant: 'rgb', color: '#A0B1C2' };
		const item = { type: 'InputField', id: '1', structuredProperties: { BackColor: color } };
		const state = formItemProperties(item, {
			InputField: [{ name: 'BackColor', kind: 'color', values: ['rgb', 'style'] }],
		});
		const row = state.groups.flatMap(({ rows }) => rows).find(({ key }) => key === 'BackColor');
		assert.equal(row?.kind, 'list');
		assert.equal(row?.readonly, false);
		assert.equal(row?.summary, '#A0B1C2');
		assert.deepEqual(JSON.parse(row?.value ?? 'null'), color);
	});

	test('у шрифта в палитре видны размер и начертание', () => {
		const font = { variant: 'absolute', faceName: 'Arial', height: 11.5, bold: true, strikeout: true };
		const item = { type: 'LabelDecoration', id: '1', structuredProperties: { Font: font } };
		const state = formItemProperties(item, {
			LabelDecoration: [{ name: 'Font', kind: 'font', values: ['absolute'] }],
		});
		const row = state.groups.flatMap(({ rows }) => rows).find(({ key }) => key === 'Font');
		assert.equal(row?.summary, 'Arial, 11.5 пт, полужирный, зачёркнутый');
	});

	test('оформление без поддерживаемых вариантов отображается только для чтения', () => {
		const state = formItemProperties({ type: 'Form', properties: { BackColor: 'style:FormBackColor' } }, {
			Form: [{ name: 'BackColor', kind: 'color', values: [] }],
		});
		const row = state.groups.flatMap(({ rows }) => rows).find(({ key }) => key === 'BackColor');
		assert.equal(row?.readonly, true);
		assert.equal(row?.summary, 'style:FormBackColor');
	});

	test('цвет записывается типизированным значением, сброс удаляет свойство', () => {
		const green = { variant: 'rgb', color: '#008000' };
		assert.deepEqual(formAppearanceChange('color', ['rgb'], JSON.stringify(green)), { structuredValue: green });
		assert.deepEqual(formAppearanceChange('color', ['rgb'], ''), { value: null });
		assert.throws(() => formAppearanceChange('color', ['style'], JSON.stringify(green)), /недоступен/);
	});

	test('встроенная картинка только показывается, ссылки на картинки записываются без XML', () => {
		const picture = { variant: 'common', reference: 'Логотип' };
		assert.deepEqual(formAppearanceChange('picture', ['common'], JSON.stringify(picture)), { structuredValue: picture });
		const item = { type: 'PictureDecoration', id: '1', structuredProperties: { Picture: { variant: 'unsupported' } } };
		const state = formItemProperties(item, {
			PictureDecoration: [{ name: 'Picture', kind: 'picture', values: ['standard', 'common'] }],
		});
		const row = state.groups.flatMap(({ rows }) => rows).find(({ key }) => key === 'Picture');
		assert.equal(row?.readonly, true);
		assert.equal(row?.summary, 'Картинка из файла формы');
	});
});
