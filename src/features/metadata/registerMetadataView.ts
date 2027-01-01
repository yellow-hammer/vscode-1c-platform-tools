import * as vscode from 'vscode';
import { registerMetadataGitFilter } from './metadataGitFilter';
import {
	MetadataLeafTreeItem,
	MetadataSourceTreeItem,
	MetadataTreeDataProvider,
} from './metadataTreeView';
import { OneScriptGroupTreeItem, OneScriptTasksGroupTreeItem } from './oneScriptPackageTree';
import { METADATA_SEARCH_VIEW_ID, MetadataSearchViewProvider } from './metadataSearchView';
import { METADATA_FILTERS_VIEW_ID, MetadataFilterViewProvider, type FilterSelection } from './metadataFilterView';
import { computeSubsystemFilter, loadSubsystemTrees } from './metadataSubsystemFilter';
import { bindProjectDescription } from '../projects/projectViewDescription';
import { registerMetadataLibrariesView } from './metadataLibrariesView';

/** Отмеченные подсистемы применяются сразу: пустой набор снимает отбор. */
function applyFilterSelection(metadataTreeProvider: MetadataTreeDataProvider, selection: FilterSelection): void {
	const filter = computeSubsystemFilter(selection.roots, selection.checkedPaths, selection);
	if (filter) {
		metadataTreeProvider.setSubsystemFilter(filter);
	} else {
		metadataTreeProvider.clearSubsystemFilter();
	}
}

/** Действующий отбор по подсистемам виден над деревом и включает кнопку сброса. */
function bindSubsystemFilterMessage(
	metadataTreeProvider: MetadataTreeDataProvider,
	metadataTreeView: vscode.TreeView<vscode.TreeItem>
): vscode.Disposable {
	let shown = '';
	return metadataTreeProvider.onDidChangeTreeData(() => {
		const subsystem = metadataTreeProvider.getSubsystemFilterCaption();
		const caption = [subsystem, metadataTreeProvider.gitFilterActive ? 'изменения Git' : undefined].filter(Boolean).join(', ');
		if (caption === shown) {
			return;
		}
		shown = caption;
		metadataTreeView.message = caption ? `Отбор: ${caption}` : undefined;
		void vscode.commands.executeCommand(
			'setContext',
			'1c-platform-tools.metadata.subsystemFilterActive',
			subsystem !== undefined
		);
	});
}

export interface MetadataViewRegistration {
	metadataTreeProvider: MetadataTreeDataProvider;
	metadataTreeView: vscode.TreeView<vscode.TreeItem>;
	metadataSearchProvider: MetadataSearchViewProvider;
	metadataFilterProvider: MetadataFilterViewProvider;
}

/** Идентификатор узла верхнего уровня, чьё раскрытие запоминается. */
function expandedNodeId(element: unknown): string | undefined {
	if (element instanceof MetadataSourceTreeItem) {
		return element.sourceId;
	}
	if (element instanceof OneScriptGroupTreeItem || element instanceof OneScriptTasksGroupTreeItem) {
		return element.expansionId;
	}
	return undefined;
}

/**
 * Регистрирует tree view панели «1С: Метаданные» и базовые UI-контексты выбора.
 */
export function registerMetadataView(
	context: vscode.ExtensionContext
): MetadataViewRegistration {
	const metadataTreeProvider = new MetadataTreeDataProvider(context);
	const metadataTreeView = vscode.window.createTreeView('1c-platform-tools-metadata-tree', {
		treeDataProvider: metadataTreeProvider,
		showCollapseAll: true,
	});
	context.subscriptions.push(
		metadataTreeView,
		bindProjectDescription(metadataTreeView),
		metadataTreeProvider.onDidChangeReadErrors((active) => {
			void vscode.commands.executeCommand('setContext', '1c-platform-tools.metadata.hasReadErrors', active);
		}),
		bindSubsystemFilterMessage(metadataTreeProvider, metadataTreeView),
		registerMetadataLibrariesView(context),
		vscode.workspace.onDidSaveTextDocument(({ uri }) => {
			if (uri.scheme === 'file' && uri.fsPath.endsWith('ObjectModule.bsl')) {
				metadataTreeProvider.refreshExternalModule(uri.fsPath);
			}
		})
	);
	// Раскрытие верхнего уровня переживает обновление дерева: оно перестраивается целиком.
	context.subscriptions.push(
		metadataTreeView.onDidExpandElement((e) => {
			const id = expandedNodeId(e.element);
			if (id !== undefined) {
				metadataTreeProvider.rememberSourceExpanded(id, true);
			}
		}),
		metadataTreeView.onDidCollapseElement((e) => {
			const id = expandedNodeId(e.element);
			if (id !== undefined) {
				metadataTreeProvider.rememberSourceExpanded(id, false);
			}
			metadataTreeProvider.refreshFailedRead(e.element);
		})
	);

	const metadataSearchProvider = new MetadataSearchViewProvider(
		context.extensionUri,
		(query) => {
			metadataTreeProvider.setTextFilter(query);
		},
		() => metadataTreeProvider.getTextFilter() ?? ''
	);
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(METADATA_SEARCH_VIEW_ID, metadataSearchProvider)
	);

	const metadataFilterProvider = new MetadataFilterViewProvider(
		context,
		() => loadSubsystemTrees(context, metadataTreeProvider),
		(selection) => applyFilterSelection(metadataTreeProvider, selection),
		(roots) => metadataTreeProvider.setSubsystems(roots)
	);
	let lastTree = metadataTreeProvider.getCachedTree();
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(METADATA_FILTERS_VIEW_ID, metadataFilterProvider),
		// Смена отбора тоже перерисовывает дерево, но не меняет исходный состав.
		metadataTreeProvider.onDidChangeTreeData(() => {
			const tree = metadataTreeProvider.getCachedTree();
			if (tree !== lastTree) {
				lastTree = tree;
				void metadataFilterProvider.refresh();
			}
		})
	);

	registerMetadataGitFilter(context, metadataTreeProvider, metadataFilterProvider, metadataTreeView);

	const syncMetadataCatalogSelectionContext = (): void => {
		const has = metadataTreeView.selection.some(
			(selection) =>
				selection instanceof MetadataLeafTreeItem &&
				selection.objectType === 'Catalog'
		);
		void vscode.commands.executeCommand(
			'setContext',
			'1c-platform-tools.metadata.catalogSelected',
			has
		);

		const hasSubsystem = metadataTreeView.selection.some(
			(selection) =>
				selection instanceof MetadataLeafTreeItem &&
				selection.objectType === 'Subsystem'
		);
		void vscode.commands.executeCommand(
			'setContext',
			'1c-platform-tools.metadata.subsystemSelected',
			hasSubsystem
		);
	};

	void vscode.commands.executeCommand(
		'setContext',
		'1c-platform-tools.metadata.catalogSelected',
		false
	);
	void vscode.commands.executeCommand(
		'setContext',
		'1c-platform-tools.metadata.subsystemSelected',
		false
	);
	void vscode.commands.executeCommand(
		'setContext',
		'1c-platform-tools.metadata.subsystemFilterActive',
		false
	);

	context.subscriptions.push(
		metadataTreeView.onDidChangeSelection(syncMetadataCatalogSelectionContext)
	);

	return { metadataTreeProvider, metadataTreeView, metadataSearchProvider, metadataFilterProvider };
}
