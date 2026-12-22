import * as path from 'node:path';
import { checkProjectPath } from '../../shared/installProjectFiles';
import { Agent, agentIds, agentRoots, destinations } from './catalog';

export interface Location {
	root: string;
	base: string;
	agent?: Agent;
	assertSaved?: (files: string[]) => void;
}

/**
 * @param root корень проекта
 * @param destination имя агента или путь к каталогу навыков
 * @returns общий адрес проекта для штатных папок и отдельный адрес для произвольной
 */
export function location(root: string | undefined, destination: string): Location {
	const alias = destination.toLowerCase();
	const agent = agentIds.find(id => id === alias);
	if (!root && !path.isAbsolute(destination)) {
		throw new Error('Откройте папку проекта или укажите абсолютный путь');
	}
	if (root && agent) {
		return { root: path.resolve(root), base: destinations[agent], agent };
	}
	const dir = path.resolve(root ?? '', destination);
	const original = dir.split(path.sep).join('/');
	// В Windows и macOS учитываем регистр штатной папки при выборе формата.
	const normalized = process.platform === 'win32' || process.platform === 'darwin'
		? original.replace(/[A-Z]/g, c => c.toLowerCase()) : original;
	// Явный путь может указывать на подкаталог агента, в том числе в старой папке Copilot.
	const index = Math.max(...agentRoots.map(folder => (normalized + '/').lastIndexOf('/' + folder + '/')));
	const base = index < 0 ? path.basename(dir) : original.slice(index + 1);
	if (base) {
		checkProjectPath(base);
	}
	const target = base ? path.resolve(dir, ...base.split('/').map(() => '..')) : dir;
	if (index < 0) {
		return { root: target, base };
	}
	const local = normalized.slice(index + 1) + '/';
	const owner = local.startsWith('.github/copilot/skills/') ? 'copilot'
		: agentIds.find(id => local.startsWith(destinations[id] + '/'));
	return { root: target, base, agent: owner };
}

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
