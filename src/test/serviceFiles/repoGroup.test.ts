import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ServiceFilesTreeProvider, templateRecreationOf } from '../../features/serviceFiles/serviceFilesTree';
import { writePipelines } from '../../shared/pipelines/pipelineFile';
import { PIPELINE_TEMPLATE_ID_PREFIX } from '../../shared/pipelines/pipelineTemplates';
import { projectStructureDirectories } from '../../shared/projectStructure';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { runWithProject, sameProjectRoot, WorkspaceProjects } from '../../shared/workspaceProjects';
import { ServiceFilesCommands } from '../../commands/serviceFilesCommands';
import { OBJLIST_REL_PATH } from '../../shared/pathDefaults';

function emptyRoot(name: string): string {
	const root = path.join(os.tmpdir(), 'service-files-repo', name);
	fs.rmSync(root, { recursive: true, force: true });
	fs.mkdirSync(root, { recursive: true });
	return root;
}

async function groupRows(provider: ServiceFilesTreeProvider, group: 'repo' | 'automation'): Promise<vscode.TreeItem[]> {
	provider.refresh();
	const node = (await provider.getChildren()).find((item) => item.group === group && !item.row);
	assert.ok(node);
	return provider.getChildren(node);
}

function repoRows(provider: ServiceFilesTreeProvider): Promise<vscode.TreeItem[]> {
	return groupRows(provider, 'repo');
}

function iconOf(item: vscode.TreeItem): string | undefined {
	return item.iconPath instanceof vscode.ThemeIcon ? item.iconPath.id : undefined;
}

suite('служебные файлы: группа «Репозиторий»', () => {
	test('objlist.txt идёт перед packagedef без подписи пути', async function () {
		this.timeout(60_000);
		const root = emptyRoot('порядок');
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		try {
			const rows = await runWithProject(root, () => repoRows(provider));
			assert.deepStrictEqual(rows.map((row) => String(row.label)), ['.gitignore', '.gitattributes', '.bsl-language-server.json', 'objlist.txt', 'packagedef', 'Структура проекта']);
			assert.strictEqual(rows[3].description, '');
			const structure = rows[5];
			assert.strictEqual(structure.command?.command, '1c-platform-tools.dependencies.initializeProjectStructure');
		} finally {
			provider.dispose();
		}
	});

	test('создание objlist.txt добавляет правило к существующему .gitignore', async () => {
		const root = emptyRoot('objlist');
		const ignore = path.join(root, '.gitignore');
		const oldList = path.join(root, 'objlist.txt');
		const file = path.join(root, OBJLIST_REL_PATH);
		const commands = new ServiceFilesCommands();
		fs.writeFileSync(ignore, '# Правила проекта\r\n/build/');
		fs.writeFileSync(oldList, 'src/cf/Documents/Прежний.xml\n');
		try {
			await runWithProject(root, () => commands.createBuildFile(OBJLIST_REL_PATH, true));
			assert.strictEqual(fs.readFileSync(file, 'utf8'), '');
			assert.strictEqual(fs.readFileSync(ignore, 'utf8'), `# Правила проекта\r\n/build/\r\n/${OBJLIST_REL_PATH}\r\n`);
			fs.writeFileSync(file, 'src/cf/Documents/Новый.xml\n');
			await runWithProject(root, () => commands.createBuildFile(OBJLIST_REL_PATH, true));
			assert.strictEqual(fs.readFileSync(file, 'utf8'), 'src/cf/Documents/Новый.xml\n');
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('лежащий packagedef отмечен и открывается, а не создаётся заново', async function () {
		this.timeout(60_000);
		const root = emptyRoot('packagedef');
		fs.writeFileSync(path.join(root, 'packagedef'), '');
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		try {
			const rows = await runWithProject(root, () => repoRows(provider));
			const packagedef = rows.find((row) => row.label === 'packagedef');
			assert.ok(packagedef);
			assert.strictEqual(iconOf(packagedef), 'check');
			assert.strictEqual(packagedef.command?.title, 'Открыть');
		} finally {
			provider.dispose();
		}
	});

	test('меню есть у лежащего файла: открыть и пересоздать', async function () {
		this.timeout(60_000);
		const root = emptyRoot('меню');
		fs.writeFileSync(path.join(root, '.gitignore'), '');
		fs.writeFileSync(path.join(root, 'packagedef'), '');
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		try {
			const rows = await runWithProject(root, () => repoRows(provider));
			const contextOf = (label: string): string | undefined => rows.find((row) => row.label === label)?.contextValue;
			assert.strictEqual(contextOf('.gitignore'), 'serviceFile serviceFileRecreatable');
			assert.strictEqual(contextOf('packagedef'), 'serviceFile serviceFileRecreatable');
			assert.strictEqual(contextOf('.gitattributes'), undefined);
			assert.strictEqual(contextOf('Структура проекта'), undefined);
		} finally {
			provider.dispose();
		}
	});

	test('структура проекта 1С отмечена, когда на месте каталоги шаблона и oscript.cfg задач', async function () {
		this.timeout(60_000);
		const root = emptyRoot('структура');
		const lookup = mock.method(WorkspaceProjects.prototype, 'projectByRoot', () => ({ root, kind: 'designer' }));
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		try {
			const before = (await runWithProject(root, () => repoRows(provider))).find((row) => row.label === 'Структура проекта');
			assert.ok(before);
			assert.strictEqual(iconOf(before), 'add');

			for (const dir of projectStructureDirectories('designer')) {
				fs.mkdirSync(path.join(root, dir), { recursive: true });
			}
			const onlyConfigMissing = (await runWithProject(root, () => repoRows(provider))).find((row) => row.label === 'Структура проекта')!;
			assert.strictEqual(iconOf(onlyConfigMissing), 'add');
			assert.match(String(onlyConfigMissing.tooltip), /oscript\.cfg/);
			fs.writeFileSync(path.join(root, 'tasks', 'oscript.cfg'), 'lib.additional=../oscript_modules\n');
			const after = (await runWithProject(root, () => repoRows(provider))).find((row) => row.label === 'Структура проекта');
			assert.ok(after);
			assert.strictEqual(iconOf(after), 'check');
			assert.strictEqual(after.command?.command, '1c-platform-tools.dependencies.initializeProjectStructure');
		} finally {
			provider.dispose();
			lookup.mock.restore();
		}
	});
});

suite('служебные файлы: группа «Автоматизация»', () => {
	test('в проекте 1С задачи идут сразу после типовых пайплайнов, в OneScript команда скрыта', async function () {
		this.timeout(60_000);
		const root = emptyRoot('задачи');
		const directory = path.join(root, 'tasks');
		fs.mkdirSync(directory);
		fs.writeFileSync(path.join(directory, 'enterprise.os'), 'Сообщить("Своя задача");');
		const project = { root, name: 'задачи', kind: 'onescript' as 'onescript' | 'designer' | 'edt', folder: root, subProject: false };
		const lookup = mock.method(WorkspaceProjects.prototype, 'projectByRoot', (dir: string) => sameProjectRoot(dir, root) ? project : undefined);
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		try {
			const repo = await runWithProject(root, () => repoRows(provider));
			assert.deepStrictEqual(repo.map((row) => row.label), ['.gitignore', '.gitattributes', '.bsl-language-server.json', 'packagedef', 'Структура проекта']);
			const rows = () => runWithProject(root, () => groupRows(provider, 'automation'));
			assert.deepStrictEqual((await rows()).map((row) => row.label), ['1cpt: hooks', '1cpt: пайплайны', '1cpt: типовые пайплайны']);
			project.kind = 'designer';
			const before = await rows();
			assert.deepStrictEqual(before.map((row) => row.label), ['1cpt: hooks', '1cpt: пайплайны', '1cpt: типовые пайплайны', 'Добавить задачи проекта 1С']);
			assert.strictEqual(iconOf(before.at(-1)!), 'add');
			assert.strictEqual(before.at(-1)!.contextValue, undefined);
			fs.writeFileSync(path.join(directory, 'dump.os'), '// 1cpt: xml-dump-cf\n');
			project.kind = 'edt';
			const edt = (await rows()).at(-1)!;
			assert.strictEqual(iconOf(edt), 'add');
			assert.strictEqual(edt.contextValue, undefined);
			fs.writeFileSync(path.join(directory, 'start.os'), '// 1cpt: enterprise\n');
			const row = (await rows()).at(-1)!;
			assert.strictEqual(iconOf(row), 'check');
			assert.strictEqual(row.contextValue, 'serviceFileRecreatable');
			assert.strictEqual(row.command?.command, '1c-platform-tools.tasks.addOscriptTemplates');
			const execute = mock.method(vscode.commands, 'executeCommand', async () => undefined);
			try {
				await runWithProject(root, () => new ServiceFilesCommands().recreate(row));
				assert.ok(execute.mock.calls.some(({ arguments: args }) =>
					args[0] === '1c-platform-tools.tasks.addOscriptTemplates' && args[1] === 'recreate'));
			} finally {
				execute.mock.restore();
			}
		} finally {
			provider.dispose();
			lookup.mock.restore();
		}
	});

	test('хуки и пайплайны пересоздаются, типовые пайплайны только когда уже стоят', async function () {
		this.timeout(60_000);
		const root = emptyRoot('типовые');
		const provider = new ServiceFilesTreeProvider(VRunnerManager.getInstance());
		const templatesRow = async (): Promise<vscode.TreeItem | undefined> =>
			(await runWithProject(root, () => groupRows(provider, 'automation'))).find((row) => row.label === '1cpt: типовые пайплайны');
		try {
			const before = await templatesRow();
			assert.ok(before);
			assert.strictEqual(before.contextValue, undefined);
			assert.strictEqual(before.command?.command, '1c-platform-tools.pipelines.addTemplates');

			await writePipelines(root, [{ id: `${PIPELINE_TEMPLATE_ID_PREFIX}test-run`, name: 'Прогон тестов', nodes: [], edges: [] }]);
			fs.writeFileSync(path.join(root, '.1cpt', 'hooks.json'), '{}');
			const after = await templatesRow();
			assert.ok(after);
			assert.strictEqual(after.contextValue, 'serviceFileRecreatable');
			assert.strictEqual(templateRecreationOf(after)?.command, '1c-platform-tools.pipelines.addTemplates');
			assert.strictEqual(after.command?.command, '1c-platform-tools.pipelines.openEditor');
			const rows = await runWithProject(root, () => groupRows(provider, 'automation'));
			assert.deepStrictEqual(
				rows.map((item) => [String(item.label), item.contextValue]),
				[
					['1cpt: hooks', 'serviceFile serviceFileRecreatable'],
					['1cpt: пайплайны', 'serviceFile serviceFileRecreatable'],
					['1cpt: типовые пайплайны', 'serviceFileRecreatable'],
				]
			);
		} finally {
			provider.dispose();
		}
	});
});
