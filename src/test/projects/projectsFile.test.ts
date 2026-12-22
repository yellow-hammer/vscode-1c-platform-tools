import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { registerProjectsCommands } from '../../features/projects/commands';
import type { OneCLocator } from '../../features/projects/oneCLocator';
import type { ProjectsProviders } from '../../features/projects/providers';
import { ProjectsStack } from '../../features/projects/stack';
import { ProjectStorage } from '../../features/projects/storage';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

const OWN = '{"name":"Мой проект","rootPath":"/work/own","paths":[],"tags":[],"enabled":true}';

suite('избранные проекты: запись projects.json', () => {
	let dir: string;
	let file: string;
	let errors: string[];
	let handlers: Map<string, (...args: unknown[]) => unknown>;

	setup(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-file-'));
		file = path.join(dir, 'projects.json');
		errors = [];
		handlers = new Map();
		// Расширение в хосте тестов уже зарегистрировало эти команды, поэтому берём обработчики отсюда
		mock.method(vscode.commands, 'registerCommand', (id: string, handler: (...args: unknown[]) => unknown) => {
			handlers.set(id, handler);
			return new vscode.Disposable(() => undefined);
		});
		mock.method(vscode.window, 'showErrorMessage', async (message: string) => {
			errors.push(message);
		});
	});

	teardown(() => {
		mock.restoreAll();
		fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
	});

	/** Загружает файл, как при запуске, и выполняет команду для строки дерева. */
	async function run(command: string, text: string, rootPath: string, name: string): Promise<void> {
		fs.writeFileSync(file, text, 'utf8');
		const storage = new ProjectStorage(file);
		storage.load();
		registerProjectsCommands(
			createMockExtensionContext(),
			storage,
			{ locateProjects: async () => [dir] } as unknown as OneCLocator,
			{ refreshStorage: () => undefined } as unknown as ProjectsProviders,
			new ProjectsStack(() => undefined, async () => undefined)
		);
		const handler = handlers.get(`1c-platform-tools.projects.${command}`);
		assert.ok(handler, 'команда не зарегистрирована');
		await handler({ label: name, command: { arguments: [rootPath, name] } });
	}

	const names = (): string[] => (JSON.parse(fs.readFileSync(file, 'utf8')) as { name: string }[]).map((item) => item.name);

	for (const [name, broken] of [
		['с ошибкой JSON', `[${OWN},]`],
		['без списка', `{"projects":[${OWN}]}`],
	]) {
		test(`добавление не перезаписывает файл ${name}`, async () => {
			await run('addToFavorites', broken, '/work/new', 'Новый');

			assert.strictEqual(fs.readFileSync(file, 'utf8'), broken);
			assert.strictEqual(errors.length, 1);
			assert.match(errors[0], /projects\.json/);
		});
	}

	test('настройка избранного не перезаписывает файл с ошибкой JSON', async () => {
		const broken = `[${OWN},]`;
		mock.method(vscode.window, 'showQuickPick', async (items: { path?: string }[]) => items.filter((item) => item.path));

		await run('configureFavorites', broken, '', '');

		assert.strictEqual(fs.readFileSync(file, 'utf8'), broken);
		assert.strictEqual(errors.length, 1);
	});

	test('настройка избранного не перезаписывает файл, испорченный при открытом списке', async () => {
		const broken = `[${OWN},]`;
		mock.method(vscode.window, 'showQuickPick', async (items: { path?: string }[]) => {
			fs.writeFileSync(file, broken, 'utf8');
			return items.filter((item) => item.path);
		});

		await run('configureFavorites', `[${OWN}]`, '', '');

		assert.strictEqual(fs.readFileSync(file, 'utf8'), broken);
		assert.strictEqual(errors.length, 1);
	});

	test('файл с BOM читается, свои проекты остаются', async () => {
		await run('addToFavorites', `\uFEFF[${OWN}]`, '/work/new', 'Новый');

		assert.deepStrictEqual(names(), ['Мой проект', 'Новый']);
		assert.deepStrictEqual(errors, []);
	});

	test('пустой файл принимает новый проект', async () => {
		await run('addToFavorites', '', '/work/new', 'Новый');

		assert.deepStrictEqual(names(), ['Новый']);
		assert.deepStrictEqual(errors, []);
	});
});
