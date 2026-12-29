import * as vscode from 'vscode';
import { logger } from '../../shared/logger';

const log = logger.scope('debugTargets');

class DebugTargetItem {
	Id: string = '';
	User: string = '';
	Seance: string = '';
	Type: string = '';
}

interface DebugTargetsResponse {
	Items: DebugTargetItem[];
}

class DebugTargetsProvider implements vscode.TreeDataProvider<DebugTargetItem> {
	private items: DebugTargetItem[] = [];
	private data: vscode.TreeItem[] = [];
	private readonly changeEvent = new vscode.EventEmitter<void>();

	readonly onDidChangeTreeData: vscode.Event<void | DebugTargetItem | DebugTargetItem[] | null | undefined> =
		this.changeEvent.event;

	updateItems(items: DebugTargetItem[]): void {
		this.items = items;
		this.data = items.map<vscode.TreeItem>((value) => {
			const item = new vscode.TreeItem(`${value.Type} (${value.User}, ${value.Seance})`);
			item.id = value.Id;
			item.contextValue = value.Id;
			return item;
		});
		this.changeEvent.fire();
	}

	getTreeItem(element: DebugTargetItem): vscode.TreeItem | Thenable<vscode.TreeItem> {
		const index = this.items.indexOf(element);
		return this.data[index];
	}

	getChildren(element?: DebugTargetItem): vscode.ProviderResult<DebugTargetItem[]> {
		if (element === undefined) {
		 return this.items;
		}
		return [];
	}
}

const debugTargetsProvider = new DebugTargetsProvider();

function attachDebugTarget(id: string): void {
	void vscode.debug.activeDebugSession?.customRequest('AttachDebugTargetRequest', { Id: id });
}

export function init(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.window.registerTreeDataProvider('1c-platform-tools-debug-targets', debugTargetsProvider),
		vscode.commands.registerCommand('1c-platform-tools.debug.connectTarget', (item?: DebugTargetItem) =>
			connectDebugTarget(item)
		)
	);
}

/**
 * Подключение к цели отладки. Клик по цели в списке передаёт её объект; кнопка в шапке панели
 * вызывает команду без аргумента — тогда запрашиваем доступные цели и предлагаем выбор.
 */
async function connectDebugTarget(item?: DebugTargetItem): Promise<void> {
	if (item?.Id) {
		attachDebugTarget(item.Id);
		return;
	}

	const session = vscode.debug.activeDebugSession;
	if (!session) {
		debugTargetsProvider.updateItems([]);
		void vscode.window.showInformationMessage('Нет активной сессии отладки 1С.');
		return;
	}

	let items: DebugTargetItem[] = [];
	try {
		const response = (await session.customRequest('DebugTargetsRequest')) as DebugTargetsResponse;
		if (vscode.debug.activeDebugSession !== session) { return; }
		items = response.Items ?? [];
		debugTargetsProvider.updateItems(items);
	} catch (error) {
		if (vscode.debug.activeDebugSession !== session) {
			if (!vscode.debug.activeDebugSession) { debugTargetsProvider.updateItems([]); }
			return;
		}
		log.warn('Не удалось получить цели отладки: ' + String(error));
		const retry = await vscode.window.showWarningMessage('Не удалось получить цели отладки.', 'Повторить');
		if (retry && vscode.debug.activeDebugSession === session) { await connectDebugTarget(); }
		return;
	}

	if (items.length === 0) {
		void vscode.window.showInformationMessage('Нет доступных целей отладки для подключения.');
		return;
	}

	const pick = await vscode.window.showQuickPick(
		items.map((target) => ({ label: `${target.Type} (${target.User}, ${target.Seance})`, id: target.Id })),
		{ title: 'Подключиться к цели отладки' }
	);
	if (pick) {
		attachDebugTarget(pick.id);
	}
}

/** Очищает список: цели завершённой сессии не подключить, а «Подключить» ушёл бы в другую активную сессию. */
export function clearDebugTargets(): void {
	debugTargetsProvider.updateItems([]);
}

export function updateDebugTargets(session: vscode.DebugSession): void {
	void session
		.customRequest('DebugTargetsRequest')
		.then((targets: DebugTargetsResponse) => {
			debugTargetsProvider.updateItems(targets.Items ?? []);
		}, () => {});
}
