import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ExtensionsCommands } from '../../commands/extensionsCommands';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('Лицензии тестовых расширений', () => {
	let root: string;
	let commands: ExtensionsCommands;
	let success: boolean;
	const file = (name: string) => path.join(root, 'vendor', name);
	const yaxunit = 'https://raw.githubusercontent.com/bia-technologies/yaxunit/refs/tags/25.12/';
	const client = 'https://raw.githubusercontent.com/1c-neurofish/onec-client-mcp-devkit/refs/tags/v0.6.6/';

	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-licenses-'));
		commands = new ExtensionsCommands(createMockExtensionContext());
		success = true;
		const runner = VRunnerManager.getInstance();
		mock.method(runner, 'getWorkspaceRoot', () => root);
		mock.method(runner, 'getOutPath', () => 'build/out');
		mock.method(runner, 'shouldUseDocker', async () => true);
		mock.method(runner, 'ensureProfileSettingsFile', async () => true);
		mock.method(runner, 'getIbConnectionParam', async () => []);
		mock.method(runner, 'getConfiguredIbConnection', async () => undefined);
		mock.method(runner, 'supportsVRunnerFeature', async () => true);
		mock.method(runner, 'planIntentSteps', async () => ({ steps: [['cfe', 'decompile']], intentEnds: [1], notices: [] }));
		mock.method(runner, 'executeVRunnerBatch', async () => ({ success, exitCode: success ? 0 : 1, stdout: '', stderr: '' }));
	});

	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { force: true, recursive: true });
	});

	function github(license: (url: string) => Response, download = 'cfe', check: 'digest' | 'size' | 'none' = 'digest') {
		mock.method(globalThis, 'fetch', async (url: string) => {
			if (url.startsWith('https://api.github.com/')) {
				const name = url.includes('/yaxunit/') ? 'yaxunit' : 'client_mcp';
				const releases = JSON.parse(await fs.readFile(fixturePath('extensionReleases', name + '.json'), 'utf8')) as
					{ assets: { size?: number; digest?: string | null }[] }[];
				// В ответе API описан ожидаемый файл, скачивание может вернуть другое содержимое.
				for (const asset of releases[0].assets) {
					if (check !== 'none') {
						asset.size = Buffer.byteLength('cfe');
						asset.digest = check === 'digest' ? 'sha256:' + createHash('sha256').update('cfe').digest('hex') : null;
					}
				}
				return Response.json(releases);
			}
			if (url.endsWith('.cfe')) {
				return new Response(download);
			}
			return license(url);
		});
	}

	for (const [label, command, name, response, check] of [
		['YAxUnit', 'addYaxunit', 'YAXUNIT.cfe', 'bad', 'digest'],
		['MCP Vanessa Automation', 'addVanessaMcp', 'client_mcp.cfe', '<html>proxy</html>', 'size'],
		['Релиз без суммы и размера', 'addYaxunit', 'YAXUNIT.cfe', 'bad', 'none'],
	] as const) {
		test(`${label}: при подмене файла прежнее расширение остаётся и разборка не запускается`, async () => {
			const target = path.join(root, 'build/out/tests/cfe', name);
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, 'прежний файл');
			github(() => new Response(''), response, check);
			const plan = mock.method(VRunnerManager.getInstance(), 'planIntentSteps');
			const result = await commands[command]({ wait: true });
			assert.equal(result?.success, false);
			assert.match(result.stderr, check === 'none' ? /контрольной суммы/ : /прокси/);
			assert.equal(plan.mock.callCount(), 0);
			assert.equal(await fs.readFile(target, 'utf8'), 'прежний файл');
			assert.deepEqual(await fs.readdir(path.dirname(target)), [name]);
		});
	}

	test('обе команды сохраняют лицензии релиза, для MCP Vanessa Automation добавляется GPL 3.0', async () => {
		let revision = '1';
		github(url => new Response(revision + ' ' + url + '\r\n'));
		assert.ok((await commands.addYaxunit({ wait: true }))?.success);
		assert.ok((await commands.addVanessaMcp({ wait: true }))?.success);
		assert.equal(await fs.readFile(file('yaxunit/LICENSE'), 'utf8'), '1 ' + yaxunit + 'LICENSE\r\n');
		assert.equal(await fs.readFile(file('yaxunit/COPYRIGHT'), 'utf8'), '1 ' + yaxunit + 'COPYRIGHT\r\n');
		assert.deepEqual((await fs.readdir(file('onec-client-mcp-devkit'))).sort(), ['COPYING', 'LICENSE']);
		assert.equal(await fs.readFile(file('onec-client-mcp-devkit/LICENSE'), 'utf8'), '1 ' + client + 'LICENSE\r\n');
		const gpl = await fs.readFile(path.resolve(__dirname, '../../../resources/licenses/GPL-3.0.txt'));
		assert.deepEqual(await fs.readFile(file('onec-client-mcp-devkit/COPYING')), gpl);
		assert.deepEqual((await fs.readdir(file('yaxunit'))).sort(), ['COPYRIGHT', 'LICENSE']);
		revision = '2';
		await commands.addYaxunit({ wait: true });
		assert.equal(await fs.readFile(file('yaxunit/LICENSE'), 'utf8'), '2 ' + yaxunit + 'LICENSE\r\n');
	});

	test('ошибка разборки не запускает загрузку лицензий', async () => {
		success = false;
		const request = mock.fn(() => new Response(''));
		github(request);
		assert.equal((await commands.addYaxunit({ wait: true }))?.success, false);
		assert.equal(request.mock.callCount(), 0);
		await assert.rejects(fs.access(file('')), { code: 'ENOENT' });
	});

	test('при добавлении MCP Vanessa Automation несохранённая правка блокирует замену и вызывает одно предупреждение', async () => {
		const license = file('onec-client-mcp-devkit/LICENSE');
		await fs.mkdir(path.dirname(license), { recursive: true });
		await fs.writeFile(license, 'прежняя версия');
		github(() => new Response('новая версия'));
		mock.getter(vscode.workspace, 'textDocuments', () => [{ isDirty: true, uri: vscode.Uri.file(license) }]);
		mock.method(vscode.window, 'showQuickPick', async (items: vscode.QuickPickItem[]) => items[0]);
		mock.method(VRunnerManager.getInstance(), 'executeVRunnerCommandsInSequenceAndWait', async () => 0);
		const warnings: string[] = [];
		const done = new Promise<void>(resolve => {
			mock.method(vscode.window, 'showWarningMessage', async (message: string) => {
				warnings.push(message);
				resolve();
			});
		});
		await commands.addVanessaMcp();
		await done;
		assert.equal(warnings.length, 1);
		assert.equal(await fs.readFile(license, 'utf8'), 'прежняя версия');
	});

	test('недоступный COPYRIGHT сохраняет прежний комплект и возвращает замечание без диалога', async () => {
		const warning = mock.method(vscode.window, 'showWarningMessage', async () => undefined);
		await fs.mkdir(file('yaxunit'), { recursive: true });
		await fs.writeFile(file('yaxunit/LICENSE'), 'прежняя версия');
		github(url => url.endsWith('/COPYRIGHT') ? new Response('', { status: 404 }) : new Response('новая версия'));
		const result = await commands.addYaxunit({ wait: true });
		assert.ok(result?.success);
		assert.match(result.stdout, /лицензию YAxUnit/);
		assert.equal(warning.mock.callCount(), 0);
		assert.equal(await fs.readFile(file('yaxunit/LICENSE'), 'utf8'), 'прежняя версия');
		assert.deepEqual(await fs.readdir(file('yaxunit')), ['LICENSE']);
	});
});
