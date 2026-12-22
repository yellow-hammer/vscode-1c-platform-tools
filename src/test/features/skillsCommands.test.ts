import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { arrayBuffer } from 'node:stream/consumers';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ZipFile } from 'yazl';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { recreateCommandOf, ServiceFilesTreeProvider } from '../../features/serviceFiles/serviceFilesTree';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject, sameProjectRoot, WorkspaceProjects } from '../../shared/workspaceProjects';
import { SkillsCommands } from '../../commands/skillsCommands';
import { readCatalog } from '../../features/skills/catalog';

const extensionPath = path.resolve(__dirname, '../../..');
const context = { extensionPath } as vscode.ExtensionContext;
const primary = '1c-platform-tools';
const debug = '1c-platform-tools-debug';

function skillCommand(row: vscode.TreeItem): string | undefined {
	return row.command?.command ?? recreateCommandOf(row)?.command;
}

suite('Выбор навыков и агентов', () => {
	let root: string;
	let details: string[];
	let errors: string[];
	const run = (source: '1cpt' | 'cc' | 'conversion' | 'onescript' | 'standards' = '1cpt') =>
		runWithProject(root, () => new SkillsCommands().install(context, source));
	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-choice-'));
		details = [];
		errors = [];
		// Панель проверяет версию vrunner для соседних команд. Установка навыков от неё не зависит.
		mock.method(VRunnerManager.getInstance(), 'getVRunnerVersion', async () => undefined);
		mock.getter(vscode.workspace, 'workspaceFolders', () => [{ uri: vscode.Uri.file(root), name: path.basename(root), index: 0 }]);
		mock.method(vscode.window, 'showInformationMessage', async () => undefined);
		mock.method(vscode.window, 'showErrorMessage', async (text: string) => { errors.push(text); });
		mock.method(vscode.window, 'showWarningMessage', async (_: string, options: vscode.MessageOptions) => {
			details.push(options.detail ?? '');
			return undefined;
		});
	});
	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
		assert.deepEqual(errors, []);
	});
	function choose(...choices: string[]) {
		let index = 0;
		return mock.method(vscode.window, 'showQuickPick', async (items: { id: string }[]) => {
			assert.deepEqual(items.map(item => item.id), ['codex', 'claude', 'copilot', 'cursor']);
			const agent = choices[Math.min(index++, choices.length - 1)];
			return items.find(item => item.id === agent);
		});
	}

	async function panel() {
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		try {
			return await runWithProject(root, async () => {
				const group = (await provider.getChildren()).find(node => node.group === 'skills');
				assert.ok(group);
				return (await provider.getChildren(group)).filter(node => skillCommand(node)?.startsWith('1c-platform-tools.skills.add'));
			});
		} finally {
			provider.dispose();
		}
	}

	test('команды установки навыков зависят от типа проекта', async () => {
		const project = { root, name: 'Проект', folder: root, subProject: false, kind: 'designer' as 'designer' | 'onescript' };
		mock.method(WorkspaceProjects.prototype, 'projectByRoot', (dir: string) => sameProjectRoot(dir, root) ? project : undefined);
		const prefix = '1c-platform-tools.skills.';
		const manifest = JSON.parse(await fs.readFile(path.join(extensionPath, 'package.json'), 'utf8'));
		const commands: { command: string }[] = manifest.contributes.commands;
		assert.ok(!commands.some(item => item.command === prefix + 'manage'));

		const installs = commands.map(item => item.command).filter(id => id.startsWith(prefix + 'add'));
		const rows = await panel();
		assert.ok(installs.includes(prefix + 'addDevSkills'));
		assert.deepEqual(rows.map(row => row.command?.command).sort(), installs.sort());
		for (const row of rows) {
			assert.equal(recreateCommandOf(row), undefined);
		}

		project.kind = 'onescript';
		const oneScript = new Set((await panel()).map(row => row.command?.command));
		assert.ok(oneScript.has(prefix + 'add1cpt'));
		assert.ok(oneScript.has(prefix + 'addOnescript'));
		assert.ok(!oneScript.has(prefix + 'addDevSkills'));
	});

	for (const [agent, folder] of Object.entries({ codex: '.agents', claude: '.claude', cursor: '.cursor', copilot: '.github' })) {
		test(agent + ': при каждой установке запрашивается только агент, удалённый навык восстанавливается', async () => {
			const prompts = choose(agent);
			const icon = async () => ((await panel())[0].iconPath as vscode.ThemeIcon).id;
			const file = path.join(root, folder, 'skills', primary, 'SKILL.md');
			await run();
			const bytes = await fs.readFile(file);
			assert.equal(await icon(), 'check');
			await run();
			assert.deepEqual(await fs.readFile(file), bytes);
			await fs.unlink(file);
			assert.equal(await icon(), 'add');
			await run();
			assert.equal(await icon(), 'check');
			assert.deepEqual(await fs.readFile(file), bytes);
			assert.equal(prompts.mock.callCount(), 3);
			assert.deepEqual(details, []);
		});
	}

	test('устанавливает весь набор в выбранный подпроект без выбора папки и состава', async () => {
		const workspace = root;
		const sibling = path.join(workspace, 'autumn');
		root = path.join(workspace, 'розница');
		await fs.mkdir(root);
		await fs.mkdir(sibling);
		mock.getter(vscode.workspace, 'workspaceFolders', () => [workspace, sibling].map((dir, index) =>
			({ uri: vscode.Uri.file(dir), name: path.basename(dir), index })));
		const folder = mock.method(vscode.window, 'showWorkspaceFolderPick', async () => undefined);
		const dialog = mock.method(vscode.window, 'showOpenDialog', async () => undefined);
		try {
			const prompts = choose('codex');
			const row = (await panel()).find(node => skillCommand(node) === '1c-platform-tools.skills.add1cpt');
			assert.ok(row?.command);
			await run();
			assert.equal(folder.mock.callCount(), 0);
			assert.equal(dialog.mock.callCount(), 0);
			assert.equal(prompts.mock.callCount(), 1);
			assert.equal(details.length, 0);
			const catalog = await readCatalog(extensionPath, '1cpt');
			assert.deepEqual((await fs.readdir(path.join(root, '.agents/skills'))).sort(), [...catalog.skills.keys()].sort());
			assert.deepEqual((await fs.readdir(root)).sort(), ['.agents', 'AGENTS.md', 'vendor']);
			assert.deepEqual(await fs.readFile(path.join(root, 'vendor/vscode-1c-platform-tools/LICENSE')), catalog.license);
			await fs.access(path.join(root, 'AGENTS.md'));
			assert.equal(((await panel())[0].iconPath as vscode.ThemeIcon).id, 'check');
			root = sibling;
			assert.equal(((await panel())[0].iconPath as vscode.ThemeIcon).id, 'add');
			assert.deepEqual(await fs.readdir(sibling), []);
			assert.deepEqual((await fs.readdir(workspace)).sort(), ['autumn', 'розница']);
		} finally {
			root = workspace;
		}
	});

	test('старый файл настроек не влияет на галочки и установку', async () => {
		const old = path.join(root, '.1cpt', 'skills.json');
		await fs.mkdir(path.dirname(old));
		await fs.writeFile(old, '{');
		const icon = async () => ((await panel())[0].iconPath as vscode.ThemeIcon).id;
		assert.equal(await icon(), 'add');
		choose('cursor');
		await run();
		assert.equal(await icon(), 'check');
		await fs.access(path.join(root, '.cursor/skills', primary, 'SKILL.md'));
		assert.equal(await fs.readFile(old, 'utf8'), '{');
		assert.deepEqual(await fs.readdir(path.dirname(old)), ['skills.json']);
	});

	test('установленные вручную наборы без сети получают галочку и «Пересоздать», клик по строке отключён', async () => {
		const download = mock.method(globalThis, 'fetch', async () => assert.fail('загрузка при открытии панели'));
		const names = [primary, 'cf-edit', '1c-standards', 'onescript', 'vanessa-automation', 'yaxunit', 'xunit', '1c-kd2'];
		const before = await panel();
		for (const name of names) {
			const folder = path.join(root, '.claude/skills', name);
			await fs.mkdir(folder, { recursive: true });
			await fs.copyFile(path.join(extensionPath, 'resources/skills', primary, 'SKILL.md'), path.join(folder, 'SKILL.md'));
		}
		const installed = await panel();
		assert.equal(installed.length, names.length);
		for (const [index, row] of installed.entries()) {
			assert.equal((row.iconPath as vscode.ThemeIcon).id, 'check');
			assert.equal(row.command, undefined);
			assert.equal(row.contextValue, 'serviceFileRecreatable');
			assert.deepEqual(recreateCommandOf(row), { command: before[index].command?.command, title: before[index].label });
		}
		assert.equal(download.mock.callCount(), 0);
		assert.deepEqual(await fs.readdir(root), ['.claude']);
	});

	test('стандарты запрашивают агента при каждой установке и восстанавливают документы из выпуска', async function () {
		this.timeout(15000);
		const fixture = fixturePath('standards');
		const zip = new ZipFile();
		const name = '1c-standards';
		const reference = 'references/metadata/documents.md';
		for (const file of ['LICENSE', 'skills/' + name + '/SKILL.md', 'skills/' + name + '/references/contents.md', 'skills/' + name + '/' + reference]) {
			zip.addFile(path.join(fixture, file), file);
		}
		for (const extra of ['scripts/install.sh', 'references/extra.js', 'references/.secret.md', 'hooks/hooks.json']) {
			zip.addFile(path.join(fixture, 'LICENSE'), 'skills/' + name + '/' + extra);
		}
		zip.addFile(path.join(fixture, 'LICENSE'), 'skills/other/SKILL.md');
		zip.end();
		const archive = await arrayBuffer(zip.outputStream);
		const hash = createHash('sha256').update(Buffer.from(archive)).digest('hex');
		const api = 'https://api.github.com/repos/yellow-hammer/dev-rules/releases/latest';
		const base = 'https://github.com/yellow-hammer/dev-rules/releases/download/';
		const calls: string[] = [];
		const release = JSON.parse(await fs.readFile(path.join(fixture, 'release.json'), 'utf8'));
		release.assets[0].digest = 'sha256:' + hash;
		mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
			// При активации расширение может параллельно проверять версии других инструментов.
			if (!url.includes('/yellow-hammer/dev-rules/')) {
				return new Response('', { status: 404 });
			}
			calls.push(url);
			assert.equal(new Headers(init?.headers).has('Authorization'), false);
			return url === api ? Response.json(release) : new Response(archive);
		});
		const prompts = choose('codex', 'codex', '', 'cursor');
		const checkStandards = async () => {
			const row = (await panel()).find(node => skillCommand(node) === '1c-platform-tools.skills.addDevRules');
			assert.ok(row);
			assert.equal((row.iconPath as vscode.ThemeIcon).id, 'check');
		};
		await run('standards');
		assert.equal(prompts.mock.callCount(), 1);
		await checkStandards();
		const dir = '.agents/skills/' + name + '/';
		assert.deepEqual((await fs.readdir(path.join(root, dir))).sort(), ['SKILL.md', 'references']);
		assert.deepEqual(await fs.readFile(path.join(root, 'vendor/dev-rules/LICENSE')), await fs.readFile(path.join(fixture, 'LICENSE')));
		assert.deepEqual(await fs.readdir(path.join(root, '.agents/skills')), [name]);
		await assert.rejects(fs.access(path.join(root, '.1cpt')), { code: 'ENOENT' });
		const document = await fs.readFile(path.join(root, dir, reference));
		assert.deepEqual(calls.splice(0), [api, base + release.tag_name + '/1c-standards.zip']);
		release.tag_name = 'v1.2.4';
		await fs.unlink(path.join(root, dir, reference));
		await run('standards');
		await checkStandards();
		assert.deepEqual(await fs.readFile(path.join(root, dir, reference)), document);
		assert.equal(prompts.mock.callCount(), 2);
		assert.deepEqual(details, []);
		assert.deepEqual(calls, [api, base + release.tag_name + '/1c-standards.zip']);
		calls.length = 0;
		await run('standards');
		assert.deepEqual(calls, []);
		await assert.rejects(fs.access(path.join(root, '.cursor')), { code: 'ENOENT' });
		await run('standards');
		assert.equal(prompts.mock.callCount(), 4);
		await assert.rejects(fs.access(path.join(root, '.1cpt')), { code: 'ENOENT' });
		await checkStandards();
		assert.deepEqual(await fs.readFile(path.join(root, '.cursor/skills', name, reference)), document);
		assert.deepEqual(await fs.readFile(path.join(root, dir, reference)), document);
	});

	test('отмена выбора агента оставляет проект без изменений', async () => {
		choose('');
		await run();
		assert.deepEqual(await fs.readdir(root), []);
	});

	test('удаление навыка в проводнике VS Code снимает галочку в открытой панели', async () => {
		choose('codex');
		await run();
		const removed = new vscode.EventEmitter<vscode.FileDeleteEvent>();
		mock.method(vscode.workspace, 'onDidDeleteFiles', removed.event);
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		try {
			await runWithProject(root, async () => {
				const icon = async () => {
					const group = (await provider.getChildren()).find(node => node.group === 'skills');
					assert.ok(group);
					const row = (await provider.getChildren(group)).find(node => skillCommand(node) === '1c-platform-tools.skills.add1cpt');
					return (row?.iconPath as vscode.ThemeIcon).id;
				};
				assert.equal(await icon(), 'check');
				const file = path.join(root, '.agents', 'skills', primary, 'SKILL.md');
				await fs.unlink(file);
				const refresh = new Promise<void>(resolve => provider.onDidChangeTreeData(() => resolve()));
				removed.fire({ files: [vscode.Uri.file(file)] });
				await refresh;
				assert.equal(await icon(), 'add');
			});
		} finally {
			provider.dispose();
			removed.dispose();
		}
	});

	test('установка не меняет файлы другого агента', async () => {
		const personal = path.join(root, '.cursor/skills', debug);
		await fs.mkdir(personal, { recursive: true });
		await fs.writeFile(path.join(personal, 'SKILL.md'), 'Личные инструкции');
		choose('codex');
		await run();
		await fs.access(path.join(root, '.agents/skills', debug, 'SKILL.md'));
		assert.equal(await fs.readFile(path.join(personal, 'SKILL.md'), 'utf8'), 'Личные инструкции');
	});

	test('сбой загрузки подсказывает следующий шаг и не меняет проект', async () => {
		choose('codex');
		mock.method(globalThis, 'fetch', async () => new Response('', { status: 403 }));
		await run('cc');
		const message = errors.shift()!;
		assert.match(message, /Навыки разработчика 1С.*Повторите попытку/);
		assert.doesNotMatch(message, /HTTP|403|cc-1c-skills|port-agents/);
		assert.deepEqual(await fs.readdir(root), []);
	});

	const ccFixture = fixturePath('skills');
	async function ccArchive(revision: string, withReport: boolean): Promise<Response> {
		const zip = new ZipFile();
		const prefix = 'cc-1c-skills-' + revision + '/';
		const base = prefix + '.agents/skills/';
		const manifest = JSON.parse(await fs.readFile(path.join(ccFixture, '.agents/skills', '.cc-1c-skills.json'), 'utf8'));
		const skills = (manifest.skills as string[]).filter(name => withReport || name !== 'erf-build');
		zip.addFile(path.join(ccFixture, 'LICENSE'), prefix + 'LICENSE');
		zip.addBuffer(Buffer.from(JSON.stringify({ ...manifest, skills })), base + '.cc-1c-skills.json');
		for (const name of skills) {
			zip.addFile(path.join(ccFixture, '.agents/skills', name, 'SKILL.md'), base + name + '/SKILL.md');
		}
		for (const script of ['epf-build/scripts/epf-build.ps1', 'form-remove/scripts/remove-form.ps1']) {
			zip.addFile(path.join(ccFixture, '.agents/skills', script), base + script);
		}
		zip.end();
		return new Response(await arrayBuffer(zip.outputStream));
	}

	test('команда конвертации данных устанавливает навыки КД и правила из одного архива', async () => {
		const revision = 'a'.repeat(40);
		const repo = 'yellow-hammer/skills-data-conversion';
		const prefix = 'skills-data-conversion-' + revision + '/';
		const zip = new ZipFile();
		const dir = fixturePath('skills-conversion');
		for (const entry of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
			if (entry.isFile()) {
				const file = path.join(entry.parentPath, entry.name);
				zip.addFile(file, prefix + path.relative(dir, file).split(path.sep).join('/'));
			}
		}
		zip.end();
		const archive = await arrayBuffer(zip.outputStream);
		mock.method(globalThis, 'fetch', async (url: string) => {
			if (url === 'https://api.github.com/repos/' + repo + '/commits/main') {
				return new Response(revision);
			}
			assert.equal(url, 'https://github.com/' + repo + '/archive/' + revision + '.zip');
			return new Response(archive);
		});
		choose('codex');
		await run('conversion');
		assert.deepEqual(await fs.readFile(path.join(root, 'vendor/skills-data-conversion/LICENSE')), await fs.readFile(path.join(dir, 'LICENSE')));
		await fs.access(path.join(root, '.agents/skills/1c-kd2/SKILL.md'));
		await fs.access(path.join(root, '.agents/rules/kd2-exchange.md'));
		assert.deepEqual((await fs.readdir(path.join(root, '.agents/skills'))).sort(), ['1c-exchange-registration', '1c-kd2', '1c-kd3']);
		assert.deepEqual((await fs.readdir(path.join(root, '.agents/rules'))).sort(), ['exchange-registration.md', 'kd2-exchange.md', 'kd3-manager.md']);
		assert.match(await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8'), /kd2-exchange/);
		assert.deepEqual((await fs.readdir(root)).sort(), ['.agents', 'AGENTS.md', 'vendor']);
	});

	test('cc устанавливается целиком и при обновлении получает новые навыки из GitHub', async () => {
		let revision = 'a'.repeat(40);
		mock.method(globalThis, 'fetch', async (url: string) => {
			if (url === 'https://api.github.com/repos/Nikolay-Shirokov/cc-1c-skills/commits/port-agents') {
				return new Response(revision);
			}
			assert.equal(url, 'https://github.com/Nikolay-Shirokov/cc-1c-skills/archive/' + revision + '.zip');
			return ccArchive(revision, revision.startsWith('b'));
		});
		const prompts = choose('codex');
		await run('cc');
		assert.deepEqual((await fs.readdir(path.join(root, '.agents/skills'))).sort(), ['cf-edit', 'epf-build', 'form-remove']);
		revision = 'b'.repeat(40);
		await run('cc');
		assert.equal(prompts.mock.callCount(), 2);
		assert.deepEqual(details, []);
		await fs.access(path.join(root, '.agents/skills/epf-build/scripts/epf-build.ps1'));
		const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
		const key = 'erf-build/SKILL.md';
		const original = await read('.agents/skills/' + key);
		assert.ok(original.includes('.agents/skills/epf-build/scripts/epf-build.ps1'));
		assert.match(await read('.agents/skills/form-remove/SKILL.md'), /Применяй только по явному запросу пользователя/);
		assert.match(await read('.agents/skills/form-remove/agents/openai.yaml'), /allow_implicit_invocation: false/);
		assert.deepEqual((await fs.readdir(path.join(root, '.agents/skills'))).sort(), ['cf-edit', 'epf-build', 'erf-build', 'form-remove']);
		assert.deepEqual(await read('vendor/cc-1c-skills/LICENSE'), await fs.readFile(path.join(ccFixture, 'LICENSE'), 'utf8'));
		await assert.rejects(read('.agents/skills/cf-edit/LICENSE'), { code: 'ENOENT' });
		assert.deepEqual((await fs.readdir(root)).sort(), ['.agents', 'vendor']);
	});

	test('в одном проекте каждый набор устанавливается для агента, выбранного при нажатии', async () => {
		const revision = 'a'.repeat(40);
		mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('.zip') ? oneScriptArchive(revision) : new Response(revision));
		const prompts = choose('copilot', 'cursor');
		await run();
		await run('onescript');
		assert.equal(prompts.mock.callCount(), 2);
		await fs.access(path.join(root, '.github/instructions/1c-platform-tools-debug.instructions.md'));
		await fs.access(path.join(root, '.cursor/rules/os-tests.mdc'));
		await assert.rejects(fs.access(path.join(root, '.github/skills/onescript')), { code: 'ENOENT' });
		await assert.rejects(fs.access(path.join(root, '.cursor/skills', debug)), { code: 'ENOENT' });
		const installed = (await panel()).filter(row => (row.iconPath as vscode.ThemeIcon).id === 'check');
		assert.deepEqual(installed.map(row => row.label), ['Навыки 1Cpt', 'Навыки OneScript']);
	});

	test('отмена повторного выбора ничего не меняет, другой агент получает тот же набор отдельно', async () => {
		const prompts = choose('codex', '', 'claude');
		await run();
		const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
		const instructions = await read('AGENTS.md');
		const original = await read('.agents/skills/' + debug + '/SKILL.md');
		await run();
		assert.equal(prompts.mock.callCount(), 2);
		assert.deepEqual((await fs.readdir(root)).sort(), ['.agents', 'AGENTS.md', 'vendor']);
		await run();
		assert.equal(prompts.mock.callCount(), 3);
		assert.equal(await read('AGENTS.md'), instructions);
		assert.equal(await read('.agents/skills/' + debug + '/SKILL.md'), original);
		await fs.access(path.join(root, '.claude/skills', debug, 'SKILL.md'));
		await fs.access(path.join(root, '.claude/rules', debug + '.md'));
		assert.deepEqual(details, []);
		const icon = async () => ((await panel())[0].iconPath as vscode.ThemeIcon).id;
		await fs.unlink(path.join(root, '.claude/skills', primary, 'SKILL.md'));
		assert.equal(await icon(), 'check');
		await fs.unlink(path.join(root, '.agents/skills', primary, 'SKILL.md'));
		assert.equal(await icon(), 'add');
	});
});

async function oneScriptArchive(revision: string): Promise<Response> {
	const fixture = fixturePath('scoped');
	const zip = new ZipFile();
	for (const file of ['LICENSE', 'skills/onescript/SKILL.md', 'skills/onescript-tests/SKILL.md', 'rules/os-tests.mdc',
		'rules/os-code-style.mdc', 'rules/os-package.mdc', 'rules/os-pitfalls.mdc']) {
		const source = await fs.readFile(path.join(fixture, file), 'utf8');
		zip.addBuffer(Buffer.from(source + '\n' + revision), 'skills-onescript-' + revision + '/' + file);
	}
	zip.end();
	return new Response(await arrayBuffer(zip.outputStream));
}

suite('Установка навыков из панели', () => {
	test('обновляет весь набор и правило Cursor, сохраняет инструкции проекта и защищает несохранённые правки', async function () {
		this.timeout(15000);
		const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-skills-ui-'));
		const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
		const skill = '.cursor/skills/onescript-tests/SKILL.md';
		const rule = '.cursor/rules/os-tests.mdc';
		const personal = 'Соглашения проекта\r\n';
		let revision = 'a'.repeat(40);
		const confirm = mock.method(vscode.window, 'showWarningMessage', async () => undefined);
		const install = () => runWithProject(root, () => new SkillsCommands().install(context, 'onescript'));
		const folder = mock.getter(vscode.workspace, 'workspaceFolders', () => [
			{ uri: vscode.Uri.file(root), name: path.basename(root), index: 0 }
		]);
		const originalFetch = globalThis.fetch;
		const download = mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
			if (url === 'https://api.github.com/repos/yellow-hammer/skills-onescript/commits/main') {
				return new Response(revision);
			}
			if (url === 'https://github.com/yellow-hammer/skills-onescript/archive/' + revision + '.zip') {
				return oneScriptArchive(revision);
			}
			return originalFetch(url, init);
		});
		const errors = mock.method(vscode.window, 'showErrorMessage', async () => undefined);
		const pick = mock.method(vscode.window, 'showQuickPick', async (items: (string | vscode.QuickPickItem)[], options: vscode.QuickPickOptions) => {
			assert.equal(typeof items[0], 'object');
			assert.ok(!options.canPickMany);
			assert.ok(options.title?.includes(path.basename(root)));
			return items.find(item => typeof item !== 'string' && (item.label === 'OneScript' || item.label === 'Cursor'));
		});
		try {
			await fs.writeFile(path.join(root, 'AGENTS.md'), personal);
			await install();
			assert.equal(errors.mock.callCount(), 0, String(errors.mock.calls.at(-1)?.arguments[0]));
			assert.ok((await read(skill)).endsWith(revision));
			assert.ok((await read(rule)).startsWith('---\nglobs: "tests/**/*.os"\nalwaysApply: false\n---\n'));
			assert.deepEqual((await fs.readdir(path.join(root, '.cursor/skills'))).sort(), ['onescript', 'onescript-tests']);

			revision = 'b'.repeat(40);
			await install();
			assert.ok((await read(skill)).endsWith(revision));
			assert.ok((await read(rule)).endsWith(revision));
			assert.deepEqual((await fs.readdir(path.join(root, '.cursor/skills'))).sort(), ['onescript', 'onescript-tests']);
			await assert.rejects(read('.github/instructions/os-tests.instructions.md'), { code: 'ENOENT' });
			await assert.rejects(read('.claude/skills/onescript-tests/SKILL.md'), { code: 'ENOENT' });
			assert.equal(confirm.mock.callCount(), 0);
			assert.equal(pick.mock.callCount(), 2);
			await assert.rejects(fs.access(path.join(root, '.1cpt')), { code: 'ENOENT' });
			assert.equal(await read('AGENTS.md'), personal);
			const before = await read(skill);
			const onDisk = await read(rule);
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root, rule)));
			const editor = await vscode.window.showTextDocument(document);
			revision = 'c'.repeat(40);
			try {
				assert.ok(await editor.edit(edit => edit.insert(new vscode.Position(0, 0), personal)));
				assert.ok(document.isDirty);
				await install();
				assert.match(String(errors.mock.calls.at(-1)?.arguments[0]), /несохранённые изменения/i);
				assert.ok(document.isDirty);
				assert.equal(await read(rule), onDisk);
				assert.equal(await read(skill), before);
			} finally {
				await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
			}
			await fs.writeFile(path.join(root, rule), personal);
			await install();
			assert.ok((await read(rule)).endsWith(revision));
			assert.ok((await read(skill)).endsWith(revision));
			assert.equal(await read('AGENTS.md'), personal);
		} finally {
			confirm.mock.restore();
			pick.mock.restore();
			errors.mock.restore();
			download.mock.restore();
			folder.mock.restore();
			await fs.rm(root, { recursive: true, force: true });
		}
	});

	test('при смене проекта во время чтения навыков строки и галочки 1С не попадают в OneScript', async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-skills-switch-'));
		const designer = path.join(workspace, 'Розница');
		const oneScript = path.join(workspace, 'Autumn');
		const version = mock.method(VRunnerManager.getInstance(), 'getVRunnerVersion', async () => undefined);
		const lookup = mock.method(WorkspaceProjects.prototype, 'projectByRoot', (root: string) => ({
			root, kind: sameProjectRoot(root, oneScript) ? 'onescript' : 'designer'
		}));
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		const skills = async () => {
			const group = (await provider.getChildren()).find(node => node.group === 'skills');
			assert.ok(group);
			return group;
		};
		try {
			const folder = path.join(designer, '.agents', 'skills', primary);
			await fs.mkdir(folder, { recursive: true });
			await fs.copyFile(path.join(extensionPath, 'resources/skills', primary, 'SKILL.md'), path.join(folder, 'SKILL.md'));
			await fs.mkdir(oneScript);
			const previous = runWithProject(designer, () => provider.getChildren());
			provider.refresh();
			assert.deepEqual(await previous, []);
			const group = await runWithProject(designer, skills);
			const pending = runWithProject(designer, () => provider.getChildren(group));
			await runWithProject(oneScript, async () => {
				provider.refresh();
				await pending;
				const rows = (await provider.getChildren(await skills())).filter(node => skillCommand(node)?.startsWith('1c-platform-tools.skills.add'));
				assert.deepEqual(rows.map(row => [row.command?.command, (row.iconPath as vscode.ThemeIcon).id]), [
					['1c-platform-tools.skills.add1cpt', 'add'],
					['1c-platform-tools.skills.addOnescript', 'add']
				]);
			});
		} finally {
			provider.dispose();
			lookup.mock.restore();
			version.mock.restore();
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});
});
