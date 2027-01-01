import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { applyEditedScalars, buildCatalogEditTabs, projectInheritedProperties } from '../../features/metadata/metadataObjectEditSpec';
import {
	buildMetadataObjectPropertiesEditableForTest,
	buildMetadataObjectPropertiesTabsForTest,
	buildStructureListsForTest,
} from '../../features/metadata/metadataObjectPropertiesPanel';

function catalogProps(): Record<string, unknown> {
	return {
		kind: 'catalog',
		internalName: 'Номенклатура',
		synonym: 'Номенклатура',
		comment: '',
		attributes: [{ name: 'Артикул', synonym: 'Артикул', comment: '' }],
		tabularSections: [],
		catalog: {
			hierarchical: false,
			hierarchyType: 'HIERARCHY_FOLDERS_AND_ITEMS',
			levelCount: '2',
			autonumbering: true,
			checkUnique: true,
			codeSeries: 'WHOLE_CATALOG',
			choiceMode: 'BOTH_WAYS',
			codeLength: '9',
			owners: ['Catalog.Организации'],
			useStandardCommands: true,
			defaultObjectForm: null,
		},
	};
}

suite('свойства заимствованного объекта', () => {
	test('показывает унаследованное значение и оставляет сброс доступным только для переопределений', () => {
		const props = { synonym: 'Синоним расширения', comment: 'Комментарий расширения',
			register: { informationRegisterPeriodicity: 'DAY' }, propertyStates: { synonym: 'Extended', informationRegisterPeriodicity: 'Checked' } };
		const base = { synonym: 'Синоним конфигурации', comment: 'Комментарий конфигурации', register: { informationRegisterPeriodicity: 'MONTH' } };
		const field = (path: string, readonly = false) => ({ path, label: path, control: 'text' as const, readonly });
		const tabs = [{ id: 'main', title: 'Основные', groups: [{ title: 'Основные',
			fields: [field('synonym'), field('comment'), field('register.informationRegisterPeriodicity', true)] }] }];
		const projected = projectInheritedProperties(props, tabs, {
			base, present: ['synonym', 'comment', 'informationRegisterPeriodicity'], resettable: { synonym: 'generation' },
		});
		assert.strictEqual(projected.props.comment, props.comment);
		assert.strictEqual(projected.props.synonym, props.synonym);
		assert.strictEqual(projected.props.register.informationRegisterPeriodicity, 'MONTH');
		assert.strictEqual(props.register.informationRegisterPeriodicity, 'DAY');
		assert.deepStrictEqual(projected.tabs[0].groups[0].fields[0].inheritance, {
			key: 'synonym', generation: 'generation', value: base.synonym,
		});
		assert.strictEqual(projected.tabs[0].groups[0].fields[2].inheritance, undefined);
	});
});

suite('metadataObjectEditSpec', () => {
	test('catalog edit tabs cover EDT layout', () => {
		const tabs = buildCatalogEditTabs({ internalName: 'Номенклатура', formNames: ['ФормаСписка'], commandNames: [] });
		assert.deepStrictEqual(
			tabs.map((tab) => tab.title),
			['Основные', 'Данные', 'Владельцы', 'Формы', 'Команды', 'Ввод на основании']
		);
		const forms = tabs.find((tab) => tab.id === 'edit_forms');
		const objectForm = forms?.groups[0].fields.find((field) => field.path === 'catalog.defaultObjectForm');
		assert.ok(
			objectForm?.options?.some((option) => option.value === 'Catalog.Номенклатура.Form.ФормаСписка'),
			'основная форма должна предлагать полную ссылку на форму'
		);
	});

	test('basedOn and dataLockFields candidates depend on object state', () => {
		const tabs = buildCatalogEditTabs({
			internalName: 'Номенклатура',
			formNames: [],
			commandNames: [],
			catalogNames: ['Организации'],
			documentNames: ['ЗаказПокупателя'],
			attributeNames: ['Артикул'],
			hasOwners: true,
			hierarchical: false,
		});
		const basedOn = tabs
			.find((tab) => tab.id === 'edit_basedon')
			?.groups[0].fields.find((field) => field.path === 'catalog.basedOn');
		assert.ok(basedOn?.options?.some((option) => option.value === 'Document.ЗаказПокупателя'));
		assert.ok(basedOn?.options?.some((option) => option.value === 'Catalog.Организации'));

		const lock = tabs
			.flatMap((tab) => tab.groups)
			.flatMap((group) => group.fields)
			.find((field) => field.path === 'catalog.dataLockFields');
		assert.strictEqual(lock?.control, 'refList');
		assert.ok(lock?.options?.some((option) => option.value === 'Catalog.Номенклатура.StandardAttribute.Owner'));
		assert.ok(
			!lock?.options?.some((option) => option.value === 'Catalog.Номенклатура.StandardAttribute.Parent'),
			'Родитель не предлагается для неиерархического'
		);
		assert.ok(lock?.options?.some((option) => option.value === 'Catalog.Номенклатура.Attribute.Артикул'));
	});

	test('applyEditedScalars keeps structure and applies only whitelisted scalars', () => {
		const raw = catalogProps();
		const tabs = buildCatalogEditTabs({ internalName: 'Номенклатура', formNames: [], commandNames: [] });
		const edited = catalogProps();
		(edited.catalog as Record<string, unknown>).choiceMode = 'QUICK_CHOICE';
		(edited.catalog as Record<string, unknown>).codeLength = '11';
		edited.synonym = 'Товары';
		// Попытки webview изменить нередактируемое должны игнорироваться.
		edited.internalName = 'Взлом';
		edited.attributes = [];

		const dto = applyEditedScalars(raw, edited, tabs);
		const cat = dto.catalog as Record<string, unknown>;
		assert.strictEqual(dto.synonym, 'Товары');
		assert.strictEqual(cat.choiceMode, 'QUICK_CHOICE');
		assert.strictEqual(cat.codeLength, '11');
		assert.strictEqual(dto.internalName, 'Номенклатура', 'имя не редактируется из панели');
		assert.strictEqual((dto.attributes as unknown[]).length, 1, 'реквизиты не должны затираться');
	});

	test('правленые поля ложатся на текущий файл, прочее остаётся из файла', () => {
		const current = catalogProps();
		current.comment = 'из git';
		current.commands = [{ name: 'Печать', synonym: 'Печать', comment: '' }];
		(current.catalog as Record<string, unknown>).codeLength = '11';
		const tabs = buildCatalogEditTabs({ internalName: 'Номенклатура', formNames: [], commandNames: [] });

		const dto = applyEditedScalars(current, { synonym: 'Товары', catalog: { choiceMode: 'QUICK_CHOICE' } }, tabs);

		const cat = dto.catalog as Record<string, unknown>;
		assert.strictEqual(dto.synonym, 'Товары');
		assert.strictEqual(cat.choiceMode, 'QUICK_CHOICE');
		assert.strictEqual(dto.comment, 'из git', 'неправленое поле берётся из файла');
		assert.strictEqual(cat.codeLength, '11');
		assert.deepStrictEqual(dto.commands, current.commands, 'команда, добавленная после чтения, остаётся');
	});

	test('refList: владельцы редактируются в пределах кандидатов', () => {
		const raw = catalogProps();
		const tabs = buildCatalogEditTabs({
			internalName: 'Номенклатура',
			formNames: [],
			commandNames: [],
			catalogNames: ['Организации', 'Контрагенты', 'Номенклатура'],
			attributeNames: ['Артикул'],
		});
		const ownersField = tabs
			.find((tab) => tab.id === 'edit_owners')
			?.groups[0].fields.find((field) => field.path === 'catalog.owners');
		assert.ok(ownersField?.options?.some((option) => option.value === 'Catalog.Контрагенты'));
		assert.ok(
			!ownersField?.options?.some((option) => option.value === 'Catalog.Номенклатура'),
			'сам справочник не предлагается во владельцы'
		);

		const edited = catalogProps();
		(edited.catalog as Record<string, unknown>).owners = [
			'Catalog.Организации',
			'Catalog.Контрагенты',
			'Catalog.Чужой',
			'Catalog.Контрагенты',
		];
		(edited.catalog as Record<string, unknown>).inputByString = [
			'Catalog.Номенклатура.StandardAttribute.Code',
			'Catalog.Номенклатура.Attribute.Артикул',
		];
		const dto = applyEditedScalars(raw, edited, tabs);
		const cat = dto.catalog as Record<string, unknown>;
		assert.deepStrictEqual(
			cat.owners,
			['Catalog.Организации', 'Catalog.Контрагенты'],
			'неизвестные кандидаты и дубли отбрасываются'
		);
		assert.deepStrictEqual(cat.inputByString, [
			'Catalog.Номенклатура.StandardAttribute.Code',
			'Catalog.Номенклатура.Attribute.Артикул',
		]);

		const cleared = catalogProps();
		(cleared.catalog as Record<string, unknown>).owners = [];
		const dtoCleared = applyEditedScalars(raw, cleared, tabs);
		assert.deepStrictEqual((dtoCleared.catalog as Record<string, unknown>).owners, [], 'очистка владельцев допустима');
	});

	test('clearable: очистка основной формы пишется пустым значением', () => {
		const raw = catalogProps();
		(raw.catalog as Record<string, unknown>).defaultObjectForm = 'Catalog.Номенклатура.Form.ФормаЭлемента';
		const tabs = buildCatalogEditTabs({ internalName: 'Номенклатура', formNames: ['ФормаЭлемента'], commandNames: [] });
		const edited = catalogProps();
		(edited.catalog as Record<string, unknown>).defaultObjectForm = '';
		const dto = applyEditedScalars(raw, edited, tabs);
		assert.strictEqual((dto.catalog as Record<string, unknown>).defaultObjectForm, '', 'установленная форма очищается');

		const rawEmpty = catalogProps();
		const dtoEmpty = applyEditedScalars(rawEmpty, edited, tabs);
		assert.strictEqual(
			(dtoEmpty.catalog as Record<string, unknown>).defaultObjectForm,
			null,
			'незаданная форма остаётся незаданной'
		);
	});

	test('applyEditedScalars normalizes values', () => {
		const raw = catalogProps();
		const tabs = buildCatalogEditTabs({ internalName: 'Номенклатура', formNames: [], commandNames: [] });
		const edited = catalogProps();
		(edited.catalog as Record<string, unknown>).defaultObjectForm = '';
		(edited.catalog as Record<string, unknown>).codeLength = 'abc';
		(edited.catalog as Record<string, unknown>).choiceMode = 'НЕИЗВЕСТНО';

		const dto = applyEditedScalars(raw, edited, tabs);
		const cat = dto.catalog as Record<string, unknown>;
		assert.strictEqual(cat.defaultObjectForm, null, 'пустой выбор формы становится null');
		assert.strictEqual(cat.codeLength, '9', 'нечисловая длина кода игнорируется');
		assert.strictEqual(cat.choiceMode, 'BOTH_WAYS', 'неизвестное значение enum игнорируется');
	});

	test('catalog panel starts with editable tabs and drops replaced ones', () => {
		const structure = {
			kind: 'catalog',
			internalName: 'Номенклатура',
			forms: [{ name: 'ФормаСписка' }],
			commands: ['Команда1'],
		};
		const tabs = buildMetadataObjectPropertiesTabsForTest('Catalog', catalogProps(), structure);
		assert.strictEqual(tabs[0]?.id, 'edit_main');
		assert.strictEqual(tabs[0]?.render, 'edit');
		assert.ok(!tabs.some((tab) => tab.id === 'overview'), 'обзор замещается вкладкой «Основные»');
		assert.ok(!tabs.some((tab) => tab.id === 'section_forms'), 'список форм уходит на вкладку «Формы»');
		assert.ok(tabs.some((tab) => tab.id === 'edit_forms'));
		assert.ok(!tabs.some((tab) => tab.id === 'attributes'), 'реквизиты уходят на вкладку «Данные»');
		assert.ok(!tabs.some((tab) => tab.id === 'tabularSections'), 'табличные части уходят на вкладку «Данные»');
	});
});

suite('metadataObjectPropertiesPanel structure edits', () => {
	// Ленивая загрузка, чтобы не тянуть vscode-заглушки в чужие suite.
	const panel = require('../../features/metadata/metadataObjectPropertiesPanel');

	test('structOpsFromEdits: переименования, удаления, добавления в правильном порядке', () => {
		const edits = panel.parseStructureEdits({
			lists: [
				{
					kind: 'attributes',
					rows: [
						{ originalName: 'Старый', name: 'Новый', synonym: '', deleted: false },
						{ originalName: 'Лишний', name: 'Лишний', synonym: '', deleted: true },
						{ name: 'Добавленный', synonym: 'Синоним', deleted: false },
					],
				},
			],
			tabularSections: [
				{
					originalName: 'Товары',
					name: 'Позиции',
					synonym: '',
					deleted: false,
					attributes: [
						{ originalName: 'Кол', name: 'Количество', synonym: '', deleted: false },
						{ name: 'Цена', synonym: '', deleted: false },
					],
				},
			],
		});
		assert.ok(edits);
		assert.strictEqual(panel.validateStructureEdits(edits), null);
		const allOps = panel.structOpsFromEdits(edits, 'obj.xml', 'V2_20');
		const ops = allOps.map((op: { op: string }) => op.op);
		assert.deepStrictEqual(ops, [
			'cf-md-tabular-section-rename',
			'cf-md-attribute-rename',
			'cf-md-tabular-attribute-rename',
			'cf-md-attribute-delete',
			'cf-md-attribute-add',
			'cf-md-tabular-attribute-add',
		]);
		const renameTs = panel.structOpsFromEdits(edits, 'obj.xml', 'V2_20')[2];
		assert.strictEqual(renameTs.tabularSection, 'Позиции', 'вложенные операции идут по новому имени ТЧ');
	});

	test('порядок строится по файлу: чужие строки остаются, пропавшие выпадают', () => {
		const order = {
			read: ['А', 'Б', 'В', 'Г'],
			rows: [
				{ originalName: 'Г', name: 'Г' },
				{ originalName: 'А', name: 'А' },
				{ originalName: 'Б', name: 'Б2' },
				{ name: 'Новый' },
			],
		};
		// Вне панели удалили В и добавили Д; переименование и добавление панели уже в файле
		assert.deepStrictEqual(
			panel.mergeStructOrder(['А', 'Б2', 'Г', 'Д', 'Новый'], order),
			['Г', 'А', 'Б2', 'Новый', 'Д'],
			'переставленная и новая строки встают за соседа по панели, Д остаётся в файле'
		);
		assert.strictEqual(panel.mergeStructOrder(['Г', 'А', 'Б2', 'Новый'], order), null, 'файл уже в порядке панели');
		// Вне панели В подняли наверх, в панели поменяли местами А и Б
		assert.deepStrictEqual(
			panel.mergeStructOrder(['В', 'А', 'Б'], {
				read: ['А', 'Б', 'В'],
				rows: [
					{ originalName: 'Б', name: 'Б' },
					{ originalName: 'А', name: 'А' },
					{ originalName: 'В', name: 'В' },
				],
			}),
			['В', 'Б', 'А'],
			'чужая перестановка не откатывается'
		);
	});

	test('операции порядка только для переставленных списков', () => {
		const edits = panel.parseStructureEdits({
			lists: [
				{
					kind: 'attributes',
					rows: [],
					order: {
						read: ['А', 'Б'],
						rows: [
							{ originalName: 'Б', name: 'Б' },
							{ originalName: 'А', name: 'А' },
						],
					},
				},
				{
					kind: 'commands',
					rows: [{ originalName: 'Печать', name: 'Печать', synonym: 'Печать', deleted: false }],
				},
			],
			tabularSections: [
				{
					originalName: 'Товары',
					name: 'Товары',
					deleted: false,
					attributes: [],
					order: {
						read: ['Кол', 'Цена'],
						rows: [
							{ originalName: 'Цена', name: 'Цена' },
							{ originalName: 'Кол', name: 'Кол' },
						],
					},
				},
			],
		});
		const dto = {
			attributes: [{ name: 'А' }, { name: 'Б' }, { name: 'ИзДерева' }],
			commands: [{ name: 'Печать' }, { name: 'Отправить' }],
			tabularSections: [{ name: 'Товары', attributes: [{ name: 'Кол' }, { name: 'Цена' }] }],
		};
		const ops = panel.structReorderOps(edits, dto, 'obj.xml', 'V2_20');
		assert.deepStrictEqual(
			ops.map((op: { op: string; payloadJson: string }) => [op.op, JSON.parse(op.payloadJson)]),
			[
				['cf-md-attribute-reorder', ['Б', 'А', 'ИзДерева']],
				['cf-md-tabular-attribute-reorder', ['Цена', 'Кол']],
			]
		);
	});

	test('правка строки, которой в файле уже нет, отклоняется до записи', () => {
		const dto = {
			attributes: [{ name: 'Организация' }, { name: 'Ответственный' }],
			tabularSections: [{ name: 'Товары', attributes: [{ name: 'Кол' }] }],
		};
		const attributes = (...rows: Array<Record<string, unknown>>) =>
			panel.structConflict(panel.parseStructureEdits({ lists: [{ kind: 'attributes', rows }], tabularSections: [] }), dto);
		assert.strictEqual(
			attributes({ originalName: 'Ответственный', name: 'Ответственный', synonym: 'С', deleted: false }),
			null
		);
		assert.match(attributes({ originalName: 'Подразделение', name: 'Отдел', deleted: false }), /«Подразделение»/);
		assert.match(
			attributes({ name: 'организация', deleted: false }),
			/Имя «организация»/,
			'имя, добавленное вне панели, занято'
		);
		assert.strictEqual(
			attributes(
				{ originalName: 'Организация', name: 'Организация', deleted: true },
				{ name: 'Организация', deleted: false }
			),
			null,
			'имя освобождает удалённая в тех же правках строка'
		);
		const price = { originalName: 'Цена', name: 'Цена', synonym: 'Ц', deleted: false };
		const tabular = panel.parseStructureEdits({
			lists: [],
			tabularSections: [{ originalName: 'Товары', name: 'Товары', deleted: false, attributes: [price] }],
		});
		assert.match(panel.structConflict(tabular, dto), /«Товары\.Цена»/);
	});

	test('validateStructureEdits ловит дубли и мусорные имена', () => {
		const bad = panel.parseStructureEdits({
			lists: [{ kind: 'attributes', rows: [{ name: '1Плохое', synonym: '', deleted: false }] }],
			tabularSections: [],
		});
		assert.ok(panel.validateStructureEdits(bad));
		const dup = panel.parseStructureEdits({
			lists: [
				{
					kind: 'attributes',
					rows: [
						{ originalName: 'А', name: 'Имя', synonym: '', deleted: false },
						{ originalName: 'Б', name: 'имя', synonym: '', deleted: false },
					],
				},
			],
			tabularSections: [],
		});
		assert.ok(panel.validateStructureEdits(dup));
	});

	test('правка типа попадает в свой реквизит, в том числе при добавлении и совпадении имён', () => {
		const dto = JSON.parse(readFileSync(fixturePath('metadata', 'catalog-tabular-synonyms.json'), 'utf8'));
		const [section] = dto.tabularSections;
		const [{ name }] = dto.attributes;
		const number = { types: ['xs:decimal'], numberQualifiers: { digits: '12', fractionDigits: '2', allowedSign: 'ANY' } };
		const composite = { types: ['xs:boolean', 'cfg:CatalogRef.Валюты'] };
		const edits = panel.parseStructureEdits({
			lists: [{ kind: 'attributes', rows: [{ name, type: number }] }],
			tabularSections: [{ name: section.name, attributes: [
				{ originalName: name, name, type: { ...composite, numberQualifiers: number.numberQualifiers } },
				{ name: section.attributes[0].name }, { name: 'Удалённый', deleted: true, type: number },
			] }],
		});
		assert.deepStrictEqual(panel.structureSynonymPatch(edits), {
			synonyms: [],
			children: [
				{ kind: 'attributes', name, fields: { type: number } },
				{ kind: 'attributes', name, tabularSection: section.name, fields: { type: composite } },
			],
		});
		assert.throws(() => panel.parseStructureEdits({
			lists: [{ kind: 'attributes', rows: [{ name, type: { types: [] } }] }],
		}));
	});

	test('синоним реквизита табличной части записывается только в выбранную часть', () => {
		const dto = JSON.parse(readFileSync(fixturePath('metadata', 'catalog-tabular-synonyms.json'), 'utf8'));
		const [section] = dto.tabularSections;
		const [{ name }] = dto.attributes;
		assert.strictEqual(section.attributes.at(-1).name, name);
		const row = { originalName: name, name, synonym: 'Артикул для проверки' };
		const edits = panel.parseStructureEdits({
			tabularSections: [{ originalName: section.name, name: section.name, attributes: [row] }],
		});
		assert.deepStrictEqual(panel.structureSynonymPatch(edits), {
			synonyms: [],
			children: [{ kind: 'attributes', tabularSection: 'Представления', name: 'Артикул', fields: { synonym: row.synonym } }],
		});
	});

	test('applySynonymEdits переносит синонимы по финальным именам', () => {
		const dto: Record<string, unknown> = {
			attributes: [
				{ name: 'Новый', synonym: 'старый синоним', comment: 'к' },
				{ name: 'Другой', synonym: 'х', comment: '' },
			],
			tabularSections: [{ name: 'Позиции', synonym: '', comment: '' }],
		};
		const edits = panel.parseStructureEdits({
			lists: [
				{ kind: 'attributes', rows: [{ originalName: 'Старый', name: 'Новый', synonym: 'Свежий', deleted: false }] },
			],
			tabularSections: [{ originalName: 'Товары', name: 'Позиции', synonym: 'Позиции заказа', deleted: false, attributes: [] }],
		});
		panel.applySynonymEdits(dto, edits);
		const attrs = dto.attributes as Array<Record<string, unknown>>;
		assert.strictEqual(attrs[0].synonym, 'Свежий');
		assert.strictEqual(attrs[0].comment, 'к', 'комментарий сохраняется');
		assert.strictEqual(attrs[1].synonym, 'х', 'нетронутые не меняются');
		assert.strictEqual((dto.tabularSections as Array<Record<string, unknown>>)[0].synonym, 'Позиции заказа');
	});

	test('applySynonymEdits не трогает синонимы, которые в панели не правили', () => {
		const dto: Record<string, unknown> = {
			attributes: [
				{ name: 'Организация', synonym: 'Организация из палитры' },
				{ name: 'Ответственный', synonym: 'Ответственный' },
			],
			tabularSections: [{ name: 'Товары', synonym: 'Товары' }],
		};
		const edits = panel.parseStructureEdits({
			lists: [
				{
					kind: 'attributes',
					rows: [
						{ originalName: 'Организация', name: 'Организация', deleted: false },
						{ originalName: 'Ответственный', name: 'Ответственный', synonym: 'Автор', deleted: false },
					],
				},
			],
			tabularSections: [{ originalName: 'Товары', name: 'Товары', deleted: false, attributes: [] }],
		});
		panel.applySynonymEdits(dto, edits);
		const attrs = dto.attributes as Array<{ synonym: string }>;
		assert.strictEqual(attrs[0].synonym, 'Организация из палитры', 'синоним из файла остаётся');
		assert.strictEqual(attrs[1].synonym, 'Автор');
		assert.strictEqual((dto.tabularSections as Array<{ synonym: string }>)[0].synonym, 'Товары');
	});
});

suite('metadataObjectEditSpec: документ', () => {
	const { buildDocumentEditTabs } = require('../../features/metadata/metadataObjectEditSpec');

	function documentProps(): Record<string, unknown> {
		return {
			kind: 'document',
			internalName: 'ЗаказПокупателя',
			synonym: 'Заказ покупателя',
			comment: '',
			attributes: [{ name: 'Контрагент', synonym: 'Контрагент', comment: '' }],
			tabularSections: [],
			document: {
				posting: 'ALLOW',
				numberType: 'STRING',
				numberLength: '11',
				registerRecords: ['AccumulationRegister.Остатки'],
				autonumbering: true,
				checkUnique: true,
			},
		};
	}

	test('вкладки документа в раскладке EDT', () => {
		const tabs = buildDocumentEditTabs({
			internalName: 'ЗаказПокупателя',
			formNames: ['ФормаДокумента'],
			commandNames: [],
			numeratorNames: ['ОбщийНумератор'],
			registerOptions: [{ value: 'AccumulationRegister.Остатки', label: 'Остатки', hint: 'Регистр накопления' }],
		});
		assert.deepStrictEqual(
			tabs.map((tab: { title: string }) => tab.title),
			['Основные', 'Данные', 'Движения', 'Формы', 'Команды', 'Ввод на основании']
		);
		const movements = tabs.find((tab: { id: string }) => tab.id === 'edit_movements');
		const rr = movements?.groups
			.flatMap((g: { fields: unknown[] }) => g.fields)
			.find((f: { path: string }) => f.path === 'document.registerRecords');
		assert.strictEqual(rr?.control, 'refList');
		assert.ok(rr?.options?.some((o: { value: string }) => o.value === 'AccumulationRegister.Остатки'));
		const numerator = tabs
			.flatMap((tab: { groups: Array<{ fields: unknown[] }> }) => tab.groups)
			.flatMap((g: { fields: Array<{ path: string }> }) => g.fields)
			.find((f: { path: string }) => f.path === 'document.numerator');
		assert.ok(numerator?.options?.some((o: { value: string }) => o.value === 'DocumentNumerator.ОбщийНумератор'));
	});

	test('панель документа начинается с редактируемых вкладок', () => {
		const structure = { kind: 'document', internalName: 'ЗаказПокупателя', forms: [{ name: 'ФормаДокумента' }], commands: [] };
		const tabs = buildMetadataObjectPropertiesTabsForTest('Document', documentProps(), structure);
		assert.strictEqual(tabs[0]?.id, 'edit_main');
		assert.strictEqual(tabs[0]?.render, 'edit');
		assert.ok(!tabs.some((tab) => tab.id === 'overview'));
	});
});

suite('metadataObjectEditSpec: перечисление, константа, общий модуль', () => {
	const {
		buildCommonModuleEditTabs,
		buildConstantEditTabs,
		buildEnumEditTabs,
	} = require('../../features/metadata/metadataObjectEditSpec');

	function titles(tabs: Array<{ title: string }>): string[] {
		return tabs.map((tab) => tab.title);
	}

	function fieldByPath(tabs: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>, path: string) {
		return tabs
			.flatMap((tab) => tab.groups)
			.flatMap((group) => group.fields)
			.find((field) => field.path === path);
	}

	test('вкладки перечисления в раскладке EDT', () => {
		const tabs = buildEnumEditTabs({
			internalName: 'СтатусыЗаказов',
			formNames: ['ФормаСписка'],
			commandNames: ['Открыть'],
		});
		assert.deepStrictEqual(titles(tabs), ['Основные', 'Данные', 'Формы', 'Команды']);
		const choiceMode = fieldByPath(tabs, 'enumeration.choiceMode');
		assert.strictEqual(choiceMode?.control, 'select');
		const listForm = fieldByPath(tabs, 'enumeration.defaultListForm');
		assert.strictEqual(listForm?.clearable, true, 'основную форму можно очистить');
		assert.ok(
			(listForm?.options as Array<{ value: string }>).some(
				(option) => option.value === 'Enum.СтатусыЗаказов.Form.ФормаСписка'
			)
		);
	});

	test('вкладки константы: есть тип значения и режим пароля', () => {
		const tabs = buildConstantEditTabs({ internalName: 'ВалютаУчета', formNames: [], commandNames: [] });
		assert.deepStrictEqual(titles(tabs), ['Основные', 'Формы', 'Команды']);
		assert.ok(fieldByPath(tabs, 'constant.passwordMode'), 'режим пароля есть');
		assert.strictEqual(fieldByPath(tabs, 'constant.type')?.control, 'type', 'тип значения правится контролом типа');
		const updateHistory = fieldByPath(tabs, 'constant.updateDataHistoryImmediatelyAfterWrite');
		assert.deepStrictEqual(updateHistory?.enabledWhen, [{ path: 'constant.dataHistory', equals: 'USE' }]);
	});

	test('вкладка общего модуля: флаги контекста', () => {
		const tabs = buildCommonModuleEditTabs();
		assert.deepStrictEqual(titles(tabs), ['Основные']);
		assert.strictEqual(fieldByPath(tabs, 'commonModule.serverCall')?.control, 'check');
		assert.strictEqual(fieldByPath(tabs, 'commonModule.returnValuesReuse')?.control, 'select');
	});

	function commonModuleProps(): Record<string, unknown> {
		return {
			kind: 'commonModule',
			internalName: 'ОбщегоНазначения',
			synonym: 'Общего назначения',
			comment: '',
			attributes: [],
			tabularSections: [],
			commonModule: {
				objectBelonging: 'NATIVE',
				global: false,
				server: true,
				serverCall: false,
				privileged: false,
				returnValuesReuse: 'DONT_USE',
			},
		};
	}

	test('клиент меняет только поддерживаемый флаг, остальные свойства модуля сохраняются', () => {
		for (const unified of [false, true]) {
			const tabs = buildCommonModuleEditTabs(unified);
			const original = commonModuleProps();
			const old = { ...original.commonModule as object, client: false, clientOrdinaryApplication: true, clientManagedApplication: false };
			const changes = { client: true, clientManagedApplication: true };
			const edited = applyEditedScalars({ ...original, commonModule: old }, { commonModule: changes }, tabs);
			assert.deepStrictEqual(edited.commonModule, { ...old, client: unified, clientManagedApplication: !unified });
		}
	});

	test('у общего модуля сохраняются только поля из спеки', () => {
		const tabs = buildCommonModuleEditTabs();
		const edited = commonModuleProps();
		const editedModule = edited.commonModule as Record<string, unknown>;
		editedModule.serverCall = true;
		editedModule.returnValuesReuse = 'DURING_SESSION';
		editedModule.global = 'да';
		edited.internalName = 'Взлом';

		const dto = applyEditedScalars(commonModuleProps(), edited, tabs);

		const commonModule = dto.commonModule as Record<string, unknown>;
		assert.strictEqual(commonModule.serverCall, true);
		assert.strictEqual(commonModule.returnValuesReuse, 'DURING_SESSION');
		assert.strictEqual(commonModule.global, false, 'нелогическое значение флага игнорируется');
		assert.strictEqual(dto.internalName, 'ОбщегоНазначения', 'имя не редактируется из панели');
	});

	test('read-only вкладка значений уступает место редактируемой «Данные»', () => {
		const props = {
			kind: 'enum',
			internalName: 'ВариантыВажностиЗадачи',
			synonym: 'Варианты важности задачи',
			comment: '',
			attributes: [],
			tabularSections: [],
			enumValues: [
				{ name: 'Высокая', synonym: 'Высокая', comment: '' },
				{ name: 'Низкая', synonym: 'Низкая', comment: '' },
			],
			enumeration: { objectBelonging: 'NATIVE', choiceMode: 'BOTH_WAYS' },
		};
		const structure = {
			kind: 'enum',
			internalName: 'ВариантыВажностиЗадачи',
			forms: [],
			commands: [],
			values: ['Высокая', 'Низкая'],
		};
		const tabs = buildMetadataObjectPropertiesTabsForTest('Enum', props, structure);
		assert.ok(
			!tabs.some((tab) => tab.id === 'section_values'),
			'старый список значений не должен дублировать вкладку «Данные»'
		);
		assert.ok(
			!tabs.some((tab) => tab.title === 'Значения'),
			'вкладки «Значения» в перечислении больше нет'
		);
		assert.ok(tabs.some((tab) => tab.id === 'edit_data' && tab.render === 'edit'));
	});

	test('панель перечисления начинается с редактируемых вкладок', () => {
		const props = {
			kind: 'enum',
			internalName: 'СтатусыЗаказов',
			synonym: 'Статусы заказов',
			comment: '',
			attributes: [],
			tabularSections: [],
			enumeration: { choiceMode: 'BOTH_WAYS', quickChoice: true, objectBelonging: 'NATIVE' },
		};
		const structure = { kind: 'enum', internalName: 'СтатусыЗаказов', forms: [{ name: 'ФормаСписка' }], commands: [] };
		const tabs = buildMetadataObjectPropertiesTabsForTest('Enum', props, structure);
		assert.strictEqual(tabs[0]?.id, 'edit_main');
		assert.strictEqual(tabs[0]?.render, 'edit');
	});

	test('заимствованное перечисление правится в рамках класса расширения', () => {
		const props = {
			kind: 'enum',
			internalName: 'СтатусыЗаказов',
			synonym: 'Статусы заказов',
			comment: '',
			objectBelonging: 'Adopted',
			propertyStates: { synonym: 'Extended' },
			extendable: ['synonym', 'defaultListForm', 'defaultChoiceForm', 'managerModule'],
			attributes: [],
			tabularSections: [],
			enumeration: { objectBelonging: 'ADOPTED' },
		};
		const model = buildMetadataObjectPropertiesEditableForTest('Enum', props, {
			kind: 'enum',
			forms: [],
			commands: [],
		});
		assert.notStrictEqual(model?.readonly, true);
		const fields = (model?.tabs ?? []).flatMap((tab) => tab.groups.flatMap((group) => [...group.fields]));
		assert.ok(fields.length > 0, 'форма строится');
		const synonym = fields.find((field) => field.path === 'synonym');
		assert.notStrictEqual(synonym?.readonly, true);
		assert.strictEqual(synonym?.state?.label, 'изменено');
		assert.notStrictEqual(fields.find((field) => field.path === 'comment')?.readonly, true);
		const others = fields.filter(
			(field) => !['synonym', 'comment', 'enumeration.defaultListForm', 'enumeration.defaultChoiceForm', 'manager'].includes(field.path)
		);
		assert.ok(others.length > 0, 'есть свойства вне класса расширения');
		assert.ok(
			others.every((field) => field.readonly === true),
			'свойства вне класса расширения только для чтения'
		);
	});
});

suite('metadataObjectEditSpec: значения перечисления', () => {
	const panel = require('../../features/metadata/metadataObjectPropertiesPanel');

	function enumEdits(rows: Array<Record<string, unknown>>) {
		return panel.parseStructureEdits({ lists: [{ kind: 'enumValues', rows }], tabularSections: [] });
	}

	test('правки значений дают операции значений перечисления', () => {
		const edits = enumEdits([
			{ originalName: 'Закрыт', name: 'Закрыт', synonym: 'Закрыт', deleted: true },
			{ originalName: 'Согласован', name: 'Утвержден', synonym: 'Утвержден', deleted: false },
			{ name: 'НаСогласовании', synonym: 'На согласовании', deleted: false },
		]);
		const ops = panel.structOpsFromEdits(edits, 'C:/cf/Enums/Статусы.xml', 'V2_20');
		assert.deepStrictEqual(
			ops.map((op: { op: string }) => op.op),
			['cf-md-enum-value-rename', 'cf-md-enum-value-delete', 'cf-md-enum-value-add'],
			'сначала переименования, потом удаления и добавления'
		);
	});

	test('синонимы значений пишутся в enumValues, а не в реквизиты', () => {
		const edits = enumEdits([{ originalName: 'Закрыт', name: 'Закрыт', synonym: 'Закрыт совсем', deleted: false }]);
		const dto: Record<string, unknown> = {
			kind: 'enum',
			internalName: 'Статусы',
			attributes: [{ name: 'Закрыт', synonym: 'Реквизит', comment: '' }],
			enumValues: [{ name: 'Закрыт', synonym: 'Закрыт', comment: '' }],
		};
		panel.applySynonymEdits(dto, edits);
		assert.strictEqual((dto.enumValues as Array<Record<string, unknown>>)[0].synonym, 'Закрыт совсем');
		assert.strictEqual(
			(dto.attributes as Array<Record<string, unknown>>)[0].synonym,
			'Реквизит',
			'реквизиты не трогаем'
		);
	});

	test('у перечисления список структуры — значения, без табличных частей', () => {
		const props = {
			kind: 'enum',
			internalName: 'Статусы',
			synonym: 'Статусы',
			comment: '',
			attributes: [],
			tabularSections: [],
			enumValues: [{ name: 'Закрыт', synonym: 'Закрыт', comment: '' }],
			enumeration: { objectBelonging: 'NATIVE', choiceMode: 'BOTH_WAYS' },
		};
		const lists = panel.buildStructureListsForTest(props, { kind: 'enum', forms: [], commands: [] });
		assert.deepStrictEqual(
			lists.lists
				.filter((list: { tab: string }) => list.tab === 'edit_data')
				.map((list: { title: string; editable: boolean }) => [list.title, list.editable]),
			[['Значения', true]]
		);
		assert.strictEqual(lists.supportsTabularSections, false);
		assert.deepStrictEqual(
			lists.lists[0].rows.map((row: { name: string }) => row.name),
			['Закрыт']
		);
	});

	test('у регистра состав — измерения, ресурсы и реквизиты, без табличных частей', () => {
		const props = {
			kind: 'informationRegister',
			internalName: 'ГрафикиРаботы',
			synonym: 'Графики работы',
			comment: '',
			attributes: [],
			tabularSections: [],
			register: { objectBelonging: 'NATIVE' },
		};
		const structure = {
			kind: 'informationRegister',
			internalName: 'ГрафикиРаботы',
			forms: [],
			commands: [],
			dimensions: ['Дата'],
			resources: ['Значение'],
			attributes: [],
		};
		const lists = panel.buildStructureListsForTest(props, structure);
		assert.deepStrictEqual(
			lists.lists.map((list: { title: string; editable: boolean }) => [list.title, list.editable]),
			[
				['Измерения', true],
				['Ресурсы', true],
				['Реквизиты', true],
				['Команды', true],
			],
			'состав регистра правится, как реквизиты справочника'
		);
		assert.strictEqual(lists.supportsTabularSections, false, 'табличных частей у регистров нет');
		assert.deepStrictEqual(
			lists.lists[0].rows.map((row: { name: string }) => row.name),
			['Дата']
		);
	});

	test('у регистра нет отдельных вкладок измерений и ресурсов', () => {
		const props = {
			kind: 'informationRegister',
			internalName: 'ГрафикиРаботы',
			synonym: 'Графики работы',
			comment: '',
			attributes: [],
			tabularSections: [],
			register: { objectBelonging: 'NATIVE' },
		};
		const structure = {
			kind: 'informationRegister',
			forms: [],
			commands: [],
			dimensions: ['Дата'],
			resources: ['Значение'],
		};
		const tabs = buildMetadataObjectPropertiesTabsForTest('InformationRegister', props, structure);
		assert.ok(
			!tabs.some((tab) => tab.id === 'section_dimensions' || tab.id === 'section_resources'),
			'измерения и ресурсы живут на вкладке «Данные»'
		);
		assert.ok(tabs.some((tab) => tab.id === 'edit_data'));
	});
});

suite('metadataObjectEditSpec: тип значения константы', () => {
	const { buildConstantEditTabs } = require('../../features/metadata/metadataObjectEditSpec');

	function constantProps(type: Record<string, unknown>): Record<string, unknown> {
		return {
			kind: 'constant',
			internalName: 'ВалютаУчета',
			synonym: 'Валюта учёта',
			comment: '',
			attributes: [],
			tabularSections: [],
			constant: { objectBelonging: 'NATIVE', type, passwordMode: false },
		};
	}

	const tabs = () => buildConstantEditTabs({ internalName: 'ВалютаУчета', formNames: [], commandNames: [] });

	function editType(raw: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
		const edited = constantProps(next);
		const dto = applyEditedScalars(constantProps(raw), edited, tabs());
		return (dto.constant as Record<string, unknown>).type as Record<string, unknown>;
	}

	test('в спеке есть поле типа', () => {
		const field = tabs()
			.flatMap((tab: { groups: Array<{ fields: Array<Record<string, unknown>> }> }) => tab.groups)
			.flatMap((group: { fields: Array<Record<string, unknown>> }) => group.fields)
			.find((f: { path: string }) => f.path === 'constant.type');
		assert.strictEqual(field?.control, 'type');
	});

	test('примитивный тип с квалификаторами сохраняется', () => {
		const type = editType(
			{ types: ['xs:boolean'] },
			{ types: ['xs:string'], stringQualifiers: { length: '25', allowedLength: 'VARIABLE' } }
		);
		assert.deepStrictEqual(type, { types: ['xs:string'], stringQualifiers: { length: '25', allowedLength: 'VARIABLE' } });
	});

	test('квалификаторы чужого типа не пишутся', () => {
		const type = editType(
			{ types: ['xs:string'], stringQualifiers: { length: '25', allowedLength: 'VARIABLE' } },
			{ types: ['xs:boolean'], stringQualifiers: { length: '25', allowedLength: 'VARIABLE' } }
		);
		assert.deepStrictEqual(type, { types: ['xs:boolean'] }, 'у булева квалификаторов нет');
	});

	test('некорректные квалификаторы игнорируются вместе с правкой', () => {
		const raw = { types: ['xs:string'], stringQualifiers: { length: '25', allowedLength: 'VARIABLE' } };
		const type = editType(raw, { types: ['xs:string'], stringQualifiers: { length: 'abc', allowedLength: 'VARIABLE' } });
		assert.deepStrictEqual(type, raw, 'нечисловая длина откатывает поле к прочитанному');
	});

	test('ссылочный тип меняется на примитивный и обратно', () => {
		const ref = { types: ['cfg:CatalogRef.Валюты'] };
		assert.deepStrictEqual(
			editType(ref, { types: ['xs:string'], stringQualifiers: { length: '10', allowedLength: 'VARIABLE' } }),
			{ types: ['xs:string'], stringQualifiers: { length: '10', allowedLength: 'VARIABLE' } }
		);
		assert.deepStrictEqual(editType({ types: ['xs:boolean'] }, ref), ref, 'ссылочный тип записывается как есть');
	});

	test('определяемый тип можно сохранить отдельно, дополнить и заменить примитивным', () => {
		const set = { types: [], typeSets: ['cfg:DefinedType.БизнесПроцесс'] };
		const composite = { ...set, types: ['xs:boolean'] };
		assert.deepStrictEqual(editType({ types: ['xs:boolean'] }, set), set);
		assert.deepStrictEqual(editType(set, composite), composite);
		assert.deepStrictEqual(editType(composite, { types: ['xs:boolean'], typeSets: [] }), { types: ['xs:boolean'] });
	});

	test('составной тип собирается из списка типов', () => {
		const type = editType(
			{ types: ['xs:string'], stringQualifiers: { length: '10', allowedLength: 'VARIABLE' } },
			{
				types: ['xs:string', 'cfg:CatalogRef.Валюты'],
				stringQualifiers: { length: '25', allowedLength: 'VARIABLE' },
			}
		);
		assert.deepStrictEqual(type, {
			types: ['xs:string', 'cfg:CatalogRef.Валюты'],
			stringQualifiers: { length: '25', allowedLength: 'VARIABLE' },
		});
	});

	test('квалификаторы держатся своих примитивов', () => {
		const type = editType(
			{ types: ['xs:string'], stringQualifiers: { length: '10', allowedLength: 'VARIABLE' } },
			{
				types: ['cfg:CatalogRef.Валюты', 'xs:decimal'],
				stringQualifiers: { length: '10', allowedLength: 'VARIABLE' },
				numberQualifiers: { digits: '15', fractionDigits: '2', allowedSign: 'ANY' },
			}
		);
		assert.deepStrictEqual(type, {
			types: ['cfg:CatalogRef.Валюты', 'xs:decimal'],
			numberQualifiers: { digits: '15', fractionDigits: '2', allowedSign: 'ANY' },
		}, 'строковые квалификаторы ушли вместе со строкой');
	});

	test('без типов правка не принимается', () => {
		const raw = { types: ['xs:string'], stringQualifiers: { length: '10', allowedLength: 'VARIABLE' } };
		assert.deepStrictEqual(editType(raw, { types: [] }), raw, 'реквизит без типа платформа не примет');
	});
});

suite('metadataObjectEditSpec: кандидаты типов', () => {
	const { applyTypeOptions, buildConstantEditTabs } = require('../../features/metadata/metadataObjectEditSpec');

	const tabs = () => buildConstantEditTabs({ internalName: 'ВалютаУчета', formNames: [], commandNames: [] });

	function typeField(list: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>) {
		return list
			.flatMap((tab) => tab.groups)
			.flatMap((group) => group.fields)
			.find((field) => (field as { path: string }).path === 'constant.type') as
			| { options?: Array<{ value: string; label: string; hint?: string }> }
			| undefined;
	}

	test('ссылочные типы конфигурации становятся кандидатами рядом с примитивами', () => {
		const withOptions = applyTypeOptions(
			tabs(),
			{ Catalog: ['cfg:CatalogRef.Валюты'], Document: ['cfg:DocumentRef.Заказ'] },
			{ Catalog: 'Справочник', Document: 'Документ' }
		);
		const options = typeField(withOptions)?.options ?? [];
		assert.ok(options.some((option) => option.value === 'xs:string' && option.label === 'Строка'));
		const currency = options.find((option) => option.value === 'cfg:CatalogRef.Валюты');
		assert.strictEqual(currency?.label, 'Валюты', 'вид объекта уже подписан группой');
		assert.strictEqual(currency?.hint, 'Справочник', 'вид объекта подписан словарём библиотеки');
	});

	test('без ссылочных типов спека остаётся прежней', () => {
		assert.strictEqual(typeField(applyTypeOptions(tabs(), {}))?.options, undefined);
	});
});

suite('metadataObjectEditSpec: регистры', () => {
	const { buildRegisterEditTabs } = require('../../features/metadata/metadataObjectEditSpec');

	function fields(tabs: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>) {
		return tabs.flatMap((tab) => tab.groups).flatMap((group) => group.fields);
	}

	function fieldByPath(tabs: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>, path: string) {
		return fields(tabs).find((field) => field.path === path);
	}

	const infoTabs = () =>
		buildRegisterEditTabs({ internalName: 'ГрафикиРаботы', formNames: ['ФормаСписка'], commandNames: [], information: true });
	const accumTabs = () =>
		buildRegisterEditTabs({ internalName: 'Остатки', formNames: [], commandNames: [], information: false });

	test('у регистра сведений своя периодичность и режим записи', () => {
		const tabs = infoTabs();
		assert.deepStrictEqual(
			tabs.map((tab: { title: string }) => tab.title),
			['Основные', 'Данные', 'Формы', 'Команды']
		);
		assert.strictEqual(fieldByPath(tabs, 'register.informationRegisterPeriodicity')?.control, 'select');
		assert.strictEqual(fieldByPath(tabs, 'register.writeMode')?.control, 'select');
		assert.ok(fieldByPath(tabs, 'register.recordPresentation'), 'представление записи есть');
		assert.ok(
			(fieldByPath(tabs, 'register.defaultRecordForm')?.options as Array<{ value: string }>).some(
				(option) => option.value === 'InformationRegister.ГрафикиРаботы.Form.ФормаСписка'
			)
		);
		assert.strictEqual(fieldByPath(tabs, 'register.registerType'), undefined, 'вида регистра у сведений нет');
	});

	test('у регистра накопления вид регистра вместо периодичности', () => {
		const tabs = accumTabs();
		assert.strictEqual(fieldByPath(tabs, 'register.registerType')?.control, 'select');
		assert.ok(fieldByPath(tabs, 'register.enableTotalsSplitting'), 'разделение итогов есть');
		assert.strictEqual(
			fieldByPath(tabs, 'register.informationRegisterPeriodicity'),
			undefined,
			'периодичности у накопления нет'
		);
		assert.strictEqual(fieldByPath(tabs, 'register.recordPresentation'), undefined);
		assert.strictEqual(fieldByPath(tabs, 'register.defaultRecordForm'), undefined, 'формы записи у накопления нет');
	});

	test('панель регистра сведений начинается с редактируемых вкладок', () => {
		const props = {
			kind: 'informationRegister',
			internalName: 'ГрафикиРаботы',
			synonym: 'Графики работы',
			comment: '',
			attributes: [],
			tabularSections: [],
			register: { objectBelonging: 'NATIVE', writeMode: 'INDEPENDENT', informationRegisterPeriodicity: 'DAY' },
		};
		const structure = { kind: 'informationRegister', internalName: 'ГрафикиРаботы', forms: [], commands: [] };
		const tabs = buildMetadataObjectPropertiesTabsForTest('InformationRegister', props, structure);
		assert.strictEqual(tabs[0]?.id, 'edit_main');
		assert.strictEqual(tabs[0]?.render, 'edit');
	});

	test('заимствованный регистр правится, а его состав только смотрят', () => {
		const props = {
			kind: 'accumulationRegister',
			internalName: 'Остатки',
			synonym: 'Остатки',
			comment: '',
			objectBelonging: 'Adopted',
			extendable: ['synonym'],
			attributes: [],
			tabularSections: [],
			register: { objectBelonging: 'ADOPTED' },
		};
		const model = buildMetadataObjectPropertiesEditableForTest('AccumulationRegister', props, {
			kind: 'accumulationRegister',
			forms: [],
			commands: [],
		});
		assert.notStrictEqual(model?.readonly, true);
		const lists = buildStructureListsForTest(props, { kind: 'accumulationRegister' });
		assert.ok(
			lists.lists.every((list: { editable: boolean }) => list.editable === false),
			'состав заимствованного смотрят, но не правят'
		);
	});
});

suite('metadataObjectEditSpec: состав регистра', () => {
	const panel = require('../../features/metadata/metadataObjectPropertiesPanel');

	test('правки измерений и ресурсов дают свои операции', () => {
		const edits = panel.parseStructureEdits({
			lists: [
				{
					kind: 'dimensions',
					rows: [
						{ originalName: 'Дата', name: 'ДатаГрафика', synonym: 'Дата графика', deleted: false },
						{ name: 'Склад', synonym: 'Склад', deleted: false },
					],
				},
				{ kind: 'resources', rows: [{ originalName: 'Значение', name: 'Значение', synonym: '', deleted: true }] },
				{ kind: 'attributes', rows: [{ name: 'Комментарий', synonym: 'Комментарий', deleted: false }] },
			],
			tabularSections: [],
		});
		const ops = panel.structOpsFromEdits(edits, 'C:/cf/InformationRegisters/Графики.xml', 'V2_20');
		assert.deepStrictEqual(
			ops.map((op: { op: string }) => op.op),
			['cf-md-dimension-rename', 'cf-md-resource-delete', 'cf-md-dimension-add', 'cf-md-attribute-add'],
			'у каждого списка свои операции, порядок общий: переименования, удаления, добавления'
		);
	});

	test('синонимы состава пишутся каждый в своё поле DTO', () => {
		const edits = panel.parseStructureEdits({
			lists: [
				{ kind: 'dimensions', rows: [{ originalName: 'Дата', name: 'Дата', synonym: 'Дата графика', deleted: false }] },
				{ kind: 'resources', rows: [{ originalName: 'Значение', name: 'Значение', synonym: 'Часы', deleted: false }] },
			],
			tabularSections: [],
		});
		const dto: Record<string, unknown> = {
			kind: 'informationRegister',
			dimensions: [{ name: 'Дата', synonym: 'Дата', comment: '' }],
			resources: [{ name: 'Значение', synonym: 'Значение', comment: '' }],
			attributes: [{ name: 'Дата', synonym: 'Реквизит', comment: '' }],
		};
		panel.applySynonymEdits(dto, edits);
		assert.strictEqual((dto.dimensions as Array<Record<string, unknown>>)[0].synonym, 'Дата графика');
		assert.strictEqual((dto.resources as Array<Record<string, unknown>>)[0].synonym, 'Часы');
		assert.strictEqual(
			(dto.attributes as Array<Record<string, unknown>>)[0].synonym,
			'Реквизит',
			'реквизит с тем же именем не задет'
		);
	});
});

suite('metadataObjectEditSpec: отчёты и обработки', () => {
	const { buildReportEditTabs, applyEditedScalars } = require('../../features/metadata/metadataObjectEditSpec');

	function fields(tabs: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>) {
		return tabs.flatMap((tab) => tab.groups).flatMap((group) => group.fields);
	}

	function fieldByPath(tabs: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>, path: string) {
		return fields(tabs).find((field) => field.path === path);
	}

	const reportTabs = () =>
		buildReportEditTabs({
			internalName: 'ДинамикаПродаж',
			formNames: ['ФормаОтчета'],
			commandNames: [],
			report: true,
			templateNames: ['ОсновнаяСхемаКомпоновкиДанных'],
			settingsStorageNames: ['ХранилищеВариантовОтчетов'],
		});

	const processorTabs = () =>
		buildReportEditTabs({
			internalName: 'ЗагрузкаДанных',
			formNames: ['Форма'],
			commandNames: [],
			report: false,
		});

	test('у отчёта есть схема компоновки, формы вариантов и хранилища', () => {
		const tabs = reportTabs();
		assert.deepStrictEqual(
			tabs.map((tab: { title: string }) => tab.title),
			['Основные', 'Формы', 'Команды', 'Модули']
		);
		const schema = fieldByPath(tabs, 'report.mainDataCompositionSchema');
		assert.strictEqual(schema?.control, 'select');
		assert.ok(
			(schema?.options as Array<{ value: string }>).some(
				(option) => option.value === 'Report.ДинамикаПродаж.Template.ОсновнаяСхемаКомпоновкиДанных'
			),
			'макет объекта предлагается как схема компоновки'
		);
		assert.ok(
			(fieldByPath(tabs, 'report.variantsStorage')?.options as Array<{ value: string }>).some(
				(option) => option.value === 'SettingsStorage.ХранилищеВариантовОтчетов'
			)
		);
		assert.ok(fieldByPath(tabs, 'report.defaultVariantForm'), 'форма варианта есть');
	});

	test('у обработки полей отчёта нет, а общие свойства те же', () => {
		const tabs = processorTabs();
		assert.strictEqual(fieldByPath(tabs, 'report.mainDataCompositionSchema'), undefined);
		assert.strictEqual(fieldByPath(tabs, 'report.variantsStorage'), undefined);
		assert.strictEqual(fieldByPath(tabs, 'report.defaultVariantForm'), undefined);
		assert.strictEqual(fieldByPath(tabs, 'report.includeHelpInContents')?.control, 'check');
		assert.ok(
			(fieldByPath(tabs, 'report.defaultForm')?.options as Array<{ value: string }>).some(
				(option) => option.value === 'DataProcessor.ЗагрузкаДанных.Form.Форма'
			),
			'форма адресуется как обработка, а не как отчёт'
		);
	});

	test('сохранение переносит только объявленные спекой поля', () => {
		const raw = {
			kind: 'report',
			internalName: 'ДинамикаПродаж',
			synonym: 'Динамика продаж',
			comment: '',
			report: {
				defaultForm: 'Report.ДинамикаПродаж.Form.ФормаОтчета',
				useStandardCommands: false,
				includeHelpInContents: false,
				objectModule: 'Report.ДинамикаПродаж.ObjectModule',
			},
		};
		const edited = {
			synonym: 'Динамика продаж за период',
			report: {
				useStandardCommands: true,
				objectModule: 'подделка',
			},
		};

		const saved = applyEditedScalars(raw, edited, reportTabs()) as Record<string, unknown>;
		const report = saved.report as Record<string, unknown>;

		assert.strictEqual(saved.synonym, 'Динамика продаж за период');
		assert.strictEqual(report.useStandardCommands, true);
		assert.strictEqual(
			report.objectModule,
			'Report.ДинамикаПродаж.ObjectModule',
			'модуль правится ссылкой на файл, из формы не пишется'
		);
	});
});

suite('metadataObjectEditSpec: журнал документов', () => {
	const { buildDocumentJournalEditTabs, applyEditedScalars } = require('../../features/metadata/metadataObjectEditSpec');

	const tabs = () =>
		buildDocumentJournalEditTabs({
			internalName: 'СкладскиеДокументы',
			formNames: ['ФормаСписка'],
			commandNames: [],
			documentNames: ['ПоступлениеТоваров', 'СписаниеТоваров'],
		});

	test('регистрируемые документы ведутся списком ссылок', () => {
		const spec = tabs();
		assert.deepStrictEqual(
			spec.map((tab: { title: string }) => tab.title),
			['Основные', 'Регистрируемые документы', 'Формы', 'Команды', 'Модули']
		);
		const field = spec
			.flatMap((tab: { groups: Array<{ fields: Array<Record<string, unknown>> }> }) => tab.groups)
			.flatMap((group: { fields: Array<Record<string, unknown>> }) => group.fields)
			.find((f: Record<string, unknown>) => f.path === 'documentJournal.registeredDocuments');
		assert.strictEqual(field?.control, 'refList');
		assert.deepStrictEqual((field?.options as Array<{ value: string }>).map((option) => option.value), [
			'Document.ПоступлениеТоваров',
			'Document.СписаниеТоваров',
		]);
	});

	test('сохранение пишет выбранные документы и не трогает остальное', () => {
		const raw = {
			kind: 'documentJournal',
			internalName: 'СкладскиеДокументы',
			synonym: 'Складские документы',
			comment: '',
			documentJournal: {
				registeredDocuments: ['Document.ПоступлениеТоваров'],
				managerModule: 'DocumentJournal.СкладскиеДокументы.ManagerModule',
				useStandardCommands: true,
			},
		};
		const edited = {
			documentJournal: {
				registeredDocuments: ['Document.ПоступлениеТоваров', 'Document.СписаниеТоваров'],
				managerModule: 'подделка',
			},
		};

		const saved = applyEditedScalars(raw, edited, tabs()) as Record<string, unknown>;
		const journal = saved.documentJournal as Record<string, unknown>;

		assert.deepStrictEqual(journal.registeredDocuments, [
			'Document.ПоступлениеТоваров',
			'Document.СписаниеТоваров',
		]);
		assert.strictEqual(journal.managerModule, 'DocumentJournal.СкладскиеДокументы.ManagerModule');
		assert.strictEqual(journal.useStandardCommands, true);
	});
});

suite('metadataObjectEditSpec: план обмена', () => {
	const { buildExchangePlanEditTabs } = require('../../features/metadata/metadataObjectEditSpec');

	const spec = () =>
		buildExchangePlanEditTabs({
			internalName: 'ОбменСФилиалами',
			formNames: ['ФормаСписка'],
			commandNames: [],
			attributeNames: ['ВерсияФормата'],
			catalogNames: ['Организации'],
			documentNames: ['ПоступлениеТоваров'],
		});

	function fieldByPath(tabs: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>, path: string) {
		return tabs
			.flatMap((tab) => tab.groups)
			.flatMap((group) => group.fields)
			.find((field) => field.path === path);
	}

	test('вкладки повторяют редактор, распределённая база включает расширения по условию', () => {
		const tabs = spec();
		assert.deepStrictEqual(
			tabs.map((tab: { title: string }) => tab.title),
			['Основные', 'Данные', 'Формы', 'Команды']
		);
		const include = fieldByPath(tabs, 'exchangePlan.includeConfigurationExtensions');
		assert.deepStrictEqual(include?.enabledWhen, [
			{ path: 'exchangePlan.distributedInfoBase', equals: true },
		]);
	});

	test('ввод по строке и основания собираются из объектов конфигурации', () => {
		const tabs = spec();
		const inputByString = fieldByPath(tabs, 'exchangePlan.inputByString')?.options as Array<{ value: string }>;
		assert.ok(inputByString.some((option) => option.value === 'ExchangePlan.ОбменСФилиалами.Attribute.ВерсияФормата'));
		assert.ok(inputByString.some((option) => option.value === 'ExchangePlan.ОбменСФилиалами.StandardAttribute.Code'));

		const basedOn = fieldByPath(tabs, 'exchangePlan.basedOn')?.options as Array<{ value: string; hint?: string }>;
		assert.deepStrictEqual(basedOn.map((option) => option.value), [
			'Catalog.Организации',
			'Document.ПоступлениеТоваров',
		]);
		assert.strictEqual(basedOn[1].hint, 'Документ');
	});
});

suite('metadataObjectEditSpec: план видов характеристик', () => {
	const { buildChartOfCharacteristicTypesEditTabs } = require('../../features/metadata/metadataObjectEditSpec');

	const spec = () =>
		buildChartOfCharacteristicTypesEditTabs({
			internalName: 'ВидыСубконто',
			formNames: ['ФормаЭлемента'],
			commandNames: [],
			attributeNames: ['Комментарий'],
			catalogNames: ['ЗначенияСубконто'],
			documentNames: [],
		});

	function fieldByPath(tabs: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>, path: string) {
		return tabs
			.flatMap((tab) => tab.groups)
			.flatMap((group) => group.fields)
			.find((field) => field.path === path);
	}

	test('тип характеристики правится палитрой типов, дополнительные значения выбираются справочником', () => {
		const tabs = spec();
		assert.strictEqual(fieldByPath(tabs, 'chartOfCharacteristicTypes.type')?.control, 'type');
		const ext = fieldByPath(tabs, 'chartOfCharacteristicTypes.characteristicExtValues');
		assert.strictEqual(ext?.control, 'select');
		assert.ok(
			(ext?.options as Array<{ value: string }>).some((option) => option.value === 'Catalog.ЗначенияСубконто')
		);
	});

	test('формы групп доступны только у иерархического плана', () => {
		const tabs = spec();
		assert.deepStrictEqual(fieldByPath(tabs, 'chartOfCharacteristicTypes.defaultFolderForm')?.enabledWhen, [
			{ path: 'chartOfCharacteristicTypes.hierarchical', equals: true },
		]);
		assert.deepStrictEqual(fieldByPath(tabs, 'chartOfCharacteristicTypes.foldersOnTop')?.enabledWhen, [
			{ path: 'chartOfCharacteristicTypes.hierarchical', equals: true },
		]);
	});
});

suite('metadataObjectEditSpec: задача и бизнес-процесс', () => {
	const {
		buildTaskEditTabs,
		buildBusinessProcessEditTabs,
	} = require('../../features/metadata/metadataObjectEditSpec');

	function fieldByPath(tabs: Array<{ groups: Array<{ fields: Array<Record<string, unknown>> }> }>, path: string) {
		return tabs
			.flatMap((tab) => tab.groups)
			.flatMap((group) => group.fields)
			.find((field) => field.path === path);
	}

	test('у задачи адресация собирается из регистров сведений и реквизитов адресации', () => {
		const tabs = buildTaskEditTabs({
			internalName: 'ЗадачаИсполнителя',
			formNames: ['ФормаЗадачи'],
			commandNames: [],
			attributeNames: ['Важность'],
			addressingAttributeNames: ['Исполнитель', 'ОсновнойОбъектАдресации'],
			informationRegisterNames: ['ЗадачиИсполнителей'],
			sessionParameterNames: ['ТекущийПользователь'],
		});
		assert.deepStrictEqual(
			tabs.map((tab: { title: string }) => tab.title),
			['Основные', 'Данные', 'Формы', 'Команды']
		);
		assert.ok(
			(fieldByPath(tabs, 'task.addressing')?.options as Array<{ value: string }>).some(
				(option) => option.value === 'InformationRegister.ЗадачиИсполнителей'
			)
		);
		assert.ok(
			(fieldByPath(tabs, 'task.mainAddressingAttribute')?.options as Array<{ value: string }>).some(
				(option) => option.value === 'Task.ЗадачаИсполнителя.AddressingAttribute.Исполнитель'
			)
		);
		// текущий исполнитель - параметр сеанса, а не реквизит адресации
		assert.deepStrictEqual(
			(fieldByPath(tabs, 'task.currentPerformer')?.options as Array<{ value: string }>).map((o) => o.value),
			['', 'SessionParameter.ТекущийПользователь']
		);
	});

	test('у бизнес-процесса задача выбирается из задач конфигурации, карта маршрута только читается', () => {
		const tabs = buildBusinessProcessEditTabs({
			internalName: 'Согласование',
			formNames: [],
			commandNames: [],
			attributeNames: [],
			taskNames: ['ЗадачаИсполнителя'],
		});
		assert.ok(
			(fieldByPath(tabs, 'businessProcess.task')?.options as Array<{ value: string }>).some(
				(option) => option.value === 'Task.ЗадачаИсполнителя'
			)
		);
		assert.strictEqual(fieldByPath(tabs, 'businessProcess.flowchart')?.readonly, true);
		assert.strictEqual(fieldByPath(tabs, 'businessProcess.numberPeriodicity')?.control, 'select');
	});
});

suite('metadataObjectEditSpec: план счетов', () => {
	const { buildChartOfAccountsEditTabs } = require('../../features/metadata/metadataObjectEditSpec');

	test('виды субконто выбираются планом видов характеристик, количество числом', () => {
		const tabs = buildChartOfAccountsEditTabs({
			internalName: 'Хозрасчетный',
			formNames: [],
			commandNames: [],
			attributeNames: [],
			characteristicTypeNames: ['ВидыСубконто'],
			catalogNames: [],
			documentNames: [],
		});
		const fields = tabs
			.flatMap((tab: { groups: Array<{ fields: Array<Record<string, unknown>> }> }) => tab.groups)
			.flatMap((group: { fields: Array<Record<string, unknown>> }) => group.fields);
		const types = fields.find((field: Record<string, unknown>) => field.path === 'chartOfAccounts.extDimensionTypes');
		assert.ok(
			(types?.options as Array<{ value: string }>).some(
				(option) => option.value === 'ChartOfCharacteristicTypes.ВидыСубконто'
			)
		);
		assert.strictEqual(
			fields.find((field: Record<string, unknown>) => field.path === 'chartOfAccounts.maxExtDimensionCount')?.control,
			'number'
		);
		assert.strictEqual(
			fields.find((field: Record<string, unknown>) => field.path === 'chartOfAccounts.codeMask')?.control,
			'text'
		);
	});
});

suite('metadataObjectEditSpec: план видов расчёта', () => {
	const { buildChartOfCalculationTypesEditTabs } = require('../../features/metadata/metadataObjectEditSpec');

	test('базовые виды расчёта берутся из планов конфигурации, включая сам объект', () => {
		const tabs = buildChartOfCalculationTypesEditTabs({
			internalName: 'ОсновныеНачисления',
			formNames: [],
			commandNames: [],
			attributeNames: [],
			calculationTypeNames: ['ОсновныеНачисления', 'ДополнительныеНачисления'],
		});
		const fields = tabs
			.flatMap((tab: { groups: Array<{ fields: Array<Record<string, unknown>> }> }) => tab.groups)
			.flatMap((group: { fields: Array<Record<string, unknown>> }) => group.fields);
		const baseTypes = fields.find(
			(field: Record<string, unknown>) => field.path === 'chartOfCalculationTypes.baseCalculationTypes'
		);
		assert.strictEqual(baseTypes?.control, 'refList');
		// план видов расчёта бывает базовым сам себе, как основные начисления в типовых
		assert.deepStrictEqual((baseTypes?.options as Array<{ value: string }>).map((option) => option.value), [
			'ChartOfCalculationTypes.ОсновныеНачисления',
			'ChartOfCalculationTypes.ДополнительныеНачисления',
		]);
		assert.strictEqual(
			fields.find(
				(field: Record<string, unknown>) => field.path === 'chartOfCalculationTypes.dependenceOnCalculationTypes'
			)?.control,
			'select'
		);
	});
});

suite('metadataObjectEditSpec: разделения общего реквизита', () => {
	test('константы разделений совпадают с форматом', () => {
		// В формате у разделений значения SEPARATE и DONT_USE: выдуманная
		// константа отфильтровывалась словарём, значение из файла оставалось без подписи
		const props = {
			kind: 'commonAttribute',
			internalName: 'Организация',
			synonym: '',
			comment: '',
			commonAttribute: { objectBelonging: 'NATIVE', usersSeparation: 'DONT_USE' },
		};
		const model = buildMetadataObjectPropertiesEditableForTest('CommonAttribute', props, null);
		const field = (model?.tabs ?? [])
			.flatMap((tab) => tab.groups.flatMap((group) => [...group.fields]))
			.find((item) => item.path === 'commonAttribute.usersSeparation');
		assert.deepStrictEqual(
			(field?.options ?? []).map((option) => option.value).sort(),
			['DONT_USE', 'SEPARATE']
		);
		assert.strictEqual(
			(field?.options ?? []).find((option) => option.value === 'DONT_USE')?.label,
			'Не использовать'
		);
	});
});
