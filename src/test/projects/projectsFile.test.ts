import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { registerProjectsCommands } from '../../features/projects/commands';
import type { OneCLocator } from '../../features/projects/oneCLocator';
import type { Project } from '../../features/projects/project';
import { pickedFromItem, projectListItems, type ProjectListItem } from '../../features/projects/projectsPicker';
import type { ProjectsProviders } from '../../features/projects/providers';
import { ProjectsStack } from '../../features/projects/stack';
import { ProjectStorage } from '../../features/projects/storage';
import { fixturePath } from '../fixtures/helpers/fixturePath';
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

	test('для исчезнувшей папки из поиска обновляется список, а не одноимённое избранное', async () => {
		const store = new ProjectStorage(file);
		store.add('Демо', dir);
		store.save();
		const missing = path.join(dir, 'missing');
		const items = projectListItems([], store.entries(), [{ label: 'Демо', description: missing }]);
		const commands: string[] = [];
		mock.method(vscode.commands, 'executeCommand', async (id: string) => commands.push(id));
		mock.method(vscode.window, 'showErrorMessage', async (_title: string, action: unknown) => action);
		const item = items.find((entry) => entry.path === missing);
		assert.ok(item);
		assert.strictEqual(pickedFromItem(item, false, store), undefined);
		await new Promise((resolve) => setImmediate(resolve));
		assert.deepStrictEqual(commands, ['1c-platform-tools.projects.refresh']);
		assert.deepStrictEqual(names(), ['Демо']);
	});

	for (const accept of [true, false]) {
		test(`возврат к имени проекта после ${accept ? 'выбора' : 'отмены выбора'} тегов`, async () => {
			let trigger: (button: vscode.QuickInputButton) => Promise<void>;
			let hide: () => void;
			let save: () => Promise<void>;
			let visible = false;
			let disposed = false;
			const input = {
				buttons: [] as vscode.QuickInputButton[],
				value: '',
				show() { visible = !disposed; },
				hide() { visible = false; hide(); },
				dispose() { disposed = true; },
				onDidChangeValue() {},
				onDidAccept(handler: typeof save) { save = handler; },
				onDidHide(handler: typeof hide) { hide = handler; },
				onDidTriggerButton(handler: typeof trigger) { trigger = handler; },
			};
			mock.method(vscode.window, 'createInputBox', () => input);
			mock.method(vscode.window, 'createQuickPick', () => {
				let onAccept: () => void;
				let onHide: () => void;
				return {
					selectedItems: [] as vscode.QuickPickItem[],
					onDidAccept(handler: () => void) { onAccept = handler; },
					onDidHide(handler: () => void) { onHide = handler; },
					onDidTriggerButton() {},
					hide() {},
					dispose() {},
					show() {
						input.hide();
						this.selectedItems = [{ label: 'Работа' }];
						if (accept) { onAccept(); } else { onHide(); }
					},
				};
			});
			await run('saveProject', '', dir, 'Демо');
			input.value = 'Мой проект';
			await trigger!(input.buttons[0]);
			assert.ok(visible);
			assert.strictEqual(input.value, 'Мой проект');
			await save!();
			assert.ok(disposed);
			const restored = new ProjectStorage(file);
			restored.load();
			assert.deepStrictEqual(restored.getByName(input.value)?.tags, accept ? ['Работа'] : []);
		});
	}

	function projectsWithDuplicate(): Project[] {
		const text = fs.readFileSync(fixturePath('projects', 'projects.json'), 'utf8');
		const projects = JSON.parse(text) as Project[];
		return projects.map((project) => ({ ...project, rootPath: dir }));
	}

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

	test('настройка избранного возвращает скрытый проект с прежними именем и тегами', async () => {
		const [hidden] = projectsWithDuplicate();
		mock.method(vscode.window, 'showQuickPick', async (items: ProjectListItem[]) => {
			const projects = items.filter((item) => item.path === dir);
			assert.strictEqual(projects.length, 1);
			assert.strictEqual(projects[0].label, hidden.name);
			assert.ok(!projects[0].picked);
			return projects;
		});

		await run('configureFavorites', JSON.stringify([hidden]), '', '');

		assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [{ ...hidden, enabled: true }]);
	});

	for (const hiddenFirst of [true, false]) {
		test(`настройка избранного различает проекты с одним именем, скрытый ${hiddenFirst ? 'первый' : 'второй'}`, async () => {
			const hidden = { name: 'ut', rootPath: dir, paths: [], tags: ['скрытый'], enabled: false };
			const visible = { name: 'ut', rootPath: path.join(dir, 'other'), paths: [], tags: ['видимый'], enabled: true };
			mock.method(vscode.window, 'showQuickPick', async (items: { path?: string }[]) => items.filter((item) => item.path === dir));

			await run('configureFavorites', JSON.stringify(hiddenFirst ? [hidden, visible] : [visible, hidden]), '', '');

			assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [{ ...hidden, enabled: true }]);
		});
	}

	test('из двух скрытых записей одного каталога возвращается только отмеченная', async () => {
		const [first, second] = projectsWithDuplicate();
		mock.method(vscode.window, 'showQuickPick', async (items: ProjectListItem[]) =>
			items.filter((item) => item.label === second.name));

		await run('configureFavorites', JSON.stringify([first, { ...second, enabled: false }]), '', '');

		assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [first, second]);
	});

	test('скрытый проект можно вернуть вместо видимого дубля за один выбор', async () => {
		const [hidden, duplicate] = projectsWithDuplicate();
		mock.method(vscode.window, 'showQuickPick', async (items: ProjectListItem[]) =>
			items.filter((item) => item.label === hidden.name));

		await run('configureFavorites', JSON.stringify([hidden, duplicate]), '', '');

		assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [{ ...hidden, enabled: true }]);
	});

	test('настройка избранного убирает из двух записей одного каталога ту, с которой сняли отметку', async () => {
		const [hidden, removed] = projectsWithDuplicate();
		const kept = { ...hidden, enabled: true };
		mock.method(vscode.window, 'showQuickPick', async (items: ProjectListItem[]) =>
			items.filter((item) => item.label === kept.name));

		await run('configureFavorites', JSON.stringify([kept, removed]), '', '');

		assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [kept]);
	});

	test('при поиске новых проектов регистр путей учитывается только вне Windows', async () => {
		const [hidden, duplicate] = projectsWithDuplicate();
		const favorite = { ...hidden, rootPath: dir.toUpperCase(), enabled: true };
		const detected = { ...duplicate, name: path.basename(dir) };
		const expected = process.platform === 'win32' ? [favorite] : [favorite, detected];
		mock.method(vscode.window, 'showQuickPick', async (items: ProjectListItem[]) => {
			const projects = items.filter((item) => item.path);
			assert.strictEqual(projects.length, expected.length);
			return projects;
		});

		await run('configureFavorites', JSON.stringify([favorite]), '', '');

		assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), expected);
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
