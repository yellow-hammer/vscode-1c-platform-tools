import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { addBspRegistration, registerBspForAgent } from '../../features/metadata/bspRegistration';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('регистрация БСП в объектном модуле', () => {
	test('агент указывает обработку или отчёт по описанию, повтор сохраняет готовую регистрацию', async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bsp-agent-'));
		try {
			const processor = 'src/epf/ПечатьСчёта';
			const report = 'dp/src/ExternalReports/ТестовыйВнешнийОтчет';
			await fs.cp(fixturePath('projectLayout', 'designer', processor), path.join(root, processor), { recursive: true });
			await fs.cp(fixturePath('projectLayout', 'edt-workspace', 'dp'), path.join(root, 'dp'), { recursive: true });
			for (const [objectPath, module, kind] of [
				[`${processor}/ПечатьСчёта.xml`, `${processor}/ПечатьСчёта/Ext/ObjectModule.bsl`, 'ДополнительнаяОбработка'],
				[`${report}/ТестовыйВнешнийОтчет.mdo`, `${report}/ObjectModule.bsl`, 'ДополнительныйОтчет'],
			]) {
				const opts = { objectPath, wait: true, presentation: 'Проверка БСП' };
				const result = await registerBspForAgent(root, opts);
				assert.ok(result.success, result.stderr);
				assert.deepEqual(result.data, { added: true });
				const file = path.join(root, module);
				assert.equal(result.artifact, file);
				const written = await fs.readFile(file, 'utf8');
				assert.ok(written.includes(`ВидОбработки${kind}()`));
				assert.ok(written.includes(opts.presentation));
				const repeated = await registerBspForAgent(root, { objectPath, wait: true });
				assert.deepEqual(repeated.data, { added: false });
				assert.equal(await fs.readFile(file, 'utf8'), written);
			}
			const other = await registerBspForAgent(root, { objectPath: 'src/cf/Configuration.xml', wait: true });
			assert.equal(other.success, false);
		} finally {
			await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
		}
	});

	test('агент не дописывает регистрацию поверх несохранённых изменений', async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bsp-agent-'));
		try {
			const objectPath = 'src/epf/Печать/Печать.xml';
			await fs.cp(fixturePath('projectLayout', 'mixed-externals', 'src', 'epf', 'Печать'),
				path.join(root, 'src/epf/Печать'), { recursive: true });
			const file = path.join(root, 'src/epf/Печать/Печать/Ext/ObjectModule.bsl');
			const saved = await fs.readFile(file, 'utf8');
			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
			const edit = new vscode.WorkspaceEdit();
			edit.insert(doc.uri, doc.positionAt(0), ' ');
			assert.ok(await vscode.workspace.applyEdit(edit));
			assert.ok(doc.isDirty);
			const before = doc.getText();
			const result = await registerBspForAgent(root, { objectPath, wait: true });
			assert.equal(result.success, false);
			assert.match(result.stderr, /несохранённые/);
			assert.equal(doc.getText(), before);
			assert.equal(await fs.readFile(file, 'utf8'), saved);
			await doc.save();
		} finally {
			await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
		}
	});

	const cases = [
		{ title: 'создаёт модуль и открывает регистрацию', source: undefined, added: true },
		{ title: 'дописывает код и открывает его объявление', source: '// Функция СведенияОВнешнейОбработке()\n', added: true },
		{ title: 'открывает существующую регистрацию', source: '// Заголовок\nФункция СВЕДЕНИЯОВНЕШНЕЙОБРАБОТКЕ()\nКонецФункции\n', added: false },
	];

	test('кавычки и апострофы в представлении не обрывают строку модуля', async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bsp-registration-'));
		const modulePath = path.join(root, 'ObjectModule.bsl');
		const window = vscode.window as unknown as { showInputBox: () => Thenable<string | undefined> };
		const { showInputBox } = window;
		try {
			window.showInputBox = async () => `Загрузка "Excel" и 'CSV'`;

			assert.equal(await addBspRegistration(vscode.Uri.file(modulePath), false, 'Демо'), true);
			assert.ok((await fs.readFile(modulePath, 'utf8'))
				.includes(`Команда.Представление = НСтр("ru = 'Загрузка ""Excel"" и ""CSV""'");`));
		} finally {
			window.showInputBox = showInputBox;
			await vscode.commands.executeCommand('workbench.action.closeAllEditors');
			await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
		}
	});

	for (const { title, source, added } of cases) {
		test(title, async () => {
			const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bsp-registration-'));
			const modulePath = path.join(root, 'ObjectModule.bsl');
			const moduleUri = vscode.Uri.file(modulePath);
			const window = vscode.window as unknown as {
				showInputBox: () => Thenable<string | undefined>;
				showTextDocument: (document: vscode.TextDocument, options: vscode.TextDocumentShowOptions) => Thenable<void>;
				showInformationMessage: (message: string) => Thenable<string | undefined>;
				setStatusBarMessage: (message: string) => vscode.Disposable;
			};
			const { showInputBox, showTextDocument, showInformationMessage, setStatusBarMessage } = window;
			let opened = 0;
			let prompts = 0;
			try {
				if (source !== undefined) {
					await fs.writeFile(modulePath, '\uFEFF' + source);
				}
				window.showInputBox = async () => {
					prompts++;
					return 'Демо';
				};
				window.showTextDocument = async (document, options) => {
					opened++;
					assert.equal(document.uri.fsPath, moduleUri.fsPath);
					assert.ok(options.selection);
					assert.match(document.lineAt(options.selection.start.line).text, /^Функция СведенияОВнешнейОбработке\(/iu);
				};
				window.showInformationMessage = async (message) => assert.fail(message);
				window.setStatusBarMessage = (message) => assert.fail(message);

				assert.equal(await addBspRegistration(moduleUri, false, 'Демо'), added);
				assert.equal(opened, 1);
				assert.equal(prompts, added ? 1 : 0);
				const written = await fs.readFile(modulePath, 'utf8');
				assert.ok(written.startsWith('\uFEFF' + (source ?? '')));
				if (added) {
					assert.match(written, /ПараметрыРегистрации\.Версия = "1\.0"/);
				} else {
					assert.equal(written, '\uFEFF' + source);
				}
			} finally {
				Object.assign(window, { showInputBox, showTextDocument, showInformationMessage, setStatusBarMessage });
				await fs.rm(root, { recursive: true, force: true });
			}
		});
	}
});
