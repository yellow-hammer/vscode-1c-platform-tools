import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { withFormSnapshot } from '../../features/metadata/formEditingDocument';

suite('Редактор заимствованной формы EDT', () => {
	test('передаёт сохранённую форму в черновик как отдельный файл', async () => {
		const project = await fs.mkdtemp(path.join(os.tmpdir(), 'form-adopted-project-'));
		try {
			const directory = path.join(project, 'src', 'CommonForms', 'Форма');
			const form = path.join(directory, 'Form.form');
			const base = path.join(directory, 'BaseForm', 'Form.form');
			await fs.mkdir(path.dirname(base), { recursive: true });
			await fs.writeFile(form, '<Form><title>Расширение</title></Form>');
			await fs.writeFile(base, '<Form><title>Конфигурация</title></Form>');
			const document = await vscode.workspace.openTextDocument(form);

			await withFormSnapshot(document, document.getText(), async (snapshot) => {
				const snapshotBase = path.join(path.dirname(snapshot), 'BaseForm', 'Form.form');
				assert.strictEqual(await fs.readFile(snapshotBase, 'utf8'), '<Form><title>Конфигурация</title></Form>');
				await fs.writeFile(snapshotBase, '<Form/>');
			});

			assert.strictEqual(await fs.readFile(base, 'utf8'), '<Form><title>Конфигурация</title></Form>');
		} finally {
			await fs.rm(project, { recursive: true, force: true });
		}
	});
});
