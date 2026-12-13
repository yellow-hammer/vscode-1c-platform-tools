/**
 * Расширения раскладки, как их называют команды.
 *
 * У выгрузки конфигуратора каталог расширения лежит в общем каталоге расширений,
 * у проекта EDT это каталог самого проекта расширения. Команда получает
 * каталог относительно рабочей области, имя каталога и имя из метаданных.
 * Собранный `*.cfe` зовётся по имени каталога, поэтому по нему же файл
 * приводится обратно к расширению.
 * @module extensionRoots
 */

import { lstatSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
	enclosingEdtProject,
	isExcludedFromLayout,
	resolveProjectLayout,
	sameOrUnder,
	type SourceFormat,
} from '../../shared/projectLayout';
import { CONVENTIONAL_PATHS, runnerPath, type ProjectPaths, type RelativeRoot } from '../../shared/projectPaths';
import { edtProjectName } from '../edt/edtRunner';
import { edtBaseProjectOf } from '../edt/edtSourceBridge';
import { isUsableExtensionFolderName } from './extensionDumpTargets';
import { cfeStem, findExtension, type ExtensionNames, type ExtensionScope } from './extensionSelection';

export const NO_PLACE_FOR_EDT_EXTENSION =
	'Нет подходящего каталога для расширения. Откройте папку с проектами 1C:EDT.';

/** Расширение из раскладки. */
export interface ExtensionEntry extends ExtensionNames {
	dir: string;
	format: SourceFormat;
}

/**
 * Расширение по корню раскладки.
 *
 * @param root - Корень относительно рабочей области
 */
export function extensionEntry(root: RelativeRoot): ExtensionEntry {
	const base = path.posix.basename(root.dir);
	// Расширение в корне рабочей области каталога не имеет: файлы зовутся по имени из метаданных
	const folder = base === '.' || base === '' ? root.name : base;
	return { dir: root.dir, folder, name: root.name || folder, format: root.format };
}

/**
 * Расширения области: решения, тестовые или все вместе.
 *
 * @param paths - Пути раскладки; без них список пуст
 * @param scope - Область
 */
export function extensionEntries(paths: ProjectPaths | undefined, scope: ExtensionScope | 'all'): ExtensionEntry[] {
	if (!paths) {
		return [];
	}
	const roots =
		scope === 'solution'
			? paths.extensions
			: scope === 'tests'
				? paths.testExtensions
				: [...paths.extensions, ...paths.testExtensions];
	return roots.map(extensionEntry);
}

/**
 * Расширение, в каталоге которого лежит путь: из вложенных самое глубокое.
 *
 * @param entries - Где искать
 * @param workspaceRoot - Корень рабочей области
 * @param absolute - Абсолютный путь файла или каталога
 */
export function extensionContaining(
	entries: readonly ExtensionEntry[],
	workspaceRoot: string,
	absolute: string
): ExtensionEntry | undefined {
	let found: ExtensionEntry | undefined;
	for (const entry of entries) {
		if (sameOrUnder(absolute, path.resolve(workspaceRoot, entry.dir)) && (!found || entry.dir.length > found.dir.length)) {
			found = entry;
		}
	}
	return found;
}

/** Как и обход раскладки, не переходим по ссылкам и не заходим в другие проекты. */
function canPlaceEdtProject(workspaceRoot: string, target: string): boolean {
	if (isExcludedFromLayout(workspaceRoot, target)) {
		return false;
	}
	let dir = workspaceRoot;
	for (const part of path.relative(workspaceRoot, target).split(path.sep)) {
		dir = path.join(dir, part);
		const entry = lstatSync(dir, { throwIfNoEntry: false });
		if (entry && !entry.isDirectory()) {
			return false;
		}
	}
	return !enclosingEdtProject(workspaceRoot, target);
}

/**
 * Каталог расширения 1C:EDT для выбранной конфигурации.
 *
 * @param workspaceRoot - Корень рабочей области
 * @param projectDir - Абсолютный каталог базового проекта
 * @param name - Имя расширения
 * @returns Промис, который разрешается относительным путём или undefined, если проекту нет места
 */
export async function newEdtExtensionDir(workspaceRoot: string, projectDir: string, name: string): Promise<string | undefined> {
	const siblingDir = path.dirname(projectDir);
	if (!sameOrUnder(siblingDir, workspaceRoot) || !isUsableExtensionFolderName(name)) {
		return undefined;
	}
	const base = edtProjectName(projectDir);
	if (!isUsableExtensionFolderName(base)) {
		return undefined;
	}
	const folder = `${base}.${name}`;
	const layout = await resolveProjectLayout(workspaceRoot);
	// Без подстановки активной базы: проект без известной связи не определяет каталог.
	const lookup = {
		configurations: [layout.configuration, ...layout.others].flatMap((root) => root?.format === 'edt' ? [root.dir] : []),
		projectName: edtProjectName,
	};
	const parents = new Set<string>();
	for (const extension of layout.extensions) {
		if (extension.format !== 'edt' || edtBaseProjectOf(extension.dir, lookup) !== projectDir) {
			continue;
		}
		if (extension.name.toLowerCase() === name.toLowerCase()) {
			return runnerPath(workspaceRoot, extension.dir);
		}
		parents.add(path.dirname(extension.dir));
	}
	if (parents.size === 0) {
		for (const relative of ['cfe', CONVENTIONAL_PATHS.cfe]) {
			const dir = path.join(workspaceRoot, relative);
			if (canPlaceEdtProject(workspaceRoot, path.join(dir, folder)) && (await isEmptyDirectory(dir))) {
				parents.add(dir);
			}
		}
	}
	const parent = parents.size === 1 ? [...parents][0] : siblingDir;
	const target = path.join(parent, folder);
	return canPlaceEdtProject(workspaceRoot, target) ? runnerPath(workspaceRoot, target) : undefined;
}

/**
 * Куда положить расширение, которого в исходниках ещё нет.
 *
 * @param workspaceRoot - Корень рабочей области
 * @param paths - Пути раскладки
 * @param name - Имя расширения
 * @param scope - Область
 * @returns Промис, который разрешается относительным путём или undefined, если проекту нет места
 */
export async function newExtensionDir(
	workspaceRoot: string,
	paths: ProjectPaths | undefined,
	name: string,
	scope: ExtensionScope
): Promise<string | undefined> {
	if (scope === 'tests') {
		return path.posix.join(paths?.testExtensionsContainer ?? CONVENTIONAL_PATHS.testsCfe, name);
	}
	const configuration = paths?.configuration;
	if (configuration?.format === 'edt') {
		return newEdtExtensionDir(workspaceRoot, path.resolve(workspaceRoot, configuration.dir), name);
	}
	return path.posix.join(paths?.extensionsContainer ?? CONVENTIONAL_PATHS.cfe, name);
}

async function isEmptyDirectory(absolute: string): Promise<boolean> {
	let entries: string[];
	try {
		entries = await fs.readdir(absolute);
	} catch {
		return false;
	}
	return entries.length === 0;
}

/**
 * Имена каталогов в `tests/cfe` выгрузки конфигуратора.
 *
 * @param workspaceRoot - Корень рабочей области
 * @param paths - Пути раскладки
 * @returns Имена каталогов; пусто, если каталога тестовых расширений нет
 */
export async function designerTestCatalogNames(
	workspaceRoot: string,
	paths: ProjectPaths | undefined
): Promise<string[]> {
	const relative = paths?.testExtensionsContainer ?? CONVENTIONAL_PATHS.testsCfe;
	let listed;
	try {
		listed = await fs.readdir(path.resolve(workspaceRoot, relative), { withFileTypes: true });
	} catch {
		return [];
	}
	return listed
		.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
		.map((entry) => entry.name)
		.sort((left, right) => left.localeCompare(right, 'ru'));
}

/**
 * Пустые каталоги в общем каталоге расширений выгрузки конфигуратора.
 *
 * @param workspaceRoot - Корень рабочей области
 * @param paths - Пути раскладки
 * @param existing - Расширения, которые уже есть: одноимённый пустой каталог не дублирует их
 * @returns Пустые каталоги в порядке имени
 */
export async function vacantExtensionEntries(
	workspaceRoot: string,
	paths: ProjectPaths | undefined,
	existing: readonly ExtensionNames[]
): Promise<ExtensionEntry[]> {
	const relative = paths?.extensionsContainer ?? CONVENTIONAL_PATHS.cfe;
	const parent = path.resolve(workspaceRoot, relative);
	let listed;
	try {
		listed = await fs.readdir(parent, { withFileTypes: true });
	} catch {
		return [];
	}
	const found: ExtensionEntry[] = [];
	for (const entry of listed) {
		if (!entry.isDirectory() || entry.name.startsWith('.') || !isUsableExtensionFolderName(entry.name)) {
			continue;
		}
		if (findExtension(existing, entry.name) !== undefined) {
			continue;
		}
		const dir = path.posix.join(relative, entry.name);
		if (!(await isEmptyDirectory(path.resolve(workspaceRoot, dir)))) {
			continue;
		}
		found.push({ dir, folder: entry.name, name: entry.name, format: 'designer' });
	}
	found.sort((left, right) => left.folder.localeCompare(right.folder, 'ru'));
	return found;
}

/** Файл `*.cfe` и расширение раскладки, к которому он относится. */
export interface CfeFileEntry extends ExtensionNames {
	/** Расширение исходников; undefined, когда файл ни к одному не относится. */
	root?: ExtensionEntry;
}

/**
 * Файлы `*.cfe` как расширения для окна выбора.
 *
 * Ключ выбора у файла свой, имя без `.cfe`, а имя из метаданных и каталог
 * приходят от расширения раскладки, если оно нашлось по любому из имён.
 *
 * @param cfeFiles - Имена файлов
 * @param roots - Расширения раскладки
 */
export function cfeFileEntries(cfeFiles: readonly string[], roots: readonly ExtensionEntry[]): CfeFileEntry[] {
	const stems = [...new Set(cfeFiles.map(cfeStem))];
	return stems.map((stem) => {
		const root = findExtension(roots, stem);
		return { folder: stem, name: root?.name ?? stem, dir: root?.dir, root };
	});
}
