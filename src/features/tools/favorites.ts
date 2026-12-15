import * as vscode from 'vscode';
import { TREE_GROUPS, groupCommandsFor, groupVisibleFor, type TreeGroup, type TreeProjectTrait } from './treeStructure';

/** Ключ хранения избранных команд в globalState */
const FAVORITES_STORAGE_KEY = '1c-platform-tools.favorites';

/**
 * Запись избранной команды для хранения и отображения в дереве
 */
export interface FavoriteEntry {
	/** Идентификатор команды VS Code */
	command: string;
	/** Заголовок для отображения */
	title: string;
	/** Аргументы команды (для команд с параметрами) */
	arguments?: unknown[];
	/** Название группы (для префикса в дереве и иконки) */
	groupLabel?: string;
	/** Тип секции для иконки: infobase, configuration, extension и т.д. */
	sectionType?: string;
}

/**
 * Возвращает список команд по группам для окна настройки избранного (из единой структуры дерева)
 * @param traits - Черты проекта: команды, которых у проекта нет, не предлагаются
 * @returns Массив групп с командами
 */
export function getPickableCommandsByGroup(traits?: ReadonlySet<TreeProjectTrait>): TreeGroup[] {
	return TREE_GROUPS.filter((group) => groupVisibleFor(group, traits)).map((group) => ({
		...group,
		commands: groupCommandsFor(group, undefined, traits),
	}));
}

/**
 * Загружает список избранных команд из хранилища расширения
 * @param context - Контекст расширения VS Code
 * @returns Массив записей избранного
 */
export function getFavorites(context: vscode.ExtensionContext): FavoriteEntry[] {
	const raw = context.globalState.get<FavoriteEntry[]>(FAVORITES_STORAGE_KEY);
	if (!Array.isArray(raw)) {
		return [];
	}
	return raw.filter(
		(entry): entry is FavoriteEntry =>
			typeof entry === 'object' &&
			entry !== null &&
			typeof entry.command === 'string' &&
			typeof entry.title === 'string'
	);
}

/**
 * Сохраняет список избранных команд в хранилище расширения
 * @param context - Контекст расширения VS Code
 * @param entries - Массив записей избранного
 */
export async function setFavorites(
	context: vscode.ExtensionContext,
	entries: FavoriteEntry[]
): Promise<void> {
	await context.globalState.update(FAVORITES_STORAGE_KEY, entries);
}
