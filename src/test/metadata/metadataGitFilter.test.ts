import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { changedPaths, type GitChanges } from '../../features/metadata/metadataGitFilter';
import { MetadataLeafTreeItem, MetadataSubsystemChildTreeItem, MetadataTreeDataProvider } from '../../features/metadata/metadataTreeView';
import { directoryKey } from '../../shared/projectLayout';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { subsystems } from '../fixtures/helpers/subsystems';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('metadataGitFilter: отбор изменённых объектов', () => {
	const root = fixturePath('metadata');
	const state: GitChanges = JSON.parse(
		fs.readFileSync(fixturePath('metadata', 'git-changes.json'), 'utf8'),
		(key, value) => key === 'uri' || key.endsWith('Uri') ? vscode.Uri.file(path.join(root, value)) : value
	);
	const context = createMockExtensionContext();

	function leaf(type: string, relativePath: string): MetadataLeafTreeItem {
		return new MetadataLeafTreeItem(
			'main', 'common', undefined, type, path.parse(relativePath).name, relativePath, undefined,
			root, context.extensionUri, undefined, undefined
		);
	}

	test('счётчик объединяет описание и модули, независимо от отбора и числа репозиториев', () => {
		const provider = new MetadataTreeDataProvider(context);
		const catalog = leaf('Catalog', 'full-1c-project/src/cf/Catalogs/Справочник1.xml');
		const currency = leaf('Catalog', 'ssl31/src/Catalogs/Валюты/Валюты.mdo');
		assert.ok(catalog.resourceUri);
		Object.assign(provider, { _leavesByGroup: new Map([['catalogs', [catalog, currency]]]) });
		const paths = changedPaths(root, [
			state,
			{ ...state, indexChanges: [{ uri: catalog.resourceUri }] },
		]);
		assert.strictEqual(provider.countChangedObjects(paths), 2);
		assert.strictEqual(provider.gitFilterActive, false);
		provider.setTextFilter('Валюты');
		assert.strictEqual(provider.countChangedObjects(paths), 2);
		assert.strictEqual(provider.countChangedObjects(changedPaths(path.join(root, 'ssl31'), [state])), 1);
		assert.strictEqual(provider.countChangedObjects(changedPaths(root, [])), 0);
	});

	test('переименование в индексе учитывает оба пути и не захватывает другую подсистему', () => {
		const provider = new MetadataTreeDataProvider(context);
		const paths = changedPaths(path.join(root, 'full-1c-project'), [state]);
		provider.setGitFilter(paths);
		for (const name of ['Подсистема1', 'Подсистема2']) {
			const node = leaf('Subsystem', `full-1c-project/src/cfe/Расширение1/Subsystems/${name}.xml`);
			assert.ok(!provider.isHiddenByFilter(node), name);
		}
		assert.ok(provider.isHiddenByFilter(leaf('Subsystem', 'full-1c-project/src/cfe/Расширение2/Subsystems/Подсистема1.xml')));
		assert.ok(!paths.has(directoryKey(state.workingTreeChanges[0].uri.fsPath)), 'изменение вне проекта');
	});

	test('новый модуль XML и правка формы EDT оставляют владельцев, поиск сужает отбор', () => {
		const provider = new MetadataTreeDataProvider(context);
		const catalog = leaf('Catalog', 'full-1c-project/src/cf/Catalogs/Справочник1.xml');
		const currency = leaf('Catalog', 'ssl31/src/Catalogs/Валюты/Валюты.mdo');
		provider.setGitFilter(changedPaths(root, [state]));
		assert.ok(!provider.isHiddenByFilter(catalog));
		assert.ok(!provider.isHiddenByFilter(currency));
		provider.setTextFilter(currency.name);
		assert.ok(provider.isHiddenByFilter(catalog));
		assert.ok(!provider.isHiddenByFilter(currency));
	});

	test('изменение вложенной подсистемы EDT оставляет родителя и скрывает соседнюю ветку', async () => {
		const provider = new MetadataTreeDataProvider(context);
		const subsystem = subsystems.edt[0];
		const parent = leaf('Subsystem', subsystem.xmlPath);
		const children = subsystem.children.map((node) => new MetadataSubsystemChildTreeItem(
			parent, subsystem.sourceId, 'common', undefined, 'Subsystem', node.name, node.xmlPath,
			undefined, root, context.extensionUri, undefined, undefined
		));
		Object.assign(provider, { _workspaceRoot: root, loadNestedSubsystemChildren: async () => children });
		const [changed, sibling] = children;
		assert.ok(changed.resourceUri);
		provider.setGitFilter(changedPaths(root, [{ ...state, workingTreeChanges: [{ uri: changed.resourceUri }] }]));

		assert.ok(!provider.isHiddenByFilter(parent));
		assert.ok(provider.isHiddenByFilter(sibling));
		assert.deepStrictEqual(await provider.getChildren(parent), [changed]);
		provider.setGitFilter(undefined);
		assert.deepStrictEqual(await provider.getChildren(parent), children);
	});

	test('пустой список изменений скрывает объекты, сброс возвращает их', () => {
		const provider = new MetadataTreeDataProvider(context);
		const catalog = leaf('Catalog', 'full-1c-project/src/cf/Catalogs/Справочник1.xml');
		provider.setGitFilter(changedPaths(root, []));
		assert.ok(provider.isHiddenByFilter(catalog));
		provider.setGitFilter(undefined);
		assert.ok(!provider.isHiddenByFilter(catalog));
	});
});
