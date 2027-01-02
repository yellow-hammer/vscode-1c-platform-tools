/**
 * QuickPick выбора проекта: избранное + автообнаруженные.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { OneCLocator } from './oneCLocator';
import { reloadBeforeEdit } from './reloadBeforeEdit';
import type { ProjectStorage } from './storage';
import { sortProjects } from './sorter';
import type { ProjectsStack } from './stack';
import { InvocationSource } from './constants';
import { expandHomePath, normalizePath } from './pathUtils';
import type { ProjectKinds } from './projectKinds';
import { PROJECT_KIND_LABELS, type ProjectKind } from '../../shared/projectKind';
import { projectRootKey, sameProjectRoot } from '../../shared/workspaceProjects';
import { workspaceProjectItems, type WorkspaceProjectPickItem } from './workspaceProjectPicker';
import type { WorkspaceProjectsSource } from './workspaceProjectsSource';

export interface PickedProject {
	name: string;
	rootPath: string;
}

export interface PickedResult {
	item: PickedProject;
	openInNewWindow: boolean;
	/** Проект этого окна: выбор делает его текущим. */
	inWindow?: boolean;
}

/** Проекты этого окна для списка проектов. */
export type WindowProjects = Pick<WorkspaceProjectsSource, 'snapshotNow' | 'listProjects' | 'selectedRoot' | 'selectProject'>;

/** Пункт списка проектов. */
export interface ProjectListItem extends vscode.QuickPickItem {
	path: string;
	/** Проект этого окна. */
	inWindow?: boolean;
}

/** Проект вне окна в списке: имя и каталог в `description`. */
interface OutsideProjectEntry {
	label: string;
	description: string;
}

function detectedProjects(paths: string[], excluded: string[]): OutsideProjectEntry[] {
	const seen = new Set(excluded.map(projectRootKey));
	const projects: OutsideProjectEntry[] = [];
	for (const root of paths) {
		const key = projectRootKey(root);
		if (seen.has(key)) {continue;}
		seen.add(key);
		projects.push({ label: path.basename(root) || root, description: root });
	}
	return sortProjects(projects);
}

/**
 * Пункт проекта вне окна: вид проекта перед каталогом.
 * @param entry — имя и каталог
 * @param kindOf — вид проекта по каталогу
 */
function outsideProjectItem(entry: OutsideProjectEntry, kindOf: (root: string) => ProjectKind | undefined): ProjectListItem {
	const kind = kindOf(entry.description);
	return {
		label: entry.label,
		description: kind ? `${PROJECT_KIND_LABELS[kind]} · ${entry.description}` : entry.description,
		path: entry.description,
	};
}

/**
 * Пункты списка: проекты этого окна, затем избранное и все проекты без проектов окна.
 * @param windowItems — проекты окна из окна выбора проекта
 * @param favorites — избранное
 * @param detected — найденные проекты
 * @param kindOf — вид проекта вне окна по каталогу
 */
export function projectListItems(
	windowItems: readonly WorkspaceProjectPickItem[],
	favorites: readonly OutsideProjectEntry[],
	detected: readonly OutsideProjectEntry[],
	kindOf: (root: string) => ProjectKind | undefined = () => undefined
): ProjectListItem[] {
	const inWindow = windowItems.flatMap((item): ProjectListItem[] =>
		item.pick?.kind === 'project'
			? [{ label: item.label, description: item.description, iconPath: item.iconPath, path: item.pick.root, inWindow: true }]
			: []
	);
	const outsideWindow = (entry: { description: string }) => !inWindow.some((item) => sameProjectRoot(item.path, entry.description));
	return [
		...(inWindow.length > 0
			? [{ label: 'Рабочая область', kind: vscode.QuickPickItemKind.Separator, path: '' }, ...inWindow]
			: []),
		{ label: 'Избранное', kind: vscode.QuickPickItemKind.Separator, path: '' },
		...favorites.filter(outsideWindow).map((entry) => outsideProjectItem(entry, kindOf)),
		{ label: 'Все проекты', kind: vscode.QuickPickItemKind.Separator, path: '' },
		...detected.filter(outsideWindow).map((entry) => outsideProjectItem(entry, kindOf)),
	];
}

/**
 * Выбранное в списке: проект окна как есть, остальное после проверки пути.
 * @param item — пункт списка
 * @param openInNewWindow — нажата кнопка «Открыть в новом окне»
 * @param store — хранилище избранного
 */
export function pickedFromItem(
	item: ProjectListItem,
	openInNewWindow: boolean,
	store: ProjectStorage | undefined
): PickedResult | undefined {
	if (item.inWindow) {
		return { item: { name: item.label, rootPath: item.path }, openInNewWindow: false, inWindow: true };
	}
	if (!validatePath(item, store)) {
		return undefined;
	}
	return { item: { name: item.label, rootPath: normalizePath(item.path) }, openInNewWindow };
}

function validatePath(item: ProjectListItem, store: ProjectStorage | undefined): boolean {
	const p = item.path;
	if (!p) {return false;}
	if (fs.existsSync(p)) {return true;}
	if (store) {
		const favorite = store.entries().some((entry) => entry.label === item.label && sameProjectRoot(entry.description, p));
		if (!favorite) {
			// Папка из кэша поиска не имеет записи в избранном, даже если совпало имя.
			void vscode.window.showErrorMessage('Папка проекта не найдена.', 'Обновить список').then((choice) => {
				if (choice) {
					void vscode.commands.executeCommand('1c-platform-tools.projects.refresh');
				}
			});
			return false;
		}
		void vscode.window
			.showErrorMessage('Путь проекта не существует. Что сделать?', { title: 'Обновить путь' }, { title: 'Удалить' })
			.then((ch) => {
				if (ch?.title === 'Обновить путь') {
					void vscode.commands.executeCommand('1c-platform-tools.projects.editProjects');
				} else if (ch?.title === 'Удалить' && item.label && reloadBeforeEdit(store)) {
					store.removeVisible(item.label, p);
					store.save();
				}
			});
	}
	return false;
}

/** Нужно ли открывать в новом окне с учётом настроек. */
export function shouldOpenInNewWindow(forceNew: boolean, source: InvocationSource): boolean {
	if (!forceNew) {return false;}
	if (vscode.workspace.workspaceFolders?.length || vscode.window.activeTextEditor) {
		return true;
	}
	const cfg = vscode.workspace.getConfiguration('1c-platform-tools');
	const mode = cfg.get<string>('projects.openInCurrentWindowIfEmpty', 'always');
	if (mode === 'always') {return false;}
	if (mode === 'never') {return true;}
	if (mode === 'onlyUsingCommandPalette') {return source !== InvocationSource.Palette;}
	if (mode === 'onlyUsingSideBar') {return source !== InvocationSource.SideBar;}
	return true;
}

/** Нужно ли спрашивать подтверждение перед переключением в активном окне. */
async function needsConfirm(source: InvocationSource): Promise<boolean> {
	if (!vscode.workspace.workspaceFolders?.length || !vscode.window.activeTextEditor) {
		return false;
	}
	const cfg = vscode.workspace.getConfiguration('1c-platform-tools');
	const mode = cfg.get<string>('projects.confirmSwitchOnActiveWindow', 'never');
	if (mode === 'never') {return false;}
	if (mode === 'onlyUsingCommandPalette') {return source === InvocationSource.Palette;}
	if (mode === 'onlyUsingSideBar') {return source === InvocationSource.SideBar;}
	return mode === 'always';
}

export async function canSwitchOnActiveWindow(source: InvocationSource): Promise<boolean> {
	if (!(await needsConfirm(source))) {return true;}
	const ch = await vscode.window.showWarningMessage(
		'Открыть проект в активном окне?',
		{ modal: true },
		{ title: 'Открыть' }
	);
	return ch?.title === 'Открыть';
}

export async function pickProjects(
	store: ProjectStorage | undefined,
	locator: OneCLocator,
	showNewWindowBtn: boolean,
	source: InvocationSource,
	recent: ProjectsStack,
	context: vscode.ExtensionContext,
	windowProjects?: WindowProjects,
	kinds?: Pick<ProjectKinds, 'kindOf' | 'onDidChange'>
): Promise<PickedResult | undefined> {
	const cfg = vscode.workspace.getConfiguration('1c-platform-tools');
	const hideCurrent = cfg.get<boolean>('projects.removeCurrentProjectFromList', true);
	const searchFullPath = cfg.get<boolean>('projects.filterOnFullPath', false);
	const filterTags = context.globalState.get<string[]>('1c-platform-tools.projects.filterByTags', []);

	let favorites: Array<{ label: string; description: string }> = [];
	if (store) {
		favorites = filterTags.length > 0 ? store.byTags(filterTags) : store.entries();
		favorites = sortProjects(favorites);
	}

	const [detectedPaths] = await Promise.all([locator.locateProjects(), windowProjects?.listProjects()]);
	// eslint-disable-next-line no-restricted-syntax -- из всех проектов убирается открытая папка окна
	const currentFsPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
	const excluded = favorites.map((f) => f.description);
	if (hideCurrent && currentFsPath) {excluded.push(currentFsPath);}
	const detected = detectedProjects(detectedPaths, excluded);

	const windowItems = windowProjects
		? workspaceProjectItems(windowProjects.snapshotNow(), windowProjects.selectedRoot(), false)
		: [];
	const kindOf = (root: string) => kinds?.kindOf(expandHomePath(root));
	const items = projectListItems(windowItems, favorites, detected, kindOf);

	const visibleCount = items.filter((i) => i.kind !== vscode.QuickPickItemKind.Separator).length;
	if (visibleCount === 0) {
		void vscode.window.showInformationMessage(
			'Нет сохранённых проектов. Добавьте папки в настройку baseFolders или сохраните текущий проект.'
		);
		return undefined;
	}

	const newWindowBtn: vscode.QuickInputButton = {
		iconPath: new vscode.ThemeIcon('link-external'),
		tooltip: 'Открыть в новом окне',
	};

	return new Promise<PickedResult | undefined>((resolve) => {
		const picker = vscode.window.createQuickPick<ProjectListItem>();
		picker.placeholder = 'Выберите проект...';
		picker.matchOnDescription = searchFullPath;
		const withButtons = (list: readonly ProjectListItem[]): ProjectListItem[] =>
			list.map((it) => ({
				...it,
				buttons: showNewWindowBtn && !it.inWindow ? [newWindowBtn] : [],
			}));
		picker.items = withButtons(items);
		// Виды проектов вне окна приходят из фоновой проверки: пункт под курсором остаётся тем же
		const kindsChanged = kinds?.onDidChange(() => {
			const active = picker.activeItems[0]?.path;
			picker.items = withButtons(projectListItems(windowItems, favorites, detected, kindOf));
			const same = picker.items.find((it) => active !== undefined && it.path === active && it.kind !== vscode.QuickPickItemKind.Separator);
			if (same) {
				picker.activeItems = [same];
			}
		});

		picker.onDidChangeSelection((selected) => {
			const it = selected[0];
			if (!it || it.kind === vscode.QuickPickItemKind.Separator) {return;}
			resolve(pickedFromItem(it, false, store));
			picker.hide();
		});

		picker.onDidTriggerItemButton((ev) => {
			const it = ev.item;
			if (!it || it.kind === vscode.QuickPickItemKind.Separator) {return;}
			resolve(pickedFromItem(it, true, store));
			picker.hide();
		});

		picker.onDidHide(() => {
			kindsChanged?.dispose();
			resolve(undefined);
			picker.dispose();
		});

		void vscode.commands.executeCommand('setContext', 'in1cProjectsList', true);
		picker.show();
	}).finally(() => {
		void vscode.commands.executeCommand('setContext', 'in1cProjectsList', false);
	});
}

/**
 * Открывает QuickPick для настройки избранного: выбор проектов флажками.
 * @returns true при успешном сохранении.
 */
export async function pickFavoritesToConfigure(
	store: ProjectStorage,
	locator: OneCLocator,
	recent: ProjectsStack,
	kinds?: Pick<ProjectKinds, 'kindOf'>
): Promise<boolean> {
	if (!reloadBeforeEdit(store)) {return false;}
	const kindOf = (root: string) => kinds?.kindOf(expandHomePath(root));
	const visible = sortProjects(store.entries()).map((entry) => ({ ...outsideProjectItem(entry, kindOf), picked: true }));
	const hidden = sortProjects(store.entries(false)).map((entry) => outsideProjectItem(entry, kindOf));
	const excluded = [...visible, ...hidden].map((item) => item.path);
	const detected = detectedProjects(await locator.locateProjects(), excluded).map((entry) => outsideProjectItem(entry, kindOf));
	const pickItems: ProjectListItem[] = [
		{ label: 'Избранное', kind: vscode.QuickPickItemKind.Separator, path: '' },
		...visible,
		...(hidden.length ? [{ label: 'Скрытые', kind: vscode.QuickPickItemKind.Separator, path: '' }, ...hidden] : []),
		{ label: 'Все проекты', kind: vscode.QuickPickItemKind.Separator, path: '' },
		...detected,
	];

	const selected = await vscode.window.showQuickPick(pickItems, {
		canPickMany: true,
		placeHolder: 'Отметьте проекты для избранного',
		title: 'Настроить избранное',
		matchOnDescription: true,
	});

	if (selected === undefined) {
		return false;
	}

	// У одного каталога может быть несколько строк с независимыми отметками.
	const checked = new Set(selected);
	const toRemove = visible.filter((item) => !checked.has(item));
	const toEnable = hidden.filter((item) => checked.has(item));
	const toAdd = detected.filter((item) => checked.has(item));

	if (toRemove.length === 0 && toEnable.length === 0 && toAdd.length === 0) {return false;}
	// Пока список был открыт, файл могли изменить
	if (!reloadBeforeEdit(store)) {return false;}
	for (const item of toRemove) {
		store.removeVisible(item.label, item.path);
	}
	for (const item of toEnable) {
		store.enableHidden(item.label, item.path);
	}
	for (const item of toAdd) {
		if (!store.hasPath(item.path) && fs.existsSync(item.path)) {
			store.add(item.label, item.path);
		}
	}
	store.save();
	return true;
}

export async function openPickedProject(
	picked: PickedResult | undefined,
	forceNew: boolean,
	source: InvocationSource,
	recent: ProjectsStack,
	_context: vscode.ExtensionContext,
	windowProjects?: Pick<WindowProjects, 'selectProject'>
): Promise<void> {
	if (!picked) {return;}
	if (picked.inWindow) {
		await windowProjects?.selectProject(picked.item.rootPath);
		return;
	}
	if (!picked.openInNewWindow && !forceNew) {
		if (!(await canSwitchOnActiveWindow(source))) {return;}
	}
	recent.push(picked.item.name);
	const openNew = shouldOpenInNewWindow(forceNew || picked.openInNewWindow, source);
	const uri = vscode.Uri.file(picked.item.rootPath);
	await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: openNew });
}
