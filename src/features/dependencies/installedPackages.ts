/**
 * Установленные пакеты проекта: каталоги `oscript_modules` с `opm-metadata.xml`.
 * @module installedPackages
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { MODULES_DIRECTORY } from '../../shared/oneScriptModules';
import { parseOpmMetadata, type OpmPackageDependency } from './opmMetadata';

/** Пакет, стоящий в `oscript_modules`. */
export interface InstalledPackage {
	name: string;
	version?: string;
	dependencies: OpmPackageDependency[];
}

/**
 * Читает метаданные одного локального пакета.
 *
 * @param root - Корень проекта
 * @param name - Имя каталога пакета в oscript_modules
 * @returns Пакет или undefined, если метаданные недоступны
 */
export function readInstalledPackage(root: string, name: string): InstalledPackage | undefined {
	const file = path.join(root, MODULES_DIRECTORY, name, 'opm-metadata.xml');
	try {
		const metadata = parseOpmMetadata(fs.readFileSync(file, 'utf8'));
		return metadata && { ...metadata, name: metadata.name ?? name };
	} catch {
		return undefined;
	}
}

/**
 * Пакеты из `oscript_modules` корня проекта.
 *
 * Каталог без `opm-metadata.xml` (например `bin`) пропускается.
 *
 * @param root - Корень проекта
 */
export function readInstalledPackages(root: string): InstalledPackage[] {
	const directory = path.join(root, MODULES_DIRECTORY);
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(directory, { withFileTypes: true });
	} catch {
		return [];
	}
	const packages: InstalledPackage[] = [];
	for (const entry of entries) {
		if (!entry.isDirectory()) {
			continue;
		}
		const pkg = readInstalledPackage(root, entry.name);
		if (pkg !== undefined) {
			packages.push(pkg);
		}
	}
	packages.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }));
	return packages;
}
