import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { SyntaxCheckDiagnostics } from '../../features/diagnostics/syntaxCheckDiagnostics';
import type { SyntaxCheckFinding } from '../../features/diagnostics/syntaxCheckJUnit';
import type { VRunnerManager } from '../../shared/vrunnerManager';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { testingVRunner } from '../fixtures/helpers/testingVRunner';

const LAYOUTS = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout');

suite('синтаксический контроль: каталог отчёта', () => {
	test('удаление и возврат каталога обновляют замечания', async function () {
		this.timeout(30_000);
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'syntax-report-'));
		const build = path.join(root, 'build');
		const report = path.join(build, 'syntax', 'junit.xml');
		const target = vscode.Uri.file(path.join(root, 'env.json'));
		fs.mkdirSync(path.dirname(report), { recursive: true });
		fs.copyFileSync(fixturePath('syntax-check', 'junit.xml'), report);
		const diagnostics = new SyntaxCheckDiagnostics(testingVRunner({
			getWorkspaceRoot: () => root,
			settingsLayerFiles: () => ['env.json'],
			readActiveSettings: async () => ({ settings: { 'syntax-check': { '--junitpath': report } }, schema: 'v2' }),
		}));
		const expectCount = async (count: number) => {
			for (let i = 0; i < 80 && vscode.languages.getDiagnostics(target).length !== count; i++) {
				await delay(100);
			}
			assert.strictEqual(vscode.languages.getDiagnostics(target).length, count);
		};
		try {
			await expectCount(1);
			await delay(1000);
			fs.renameSync(build, build + '-old');
			await expectCount(0);
			fs.renameSync(build + '-old', build);
			await expectCount(1);
		} finally {
			diagnostics.dispose();
			fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
		}
	});
});

suite('синтаксический контроль: замечание без модуля', () => {
	for (const [name, project, expected] of [
		['выгрузки конфигуратора', 'designer', 'src/cf/Configuration.xml'],
		['EDT', 'edt-workspace', 'ssl31/src/Configuration/Configuration.mdo'],
	]) {
		test(`в проекте ${name} стоит на описании конфигурации`, async () => {
			const event = new vscode.EventEmitter<void>();
			const diagnostics = new SyntaxCheckDiagnostics({
				onDidChangeActiveEnvProfile: event.event,
				onDidChangeActiveEnvironment: event.event,
				getWorkspaceRoot: () => undefined,
			} as unknown as VRunnerManager);
			try {
				const finding: SyntaxCheckFinding = {
					metadataPath: 'Неизвестно.Замечание',
					message: 'Замечание без модуля',
					severity: 'error',
				};
				await (diagnostics as unknown as {
					publish(findings: SyntaxCheckFinding[], root: string): Promise<void>;
				}).publish([finding], path.join(LAYOUTS, project));

				const files = vscode.languages.getDiagnostics()
					.filter(([, items]) => items.some((item) => item.message.includes(finding.message)))
					.map(([uri]) => path.relative(path.join(LAYOUTS, project), uri.fsPath).split(path.sep).join('/'));
				assert.deepStrictEqual(files, [expected]);
			} finally {
				diagnostics.dispose();
				event.dispose();
			}
		});
	}
});
