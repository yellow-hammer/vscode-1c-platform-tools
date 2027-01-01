import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { commandInterfaceFile, commandInterfaceWriteConflict } from '../../features/metadata/metadataObjectPropertiesPanel';
import { runMdSparrowParamsMutation, type MdSparrowParams } from '../../features/metadata/mdSparrowParams';
import {
	isMetadataFileDirty,
	metadataFileVersion,
	templateWriteConflict,
	notifyMetadataFileMoved,
	notifyMetadataFilesChanged,
	notifyMetadataSupportChanged,
	watchMetadataFile,
	watchMetadataSupport,
	type MetadataFileWatch,
} from '../../features/metadata/metadataFileChanges';

/** Описание объекта, которое показывает панель. */
const FIXTURE = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout/designer/src/cf/Catalogs/Валюты.xml');

/** Пауза, после которой наблюдатель проверяет версию: в тестах короче, чем в панели. */
const SETTLE_MS = 20;

/** Сколько ждать, что событие не придёт. */
const QUIET_MS = 300;

/** Сколько ждать события файловой системы. */
const WATCHER_MS = 5000;

interface Watched {
	readonly file: string;
	readonly watch: MetadataFileWatch;
	/** Сколько раз наблюдатель сообщил о расхождении. */
	count(): number;
	/** Ждёт следующего сообщения. */
	next(timeoutMs?: number): Promise<void>;
}

const directories: string[] = [];
const watches: MetadataFileWatch[] = [];

function temporaryDirectory(prefix: string): string {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	directories.push(directory);
	return directory;
}

async function watched(): Promise<Watched> {
	const directory = temporaryDirectory('metadata-file-changes-');
	const file = path.join(directory, 'Валюты.xml');
	fs.copyFileSync(FIXTURE, file);
	const watch = watchMetadataFile(file, await metadataFileVersion(file), SETTLE_MS);
	let fired = 0;
	let waiter: (() => void) | undefined;
	watch.onDidChange(() => {
		fired += 1;
		waiter?.();
	});
	watches.push(watch);
	return {
		file,
		watch,
		count: () => fired,
		next: (timeoutMs = WATCHER_MS) =>
			new Promise<void>((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error('наблюдатель промолчал')), timeoutMs);
				waiter = () => {
					clearTimeout(timer);
					waiter = undefined;
					resolve();
				};
			}),
	};
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

suite('изменения файлов описаний', () => {
	test('смену поддержки получают только открытые вкладки своей конфигурации', async () => {
		const close = new vscode.EventEmitter<void>();
		const panel = { onDidDispose: close.event } as vscode.WebviewPanel;
		const root = path.dirname(path.dirname(FIXTURE));
		let calls = 0;
		watchMetadataSupport(panel, () => FIXTURE, async () => { calls++; });
		notifyMetadataSupportChanged(path.join(root + '-copy', 'Configuration.xml'));
		notifyMetadataSupportChanged(path.join(root, 'Configuration.xml'));
		await new Promise<void>((resolve) => setImmediate(resolve));
		assert.strictEqual(calls, 1);
		close.fire();
		close.dispose();
		notifyMetadataSupportChanged(path.join(root, 'Configuration.xml'));
		await new Promise<void>((resolve) => setImmediate(resolve));
		assert.strictEqual(calls, 1);
	});

	teardown(() => {
		for (const watch of watches.splice(0)) {
			watch.dispose();
		}
	});

	suiteTeardown(async () => {
		// В Windows локальная история VS Code может ещё читать файл после завершения save().
		await Promise.all(directories.splice(0).map(directory =>
			fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 5 })
		));
	});

	test('запись по координатам требует прежний макет на диске и чистый буфер', async () => {
		const directory = temporaryDirectory('template-version-');
		const file = path.join(directory, 'Template.xml');
		const fixtures = path.resolve(__dirname, '../../../src/test/fixtures/dcs');
		fs.copyFileSync(path.join(fixtures, 'Template.xml'), file);
		const version = await metadataFileVersion(file);
		fs.copyFileSync(path.join(fixtures, 'Template-variants.xml'), file);
		assert.ok(await templateWriteConflict(file, version));
		fs.copyFileSync(path.join(fixtures, 'Template.xml'), file);
		assert.strictEqual(await templateWriteConflict(file, version), undefined);

		const document = await vscode.workspace.openTextDocument(file);
		const edit = new vscode.WorkspaceEdit();
		edit.insert(document.uri, document.lineAt(document.lineCount - 1).range.end, '\n');
		assert.ok(await vscode.workspace.applyEdit(edit));
		try {
			assert.ok(await templateWriteConflict(file, version));
		} finally {
			await document.save();
		}
	});

	test('правка через md-sparrow будит наблюдателя, та же запись повторно нет', async () => {
		const { file, count, next } = await watched();
		await sleep(QUIET_MS);
		assert.strictEqual(count(), 0, 'без правок сообщений нет');

		const changed = next();
		fs.appendFileSync(file, '\n');
		notifyMetadataFilesChanged([file]);
		await changed;
		assert.strictEqual(count(), 1);

		notifyMetadataFilesChanged([file]);
		await sleep(QUIET_MS);
		assert.strictEqual(count(), 1, 'версия уже сообщена');
	});

	test('своя операция с запоминанием версии не будит наблюдателя', async () => {
		const { file, watch, count } = await watched();
		await watch.run(async () => {
			fs.appendFileSync(file, '\n');
			notifyMetadataFilesChanged([file]);
			await sleep(QUIET_MS);
			await watch.remember();
		});
		await sleep(QUIET_MS);
		assert.strictEqual(count(), 0);
	});

	test('чужая запись во время своей операции видна после неё', async () => {
		const { file, watch, count, next } = await watched();
		const changed = next();
		await watch.run(async () => {
			await watch.remember();
			fs.appendFileSync(file, '\n');
			notifyMetadataFilesChanged([file]);
			await sleep(QUIET_MS);
			assert.strictEqual(count(), 0, 'во время операции сообщение откладывается');
		});
		await changed;
		assert.strictEqual(count(), 1);
	});

	test('удаление файла тоже изменение', async () => {
		const { file, next } = await watched();
		const changed = next();
		fs.rmSync(file);
		notifyMetadataFilesChanged([file]);
		await changed;
	});

	test('файл, вернувшийся тем же содержимым, будит наблюдателя, если отсутствие запомнили', async () => {
		const { file, watch, next } = await watched();
		const content = fs.readFileSync(file);
		const deleted = next();
		fs.rmSync(file);
		notifyMetadataFilesChanged([file]);
		await deleted;
		await watch.remember();
		const restored = next();
		fs.writeFileSync(file, content);
		notifyMetadataFilesChanged([file]);
		await restored;
	});

	for (const [format, descriptor, relative] of [
		['1C:Конфигуратор', 'Раздел.xml', 'Раздел/Ext/CommandInterface.xml'],
		['1C:EDT', 'Раздел/Раздел.mdo', 'Раздел/CommandInterface.cmi'],
	]) {
		test(`${format} защищает командный интерфейс при создании, правке и удалении файла`, async () => {
			const root = temporaryDirectory('metadata-commands-');
			const owner = path.join(root, descriptor);
			const file = path.join(root, relative);
			assert.strictEqual(commandInterfaceFile(owner), file);
			const watch = watchMetadataFile(file, await metadataFileVersion(file), SETTLE_MS, root);
			watches.push(watch);
			assert.strictEqual(await commandInterfaceWriteConflict(owner, watch), undefined);

			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, '');
			assert.ok(await commandInterfaceWriteConflict(owner, watch));
			await watch.remember();
			assert.strictEqual(await commandInterfaceWriteConflict(owner, watch), undefined);

			const doc = await vscode.workspace.openTextDocument(file);
			const edit = new vscode.WorkspaceEdit();
			edit.insert(doc.uri, doc.positionAt(0), ' ');
			try {
				assert.ok(await vscode.workspace.applyEdit(edit));
				assert.ok(await commandInterfaceWriteConflict(owner, watch));
				assert.strictEqual(fs.statSync(file).size, 0);
			} finally {
				await doc.save();
			}
			assert.ok(await commandInterfaceWriteConflict(owner, watch));
			await watch.remember();
			assert.strictEqual(await commandInterfaceWriteConflict(owner, watch), undefined);
			fs.unlinkSync(file);
			assert.ok(await commandInterfaceWriteConflict(owner, watch));
		});
	}

	test('несохранённая правка относится только к открытому файлу', async () => {
		const { file, watch } = await watched();
		const doc = await vscode.workspace.openTextDocument(file);
		const edit = new vscode.WorkspaceEdit();
		edit.insert(doc.uri, doc.positionAt(0), ' ');
		try {
			assert.ok(await vscode.workspace.applyEdit(edit));
			assert.ok(isMetadataFileDirty(file));
			assert.ok(!isMetadataFileDirty(FIXTURE));
			assert.ok(!await watch.isCurrent());
		} finally {
			await doc.save();
		}
		assert.ok(!isMetadataFileDirty(file));
	});

	for (const [format, root, module, descriptor] of [
		['1C:Конфигуратор', 'designer/src/cf', 'ОбщийТест/Ext/Module.bsl', 'ОбщийТест.xml'],
		['1C:EDT', 'edt-workspace/ssl31/src', 'ОбщийТест/Module.bsl', 'ОбщийТест/ОбщийТест.mdo'],
	]) {
		test(`${format} защищает несохранённый модуль при переносе и удалении владельца`, async () => {
			const folder = temporaryDirectory('metadata-move-');
			const source = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout', root, 'CommonModules', module);
			const file = path.join(folder, module);
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.copyFileSync(source, file);
			const document = await vscode.workspace.openTextDocument(file);
			const edit = new vscode.WorkspaceEdit();
			edit.insert(document.uri, document.positionAt(0), ' ');
			const runtime = { java: '', jarPath: '', javaVersion: 25 };
			const objectXml = path.join(folder, descriptor);
			const rename: MdSparrowParams = { op: 'cf-md-object-rename', objectXml, oldName: 'ОбщийТест', newName: 'Копия' };
			const remove: MdSparrowParams = { op: 'cf-md-object-delete', objectXml, name: 'ОбщийТест' };
			try {
				assert.ok(await vscode.workspace.applyEdit(edit));
				for (const params of [rename, { op: 'batch' as const, operations: [remove] }]) {
					const result = await runMdSparrowParamsMutation(runtime, params);
					assert.strictEqual(result.exitCode, 2);
					assert.ok(result.stderr.includes(path.basename(file)));
				}
				assert.deepStrictEqual(fs.readFileSync(file), fs.readFileSync(source));
			} finally {
				await document.save();
			}
		});
	}

	for (const [kind, directory, descriptor, edited] of [
		['внешней обработки', 'mixed-externals/src/epf/Печать', 'Печать.xml', 'Печать/Ext/ObjectModule.bsl'],
		['внешнего отчёта', 'designer/src/erf/ОтчётПоОстаткам', 'ОстаткиПоСкладам.xml', 'ОстаткиПоСкладам.xml'],
	]) {
		test(`правки ${kind} защищены при переименовании и удалении`, async () => {
			const folder = temporaryDirectory('external-move-');
			const source = fixturePath('projectLayout', directory);
			fs.cpSync(source, folder, { recursive: true });
			const file = path.join(folder, edited);
			const objectXml = path.join(folder, descriptor);
			const document = await vscode.workspace.openTextDocument(file);
			const edit = new vscode.WorkspaceEdit();
			edit.insert(document.uri, document.positionAt(0), ' ');
			const runtime = { java: '', jarPath: '', javaVersion: 25 };
			const rename: MdSparrowParams = { op: 'external-artifact-rename', objectXml, newName: 'Копия' };
			const remove: MdSparrowParams = { op: 'external-artifact-delete', objectXml };
			try {
				assert.ok(await vscode.workspace.applyEdit(edit));
				for (const params of [rename, remove, { op: 'batch' as const, operations: [remove] }]) {
					const result = await runMdSparrowParamsMutation(runtime, params);
					assert.strictEqual(result.exitCode, 2);
					assert.ok(result.stderr.includes(path.basename(file)));
				}
				assert.deepStrictEqual(fs.readFileSync(file), fs.readFileSync(path.join(source, edited)));
			} finally {
				await document.save();
			}
		});
	}

	test('переименование объекта помнится, пока файла нет на месте', async () => {
		const { file, watch } = await watched();
		const renamed = path.join(path.dirname(file), 'Деньги.xml');
		const directory = path.dirname(file);
		const from = path.join(directory, '..', path.basename(directory), 'Валюты.xml');
		notifyMetadataFileMoved({ from, to: renamed });
		assert.strictEqual(watch.moved()?.to, renamed, 'путь сравнивается после нормализации');
		const content = fs.readFileSync(file);
		fs.rmSync(file);
		await watch.remember();
		assert.strictEqual(watch.moved()?.to, renamed);
		fs.writeFileSync(file, content);
		await watch.remember();
		assert.strictEqual(watch.moved(), undefined, 'файл снова на месте');
	});

	test('запись на диск со стороны ловит наблюдатель файловой системы', async () => {
		const { file, next } = await watched();
		// Наблюдатель файловой системы заводится не сразу
		await sleep(QUIET_MS);
		const changed = next();
		fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Валюты', 'Валюты2'), 'utf8');
		await changed;
	});
});
