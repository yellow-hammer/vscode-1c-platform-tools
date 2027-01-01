import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { revealReference } from '../editors/openPanels';
import type { PropertyPaletteViewProvider } from '../properties/propertyPaletteView';
import { logger } from '../../shared/logger';
import { directoryKey } from '../../shared/projectLayout';
import { formContentFileOf, formModuleNextTo } from '../../shared/objectPaths';
import type { FormContentDto } from './formViewerPanel';
import type { MdSparrowParams } from './mdSparrowParams';
import {
	MetadataLeafTreeItem, MetadataObjectNodeTreeItem, MetadataObjectSectionTreeItem, MetadataSourceTreeItem, MetadataTreeDataProvider, normalizeMetadataObjectType,
	objectChildFromFilePath, objectModuleFilePath,
} from './metadataTreeView';
import { bslOffsets, formReferences, propertyReferences, kindLabel, targetLabel, type ReferencePoint, ReferenceTarget } from './referenceMatcher';

const log = logger.scope('metadataReferences');

const moduleLabels: Record<string, string> = {
	ObjectModule: 'Модуль объекта', ManagerModule: 'Модуль менеджера', Module: 'Модуль',
	RecordSetModule: 'Модуль набора записей', ValueManagerModule: 'Модуль менеджера значения',
	ManagedApplicationModule: 'Модуль управляемого приложения', OrdinaryApplicationModule: 'Модуль обычного приложения',
	SessionModule: 'Модуль сеанса', ExternalConnectionModule: 'Модуль внешнего соединения', CommandModule: 'Модуль команды',
};

export interface MetadataReference {
	file: string;
	line?: number;
	column?: number;
	offset: number;
	text: string;
	location?: string;
	point?: ReferencePoint;
	editor?: 'openProperties' | 'openForm' | 'openDcs';
}

export interface ReferenceContext {
	tree: MetadataTreeDataProvider;
	palette: PropertyPaletteViewProvider;
	read: (leaf: MetadataLeafTreeItem | MetadataSourceTreeItem, params: MdSparrowParams) => Promise<unknown>;
}

export function referenceTarget(node: MetadataLeafTreeItem | MetadataObjectNodeTreeItem): ReferenceTarget {
	const child = node instanceof MetadataObjectNodeTreeItem ? node : undefined;
	const owner = node instanceof MetadataLeafTreeItem ? node : node.owner;
	return {
		kind: normalizeMetadataObjectType(owner.objectType), owner: owner.name,
		member: child?.name, memberKind: child?.nodeKind, section: child?.tabularSectionName,
	};
}

async function referenceChild(tree: MetadataTreeDataProvider, leaf: MetadataLeafTreeItem, point: ReferencePoint) {
	const sections = await tree.getChildren(leaf);
	const section = sections.find((item) => item instanceof MetadataObjectSectionTreeItem && item.sectionKind === point.section);
	if (!section) {
		return undefined;
	}
	let parent = section;
	for (const name of point.names) {
		const children = await tree.getChildren(parent);
		const child = children.find((item) => item instanceof MetadataObjectNodeTreeItem && item.name === name);
		if (!child) {
			return undefined;
		}
		parent = child;
	}
	return parent instanceof MetadataObjectNodeTreeItem ? parent : undefined;
}

export async function openReference({ tree, palette }: ReferenceContext, root: string, hit: MetadataReference, length: number): Promise<void> {
	const file = path.join(root, hit.file);
	if (hit.line !== undefined && hit.column !== undefined && /\.bsl$/i.test(file)) {
		const start = new vscode.Position(hit.line, hit.column);
		const selection = new vscode.Range(start, start.translate(0, length));
		await vscode.window.showTextDocument(vscode.Uri.file(file), { selection });
		return;
	}
	const node = await tree.findNodeForFile(file);
	if (!(node instanceof MetadataLeafTreeItem || node instanceof MetadataObjectNodeTreeItem || node instanceof MetadataSourceTreeItem)) {
		throw new Error('Объект не найден в дереве метаданных.');
	}
	if (!hit.editor) {
		throw new Error('Для ссылки не найден редактор.');
	}
	const point = hit.point;
	const inStructure = point && /^type/i.test(point.key) && ['attributes', 'tabularSections', 'dimensions', 'resources'].includes(point.section);
	if (point && !inStructure && node instanceof MetadataLeafTreeItem && hit.editor === 'openProperties' && point.names.length) {
		const child = await referenceChild(tree, node, point);
		if (child) {
			await vscode.commands.executeCommand('1c-platform-tools.metadata.openProperties', child);
			palette.focusProperty('metadataTree', /^type/i.test(point.key) ? 'types' : point.key);
			return;
		}
	}
	await vscode.commands.executeCommand('1c-platform-tools.metadata.' + hit.editor, node);
	if (point) {
		if (hit.editor === 'openForm' || hit.editor === 'openDcs') {
			revealReference(hit.editor === 'openForm' ? 'form' : 'dcsEditor', file, point);
		} else if (node instanceof MetadataSourceTreeItem) {
			revealReference('sourceProperties', file, point);
		} else if (node instanceof MetadataLeafTreeItem && node.resourceUri) {
			revealReference('objectProperties', node.resourceUri.fsPath, point);
		}
	}
}

export function moduleReferences(text: string, target: ReferenceTarget, file: string, objectModule: boolean, formObject: boolean): MetadataReference[] {
	const hits: MetadataReference[] = [];
	const length = (target.member ?? target.owner).length;
	let line = 0;
	let left = 0;
	let scanned = 0;
	for (const start of bslOffsets(text, target, objectModule, formObject)) {
		for (let i = scanned; i < start; i++) {
			if (text[i] === '\n') {
				line++;
				left = i + 1;
			}
		}
		scanned = start;
		const prefix = text.slice(Math.max(left, start - 65), start).trimStart();
		const suffix = text.slice(start, start + length + 100).split(/\r?\n/, 1)[0].trimEnd();
		hits.push({ file, line, column: start - left, offset: prefix.length, text: prefix + suffix });
	}
	return hits;
}

function ownerFor(owners: ReadonlyMap<string, MetadataLeafTreeItem>, absolute: string): MetadataLeafTreeItem | undefined {
	let key = directoryKey(absolute);
	while (key !== path.dirname(key)) {
		const owner = owners.get(key);
		if (owner) {
			return owner;
		}
		key = path.dirname(key);
	}
	return undefined;
}

async function inspect(file: string, absolute: string, text: string, target: ReferenceTarget, context: ReferenceContext,
	owners: ReadonlyMap<string, MetadataLeafTreeItem>): Promise<MetadataReference[]> {
	const module = /\.bsl$/i.test(file);
	if (target.kind === 'Role' && !target.member && /(?:^|[\\/])Configuration\.(xml|mdo)$/i.test(file)) {
		const source = await context.tree.findNodeForFile(absolute);
		if (source instanceof MetadataSourceTreeItem) {
			const model = await context.read(source, { op: 'cf-configuration-properties-get', configurationXml: absolute }) as
				{ defaultRoles?: string[] };
			const role = model.defaultRoles?.find((value) => value.replace(/^Role\./i, '').toLowerCase() === target.owner.toLowerCase());
			if (role) {
				const text = 'Основные роли · ' + target.owner;
				const point = { section: 'defaultRoles', names: [], key: 'defaultRoles', value: role };
				return [{ file, text, point, location: 'Конфигурация.' + String(source.label), editor: 'openProperties', offset: text.length - target.owner.length }];
			}
		}
		return [];
	}
	const mentionsOwner = text.toLowerCase().includes(target.owner.toLowerCase());
	if (module && (!target.member || mentionsOwner && !/(?:ЭтотОбъект|ThisObject|Объект|Object)\s*\./iu.test(text))) {
		return moduleReferences(text, target, file, false, false);
	}
	if (!mentionsOwner && !/[\\/](?:Form\.(?:xml|form)|(?:Object)?Module\.bsl)$/i.test(file)) {
		return [];
	}
	const leaf = ownerFor(owners, absolute);
	const objectXml = leaf?.resourceUri?.fsPath;
	if (!leaf || !objectXml) {
		return module ? moduleReferences(text, target, file, false, false) : [];
	}
	const kind = normalizeMetadataObjectType(leaf.objectType);
	const own = kind === target.kind && leaf.name.toLowerCase() === target.owner.toLowerCase();
	const child = objectChildFromFilePath(objectXml, absolute);
	const form = child?.sectionKind === 'forms' || kind === 'CommonForm' ? formContentFileOf(objectXml, child?.name) : undefined;
	if (module) {
		let formObject = false;
		if (own && form && directoryKey(absolute) === directoryKey(formModuleNextTo(form)) && /(?:Объект|Object)\s*\./iu.test(text)) {
			const model = await context.read(leaf, { op: 'cf-form-content-get', formXml: form }) as FormContentDto;
			formObject = Boolean(model.attributes?.some((attribute) => attribute.main && !attribute.mainTable &&
				!attribute.dynamicList && /^(Объект|Object)$/iu.test(attribute.name ?? '')));
		}
		return moduleReferences(text, target, file, own && directoryKey(absolute) === directoryKey(objectModuleFilePath(objectXml, 'object')), formObject);
	}
	if (!mentionsOwner && !own) {
		return [];
	}
	let descriptions: ReferencePoint[];
	let editor: MetadataReference['editor'] = 'openProperties';
	if (form && directoryKey(form) === directoryKey(absolute)) {
		editor = 'openForm';
		const content = await context.read(leaf, { op: 'cf-form-content-get', formXml: form });
		descriptions = formReferences(content as FormContentDto, target, own);
	} else if (directoryKey(absolute) === directoryKey(objectXml)) {
		const structure = await context.read(leaf, { op: 'cf-md-object-structure-get', objectXml });
		const properties = await context.read(leaf, { op: 'cf-md-object-get', objectXml });
		descriptions = propertyReferences([structure, properties], target);
	} else if (kind === 'Role' && /[\\/]Rights\.xml$/i.test(file)) {
		const rights = await context.read(leaf, { op: 'cf-role-rights-get', objectXml }) as { objects?: { name: string }[] };
		descriptions = propertyReferences({ rightsRefs: rights.objects?.map((row) => row.name) }, target);
	} else if ((child?.sectionKind === 'templates' || kind === 'CommonTemplate') && /[\\/]Template\.(xml|dcs)$/i.test(file)) {
		editor = 'openDcs';
		descriptions = propertyReferences(await context.read(leaf, { op: 'cf-dcs-info', objectXml: absolute }), target);
	} else {
		return [];
	}
	const location = [kindLabel(kind), leaf.name, child && (editor === 'openForm' ? 'Форма' : 'Макет'), child?.name].filter(Boolean).join('.');
	const labels: Record<string, string> = {
		DataPath: 'Путь к данным', FooterDataPath: 'Путь к данным подвала', mainTable: 'Основная таблица',
		types: 'Тип', typeSets: 'Тип', type: 'Тип', query: 'Запрос', queryText: 'Запрос', contentRefs: 'Состав',
		rightsRefs: 'Права', basedOn: 'Ввод на основании', owners: 'Владельцы', inputByString: 'Ввод по строке',
		defaultObjectForm: 'Основная форма объекта', defaultListForm: 'Основная форма списка', choiceForm: 'Форма выбора',
	};
	const groups: Record<string, string> = { attributes: 'Реквизит', tabularSections: 'Табличная часть', items: 'Элемент',
		dimensions: 'Измерение', resources: 'Ресурс', parameters: 'Параметр', dataSets: 'Набор данных' };
	return descriptions.map((point) => {
		const field = labels[point.key] ?? (/Form$/.test(point.key) ? 'Форма' : 'Свойство');
		const names = point.names.join(point.section === 'tabularSections' ? ' · Реквизит ' : '.');
		const place = [groups[point.section], names].filter(Boolean).join(' ');
		const text = [field, targetLabel(target)].join(' · ');
		return { file, location: [location, place].filter(Boolean).join(' · '), editor, point, text,
			offset: text.length - (target.member ?? target.owner).length };
	});
}

/** Текстовый отбор сокращает количество обращений к md-sparrow. Результаты даёт только проверка модели или кода. */
export async function collectReferences(root: string, target: ReferenceTarget, context: ReferenceContext, token: vscode.CancellationToken,
	report: (batch: MetadataReference[], skipped: number) => void): Promise<void> {
	const paths = await vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*.{bsl,xml,mdo,form,dcs}'),
		new vscode.RelativePattern(root, '**/{.git,node_modules,.vscode-test}/**'), undefined, token);
	const dirty = new Map(vscode.workspace.textDocuments.filter((doc) => doc.isDirty).map((doc) => [doc.uri.toString(), doc]));
	const decoder = new TextDecoder();
	const owners = context.tree.fileOwners();
	const name = (target.member ?? target.owner).toLowerCase();
	let skipped = 0;
	let batch: MetadataReference[] = [];
	let last = Date.now();
	for (const uri of paths) {
		if (token.isCancellationRequested) {
			return;
		}
		const file = path.relative(root, uri.fsPath);
		try {
			const text = dirty.get(uri.toString())?.getText() ?? decoder.decode(await readFile(uri.fsPath));
			if (text.toLowerCase().includes(name)) {
				const hits = await inspect(file, uri.fsPath, text, target, context, owners);
				if (hits.length && /\.bsl$/i.test(file)) {
					const owner = ownerFor(owners, uri.fsPath);
					const child = owner?.resourceUri && objectChildFromFilePath(owner.resourceUri.fsPath, uri.fsPath);
					const module = path.basename(file, path.extname(file));
					const form = child?.sectionKind === 'forms';
					const address = [owner && kindLabel(normalizeMetadataObjectType(owner.objectType)), owner?.name,
						form && 'Форма', child?.name].filter(Boolean).join('.');
					const label = form ? 'Модуль формы' : moduleLabels[module] ?? module;
					for (const hit of hits) {
						hit.location = [address, label, 'строка ' + ((hit.line ?? 0) + 1)].filter(Boolean).join(' · ');
					}
				}
				for (const hit of hits) {
					batch.push(hit);
				}
			}
		} catch (error) {
			skipped++;
			log.warn('Не удалось проверить файл при поиске ссылок: ' + uri.fsPath + ' ' + String(error));
		}
		if (Date.now() - last > 300) {
			report(batch, skipped);
			batch = [];
			last = Date.now();
		}
	}
	report(batch, skipped);
}
