import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { mock } from 'node:test';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { confirmConversionOutput, designerExtensionBase } from '../../features/edt/edtConvert';

suite('конвертация расширения через 1С:EDT', () => {
	const converted = path.join('C:', 'проект', 'build', 'out', 'cf-edt');
	const existing = (files: string[]) => (file: string) => files.includes(file);

	test('базовым проектом служит конфигурация, конвертированная раньше', () => {
		const base = designerExtensionBase(
			converted,
			[path.join('C:', 'проект', 'ssl31')],
			existing([path.join(converted, '.project')])
		);

		assert.strictEqual(base, converted);
	});

	test('без конвертированной конфигурации берётся единственная конфигурация EDT', () => {
		const configuration = path.join('C:', 'проект', 'ssl31');

		assert.strictEqual(designerExtensionBase(converted, [configuration], existing([])), configuration);
	});

	test('базового проекта нет, когда выбирать не из чего или не из одного', () => {
		assert.strictEqual(designerExtensionBase(converted, [], existing([])), undefined);
		assert.strictEqual(
			designerExtensionBase(converted, [path.join('C:', 'a'), path.join('C:', 'b')], existing([])),
			undefined
		);
	});
});

suite('каталог для результата конвертации', () => {
	const CONFIRM = 'Удалить и конвертировать';
	let root: string;
	let source: string;
	let answer: string | undefined;
	let asked: string[];
	let refused: string[];
	const confirm = (outputPath: string) =>
		confirmConversionOutput(root, { sourceDir: source, format: 'designer', outputPath });

	setup(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'edt-convert-'));
		source = path.join(root, 'src', 'cf');
		fs.mkdirSync(path.join(source, 'Catalogs'), { recursive: true });
		answer = undefined;
		asked = [];
		refused = [];
		mock.method(vscode.window, 'showWarningMessage', async (message: string) => {
			asked.push(message);
			return answer;
		});
		mock.method(vscode.window, 'showErrorMessage', async (message: string) => {
			refused.push(message);
			return undefined;
		});
	});

	teardown(() => {
		mock.restoreAll();
		fs.rmSync(root, { recursive: true, force: true });
	});

	test('проект, исходный код и каталоги над ними и внутри них не подходят', async () => {
		answer = CONFIRM;
		const dirs = [root, path.dirname(root), path.join(root, 'src'), source, path.join(source, 'Catalogs')];
		for (const dir of dirs) {
			assert.strictEqual(await confirm(dir), false, dir);
		}
		assert.strictEqual(refused.length, dirs.length);
		assert.deepStrictEqual(asked, []);
	});

	test('у проекта EDT в корне исходным кодом считается каталог src', async () => {
		const conversion = { sourceDir: root, format: 'edt' as const };
		const confirmEdt = (outputPath: string) => confirmConversionOutput(root, { ...conversion, outputPath });

		assert.strictEqual(await confirmEdt(path.join(root, 'src')), false);
		assert.strictEqual(await confirmEdt(path.join(root, 'выгрузка')), true);
		assert.strictEqual(refused.length, 1);
	});

	test('для выгрузки в корне проекта подходит каталог внутри неё', async () => {
		const outputPath = path.join(root, 'edt');

		assert.strictEqual(
			await confirmConversionOutput(root, { sourceDir: root, format: 'designer', outputPath }),
			true
		);
		assert.deepStrictEqual([...asked, ...refused], []);
	});

	test('каталог другого проекта не подходит', async () => {
		answer = CONFIRM;
		for (const marker of ['packagedef', '.git']) {
			const other = path.join(root, `другой ${marker}`);
			fs.mkdirSync(other);
			fs.writeFileSync(path.join(other, marker), '');
			assert.strictEqual(await confirm(other), false, marker);
		}
		assert.strictEqual(refused.length, 2);
		assert.deepStrictEqual(asked, []);
	});

	test('базовый проект расширения не подходит', async () => {
		const outputPath = path.join(root, 'база');
		const conversion = { sourceDir: source, format: 'designer' as const, outputPath, baseProjectDir: outputPath };

		assert.strictEqual(await confirmConversionOutput(root, conversion), false);
		assert.strictEqual(refused.length, 1);
	});

	test('каталог с файлами отдаётся только после подтверждения', async () => {
		const output = path.join(root, 'edt');
		fs.mkdirSync(output);
		fs.writeFileSync(path.join(output, 'заметки.md'), 'текст');

		assert.strictEqual(await confirm(output), false);
		answer = CONFIRM;
		assert.strictEqual(await confirm(output), true);
		assert.strictEqual(asked.length, 2);
	});

	test('пустой каталог и каталог, которого нет, подходят без вопроса', async () => {
		const empty = path.join(root, 'пустой');
		fs.mkdirSync(empty);

		assert.strictEqual(await confirm(empty), true);
		assert.strictEqual(await confirm(path.join(root, 'новый')), true);
		assert.deepStrictEqual([...asked, ...refused], []);
	});
});
