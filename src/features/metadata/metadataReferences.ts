import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { logger } from '../../shared/logger';
import { directoryKey } from '../../shared/projectLayout';
import { formContentFileOf, formModuleNextTo } from '../../shared/objectPaths';
import type { FormContentDto } from './formViewerPanel';
import type { MdSparrowParams } from './mdSparrowParams';
import {
	MetadataLeafTreeItem, MetadataObjectNodeTreeItem, MetadataSourceTreeItem, MetadataTreeDataProvider, normalizeMetadataObjectType,
	objectChildFromFilePath, objectModuleFilePath,
} from './metadataTreeView';
import { bslOffsets, formReferences, propertyReferences, type ReferencePoint, ReferenceTarget } from './referenceMatcher';

const log = logger.scope('metadataReferences');

export interface MetadataReference {
	file: string;
	line?: number;
	column?: number;
	offset: number;
	text: string;
	location?: string;
	editor?: 'openProperties' | 'openForm' | 'openDcs';
}

export interface ReferenceContext {
	tree: MetadataTreeDataProvider;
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

export async function openReference(tree: MetadataTreeDataProvider, root: string, hit: MetadataReference, length: number): Promise<void> {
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
	await vscode.commands.executeCommand('1c-platform-tools.metadata.' + hit.editor, node);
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
				const text = 'Основные роли · ' + role;
				return [{ file, text, location: String(source.label), editor: 'openProperties', offset: text.length - target.owner.length }];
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
		descriptions = propertyReferences({ contentRefs: rights.objects?.map((row) => row.name) }, target);
	} else if ((child?.sectionKind === 'templates' || kind === 'CommonTemplate') && /[\\/]Template\.(xml|dcs)$/i.test(file)) {
		editor = 'openDcs';
		descriptions = propertyReferences(await context.read(leaf, { op: 'cf-dcs-info', objectXml: absolute }), target);
	} else {
		return [];
	}
	const location = [kind, leaf.name, child?.name].filter(Boolean).join('.');
	const name = (target.member ?? target.owner).toLowerCase();
	return descriptions.map(({ value: description }) => ({
		file, location, editor, text: description, offset: description.toLowerCase().lastIndexOf(name),
	}));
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
