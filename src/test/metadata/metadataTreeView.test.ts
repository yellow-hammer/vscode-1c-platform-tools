import * as assert from 'node:assert';
import * as os from 'node:os';
import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs';
import {
	MetadataErrorTreeItem,
	MetadataNoticeTreeItem,
	MetadataLeafTreeItem,
	MetadataMdGroupTreeItem,
	MetadataMdSubgroupTreeItem,
	MetadataObjectNodeTreeItem,
	MetadataObjectSectionTreeItem,
	MetadataSourceNoteTreeItem,
	MetadataSourceTreeItem,
	MetadataTreeDataProvider,
	defaultMetadataLeafOpenCommand,
	extensionDirsOf,
	externalSignature,
	externalSourcesFromLayout,
	isMetadataCommonForm,
	objectModuleFilePath,
	objectModuleKindsForType,
	objectAcceptsChildNodes,
	metadataObjectOwnsFile,
	objectChildFromFilePath,
	metadataCommandConfiguration,
} from '../../features/metadata/metadataTreeView';
import { computeSubsystemFilter } from '../../features/metadata/metadataSubsystemFilter';
import { subsystems } from '../fixtures/helpers/subsystems';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { resolveMetadataOpen, type ProjectMetadataTreeDto } from '../../features/metadata/metadataTreeService';
import { metadataLeafReadsObjectProperties } from '../../features/properties/metadataPaletteSource';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';
import { configurationScope } from '../../shared/activeConfiguration';
import { resolveProjectLayout } from '../../shared/projectLayout';
import { invalidateProjectLayout } from '../../shared/projectLayout';
import { moduleFileOf } from '../../shared/objectPaths';

suite('metadataTreeView subsystem filter', () => {
	const [main, extension] = subsystems.designer;
	const context = createMockExtensionContext();

	function leaf(source: string, type: string, name: string, relativePath?: string): MetadataLeafTreeItem {
		return new MetadataLeafTreeItem(
			source, 'common', undefined, type, name, relativePath, undefined,
			path.resolve('.'), context.extensionUri, undefined, undefined
		);
	}

	test('типизированная ссылка разрешает объект только того же вида и источника', () => {
		const provider = new MetadataTreeDataProvider(context);
		const filter = computeSubsystemFilter(subsystems.designer, new Set([main.xmlPath]), {
			includeNested: true,
			includeParents: false,
		});
		assert.ok(filter);
		provider.setSubsystemFilter(filter);

		assert.ok(!provider.isHiddenByFilter(leaf(main.sourceId, 'Catalog', 'Справочник1')));
		assert.ok(provider.isHiddenByFilter(leaf(main.sourceId, 'Document', 'Справочник1')));
		assert.ok(provider.isHiddenByFilter(leaf(extension.sourceId, 'Catalog', 'Справочник1')));
		assert.ok(provider.isHiddenByFilter(leaf(main.sourceId, 'Report', main.name)));
		assert.ok(!provider.isHiddenByFilter(leaf(main.sourceId, 'Subsystem', main.name, main.xmlPath)));
		assert.ok(provider.isHiddenByFilter(leaf(extension.sourceId, 'Subsystem', extension.name, extension.xmlPath)));

		provider.clearSubsystemFilter();
		assert.ok(!provider.isHiddenByFilter(leaf(main.sourceId, 'Document', 'Справочник1')));
	});

	test('путь к описанию сохраняет вид объекта, у короткой ссылки остаётся поиск по имени', () => {
		const provider = new MetadataTreeDataProvider(context);
		const catalog = leaf(main.sourceId, 'Catalog', 'Справочник1');
		const document = leaf(main.sourceId, 'Document', catalog.name);
		for (const ref of [`Catalogs/${catalog.name}.xml`, catalog.name]) {
			const filter = computeSubsystemFilter([{ ...main, contentRefs: [ref] }], new Set([main.xmlPath]), {
				includeNested: false,
				includeParents: false,
			});
			assert.ok(filter);
			provider.setSubsystemFilter(filter);
			assert.ok(!provider.isHiddenByFilter(catalog));
			assert.strictEqual(provider.isHiddenByFilter(document), ref !== catalog.name);
		}
	});
});

suite('metadataTreeView поиск по имени', () => {
	test('раскрывает путь к вложенной подсистеме и учитывает отбор по подсистемам', async () => {
		const context = createMockExtensionContext();
		const provider = new MetadataTreeDataProvider(context);
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nested-subsystems-'));
		const [sample] = subsystems.edt;
		const absolute = (file: string) => path.join(root, file);
		const children = sample.children.map((child) => ({ ...child, xmlPath: absolute(child.xmlPath) }));
		const tree = [{ ...sample, xmlPath: absolute(sample.xmlPath), children }];
		try {
			for (const { xmlPath } of [...tree, ...children]) {
				fs.mkdirSync(path.dirname(xmlPath), { recursive: true });
				fs.writeFileSync(xmlPath, '');
			}
			const parent = new MetadataLeafTreeItem('main', 'common', 'subsystems', 'Subsystem',
				sample.name, sample.xmlPath, undefined, root, context.extensionUri,
				absolute('src/Configuration/Configuration.mdo'), absolute('src'));
			(provider as unknown as { _workspaceRoot: string })._workspaceRoot = root;
			provider.setTextFilter('респонденты');
			assert.ok(provider.isHiddenByFilter(parent));
			provider.setSubsystems(tree);
			assert.ok(!provider.isHiddenByFilter(parent));
			assert.strictEqual(parent.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
			const found = await provider.getChildren(parent);
			assert.deepStrictEqual(found.map((item) => item.resourceUri?.fsPath), [vscode.Uri.file(children[1].xmlPath).fsPath]);
			assert.strictEqual(provider.getParent(found[0]), parent);
			const filter = computeSubsystemFilter(tree, new Set([children[0].xmlPath]),
				{ includeNested: true, includeParents: false });
			assert.ok(filter);
			provider.setSubsystemFilter(filter);
			assert.ok(provider.isHiddenByFilter(parent));
			provider.clearSubsystemFilter();
			provider.setTextFilter(sample.name);
			assert.ok(!provider.isHiddenByFilter(parent));
			assert.ok(provider.isHiddenByFilter(found[0]));
			assert.deepStrictEqual(await provider.getChildren(parent), []);
			provider.setTextFilter('анкетирован');
			assert.ok(!provider.isHiddenByFilter(parent));
			assert.deepStrictEqual((await provider.getChildren(parent)).map((item) => item.label), [children[0].name]);
			provider.setTextFilter('');
			assert.strictEqual((await provider.getChildren(parent)).length, children.length);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	function createProvider(): {
		provider: MetadataTreeDataProvider;
		root: MetadataSourceTreeItem;
		group: MetadataMdGroupTreeItem;
	} {
		const context = createMockExtensionContext();
		const provider = new MetadataTreeDataProvider(context);
		const root = new MetadataSourceTreeItem(
			'main',
			'Основная конфигурация',
			'main',
			'C:/ws/src/cf/Configuration.xml',
			'C:/ws/src/cf'
		);
		const group = new MetadataMdGroupTreeItem(
			'main',
			'commonModules',
			'Общие модули',
			'symbol-namespace',
			true,
			false,
			'C:/ws/src/cf/Configuration.xml',
			'C:/ws/src/cf'
		);
		const leaf = (name: string, synonym?: string): MetadataLeafTreeItem =>
			new MetadataLeafTreeItem(
				'main',
				'commonModules',
				undefined,
				'CommonModule',
				name,
				undefined,
				undefined,
				'C:/ws',
				context.extensionUri,
				'C:/ws/src/cf/Configuration.xml',
				'C:/ws/src/cf',
				undefined,
				undefined,
				undefined,
				undefined,
				synonym
			);
		const mutable = provider as unknown as {
			_workspaceRoot: string;
			_sourceItems: MetadataSourceTreeItem[];
			_groupsBySource: Map<string, MetadataMdGroupTreeItem[]>;
			_leavesByGroup: Map<string, MetadataLeafTreeItem[]>;
		};
		mutable._workspaceRoot = 'C:/ws';
		mutable._sourceItems = [root];
		mutable._groupsBySource.set('main', [group]);
		mutable._leavesByGroup.set('main|commonModules', [
			leaf('_ДемоЗаметки'),
			leaf('_ДемоЗаказыПокупателей'),
			leaf('ОбщегоНазначения'),
			leaf('_ДемоРаботаСФайлами', 'Работа с файлами'),
		]);
		return { provider, root, group };
	}

	test('ищет вхождением подстроки без учёта регистра', async () => {
		const { provider, group } = createProvider();
		provider.setTextFilter('демозамет');
		const leaves = await provider.getChildren(group);
		assert.deepStrictEqual(
			leaves.map((item) => (item as MetadataLeafTreeItem).name),
			['_ДемоЗаметки']
		);
	});

	test('запрос из нескольких слов ищет объекты со всеми словами', async () => {
		const { provider, group } = createProvider();
		provider.setTextFilter('демо замет');
		const leaves = await provider.getChildren(group);
		assert.deepStrictEqual(
			leaves.map((item) => (item as MetadataLeafTreeItem).name),
			['_ДемоЗаметки'],
			'«демо замет» находит «_ДемоЗаметки», но не «_ДемоЗаказыПокупателей»'
		);

		provider.setTextFilter('демо');
		const demoLeaves = await provider.getChildren(group);
		assert.strictEqual(demoLeaves.length, 3);
	});

	test('ищет по синониму, а подпись узла остаётся именем', async () => {
		const { provider, group } = createProvider();
		provider.setTextFilter('работа с файл');
		const leaves = await provider.getChildren(group);

		assert.deepStrictEqual(
			leaves.map((item) => (item as MetadataLeafTreeItem).name),
			['_ДемоРаботаСФайлами']
		);
		assert.strictEqual(leaves[0].label, '_ДемоРаботаСФайлами');
		assert.strictEqual(leaves[0].description, '');
	});

	test('группа без совпадений скрывается, с совпадениями — раскрывается', async () => {
		const { provider, root, group } = createProvider();
		provider.setTextFilter('заметки');
		const groups = await provider.getChildren(root);
		assert.strictEqual(groups.length, 1);
		assert.strictEqual(group.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);

		provider.setTextFilter('такогонет');
		const hiddenGroups = await provider.getChildren(root);
		assert.strictEqual(hiddenGroups.length, 0, 'группа без совпадений скрыта');
		const rootLevel = await provider.getChildren();
		assert.strictEqual(rootLevel.length, 1);
		assert.ok(String(rootLevel[0].label).startsWith('Ничего не найдено'), 'видно, что ничего не нашлось');
	});

	test('пустая строка снимает фильтр', async () => {
		const { provider, group } = createProvider();
		provider.setTextFilter('заметки');
		provider.setTextFilter('   ');
		assert.strictEqual(provider.getTextFilter(), undefined);
		const leaves = await provider.getChildren(group);
		assert.strictEqual(leaves.length, 4);
	});
});

suite('metadataTreeView nested nodes', () => {
	const structures = JSON.parse(fs.readFileSync(fixturePath('metadata', 'service-structure.json'), 'utf8')) as
		Record<string, { internalName: string }>;

	async function nodes(type: string, structure: { internalName: string }) {
		const context = createMockExtensionContext();
		const provider = new MetadataTreeDataProvider(context);
		const root = context.extensionUri.fsPath;
		const owner = new MetadataLeafTreeItem('main', 'common', undefined, type, structure.internalName,
			`${type}s/${structure.internalName}.xml`, undefined, root, context.extensionUri, undefined, root);
		const state = provider as unknown as { _workspaceRoot: string; loadObjectStructure(): Promise<unknown> };
		state._workspaceRoot = root;
		state.loadObjectStructure = async () => structure;
		const items = await provider.getChildren(owner);
		for (const item of items) {
			assert.ok(item instanceof MetadataObjectNodeTreeItem);
			assert.strictEqual(provider.getParent(item), owner);
			assert.strictEqual(item.owner, owner);
		}
		return { provider, items: items as MetadataObjectNodeTreeItem[] };
	}

	test('свойства одноимённых методов HTTP-сервиса относятся к своим шаблонам', async () => {
		const { provider, items } = await nodes('HTTPService', structures.http);
		assert.strictEqual(items.length, 2);
		for (const template of items) {
			const children = await provider.getChildren(template) as MetadataObjectNodeTreeItem[];
			const method = children.find((item) => item.name === 'Добавить');
			assert.ok(method);
			assert.strictEqual(provider.getParent(method), template);
			assert.strictEqual(method.handler, `${template.name}Добавить`);
			assert.strictEqual(method.command?.command, '1c-platform-tools.metadata.openProperties');
			assert.deepStrictEqual(method.command.arguments, [method]);
		}
	});

	test('операция Web-сервиса открывает свойства и содержит параметры', async () => {
		const { provider, items } = await nodes('WebService', structures.web);
		const operation = items.find((item) => item.name === 'PrepareExchangeExecution');
		assert.ok(operation);
		assert.strictEqual(operation.handler, 'ЗапланироватьВыполнениеОбменаДанными');
		assert.strictEqual(operation.command?.command, '1c-platform-tools.metadata.openProperties');
		const [parameter] = await provider.getChildren(operation);
		assert.ok(parameter instanceof MetadataObjectNodeTreeItem);
		assert.strictEqual(parameter.name, 'Scenario');
		assert.strictEqual(provider.getParent(parameter), operation);
		assert.strictEqual(parameter.command?.command, '1c-platform-tools.metadata.openProperties');
		const empty = items.find((item) => item.name === 'GetExchangePlans');
		assert.ok(empty);
		assert.strictEqual(empty.command?.command, '1c-platform-tools.metadata.openProperties');
		assert.deepStrictEqual(await provider.getChildren(empty), []);
	});

	test('измерения последовательности доступны в составе', async () => {
		const { items } = await nodes('Sequence', structures.sequence);
		assert.deepStrictEqual(items.map((item) => item.name), ['Номенклатура', 'МестоХранения']);
	});

	test('лист объекта метаданных раскрываемый для структуры', () => {
		const context = createMockExtensionContext();
		const leaf = new MetadataLeafTreeItem(
			'main',
			'catalogs',
			undefined,
			'Catalog',
			'Номенклатура',
			'src/cf/Catalogs/Номенклатура.xml',
			undefined,
			'C:/ws',
			context.extensionUri,
			'C:/ws/src/cf/Configuration.xml',
			'C:/ws/src/cf'
		);
		assert.strictEqual(leaf.collapsibleState, 1);
	});

	test('контекстные значения вложенных узлов для CRUD', () => {
		const context = createMockExtensionContext();
		const owner = new MetadataLeafTreeItem(
			'main',
			'catalogs',
			undefined,
			'Catalog',
			'Номенклатура',
			'src/cf/Catalogs/Номенклатура.xml',
			undefined,
			'C:/ws',
			context.extensionUri,
			'C:/ws/src/cf/Configuration.xml',
			'C:/ws/src/cf'
		);
		const { extensionUri } = context;
		const attributes = new MetadataObjectSectionTreeItem('attributes', '', true, extensionUri, owner);
		const sections = new MetadataObjectSectionTreeItem('tabularSections', '', true, extensionUri, owner);
		const attr = new MetadataObjectNodeTreeItem('attribute', { name: 'Код' }, extensionUri, attributes);
		const ts = new MetadataObjectNodeTreeItem('tabularSection', { name: 'Товары' }, extensionUri, sections, 'Товары');
		const tsAttr = new MetadataObjectNodeTreeItem('tabularAttribute', { name: 'Количество' }, extensionUri, ts, ts.name);
		assert.strictEqual(attr.contextValue, 'metadataChild_attribute mdChildEdit mdChildTyped mdChildDuplicate mdDesigner');
		// У табличной части типа нет: пункт «Изменить тип» ей не положен
		assert.strictEqual(
			ts.contextValue,
			'metadataChild_tabularSection mdChildEdit mdChildDuplicate mdChildAdd mdDesigner'
		);
		assert.strictEqual(
			tsAttr.contextValue,
			'metadataChild_tabularAttribute mdChildEdit mdChildTyped mdChildDuplicate mdDesigner'
		);
	});

	test('форма открывается кликом по узлу', () => {
		const context = createMockExtensionContext();
		const owner = new MetadataLeafTreeItem(
			'main',
			'catalogs',
			undefined,
			'Catalog',
			'Валюты',
			'src/cf/Catalogs/Валюты.xml',
			undefined,
			'C:/ws',
			context.extensionUri,
			'C:/ws/src/cf/Configuration.xml',
			'C:/ws/src/cf'
		);
		const { extensionUri } = context;
		const forms = new MetadataObjectSectionTreeItem('forms', '', true, extensionUri, owner);
		const templates = new MetadataObjectSectionTreeItem('templates', '', true, extensionUri, owner);
		const form = new MetadataObjectNodeTreeItem('form', { name: 'ФормаСписка' }, extensionUri, forms);
		const template = new MetadataObjectNodeTreeItem('template', { name: 'Печать' }, extensionUri, templates);

		assert.strictEqual(form.command?.command, '1c-platform-tools.metadata.openForm');
		assert.strictEqual(form.contextValue, 'metadataChild_form metadataObjectForm mdFormModule mdBorrowForm mdChildEdit mdDesigner');
		assert.deepStrictEqual(form.command?.arguments, [form]);
		assert.strictEqual(template.command?.command, '1c-platform-tools.metadata.openTemplate');
		assert.strictEqual(template.contextValue, 'metadataChild_template mdChildEdit mdDesigner');
	});
});

suite('metadataTreeView object modules', () => {
	const context = createMockExtensionContext();

	function leaf(objectType: string, name: string, relativePath: string): MetadataLeafTreeItem {
		return new MetadataLeafTreeItem(
			'main',
			'catalogs',
			undefined,
			objectType,
			name,
			relativePath,
			undefined,
			'C:/ws',
			context.extensionUri,
			'C:/ws/src/cf/Configuration.xml',
			'C:/ws/src/cf'
		);
	}

	test('contextValue получает токены модулей по типу', () => {
		assert.strictEqual(
			leaf('Catalog', 'Контрагенты', 'src/cf/Catalogs/Контрагенты.xml').contextValue,
			'metadataObjectProperties mdObjModule mdMgrModule mdDesigner'
		);
		assert.strictEqual(
			leaf('InformationRegister', 'Курсы', 'src/cf/InformationRegisters/Курсы.xml').contextValue,
			'metadataObjectProperties mdRecModule mdMgrModule mdDesigner'
		);
		// Константа: модуль менеджера значения + модуль менеджера (как в конфигураторе).
		assert.strictEqual(
			leaf('Constant', 'Версия', 'src/cf/Constants/Версия.xml').contextValue,
			'metadataObjectProperties mdValModule mdMgrModule mdDesigner'
		);
		assert.strictEqual(
			leaf('CommonModule', 'Общий', 'src/cf/CommonModules/Общий.xml').contextValue,
			'metadataObjectProperties mdModule mdDesigner'
		);
	});

	test('токен состава только у типов с реквизитами или табличными частями', () => {
		assert.strictEqual(objectAcceptsChildNodes('Catalog'), true);
		assert.strictEqual(objectAcceptsChildNodes('InformationRegister'), true);
		assert.strictEqual(objectAcceptsChildNodes('Role'), false);
		assert.strictEqual(objectAcceptsChildNodes('CommonForm'), false);
		assert.strictEqual(objectAcceptsChildNodes('CommonPicture'), false);
	});

	test('типы без модулей не получают токенов модулей', () => {
		assert.strictEqual(
			leaf('Role', 'Администратор', 'src/cf/Roles/Администратор.xml').contextValue,
			'metadataObjectProperties mdDesigner'
		);
		assert.strictEqual(objectModuleKindsForType('Role').length, 0);
	});

	test('objectModuleFilePath строит путь по раскладке формата', () => {
		assert.strictEqual(
			objectModuleFilePath('C:/ws/src/cf/Catalogs/Контрагенты.xml', 'object'),
			path.join('C:/ws/src/cf/Catalogs', 'Контрагенты', 'Ext', 'ObjectModule.bsl')
		);
		assert.strictEqual(
			objectModuleFilePath('C:/ws/src/cf/CommonForms/Форма.xml', 'form'),
			path.join('C:/ws/src/cf/CommonForms', 'Форма', 'Ext', 'Form', 'Module.bsl')
		);
		assert.strictEqual(
			objectModuleFilePath('C:/ws/ssl31/src/Catalogs/Контрагенты/Контрагенты.mdo', 'recordset'),
			path.join('C:/ws/ssl31/src/Catalogs/Контрагенты', 'RecordSetModule.bsl')
		);
		assert.strictEqual(
			objectModuleFilePath('C:/ws/ssl31/src/CommonForms/Форма/Форма.mdo', 'form'),
			path.join('C:/ws/ssl31/src/CommonForms/Форма', 'Module.bsl')
		);
	});

	test('клик по объекту вызывает ту же команду, что основной пункт меню', () => {
		const commonForm = leaf('CommonForm', 'Настройки', 'src/cf/CommonForms/Настройки.xml');
		assert.ok(isMetadataCommonForm(commonForm.objectType));
		assert.strictEqual(commonForm.contextValue, 'metadataObjectProperties mdFormModule mdDesigner');
		assert.strictEqual(defaultMetadataLeafOpenCommand(commonForm), '1c-platform-tools.metadata.openForm');
		assert.strictEqual(commonForm.command?.command, '1c-platform-tools.metadata.openForm');
		// Свойства общей формы лежат в её собственном XML: палитра их читает
		assert.strictEqual(metadataLeafReadsObjectProperties(commonForm), true);

		const commonModule = leaf('CommonModule', 'Общий', 'src/cf/CommonModules/Общий.xml');
		assert.strictEqual(defaultMetadataLeafOpenCommand(commonModule), '1c-platform-tools.metadata.openModule');
		assert.strictEqual(commonModule.command?.command, '1c-platform-tools.metadata.openModule');
		assert.strictEqual(metadataLeafReadsObjectProperties(commonModule), true);

		// У объекта без формы и модуля щелчок ничего не открывает: свойства показывает палитра
		const catalog = leaf('Catalog', 'Контрагенты', 'src/cf/Catalogs/Контрагенты.xml');
		assert.strictEqual(defaultMetadataLeafOpenCommand(catalog), '1c-platform-tools.metadata.openProperties');
		assert.strictEqual(catalog.command?.command, '1c-platform-tools.metadata.openProperties');
		assert.strictEqual(metadataLeafReadsObjectProperties(catalog), true);

		const register = leaf('InformationRegister', 'Курсы', 'src/cf/InformationRegisters/Курсы.xml');
		assert.strictEqual(register.command?.command, '1c-platform-tools.metadata.openProperties');
		assert.strictEqual(metadataLeafReadsObjectProperties(register), true);

		const httpService = leaf('HTTPService', 'Обмен', 'src/cf/HTTPServices/Обмен.xml');
		assert.strictEqual(httpService.contextValue, 'metadataObjectProperties mdModule mdDesigner');
		assert.strictEqual(httpService.command?.command, '1c-platform-tools.metadata.openModule');
		assert.strictEqual(metadataLeafReadsObjectProperties(httpService), true);

		const language = leaf('Language', 'Русский', 'src/cf/Languages/Русский.xml');
		assert.strictEqual(language.contextValue, 'metadataObjectProperties mdDesigner');
		assert.strictEqual(defaultMetadataLeafOpenCommand(language), '1c-platform-tools.metadata.openProperties');
		assert.strictEqual(language.command?.command, '1c-platform-tools.metadata.openProperties');
		assert.strictEqual(metadataLeafReadsObjectProperties(language), true);
	});

	test('поле open из дерева не меняет команду клика', () => {
		const commonModule = new MetadataLeafTreeItem(
			'main',
			'catalogs',
			undefined,
			'CommonModule',
			'Общий',
			'src/cf/CommonModules/Общий.xml',
			undefined,
			'C:/ws',
			context.extensionUri,
			'C:/ws/src/cf/Configuration.xml',
			'C:/ws/src/cf',
			{ action: 'module', fsPath: 'C:/ws/src/cf/CommonModules/Общий/Ext/Module.bsl' }
		);
		assert.strictEqual(commonModule.command?.command, '1c-platform-tools.metadata.openModule');
		assert.deepStrictEqual(commonModule.command?.arguments, [commonModule]);

		const catalog = new MetadataLeafTreeItem(
			'main',
			'catalogs',
			undefined,
			'Catalog',
			'Контрагенты',
			'src/cf/Catalogs/Контрагенты.xml',
			undefined,
			'C:/ws',
			context.extensionUri,
			'C:/ws/src/cf/Configuration.xml',
			'C:/ws/src/cf',
			{ action: 'properties' }
		);
		assert.strictEqual(catalog.command?.command, '1c-platform-tools.metadata.openProperties');
	});
});

suite('Объект метаданных по открытому файлу', () => {
	const objectXml = path.join('C:', 'проект', 'src', 'cf', 'Catalogs', 'Валюты.xml');

	test('у проекта EDT файлы объекта лежат вокруг описания', () => {
		const mdo = path.join('C:', 'проект', 'ssl31', 'src', 'Catalogs', 'Валюты', 'Валюты.mdo');
		const dir = path.dirname(mdo);
		assert.strictEqual(metadataObjectOwnsFile(mdo, path.join(dir, 'ObjectModule.bsl')), true);
		assert.strictEqual(metadataObjectOwnsFile(mdo, path.join(dir, 'Forms', 'ФормаСписка', 'Form.form')), true);
		assert.strictEqual(
			metadataObjectOwnsFile(mdo, path.join('C:', 'проект', 'ssl31', 'src', 'Catalogs', 'ВалютыДопы', 'ВалютыДопы.mdo')),
			false
		);
		assert.deepStrictEqual(objectChildFromFilePath(mdo, path.join(dir, 'Forms', 'ФормаСписка', 'Form.form')), {
			sectionKind: 'forms',
			name: 'ФормаСписка',
		});
	});

	test('сам XML объекта', () => {
		assert.strictEqual(metadataObjectOwnsFile(objectXml, objectXml), true);
	});

	test('модуль, форма и макет из каталога объекта', () => {
		const dir = path.join('C:', 'проект', 'src', 'cf', 'Catalogs', 'Валюты');
		assert.strictEqual(metadataObjectOwnsFile(objectXml, path.join(dir, 'Ext', 'ObjectModule.bsl')), true);
		assert.strictEqual(
			metadataObjectOwnsFile(objectXml, path.join(dir, 'Forms', 'ФормаСписка', 'Ext', 'Form.xml')),
			true
		);
		assert.strictEqual(metadataObjectOwnsFile(objectXml, path.join(dir, 'Templates', 'Печать.xml')), true);
	});

	test('чужой объект с тем же началом имени не считается своим', () => {
		const other = path.join('C:', 'проект', 'src', 'cf', 'Catalogs', 'ВалютыДопы', 'Ext', 'ObjectModule.bsl');
		assert.strictEqual(metadataObjectOwnsFile(objectXml, other), false);
		assert.strictEqual(
			metadataObjectOwnsFile(objectXml, path.join('C:', 'проект', 'src', 'cf', 'Catalogs', 'Склады.xml')),
			false
		);
	});
});

suite('Узел объекта по пути файла', () => {
	const objectXml = path.join('C:', 'проект', 'src', 'cf', 'Catalogs', 'Валюты.xml');
	const dir = path.join('C:', 'проект', 'src', 'cf', 'Catalogs', 'Валюты');

	test('форма: описание, содержимое и модуль ведут к одному узлу', () => {
		assert.deepStrictEqual(objectChildFromFilePath(objectXml, path.join(dir, 'Forms', 'ФормаСписка.xml')), {
			sectionKind: 'forms',
			name: 'ФормаСписка',
		});
		assert.deepStrictEqual(
			objectChildFromFilePath(objectXml, path.join(dir, 'Forms', 'ФормаСписка', 'Ext', 'Form.xml')),
			{ sectionKind: 'forms', name: 'ФормаСписка' }
		);
		assert.deepStrictEqual(
			objectChildFromFilePath(objectXml, path.join(dir, 'Forms', 'ФормаЭлемента', 'Ext', 'Form', 'Module.bsl')),
			{ sectionKind: 'forms', name: 'ФормаЭлемента' }
		);
	});

	test('макет и команда разбираются так же', () => {
		assert.deepStrictEqual(objectChildFromFilePath(objectXml, path.join(dir, 'Templates', 'Печать.xml')), {
			sectionKind: 'templates',
			name: 'Печать',
		});
		assert.deepStrictEqual(
			objectChildFromFilePath(objectXml, path.join(dir, 'Templates', 'Печать', 'Ext', 'Template.xml')),
			{ sectionKind: 'templates', name: 'Печать' }
		);
		assert.deepStrictEqual(
			objectChildFromFilePath(objectXml, path.join(dir, 'Commands', 'Ответить', 'Ext', 'CommandModule.bsl')),
			{ sectionKind: 'commands', name: 'Ответить' }
		);
	});

	test('модули самого объекта узлом состава не считаются', () => {
		assert.strictEqual(objectChildFromFilePath(objectXml, objectXml), undefined);
		assert.strictEqual(objectChildFromFilePath(objectXml, path.join(dir, 'Ext', 'ObjectModule.bsl')), undefined);
		assert.strictEqual(objectChildFromFilePath(objectXml, path.join(dir, 'Ext', 'ManagerModule.bsl')), undefined);
		assert.strictEqual(objectChildFromFilePath(objectXml, path.join(dir, 'Ext', 'Help.xml')), undefined);
	});

	test('общая форма и общий модуль - сами объекты', () => {
		const commonForm = path.join('C:', 'проект', 'src', 'cf', 'CommonForms', 'МояФорма.xml');
		const content = path.join('C:', 'проект', 'src', 'cf', 'CommonForms', 'МояФорма', 'Ext', 'Form.xml');
		assert.strictEqual(objectChildFromFilePath(commonForm, content), undefined);

		const commonModule = path.join('C:', 'проект', 'src', 'cf', 'CommonModules', 'Общий.xml');
		const moduleFile = path.join('C:', 'проект', 'src', 'cf', 'CommonModules', 'Общий', 'Ext', 'Module.bsl');
		assert.strictEqual(objectChildFromFilePath(commonModule, moduleFile), undefined);
	});
});

suite('Скрытые отбором узлы', () => {
	function providerWithLeaf(): { provider: MetadataTreeDataProvider; leaf: MetadataLeafTreeItem } {
		const context = createMockExtensionContext();
		const provider = new MetadataTreeDataProvider(context);
		const leaf = new MetadataLeafTreeItem(
			'cf', 'catalogs', undefined, 'Catalog', 'Валюты', 'src/cf/Catalogs/Валюты.xml',
			undefined, 'C:/ws', context.extensionUri, undefined, 'C:/ws/src/cf'
		);
		return { provider, leaf };
	}

	test('без отбора ничего не скрыто', () => {
		const { provider, leaf } = providerWithLeaf();

		assert.strictEqual(provider.isHiddenByFilter(leaf), false);
	});

	test('поиск не по этому объекту прячет его', () => {
		const { provider, leaf } = providerWithLeaf();
		provider.setTextFilter('Склады');

		assert.strictEqual(provider.isHiddenByFilter(leaf), true);
	});

	test('поиск по имени объекта его не прячет', () => {
		const { provider, leaf } = providerWithLeaf();
		provider.setTextFilter('Валюты');

		assert.strictEqual(provider.isHiddenByFilter(leaf), false);
	});
});

suite('resolveMetadataOpen', () => {
	test('склеивает пути из дерева md-sparrow с корнем проекта', () => {
		assert.deepStrictEqual(resolveMetadataOpen({ action: 'properties' }, 'C:/ws'), { action: 'properties' });
		assert.deepStrictEqual(
			resolveMetadataOpen(
				{
					action: 'form',
					relativePath: 'src/cf/CommonForms/Настройки/Ext/Form.xml',
					moduleRelativePath: 'src/cf/CommonForms/Настройки/Ext/Form/Module.bsl',
				},
				'C:/ws'
			),
			{
				action: 'form',
				fsPath: path.join('C:/ws', 'src/cf/CommonForms/Настройки/Ext/Form.xml'),
				moduleFsPath: path.join('C:/ws', 'src/cf/CommonForms/Настройки/Ext/Form/Module.bsl'),
			}
		);
		assert.strictEqual(resolveMetadataOpen(undefined, 'C:/ws'), undefined);
		assert.deepStrictEqual(
			resolveMetadataOpen(
				{ action: 'form', relativePath: 'src/cf/CommonForms/Настройки/Ext/Form.xml' },
				'C:/ws'
			),
			{
				action: 'form',
				fsPath: path.join('C:/ws', 'src/cf/CommonForms/Настройки/Ext/Form.xml'),
				moduleFsPath: undefined,
			}
		);
	});
});

suite('metadataTreeView: расширение неподдерживаемого формата', () => {
	/** Ответ md-sparrow на fixtures/unsupported-extension из его репозитория. */
	function fixtureTree(): ProjectMetadataTreeDto {
		const file = path.resolve(__dirname, '..', '..', '..', 'src', 'test', 'fixtures', 'metadata', 'unsupported-extension-tree.json');
		return JSON.parse(fs.readFileSync(file, 'utf8')) as ProjectMetadataTreeDto;
	}

	function providerWith(dto: ProjectMetadataTreeDto): MetadataTreeDataProvider {
		const provider = new MetadataTreeDataProvider(createMockExtensionContext());
		const mutable = provider as unknown as {
			_workspaceRoot: string;
			rebuildItemCache(workspaceRoot: string, tree: ProjectMetadataTreeDto): void;
		};
		mutable._workspaceRoot = 'C:/ws';
		mutable.rebuildItemCache('C:/ws', dto);
		return provider;
	}

	test('остаётся в дереве, под ним один узел о версии выгрузки, соседи строятся', async () => {
		const provider = providerWith(fixtureTree());

		const roots = (await provider.getChildren()) as MetadataSourceTreeItem[];
		assert.deepStrictEqual(roots.map((root) => root.sourceId), ['main', 'New', 'Old']);

		const old = roots[2];
		assert.strictEqual(old.label, 'СтарыйФормат');
		assert.strictEqual(old.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
		assert.strictEqual(old.contextValue, 'metadataSourceUnsupported metadataExtensionRoot mdDesigner');
		const children = await provider.getChildren(old);
		assert.strictEqual(children.length, 1);
		assert.ok(children[0] instanceof MetadataSourceNoteTreeItem);
		assert.ok(String(children[0].label).includes('2.9'), `в тексте версия: ${String(children[0].label)}`);
		assert.strictEqual(provider.getParent(children[0]), old);

		const fresh = await provider.getChildren(roots[1]);
		assert.ok(fresh.length > 0, 'поддерживаемое расширение раскрывается');
		assert.ok(fresh.every((item) => !(item instanceof MetadataSourceNoteTreeItem)));
	});

	test('поддерживаемый источник узла о версии не получает', () => {
		const supported = new MetadataSourceTreeItem('New', 'НовыйФормат', 'extension', undefined, undefined);
		assert.strictEqual(supported.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
		assert.strictEqual(supported.contextValue, 'metadataSourceConfigLike metadataExtensionRoot');
	});

	test('версия конфигурации стоит в описании корня', () => {
		const withVersion = new MetadataSourceTreeItem(
			'main', 'Основная конфигурация', 'main',
			undefined, undefined, undefined, undefined, undefined, undefined, undefined,
			'3.1.11.392'
		);
		const blank = new MetadataSourceTreeItem(
			'ext', 'БезВерсии', 'extension',
			undefined, undefined, undefined, undefined, undefined, undefined, undefined,
			'   '
		);
		assert.strictEqual(withVersion.label, 'Основная конфигурация');
		assert.strictEqual(withVersion.description, '3.1.11.392');
		assert.strictEqual(blank.label, 'БезВерсии');
		assert.strictEqual(blank.description, undefined);
	});
});

suite('metadataTreeView: ошибка чтения дерева', () => {
	function providerWithError(error: string): MetadataTreeDataProvider {
		const provider = new MetadataTreeDataProvider(createMockExtensionContext());
		const mutable = provider as unknown as { _workspaceRoot: string; _lastError: string };
		mutable._workspaceRoot = 'C:/ws';
		mutable._lastError = error;
		return provider;
	}

	test('в дереве первая строка, копируется текст вместе с подробностями', async () => {
		const error =
			'Не удалось прочитать выгрузку конфигуратора\r\n' +
			'src/cf/Configuration.xml: строка 133, столбец 2: The content of elements must consist of well-formed character data or markup.\r\n';
		const rows = (await providerWithError(error).getChildren()) as MetadataErrorTreeItem[];

		assert.strictEqual(rows.length, 1);
		assert.strictEqual(rows[0].label, 'Не удалось прочитать выгрузку конфигуратора');
		assert.strictEqual(rows[0].errorText, error.trim());
		assert.strictEqual(rows[0].contextValue, 'metadataError');
		assert.strictEqual((rows[0].iconPath as vscode.ThemeIcon).id, 'error');
	});

	test('проект без метаданных показывает пояснение с копированием и журналом', async () => {
		const provider = providerWithError('');
		(provider as unknown as { _notice: string })._notice = 'Исходный код не найден';
		const rows = await provider.getChildren();

		assert.strictEqual(rows.length, 1);
		assert.ok(rows[0] instanceof MetadataNoticeTreeItem);
		assert.strictEqual(rows[0].contextValue, 'metadataNotice');
		assert.strictEqual(rows[0].noticeText, 'Исходный код не найден');
		assert.strictEqual((rows[0].iconPath as vscode.ThemeIcon).id, 'info');
	});
});

suite('metadataTreeView: состав объекта не прочитан', () => {
	function leafOf(type: string, file: string): MetadataLeafTreeItem {
		return new MetadataLeafTreeItem(
			'cf', 'common', undefined, type, 'Объект', file,
			undefined, 'C:/ws', createMockExtensionContext().extensionUri, 'C:/ws/src/cf/Configuration.xml', 'C:/ws/src/cf'
		);
	}

	function provider(): MetadataTreeDataProvider {
		const created = new MetadataTreeDataProvider(createMockExtensionContext());
		(created as unknown as { _workspaceRoot: string })._workspaceRoot = 'C:/ws';
		return created;
	}

	test('повторное чтение после сворачивания убирает ошибку и возвращает состав', async () => {
		const tree = provider();
		const leaf = leafOf('HTTPService', 'src/cf/HTTPServices/Биллинг.xml');
		const structures = JSON.parse(fs.readFileSync(fixturePath('metadata', 'service-structure.json'), 'utf8')) as
			{ http: unknown };
		const changes: boolean[] = [];
		tree.onDidChangeReadErrors((active) => changes.push(active));
		const refreshed: unknown[] = [];
		tree.onDidChangeTreeData((element) => refreshed.push(element));
		let reads = 0;
		(tree as unknown as { loadObjectStructure(): Promise<unknown> }).loadObjectStructure = async () => {
			if (++reads === 1) {
				throw new Error('Не удалось прочитать файл');
			}
			return structures.http;
		};

		assert.deepStrictEqual(await tree.getChildren(leaf), []);
		tree.refreshFailedRead(leaf);
		assert.deepStrictEqual(changes, [true]);
		assert.strictEqual((await tree.getChildren(leaf)).length, 2);
		tree.refreshFailedRead(leaf);
		await tree.getChildren(leaf);
		assert.strictEqual(reads, 2);
		assert.deepStrictEqual(changes, [true, false]);
		assert.deepStrictEqual(refreshed, [leaf]);
	});

	test('поиск возвращает подсистему, журнал доступен до исправления последнего файла', async () => {
		const tree = provider();
		const leaf = leafOf('Subsystem', 'src/cf/Subsystems/Объект.xml');
		const other = leafOf('Subsystem', 'src/cf/Subsystems/Вторая.xml');
		const internals = tree as unknown as {
			loadNestedSubsystemChildren(): Promise<unknown[]>;
			findLeafForFile(): MetadataLeafTreeItem;
		};
		const changes: boolean[] = [];
		tree.onDidChangeReadErrors((active) => changes.push(active));
		internals.loadNestedSubsystemChildren = async () => {
			throw new Error('файл повреждён');
		};
		internals.findLeafForFile = () => leaf;
		assert.ok(leaf.resourceUri);
		const nested = path.join(path.dirname(leaf.resourceUri.fsPath), 'Объект', 'Subsystems', 'Вложенная.xml');
		assert.strictEqual(await tree.findNodeForFile(nested), leaf);
		assert.deepStrictEqual(await tree.getChildren(leaf), []);
		await tree.getChildren(other);
		internals.loadNestedSubsystemChildren = async () => [];
		await tree.getChildren(other);
		assert.deepStrictEqual(changes, [true]);
		await tree.getChildren(leaf);
		assert.deepStrictEqual(changes, [true, false]);
	});

	test('обновление сбрасывает ошибки и игнорирует запоздалый сбой', async () => {
		const tree = provider();
		const changes: boolean[] = [];
		tree.onDidChangeReadErrors((active) => changes.push(active));
		const internals = tree as unknown as {
			loadObjectStructure(): Promise<never>;
			selectedRoot(): undefined;
		};
		internals.selectedRoot = () => undefined;
		internals.loadObjectStructure = async () => { throw new Error('файл повреждён'); };
		const leaf = leafOf('Catalog', 'src/cf/Catalogs/Объект.xml');
		await tree.getChildren(leaf);
		const pending = tree.getChildren(leaf);
		await tree.refresh();
		await pending;
		assert.deepStrictEqual(changes, [true, false]);
	});
});

suite('metadataTreeView: раскладка проекта', () => {
	const LAYOUTS = path.resolve(__dirname, '..', '..', '..', 'src', 'test', 'fixtures', 'projectLayout');

	function providerAt(
		workspaceRoot: string,
		readVersions?: ConstructorParameters<typeof MetadataTreeDataProvider>[1]
	): MetadataTreeDataProvider {
		const provider = new MetadataTreeDataProvider(createMockExtensionContext(), readVersions);
		(provider as unknown as { _workspaceRoot: string })._workspaceRoot = workspaceRoot;
		return provider;
	}

	setup(() => {
		invalidateProjectLayout();
	});

	test('раскладка с той же конфигурацией проекта дерево не перерисовывает', async () => {
		const workspace = path.join(LAYOUTS, 'edt-workspace');
		const provider = providerAt(workspace);
		const scope = await configurationScope(workspace);
		const internals = provider as unknown as {
			_contentConfigurationDir?: string;
			_contentExtensionDirs?: readonly string[];
			_contentExternalKey?: string;
		};
		internals._contentConfigurationDir = scope.configuration?.dir;
		internals._contentExtensionDirs = extensionDirsOf(scope);
		internals._contentExternalKey = externalSignature(await resolveProjectLayout(workspace));
		let fired = 0;
		provider.onDidChangeTreeData(() => fired++);

		await provider.syncWithProjectLayout();

		assert.strictEqual(fired, 0);
	});

	test('внешние отчёты и обработки без конфигурации становятся источниками дерева', async () => {
		const mixed = externalSourcesFromLayout(
			path.join(LAYOUTS, 'mixed-externals'),
			await resolveProjectLayout(path.join(LAYOUTS, 'mixed-externals'))
		);
		assert.deepStrictEqual(mixed.sources.map((source) => source.kind), ['externalEpf']);
		assert.deepStrictEqual(
			mixed.sources[0].groups[0].items.map((item) => `${item.name} ${item.relativePath}`),
			[
				'Загрузка src/epf/Загрузка/src/ExternalDataProcessors/Загрузка/Загрузка.mdo',
				'Печать src/epf/Печать/Печать.xml',
			]
		);

		const designer = externalSourcesFromLayout(
			path.join(LAYOUTS, 'designer'),
			await resolveProjectLayout(path.join(LAYOUTS, 'designer'))
		);
		assert.deepStrictEqual(designer.sources.map((source) => source.label), ['Внешние отчёты', 'Внешние обработки']);
		assert.deepStrictEqual(
			designer.sources.flatMap((source) => source.groups.flatMap((group) => group.items.map((item) => item.name))),
			['ОстаткиТоваров', 'ОтчётПоОстаткам', 'ПечатьСчёта', 'Тесты_Арифметика']
		);
	});

	test('читает версию объекта из модуля и обновляет подпись строки', async () => {
		const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'external-version-tree-'));
		try {
			fs.cpSync(path.join(LAYOUTS, 'mixed-externals'), workspace, { recursive: true });
			const tree = externalSourcesFromLayout(workspace, await resolveProjectLayout(workspace));
			let versions: Record<string, string> = {};
			const provider = providerAt(workspace, async (_context, root, modules) => {
				assert.strictEqual(root, workspace);
				assert.strictEqual(modules.length, 2);
				return versions;
			});
			const internals = provider as unknown as {
				rebuildItemCache(root: string, dto: ProjectMetadataTreeDto): void;
			};
			internals.rebuildItemCache(workspace, tree);
			const [source] = await provider.getChildren();
			const leaves = await provider.getChildren(source);
			assert.deepStrictEqual(leaves.map((leaf) => leaf.description), [undefined, undefined]);

			const files = leaves.map((leaf) => {
				assert.ok(leaf.resourceUri);
				const file = moduleFileOf(leaf.resourceUri.fsPath, 'object');
				fs.mkdirSync(path.dirname(file), { recursive: true });
				return file;
			});
			versions = { [files[0]]: '2.3.4', [files[1]]: '3.0' };
			const changed: unknown[] = [];
			const subscription = provider.onDidChangeTreeData((event) => changed.push(event));
			try {
				provider.refreshExternalModule(files[0]);
				assert.deepStrictEqual(changed, [source]);
				assert.deepStrictEqual(
					(await provider.getChildren(source)).map((leaf) => provider.getTreeItem(leaf).description),
					['2.3.4', '3.0']
				);
			} finally {
				subscription.dispose();
			}
		} finally {
			fs.rmSync(workspace, { recursive: true, force: true });
		}
	});

	test('раскладка с новым расширением дерево перерисовывает', async () => {
		const workspace = path.join(LAYOUTS, 'designer');
		const provider = providerAt(workspace);
		const scope = await configurationScope(workspace);
		const internals = provider as unknown as {
			_contentConfigurationDir?: string;
			_contentExtensionDirs?: readonly string[];
		};
		internals._contentConfigurationDir = scope.configuration?.dir;
		internals._contentExtensionDirs = [];
		let refreshed = 0;
		provider.refresh = async () => {
			refreshed += 1;
		};

		await provider.syncWithProjectLayout();

		assert.strictEqual(refreshed, 1);
	});
});

suite('metadataTreeView: конфигурация для команды дерева', () => {
	const extensionModules = new MetadataMdSubgroupTreeItem(
		'ext:_ДемоРасширение',
		'common',
		'common_commonmodule',
		'Общие модули',
		'symbol-module',
		false,
		'C:/ws/src/cfe/_ДемоРасширение/Configuration.xml',
		'C:/ws/src/cfe/_ДемоРасширение'
	);
	const mainCatalogs = new MetadataMdGroupTreeItem(
		'main',
		'catalogs',
		'Справочники',
		'library',
		true,
		false,
		'C:/ws/src/cf/Configuration.xml',
		'C:/ws/src/cf'
	);
	const extension = {
		cfgPath: 'C:/ws/src/cfe/_ДемоРасширение/Configuration.xml',
		cfRoot: 'C:/ws/src/cfe/_ДемоРасширение',
	};

	test('кнопка у группы расширения ведёт в расширение, даже если выделена основная конфигурация', () => {
		// Кнопка «+» в строке группы выделение не меняет: конфигурацию даёт узел, на котором её нажали
		assert.deepStrictEqual(metadataCommandConfiguration([extensionModules], mainCatalogs), extension);
		// Из контекстного меню приходят узел и список выделенных
		assert.deepStrictEqual(metadataCommandConfiguration([extensionModules, [mainCatalogs]], mainCatalogs), extension);
	});

	test('без узла в аргументах конфигурацию даёт выделение', () => {
		assert.deepStrictEqual(metadataCommandConfiguration(['COMMON_MODULE'], extensionModules), extension);
		assert.deepStrictEqual(metadataCommandConfiguration([], mainCatalogs), {
			cfgPath: 'C:/ws/src/cf/Configuration.xml',
			cfRoot: 'C:/ws/src/cf',
		});
	});

	test('узел без путей пропускается, а без узлов дерева конфигурации нет', () => {
		const noPaths = new MetadataMdGroupTreeItem('main', 'catalogs', 'Справочники', 'library', true, false, undefined, undefined);

		assert.deepStrictEqual(metadataCommandConfiguration([noPaths], extensionModules), extension);
		assert.strictEqual(metadataCommandConfiguration(['COMMON_MODULE'], undefined), undefined);
	});
});
