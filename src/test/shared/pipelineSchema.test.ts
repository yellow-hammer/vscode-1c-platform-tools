import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('подсказки полей пайплайна', () => {
	test('VS Code предлагает поля выбранного или определённого по script типа блока', async function () {
		this.timeout(20_000);
		const uri = vscode.Uri.file(fixturePath('pipelineSchema', '.1cpt', 'pipelines.json'));
		const document = await vscode.workspace.openTextDocument(uri);
		await vscode.extensions.getExtension('vscode.json-language-features')?.activate();

		async function check(id: string, expected: string[]): Promise<void> {
			const offset = document.getText().indexOf(`"id": "${id}"`);
			assert.ok(offset >= 0, id);
			const list = await vscode.commands.executeCommand<vscode.CompletionList>(
				'vscode.executeCompletionItemProvider', uri, document.positionAt(offset)
			);
			const fields = list.items.map(({ label }) => typeof label === 'string' ? label : label.label);
			assert.ok(fields.includes('retry'), id);
			for (const name of ['command', 'options', 'profile', 'environment', 'script', 'timeout', 'message']) {
				assert.equal(fields.includes(name), expected.includes(name), `${id}: ${name}`);
			}
		}

		const command = ['command', 'options', 'profile', 'environment'];
		await check('build', command);
		await check('checkBuild', ['script', 'timeout', 'environment']);
		await check('ask', ['message']);
		await check('implicitShell', ['timeout', 'environment']);
		await check('implicitCommand', command);
	});
});
