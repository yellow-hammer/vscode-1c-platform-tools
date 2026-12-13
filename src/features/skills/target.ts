import * as path from 'node:path';
import { Location, location } from './store';

/**
 * Разрешает явное назначение на хосте расширения без открытия выбора папки.
 * @param root текущая папка проекта, если она определена
 * @param destination псевдоним агента либо путь к каталогу навыков
 * @param folders URI папок рабочей области
 * @param remoteName тип удалённого хоста расширения
 * @returns адрес установки; неоднозначный относительный путь отклоняется
 */
export function explicitLocation(
	root: string | undefined,
	destination: string,
	folders: readonly { scheme: string; fsPath: string }[],
	remoteName: string | undefined
): Location {
	if (!root && !path.isAbsolute(destination) && folders.length === 1) {
		const folder = folders[0];
		if (folder.scheme !== 'file' && !(folder.scheme === 'vscode-remote' && remoteName)) {
			throw new Error('Откройте проект в файловой системе хоста расширения');
		}
		root = folder.fsPath;
	}
	return location(root, destination);
}
