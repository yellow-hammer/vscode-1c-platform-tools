import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { arrayBuffer } from 'node:stream/consumers';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ZipFile } from 'yazl';
import { SkillsCommands } from '../../commands/skillsCommands';
import { runWithProject } from '../../shared/workspaceProjects';
import { readCatalog } from '../../features/skills/catalog';
import { apply, location, status } from '../../features/skills/store';

const extensionPath = path.resolve(__dirname, '../../..');
const context = { extensionPath, extension: { packageJSON: { version: '1.0.0' } } } as vscode.ExtensionContext;
const debug = '1c-platform-tools-debug';
const tests = '1c-platform-tools-test';

suite('Выбор навыков и агентов', () => {
	let root: string;
	let details: string[];
	let consent: boolean;
	const loc = () => location(root);
	const run = (source: '1cpt' | 'cc' = '1cpt') => new SkillsCommands().manage(context, source);
	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-choice-'));
		details = [];
		consent = true;
		mock.getter(vscode.workspace, 'workspaceFolders', () => [{ uri: vscode.Uri.file(root), name: path.basename(root), index: 0 }]);
		mock.method(vscode.window, 'showInformationMessage', async () => undefined);
		mock.method(vscode.window, 'showErrorMessage', (message: string) => assert.fail(message));
		mock.method(vscode.window, 'showWarningMessage', async (_: string, options: vscode.MessageOptions, action: string) => {
			details.push(options.detail ?? '');
			return consent ? action : undefined;
		});
	});
	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
	});
	function choose(action: string, agents: string[]) {
		mock.method(vscode.window, 'showQuickPick', async (items: (string | { id?: string; label: string; item?: unknown })[]) => {
			if (typeof items[0] === 'string') {
				return items[0] === 'Выбрать агентов проекта' ? 'Выбрать агентов проекта' : action;
			}
			return items.filter(i => typeof i !== 'string' && (i.id ? agents.includes(i.id) : i.item || [debug, tests].includes(i.label)));
		});
	}

	test('перенос из выбора навыков сохраняет отмеченный новый навык', async () => {
		await fs.cp(path.join(extensionPath, 'resources/skills', debug), path.join(root, '.cursor/skills', debug), { recursive: true });
		choose('Выбрать навыки', ['codex']);
		await run();
		assert.deepEqual((await status(loc())).sources['1cpt']?.names, [debug, tests]);
	});

	test('стандарты из менеджера и палитры устанавливаются из проверенного архива выпуска', async function () {
		this.timeout(15000);
		const fixture = path.join(extensionPath, 'src/test/fixtures/standards');
		const zip = new ZipFile();
		const name = '1c-standards';
		const reference = 'references/metadata/documents.md';
		for (const file of ['LICENSE', 'skills/' + name + '/SKILL.md', 'skills/' + name + '/' + reference]) {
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
		let changeAgents = false;
		mock.method(vscode.window, 'showQuickPick', async (items: (string | { id?: string; source?: string })[]) => {
			if (typeof items[0] === 'string') {
				assert.ok(!items.includes('Выбрать навыки'));
				return changeAgents && items.includes('Выбрать агентов') ? 'Выбрать агентов' : items[0];
			}
			return items.find(i => typeof i !== 'string' && i.source === 'standards')
				?? items.filter(i => typeof i !== 'string' && (i.id === 'claude' || (!changeAgents && i.id === 'codex')));
		});
		await vscode.commands.executeCommand('1c-platform-tools.skills.manage');
		const installed = (await status(loc())).sources.standards!;
		assert.equal(installed.version, release.tag_name + '@' + hash);
		assert.deepEqual(installed.names, [name]);
		const dir = '.agents/skills/' + name + '/';
		const entry = '.claude/skills/' + name + '/SKILL.md';
		const plugin = '.claude/skills/1cpt-standards/.claude-plugin/plugin.json';
		assert.deepEqual(Object.keys(installed.files).sort(), [dir + 'LICENSE', dir + 'SKILL.md', dir + reference, plugin]);
		const manifest = JSON.parse(await fs.readFile(path.join(root, plugin), 'utf8'));
		const command = manifest.commands[name].content;
		assert.ok(command.includes('@"${CLAUDE_PLUGIN_ROOT}/../../../' + dir + 'SKILL.md"'));
		assert.ok(command.includes('Ресурсы этого навыка лежат в каталоге ${CLAUDE_PLUGIN_ROOT}/../../../' + dir));
		assert.doesNotMatch(command, /documents\.md/);
		await assert.rejects(fs.access(path.join(root, entry)), { code: 'ENOENT' });
		const document = await fs.readFile(path.join(root, dir, reference));
		assert.deepEqual(calls, [api, base + release.tag_name + '/1c-standards.zip']);
		release.tag_name = 'v1.2.4';
		changeAgents = true;
		await vscode.commands.executeCommand('1c-platform-tools.skills.addDevRules');
		assert.deepEqual(await fs.readFile(path.join(root, '.claude/skills', name, reference)), document);
		await assert.rejects(fs.access(path.join(root, dir, reference)), { code: 'ENOENT' });
		await assert.rejects(fs.access(path.join(root, plugin)), { code: 'ENOENT' });
		assert.match(await fs.readFile(path.join(root, entry), 'utf8'), /documents\.md/);
		assert.deepEqual(calls.slice(2), [base + 'v1.2.3/1c-standards.zip']);
		changeAgents = false;
		await vscode.commands.executeCommand('1c-platform-tools.skills.addDevRules');
		assert.deepEqual(calls.slice(3), [api, base + release.tag_name + '/1c-standards.zip']);
		assert.equal((await status(loc())).sources.standards?.version, release.tag_name + '@' + hash);
		// У прямого вызова корень берётся из текущего проекта, а не из диалога VS Code.
		release.tag_name = 'v1.2.5';
		await runWithProject(root, () => new SkillsCommands().manage(context, 'standards', 'agents'));
		const updated = (await status(loc())).sources.standards!;
		assert.equal(updated.version, release.tag_name + '@' + hash);
		assert.deepEqual(updated.agents, ['claude']);
	});

	const ccFixture = path.join(extensionPath, 'src/test/fixtures/skills');
	async function ccArchive(revision: string, withReport: boolean): Promise<Response> {
		const zip = new ZipFile();
		const prefix = 'cc-1c-skills-' + revision + '/';
		const base = prefix + '.agents/skills/';
		const skills = withReport ? ['epf-build', 'erf-build'] : ['epf-build'];
		zip.addFile(path.join(ccFixture, 'LICENSE'), prefix + 'LICENSE');
		zip.addBuffer(Buffer.from(JSON.stringify({ platform: 'agents', runtime: 'powershell', skills })), base + '.cc-1c-skills.json');
		for (const name of skills) {
			const raw = await fs.readFile(path.join(ccFixture, '.claude/skills', name, 'SKILL.md'), 'utf8');
			const text = raw.replace('.claude/skills/', '.agents/skills/').replace('${CLAUDE_SKILL_DIR}/../', '.agents/skills/');
			zip.addBuffer(Buffer.from(text), base + name + '/SKILL.md');
		}
		const script = 'epf-build/scripts/test.ps1';
		zip.addFile(path.join(ccFixture, '.claude/skills', script), base + script);
		zip.end();
		return new Response(await arrayBuffer(zip.outputStream));
	}

	test('команда конвертации данных устанавливает навыки КД и правила из одного архива', async () => {
		const revision = 'a'.repeat(40);
		const repo = 'yellow-hammer/skills-data-conversion';
		const prefix = 'skills-data-conversion-' + revision + '/';
		const zip = new ZipFile();
		zip.addFile(path.join(ccFixture, 'LICENSE'), prefix + 'LICENSE');
		zip.addBuffer(Buffer.from('---\nname: 1c-kd2\ndescription: КД2\n---\n\nТекст'), prefix + 'skills/1c-kd2/SKILL.md');
		zip.addBuffer(Buffer.from('---\nglobs: "**/{ПравилаОбмена.xml,ExchangeRules.xml}"\nalwaysApply: false\n---\n\nПроверка'),
			prefix + 'rules/kd2-exchange.mdc');
		zip.end();
		const archive = await arrayBuffer(zip.outputStream);
		mock.method(globalThis, 'fetch', async (url: string) => {
			if (url === 'https://api.github.com/repos/' + repo + '/commits/main') {
				return new Response(revision);
			}
			assert.equal(url, 'https://github.com/' + repo + '/archive/' + revision + '.zip');
			return new Response(archive);
		});
		choose('Установить весь набор', ['claude', 'cursor', 'codex']);
		await vscode.commands.executeCommand('1c-platform-tools.skills.addDataConversion');
		const installed = (await status(loc())).sources.conversion!;
		assert.deepEqual(installed.names, ['1c-kd2']);
		assert.ok(installed.files['.agents/skills/1c-kd2/SKILL.md']);
		assert.ok(installed.files['.claude/skills/1cpt-conversion/.claude-plugin/plugin.json']);
		assert.ok(installed.files['.cursor/rules/kd2-exchange.mdc']);
		assert.ok(installed.files['.claude/rules/1cpt/kd2-exchange.md']);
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
		const actions: string[][] = [];
		mock.method(vscode.window, 'showQuickPick', async (items: string[] | { id: string }[]) => {
			if (typeof items[0] !== 'string') {
				return items.filter(i => typeof i !== 'string' && ['codex', 'claude', 'cursor'].includes(i.id));
			}
			if (items[0] !== 'Выбрать агентов проекта') {
				actions.push(items as string[]);
			}
			return items[0];
		});
		await run('cc');
		assert.deepEqual((await status(loc())).sources.cc?.names, ['epf-build']);
		revision = 'b'.repeat(40);
		await run('cc');
		const installed = (await status(loc())).sources.cc!;
		assert.deepEqual(installed.names, ['epf-build', 'erf-build']);
		assert.deepEqual(installed.agents?.slice().sort(), ['claude', 'codex', 'cursor']);
		assert.equal(installed.version, revision);
		assert.deepEqual(actions.map(items => items[0]), ['Установить весь набор', 'Обновить весь набор']);
		assert.ok(!actions.flat().includes('Выбрать навыки'));
		await fs.access(path.join(root, '.agents/skills/epf-build/scripts/test.ps1'));
		const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
		const key = 'erf-build/SKILL.md';
		const original = await read('.agents/skills/' + key);
		assert.ok(original.includes('.agents/skills/epf-build/scripts/test.ps1'));
		assert.match(original, /^disable-model-invocation: true$/m);
		const imported = JSON.parse(await read('.claude/skills/1cpt-cc/.claude-plugin/plugin.json')).commands['erf-build'].content;
		assert.ok(imported.includes('@"${CLAUDE_PLUGIN_ROOT}/../../../.agents/skills/' + key + '"'));
		assert.match(imported, /^disable-model-invocation: true$/m);
		assert.doesNotMatch(imported, /test\.ps1/);
		assert.match(await read('.agents/skills/erf-build/agents/openai.yaml'), /allow_implicit_invocation: false/);
		assert.deepEqual((await fs.readdir(path.join(root, '.agents/skills'))).sort(), ['epf-build', 'erf-build']);
		assert.deepEqual(await fs.readdir(path.join(root, '.claude/skills')), ['1cpt-cc']);
		assert.deepEqual((await fs.readdir(root)).sort(), ['.1cpt', '.agents', '.claude']);
	});

	test('перенос одного старого навыка cc предлагает весь набор и оставляет исходник при отказе', async () => {
		const old = path.join(root, '.claude/skills/epf-build');
		await fs.cp(path.join(ccFixture, '.claude/skills/epf-build'), old, { recursive: true });
		const revision = 'a'.repeat(40);
		mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('.zip') ? ccArchive(revision, true) : new Response(revision));
		choose('Перенести старые установки', ['codex']);
		consent = false;
		await run('cc');
		assert.match(details.join(' '), /erf-build/);
		assert.deepEqual(await fs.readdir(root), ['.claude']);
		await fs.access(path.join(old, 'SKILL.md'));
		consent = true;
		await run('cc');
		assert.deepEqual((await status(loc())).sources.cc?.names, ['epf-build', 'erf-build']);
		await assert.rejects(fs.access(path.join(old, 'SKILL.md')), { code: 'ENOENT' });
	});

	test('добавление Claude к Grok требует согласия на перенос, повторный выбор не спрашивает снова', async () => {
		const catalog = await readCatalog(extensionPath, '1cpt', '1.0.0');
		await apply(loc(), catalog, [debug], ['grok']);
		choose('Выбрать агентов', ['claude', 'grok']);
		consent = false;
		await run();
		assert.match(details.join(' '), /\.grok\/skills/);
		await fs.access(path.join(root, '.grok/skills', debug, 'SKILL.md'));
		consent = true;
		await run();
		await run();
		assert.equal(details.length, 2);
		await fs.access(path.join(root, '.claude/skills', debug, 'SKILL.md'));
		await assert.rejects(fs.access(path.join(root, '.grok/skills', debug, 'SKILL.md')), { code: 'ENOENT' });
	});
});

async function oneScriptArchive(revision: string): Promise<Response> {
	const fixture = path.resolve(__dirname, '../../../src/test/fixtures/scoped');
	const zip = new ZipFile();
	for (const file of ['LICENSE', 'skills/onescript/SKILL.md', 'skills/onescript-tests/SKILL.md', 'rules/os-tests.mdc']) {
		const source = await fs.readFile(path.join(fixture, file), 'utf8');
		zip.addBuffer(Buffer.from(source + '\n' + revision), 'skills-onescript-' + revision + '/' + file);
	}
	zip.end();
	return new Response(await arrayBuffer(zip.outputStream));
}

suite('Управление навыками', () => {
	test('обновляет выбранный навык и правило Cursor, сохраняет инструкции проекта и локальные правки', async function () {
		this.timeout(15000);
		const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-skills-ui-'));
		const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
		const skill = '.agents/skills/onescript-tests/SKILL.md';
		const rule = '.cursor/rules/os-tests.mdc';
		const personal = 'Соглашения проекта\r\n';
		let revision = 'a'.repeat(40);
		let action = 'Выбрать навыки';
		const manage = () => vscode.commands.executeCommand('1c-platform-tools.skills.manage');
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
			if (typeof items[0] === 'string') {
				return items.find(item => item === action);
			}
			if (options.canPickMany) {
				return items.filter(item => typeof item !== 'string'
					&& (item.label === 'onescript-tests' || item.label === 'Codex' || item.label.startsWith('Cursor')));
			}
			assert.ok(options.title?.includes(path.basename(root)));
			return items.find(item => typeof item !== 'string' && item.label === 'OneScript');
		});
		try {
			await fs.writeFile(path.join(root, 'AGENTS.md'), personal);
			await manage();
			assert.equal(errors.mock.callCount(), 0, String(errors.mock.calls.at(-1)?.arguments[0]));
			assert.ok((await read(skill)).endsWith(revision));
			assert.ok((await read(rule)).startsWith('---\nglobs: "**/tests/**/*.os"\nalwaysApply: false\n---\n'));
			assert.deepEqual(await fs.readdir(path.join(root, '.agents/skills')), ['onescript-tests']);

			action = 'Обновить установленные';
			revision = 'b'.repeat(40);
			await manage();
			assert.ok((await read(skill)).endsWith(revision));
			assert.ok((await read(rule)).endsWith(revision));
			assert.deepEqual(await fs.readdir(path.join(root, '.agents/skills')), ['onescript-tests']);
			await assert.rejects(read('.github/instructions/os-tests.instructions.md'), { code: 'ENOENT' });
			await assert.rejects(read('.claude/skills/onescript-tests/SKILL.md'), { code: 'ENOENT' });
			const manifest = await read('.1cpt/skills.json');
			assert.deepEqual(JSON.parse(manifest).sources.onescript.agents.sort(), ['codex', 'cursor']);
			assert.equal(await read('AGENTS.md'), personal);

			const before = await read(skill);
			const onDisk = await read(rule);
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root, rule)));
			const editor = await vscode.window.showTextDocument(document);
			revision = 'c'.repeat(40);
			try {
				assert.ok(await editor.edit(edit => edit.insert(new vscode.Position(0, 0), personal)));
				assert.ok(document.isDirty);
				await manage();
				assert.match(String(errors.mock.calls.at(-1)?.arguments[0]), /несохранённые изменения/i);
				assert.ok(document.isDirty);
				assert.equal(await read(rule), onDisk);
				assert.equal(await read(skill), before);
				assert.equal(await read('.1cpt/skills.json'), manifest);
			} finally {
				await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
			}
			await fs.writeFile(path.join(root, rule), personal);
			await manage();
			assert.match(String(errors.mock.calls.at(-1)?.arguments[0]), /Конфликт.*os-tests\.mdc/);
			assert.equal(await read(rule), personal);
			assert.equal(await read(skill), before);
			assert.equal(await read('.1cpt/skills.json'), manifest);
		} finally {
			pick.mock.restore();
			errors.mock.restore();
			download.mock.restore();
			folder.mock.restore();
			await fs.rm(root, { recursive: true, force: true });
		}
	});
});
