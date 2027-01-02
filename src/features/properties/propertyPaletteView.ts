/**
 * Отдельная панель «Свойства»: показывает свойства того, что выделено, откуда бы выделение ни пришло.
 *
 * Содержимое описывается данными, а не разметкой: источник отдаёт группы и строки
 * (`PropertyPaletteState`), панель их рисует. Так один и тот же механизм обслуживает элементы
 * формы, объекты метаданных и всё, что появится дальше.
 *
 * @module propertyPaletteView
 */

import * as vscode from 'vscode';
import { registerFocusedSave, SAVE_REQUEST_MESSAGE } from '../editors/formPanels';
import { PicturePicker, type ChoosePicture } from '../metadata/metadataPicture';
import { loadWebviewTemplate } from '../../shared/webviewTemplate';

export const PROPERTY_PALETTE_VIEW_ID = '1c-platform-tools-properties-palette';

/** Панель свойств в фокусе. */
export const PROPERTY_PALETTE_FOCUSED = '1c-platform-tools.propertiesPaletteFocused';

/** Вид редактора значения. */
export type PropertyControlKind = 'text' | 'multiline' | 'number' | 'boolean' | 'select' | 'reference' | 'list';

export interface PropertyRowAction {
	readonly id: string;
	readonly label: string;
	readonly title?: string;
	readonly link?: boolean;
	readonly requiresEditable?: boolean;
}

/** Одно свойство: путь в модели источника, подпись и значение. */
export interface PropertyRow {
	readonly key: string;
	readonly label: string;
	readonly kind: PropertyControlKind;
	readonly secret?: boolean;
	readonly value?: string;
	/** Подпись состава для редактора, который открывается по кнопке. */
	readonly summary?: string;
	readonly picture?: boolean;
	readonly preview?: string;
	readonly actions?: readonly PropertyRowAction[];
	readonly options?: readonly { readonly value: string; readonly label: string }[];
	/** Свойство только для чтения: источник его не записывает. */
	readonly readonly?: boolean;
	/** От значения зависит состав строк: выбор перестраивает панель, не записывая файл. */
	readonly rebuilds?: boolean;
	/** Предложить пустому заголовку текст по имени реквизита формы. */
	readonly suggestTitle?: boolean;
	readonly editorLabel?: string;
	/** Пояснение к свойству: показывается внизу панели у выделенной строки. */
	readonly hint?: string;
	/** Состояние свойства заимствованного узла: отметка под подписью. */
	readonly state?: { readonly label: string; readonly hint: string; readonly changed: boolean };
}

/** Изменённые значения: ключ строки -> новое значение. */
export type PropertyEdits = Readonly<Record<string, string>>;

/**
 * Записывает изменения источника.
 *
 * @returns Свойства после записи; источник перечитывает их сам.
 * @throws Текст ошибки показывается в панели.
 */
export type PropertyApplyHandler = (edits: PropertyEdits, saveDocument?: boolean) => Promise<PropertyPaletteState | undefined>;

/**
 * Пересобирает свойства с наложенной правкой, не записывая файл.
 *
 * Нужен свойствам, от которых зависит состав строк: выбрали тип - под ним появились
 * его квалификаторы, как в конфигураторе.
 *
 * @returns Свойства с учётом правки или undefined, если пересобрать нечем
 */
export type PropertyPreviewHandler = (edits: PropertyEdits) => Promise<PropertyPaletteState | undefined>;

export type PropertyListEditor = (key: string, value: string, edits: PropertyEdits, choose: ChoosePicture) => Promise<{ value: string; summary: string; preview?: string } | undefined>;
export type PropertyActionHandler = (key: string, action: string, value?: string) => Promise<PropertyPaletteState | undefined>;

/** Группа свойств: заголовок и строки в порядке источника. */
export interface PropertyGroup {
	readonly title: string;
	readonly rows: readonly PropertyRow[];
}

/** Состояние панели: что выделено и какие у него свойства. */
export interface PropertyPaletteState {
	/** Кто выделен: имя элемента, объекта, реквизита. */
	readonly title: string;
	/** Вид выделенного: тип элемента формы, вид объекта метаданных. */
	readonly subtitle?: string;
	readonly groups: readonly PropertyGroup[];
	/** Что показать вместо списка, когда свойств нет: иначе панель скажет «ничего не выделено». */
	readonly emptyText?: string;
	/** Правки применяются к документу VS Code, который сохраняется отдельно. */
	readonly deferredSave?: boolean;
}

export class PropertyPaletteViewProvider implements vscode.WebviewViewProvider {
	private _view: vscode.WebviewView | undefined;
	private _state: PropertyPaletteState | undefined;
	/** Кто последним показал свойства: чужой источник не гасит чужое выделение. */
	private _focusKey: string | undefined;
	private _focusRange?: { start: number; length: number };
	private _ownerId: string | undefined;
	private _onApply: PropertyApplyHandler | undefined;
	private _onPreview: PropertyPreviewHandler | undefined;
	private _previewRevision = 0;
	private _pictures?: PicturePicker;
	private _onEditList: PropertyListEditor | undefined;
	private _onAction: PropertyActionHandler | undefined;
	private readonly _onDidChangeVisibility = new vscode.EventEmitter<void>();
	/** Фокус в этой панели. */
	private _inputFocused = false;
	private _hasDraft = false;
	private _focusedSave: vscode.Disposable | undefined;

	/** Панель открыта: пока она закрыта, источникам незачем читать свойства. */
	readonly onDidChangeVisibility = this._onDidChangeVisibility.event;

	constructor(private readonly _extensionUri: vscode.Uri) {}

	get visible(): boolean {
		return this._view?.visible === true;
	}

	/** Кто сейчас показан: источник не должен перебивать чужое выделение без действия пользователя. */
	get owner(): string | undefined {
		return this._ownerId;
	}

	get hasDraft(): boolean {
		return this._hasDraft;
	}

	focusProperty(ownerId: string, key: string, range?: { start: number; length: number }): void {
		if (this._ownerId === ownerId) {
			this._focusKey = key;
			this._focusRange = range;
			this.push();
		}
	}

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this._pictures?.cancel();
		this._pictures = new PicturePicker(view.webview);
		this._view = view;
		this._focusedSave?.dispose();
		this._focusedSave = registerFocusedSave(
			() => this._inputFocused,
			() => this.requestSave()
		);
		view.onDidChangeVisibility(() => {
			if (this._view !== view) { return; }
			if (!view.visible) { this._pictures?.cancel(); }
			this._onDidChangeVisibility.fire();
		});
		view.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(this._extensionUri, 'resources')],
		};
		view.webview.html = await this.html(view.webview);
		view.webview.onDidReceiveMessage((message: unknown) => {
			const msg = message as {
				type?: string; edits?: PropertyEdits; key?: string; value?: string; action?: string; saveDocument?: boolean; dirty?: boolean;
			} | null;
			if (msg?.type === 'ready') {
				this.push();
			} else if (msg?.type === 'propertyFocused' && msg.key === this._focusKey) {
				this._focusKey = undefined;
			} else if (msg?.type === 'draftChanged') {
				this._hasDraft = msg.dirty === true;
			} else if (msg?.type === 'apply') {
				void this.apply(msg.edits ?? {}, msg.saveDocument === true);
			} else if (msg?.type === 'preview') {
				void this.preview(msg.edits ?? {});
			} else if (msg?.type === 'editList' && typeof msg.key === 'string' && typeof msg.value === 'string') {
				void this.editList(msg.key, msg.value, msg.edits ?? {});
			} else if (msg?.type === 'rowAction' && typeof msg.key === 'string' && typeof msg.action === 'string') {
				void this.rowAction(msg.key, msg.action, typeof msg.value === 'string' ? msg.value : undefined);
			} else if (msg?.type === 'focus') {
				this.setInputFocused(true);
			} else if (msg?.type === 'blur') {
				this.setInputFocused(false);
			}
		});
		view.onDidDispose(() => {
			if (this._view !== view) { return; }
			this._pictures?.dispose();
			this._pictures = undefined;
			this._view = undefined;
			this._hasDraft = false;
			this._focusedSave?.dispose();
			this._focusedSave = undefined;
			this.setInputFocused(false);
		});
		this.push();
		this._onDidChangeVisibility.fire();
	}

	/**
	 * Показывает свойства выделенного.
	 *
	 * @param ownerId Источник выделения: панель гаснет только по его же команде.
	 * @param state Что показать.
	 * @param onApply Запись изменений; без него свойства только для чтения.
	 */
	show(
		ownerId: string,
		state: PropertyPaletteState,
		onApply?: PropertyApplyHandler,
		onPreview?: PropertyPreviewHandler,
		onEditList?: PropertyListEditor,
		onAction?: PropertyActionHandler
	): void {
		this._focusKey = undefined;
		this._hasDraft = false;
		this._ownerId = ownerId;
		this._state = state;
		this._onApply = onApply;
		this._onPreview = onPreview;
		this._onEditList = onEditList;
		this._onAction = onAction;
		this.push();
	}

	/** При смене режима поддержки оставляет введённые значения в текущей палитре. */
	refreshAccess(ownerId: string, editable: boolean, show: () => void): void {
		if (this._ownerId === ownerId && this._hasDraft && this._onApply) {
			void this._view?.webview.postMessage({ type: 'accessChanged', editable });
			return;
		}
		show();
	}

	/** Правка во вкладке не должна сбрасывать ввод в других полях палитры. */
	updateText(ownerId: string, key: string, value: string): void {
		if (this._ownerId !== ownerId || !this._state) {
			return;
		}
		const groups = this._state.groups.map((group) => ({
			...group, rows: group.rows.map((row) => row.key === key ? { ...row, value } : row),
		}));
		this._state = { ...this._state, groups };
		void this._view?.webview.postMessage({ type: 'textChanged', key, value });
	}

	/** Убирает свойства, если панель показывает выделение этого источника. */
	clear(ownerId: string): void {
		if (this._ownerId !== ownerId) {
			return;
		}
		this.reset();
	}

	/** Просит панель записать черновик. */
	requestSave(): void {
		void this._view?.webview.postMessage(SAVE_REQUEST_MESSAGE);
	}

	private setInputFocused(focused: boolean): void {
		this._inputFocused = focused;
		void vscode.commands.executeCommand('setContext', PROPERTY_PALETTE_FOCUSED, focused);
	}

	/** Убирает свойства, чьи бы они ни были: так панель гаснет при смене проекта. */
	reset(): void {
		this._focusKey = undefined;
		this._hasDraft = false;
		this._ownerId = undefined;
		this._state = undefined;
		this._onApply = undefined;
		this._onPreview = undefined;
		this._onEditList = undefined;
		this._onAction = undefined;
		this.push();
	}

	/**
	 * Пересобирает свойства с черновиком правок: файл не меняется, меняется только показ.
	 */
	private async preview(edits: PropertyEdits): Promise<void> {
		const handler = this._onPreview;
		if (!handler) {
			return;
		}
		const revision = ++this._previewRevision;
		try {
			const state = await handler(edits);
			if (state && handler === this._onPreview && revision === this._previewRevision) {
				this._state = state;
				void this._view?.webview.postMessage({ type: 'rebuilt', state, edits });
			}
		} catch {
			// Пересборка показа не критична: панель останется с прежним составом строк
		}
	}

	private async editList(key: string, value: string, edits: PropertyEdits): Promise<void> {
		const editor = this._onEditList;
		const pictures = this._pictures;
		const row = this._state?.groups.flatMap((group) => group.rows).find((item) => item.key === key);
		if (!editor || !pictures || !row || (row.kind !== 'list' && !row.editorLabel) || row.readonly) {
			return;
		}
		try {
			const active = () => editor === this._onEditList && pictures === this._pictures;
			const result = await editor(key, value, edits, options => active() && this._view?.visible
				? pictures.choose(options) : Promise.resolve(undefined));
			if (result && active()) {
				this._view?.show(true);
				void this._view?.webview.postMessage({ type: 'listEdited', key, ...result });
			}
		} catch (error) {
			if (editor === this._onEditList) {
				void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
			}
		}
	}

	private async rowAction(key: string, actionId: string, value?: string): Promise<void> {
		const handler = this._onAction;
		const row = this._state?.groups.flatMap((group) => group.rows).find((item) => item.key === key);
		const action = row?.actions?.find(({ id }) => id === actionId);
		if (!handler || !action || (action.requiresEditable && (!this._onApply || row?.readonly))) {
			return;
		}
		this._previewRevision++;
		try {
			const state = await handler(key, actionId, value ?? row?.value);
			if (state && handler === this._onAction) {
				this._state = state;
				void this._view?.webview.postMessage({ type: 'rebuilt', state });
			}
		} catch (error) {
			if (handler === this._onAction) {
				void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
			}
		}
	}

	/** Записывает изменения и показывает свойства заново: в файле лежит уже другое. */
	private async apply(edits: PropertyEdits, saveDocument: boolean): Promise<void> {
		const handler = this._onApply;
		if (!handler) {
			void this._view?.webview.postMessage({ type: 'applied', ok: false, error: 'Свойства только для чтения' });
			return;
		}
		this._previewRevision++;
		try {
			const state = await handler(edits, saveDocument);
			if (handler !== this._onApply) {
				return;
			}
			if (state) {
				this._state = state;
			}
			this._hasDraft = false;
			void this._view?.webview.postMessage({ type: 'applied', ok: true, state: this._state, savedDocument: saveDocument });
			this.syncHeader();
		} catch (e) {
			if (handler !== this._onApply) {
				return;
			}
			void this._view?.webview.postMessage({
				type: 'applied',
				ok: false,
				error: e instanceof Error ? e.message : String(e),
			});
		}
	}

	/** В заголовке панели видно, чьи свойства показаны: имя выделенного рядом с названием плашки. */
	private syncHeader(): void {
		if (this._view) {
			this._view.description = this._state?.title;
		}
	}

	private push(): void {
		this._pictures?.cancel();
		void this._view?.webview.postMessage({
			type: 'state',
			focusKey: this._focusKey,
			focusRange: this._focusKey ? this._focusRange : undefined,
			state: this._state,
			editable: this._onApply !== undefined,
		}).then((delivered) => {
			if (delivered) {
				this.syncHeader();
			}
		});
	}

	private async html(webview: vscode.Webview): Promise<string> {
		const shared = vscode.Uri.joinPath(this._extensionUri, 'resources', 'webview', 'shared');
		const template = await loadWebviewTemplate(this._extensionUri, 'property-palette.html');
		return template.replaceAll('{{SHARED_URI}}', () => webview.asWebviewUri(shared).toString())
			.replaceAll('{{CSP_SOURCE}}', () => webview.cspSource);

	}
}
