/**
 * Реестр открытых вкладок расширения по предмету.
 *
 * Одному объекту соответствует одна вкладка. Без этого двойной щелчок в дереве
 * открывал вторую копию (VS Code присылает команду элемента на каждый щелчок),
 * а пункт меню рядом с щелчком - третью: три окна на один и тот же объект.
 * Другой объект - другой ключ, поэтому свойства соседней подсистемы открываются
 * своей вкладкой, а не подменяют текущую.
 *
 * @module openPanels
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import { onDidMoveMetadataFile } from '../metadata/metadataFileChanges';

/** Вид вкладки: у одного файла бывают и свойства, и форма. */
export type OpenPanelKind = 'objectProperties' | 'sourceProperties' | 'form' | 'formList' | 'dcsEditor' | 'spreadsheet' | 'jobSchedule';

/** Открытые вкладки по ключу «вид + путь». */
const panels = new Map<string, vscode.WebviewPanel>();
const ready = new WeakSet<vscode.WebviewPanel>();
const queued = new WeakMap<vscode.WebviewPanel, unknown>();

/** Первое сообщение ждёт, пока страница построит содержимое и подключит обработчики. */
function watchNavigation(panel: vscode.WebviewPanel, kind: OpenPanelKind): void {
	panel.webview?.onDidReceiveMessage?.((message: unknown) => {
		if ((message as { type?: string } | null)?.type === (kind === 'form' ? 'ready' : 'referenceReady')) {
			ready.add(panel);
			// Форма сначала отправляет начальную модель из своего обработчика ready.
			queueMicrotask(() => {
				if (queued.has(panel)) {
					void panel.webview.postMessage(queued.get(panel));
					queued.delete(panel);
				}
			});
		}
	});
}

/** Передаёт адрес ссылки в открытую или только что созданную вкладку. */
export function revealReference(kind: OpenPanelKind, file: string, point: unknown): void {
	const panel = panels.get(keyOf(kind, file));
	if (!panel) {
		throw new Error('Вкладка ссылки не открыта.');
	}
	const message = { type: 'revealReference', point };
	if (ready.has(panel)) {
		void panel.webview.postMessage(message);
	} else {
		queued.set(panel, message);
	}
}

/**
 * Вкладки, которые ещё открываются: чтение свойств занимает секунды, и без
 * брони повторные щелчки за это время открывали копии одной вкладки.
 */
const pending = new Set<string>();

function keyOf(kind: OpenPanelKind, target: string): string {
	return `${kind} ${target.toLowerCase()}`;
}

/**
 * Бронирует открытие вкладки на время чтения данных.
 *
 * @returns {@code false}, если этот предмет уже открывается: второй вызов лишний
 */
export function beginOpenPanel(kind: OpenPanelKind, target: string): boolean {
	const key = keyOf(kind, target);
	if (pending.has(key)) {
		return false;
	}
	pending.add(key);
	return true;
}

/** Снимает бронь: вкладка открыта или открытие сорвалось. */
export function endOpenPanel(kind: OpenPanelKind, target: string): void {
	pending.delete(keyOf(kind, target));
}

/**
 * Показывает уже открытую вкладку этого предмета.
 *
 * @param kind Вид вкладки
 * @param target Путь к файлу предмета
 * @returns {@code true}, если вкладка нашлась и выведена на передний план
 */
export function revealOpenPanel(kind: OpenPanelKind, target: string): boolean {
	const panel = panels.get(keyOf(kind, target));
	if (!panel) {
		return false;
	}
	panel.reveal(panel.viewColumn ?? vscode.ViewColumn.Active);
	return true;
}

/**
 * Ставит вкладку на учёт и снимает её при закрытии.
 *
 * @param kind Вид вкладки
 * @param target Путь к файлу предмета
 * @param panel Созданная вкладка
 */
export function trackOpenPanel(kind: OpenPanelKind, target: string, panel: vscode.WebviewPanel): void {
	const key = keyOf(kind, target);
	panels.set(key, panel);
	watchNavigation(panel, kind);
	panel.onDidDispose(() => {
		if (panels.get(key) === panel) {
			panels.delete(key);
		}
	});
}


/**
 * Переводит редактор содержимого на новый путь и сохраняет состояние его страницы.
 *
 * @param kind Вид редактора
 * @param target Путь к файлу содержимого
 * @param panel Открытая вкладка
 * @param retarget Применяет новый путь и имя в редакторе
 * @param onDelete Отменяет ожидающие записи перед закрытием удалённого объекта
 * @returns Функция, проверяющая, открыта ли вкладка
 */
export function trackOpenContentPanel(
	kind: 'form' | 'dcsEditor' | 'spreadsheet' | 'jobSchedule',
	target: string,
	panel: vscode.WebviewPanel,
	retarget: (file: string, name: string) => void,
	onDelete?: () => void
): () => boolean {
	let file = target;
	let open = true;
	panels.set(keyOf(kind, file), panel);
	watchNavigation(panel, kind);
	const changes = onDidMoveMetadataFile((move) => {
		if (!move.directory) {
			return;
		}
		const inside = path.relative(move.from, file);
		if (!inside || path.isAbsolute(inside) || inside === '..' || inside.startsWith('..' + path.sep)) {
			return;
		}
		if (!move.to) {
			onDelete?.();
			panel.dispose();
			return;
		}
		panels.delete(keyOf(kind, file));
		file = path.join(move.to, inside);
		panels.set(keyOf(kind, file), panel);
		retarget(file, path.basename(move.to));
	});
	panel.onDidDispose(() => {
		open = false;
		changes.dispose();
		if (panels.get(keyOf(kind, file)) === panel) {
			panels.delete(keyOf(kind, file));
		}
	});
	return () => open;
}

/**
 * Заменяет имя узла в заголовке вида Владелец.Имя.
 *
 * @param title Текущий заголовок
 * @param name Новое имя узла
 * @returns Заголовок с новым именем
 */
export function renamedContentTitle(title: string, name: string): string {
	return title.slice(0, title.lastIndexOf('.') + 1) + name;
}
