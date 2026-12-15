import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { fixturePath } from '../fixtures/helpers/fixturePath';

interface Rights {
	row(name: string): unknown;
	refreshDependencies(): void;
	checked(row: unknown, right: string): boolean;
	hasRights(row: unknown): boolean;
	toggle(row: unknown, right: string, value: boolean): void;
}

suite('Права роли', () => {
	const file = path.resolve(fixturePath(), '../../../resources/webview/metadata-object-rights.js');
	const window = {} as {
		metadataObjectRights: {
			role(objects: unknown[], labels: object, edits: Map<string, boolean>, flag: (name: string) => boolean): Rights;
		};
	};
	vm.runInNewContext(readFileSync(file, 'utf8'), { window }, { filename: file });
	const { role, attributeRole, deniedRead, readUpdate, labels, reportName } = JSON.parse(readFileSync(fixturePath('metadata', 'role-rights.json'), 'utf8'));

	test('фильтр учитывает умолчание, явный запрет сохраняется при переключении флага', () => {
		let byDefault = role.setForNewObjects;
		const state = window.metadataObjectRights.role(role.objects, labels, new Map(), () => byDefault);
		const goods = state.row(role.objects[0].name);
		assert.ok(state.hasRights(goods));
		assert.ok(state.checked(goods, 'Read'));
		assert.ok(!state.checked(goods, 'Delete'));
		assert.ok(!state.checked(goods, 'Posting'));
		byDefault = false;
		assert.ok(!state.hasRights(goods));
		assert.ok(!state.checked(goods, 'Read'));
		byDefault = true;
		assert.ok(!state.checked(goods, 'Delete'));
		state.toggle(goods, 'Read', false);
		assert.ok(!state.checked(goods, 'ViewDataHistory'));
		assert.ok(state.checked(goods, 'UpdateDataHistorySettings'));
		byDefault = false;
		state.refreshDependencies();
		byDefault = true;
		state.refreshDependencies();
		assert.ok(!state.checked(goods, 'Read'));
		assert.ok(!state.checked(goods, 'ViewDataHistory'));
	});

	test('запрет чтения с ограничением исключает зависимые права по умолчанию', () => {
		const edits = new Map<string, boolean>();
		let byDefault = false;
		const state = window.metadataObjectRights.role([deniedRead], labels, edits, () => byDefault);
		const goods = state.row(deniedRead.name);
		byDefault = true;
		state.refreshDependencies();
		const granted = labels.rightsByKind.Catalog.filter((right: string) => state.checked(goods, right));
		assert.deepStrictEqual(granted, ['UpdateDataHistorySettings']);
		assert.strictEqual(edits.size, 0);
	});

	test('недоступное право не меняет роль, зависимости учитывают вид объекта', () => {
		const edits = new Map<string, boolean>();
		const state = window.metadataObjectRights.role(role.objects, labels, edits, () => false);
		const goods = state.row(role.objects[0].name);
		state.toggle(goods, 'Posting', true);
		assert.strictEqual(edits.size, 0);
		state.toggle(goods, 'View', true);
		assert.ok(state.checked(goods, 'Read'));
		state.toggle(goods, 'Read', false);
		assert.strictEqual(edits.size, 0);
		const report = state.row(reportName);
		state.toggle(report, 'View', true);
		assert.ok(state.checked(report, 'Use'));
		assert.ok(!state.checked(report, 'Read'));
	});

	test('переключение умолчания и выдача права в любом порядке дают одинаковый черновик', () => {
		const object = role.objects[0].name;
		const expected = ['Read', 'Update', 'Delete', 'View', 'Edit', 'InteractiveDelete'];
		for (const flagFirst of [false, true]) {
			let byDefault = role.setForNewObjects;
			const edits = new Map<string, boolean>();
			const state = window.metadataObjectRights.role(role.objects, labels, edits, () => byDefault);
			const goods = state.row(object);
			if (!flagFirst) {
				state.toggle(goods, 'InteractiveDelete', true);
			}
			byDefault = false;
			state.refreshDependencies();
			if (flagFirst) {
				state.toggle(goods, 'InteractiveDelete', true);
			}
			assert.deepStrictEqual(labels.rightsByKind.Catalog.filter((name: string) => state.checked(goods, name)), expected);
			assert.deepStrictEqual(edits, new Map(expected.map((right) => [object + ' ' + right, true])));
		}
	});

	test('после повторной выгрузки можно снять право просмотра реквизита', () => {
		const edits = new Map<string, boolean>();
		const state = window.metadataObjectRights.role(attributeRole.objects, labels, edits, (name) => attributeRole[name]);
		const object = attributeRole.objects[0].name;
		const price = state.row(object);
		assert.ok(state.checked(price, 'View'));
		assert.ok(!state.checked(price, 'Edit'));
		state.toggle(price, 'View', false);
		assert.deepStrictEqual(edits, new Map([[object + ' View', false]]));
		state.toggle(price, 'Edit', true);
		assert.ok(state.checked(price, 'View'));
		assert.deepStrictEqual(edits, new Map([[object + ' Edit', true]]));
	});

	test('без словаря зависимостей снятие чтения снимает и изменение', () => {
		const edits = new Map<string, boolean>();
		const state = window.metadataObjectRights.role([readUpdate], { ...labels, requiresByKind: undefined }, edits, () => false);
		state.toggle(state.row(readUpdate.name), 'Read', false);
		assert.deepStrictEqual(edits, new Map([
			[readUpdate.name + ' Read', false],
			[readUpdate.name + ' Update', false]
		]));
	});
});
