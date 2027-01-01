import * as assert from 'node:assert';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { SyntaxCheckDiagnostics } from '../../features/diagnostics/syntaxCheckDiagnostics';
import type { SyntaxCheckFinding } from '../../features/diagnostics/syntaxCheckJUnit';
import type { VRunnerManager } from '../../shared/vrunnerManager';

const LAYOUTS = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout');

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
