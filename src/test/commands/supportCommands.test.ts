import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { SupportCommands } from '../../commands/supportCommands';
import type { VRunnerIntent } from '../../shared/vrunnerCli';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject } from '../../shared/workspaceProjects';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('Поставка конфигурации', () => {
	const runner = VRunnerManager.getInstance();
	let root: string;

	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-delivery-'));
		await fs.cp(fixturePath('projectLayout', 'edt-workspace', 'ssl31'), root, { recursive: true });
		mock.method(runner, 'getExtensionPath', () => path.resolve(__dirname, '../../..'));
		mock.method(runner, 'getDistPath', () => 'dist');
	});

	teardown(async () => {
		mock.restoreAll();
		await fs.rm(root, { recursive: true, force: true });
	});

	test('в описание и имя каталога попадает выбранная версия', async () => {
		mock.method(vscode.window, 'showInputBox', async (options: vscode.InputBoxOptions) => {
			assert.equal(options.value, '3.1.11.392');
			return '3.1.11.393';
		});
		await runWithProject(root, () => new SupportCommands().createDeliveryDescriptionFile());
		const file = path.join(root, 'dist', '3.1.11.393', 'Комплект.edf');
		assert.ok((await fs.readFile(file, 'utf8')).includes('"3.1.11.393"'));
	});

	test('замена описания требует подтверждения', async () => {
		mock.method(vscode.window, 'showInputBox', async () => '3.1.11.392');
		let confirm = false;
		const question = mock.method(vscode.window, 'showWarningMessage',
			async (_: string, options: vscode.MessageOptions, action: string) => confirm && options.modal ? action : undefined);
		const create = () => runWithProject(root, () => new SupportCommands().createDeliveryDescriptionFile());
		const file = path.join(root, 'dist', '3.1.11.392', 'Комплект.edf');
		await create();
		assert.equal(question.mock.callCount(), 0);
		const original = await fs.readFile(file, 'utf8');
		await fs.appendFile(file, 'правка');
		await create();
		assert.equal(await fs.readFile(file, 'utf8'), original + 'правка');
		confirm = true;
		await create();
		assert.equal(await fs.readFile(file, 'utf8'), original);
	});

	test('для CFU берутся только более ранние версии с файлом поставки', async () => {
		for (const version of ['1.0.0.2', '1.0.0.10', '1.0.1.1', '1.1.0.1', '2.0.0.1', 'backup', '0.1-old']) {
			const dir = path.join(root, 'dist', version);
			await fs.mkdir(dir, { recursive: true });
			await fs.writeFile(path.join(dir, '1Cv8.cf'), '');
		}
		await fs.mkdir(path.join(root, 'dist', '1.0.0.1'));
		mock.method(runner, 'ensureProfileSettingsFile', async () => true);
		mock.method(runner, 'getIbConnectionParam', async () => []);
		mock.method(vscode.window, 'showInputBox', async () => '1.0.1.1');
		class Delivery extends SupportCommands {
			previous: string[] = [];

			protected override async runPlanned([intent]: readonly VRunnerIntent[]) {
				assert.equal(intent.kind, 'run.designer');
				this.previous = Array.from((intent.additional ?? '').matchAll(/ -f "([^"]+)"/g), match => match[1]);
				return true;
			}
		}
		for (const mode of ['cfu', 'cf+cfu']) {
			const pick = mock.method(vscode.window, 'showQuickPick', async (items: { mode: string }[]) => items.find(i => i.mode === mode));
			const commands = new Delivery();
			await runWithProject(root, () => commands.createDistributionFiles());
			pick.mock.restore();
			assert.deepEqual(commands.previous, ['1.0.0.2', '1.0.0.10'].map(v => path.join('dist', v, '1Cv8.cf')));
		}
	});
});
