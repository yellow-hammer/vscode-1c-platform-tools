import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { DependenciesCommands } from '../../commands/dependenciesCommands';
import { runWithProject } from '../../shared/workspaceProjects';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';
import {
	ONESCRIPT_PROJECT_DIRECTORIES,
	PROJECT_STRUCTURE,
	projectStructureDirectories,
} from '../../shared/projectStructure';

function underDump(dir: string): boolean {
	return ['src', 'tests'].some((root) => dir === root || dir.startsWith(`${root}/`));
}

suite('структура проекта: каталоги по виду проекта', () => {
	test('1C:Конфигуратор получает весь шаблон', () => {
		assert.deepStrictEqual(projectStructureDirectories('designer'), PROJECT_STRUCTURE.map((item) => item.path));
	});

	test('1C:EDT получает шаблон без src и tests', () => {
		const edt = projectStructureDirectories('edt');
		assert.ok(edt.length > 0);
		assert.deepStrictEqual(edt.filter(underDump), []);
		assert.deepStrictEqual(edt, PROJECT_STRUCTURE.map((item) => item.path).filter((dir) => !underDump(dir)));
	});

	test('проект 1С без исходного кода и неизвестный вид получают только общие каталоги', () => {
		assert.deepStrictEqual(projectStructureDirectories('onec'), projectStructureDirectories('edt'));
		assert.deepStrictEqual(projectStructureDirectories(undefined), projectStructureDirectories('edt'));
	});

	test('OneScript получает каталоги пакета', () => {
		assert.deepStrictEqual(projectStructureDirectories('onescript'), ONESCRIPT_PROJECT_DIRECTORIES);
	});

	for (const [format, marker, tasks] of [
		['Конфигуратор', 'designer/src/cf/Configuration.xml', 'tasks'],
		['EDT', 'edt-workspace/учёт/src/Configuration/Configuration.mdo', 'Автоматизация/Мои задачи'],
	]) {
		test(`${format}: инициализация создаёт oscript.cfg рядом с задачами и сохраняет существующий файл`, async () => {
			const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-task-structure-'));
			const original = vscode.workspace.getConfiguration;
			const config = mock.method(vscode.workspace, 'getConfiguration', (section?: string, scope?: vscode.ConfigurationScope | null) => {
				const settings = original(section, scope);
				if (section !== '1c-platform-tools') {
					return settings;
				}
				return { ...settings, get: (key: string, fallback: unknown) => key === 'path.onescriptTasks' ? tasks : settings.get(key, fallback) };
			});
			try {
				const target = path.join(root, marker.slice(marker.indexOf('/') + 1));
				await fs.mkdir(path.dirname(target), { recursive: true });
				await fs.copyFile(path.resolve(__dirname, '../../../src/test/fixtures/projectLayout', marker), target);
				await fs.writeFile(path.join(root, 'packagedef'), 'Описание.Имя("База").ЗависитОт("vanessa-runner");');
				const commands = new DependenciesCommands(createMockExtensionContext(root));
				const initialize = () => runWithProject(root, () => commands.initializeProjectStructure());
				await initialize();
				const cfg = path.join(root, tasks, 'oscript.cfg');
				const libraries = format === 'EDT' ? '../../oscript_modules' : '../oscript_modules';
				assert.deepEqual((await fs.readFile(cfg, 'utf8')).split(/\r?\n/), [`lib.additional=${libraries}`, '']);
				const custom = '# Настройки проекта\r\nlib.additional=../общие\r\n';
				await fs.writeFile(cfg, custom);
				await initialize();
				assert.strictEqual(await fs.readFile(cfg, 'utf8'), custom);
			} finally {
				config.mock.restore();
				await fs.rm(root, { recursive: true, force: true });
			}
		});
	}
});
