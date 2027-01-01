import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { projectRelativePath } from '../features/artifacts/projectScan';
import {
	scanTodoDocument,
	scanTodoPaths,
	scanWorkspaceForTodos,
	type TodoEntry,
} from '../features/todo/todoScanner';
import { fixturePath } from './fixtures/helpers/fixturePath';

/** Проект с подпроектом и зависимостями. */
const PROJECT = fixturePath('workspaceScan', 'проект');
const SUB_PROJECT = path.join(PROJECT, 'подпроект');

const describe = (entries: TodoEntry[], root: string) =>
	entries
		.filter((entry) => entry.root === root)
		.map((entry) => `${entry.tag} ${projectRelativePath(root, entry.uri.fsPath)}:${entry.line}`);

suite('список дел: скан проектов', () => {
	let settings: Record<string, string[]>;
	let restoreConfiguration: () => void;

	setup(() => {
		settings = {};
		const original = vscode.workspace.getConfiguration;
		const config = mock.method(vscode.workspace, 'getConfiguration', (section?: string, scope?: vscode.ConfigurationScope | null) => {
			const actual = original(section, scope);
			if (section !== '1c-platform-tools') {
				return actual;
			}
			return { ...actual, get: (key: string, fallback: unknown) => key.startsWith('todo.') ? settings[key] : actual.get(key, fallback) };
		});
		restoreConfiguration = () => config.mock.restore();
	});

	teardown(() => restoreConfiguration());

	/** Дела модуля с заданным текстом: тег, строка и сообщение. */
	const scanText = (lines: string[], extension = 'os') => {
		const uri = vscode.Uri.file(path.join(PROJECT, 'tests', `Проверка.${extension}`));
		const document = { uri, getText: () => lines.join('\n') } as unknown as vscode.TextDocument;
		return (scanTodoDocument({ root: PROJECT, excludeDirs: [SUB_PROJECT] }, document) ?? []).map(
			(entry) => `${entry.tag}:${entry.line} ${entry.message}`
		);
	};

	test('тег на русском из настройки находится без учёта регистра, как и латинский', () => {
		settings['todo.tags'] = ['TODO', 'СДЕЛАТЬ'];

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

	test('совпадение в коде не скрывает первый тег комментария', () => {
		settings['todo.tags'] = ['TODO', 'СДЕЛАТЬ'];
		assert.deepStrictEqual(scanText([
			'Сделать(); // TODO: проверить',
			'Сообщить("Сделать"); // Сделать: исправить TODO',
			'Сделать();',
			'// TODO: следующее',
		]), ['TODO:1 проверить', 'СДЕЛАТЬ:2 исправить TODO', 'TODO:4 следующее']);
	});

	for (const extension of ['bsl', 'os']) {
		test(`.${extension}: метка после подписи в комментарии и двойной слеш в строке`, async () => {
			const text = await fs.readFile(fixturePath('todo', 'comments.os'), 'utf8');
			assert.deepStrictEqual(scanText(text.split(/\r?\n/), extension), [
				'TODO:1 первое', 'TODO:2 второе', 'TODO:3 третье', 'TODO:4 четвёртое',
				'FIXME:6 проверить', 'TODO:9 между строками', 'TODO:10 после строки',
			]);
		});
	}

	test('тег внутри слова не считается делом ни в латинице, ни в кириллице', () => {
		settings['todo.tags'] = ['BUG', 'СДЕЛАТЬ'];

		assert.deepStrictEqual(
			scanText(['// ОтладкаBUG текст', '// BUGи текст', '// DEBUG текст', '// BUG_1 текст', '// НЕСДЕЛАТЬ текст', '// (BUG) текст']),
			['BUG:6 ) текст']
		);
	});

	test('пустой тег ничего не находит, тег с двоеточием находится перед словом', () => {
		const lines = ['// TODO:первое', '// просто текст'];
		settings['todo.tags'] = ['', 'TODO:'];
		assert.deepStrictEqual(scanText(lines), ['TODO::1 первое']);

		settings['todo.tags'] = [];
		assert.deepStrictEqual(scanText(lines), []);
	});

	test('маска с ./ или обратной косой чертой: файл сверяется с ней так же, как ищет скан', async function () {
		this.timeout(60_000);
		const scanRoot = { root: PROJECT, excludeDirs: [SUB_PROJECT] };
		const file = vscode.Uri.file(path.join(PROJECT, 'tests', 'Проверка.os'));
		const saved = { uri: file, getText: () => '// FIXME: сохранённое\n' } as unknown as vscode.TextDocument;
		for (const mask of ['./tests/**/*.os', String.raw`.\tests\**\*.os`]) {
			settings['todo.include'] = [mask];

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
