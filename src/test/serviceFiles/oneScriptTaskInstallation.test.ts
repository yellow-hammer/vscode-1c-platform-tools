import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { pickOneScriptTaskTemplates } from '../../commands/installOneScriptTaskTemplates';
import { WorkspaceProjects } from '../../shared/workspaceProjects';
import {
	inspectOneScriptTaskTemplates, installOneScriptTaskTemplates, ONE_SCRIPT_TASK_HELPER, type TaskTemplateInstallation,
} from '../../features/serviceFiles/oneScriptTaskInstallation';
import { readOneScriptTaskFiles, readOneScriptTaskTemplateId } from '../../shared/oneScriptTaskTemplates';

const extensionPath = path.resolve(__dirname, '..', '..', '..');
const unexpectedConfirmation = async (): Promise<boolean> => assert.fail('Подтверждение замены не ожидалось');

function installById(plan: TaskTemplateInstallation, ids: readonly string[],
	confirm: Parameters<typeof installOneScriptTaskTemplates>[2], isDirty?: (file: string) => boolean) {
	return installOneScriptTaskTemplates(plan, ids.map((id) => plan.tasks.find((task) => task.id === id)!.file), confirm, isDirty);
}

suite('Установка типовых задач OneScript', () => {
	let root: string;
	let tasks: string;
	const inspect = () => inspectOneScriptTaskTemplates(tasks, extensionPath, 'designer');
	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-os-tasks-'));
		tasks = path.join(root, 'Мои сценарии');
	});
	teardown(async () => { await fs.rm(root, { recursive: true, force: true }); });

	test('команда добавляет только скрипты без диалога о зависимостях и правки packagedef', async () => {
		const manifest = path.join(root, 'packagedef');
		const source = 'Описание.Имя("База").ЗависитОт("vanessa-runner");';
		await fs.writeFile(manifest, source);
		const lookup = mock.method(WorkspaceProjects.prototype, 'projectByRoot', () => ({ root, kind: 'onec' }));
		const pick = mock.method(vscode.window, 'showQuickPick', async (items: { id: string }[]) =>
			items.filter((item) => item.id === 'enterprise'));
		const message = mock.method(vscode.window, 'showInformationMessage', async () => undefined);
		try {
			assert.equal(await pickOneScriptTaskTemplates(root, extensionPath), true);
			assert.equal(await fs.readFile(manifest, 'utf8'), source);
			assert.deepEqual((await fs.readdir(path.join(root, 'tasks'))).sort(), ['lib-1cpt', 'open-enterprise.os']);
			assert.equal(message.mock.calls.some((call) => /v8runner|packagedef/i.test(String(call.arguments[0]))), false);
		} finally {
			message.mock.restore();
			pick.mock.restore();
			lookup.mock.restore();
		}
	});

	test('устанавливает выбранные задачи и библиотеку в указанный каталог, повторный запуск ничего не пишет', async () => {
		const result = await installById(await inspect(), ['designer', 'xml-dump-cf'], unexpectedConfirmation);
		assert.deepEqual(result, { written: [ONE_SCRIPT_TASK_HELPER, 'open-designer.os', 'xml-dump-cf.os'], skipped: [] });
		assert.deepEqual((await fs.readdir(tasks)).sort(), ['lib-1cpt', 'open-designer.os', 'xml-dump-cf.os']);
		assert.equal(await readOneScriptTaskTemplateId(path.join(tasks, 'xml-dump-cf.os')), 'xml-dump-cf');
		assert.deepEqual(
			await installById(await inspect(), ['xml-dump-cf', 'designer'], unexpectedConfirmation),
			{ written: [], skipped: [] }
		);
	});

	test('при совпадении имени сохраняет пользовательский файл и ставит соседнюю задачу', async () => {
		await fs.mkdir(tasks);
		const own = path.join(tasks, 'xml-dump-cf.os');
		await fs.writeFile(own, '// Моя выгрузка');
		const result = await installById(await inspect(), ['xml-dump-cf', 'designer'], unexpectedConfirmation);
		assert.deepEqual(result, { written: [ONE_SCRIPT_TASK_HELPER, 'open-designer.os'], skipped: ['xml-dump-cf.os'] });
		assert.equal(await fs.readFile(own, 'utf8'), '// Моя выгрузка');
	});

	test('добавление задач сохраняет уже существующий oscript.cfg во вложенном каталоге', async () => {
		tasks = path.join(tasks, '1С');
		await fs.mkdir(tasks, { recursive: true });
		const file = path.join(tasks, 'oscript.cfg');
		const original = '\uFEFF# Настройки\r\nlib.additional = ../общие;../../oscript_modules\r\nencoding.script=utf-8\r\n';
		await fs.writeFile(file, original);
		await installById(await inspect(), ['designer'], unexpectedConfirmation);
		assert.equal(await fs.readFile(file, 'utf8'), original);
		assert.deepEqual(await installById(await inspect(), ['designer'], unexpectedConfirmation), { written: [], skipped: [] });
	});

	test('типовые и свои задачи сортируются по имени файла без расширения, в том числе после переименования', async () => {
		const plan = await inspect();
		const choices = plan.tasks;
		assert.deepEqual(choices.map((item) => item.label), [
			'compile-cf', 'compile-cfe', 'compile-epf', 'compile-erf', 'db-check-syntax',
			'db-update', 'decompile-cf', 'decompile-cfe', 'decompile-epf', 'decompile-erf',
			'dt-dump', 'dt-restore', 'open-designer', 'open-enterprise', 'xml-dump-cf', 'xml-dump-cfe',
			'xml-load-cf', 'xml-load-cfe',
		]);
		await installById(plan, choices.map((item) => item.id), unexpectedConfirmation);
		await fs.rename(path.join(tasks, 'open-enterprise.os'), path.join(tasks, 'My.start.OS'));
		await fs.writeFile(path.join(tasks, 'check10.os'), '');
		await fs.writeFile(path.join(tasks, 'check2.os'), '');
		const installed = await readOneScriptTaskFiles(tasks);
		assert.deepEqual(installed.map((task) => task.name), [
			'check2', 'check10', 'compile-cf', 'compile-cfe', 'compile-epf',
			'compile-erf', 'db-check-syntax', 'db-update', 'decompile-cf', 'decompile-cfe',
			'decompile-epf', 'decompile-erf', 'dt-dump', 'dt-restore', 'My.start',
			'open-designer', 'xml-dump-cf', 'xml-dump-cfe', 'xml-load-cf', 'xml-load-cfe',
		]);
	});

	test('переименованная задача видна в выборе, исходное имя восстанавливается только по явному выбору', async () => {
		await installById(await inspect(), ['enterprise'], unexpectedConfirmation);
		const original = path.join(tasks, 'open-enterprise.os');
		const renamed = path.join(tasks, 'start.os');
		await fs.rename(original, renamed);
		await fs.appendFile(renamed, '\n// Мой запуск');
		const plan = await inspect();
		const items = plan.tasks;
		const enterprise = items.find((item) => item.id === 'enterprise')!;
		assert.equal(enterprise.picked, false);
		assert.match(enterprise.description, /start\.os/);
		const selected = items.filter((item) => item.picked).map((item) => item.id);
		assert.ok(selected.includes('designer'));
		await installById(plan, selected, unexpectedConfirmation);
		await assert.rejects(fs.stat(original), { code: 'ENOENT' });
		await installById(await inspect(), ['enterprise'], unexpectedConfirmation);
		assert.equal(await readOneScriptTaskTemplateId(original), 'enterprise');
		assert.match(await fs.readFile(renamed, 'utf8'), /Мой запуск$/);
	});

	test('пересоздание восстанавливает выбранный шаблон под его фактическим именем', async () => {
		await installById(await inspect(), ['enterprise', 'designer'], unexpectedConfirmation);
		const original = path.join(tasks, 'open-enterprise.os');
		const renamed = path.join(tasks, 'Мой запуск.OS');
		const content = await fs.readFile(original);
		await fs.rename(original, renamed);
		await fs.appendFile(renamed, '\n// Правка');
		await fs.writeFile(path.join(tasks, 'своя.os'), '// Свой скрипт');
		const plan = await inspectOneScriptTaskTemplates(tasks, extensionPath, 'edt', 'recreate');
		assert.deepEqual(plan.tasks.map(({ label }) => label).sort(), ['open-designer', 'Мой запуск']);
		assert.ok(plan.tasks.every(({ picked }) => picked));
		const file = plan.tasks.find(({ label }) => label === 'Мой запуск')!.file;
		assert.equal(await installOneScriptTaskTemplates(plan, [file], async () => false), undefined);
		assert.match(await fs.readFile(renamed, 'utf8'), /Правка$/);
		await installOneScriptTaskTemplates(plan, [file], async (paths) => {
			assert.deepEqual(paths, ['Мой запуск.OS']);
			return true;
		});
		assert.deepEqual(await fs.readFile(renamed), content);
		assert.equal(await fs.readFile(path.join(tasks, 'своя.os'), 'utf8'), '// Свой скрипт');
		assert.deepEqual((await fs.readdir(tasks)).sort(), ['lib-1cpt', 'open-designer.os', 'Мой запуск.OS', 'своя.os']);
	});

	test('в EDT предлагает шесть задач для ИБ, в Конфигураторе и проекте без исходников все восемнадцать', async () => {
		for (const kind of ['edt', 'designer', 'onec'] as const) {
			const plan = await inspectOneScriptTaskTemplates(tasks, extensionPath, kind);
			const ids = plan.tasks.map((item) => item.id);
			if (kind === 'edt') {
				assert.deepEqual(ids, ['check-syntax', 'update-db', 'dump-dt', 'restore-dt', 'designer', 'enterprise']);
			} else {
				assert.equal(ids.length, 18);
			}
		}
	});

	test('только выбранные изменённые шаблоны заменяются после подтверждения', async () => {
		await installById(await inspect(), ['designer', 'enterprise'], unexpectedConfirmation);
		const file = path.join(tasks, 'open-designer.os');
		const original = await fs.readFile(file, 'utf8');
		await fs.appendFile(file, '\n// Мои изменения');
		await fs.appendFile(path.join(tasks, 'open-enterprise.os'), '\n// Свой запуск');
		const plan = await inspect();
		assert.equal(await installById(plan, ['designer'], async () => false), undefined);
		assert.equal(await fs.readFile(file, 'utf8'), original + '\n// Мои изменения');
		assert.deepEqual(await installById(plan, ['designer'], async (files) => {
			assert.deepEqual(files, ['open-designer.os']);
			return true;
		}), { written: ['open-designer.os'], skipped: [] });
		assert.equal(await fs.readFile(file, 'utf8'), original);
		assert.match(await fs.readFile(path.join(tasks, 'open-enterprise.os'), 'utf8'), /Свой запуск$/);
	});

	test('не заменяет файл, изменившийся после открытия выбора, и несохранённый файл редактора', async () => {
		await installById(await inspect(), ['designer', 'enterprise'], unexpectedConfirmation);
		const designer = path.join(tasks, 'open-designer.os');
		const enterprise = path.join(tasks, 'open-enterprise.os');
		await fs.appendFile(designer, '\n// Первая правка');
		await fs.appendFile(enterprise, '\n// На диске');
		const plan = await inspect();
		await fs.appendFile(designer, '\n// Вторая правка');
		assert.deepEqual(await installById(plan, ['designer', 'enterprise'], async () => true, (file) => file === enterprise),
			{ written: [], skipped: ['open-designer.os', 'open-enterprise.os'] });
		assert.match(await fs.readFile(designer, 'utf8'), /Вторая правка$/);
		assert.match(await fs.readFile(enterprise, 'utf8'), /На диске$/);
	});

	test('не смешивает существующую библиотеку проекта с общей библиотекой шаблонов', async () => {
		const library = path.join(tasks, 'lib-1cpt');
		await fs.mkdir(library, { recursive: true });
		await fs.writeFile(path.join(library, 'package-loader.os'), '// Своя библиотека');
		const result = await installById(await inspect(), ['enterprise'], unexpectedConfirmation);
		assert.deepEqual(result, { written: [], skipped: [ONE_SCRIPT_TASK_HELPER, 'open-enterprise.os'] });
		assert.deepEqual(await fs.readdir(tasks), ['lib-1cpt']);
		assert.deepEqual(await fs.readdir(library), ['package-loader.os']);
	});

	test('отказ от замены изменённого общего модуля сохраняет модуль и отменяет установку', async () => {
		await installById(await inspect(), ['enterprise'], unexpectedConfirmation);
		const helper = path.join(tasks, ONE_SCRIPT_TASK_HELPER);
		await fs.appendFile(helper, '\n// Свой модуль');
		const result = await installById(await inspect(), ['designer'], async (files) => {
			assert.deepEqual(files, [ONE_SCRIPT_TASK_HELPER]);
			return false;
		});
		assert.equal(result, undefined);
		assert.match(await fs.readFile(helper, 'utf8'), /Свой модуль$/);
		await assert.rejects(fs.stat(path.join(tasks, 'open-designer.os')), { code: 'ENOENT' });
	});
});
