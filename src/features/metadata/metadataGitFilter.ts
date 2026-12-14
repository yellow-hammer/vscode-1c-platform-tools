import * as path from 'node:path';
import * as vscode from 'vscode';
import { logger } from '../../shared/logger';
import { directoryKey, sameOrUnder } from '../../shared/projectLayout';
import type { MetadataFilterViewProvider } from './metadataFilterView';
import type { MetadataTreeDataProvider } from './metadataTreeView';

interface GitChange {
	readonly uri: vscode.Uri;
	readonly originalUri?: vscode.Uri;
	readonly renameUri?: vscode.Uri;
}

export interface GitChanges {
	readonly indexChanges: readonly GitChange[];
	readonly workingTreeChanges: readonly GitChange[];
	readonly untrackedChanges?: readonly GitChange[];
	readonly mergeChanges: readonly GitChange[];
}

interface Repository {
	readonly rootUri: vscode.Uri;
	readonly state: GitChanges & { readonly onDidChange: vscode.Event<void> };
}

interface GitExtension {
	readonly enabled: boolean;
	readonly onDidChangeEnablement: vscode.Event<boolean>;
	getAPI(version: 1): {
		readonly repositories: readonly Repository[];
		readonly onDidOpenRepository: vscode.Event<Repository>;
		readonly onDidCloseRepository: vscode.Event<Repository>;
	};
}

/** Файл описания и каталоги его владельцев. Обходим только пути из состояния Git. */
export function changedPaths(root: string, states: readonly GitChanges[]): ReadonlySet<string> {
	const paths = new Set<string>();
	const rootKey = directoryKey(root);
	function add(uri: vscode.Uri | undefined): void {
		if (!uri) {
			return;
		}
		let key = directoryKey(uri.fsPath);
		if (paths.has(key) || !sameOrUnder(key, rootKey)) {
			return;
		}
		while (key !== rootKey && !paths.has(key)) {
			paths.add(key);
			key = path.dirname(key);
		}
	}

	for (const state of states) {
		for (const changes of [state.indexChanges, state.workingTreeChanges, state.untrackedChanges ?? [], state.mergeChanges]) {
			for (const change of changes) {
				add(change.uri);
				add(change.originalUri);
				add(change.renameUri);
			}
		}
	}
	return paths;
}

/** Git нужен только после открытия панели. Состояние репозиториев слушаем на время отбора. */
export function registerMetadataGitFilter(
	context: vscode.ExtensionContext,
	tree: MetadataTreeDataProvider,
	panel: MetadataFilterViewProvider
): void {
	const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
	if (!extension) {
		return;
	}
	let git: ReturnType<GitExtension['getAPI']> | undefined;
	let root = tree.projectRoot;
	let listener: vscode.Disposable | undefined;
	let repositories: vscode.Disposable | undefined;
	let started = false;

	function sync(checked = tree.gitFilterActive): void {
		listener?.dispose();
		const project = root;
		const repos = project ? git?.repositories.filter(({ rootUri }) =>
			sameOrUnder(project, rootUri.fsPath) || sameOrUnder(rootUri.fsPath, project)
		) : undefined;
		if (!project || !repos?.length || !checked) {
			panel.showGitFilter(repos?.length ? false : undefined);
			tree.setGitFilter(undefined);
			return;
		}
		const update = () => tree.setGitFilter(changedPaths(project, repos.map((repo) => repo.state)));
		listener = vscode.Disposable.from(...repos.map((repo) => repo.state.onDidChange(update)));
		panel.showGitFilter(true);
		update();
	}

	const start = async (): Promise<void> => {
		started = true;
		try {
			const api = await extension.activate();
			const bind = () => {
				repositories?.dispose();
				git = api.enabled ? api.getAPI(1) : undefined;
				if (git) {
					repositories = vscode.Disposable.from(
						git.onDidOpenRepository(() => sync()),
						git.onDidCloseRepository(() => sync())
					);
				}
				sync();
			};
			context.subscriptions.push(api.onDidChangeEnablement(bind));
			bind();
		} catch (error) {
			logger.scope('метаданные').warn(`Git: ${String(error)}`);
		}
	};

	context.subscriptions.push(
		panel.gitFilter,
		panel.gitFilter.event((checked) => {
			if (!started && checked === undefined) {
				void start();
			} else {
				sync(checked);
			}
		}),
		tree.onDidChangeTreeData(() => {
			if (root !== tree.projectRoot) {
				root = tree.projectRoot;
				sync(false);
			}
		}),
		new vscode.Disposable(() => {
			listener?.dispose();
			repositories?.dispose();
		})
	);
}
