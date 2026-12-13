/**
 * Отбор объектов дерева метаданных по подсистемам.
 *
 * Дерево подсистем и их состав читает md-sparrow одной операцией `cf-md-subsystem-tree`:
 * вложенность берётся из XML, а не угадывается по раскладке каталогов.
 * @module metadataSubsystemFilter
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { logger } from '../../shared/logger';
import { directoryKey } from '../../shared/projectLayout';
import { ensureMdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowParamsRead } from './mdSparrowParams';
import { mdSparrowSchemaFlagFromConfigurationXml } from './mdSparrowSchemaVersion';
import type { MetadataTreeDataProvider } from './metadataTreeView';

const log = logger.scope('метаданные');

/** Узел дерева подсистем, как его отдаёт md-sparrow. */
export interface SubsystemNode {
	readonly name: string;
	readonly xmlPath: string;
	readonly contentRefs: readonly string[];
	readonly children: readonly SubsystemNode[];
}

/** У разных конфигураций могут совпадать и имена подсистем, и ссылки состава. */
export interface SubsystemRoot extends SubsystemNode {
	readonly sourceId: string;
	readonly sourceLabel: string;
}

export interface SubsystemFilterOptions {
	/** Включать объекты из подчинённых подсистем. */
	readonly includeNested: boolean;
	/** Включать объекты из родительских подсистем. */
	readonly includeParents: boolean;
}

export interface SubsystemFilterResult {
	readonly caption: string;
	readonly members: ReadonlyMap<string, ReadonlySet<string>>;
	readonly subsystemPaths: ReadonlySet<string>;
}

const CLI_ERR_PREVIEW = 500;

/**
 * Читает подсистемы всех источников проекта одной операцией на источник.
 */
export async function loadSubsystemTrees(
	context: vscode.ExtensionContext,
	treeProvider: MetadataTreeDataProvider
): Promise<SubsystemRoot[]> {
	const cached = treeProvider.getCachedTree();
	const workspaceRoot = treeProvider.projectRoot;
	if (!cached || !workspaceRoot) {
		return [];
	}
	const runtime = await ensureMdSparrowRuntime(context);
	const out: SubsystemRoot[] = [];
	for (const source of cached.sources) {
		if (!source.configurationXmlRelativePath || source.schemaSupported === false) {
			continue;
		}
		const configurationXml = path.join(workspaceRoot, source.configurationXmlRelativePath);
		const metadataRoot = source.metadataRootRelativePath
			? path.join(workspaceRoot, source.metadataRootRelativePath)
			: path.dirname(configurationXml);
		try {
			const schema = await mdSparrowSchemaFlagFromConfigurationXml(configurationXml);
			const res = await runMdSparrowParamsRead(
				runtime,
				{ op: 'cf-md-subsystem-tree', configurationXml, schemaVersion: schema },
				{ cwd: metadataRoot }
			);
			if (res.exitCode !== 0) {
				log.error(`подсистемы: ${(res.stderr.trim() || res.stdout.trim()).slice(0, CLI_ERR_PREVIEW)}`);
				continue;
			}
			const nodes = JSON.parse(res.stdout.trim()) as SubsystemNode[];
			if (Array.isArray(nodes)) {
				out.push(...nodes.map((node) => ({ ...node, sourceId: source.id, sourceLabel: source.label })));
			}
		} catch (e) {
			log.error(`подсистемы: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	return out;
}

/** Узлы индексируются по пути описания, включая всю ветку вложенных подсистем. */
export function subsystemPaths(roots: readonly SubsystemNode[]): Map<string, string> {
	const paths = new Map<string, string>();
	const visit = (node: SubsystemNode) => {
		paths.set(directoryKey(node.xmlPath), node.xmlPath);
		node.children.forEach(visit);
	};
	roots.forEach(visit);
	return paths;
}

/** Включаем в дерево путь к выбранному узлу, даже если состав родителей не нужен. */
export function computeSubsystemFilter(
	roots: readonly SubsystemRoot[],
	checkedPaths: ReadonlySet<string>,
	options: SubsystemFilterOptions
): SubsystemFilterResult | undefined {
	if (!checkedPaths.size) {
		return undefined;
	}
	const members = new Map<string, Set<string>>();
	const paths = new Set<string>();
	const selected: string[] = [];
	for (const root of roots) {
		const refs = members.get(root.sourceId) ?? new Set<string>();
		const visit = (node: SubsystemNode, inherited: boolean): boolean => {
			const checked = checkedPaths.has(node.xmlPath);
			if (checked) {
				selected.push(node.name);
			}
			const include = checked || inherited;
			let childSelected = false;
			for (const child of node.children) {
				if (visit(child, include && options.includeNested)) {
					childSelected = true;
				}
			}
			if (include || childSelected) {
				paths.add(directoryKey(node.xmlPath));
			}
			if (include || (childSelected && options.includeParents)) {
				for (const ref of node.contentRefs) {
					refs.add(ref.trim().replaceAll('\\', '/'));
				}
			}
			return include || childSelected;
		};
		if (visit(root, false)) {
			members.set(root.sourceId, refs);
		}
	}
	if (!selected.length) {
		return undefined;
	}
	return {
		caption: selected.length === 1 ? `подсистема «${selected[0]}»` : `подсистемы (${selected.length})`,
		members,
		subsystemPaths: paths,
	};
}
