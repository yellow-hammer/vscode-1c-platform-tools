/**
 * Панель «Фильтры»: поле поиска и дерево подсистем с флажками — отбор дерева метаданных.
 * Строки повторяют дерево метаданных: тот же значок подсистемы и та же геометрия узлов.
 * Подсистемы и их состав приходят от md-sparrow одной операцией на источник.
 * @module metadataFilterView
 */
import * as vscode from 'vscode';
import { directoryKey } from '../../shared/projectLayout';
import { subsystemPaths, type SubsystemNode, type SubsystemRoot } from './metadataSubsystemFilter';
import { fillWebviewTemplate, loadWebviewTemplate } from '../../shared/webviewTemplate';

export const METADATA_FILTERS_VIEW_ID = '1c-platform-tools-metadata-filters';

/** Пауза перед применением: подсистемы отмечают пачкой, состав читаем один раз. */
const APPLY_DEBOUNCE_MS = 350;

export type FilterOptionKey = 'includeNested' | 'includeParents';

export interface FilterSelection {
	/** Прочитанное дерево подсистем: по нему считается состав отбора. */
	readonly roots: readonly SubsystemRoot[];
	/** Пути к XML отмеченных подсистем. */
	readonly checkedPaths: ReadonlySet<string>;
	readonly includeNested: boolean;
	readonly includeParents: boolean;
}

/** Узел дерева подсистем для webview: только то, что нужно нарисовать. */
interface SubsystemTreeNode {
	readonly key: string;
	readonly name: string;
	readonly children: SubsystemTreeNode[];
}

function toWebviewNodes(nodes: readonly SubsystemNode[]): SubsystemTreeNode[] {
	return [...nodes]
		.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
		.map((node) => ({ key: node.xmlPath, name: node.name, children: toWebviewNodes(node.children) }));
}

export class MetadataFilterViewProvider implements vscode.WebviewViewProvider {
	/** undefined запрашивает текущее состояние при открытии панели. */
	readonly gitFilter = new vscode.EventEmitter<boolean | undefined>();
	private _view: vscode.WebviewView | undefined;
	private _roots: SubsystemRoot[] = [];
	private _loading: Promise<void> | undefined;
	/** Дерево метаданных сменилось, пока подсистемы читались: прочитанное устарело. */
	private _reloadRequested = false;
	private _checked = new Set<string>();
	private readonly _options: Record<FilterOptionKey, boolean> = { includeNested: true, includeParents: false };
	private _applyTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(
		private readonly _context: vscode.ExtensionContext,
		private readonly _readSubsystems: () => Promise<SubsystemRoot[]>,
		private readonly _onSelectionChanged: (selection: FilterSelection) => void
	) {}

	get roots(): readonly SubsystemNode[] {
		return this._roots;
	}

	/** Контекстное меню выбирает ту же строку, что и флажок на панели. */
	async select(xmlPath: string): Promise<boolean> {
		if (this._loading) {
			await this._loading;
		} else if (!this._roots.length) {
			await this.refresh();
		}
		const path = subsystemPaths(this._roots).get(directoryKey(xmlPath));
		if (!path) {
			return false;
		}
		this._checked.clear();
		this._checked.add(path);
		this.apply();
		this.pushTree();
		return true;
	}

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this._view = view;
		view.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(this._context.extensionUri, 'resources')],
		};
		view.webview.html = await this.html(view.webview);
		view.webview.onDidReceiveMessage((msg: unknown) => this.onMessage(msg));
		view.onDidChangeVisibility(() => {
			if (view.visible) {
				void this.refresh();
			}
		});
		view.onDidDispose(() => {
			this._view = undefined;
		});
		void this.refresh();
	}

	/**
	 * Читает подсистемы через md-sparrow. Вызов во время чтения не запускает второе, а
	 * повторяет чтение после текущего: прочитанное по прежнему дереву не показывается.
	 */
	refresh(): Promise<void> {
		this._reloadRequested = true;
		this._loading ??= this.readWhileRequested().finally(() => {
			this._loading = undefined;
		});
		return this._loading;
	}

	private async readWhileRequested(): Promise<void> {
		while (this._reloadRequested) {
			this._reloadRequested = false;
			const roots = await this._readSubsystems();
			if (!this._reloadRequested) {
				this._roots = roots;
				if (this._checked.size) {
					const paths = subsystemPaths(roots);
					const selected = [...this._checked].map((path) => paths.get(directoryKey(path)));
					this._checked = new Set(selected.filter((path) => path !== undefined));
					this.apply();
				}
				this.pushTree();
			}
		}
	}

	showGitFilter(checked: boolean | undefined): void {
		void this._view?.webview.postMessage({ type: 'git', checked });
	}

	collapseAll(): void {
		void this._view?.webview.postMessage({ type: 'collapseAll' });
	}

	/** Снимает флажки и сбрасывает отбор. */
	clear(): void {
		this._checked.clear();
		this.apply();
		this.pushTree();
	}

	/**
	 * Сменился проект: флажки и подсистемы прежнего проекта убираются, отбор снимается
	 * сразу, без паузы перед применением.
	 */
	resetForProject(): void {
		this._roots = [];
		if (this._loading) {
			this._reloadRequested = true;
		}
		this.clear();
	}

	private onMessage(msg: unknown): void {
		if (typeof msg !== 'object' || msg === null) {
			return;
		}
		const message = msg as { type?: string; key?: string; checked?: boolean; option?: FilterOptionKey };
		if (message.type === 'toggle' && typeof message.key === 'string') {
			if (message.checked) {
				this._checked.add(message.key);
			} else {
				this._checked.delete(message.key);
			}
			this.scheduleApply();
			return;
		}
		if (message.type === 'option' && message.option) {
			this._options[message.option] = message.checked === true;
			this.scheduleApply();
			return;
		}
		if (message.type === 'git') {
			this.gitFilter.fire(message.checked === true);
			return;
		}
		if (message.type === 'ready') {
			this.gitFilter.fire(undefined);
			this.pushTree();
		}
	}

	private scheduleApply(): void {
		if (this._applyTimer) {
			clearTimeout(this._applyTimer);
		}
		this._applyTimer = setTimeout(() => this.apply(), APPLY_DEBOUNCE_MS);
	}

	private apply(): void {
		if (this._applyTimer) {
			clearTimeout(this._applyTimer);
			this._applyTimer = undefined;
		}
		this._onSelectionChanged({
			roots: this._roots,
			checkedPaths: new Set(this._checked),
			includeNested: this._options.includeNested,
			includeParents: this._options.includeParents,
		});
	}

	private pushTree(): void {
		if (!this._view) {
			return;
		}
		const labels = new Map<string, number>();
		for (const node of this._roots) {
			labels.set(node.name, (labels.get(node.name) ?? 0) + 1);
		}
		const roots = this._roots.map((node) => labels.get(node.name) === 1
			? node
			: { ...node, name: `${node.sourceLabel} / ${node.name}` });
		void this._view.webview.postMessage({
			type: 'tree',
			nodes: toWebviewNodes(roots),
			checked: [...this._checked],
			options: this._options,
		});
	}

	private iconUri(webview: vscode.Webview, ...parts: string[]): string {
		return webview.asWebviewUri(vscode.Uri.joinPath(this._context.extensionUri, 'resources', ...parts)).toString();
	}

	private async html(webview: vscode.Webview): Promise<string> {
		// Значок подсистемы — тот же файл, что и в дереве метаданных.
		const iconLight = this.iconUri(webview, 'metadata-tree-icons', 'subsystem.svg');
		const iconDark = this.iconUri(webview, 'metadata-tree-icons', 'dark', 'subsystem.svg');
		const template = await loadWebviewTemplate(this._context.extensionUri, 'metadata-filters.html');
		return fillWebviewTemplate(template, { ICON_LIGHT: iconLight, ICON_DARK: iconDark });
	}
}
