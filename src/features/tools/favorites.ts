import type * as vscode from 'vscode';
import { TREE_GROUPS, favoriteKey, groupCommandsFor, groupVisibleFor, mergeFavorites, type TreeGroup, type TreeProjectTrait } from './treeStructure';

/** Ключ хранения избранных команд в globalState */
const FAVORITES_STORAGE_KEY = '1c-platform-tools.favorites';
export const FAVORITE_COMMANDS_SYNC_KEY = '1c-platform-tools.favoriteCommands';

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

export const ADD_OSCRIPT_TASK = {
	command: '1c-platform-tools.tasks.addOscript',
	title: 'Добавить задачу',
	groupLabel: 'Задачи (oscript)',
	sectionType: 'oscriptTasks',
};

const commonCommands = new Map<string, FavoriteEntry>();
for (const { groupLabel, sectionType, commands } of TREE_GROUPS) {
	for (const { command, title } of commands) {
		commonCommands.set(command, { command, title, groupLabel, sectionType });
	}
}
commonCommands.set(ADD_OSCRIPT_TASK.command, ADD_OSCRIPT_TASK);
const commonKeys = new Set([...commonCommands.values()].map(favoriteKey));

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
	const local = (Array.isArray(raw) ? raw : []).filter(
		(entry): entry is FavoriteEntry =>
			typeof entry === 'object' &&
			entry !== null &&
			typeof entry.command === 'string' &&
			typeof entry.title === 'string'
	);
	const ids = context.globalState.get<string[]>(FAVORITE_COMMANDS_SYNC_KEY);
	if (!Array.isArray(ids)) {
		return local;
	}
	const synced = ids.flatMap((id) => commonCommands.get(id) ?? []);
	return mergeFavorites(local, synced, commonKeys);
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
	// Общая команда и конкретная обработка могут иметь один идентификатор.
	const ids = entries.filter((entry) => commonKeys.has(favoriteKey(entry))).map((entry) => entry.command);
	await Promise.all([
		context.globalState.update(FAVORITES_STORAGE_KEY, entries),
		context.globalState.update(FAVORITE_COMMANDS_SYNC_KEY, ids),
	]);
}
