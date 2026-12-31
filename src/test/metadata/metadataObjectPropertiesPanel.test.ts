import * as assert from 'node:assert';
import * as path from 'node:path';
import { readFileSync } from 'node:fs';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import type { ProjectMetadataTreeDto } from '../../features/metadata/metadataTreeService';
import { applyPaletteEdits, paletteGroupsFromSpec } from '../../features/properties/propertyPaletteSpec';
import { metadataObjectTypeOrder } from '../../features/metadata/metadataTreeView';
import { applyEditedScalars, type MetadataEditField, type MetadataEditTabSpec } from '../../features/metadata/metadataObjectEditSpec';
import {
	applyCommandVisibilityEdits,
	basedOnTarget,
	choiceFormTarget,
	buildSubsystemCommands,
	buildMetadataObjectPropertiesEditableForTest,
	buildRefContentSectionsForTest,
	buildMetadataObjectPropertiesTabsForTest,
	buildStructureListsForTest,
	jobScheduleFile,
	objectPropsNeedWrite,
	objectRightsChanged,
	roleRightsFile,
	parseObjectRightsEdits,
	parsePredefinedDraft,
	projectStructNames,
	supportsCommonAttributes,
	withEditLanguage,
} from '../../features/metadata/metadataObjectPropertiesPanel';

suite('metadataObjectPropertiesPanel: общие свойства карточки и палитры', () => {
	const { subsystem, commonAttribute } = JSON.parse(readFileSync(fixturePath('metadata', 'subsystem-appearance.json'), 'utf8'));

	test('редактирование условий само по себе не выдаёт право', () => {
		const edit = { role: 'Кладовщик', right: 'Read', restrictions: [{ index: 1, fields: ['Цена'], condition: 'ГДЕ ЛОЖЬ' }] };
		const [parsed] = parseObjectRightsEdits([edit]);
		assert.strictEqual(parsed.value, undefined);
		assert.deepStrictEqual(parsed.restrictions, edit.restrictions);
		assert.throws(() => parseObjectRightsEdits([{ ...edit, restrictions: [{ fields: [], condition: '' }] }]));
		assert.deepStrictEqual(parseObjectRightsEdits([{ ...edit, restrictions: [] }])[0].restrictions, []);
	});

	test('одноимённые формы разных владельцев разрешаются раздельно', () => {
		for (const cfg of ['cf/Configuration.xml', 'src/Configuration/Configuration.mdo']) {
			const one = choiceFormTarget(cfg, 'Catalog.Валюты.Form.Выбор');
			assert.strictEqual(one?.form, 'Выбор');
			assert.notStrictEqual(one?.objectXml, choiceFormTarget(cfg, 'Catalog.Товары.Form.Выбор')?.objectXml);
			assert.strictEqual(choiceFormTarget(cfg, 'CommonForm.Выбор')?.owner, 'Выбор');
			assert.strictEqual(choiceFormTarget(cfg, 'CommonForm.Выбор.Form.Лишняя'), undefined);
			assert.strictEqual(choiceFormTarget(cfg, 'Catalog.../Валюты.Form.Выбор'), undefined);
		}
	});

	test('обратная связь ведёт на вкладку владельца в обоих форматах', () => {
		for (const cfg of ['cf/Configuration.xml', 'src/Configuration/Configuration.mdo']) {
			const target = basedOnTarget(cfg, 'Document.Заказ');
			assert.strictEqual(target?.initialTabId, 'edit_basedon');
			assert.strictEqual(target?.objectXmlFsPath.replaceAll('\\', '/'), cfg.endsWith('.mdo')
				? 'src/Documents/Заказ/Заказ.mdo' : 'cf/Documents/Заказ.xml');
			for (const type of ['ChartOfAccounts', 'BusinessProcess', 'ExchangePlan', 'Task', 'ChartOfCalculationTypes', 'ChartOfCharacteristicTypes', 'Catalog']) {
				assert.strictEqual(basedOnTarget(cfg, type + '.Заказ')?.objectType, type);
			}
			assert.strictEqual(basedOnTarget(cfg, 'Document.Заказ.Form.Выбор'), undefined);
			assert.strictEqual(basedOnTarget(cfg, 'Enum.Заказ'), undefined);
			assert.strictEqual(basedOnTarget(cfg, 'Document.../Заказ'), undefined);
		}
	});

	test('картинку и пояснение можно снять независимо друг от друга', () => {
		const model = buildMetadataObjectPropertiesEditableForTest('Subsystem', subsystem, null);
		assert.ok(model);
		const rows = paletteGroupsFromSpec(model.tabs, subsystem).flatMap((group) => group.rows);
		assert.strictEqual(rows.find((row) => row.key === 'picture')?.value, subsystem.picture);
		for (const [field, edit] of [['picture', { picture: '' }], ['explanations.ru', { explanations: { ru: '' } }]] as const) {
			const expected = { ...subsystem, ...edit };
			assert.deepStrictEqual(applyEditedScalars(subsystem, edit, model.tabs), expected);
			assert.deepStrictEqual(applyPaletteEdits(subsystem, model.tabs, { [field]: '' }), expected);
		}
	});

	test('три настройки выбора общего реквизита одинаково записываются из карточки и палитры', () => {
		const model = buildMetadataObjectPropertiesEditableForTest('CommonAttribute', commonAttribute, null);
		assert.ok(model);
		const choices = { quickChoice: 'USE', createOnInput: 'DONT_USE', choiceHistoryOnInput: 'DONT_USE' };
		const edited = { commonAttribute: choices };
		const flat = Object.fromEntries(Object.entries(choices).map(([key, value]) => ['commonAttribute.' + key, value]));
		const expected = { ...commonAttribute, ...edited };
		assert.deepStrictEqual(applyEditedScalars(commonAttribute, edited, model.tabs), expected);
		assert.deepStrictEqual(applyPaletteEdits(commonAttribute, model.tabs, flat), expected);
	});
});

suite('metadataObjectPropertiesPanel: права', () => {
	test('права роли находятся в отдельном файле выгрузки или EDT', () => {
		const designer = path.join('cf', 'Roles', 'Гость', 'Ext', 'Rights.xml');
		const edt = path.join('src', 'Roles', 'Гость', 'Rights.rights');
		assert.strictEqual(roleRightsFile('cf/Roles/Гость.xml'), designer);
		assert.strictEqual(roleRightsFile('cf/Configuration.xml', 'Гость'), designer);
		assert.strictEqual(roleRightsFile('src/Roles/Гость/Гость.mdo'), edt);
		assert.strictEqual(roleRightsFile('src/Configuration/Configuration.mdo', 'Гость'), edt);
	});

	test('сверяются только изменяемые роли, в том числе удалённые', () => {
		const { before, after } = JSON.parse(readFileSync(fixturePath('metadata', 'object-rights.json'), 'utf8'));
		assert.deepStrictEqual(before.roles.map((role: { name: string }) => role.name), ['Гость', 'Кладовщик']);
		assert.strictEqual(objectRightsChanged(before, after, ['Гость']), false);
		assert.strictEqual(objectRightsChanged(before, after, ['Гость', 'Кладовщик']), true);
		assert.strictEqual(objectRightsChanged(before, { ...after, roles: [] }, ['Гость']), true);
	});
});

suite('metadataObjectPropertiesPanel tabs', () => {
	test('расписание задания находится рядом с описанием в EDT и в Ext у конфигуратора', () => {
		const job = 'ЗагрузкаКурсовВалют';
		assert.strictEqual(jobScheduleFile(`ScheduledJobs/${job}.xml`), path.join('ScheduledJobs', job, 'Ext', 'Schedule.xml'));
		assert.strictEqual(jobScheduleFile(`ScheduledJobs/${job}/${job}.mdo`), path.join('ScheduledJobs', job, 'Schedule.schedule'));
	});

	test('подчинённые формы и макеты показывают свои свойства без вкладок объекта конфигурации', () => {
		const fixtures = JSON.parse(readFileSync(fixturePath('metadata', 'file-child-properties.json'), 'utf8'));
		for (const [type, props, folder, property] of [
			['Template', fixtures.template, 'Templates', 'TemplateType'],
			['Form', fixtures.form, 'Forms', 'FormType'],
		] as const) {
			assert.strictEqual(props.kind, type.toLowerCase());
			assert.strictEqual(typeof props.scalars[property], 'string');
			const tabs = buildMetadataObjectPropertiesTabsForTest(type, props, null, {}, {
				objectXmlPath: `Reports/Отчет1/${folder}/${props.internalName}.xml`,
				schema: 'V2_22',
			});
			assert.deepStrictEqual(tabs.map((tab) => tab.id), ['edit_main'], type);
			const model = buildMetadataObjectPropertiesEditableForTest(type, props, null);
			assert.ok(model, type);
			const fields = model.tabs[0].groups.find((group) => group.title === 'Основные')?.fields;
			assert.strictEqual(fields?.find((field) => field.path === `scalars.${property}`)?.readonly, true, type);
			const otherType = props.scalarMeta[property].allowed.find((value: string) => value !== props.scalars[property]);
			assert.ok(otherType, type);
			const next = applyEditedScalars(props, { synonym: 'Новый синоним', scalars: { [property]: otherType } }, model.tabs);
			assert.deepStrictEqual(next.scalars, props.scalars, type);
			assert.strictEqual(next.synonym, 'Новый синоним', type);
		}
	});

	test('общий макет не допускает привязку функциональной опции', () => {
		const fixtures = JSON.parse(readFileSync(fixturePath('metadata', 'file-child-properties.json'), 'utf8'));
		const props = fixtures['common-template'];
		const tabs = buildMetadataObjectPropertiesTabsForTest('CommonTemplate', props, null, {}, {
			objectXmlPath: `CommonTemplates/${props.internalName}.xml`,
			schema: 'V2_22',
		});
		assert.ok(!tabs.some((tab) => tab.id === 'functionalOptions'));
	});

	test('команда доступна, когда в файле записан только порядок', () => {
		const { commandInterface } = JSON.parse(readFileSync(fixturePath('metadata', 'command-interface-order.json'), 'utf8'));
		const [{ command, group }] = commandInterface.order;
		const model = buildSubsystemCommands({
			...commandInterface, contentCommands: [command], order: [{ command, value: group }],
		});
		assert.deepStrictEqual(model.order, commandInterface.order);
		assert.strictEqual(model.visibility[0].command, command);
		assert.strictEqual(model.visibility[0].group, group);
	});

	test('подсистема не участвует в составе общих реквизитов, справочники и документы участвуют', () => {
		assert.strictEqual(supportsCommonAttributes('Subsystem'), false);
		assert.strictEqual(supportsCommonAttributes('CommonAttribute'), false);
		assert.strictEqual(supportsCommonAttributes('Catalog'), true);
		assert.strictEqual(supportsCommonAttributes('Document'), true);
	});

	test('subsystem content builds grouped summary and full list', () => {
		const props = {
			kind: 'subsystem',
			internalName: 'Продажи',
			synonym: 'Продажи',
			comment: '',
			nestedSubsystems: ['ОбменДанными'],
			contentRefs: ['Catalog.Номенклатура', 'Document.Заказ', 'Catalog.Контрагенты'],
		};

		const tabs = buildMetadataObjectPropertiesTabsForTest('Subsystem', props, null);
		const contentTab = tabs.find((tab) => tab.id === 'contentRefs');
		assert.ok(contentTab, 'должна быть вкладка состава');
		assert.strictEqual(contentTab?.render, 'subsystemContent');
		const data = contentTab?.data as { summary: Array<{ type: string; count: number }>; items: string[] };
		assert.strictEqual(data.items.length, 3);
		assert.strictEqual(
			data.summary.reduce((acc, item) => acc + item.count, 0),
			3,
			'сводка должна покрывать весь состав'
		);
		assert.ok(data.summary.length > 0, 'сводка должна содержать хотя бы один тип');
	});

	test('пустые списки форм и макетов остаются доступны на своих вкладках', () => {
		const { props, structure } = JSON.parse(readFileSync(
			fixturePath('metadata', 'catalog-without-file-children.json'), 'utf8'
		));
		assert.strictEqual(props.kind, 'catalog');
		assert.deepStrictEqual(structure.forms, []);
		assert.deepStrictEqual(structure.templates, []);
		const editable = buildMetadataObjectPropertiesEditableForTest('Catalog', props, structure);
		assert.ok(editable);
		for (const [tabId, kind] of [['edit_forms', 'objectForms'], ['edit_templates', 'objectTemplates']]) {
			const tab: MetadataEditTabSpec | undefined = editable.tabs.find((item) => item.id === tabId);
			const field: MetadataEditField | undefined = tab?.groups.flatMap((group) => group.fields).find((item) => item.itemsKind === kind);
			assert.ok(field, tabId);
			assert.deepStrictEqual(field.items, []);
			assert.ok(!field.readonly);
		}
	});

	test('характеристики и дополнительные индексы идут между данными и формами', () => {
		const props = { kind: 'catalog', internalName: 'СтраныМира', catalog: {}, attributes: [] };
		const structure = { kind: 'catalog', forms: [{ name: 'ФормаЭлемента' }] };
		for (const [objectXmlPath, schema, supported] of [
			['Catalogs/СтраныМира.xml', 'V2_19', true],
			['Catalogs/СтраныМира/СтраныМира.mdo', '', true],
			['Catalogs/СтраныМира.xml', 'V2_18', false],
		] as const) {
			const tabs = buildMetadataObjectPropertiesTabsForTest('Catalog', props, structure, {}, { objectXmlPath, schema });
			const ids = tabs.map((tab) => tab.id);
			const dataIndex = ids.indexOf('edit_data');
			const formsIndex = ids.indexOf('edit_forms');
			assert.ok(dataIndex >= 0 && formsIndex > dataIndex, ids.join(', '));
			assert.deepStrictEqual(ids.slice(dataIndex + 1, formsIndex),
				supported ? ['characteristics', 'additionalIndexes'] : ['characteristics']);
			assert.strictEqual(ids.includes('additionalIndexes'), supported);
		}
	});

	test('tabular sections are merged with structure attributes', () => {
		const props = {
			kind: 'catalog',
			internalName: 'Номенклатура',
			synonym: 'Номенклатура',
			comment: '',
			tabularSections: [{ name: 'Товары', synonym: 'Товары', comment: '' }],
		};
		const structure = {
			kind: 'catalog',
			internalName: 'Номенклатура',
			tabularSections: [
				{
					name: 'Товары',
					synonym: 'Товары',
					comment: '',
					attributes: [{ name: 'Количество', synonym: 'Количество', comment: '' }],
				},
			],
		};

		const tabs = buildMetadataObjectPropertiesTabsForTest('Catalog', props, structure);
		const tab = tabs.find((item) => item.id === 'tabularSections');
		assert.ok(tab, 'вкладка табличных частей должна быть создана');
		const rows = tab?.data as Array<{ name: string; attributes: Array<{ name: string }> }>;
		assert.strictEqual(rows.length, 1);
		assert.strictEqual(rows[0].attributes[0].name, 'Количество');
	});

	test('unknown scalar fields go to fallback tab', () => {
		const props = {
			kind: 'report',
			internalName: 'АнализПродаж',
			synonym: 'Анализ продаж',
			comment: '',
			customScalarFlag: 'Use',
		};
		const tabs = buildMetadataObjectPropertiesTabsForTest('Report', props, null);
		const tab = tabs.find((item) => item.id === 'objectProperties');
		assert.ok(tab, 'ожидается вкладка параметров объекта');
		assert.strictEqual(tab?.render, 'kv');
		const kv = tab?.data as Record<string, unknown>;
		assert.ok(Object.keys(kv).length > 0, 'вкладка параметров должна содержать данные');
	});
});

suite('metadataObjectPropertiesPanel: состав объекта', () => {
	test('у отчёта есть вкладка «Данные»: без неё не открыть реквизиты и табличные части', () => {
		const props = { kind: 'report', internalName: 'ДинамикаФайлов', report: { useStandardCommands: false } };

		const tabs = buildMetadataObjectPropertiesTabsForTest('Report', props, {
			kind: 'report',
			forms: [],
			commands: [],
		});

		assert.deepStrictEqual(
			tabs.filter((tab) => tab.render === 'edit').map((tab) => tab.title),
			['Основные', 'Данные', 'Компоновка', 'Формы', 'Команды', 'Макеты']
		);
	});

	test('у общего модуля состава нет, вкладка «Данные» не появляется', () => {
		const props = { kind: 'commonModule', internalName: 'ОбщегоНазначения', commonModule: { server: true } };

		const tabs = buildMetadataObjectPropertiesTabsForTest('CommonModule', props, {
			kind: 'commonModule',
			forms: [],
			commands: [],
		});

		assert.deepStrictEqual(
			tabs.filter((tab) => tab.render === 'edit').map((tab) => tab.title),
			['Основные']
		);
	});

	test('реквизиты адресации показываются в составе, а не отдельной вкладкой', () => {
		const tabs = buildMetadataObjectPropertiesTabsForTest(
			'Task',
			{ kind: 'task', internalName: 'ЗадачаИсполнителя', task: {}, attributes: [] },
			{ kind: 'task', forms: [], commands: [], addressingAttributes: ['Исполнитель'] }
		);

		assert.strictEqual(
			tabs.filter((tab) => tab.title === 'Реквизиты адресации').length,
			0,
			'состав объекта показывается на «Данных»'
		);
	});

	test('у задачи в составе показываются реквизиты адресации', () => {
		const lists = buildStructureListsForTest(
			{ kind: 'task', internalName: 'ЗадачаИсполнителя', attributes: [] },
			{ kind: 'task', addressingAttributes: ['Исполнитель', 'РольИсполнителя'] }
		);

		const addressing = lists.lists[0];
		assert.strictEqual(addressing.title, 'Реквизиты адресации');
		assert.strictEqual(addressing.editable, false);
		assert.deepStrictEqual(
			addressing.rows.map((row) => row.name),
			['Исполнитель', 'РольИсполнителя']
		);
	});
});

suite('metadataObjectPropertiesPanel: макеты', () => {
	test('макеты идут своей вкладкой в общем стиле, сразу за командами', () => {
		const props = { kind: 'exchangePlan', internalName: 'Демо', exchangePlan: {}, attributes: [] };
		const structure = { kind: 'exchangePlan', forms: [], commands: [], templates: [{ name: 'ПравилаРегистрации' }] };

		const tabs = buildMetadataObjectPropertiesTabsForTest('ExchangePlan', props, structure);
		const titles = tabs.filter((tab) => tab.render === 'edit').map((tab) => tab.title);

		assert.ok(titles.includes('Макеты'), 'нет вкладки макетов');
		assert.strictEqual(titles.indexOf('Макеты'), titles.indexOf('Команды') + 1);
		assert.strictEqual(
			tabs.find((tab) => tab.title === 'Макеты')?.render,
			'edit',
			'макеты должны рисоваться как остальные вкладки панели'
		);
	});

	test('вкладка есть и у объекта без макетов: состав можно менять', () => {
		const props = { kind: 'catalog', internalName: 'Номенклатура', catalog: {}, attributes: [] };
		const structure = { kind: 'catalog', forms: [], commands: [] };

		const tabs = buildMetadataObjectPropertiesTabsForTest('Catalog', props, structure);
		const lists = buildStructureListsForTest(props, structure);

		assert.ok(tabs.some((tab) => tab.title === 'Макеты'), 'вкладка макетов нужна и пустой');
		assert.strictEqual(lists.lists.some((list) => list.key === 'templates'), false);
	});
});

suite('metadataObjectPropertiesPanel: командный интерфейс подсистемы', () => {
	test('явное размещение и видимость имеют приоритет, настройки вне состава остаются отдельно', () => {
		const { visibility, contentCommand } = JSON.parse(readFileSync(fixturePath('metadata', 'subsystem-visibility.json'), 'utf8'));
		const command = visibility[0].command;
		const model = buildSubsystemCommands({
			visibility, contentCommands: [command, contentCommand],
			commandDefaults: [command, contentCommand].map((name) =>
				({ command: name, group: 'NavigationPanelOrdinary', common: true })),
			placement: [{ command, value: 'NavigationPanelSeeAlso' }], order: [], groupsOrder: [], subsystemsOrder: [],
		});
		const [placed, automatic, outside] = model.visibility;
		assert.strictEqual(placed.common, false);
		assert.deepStrictEqual(placed.roles, visibility[0].roles);
		assert.strictEqual(placed.group, 'NavigationPanelSeeAlso');
		assert.strictEqual(automatic.common, true);
		assert.strictEqual(outside.command, visibility[1].command);
		assert.strictEqual(outside.outside, true);
	});

	test('видимость для роли меняется и возвращается к общей без потери соседних исключений', () => {
		const { visibility } = JSON.parse(readFileSync(fixturePath('metadata', 'subsystem-visibility.json'), 'utf8'));
		const [first, second] = visibility;
		const [changed, untouched] = first.roles;
		const edit = { command: first.command, common: false, role: changed.role };
		const edited = applyCommandVisibilityEdits([{ ...edit, value: true }], visibility);
		assert.deepStrictEqual(edited[0].roles, [untouched, { ...changed, value: 'true' }]);
		assert.deepStrictEqual(applyCommandVisibilityEdits([{ ...edit, value: null }], edited),
			[{ ...first, roles: [untouched] }, second]);
		assert.strictEqual(first.roles.length, 2);
	});

	test('исключения нескольких ролей применяются одновременно, включая возврат к общей видимости', () => {
		const { visibility } = JSON.parse(readFileSync(fixturePath('metadata', 'subsystem-visibility.json'), 'utf8'));
		const [first, second] = visibility;
		const [one, two] = first.roles;
		const edits = [
			{ command: first.command, common: false, role: one.role, value: true },
			{ command: first.command, common: false, role: two.role, value: null },
			{ command: second.command, common: false, role: two.role, value: true },
		];
		assert.deepStrictEqual(applyCommandVisibilityEdits(edits, visibility), [
			{ ...first, roles: [{ ...one, value: 'true' }] },
			{ ...second, roles: [two] },
		]);
		assert.strictEqual(first.roles.length, 2);
	});

	test('возврат к автоматической видимости удаляет только изменённое исключение без ролей', () => {
		const { visibility, contentCommand } = JSON.parse(readFileSync(fixturePath('metadata', 'subsystem-visibility.json'), 'utf8'));
		const [first, second] = visibility;
		const defaults = visibility.map(({ command }: { command: string }) => ({ command, common: true }));
		const edits = [first.command, second.command, contentCommand].map((command) => ({ command, common: true }));
		assert.deepStrictEqual(applyCommandVisibilityEdits(edits, visibility, defaults), [
			{ ...first, value: 'true' },
			{ command: contentCommand, value: 'true' },
		]);
		const resetRoles = first.roles.map(({ role }: { role: string }) => ({ command: first.command, role, common: false, value: null }));
		const hidden = defaults.map((entry: { command: string }) => ({ command: entry.command, common: false }));
		assert.deepStrictEqual(applyCommandVisibilityEdits(resetRoles, visibility, hidden), [second]);
	});

	test('общая видимость меняется без потери исключений по ролям и соседних команд', () => {
		const { visibility, contentCommand } = JSON.parse(readFileSync(fixturePath('metadata', 'subsystem-visibility.json'), 'utf8'));
		const [first, second] = visibility;
		assert.strictEqual(first.roles.length, 2);
		const edits = [
			{ command: first.command, common: true },
			{ command: contentCommand, common: true },
		];

		assert.deepStrictEqual(applyCommandVisibilityEdits(edits, visibility), [
			{ ...first, value: 'true' },
			second,
			{ command: contentCommand, value: 'true' },
		]);
	});
});

suite('metadataObjectPropertiesPanel: команды объекта', () => {
	test('команды правятся на своей вкладке, как в конфигураторе', () => {
		const props = { kind: 'catalog', internalName: 'Номенклатура', catalog: {}, attributes: [] };
		const structure = { kind: 'catalog', forms: [], commands: ['Печать', 'Отправить'] };

		const lists = buildStructureListsForTest(props, structure);
		const commands = lists.lists.find((list) => list.key === 'commands');

		assert.strictEqual(commands?.editable, true, 'команды должны правиться');
		assert.strictEqual(commands?.tab, 'edit_commands', 'команды не на «Данных»');
		assert.deepStrictEqual(commands?.rows.map((row) => row.name), ['Печать', 'Отправить']);
	});

	test('на «Данных» только состав объекта: реквизиты и табличные части', () => {
		const props = { kind: 'report', internalName: 'Отчёт', report: {}, attributes: [] };
		const structure = { kind: 'report', forms: [], commands: ['Печать'] };

		const lists = buildStructureListsForTest(props, structure);
		const dataTitles = lists.lists.filter((list) => list.tab === 'edit_data').map((list) => list.title);

		assert.deepStrictEqual(dataTitles, ['Реквизиты']);
	});
});

suite('metadataObjectPropertiesPanel: единая форма для видов без спеки', () => {
	const base = (kind: string, extra: Record<string, unknown> = {}) => ({
		kind,
		internalName: 'Объект',
		synonym: 'Объект',
		comment: '',
		...extra,
	});

	/** Заголовки редактируемых вкладок. */
	const editTitles = (objectType: string, props: unknown, structure: unknown = null): string[] =>
		buildMetadataObjectPropertiesTabsForTest(objectType, props, structure)
			.filter((tab) => tab.render === 'edit')
			.map((tab) => tab.title);

	test('вид без разделов: только «Основные»', () => {
		for (const [objectType, kind] of [
			['CommonTemplate', 'commonTemplate'],
			['Language', 'language'],
			['CommandGroup', 'commandGroup'],
		] as const) {
			assert.deepStrictEqual(editTitles(objectType, base(kind)), ['Основные'], objectType);
		}
	});

	test('у пустой последовательности можно добавлять измерения', () => {
		const { lists } = buildStructureListsForTest(base('sequence'), null);
		assert.ok(lists.some((list) => list.key === 'dimensions' && list.editable));
	});

	test('вкладки идут по разделам вида: у Web-сервиса операции, у HTTP-сервиса шаблоны URL', () => {
		assert.deepStrictEqual(
			editTitles('WebService', base('webService', { operations: [{ name: 'Ping' }] })),
			['Основные', 'Данные']
		);
		assert.deepStrictEqual(editTitles('HTTPService', base('httpService')), ['Основные', 'Данные']);
		assert.deepStrictEqual(editTitles('FilterCriterion', base('filterCriterion')), [
			'Основные',
			'Формы',
			'Команды',
		]);
	});

	test('регистр бухгалтерии: измерения, ресурсы и реквизиты, макеты добавляет обвязка', () => {
		const titles = editTitles(
			'AccountingRegister',
			base('accountingRegister', { dimensions: [{ name: 'Счет' }] })
		);
		assert.deepStrictEqual(titles, ['Основные', 'Данные', 'Формы', 'Команды', 'Макеты']);
	});

	test('состав берётся из свойств, когда структуры нет', () => {
		const tabs = buildMetadataObjectPropertiesTabsForTest(
			'WebService',
			base('webService', { operations: [{ name: 'Ping' }, { name: 'Exchange' }] }),
			null
		);
		const data = tabs.find((tab) => tab.title === 'Данные' && tab.render === 'edit');
		assert.ok(data, 'вкладка данных с операциями должна быть');
	});

	test('общая форма и общий макет редактируемы: синоним пишет общий путь', () => {
		assert.deepStrictEqual(editTitles('CommonForm', base('commonForm')), ['Основные']);
	});
});

suite('metadataObjectPropertiesPanel: скалярные свойства видов без спеки', () => {
	const language = {
		kind: 'language',
		internalName: 'Русский',
		synonym: 'Русский',
		comment: '',
		scalars: { LanguageCode: 'ru', ObjectBelonging: 'NATIVE' },
		scalarMeta: {
			LanguageCode: { type: 'string' },
			ObjectBelonging: { type: 'enum', allowed: ['NATIVE', 'ADOPTED'] },
		},
	};

	/** Редактируемые поля всех вкладок. */
	const editFields = (objectType: string, props: unknown): Array<{ path: string; control: string }> => {
		const model = buildMetadataObjectPropertiesEditableForTest(objectType, props, null);
		return (model?.tabs ?? []).flatMap((tab) =>
			tab.groups.flatMap((group) => group.fields.map((field) => ({ path: field.path, control: field.control })))
		);
	};

	test('скаляр приходит полем со своим контролом', () => {
		const fields = editFields('Language', language);
		const code = fields.find((field) => field.path === 'scalars.LanguageCode');
		assert.ok(code, 'код языка должен быть полем');
		assert.strictEqual(code?.control, 'text');
	});

	test('принадлежность объекта полем не показывается', () => {
		const fields = editFields('Language', language);
		assert.ok(!fields.some((field) => field.path === 'scalars.ObjectBelonging'));
	});

	test('заимствованный объект расширения правится, а поля несут состояния свойств', () => {
		const adopted = {
			...language,
			objectBelonging: 'Adopted',
			propertyStates: { synonym: 'Extended', languageCode: 'Checked' },
			extendable: ['synonym', 'languageCode'],
			scalars: { ...language.scalars, ObjectBelonging: 'ADOPTED' },
		};
		const model = buildMetadataObjectPropertiesEditableForTest('Language', adopted, null);
		assert.notStrictEqual(model?.readonly, true);
		const fields = (model?.tabs ?? []).flatMap((tab) => tab.groups).flatMap((group) => group.fields);
		const synonym = fields.find((field) => field.path === 'synonym');
		assert.strictEqual(synonym?.state?.label, 'изменено');
		assert.strictEqual(synonym?.state?.changed, true);
		assert.notStrictEqual(synonym?.readonly, true);
		const code = fields.find((field) => field.path === 'scalars.LanguageCode');
		assert.strictEqual(code?.state?.label, 'контролируется');
		assert.ok(fields.filter((field) => field.state).length === 2);
		// Комментарий свой у заимствованного, остальные свойства вне списка расширение не меняет
		assert.notStrictEqual(fields.find((field) => field.path === 'comment')?.readonly, true);
		for (const field of fields) {
			if (!['synonym', 'comment', 'scalars.LanguageCode'].includes(field.path)) {
				assert.strictEqual(field.readonly, true, field.path);
			}
		}
	});

	test('флажок и перечисление получают свои контролы', () => {
		const props = {
			kind: 'commonForm',
			internalName: 'Настройки',
			synonym: 'Настройки',
			comment: '',
			scalars: { IncludeHelpInContents: false, FormType: 'MANAGED' },
			scalarMeta: {
				IncludeHelpInContents: { type: 'boolean' },
				FormType: { type: 'enum', allowed: ['ORDINARY', 'MANAGED'] },
			},
		};
		const fields = editFields('CommonForm', props);
		assert.strictEqual(fields.find((f) => f.path === 'scalars.IncludeHelpInContents')?.control, 'check');
		assert.strictEqual(fields.find((f) => f.path === 'scalars.FormType')?.control, 'select');
	});
});

suite('metadataObjectPropertiesPanel: разделы состава без вкладок старого вида', () => {
	test('признаки учёта плана счетов живут в единой форме, а не отдельной вкладкой', () => {
		const props = {
			kind: 'chartOfAccounts',
			internalName: 'Основной',
			synonym: 'Основной',
			comment: '',
			attributes: [],
			tabularSections: [],
			accountingFlags: [{ name: 'Валютный' }],
			extDimensionAccountingFlags: [{ name: 'Суммовой' }],
			chartOfAccounts: { objectBelonging: 'NATIVE' },
		};
		const tabs = buildMetadataObjectPropertiesTabsForTest('ChartOfAccounts', props, {
			kind: 'chartOfAccounts',
			internalName: 'Основной',
			accountingFlags: ['Валютный'],
			extDimensionAccountingFlags: ['Суммовой'],
		});
		const oldStyle = tabs.filter((tab) => tab.id.startsWith('section_'));
		assert.deepStrictEqual(
			oldStyle.map((tab) => tab.id),
			[],
			'разделы состава показывают структурные списки единой формы'
		);
	});
});

suite('metadataObjectPropertiesPanel: ссылочные скаляры кандидатами', () => {
	test('хранение функциональной опции выбирается из констант', () => {
		const props = {
			kind: 'functionalOption',
			internalName: 'ИспользоватьХарактеристики',
			synonym: '',
			comment: '',
			scalars: { Location: 'Constant.ИспользоватьХарактеристики' },
			scalarMeta: { Location: { type: 'string' } },
		};
		const model = buildMetadataObjectPropertiesEditableForTest('FunctionalOption', props, null, {
			scalarRefOptions: {
				Location: [{ value: 'Constant.ИспользоватьХарактеристики', label: 'ИспользоватьХарактеристики' }],
			},
		});
		const field = model?.tabs
			.flatMap((tab) => tab.groups)
			.flatMap((group) => group.fields)
			.find((item) => item.path === 'scalars.Location');
		assert.strictEqual(field?.control, 'select');
		assert.ok((field?.options ?? []).some((option) => option.value === 'Constant.ИспользоватьХарактеристики'));
	});

	test('основную форму критерия отбора можно назначить полным именем и сбросить после открытия', () => {
		const props = {
			kind: 'filterCriterion',
			internalName: 'СвязанныеДокументы',
			synonym: '',
			comment: '',
			scalars: { DefaultForm: '' },
			scalarMeta: { DefaultForm: { type: 'string' } },
		};
		const structure = { kind: 'filterCriterion', internalName: 'СвязанныеДокументы', forms: [{ name: 'ФормаСписка' }] };
		function open(values: Record<string, unknown>) {
			const model = buildMetadataObjectPropertiesEditableForTest('FilterCriterion', values, structure);
			assert.ok(model);
			const field = model.tabs
				.flatMap((tab) => tab.groups)
				.flatMap((group) => group.fields)
				.find((item) => item.path === 'scalars.DefaultForm');
			assert.strictEqual(field?.control, 'select');
			return { tabs: model.tabs, options: field.options ?? [] };
		}
		const model = open(props);
		const name = model.options.find((option) => option.value)?.value;
		assert.strictEqual(name, 'FilterCriterion.СвязанныеДокументы.Form.ФормаСписка');
		const saved = applyEditedScalars(props, { scalars: { DefaultForm: name } }, model.tabs);
		assert.deepStrictEqual(saved.scalars, { DefaultForm: name });

		const reopened = open(saved);
		assert.strictEqual(reopened.options.filter((option) => option.value === '').length, 1);
		const cleared = applyEditedScalars(saved, { scalars: { DefaultForm: null } }, reopened.tabs);
		assert.deepStrictEqual(cleared.scalars, props.scalars);
	});
});

suite('metadataObjectPropertiesPanel: секции дерева состава', () => {
	const allObjects = {
		Subsystem: ['Продажи'],
		Catalog: ['Номенклатура'],
		Document: ['Заказ', 'Реализация'],
		AccumulationRegister: ['Остатки'],
		InformationRegister: ['Цены'],
	};

	test('у подсистемы один раздел состава и без подсистем в кандидатах', () => {
		const sections = buildRefContentSectionsForTest(
			'subsystem',
			{ contentRefs: ['Catalog.Номенклатура'] },
			allObjects
		);
		assert.strictEqual(sections?.length, 1);
		assert.ok(!sections?.[0].groups.some((group) => group.tag === 'Subsystem'));
	});

	test('состав с обеих сторон допускает только применимые виды объектов', () => {
		const objects = { ...allObjects, CommonModule: ['Анкетирование'], SessionParameter: ['_ДемоТекущийПроект'],
			CommonTemplate: ['Макет'], FilterCriterion: ['СвязанныеДокументы'] };
		const options = buildRefContentSectionsForTest('functionalOption', {}, objects)?.[0].groups;
		const attributes = buildRefContentSectionsForTest('commonAttribute', {}, objects)?.[0].groups;
		for (const tag of Object.keys(objects)) {
			assert.strictEqual(attributes?.some((group) => group.tag === tag), supportsCommonAttributes(tag), tag);
			assert.strictEqual(options?.some((group) => group.tag === tag),
				!['CommonModule', 'SessionParameter', 'CommonTemplate'].includes(tag), tag);
		}
		assert.strictEqual(supportsCommonAttributes('FilterCriterion'), false);
		assert.strictEqual(supportsCommonAttributes('SessionParameter'), false);
	});

	test('у функциональной опции подсистемы отмечаются', () => {
		const sections = buildRefContentSectionsForTest('functionalOption', { contentRefs: [] }, allObjects);
		assert.ok(sections?.[0].groups.some((group) => group.tag === 'Subsystem'));
	});

	test('состав следует дереву источника и сохраняет ссылки на объекты вне дерева', () => {
		const tree = JSON.parse(readFileSync(fixturePath('metadata', 'unsupported-extension-tree.json'), 'utf8')) as ProjectMetadataTreeDto;
		const subsystems = JSON.parse(readFileSync(fixturePath('metadata', 'subsystems.json'), 'utf8')) as {
			designer: { sourceId: string; contentRefs: string[] }[];
		};
		const source = tree.sources.find((entry) => entry.id === 'main');
		const props = subsystems.designer.find((entry) => entry.sourceId === source?.id);
		assert.ok(source && props);
		const objects: Record<string, string[]> = {};
		for (const ref of props.contentRefs) {
			const [kind, name] = ref.split('.');
			if (kind !== 'Report') {
				(objects[kind] ??= []).push(name);
			}
		}
		const section = buildRefContentSectionsForTest('subsystem', props, objects, metadataObjectTypeOrder(source))?.[0];
		assert.deepStrictEqual(section?.groups.map((group) => group.tag), [
			'CommonModule', 'Constant', 'Catalog', 'Document', 'Enum', 'DataProcessor',
		]);
		assert.deepStrictEqual(section?.refs, props.contentRefs);
		assert.deepStrictEqual(section?.extras, ['Report.Отчет1']);
	});

	test('у последовательности два раздела: документы и регистры своих видов', () => {
		const sections = buildRefContentSectionsForTest(
			'sequence',
			{ documents: ['Document.Заказ'], registerRecords: [] },
			allObjects
		);
		assert.deepStrictEqual(
			sections?.map((section) => [section.key, section.groups.map((group) => group.tag)]),
			[
				['documents', ['Document']],
				['registerRecords', ['AccumulationRegister', 'InformationRegister']],
			]
		);
	});

	test('вид без дерева состава не получает секций', () => {
		assert.strictEqual(buildRefContentSectionsForTest('catalog', {}, allObjects), undefined);
	});
});

suite('metadataObjectPropertiesPanel: состав общего реквизита', () => {
	test('секция несёт режимы использования по ссылкам', () => {
		const sections = buildRefContentSectionsForTest(
			'commonAttribute',
			{ contentMembers: [{ ref: 'Catalog.Номенклатура', mode: 'DONT_USE' }] },
			{ Catalog: ['Номенклатура'], Document: ['Заказ'] }
		);
		assert.strictEqual(sections?.[0].key, 'contentMembers');
		assert.deepStrictEqual(sections?.[0].refs, ['Catalog.Номенклатура']);
		assert.strictEqual(sections?.[0].modes?.byRef['Catalog.Номенклатура'], 'DONT_USE');
		assert.strictEqual(sections?.[0].modes?.defaultValue, 'USE');
	});
});

suite('metadataObjectPropertiesPanel: состав плана обмена', () => {
	test('секция несёт авторегистрацию и только участвующие виды', () => {
		const sections = buildRefContentSectionsForTest(
			'exchangePlan',
			{ exchangeContent: [{ ref: 'Document.Заказ', mode: 'Deny' }] },
			{ Document: ['Заказ'], Catalog: ['Номенклатура'], CommonModule: ['Общий'], Language: ['Русский'] }
		);
		assert.strictEqual(sections?.[0].key, 'exchangeContent');
		assert.deepStrictEqual(
			sections?.[0].groups.map((group) => group.tag).sort(),
			['Catalog', 'Document'],
			'общие модули и языки в план обмена не входят'
		);
		assert.strictEqual(sections?.[0].modes?.byRef['Document.Заказ'], 'Deny');
		assert.strictEqual(sections?.[0].modes?.defaultValue, 'Deny');
	});
});

suite('язык многоязычных свойств в подписи', () => {
	const tabs = [
		{
			id: 'overview',
			title: 'Общее',
			groups: [
				{
					title: 'Основное',
					fields: [
						{ path: 'synonym', label: 'Синоним', control: 'text' as const },
						{ path: 'comment', label: 'Комментарий', control: 'text' as const },
					],
				},
			],
		},
	];

	test('на конфигурации не на русском язык виден в подписи', () => {
		const [tab] = withEditLanguage(tabs, 'de', ['synonym', 'toolTip']);

		assert.strictEqual(tab.groups[0].fields[0].label, 'Синоним (de)');
		assert.strictEqual(tab.groups[0].fields[1].label, 'Комментарий');
	});

	test('на русской конфигурации подписи не меняются', () => {
		assert.strictEqual(withEditLanguage(tabs, 'ru', ['synonym']), tabs);
		assert.strictEqual(withEditLanguage(tabs, undefined, ['synonym']), tabs);
	});

	test('без списка от md-sparrow подписи не меняются', () => {
		assert.strictEqual(withEditLanguage(tabs, 'de', undefined), tabs);
		assert.strictEqual(withEditLanguage(tabs, 'de', []), tabs);
	});

	test('свойство вида объекта подписывается по последнему звену пути', () => {
		const nested = [
			{
				id: 'catalog',
				title: 'Справочник',
				groups: [
					{
						title: 'Представление',
						fields: [
							{
								path: 'catalog.objectPresentation',
								label: 'Представление объекта',
								control: 'text' as const,
							},
							{ path: 'catalog.hierarchical', label: 'Иерархический', control: 'check' as const },
						],
					},
				],
			},
		];

		const [tab] = withEditLanguage(nested, 'de', ['objectPresentation']);

		assert.strictEqual(tab.groups[0].fields[0].label, 'Представление объекта (de)');
		assert.strictEqual(tab.groups[0].fields[1].label, 'Иерархический');
	});
});

suite('metadataObjectPropertiesPanel: права ролей на объект', () => {
	const labels = { rightsByKind: { Report: ['Use', 'View'] } };
	const report = { kind: 'report', internalName: 'ДинамикаФайлов', report: { useStandardCommands: false } };
	const reportStructure = { kind: 'report', forms: [], commands: [] };

	test('вкладка «Права» идёт последней у вида, права которого знает md-sparrow', () => {
		const tabs = buildMetadataObjectPropertiesTabsForTest('Report', report, reportStructure, labels);

		assert.deepStrictEqual(
			tabs.filter((tab) => tab.render === 'objectRights').map((tab) => tab.title),
			['Права']
		);
		assert.strictEqual(tabs[tabs.length - 1].render, 'objectRights');
	});

	test('у вида без прав в ролях вкладки нет', () => {
		const props = { kind: 'commonModule', internalName: 'ОбщегоНазначения', commonModule: { server: true } };

		const tabs = buildMetadataObjectPropertiesTabsForTest(
			'CommonModule',
			props,
			{ kind: 'commonModule', forms: [], commands: [] },
			labels
		);

		assert.ok(!tabs.some((tab) => tab.render === 'objectRights'));
	});

	test('без словаря md-sparrow вкладки нет', () => {
		const tabs = buildMetadataObjectPropertiesTabsForTest('Report', report, reportStructure);

		assert.ok(!tabs.some((tab) => tab.render === 'objectRights'));
	});

	test('вкладка несёт подписи стандартных реквизитов и стандартных табличных частей', () => {
		const accounts = { kind: 'chartOfAccounts', internalName: 'Основной', synonym: 'Основной', comment: '' };
		const structure = {
			kind: 'chartOfAccounts',
			internalName: 'Основной',
			standardAttributeSynonyms: { Code: 'Код', PredefinedDataName: 'Имя предопределенных данных' },
			tabularSections: [{ name: 'Состав', synonym: 'Состав', standardAttributeSynonyms: { LineNumber: 'N' } }],
			standardTabularSections: [
				{
					name: 'ExtDimensionTypes',
					synonym: 'Виды субконто',
					standardAttributeSynonyms: { TurnoversOnly: 'Только обороты' },
				},
			],
		};

		const tabs = buildMetadataObjectPropertiesTabsForTest('ChartOfAccounts', accounts, structure, {
			rightsByKind: { ChartOfAccounts: ['Read'] },
		});

		assert.deepStrictEqual(tabs.find((tab) => tab.render === 'objectRights')?.data, {
			standardAttributes: { Code: 'Код', PredefinedDataName: 'Имя предопределенных данных' },
			tabularSections: { Состав: { caption: 'Состав', standardAttributes: { LineNumber: 'N' } } },
			standardTabularSections: {
				ExtDimensionTypes: { caption: 'Виды субконто', standardAttributes: { TurnoversOnly: 'Только обороты' } },
			},
		});
	});

	const language = {
		kind: 'language',
		internalName: 'Русский',
		synonym: 'Русский',
		comment: '',
		scalars: { LanguageCode: 'ru' },
		scalarMeta: { LanguageCode: { type: 'string' } },
	};

	test('сохранение одних прав у объекта на поддержке без изменения сам объект не пишет', () => {
		const model = buildMetadataObjectPropertiesEditableForTest('Language', language, null, undefined, 'locked');
		assert.ok(model);
		assert.strictEqual(model.readonly, true);

		const rightsOnly = applyEditedScalars(language, {}, model.tabs);
		const lockedField = applyEditedScalars(language, { synonym: 'Русский язык' }, model.tabs);

		assert.strictEqual(objectPropsNeedWrite(language, rightsOnly), false);
		assert.strictEqual(objectPropsNeedWrite(language, lockedField), false);
	});

	test('объект пишется, только когда правки меняют то, что в файле', () => {
		const model = buildMetadataObjectPropertiesEditableForTest('Language', language, null);
		assert.ok(model);

		const rightsOnly = applyEditedScalars(language, {}, model.tabs);
		const same = applyEditedScalars(language, { synonym: 'Русский' }, model.tabs);
		const edited = applyEditedScalars(language, { synonym: 'Русский язык' }, model.tabs);

		assert.strictEqual(objectPropsNeedWrite(language, rightsOnly), false);
		assert.strictEqual(objectPropsNeedWrite(language, same), false);
		assert.strictEqual(objectPropsNeedWrite(language, edited), true);
	});
});


suite('Редактируемые данные метаданных', () => {
	test('предопределённые данные доступны только у поддерживаемых видов', () => {
		for (const kind of ['catalog', 'chartOfCharacteristicTypes', 'chartOfAccounts', 'chartOfCalculationTypes']) {
			const tabs = buildMetadataObjectPropertiesTabsForTest('', { kind, internalName: 'Объект' }, null);
			assert.ok(tabs.some((tab) => tab.render === 'predefined'), kind);
		}
		const documentTabs = buildMetadataObjectPropertiesTabsForTest('Document', { kind: 'document', internalName: 'Заказ' }, null);
		assert.ok(!documentTabs.some((tab) => tab.render === 'predefined'));
	});

	test('пустое дерево передаётся для удаления последнего элемента', () => {
		const draft = { generation: 'прочитанная версия', items: [] };
		assert.deepStrictEqual(parsePredefinedDraft(draft), draft);
		assert.strictEqual(parsePredefinedDraft({ ...draft, items: [{ name: 'НекорректнаяСтрока' }] }), undefined);
	});

	test('черновик сохраняет признаки счёта, субконто и связи расчёта', () => {
		const item = { id: 'id', parentId: '', name: 'Элемент', code: '19', description: '', folder: false };
		const account = {
			type: 'Passive', order: '19', offBalance: true, flags: ['Флаг'],
			subconto: [{ type: 'Контрагенты', turnover: true, flags: ['Суммовой'] }],
		};
		const calculation = { actionPeriodIsBase: true, displaced: [], base: ['id:другой'], leading: [] };
		const draft = { generation: 'g', items: [{ ...item, account }, { ...item, calculation }] };
		assert.deepStrictEqual(parsePredefinedDraft(draft), draft);
		assert.strictEqual(parsePredefinedDraft({ ...draft, items: [{ ...item, account: { ...account, flags: [1] } }] }),
			undefined);
	});

	test('порядок вычисляется после правок состава с сохранением возникших снаружи строк', () => {
		const row = (originalName: string, name = originalName, deleted = false) => ({ originalName, name, deleted });
		const projected = projectStructNames(
			{
				lists: [{ kind: 'attributes', rows: [row('Старый', 'Новый'), row('Удалить', 'Удалить', true), row('', 'Добавить')] }],
				tabularSections: [{
					...row('Товары', 'Позиции'),
					attributes: [row('Цена', 'Стоимость'), row('', 'Единица')],
				}],
			},
			{
				attributes: [{ name: 'Старый' }, { name: 'Удалить' }, { name: 'Снаружи' }],
				tabularSections: [{ name: 'Товары', attributes: [{ name: 'Цена' }] }],
			}
		);
		assert.deepStrictEqual(projected, {
			attributes: [{ name: 'Новый' }, { name: 'Снаружи' }, { name: 'Добавить' }],
			tabularSections: [{ name: 'Позиции', attributes: [{ name: 'Стоимость' }, { name: 'Единица' }] }],
		});
	});
});
