/**
 * Палитра свойств для дерева метаданных: показывает выделенное и пишет правки.
 *
 * Источники разные - объект метаданных, конфигурация или расширение, внешний отчёт и обработка, -
 * а механизм один: спека описывает свойства данными, палитра рисует по ней строки, правки уходят
 * той же set-операцией, что и из панели-вкладки.
 *
 * @module metadataPaletteSource
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { pickCommonPicture, picturePreview } from '../metadata/metadataPicture';
import {
	MetadataLeafTreeItem,
	MetadataObjectNodeTreeItem,
	MetadataSourceTreeItem,
	childNodeSupport,
} from '../metadata/metadataTreeView';
import type { MetadataTreeDataProvider } from '../metadata/metadataTreeView';
import {
	applyEnumDictionary, type EnumValueLabels, extendableOf, labelOf, type MetadataEditTabSpec,
	propertyStatesOf, withPropertyStates,
} from '../metadata/metadataObjectEditSpec';
import {
	ensureMdObjectKindLabels,
	mdObjectKindLabel,
	mdObjectKindLabels,
	objectPaletteTabs,
	readRefTypes,
	withEditLanguage,
} from '../metadata/metadataObjectPropertiesPanel';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowMutation } from '../metadata/mdSparrowMutationQueue';
import { runMdSparrowParamsMutation, runMdSparrowParamsRead, type MdSparrowOp, type MdSparrowParams } from '../metadata/mdSparrowParams';
import { mdSparrowSchemaFlagFromConfigurationXml } from '../metadata/mdSparrowSchemaVersion';
import { logger } from '../../shared/logger';
import { onDidChangeCurrentProject } from '../../shared/workspaceProjects';
import { applyPaletteEdits, paletteGroupsFromSpec } from './propertyPaletteSpec';
import { SOURCE_PROPERTIES_TABS } from './sourcePropertiesSpec';
import { childTypesLabel, pickChildTypes } from './childNodeTypePicker';
import {
	applyChildNodeEdits,
	childFieldsPatch,
	childRecord,
	parseChildTypes,
	type ChildNodeDto,
	childNodeDtoList,
	fileChildPaletteProperties,
	findTabularAttribute,
	childNodeKindLabel,
	childNodeTabs,
	findChildNode,
} from './childNodePropertiesSpec';
import type { PropertyPaletteState, PropertyPaletteViewProvider } from './propertyPaletteView';
import { choiceEdits, choicePaletteGroups, editChoiceList, isChoiceEdit, type ChoiceProperties } from './choicePaletteFields';
import { formDescriptorFileOf, formatOfFile, templateDescriptorFileOf } from '../../shared/objectPaths';

const log = logger.scope('metadata');

/** Выделение в дереве меняется на каждое нажатие стрелки: читаем свойства, когда оно устоялось. */
const SELECTION_DEBOUNCE_MS = 200;

const PALETTE_OWNER = 'metadataTree';

/**
 * Прочитанное по файлу: ходьба по составу объекта не должна перечитывать его на каждый узел.
 *
 * Ключ - путь и время правки файла, поэтому запись через палитру или конфигуратор сбрасывает кэш
 * сама собой. Помним один файл: выделение обычно и ходит по одному объекту.
 */
const readCache = new Map<string, Record<string, unknown>>();

/** Свойства и состав объекта - два чтения на файл, плюс запас на соседние узлы дерева. */
const READ_CACHE_LIMIT = 8;

/** Словарь значений перечислений зависит только от версии формата. */
const enumsBySchema = new Map<string, Record<string, unknown>>();

async function fileKey(filePath: string): Promise<string> {
	try {
		return `${filePath}|${(await fs.stat(filePath)).mtimeMs}`;
	} catch {
		return filePath;
	}
}

export interface MetadataPaletteSourceParams {
	context: vscode.ExtensionContext;
	metadataTreeProvider: MetadataTreeDataProvider;
	metadataTreeView: vscode.TreeView<vscode.TreeItem>;
	propertyPaletteProvider: PropertyPaletteViewProvider;
	/** Смена текущего проекта; по умолчанию событие проектов рабочей области. */
	projectChanges?: vscode.Event<unknown>;
}

/**
 * Палитра читает свойства выделенного объекта.
 * Общую форму не читает: у неё содержимое формы, не {@code cf-md-object-get}.
 */
export function metadataLeafReadsObjectProperties(item: MetadataLeafTreeItem): boolean {
	if (item.objectType === 'ExternalReport' || item.objectType === 'ExternalDataProcessor') {
		return true;
	}
	const tokens = new Set((item.contextValue ?? '').split(/\s+/));
	return tokens.has('metadataObjectProperties') || tokens.has('metadataObjectPropertiesSubsystem');
}

/**
 * Файл описания узла, у которого он свой: у формы и макета в выгрузке конфигуратора.
 *
 * @returns Путь либо {@code undefined}, если свойства узла лежат в объекте
 */
function childOwnXmlPath(item: MetadataObjectNodeTreeItem): string | undefined {
	const owner = item.owner;
	if (!owner.resourceUri) {
		return undefined;
	}
	if (item.nodeKind === 'form') {
		return formDescriptorFileOf(owner.resourceUri.fsPath, item.name);
	}
	if (item.nodeKind === 'template') {
		return templateDescriptorFileOf(owner.resourceUri.fsPath, item.name);
	}
	return undefined;
}

/**
 * Узел состава в свойствах объекта.
 *
 * Реквизит табличной части лежит внутри своей части, у остальных видов свой
 * список верхнего уровня.
 */
function findChildInObject(
	dto: Record<string, unknown>,
	child: { readonly nodeKind: string; readonly name: string; readonly tabularSection?: string }
): ChildNodeDto | undefined {
	// Подписи видов нужны, чтобы тип показывался «Справочник: Валюты», а не cfg:CatalogRef.Валюты
	const kindLabels = mdObjectKindLabels();
	if (child.nodeKind === 'tabularAttribute') {
		return child.tabularSection
			? findTabularAttribute(dto, child.tabularSection, child.name, kindLabels)
			: undefined;
	}
	const list = childNodeDtoList(child.nodeKind);
	return list ? findChildNode(dto, list, child.name, kindLabels) : undefined;
}

/** Что выделено: чем читать свойства и чем их записывать. */
interface PaletteTarget {
	readonly title: string;
	readonly subtitle: string;
	readonly readOp: MdSparrowOp;
	readonly writeOp: MdSparrowOp;
	/** Поле параметров, в которое идёт путь к файлу. */
	readonly pathField: 'objectXml' | 'configurationXml';
	readonly filePath: string;
	readonly cwd: string;
	/** Configuration.xml, по которому определяется версия формата; иначе берём сам файл. */
	readonly schemaFrom: string;
	/** Вид объекта метаданных: у объектов спека зависит от него. */
	readonly objectType?: string;
	/** Узел состава объекта: реквизит, табличная часть, значение перечисления. */
	readonly child?: {
		readonly nodeKind: string;
		readonly name: string;
		readonly tabularSection?: string;
		readonly handler?: string;
	};
	/** Объект поставщика без возможности изменения: палитра только показывает. */
	readonly locked?: boolean;
}

function targetFor(item: vscode.TreeItem): PaletteTarget | undefined {
	if (item instanceof MetadataSourceTreeItem) {
		if (!item.configurationXmlAbs || (item.sourceKind !== 'main' && item.sourceKind !== 'extension')) {
			return undefined;
		}
		return {
			title: String(item.label ?? ''),
			subtitle: item.sourceKind === 'main' ? 'Конфигурация' : 'Расширение',
			readOp: 'cf-configuration-properties-get',
			writeOp: 'cf-configuration-properties-set',
			pathField: 'configurationXml',
			filePath: item.configurationXmlAbs,
			cwd: item.metadataRootAbs ?? path.dirname(item.configurationXmlAbs),
			schemaFrom: item.configurationXmlAbs,
		};
	}
	if (item instanceof MetadataObjectNodeTreeItem) {
		const owner = item.owner;
		if (!owner.resourceUri) {
			return undefined;
		}
		// У формы и макета свой файл описания: в составе объекта от них только имя
		const ownXml = childOwnXmlPath(item);
		if (ownXml) {
			return {
				title: item.name,
				subtitle: childNodeKindLabel(item.nodeKind),
				readOp: 'cf-md-object-get',
				writeOp: 'cf-md-object-set',
				pathField: 'objectXml',
				filePath: ownXml,
				cwd: owner.metadataRootAbs ?? path.dirname(owner.resourceUri.fsPath),
				schemaFrom: owner.configurationXmlAbs ?? owner.resourceUri.fsPath,
				objectType: item.nodeKind === 'form' ? 'Form' : 'Template',
				locked: childNodeSupport(owner.support, item.support, true) === 'locked',
			};
		}
		return {
			title: item.name,
			subtitle: childNodeKindLabel(item.nodeKind),
			readOp: 'cf-md-object-get',
			writeOp: 'cf-md-object-set',
			pathField: 'objectXml',
			filePath: owner.resourceUri.fsPath,
			cwd: owner.metadataRootAbs ?? path.dirname(owner.resourceUri.fsPath),
			schemaFrom: owner.configurationXmlAbs ?? owner.resourceUri.fsPath,
			child: { nodeKind: item.nodeKind, name: item.name, tabularSection: item.tabularSectionName, handler: item.handler },
			locked: childNodeSupport(owner.support, item.support, false) === 'locked',
		};
	}
	if (!(item instanceof MetadataLeafTreeItem) || !item.resourceUri) {
		return undefined;
	}
	if (!metadataLeafReadsObjectProperties(item)) {
		return undefined;
	}
	const filePath = item.resourceUri.fsPath;
	const cwd = item.metadataRootAbs ?? path.dirname(filePath);
	const external = item.objectType === 'ExternalReport' || item.objectType === 'ExternalDataProcessor';
	return {
		title: item.name,
		subtitle: external
			? (item.objectType === 'ExternalReport' ? 'Внешний отчёт' : 'Внешняя обработка')
			: (mdObjectKindLabel(item.objectType) ?? item.objectType),
		readOp: 'cf-md-object-get',
		writeOp: 'cf-md-object-set',
		pathField: 'objectXml',
		filePath,
		cwd,
		schemaFrom: item.configurationXmlAbs ?? filePath,
		objectType: item.objectType,
		locked: item.support === 'locked',
	};
}

/**
 * Подписывает палитру на выделение в дереве метаданных.
 *
 * Свойства читаются, только когда палитра открыта: иначе каждый шаг по дереву дёргал бы md-sparrow
 * впустую. Сама панель не открывается и фокус не забирает.
 */
export function registerMetadataPaletteSource(params: MetadataPaletteSourceParams): {
	showItem(item: vscode.TreeItem): Promise<void>;
	disposables: vscode.Disposable[];
} {
	const { context, metadataTreeView, propertyPaletteProvider } = params;
	const projectChanges = params.projectChanges ?? onDidChangeCurrentProject;
	let timer: NodeJS.Timeout | undefined;
	/** Номер последнего запроса: ответ на устаревшее выделение показывать нельзя. */
	let generation = 0;
	let shownItem: vscode.TreeItem | undefined;
	const hasDraft = () => propertyPaletteProvider.owner === PALETTE_OWNER && propertyPaletteProvider.hasDraft;

	const schedule = (byUser: boolean): void => {
		if (timer) {
			clearTimeout(timer);
		}
		timer = setTimeout(() => {
			timer = undefined;
			void showSelection(byUser);
		}, SELECTION_DEBOUNCE_MS);
	};

	/**
	 * @param byUser Пользователь сам щёлкнул в дереве. Открытие панели таким действием не считается:
	 *   иначе свойства выделенного элемента формы подменились бы объектом из дерева.
	 */
	async function showSelection(byUser: boolean): Promise<void> {
		if (!propertyPaletteProvider.visible) {
			return;
		}
		const foreign = propertyPaletteProvider.owner !== undefined && propertyPaletteProvider.owner !== PALETTE_OWNER;
		if (!byUser && foreign) {
			return;
		}
		await showItem(metadataTreeView.selection[0]);
	}

	async function showItem(selected?: vscode.TreeItem): Promise<void> {
		if (timer) {
			clearTimeout(timer);
			timer = undefined;
		}
		const mine = ++generation;
		const target = selected ? targetFor(selected) : undefined;
		const dirty = hasDraft();
		if (dirty) {
			const previous = shownItem && targetFor(shownItem);
			// После обновления дерева тот же узел может быть другим экземпляром TreeItem.
			if (target && previous?.filePath === target.filePath && isDeepStrictEqual(previous.child, target.child)) {
				if (previous.locked !== target.locked) {
					propertyPaletteProvider.refreshAccess(PALETTE_OWNER, !target.locked, () => undefined);
				}
				shownItem = selected;
				return;
			}
			const discard: vscode.MessageItem = { title: 'Отменить правки' };
			const choice = await vscode.window.showWarningMessage(
				previous ? `Отменить несохранённые правки в свойствах «${previous.title}»?` : 'Отменить несохранённые правки в свойствах?',
				{ modal: true }, discard, { title: 'Остаться', isCloseAffordance: true }
			);
			if (mine !== generation || !hasDraft()) { return; }
			if (choice !== discard) {
				if (shownItem) {
					try {
						await metadataTreeView.reveal(shownItem, { select: true, focus: false });
					} catch (error) {
						log.debug('Не удалось вернуть выделение в дереве: ' + String(error));
					}
				}
				return;
			}
		}
		if (!target || dirty) {
			propertyPaletteProvider.clear(PALETTE_OWNER);
		}
		if (!target) { return; }
		try {
			const model = await readProperties(context, target);
			if (mine !== generation) {
				return;
			}
			const shown = await state(target, model);
			if (mine !== generation) { return; }
			// Пока md-sparrow читал следующий объект, могли начать правку предыдущего.
			if (hasDraft()) { schedule(true); return; }
			shownItem = selected;
			// Панель сохранения незачем показывать там, где править нечего: форма, команда, макет.
			const editable =
				!target.locked && shown.groups.some((group) => group.rows.some((row) => row.readonly !== true));
			propertyPaletteProvider.show(
				PALETTE_OWNER,
				shown,
				editable ? (edits) => runMdSparrowMutation(() => writeProperties(context, target, model, edits)) : undefined,
				editable ? (edits) => previewProperties(context, target, model, edits) : undefined,
				editable ? async (key, value, _edits, choose) => {
					if (key === 'picture' && model.dto.kind === 'subsystem') {
						const runtime = await ensureMdSparrowRuntime(context);
						const name = await pickCommonPicture(choose, {
							runtime, configurationXml: target.schemaFrom, schemaVersion: model.schema, cwd: target.cwd,
						}, value.replace(/^CommonPicture\./, ''));
						if (name === undefined) { return; }
						const reference = name && 'CommonPicture.' + name;
						return { value: reference, summary: name || 'Выбрать…', preview: await picturePreview(target.schemaFrom, reference) };
					}
					const list = model.tabs.flatMap((tab) => tab.groups).flatMap((group) => group.fields)
						.find((field) => field.control === 'refList' && field.path === key && !field.readonly);
					if (list?.options) {
						const current: string[] = JSON.parse(value || '[]');
						const names = new Map(list.options.map((item) => [item.value, item.label]));
						const items = [...new Set([...current, ...names.keys()])].map((id) => ({
							label: names.get(id) ?? id, id, picked: current.includes(id),
						}));
						const picked = await vscode.window.showQuickPick(items, { title: list.label, canPickMany: true });
						if (!picked) { return; }
						const chosen = new Set(picked.map((item) => item.id));
						const selected = items.filter((item) => chosen.has(item.id));
						return { value: JSON.stringify(selected.map((item) => item.id)),
							summary: selected.map((item) => item.label).join(', ') || 'Выбрать…' };
					}
					const typeField = model.tabs.flatMap((tab) => tab.groups).flatMap((group) => group.fields)
						.find((field) => field.control === 'type' && !field.readonly && field.path === key);
					if (key === 'types' || typeField) {
						const runtime = await ensureMdSparrowRuntime(context);
						const refTypes = await readRefTypes(runtime, target.schemaFrom, model.schema, target.cwd);
						const kindLabels = mdObjectKindLabels();
						const current = typeField && value === '[]' ? [] : parseChildTypes(value);
						const types = await pickChildTypes(target.title, current, refTypes, kindLabels, typeField?.label);
						return types && { value: JSON.stringify(types), summary: childTypesLabel(types, kindLabels) };
					}
					return editChoiceList(key, value);
				} : undefined,
				target.child?.handler ? async () => {
					await vscode.commands.executeCommand('1c-platform-tools.metadata.openServiceHandler', selected);
					return undefined;
				} : undefined
			);
		} catch (e) {
			if (mine !== generation || hasDraft()) {
				return;
			}
			log.warn(`палитра: свойства не прочитаны: ${e instanceof Error ? e.message : String(e)}`);
			propertyPaletteProvider.clear(PALETTE_OWNER);
		}
	}

	const disposables = [
		metadataTreeView.onDidChangeSelection(() => schedule(true)),
		propertyPaletteProvider.onDidChangeVisibility(() => schedule(false)),
		// Свойства прежнего проекта гаснут, начатое чтение в панель уже не попадёт
		projectChanges(() => {
			if (timer) {
				clearTimeout(timer);
				timer = undefined;
			}
			generation++;
			shownItem = undefined;
			propertyPaletteProvider.reset();
		}),
		new vscode.Disposable(() => {
			if (timer) {
				clearTimeout(timer);
			}
		}),
	];
	return { showItem, disposables };
}

async function state(target: PaletteTarget, { tabs, dto, choice, configurationLabels }: ReadResult): Promise<PropertyPaletteState> {
	// В палитре это список для чтения. В черновике и при записи остаются коды исходного формата.
	const display = configurationLabels && Array.isArray(dto.usePurposes) ? {
		...dto,
		usePurposes: dto.usePurposes.map((value: unknown) =>
			typeof value === 'string' ? labelOf(configurationLabels, 'configuration.usePurposes', value) : value),
	} : dto;
	const groups = paletteGroupsFromSpec(tabs, display, mdObjectKindLabels());
	if (dto.kind === 'subsystem' && typeof dto.picture === 'string') {
		const preview = await picturePreview(target.schemaFrom, dto.picture);
		if (preview) {
			groups.forEach((group, index) => {
				groups[index] = { ...group, rows: group.rows.map((row) => row.key === 'picture' ? { ...row, preview } : row) };
			});
		}
	}
	if (target.child?.handler && groups[0]) {
		const { handler, nodeKind } = target.child;
		const row = {
			key: 'handler', label: nodeKind === 'operation' ? 'Имя процедуры' : 'Обработчик',
			kind: 'text' as const, value: handler, readonly: true,
			actions: [{ id: 'open', label: handler, link: true }],
		};
		groups[0] = { ...groups[0], rows: [...groups[0].rows, row] };
	}
	const node = target.child ? dto as ChildNodeDto : undefined;
	if (node?.types && groups[0]) {
		const rows = [...groups[0].rows];
		const position = rows.findIndex((row) => row.key.startsWith('type'));
		rows.splice(position < 0 ? rows.length : position, 0, {
			key: 'types', label: 'Тип', kind: 'list', rebuilds: true,
			value: JSON.stringify(node.types), summary: childTypesLabel(node.types, mdObjectKindLabels()),
			readonly: node.extendable !== undefined && !node.extendable.includes('type'),
		});
		groups[0] = { ...groups[0], rows };
	}
	if (choice) {
		groups.push(...choicePaletteGroups(choice));
	}
	return {
		title: target.title,
		subtitle: target.subtitle,
		groups,
		emptyText: 'Свойства этого вида объекта палитра пока не показывает',
	};
}

/**
 * Подпись языка у многоязычных свойств.
 *
 * Язык текстов и список таких свойств приходят вместе со свойствами: у палитры
 * своего списка нет.
 */
function withLanguageOf(
	tabs: readonly MetadataEditTabSpec[],
	dto: Record<string, unknown>
): readonly MetadataEditTabSpec[] {
	const languageCode = typeof dto.languageCode === 'string' ? dto.languageCode : undefined;
	const localized = Array.isArray(dto.localStringProperties)
		? dto.localStringProperties.filter((item): item is string => typeof item === 'string')
		: undefined;
	return withEditLanguage(tabs, languageCode, localized);
}

interface ReadResult {
	readonly dto: Record<string, unknown>;
	readonly tabs: readonly MetadataEditTabSpec[];
	readonly schema: string;
	readonly configurationLabels?: EnumValueLabels;
	readonly choice?: ChoiceProperties;
}

/** Читает свойства и подбирает спеку: у объекта метаданных она зависит от вида и состава. */
async function readProperties(
	context: vscode.ExtensionContext,
	target: PaletteTarget,
	objectOverride?: Record<string, unknown>
): Promise<ReadResult> {
	const schema = await mdSparrowSchemaFlagFromConfigurationXml(target.schemaFrom);
	const runtime = await ensureMdSparrowRuntime(context);
	await ensureMdObjectKindLabels(runtime, target.cwd);
	const child = target.child;
	if (formatOfFile(target.filePath) === 'edt' && (child?.nodeKind === 'form' || child?.nodeKind === 'template')) {
		const [structure, labels] = await Promise.all([
			readJson(runtime, 'cf-md-object-structure-get', target, schema),
			readJson(runtime, 'cf-enum-labels', target, schema).catch(() => ({})),
		]);
		return { ...fileChildPaletteProperties(child.nodeKind, child.name, structure, labels), schema };
	}
	const dto = objectOverride ?? (await readJson(runtime, target.readOp, target, schema));
	if (target.readOp === 'cf-configuration-properties-get') {
		// Ключи словаря перечислений идут с видом объекта, а пути полей конфигурации - без него.
		const [enums, labels] = await Promise.all([
			readJson(runtime, 'cf-md-object-enums', target, schema).catch(() => ({})),
			readJson(runtime, 'cf-enum-labels', target, schema).catch(() => ({})),
		]);
		const forConfiguration: Record<string, string[]> = {};
		for (const [key, values] of Object.entries(enums)) {
			if (key.startsWith('configuration.') && Array.isArray(values)) {
				forConfiguration[key.slice('configuration.'.length)] = values as string[];
			}
		}
		return {
			dto,
			configurationLabels: labels,
			tabs: withLanguageOf(applyEnumDictionary(SOURCE_PROPERTIES_TABS, forConfiguration, labels), dto),
			schema,
		};
	}
	if (target.child) {
		const node = findChildInObject(dto, target.child);
		// Варианты значений свойств палитры узла приходят словарём под ключами вида
		// attribute.indexing: своего списка констант расширение не держит
		const [enums, labels, choice] = await Promise.all([
			readJson(runtime, 'cf-md-object-enums', target, schema).catch(() => ({})),
			readJson(runtime, 'cf-enum-labels', target, schema).catch(() => ({})),
			readChildChoice(runtime, target, schema).catch(() => undefined),
		]);
		const forNode: Record<string, string[]> = {};
		const prefix = target.child.nodeKind === 'tabularAttribute' ? 'attribute.' : `${target.child.nodeKind}.`;
		for (const [key, values] of Object.entries(enums)) {
			if (key.startsWith(prefix) && Array.isArray(values)) {
				forNode[key.slice(prefix.length)] = values as string[];
			}
		}
		return {
			dto: node ?? { name: target.child.name },
			tabs: withPropertyStates(
				withLanguageOf(
					applyEnumDictionary(childNodeTabs(node !== undefined, node, [], choice !== undefined, node?.types !== undefined), forNode, labels),
					dto
				),
				node?.propertyStates,
				node?.extendable
			),
			schema,
			choice,
		};
	}
	const [structure, enums, choice] = await Promise.all([
		readJson(runtime, 'cf-md-object-structure-get', target, schema).catch(() => ({})),
		readJson(runtime, 'cf-md-object-enums', target, schema).catch(() => ({})),
		readChildChoice(runtime, target, schema),
	]);
	const tabs = withPropertyStates(
		withLanguageOf(objectPaletteTabs(dto, structure, String(dto.internalName ?? target.title), enums), dto),
		propertyStatesOf(dto),
		extendableOf(dto)
	);
	return { dto, tabs, schema, choice };
}

function childChoiceParams(target: PaletteTarget, schema: string): MdSparrowParams | undefined {
	const child = target.child;
	if (!child) {
		return target.objectType === 'CommonAttribute' ? {
			op: 'cf-md-child-choice-get', objectXml: target.filePath, schemaVersion: schema,
			kind: 'commonAttribute', name: target.title,
		} : undefined;
	}
	const kind = child.nodeKind === 'tabularAttribute' ? 'attributes' : childNodeDtoList(child.nodeKind);
	if (kind !== 'attributes' && kind !== 'dimensions' && kind !== 'resources' && kind !== 'addressingAttributes') {
		return;
	}
	return {
		op: 'cf-md-child-choice-get', objectXml: target.filePath, schemaVersion: schema,
		kind, name: child.name, tabularSection: child.tabularSection,
	};
}

async function readChildChoice(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	target: PaletteTarget,
	schema: string
): Promise<ChoiceProperties | undefined> {
	const params = childChoiceParams(target, schema);
	if (!params) {
		return;
	}
	const result = await runMdSparrowParamsRead(runtime, params, { cwd: target.cwd });
	return result.exitCode === 0 ? JSON.parse(result.stdout) as ChoiceProperties : undefined;
}

async function readJson(
	runtime: Awaited<ReturnType<typeof ensureMdSparrowRuntime>>,
	op: MdSparrowOp,
	target: PaletteTarget,
	schema: string
): Promise<Record<string, unknown>> {
	if (op === 'cf-md-object-enums') {
		const cached = enumsBySchema.get(schema);
		if (cached) {
			return cached;
		}
	}
	const filePath = target.filePath;
	const key = `${await fileKey(filePath)}|${op}`;
	const cached = readCache.get(key);
	if (cached) {
		return cached;
	}
	const result = await runMdSparrowParamsRead(
		runtime,
		{
			op,
			[target.pathField]: filePath,
			schemaVersion: schema,
		},
		{ cwd: target.cwd }
	);
	if (result.exitCode !== 0) {
		throw new Error(result.stderr.trim() || result.stdout.trim() || `код ${result.exitCode}`);
	}
	const json = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
	if (op === 'cf-md-object-enums') {
		enumsBySchema.set(schema, json);
		return json;
	}
	// Ключ несёт время правки файла, поэтому устаревшие записи не переиспользуются, а только копятся.
	if (readCache.size >= READ_CACHE_LIMIT) {
		readCache.delete(readCache.keys().next().value as string);
	}
	readCache.set(key, json);
	return json;
}

/**
 * Пересобирает показ с черновиком правок, ничего не записывая.
 *
 * Нужно свойствам, от которых зависит состав строк: выбрали тип - под ним появились
 * его квалификаторы, ещё до записи.
 *
 * @param context - Контекст расширения
 * @param target - Что выделено
 * @param model - Открытые свойства
 * @param edits - Черновик правок из палитры
 * @returns Свойства с учётом черновика
 */
async function previewProperties(
	context: vscode.ExtensionContext,
	target: PaletteTarget,
	model: ReadResult,
	edits: Readonly<Record<string, string>>
): Promise<PropertyPaletteState | undefined> {
	if (!target.child) {
		return state(target, { ...model, dto: applyPaletteEdits(model.dto, model.tabs, edits) });
	}
	const withEdits = await childObjectDto(context, target, edits);
	const fresh = await readProperties(context, target, withEdits);
	return state(target, fresh);
}

/**
 * Пишет правки той же операцией, что и панель-вкладка, и отдаёт свойства из перечитанного файла.
 *
 * Правки ложатся на то, что сейчас в файле: показанное могло устареть после правки из дерева.
 */
async function writeProperties(
	context: vscode.ExtensionContext,
	target: PaletteTarget,
	{ tabs, schema, choice: shownChoice }: ReadResult,
	edits: Readonly<Record<string, string>>
): Promise<PropertyPaletteState> {
	const runtime = await ensureMdSparrowRuntime(context);
	const scalarEdits = Object.fromEntries(Object.entries(edits).filter(([key]) => !isChoiceEdit(key)));
	const operations: MdSparrowParams[] = [];
	if (Object.keys(edits).some(isChoiceEdit)) {
		const childParams = childChoiceParams(target, schema);
		const before = await readChildChoice(runtime, target, schema);
		if (!before || !childParams || !shownChoice) {
			throw new Error('Свойства выбора и заполнения этого узла недоступны.');
		}
		const choice = choiceEdits(before, shownChoice.generation, edits);
		operations.push({ ...childParams, op: 'cf-md-child-choice-set', payloadJson: JSON.stringify(choice) });
	}
	if (Object.keys(scalarEdits).length > 0 && target.child && shownChoice) {
		const { name, tabularSection, nodeKind } = target.child;
		const kind = nodeKind === 'tabularAttribute' ? 'attributes' : childNodeDtoList(nodeKind);
		const object = await readJson(runtime, 'cf-md-object-get', target, schema);
		const child = kind && childRecord(object, kind, name, tabularSection);
		if (!child) {
			throw new Error(`В объекте больше нет узла «${name}».`);
		}
		operations.push({
			op: 'cf-md-object-patch', objectXml: target.filePath, schemaVersion: schema,
			payloadJson: JSON.stringify({
				fields: {}, synonyms: [], children: [{ kind, name, tabularSection, fields: childFieldsPatch(child, scalarEdits) }],
			}),
		});
	} else if (Object.keys(scalarEdits).length > 0) {
		const next = target.child
			? await childObjectDto(context, target, scalarEdits)
			: applyPaletteEdits(await readJson(runtime, target.readOp, target, schema), tabs, scalarEdits);
		operations.push({
			op: target.writeOp,
			[target.pathField]: target.filePath,
			schemaVersion: schema,
			payloadJson: JSON.stringify(next),
		});
	}
	if (operations.length === 0) {
		throw new Error('Нет изменений для записи.');
	}
	const written = await runMdSparrowParamsMutation(
		runtime, operations.length === 1 ? operations[0] : { op: 'batch', operations }, { cwd: target.cwd }
	);
	if (written.exitCode !== 0) {
		throw new Error(written.stderr.trim() || written.stdout.trim() || `код ${written.exitCode}`);
	}
	const fresh = await readProperties(context, target);
	return state(target, fresh);
}

/**
 * DTO объекта с правкой узла состава.
 *
 * Свойства узла живут в списке DTO объекта, поэтому объект перечитывается целиком: писать надо
 * его, а не отдельный узел.
 */
async function childObjectDto(
	context: vscode.ExtensionContext,
	target: PaletteTarget,
	edits: Readonly<Record<string, string>>
): Promise<Record<string, unknown>> {
	const child = target.child;
	const list = child?.nodeKind === 'tabularAttribute' ? 'attributes' : child ? childNodeDtoList(child.nodeKind) : undefined;
	if (!child || !list) {
		throw new Error('свойства этого узла не записываются');
	}
	const schema = await mdSparrowSchemaFlagFromConfigurationXml(target.schemaFrom);
	const runtime = await ensureMdSparrowRuntime(context);
	const objectDto = await readJson(runtime, 'cf-md-object-get', target, schema);
	const next = applyChildNodeEdits(objectDto, list, child.name, edits, child.tabularSection);
	if (!next) {
		throw new Error(`в объекте больше нет узла ${child.name}`);
	}
	return next;
}
