import * as assert from 'node:assert';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { projectRelativePath } from '../features/artifacts/projectScan';
import {
	scanTodoDocument,
	scanTodoPaths,
	scanWorkspaceForTodos,
	type TodoEntry,
} from '../features/todo/todoScanner';

/** Проект с подпроектом и зависимостями. */
const PROJECT = path.resolve(__dirname, '../../src/test/fixtures/workspaceScan/проект');
const SUB_PROJECT = path.join(PROJECT, 'подпроект');

const describe = (entries: TodoEntry[], root: string) =>
	entries
		.filter((entry) => entry.root === root)
		.map((entry) => `${entry.tag} ${projectRelativePath(root, entry.uri.fsPath)}:${entry.line}`);

suite('список дел: скан проектов', () => {
	teardown(async () => {
		await vscode.workspace.getConfiguration('1c-platform-tools').update('todo.include', undefined, vscode.ConfigurationTarget.Workspace);
		await vscode.workspace.getConfiguration('1c-platform-tools').update('todo.tags', undefined, vscode.ConfigurationTarget.Workspace);
	});

	/** Дела модуля с заданным текстом: тег, строка и сообщение. */
	const scanText = (lines: string[]) => {
		const uri = vscode.Uri.file(path.join(PROJECT, 'tests', 'Проверка.os'));
		const document = { uri, getText: () => lines.join('\n') } as unknown as vscode.TextDocument;
		return (scanTodoDocument({ root: PROJECT, excludeDirs: [SUB_PROJECT] }, document) ?? []).map(
			(entry) => `${entry.tag}:${entry.line} ${entry.message}`
		);
	};

	test('тег на русском из настройки находится без учёта регистра, как и латинский', async function () {
		this.timeout(60_000);
		await vscode.workspace.getConfiguration('1c-platform-tools').update('todo.tags', ['TODO', 'СДЕЛАТЬ'], vscode.ConfigurationTarget.Workspace);

		assert.deepStrictEqual(scanText([
			'// TODO: первое',
			'// СДЕЛАТЬ: второе',
			'// todo третье',
			'//сделать четвёртое',
			'СделатьКопию(); // Сделать пятое',
		]), [
			'TODO:1 первое',
			'СДЕЛАТЬ:2 второе',
			'TODO:3 третье',
			'СДЕЛАТЬ:4 четвёртое',
			'СДЕЛАТЬ:5 пятое',
		]);
	});

	test('тег внутри слова не считается делом ни в латинице, ни в кириллице', async function () {
		this.timeout(60_000);
		await vscode.workspace.getConfiguration('1c-platform-tools').update('todo.tags', ['BUG', 'СДЕЛАТЬ'], vscode.ConfigurationTarget.Workspace);

		assert.deepStrictEqual(
			scanText(['// ОтладкаBUG текст', '// BUGи текст', '// DEBUG текст', '// BUG_1 текст', '// НЕСДЕЛАТЬ текст', '// (BUG) текст']),
			['BUG:6 ) текст']
		);
	});

	test('пустой тег ничего не находит, тег с двоеточием находится перед словом', async function () {
		this.timeout(60_000);
		const lines = ['// TODO:первое', '// просто текст'];
		await vscode.workspace.getConfiguration('1c-platform-tools').update('todo.tags', ['', 'TODO:'], vscode.ConfigurationTarget.Workspace);
		assert.deepStrictEqual(scanText(lines), ['TODO::1 первое']);

		await vscode.workspace.getConfiguration('1c-platform-tools').update('todo.tags', [], vscode.ConfigurationTarget.Workspace);
		assert.deepStrictEqual(scanText(lines), []);
	});

	test('маска с ./ или обратной косой чертой: файл сверяется с ней так же, как ищет скан', async function () {
		this.timeout(60_000);
		const scanRoot = { root: PROJECT, excludeDirs: [SUB_PROJECT] };
		const file = vscode.Uri.file(path.join(PROJECT, 'tests', 'Проверка.os'));
		const saved = { uri: file, getText: () => '// FIXME: сохранённое\n' } as unknown as vscode.TextDocument;
		for (const mask of ['./tests/**/*.os', String.raw`.\tests\**\*.os`]) {
			await vscode.workspace.getConfiguration('1c-platform-tools').update('todo.include', [mask], vscode.ConfigurationTarget.Workspace);

			const { entries } = await scanWorkspaceForTodos([scanRoot]);
			assert.deepStrictEqual(describe(entries, PROJECT), ['TODO tests/Проверка.os:1'], mask);
			assert.deepStrictEqual(describe(scanTodoDocument(scanRoot, saved) ?? [], PROJECT), ['FIXME tests/Проверка.os:1'], mask);
			const changed = await scanTodoPaths(scanRoot, [{ uri: file, tree: false }]);
			assert.deepStrictEqual(describe(changed, PROJECT), ['TODO tests/Проверка.os:1'], mask);
		}
	});

	test('дела подпроекта только у него, зависимости не сканируются', async function () {
		this.timeout(60_000);
		const { roots, entries } = await scanWorkspaceForTodos([
			{ root: PROJECT, excludeDirs: [SUB_PROJECT] },
			{ root: SUB_PROJECT, excludeDirs: [] },
		]);

		assert.deepStrictEqual(roots, [PROJECT, SUB_PROJECT]);
		assert.deepStrictEqual(describe(entries, PROJECT), ['TODO tests/Проверка.os:1']);
		assert.deepStrictEqual(describe(entries, SUB_PROJECT), ['FIXME tests/Подпроект.os:1']);
		assert.strictEqual(entries.length, 2);
	});

	test('без проектов нечего сканировать', async () => {
		assert.deepStrictEqual(await scanWorkspaceForTodos([]), { roots: [], entries: [] });
	});
});
