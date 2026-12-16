import type * as vscode from 'vscode';
import { CLUSTER_SYNC_KEYS } from '../features/clusters/constants';
import { FAVORITE_COMMANDS_SYNC_KEY } from '../features/tools/favorites';
import { HIDDEN_GROUPS_STORAGE_KEY } from '../features/tools/toolsGroupVisibility';

/** VS Code при каждом вызове setKeysForSync заменяет весь список ключей расширения. */
export function registerSettingsSync(context: vscode.ExtensionContext): void {
	context.globalState.setKeysForSync([...CLUSTER_SYNC_KEYS, HIDDEN_GROUPS_STORAGE_KEY, FAVORITE_COMMANDS_SYNC_KEY]);
}
