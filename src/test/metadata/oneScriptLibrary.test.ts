import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { MetadataTreeDataProvider } from '../../features/metadata/metadataTreeView';
import { affectsLibrary, type OneScriptLibrary } from '../../features/metadata/oneScriptLibrary';
import { OneScriptGroupTreeItem } from '../../features/metadata/oneScriptPackageTree';
import type { PackageMemberKind } from '../../shared/packagedef';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

const FIXTURES = path.resolve(__dirname, '..', '..', '..', 'src', 'test', 'fixtures', 'metadata');
const LIBRARY = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'prometheus-library.json'), 'utf8')) as OneScriptLibrary;
const CONTROLLERS = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'prometheus-metrics-controllers.json'), 'utf8')) as OneScriptLibrary;
const APP_TEMPLATE = fs.readFileSync(path.join(FIXTURES, 'onescript-app-template.packagedef'), 'utf8');
const PACKAGEDEF = fs.readFileSync(path.join(FIXTURES, 'prometheus.packagedef'), 'utf8');

/** Проект с заданным `packagedef`: состав библиотеки дерево берёт из фикстуры, а не у md-sparrow. */
function projectWith(packagedef: string, library = LIBRARY): { root: string; provider: MetadataTreeDataProvider } {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onescript-library-'));
	fs.writeFileSync(path.join(root, 'packagedef'), packagedef);
	const provider = new MetadataTreeDataProvider(createMockExtensionContext(), undefined, async () => library);
	const internals = provider as unknown as { _workspaceRoot: string; _contentOneScript: boolean };
	internals._workspaceRoot = root;
	internals._contentOneScript = true;
	return { root, provider };
}

function withoutModules(packagedef: string): string {
	return packagedef.split(/\r?\n/).filter((line) => !line.includes('.ОпределяетМодуль')).join('\n');
}

async function groupOf(provider: MetadataTreeDataProvider, kind: PackageMemberKind): Promise<OneScriptGroupTreeItem> {
	const group = (await provider.getChildren()).find((item) => item instanceof OneScriptGroupTreeItem && item.kind === kind);
	assert.ok(group instanceof OneScriptGroupTreeItem, `нет группы ${kind}`);
	return group;
}

suite('Библиотека OneScript в дереве метаданных', () => {
	test('фикстура: класс и модули из каталогов соглашения', () => {
		assert.deepStrictEqual(LIBRARY.members.map((member) => member.kind), ['class', 'module', 'module', 'module', 'module', 'module']);
		assert.ok(LIBRARY.members.every((member) => /^src\/(Классы|Модули)\//.test(member.file)));
	});

	test('объявленное в packagedef не повторяется и удаляется из дерева', async () => {
		const { provider } = projectWith(PACKAGEDEF);
		const members = [...(await groupOf(provider, 'class')).members, ...(await groupOf(provider, 'module')).members];

		assert.deepStrictEqual(members.map((member) => member.label), LIBRARY.members.map((member) => member.name));
		assert.ok(members.every((member) => member.contextValue === 'oneScriptPackageMemberDeletable'));
	});

	test('модули, которых нет в packagedef, дерево показывает по загрузчику', async () => {
		const { root, provider } = projectWith(withoutModules(PACKAGEDEF));
		const modules = await groupOf(provider, 'module');
		const found = LIBRARY.members.filter((member) => member.kind === 'module');

		assert.deepStrictEqual(modules.members.map((member) => member.label), found.map((member) => member.name));
		const last = modules.members[modules.members.length - 1];
		assert.strictEqual(last.contextValue, 'oneScriptPackageMember', 'файл без строки в packagedef из дерева не удаляется');
		assert.strictEqual(await provider.findNodeForFile(path.join(root, found[found.length - 1].file)), last);

		provider.setTextFilter(String(last.label));
		assert.deepStrictEqual(await provider.getChildren(), [modules]);
		assert.deepStrictEqual(await provider.getChildren(modules), [last]);
	});

	test('программа из packagedef не повторяется модулем', async () => {
		const [program] = LIBRARY.members.filter((member) => member.kind === 'module');
		const withProgram = withoutModules(PACKAGEDEF).replace(/\n;/, `\n    .ИсполняемыйФайл("${program.file}", "prometheus")\n;`);
		const { provider } = projectWith(withProgram);

		assert.ok(!(await groupOf(provider, 'module')).members.some((member) => member.file === program.file));
		assert.deepStrictEqual((await groupOf(provider, 'executable')).members.map((member) => member.file), [program.file]);
	});

	test('контроллер проекта находится поиском и открывается из своей группы', async () => {
		const { root, provider } = projectWith(PACKAGEDEF, CONTROLLERS);
		const group = (await provider.getChildren()).find((item) => item.label === 'Контроллеры');
		assert.ok(group);
		const members = await provider.getChildren(group);
		assert.deepStrictEqual(members.map((item) => item.label), ['КонтролКорень', 'КонтролМетрик']);
		const selected = members[1];
		assert.strictEqual(selected.command?.command, 'vscode.open');
		assert.strictEqual(selected.contextValue, 'oneScriptPackageMember');
		assert.strictEqual(await provider.findNodeForFile(path.join(root, 'src', 'Controls', 'КонтролМетрик.os')), selected);
		provider.setTextFilter('КонтролМетрик');
		assert.deepStrictEqual(await provider.getChildren(), [group]);
		assert.deepStrictEqual(await provider.getChildren(group), [selected]);
		assert.ok(affectsLibrary(root, CONTROLLERS, path.join(root, 'autumn-properties.json'), false));
		assert.ok(selected.resourceUri && affectsLibrary(root, CONTROLLERS, selected.resourceUri.fsPath, false));
	});

	test('программа с известным путём и вычисляемым именем команды видна в дереве', async () => {
		const { provider } = projectWith(APP_TEMPLATE);
		const programs = await groupOf(provider, 'executable');
		assert.deepStrictEqual(programs.members.map((item) => [item.label, item.file]), [['main.os', 'src/main.os']]);
	});

	test('дерево перечитывается, только когда меняется состав', () => {
		const root = path.join(os.tmpdir(), 'prometheus');
		const at = (...parts: string[]) => path.join(root, ...parts);

		assert.ok(affectsLibrary(root, LIBRARY, at('src', 'Классы', 'Новый.os'), true), 'новый файл в прочитанном каталоге');
		assert.ok(affectsLibrary(root, LIBRARY, at('lib.config'), true), 'появился манифест');
		assert.ok(affectsLibrary(root, LIBRARY, at('src'), true), 'удалён прочитанный каталог');
		assert.ok(!affectsLibrary(root, LIBRARY, at('src', 'Классы', 'CollectorRegistry.os'), false), 'правка класса');
		assert.ok(!affectsLibrary(root, LIBRARY, at('oscript_modules', 'fs', 'Модули', 'ФС.os'), true), 'установка пакета');
		assert.ok(!affectsLibrary(root, LIBRARY, at('.git', 'index.lock'), true), 'операция git');
	});
});
