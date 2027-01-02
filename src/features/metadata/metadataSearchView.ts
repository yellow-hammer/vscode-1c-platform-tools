/**
 * Поле поиска над деревом метаданных: отдельный webview-view, потому что у TreeView
 * своего поля ввода нет.
 * @module metadataSearchView
 */
import * as vscode from 'vscode';
import { logger } from '../../shared/logger';
import { collectReferences, MetadataReference, openReference, ReferenceContext } from './metadataReferences';
import { ReferenceTarget, targetLabel } from './referenceMatcher';
import { fillWebviewTemplate, loadWebviewTemplate } from '../../shared/webviewTemplate';

export const METADATA_SEARCH_VIEW_ID = '1c-platform-tools-metadata-search';

/** Задержка перед перестроением дерева: дерево не дёргается на каждый символ. */
const INPUT_DEBOUNCE_MS = 250;
const PAGE_SIZE = 100;
const log = logger.scope('metadataSearch');

interface ReferenceSearch {
	context?: ReferenceContext;
	label: string;
	root: string;
	name: string;
	source: vscode.CancellationTokenSource;
	hits: MetadataReference[];
	filter: string;
	page: number;
	skipped: number;
	running: boolean;
	error?: string;
}

export class MetadataSearchViewProvider implements vscode.WebviewViewProvider {
	private _view: vscode.WebviewView | undefined;
	private references?: ReferenceSearch;
	private revision = 0;
	private page: MetadataReference[] = [];

	/**
	 * @param _currentQuery Запрос, которым сейчас отобрано дерево. Скрытая панель теряет
	 * страницу, VS Code загружает её заново, и поле берёт запрос отсюда
	 */
	constructor(
		private readonly _extensionUri: vscode.Uri,
		private readonly _onQueryChanged: (query: string) => void,
		private readonly _currentQuery: () => string = () => ''
	) {}

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this._view = view;
		view.webview.options = { enableScripts: true, localResourceRoots: [this._extensionUri] };
		view.webview.html = await this.html();
		view.webview.onDidReceiveMessage((msg: unknown) => {
			const type = typeof msg === 'object' && msg !== null ? (msg as { type?: string }).type : undefined;
			if (type === 'ready') {
				this.showQuery(this._currentQuery());
				if (this.references) {
					this.renderReferences();
				}
			}
			if (type === 'references' && this.references) {
				const { action, filter, index, revision } = msg as Record<string, unknown>;
				const search = this.references;
				if (action === 'close') {
					this.closeReferences();
				} else if (action === 'filter' && typeof filter === 'string') {
					search.filter = filter;
					search.page = 0;
					this.renderReferences();
				} else if (action === 'previous' || action === 'next') {
					search.page += action === 'previous' ? -1 : 1;
					this.renderReferences();
				} else if (action === 'open' && revision === this.revision && typeof index === 'number' && Number.isInteger(index)) {
					const hit = this.page[index];
					if (hit && search.context) {
						void openReference(search.context, search.root, hit, search.name.length).catch((error: unknown) => {
							log.error(String(error));
							void vscode.window.showErrorMessage('Не удалось открыть найденную ссылку.');
						});
					}
				}
			}
			if (type === 'search') {
				const query = (msg as { query?: unknown }).query;
				this._onQueryChanged(typeof query === 'string' ? query : '');
			}
		});
		view.onDidDispose(() => {
			this._view = undefined;
		});
	}

	/** Регистрирует поиск до подготовки контекста, чтобы смена проекта могла его отменить. */
	async findReferences(root: string, target: ReferenceTarget, prepare: () => Promise<ReferenceContext | undefined>): Promise<void> {
		this.closeReferences();
		const search: ReferenceSearch = {
			root, name: target.member ?? target.owner, label: targetLabel(target),
			source: new vscode.CancellationTokenSource(), hits: [], page: 0, filter: '', running: true, skipped: 0,
		};
		this.references = search;
		try {
			const context = await prepare();
			if (this.references !== search) {
				return;
			}
			if (!context) {
				this.closeReferences();
				return;
			}
			search.context = context;
			await vscode.commands.executeCommand(METADATA_SEARCH_VIEW_ID + '.focus');
			if (this.references !== search) {
				return;
			}
			this.renderReferences();
			await collectReferences(root, target, context, search.source.token, (batch, skipped) => {
				if (this.references === search) {
					for (const hit of batch) {
						search.hits.push(hit);
					}
					search.skipped = skipped;
					this.renderReferences();
				}
			});
		} catch (error) {
			if (this.references !== search) {
				return;
			}
			log.error('Не удалось выполнить поиск ссылок: ' + String(error));
			search.error = 'Не удалось выполнить поиск ссылок.';
		} finally {
			search.running = false;
			if (this.references === search) {
				this.renderReferences();
			}
		}
	}

	/** Останавливает обход и освобождает результаты предыдущего проекта. */
	closeReferences(): void {
		if (this.references) {
			this.references.source.cancel();
			this.references.source.dispose();
			this.references = undefined;
			this.page = [];
			void this._view?.webview.postMessage({ type: 'references' });
		}
	}

	private renderReferences(): void {
		const search = this.references;
		if (!search) {
			return;
		}
		const query = search.filter.trim().toLowerCase();
		const rows = query ? search.hits.filter((hit) => [hit.file, hit.location, hit.text].join(' ').toLowerCase().includes(query)) : search.hits;
		const pages = Math.ceil(rows.length / PAGE_SIZE);
		search.page = Math.max(0, Math.min(search.page, pages - 1));
		this.page = rows.slice(search.page * PAGE_SIZE, (search.page + 1) * PAGE_SIZE);
		void this._view?.webview.postMessage({
			type: 'references', revision: ++this.revision, name: search.name, label: search.label, filter: search.filter,
			rows: this.page.map(({ location, line, column, offset, text }) => ({ location, line, column, offset, text })),
			total: rows.length, page: search.page, pages, running: search.running,
			skipped: search.skipped, error: search.error,
		});
	}

	/** Сбрасывает поле извне (например, командой очистки). */
	clear(): void {
		this._view?.webview.postMessage({ type: 'clear' });
		this._onQueryChanged('');
	}

	/** Показывает в поле запрос, введённый другим способом: поле и кнопка-лупа ищут одно и то же. */
	showQuery(query: string): void {
		this._view?.webview.postMessage({ type: 'setQuery', query });
	}

	private async html(): Promise<string> {
		const template = await loadWebviewTemplate(this._extensionUri, 'metadata-search.html');
		return fillWebviewTemplate(template, { DEBOUNCE_MS: String(INPUT_DEBOUNCE_MS) });
	}
}
