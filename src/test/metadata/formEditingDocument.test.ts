import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { beginFormEditing, canDiscardFormChanges, discardFormChanges, isFormDocumentDirty, saveFormDocument, withFormSnapshot, withBorrowSnapshot } from '../../features/metadata/formEditingDocument';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('Заимствование реквизита формы', () => {
	for (const edt of [false, true]) {
		const format = edt ? '1C:EDT' : '1C:Конфигуратор';
		test(format + ' передаёт связанные файлы в черновик по одному разу', async () => {
			const root = await fs.mkdtemp(path.join(os.tmpdir(), 'form-borrow-'));
			try {
				const source = edt ? fixturePath('projectLayout', 'edt-workspace', 'ssl31', 'src')
					: fixturePath('projectLayout', 'designer', 'src', 'cf');
				const config = edt ? 'Configuration/Configuration.mdo' : 'Configuration.xml';
				const catalog = edt ? 'Catalogs/Валюты/Валюты.mdo' : 'Catalogs/Валюты.xml';
				const form = path.join(root, 'CommonForms', 'Форма', edt ? 'Form.form' : 'Ext/Form.xml');
				await fs.mkdir(path.dirname(form), { recursive: true });
				await fs.writeFile(form, '');
				if (edt) {
					const base = path.join(path.dirname(form), 'BaseForm');
					await fs.mkdir(base);
					await fs.copyFile(form, path.join(base, 'Form.form'));
				} else {
					await fs.copyFile(fixturePath('workspace-templates', 'full-1c-project', 'src', 'cfe',
						'Расширение1', 'ConfigDumpInfo.xml'), path.join(root, 'ConfigDumpInfo.xml'));
				}
				for (const file of [config, catalog]) {
					await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
					await fs.copyFile(path.join(source, file), path.join(root, file));
				}
				const document = await vscode.workspace.openTextDocument(form);
				const plan: Parameters<typeof withBorrowSnapshot>[4] = { root, changes: [], created: [] };
				const configuration = path.join(root, config);
				await withBorrowSnapshot(document, '', configuration, [catalog, catalog, config], plan, async (_, copy) => {
					const stage = edt ? path.dirname(path.dirname(copy)) : path.dirname(copy);
					const staged = path.join(stage, catalog);
					assert.deepEqual(await fs.readFile(staged), await fs.readFile(path.join(root, catalog)));
					await assert.rejects(fs.stat(path.join(stage, 'ConfigDumpInfo.xml')), { code: 'ENOENT' });
					await fs.appendFile(staged, '\n');
				});
				const changed = plan.changes.filter(({ snapshot, after }) => snapshot.before !== after);
				const files = changed.map(({ snapshot }) => path.relative(root, snapshot.document.uri.fsPath));
				assert.deepEqual(files, [path.normalize(catalog)]);
				assert.equal(plan.changes.length, edt ? 3 : 2);
				assert.deepEqual(plan.created, []);
				for (const { snapshot } of plan.changes) {
					assert.deepEqual(await fs.readFile(snapshot.document.uri.fsPath), snapshot.disk);
				}
				const unexpected = async () => assert.fail('Недопустимая зависимость попала в черновик');
				await assert.rejects(withBorrowSnapshot(document, '', configuration, ['../file'], plan, unexpected), /путь формы/);
				await assert.rejects(withBorrowSnapshot(document, '', configuration, [path.relative(root, form)], plan, unexpected),
					/сама форма/);
			} finally {
				await fs.rm(root, { recursive: true, force: true });
			}
		});
	}
});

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

suite('Отмена изменений формы', () => {
	test('подтверждение возвращает последний сохранённый текст, отказ сохраняет черновик', async () => {
		const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'form-discard-'));
		try {
			const file = path.join(directory, 'Form.xml');
			const saved = '<Form>\r\n</Form>';
			await fs.writeFile(file, '\uFEFF' + saved);
			const document = await vscode.workspace.openTextDocument(file);
			await beginFormEditing(document);
			const change = async (value: string) => {
				const edit = new vscode.WorkspaceEdit();
				edit.insert(document.uri, document.positionAt(6), value);
				assert.ok(await vscode.workspace.applyEdit(edit));
			};
			const others = await Promise.all(['Other.xml', 'Module.bsl'].map(async (name) => {
				const target = path.join(directory, name);
				await fs.writeFile(target, 'original');
				return vscode.workspace.openTextDocument(target);
			}));
			const shared = new vscode.WorkspaceEdit();
			for (const doc of [document, ...others]) {
				shared.insert(doc.uri, doc.positionAt(0), 'draft');
			}
			assert.ok(await vscode.workspace.applyEdit(shared));
			await change('1');
			await change('2');
			const draft = document.getText();
			assert.equal(await discardFormChanges(document, () => true, async () => false), false);
			assert.equal(document.getText(), draft);
			await assert.rejects(discardFormChanges(document, () => true, async () => {
				await change('3');
				return true;
			}), /изменилась/);
			assert.ok(isFormDocumentDirty(document));
			assert.ok(await discardFormChanges(document, () => true, async (filePath) => {
				assert.equal(filePath, document.uri.fsPath);
				return true;
			}));
			assert.equal(document.getText(), saved);
			assert.equal(isFormDocumentDirty(document), false);
			assert.equal(await fs.readFile(file, 'utf8'), '\uFEFF' + saved);
			for (const other of others) {
				assert.equal(other.getText(), 'draftoriginal');
				assert.ok(other.isDirty);
				assert.equal(await fs.readFile(other.uri.fsPath, 'utf8'), 'original');
				await other.save();
			}
			assert.equal(document.isDirty, false);

			// Имитируем сохранение при потере фокуса во время подтверждения.
			await change('4');
			await change('5');
			assert.ok(await discardFormChanges(document, () => true, async () => {
				assert.ok(await document.save());
				return true;
			}));
			assert.equal(document.getText(), saved);
			assert.equal(canDiscardFormChanges(document), false);
			assert.equal(isFormDocumentDirty(document), false);
			assert.equal(await fs.readFile(file, 'utf8'), '\uFEFF' + saved);

			await change('6');
			await saveFormDocument(document);
			const next = document.getText();
			assert.equal(canDiscardFormChanges(document), false);
			await change('7');
			await saveFormDocument(document, false);
			await change('8');
			await saveFormDocument(document, false);
			assert.ok(canDiscardFormChanges(document));
			await change('9');
			assert.ok(await discardFormChanges(document, () => true, async () => true));
			assert.equal(document.getText(), next);
			assert.equal(canDiscardFormChanges(document), false);
			assert.equal(await fs.readFile(file, 'utf8'), '\uFEFF' + next);
			assert.equal(await discardFormChanges(document, () => true, async () => true), false);
		} finally {
			await fs.rm(directory, { recursive: true, force: true });
		}
	});
});
