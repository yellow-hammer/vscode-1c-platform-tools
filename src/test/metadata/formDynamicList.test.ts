import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { dynamicListEdits, dynamicListGroup, dynamicListTableNames, dynamicListTableName } from '../../features/metadata/formDynamicList';
import {
	addDynamicListEdits, changedDynamicListFiles, dynamicListPaths, readDynamicListFiles, stageDynamicListFiles,
} from '../../features/metadata/formDynamicListFiles';

import { formDataTree } from '../../features/metadata/formDataPaths';

suite('Динамический список формы', () => {
	test('палитра переводит только вид основной таблицы, в файл возвращает каноническое имя', () => {
		const kinds = { Catalog: 'Справочник' };
		assert.equal(dynamicListGroup({ mainTable: 'Catalog.Валюты' }, kinds).rows[0].summary, 'Справочник.Валюты');
		assert.equal(dynamicListTableName('Справочник.Валюты', kinds, true), 'Catalog.Валюты');
	});
	test('дерево сохраняет длину строкового реквизита владельца формы', () => {
		// В БСП у справочника _ДемоНоменклатура реквизит Артикул имеет длину 20.
		const article = { types: ['xs:string'], stringQualifiers: { length: '20' } };
		const [root] = formDataTree([{ name: 'Объект', main: true }], [], {}, { 'Объект.Артикул': article }, {});
		assert.deepEqual(root.children.find((node) => node.path === 'Объект.Артикул')?.type, article);
	});

	test('пути списка с запросом образуют дерево из колонок результата', () => {
		const [list] = formDataTree([{ name: 'Список', dynamicList: { customQuery: true, queryText: 'запрос' } }], [],
			{}, { 'Список.Code': {}, 'Список.Курс': {} }, {}, () => ['Курс', 'Код']);
		assert.deepEqual(list.children.map(({ path }) => path), ['Список.Курс', 'Список.Код']);
	});

	test('панель показывает запрос только в нужном режиме и передаёт пустые и ложные значения', () => {
		assert.ok(!dynamicListGroup().rows.some(({ key }) => key === 'dynamicList.queryText'));
		assert.ok(dynamicListGroup({ customQuery: true }).rows.some(({ key }) => key === 'dynamicList.queryText'));
		assert.deepStrictEqual(dynamicListEdits({
			'dynamicList.mainTable': ' ',
			'dynamicList.dynamicDataRead': 'false',
			'dynamicList.queryText': 'ВЫБРАТЬ\n\t1 КАК Число',
		}), {
			mainTable: '',
			customQuery: undefined,
			queryText: 'ВЫБРАТЬ\n\t1 КАК Число',
			dynamicDataRead: false,
		});
		assert.deepStrictEqual(dynamicListTableNames({ Catalog: ['Товары'], Command: ['Заполнить'] }), ['Catalog.Товары']);
	});

	test('новые настройки EDT и буфер формы отменяются и возвращаются вместе', async () => {
		const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dynamic-list-form-'));
		try {
			const project = path.join(directory, 'project');
			const snapshot = path.join(directory, 'snapshot');
			const formFile = path.join(project, 'Form.form');
			await fs.mkdir(project);
			await fs.writeFile(formFile, '<Form/>');
			const form = await vscode.workspace.openTextDocument(formFile);
			await vscode.window.showTextDocument(form);
			const names = dynamicListPaths([{
				op: 'cf-form-attribute-add',
				payloadJson: JSON.stringify({ name: 'Список', type: { types: ['cfg:DynamicList'] } }),
			}]);
			const [relative] = names;
			const saved = path.join(project, relative);
			const staged = path.join(snapshot, relative);
			const lists = await readDynamicListFiles(project, names);
			await stageDynamicListFiles(snapshot, lists);
			await fs.mkdir(path.dirname(staged), { recursive: true });
			await fs.writeFile(staged, '<Settings/>');

			const edit = new vscode.WorkspaceEdit();
			await addDynamicListEdits(edit, project, await changedDynamicListFiles(snapshot, lists));
			edit.insert(form.uri, form.positionAt(0), '<!-- Список -->');
			assert.ok(await vscode.workspace.applyEdit(edit));
			assert.match(form.getText(), /Список/);
			assert.strictEqual(await fs.readFile(formFile, 'utf8'), '<Form/>');
			assert.strictEqual(await fs.readFile(saved, 'utf8'), '<Settings/>');
			// В фоновом окне показ уже открытой формы оставляет фокус в панели вывода задач.
			await vscode.commands.executeCommand('workbench.action.closePanel');
			await vscode.window.showTextDocument(form);
			assert.strictEqual(vscode.window.activeTextEditor?.document, form);
			await vscode.commands.executeCommand('default:undo');
			assert.strictEqual(form.getText(), '<Form/>');
			await assert.rejects(() => fs.stat(saved), { code: 'ENOENT' });
			await vscode.commands.executeCommand('default:redo');
			assert.match(form.getText(), /Список/);
			assert.strictEqual(await fs.readFile(saved, 'utf8'), '<Settings/>');
			await vscode.commands.executeCommand('default:undo');
			assert.strictEqual(form.getText(), '<Form/>');
			await assert.rejects(() => fs.stat(saved), { code: 'ENOENT' });
		} finally {
			await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
			await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
		}
	});
});
