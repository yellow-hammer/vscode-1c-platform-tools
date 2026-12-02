import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
	applyChildNodeEdits,
	childNodeDtoList,
	childNodeKindLabel,
	childNodeTabs,
	findChildNode,
	fileChildPaletteProperties,
} from '../../features/properties/childNodePropertiesSpec';
import { paletteGroupsFromSpec } from '../../features/properties/propertyPaletteSpec';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const objectDto = {
	kind: 'catalog',
	internalName: 'Валюты',
	attributes: [
		{ name: 'НаименованиеПолное', synonym: 'Наименование валюты', comment: '', type: { types: ['xs:string'] } },
		{ name: 'Наценка', synonym: 'Наценка', comment: 'процент', type: { types: ['xs:decimal'] } },
	],
	tabularSections: [{ name: 'Представления', synonym: 'Представления', comment: '' }],
};

suite('Свойства узлов состава объекта', () => {
	test('палитра показывает тип формы и макета EDT из структуры владельца', () => {
		const fixture = JSON.parse(readFileSync(fixturePath('metadata', 'edt-file-child-structure.json'), 'utf8'));
		for (const [kind, list, property, type, label] of [
			['form', 'forms', 'formType', 'MANAGED', 'Тип формы'],
			['template', 'templates', 'templateType', 'DATA_COMPOSITION_SCHEMA', 'Тип макета'],
		] as const) {
			const structure = fixture[kind];
			const [child] = structure[list];
			assert.strictEqual(child[property], type);
			const { dto, tabs } = fileChildPaletteProperties(kind, child.name, structure, fixture.labels);
			const rows = paletteGroupsFromSpec(tabs, dto).flatMap((group) => group.rows);
			assert.deepStrictEqual(rows.map((row) => [row.label, row.value, row.readonly]), [
				['Имя', child.name, true],
				[label, fixture.labels.values[type], true],
			]);
			const missing = fileChildPaletteProperties(kind, 'УдалённыйУзел', structure, fixture.labels);
			assert.deepStrictEqual(paletteGroupsFromSpec(missing.tabs, missing.dto).flatMap((group) => group.rows)
				.map((row) => row.key), ['name']);
		}
	});

	test('вид узла определяет список DTO и подпись', () => {
		assert.strictEqual(childNodeDtoList('attribute'), 'attributes');
		assert.strictEqual(childNodeDtoList('tabularSection'), 'tabularSections');
		assert.strictEqual(childNodeDtoList('value'), 'enumValues');
		assert.strictEqual(childNodeDtoList('form'), undefined, 'у формы своих свойств в DTO объекта нет');
		assert.strictEqual(childNodeKindLabel('attribute'), 'Реквизит');
		assert.strictEqual(childNodeKindLabel('tabularAttribute'), 'Реквизит табличной части');
	});

	test('перерасчёт, таблица и куб описаны своими файлами: правки в палитре у них нет', () => {
		for (const kind of ['recalculation', 'table', 'cube']) {
			assert.strictEqual(childNodeDtoList(kind), undefined, kind);
		}
		assert.strictEqual(childNodeDtoList('command'), 'commands', 'команда лежит в составе целиком');
		const fields = childNodeTabs(false).flatMap((tab) => tab.groups.flatMap((group) => group.fields));
		assert.deepStrictEqual(
			fields.map((field) => [field.path, field.readonly]),
			[['name', true]],
			'видно только имя'
		);
	});

	test('узел находится по имени, один тип идёт значением для списка', () => {
		const node = findChildNode(objectDto, 'attributes', 'Наценка');

		assert.strictEqual(node?.synonym, 'Наценка');
		assert.strictEqual(node?.comment, 'процент');
		assert.strictEqual(node?.typeSingle, 'xs:decimal', 'тип правится списком, значение идёт как в XML');
	});

	test('нет такого узла - нет и свойств', () => {
		assert.strictEqual(findChildNode(objectDto, 'attributes', 'Нету'), undefined);
		assert.strictEqual(findChildNode(objectDto, 'dimensions', 'Наценка'), undefined);
	});

	test('правятся синоним, комментарий и тип, имя только показывается', () => {
		const node = findChildNode(objectDto, 'attributes', 'Наценка');
		const options = [{ value: 'xs:decimal', label: 'Число' }, { value: 'xs:string', label: 'Строка' }];
		const rows = new Map(
			paletteGroupsFromSpec(childNodeTabs(true, node, options), node).flatMap((g) => g.rows).map((r) => [r.key, r])
		);

		assert.strictEqual(rows.get('synonym')?.readonly, false);
		assert.strictEqual(rows.get('comment')?.readonly, false);
		assert.strictEqual(rows.get('name')?.readonly, true, 'переименование - отдельная операция');
		assert.strictEqual(rows.get('typeSingle')?.readonly, false, 'тип выбирается списком');
		assert.strictEqual(rows.get('typeSingle')?.kind, 'select');
	});

	test('у нередактируемого вида все строки только для чтения', () => {
		const rows = paletteGroupsFromSpec(childNodeTabs(false), { name: 'ФормаСписка' }).flatMap((g) => g.rows);

		assert.ok(rows.length > 0, 'имя всё равно показывается');
		assert.ok(rows.every((row) => row.readonly === true));
	});

	test('правка узла ложится в DTO объекта, остальное не трогается', () => {
		const next = applyChildNodeEdits(objectDto, 'attributes', 'Наценка', {
			synonym: 'Наценка на курс',
			comment: '',
			name: 'ДругоеИмя',
		}) as typeof objectDto;

		assert.strictEqual(next.attributes[1].synonym, 'Наценка на курс');
		assert.strictEqual(next.attributes[1].comment, '');
		assert.strictEqual(next.attributes[1].name, 'Наценка', 'имя через палитру не меняется');
		assert.strictEqual(next.attributes[0].synonym, 'Наименование валюты', 'соседний реквизит не тронут');
		assert.strictEqual(objectDto.attributes[1].synonym, 'Наценка', 'исходный DTO не меняется');
	});

	test('пропавший узел даёт пустой результат, а не порчу DTO', () => {
		assert.strictEqual(applyChildNodeEdits(objectDto, 'attributes', 'Нету', { synonym: 'X' }), undefined);
		assert.strictEqual(applyChildNodeEdits(objectDto, 'enumValues', 'Наценка', { synonym: 'X' }), undefined);
	});
});
