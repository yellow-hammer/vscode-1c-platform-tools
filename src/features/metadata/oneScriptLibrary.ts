/**
 * Состав текущего проекта OneScript (md-sparrow `onescript-library`).
 *
 * Ответ кэшируется вместе с путями, которые прочитал md-sparrow: пока они в том же
 * состоянии, JVM не запускается.
 *
 * @module oneScriptLibrary
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { directoryKey } from '../../shared/projectLayout';
import { oneScriptTasksDirectory, oneScriptTestsPath } from '../../shared/oneScriptLayout';
import { ensureMdSparrowRuntime } from './mdSparrowBootstrap';
import { cacheFilePath, readCachedEntry, runtimeSalt, writeCached } from './mdSparrowCache';
import { runMdSparrowParamsRead } from './mdSparrowParams';

const OPERATION = 'onescript-library';

/** Исходник OneScript: контракт `OneScriptLibrary.Member` из md-sparrow. */
export interface OneScriptLibraryMember {
	readonly kind: 'class' | 'module' | 'controller';
	readonly name: string;
	/** Путь от корня проекта через `/`. */
	readonly file: string;
}

type InputKind = 'file' | 'directory' | 'other' | 'missing';

/** Путь, от которого зависит состав. Время есть, когда важно содержимое файла или список каталога. */
interface OneScriptLibraryInput {
	readonly file: string;
	readonly kind: InputKind;
	readonly modified?: number;
}

/** Ответ md-sparrow: контракт `OneScriptLibrary.Library`. */
export interface OneScriptLibrary {
	readonly members: readonly OneScriptLibraryMember[];
	readonly inputs: readonly OneScriptLibraryInput[];
}

/**
 * Состав библиотеки в корне проекта: из кэша, пока прочитанные пути не менялись, иначе от md-sparrow.
 *
 * @param context - Контекст расширения
 * @param root - Корень проекта
 * @returns Промис, который разрешается составом библиотеки
 */
export async function loadOneScriptLibrary(context: vscode.ExtensionContext, root: string): Promise<OneScriptLibrary> {
	const runtime = await ensureMdSparrowRuntime(context, root);
	const cache = cacheFilePath(context, OPERATION, root);
	const oneScriptExcludedDirs = [path.resolve(root, oneScriptTestsPath(root)), oneScriptTasksDirectory(root)];
	const [runtimeKey, entry] = await Promise.all([runtimeSalt(runtime), readCachedEntry(cache, isOneScriptLibrary)]);
	const salt = JSON.stringify([runtimeKey, oneScriptExcludedDirs]);
	if (entry?.fingerprint === salt && (await unchanged(root, entry.payload.inputs))) {
		return entry.payload;
	}
	const result = await runMdSparrowParamsRead(
		runtime, { op: OPERATION, projectRoot: root, oneScriptExcludedDirs }, { cwd: root }
	);
	if (result.exitCode !== 0) {
		throw new Error(result.stderr.trim() || result.stdout.trim() || `код ${result.exitCode}`);
	}
	const library: unknown = JSON.parse(result.stdout);
	if (!isOneScriptLibrary(library)) {
		throw new Error('Не удалось разобрать ответ md-sparrow.');
	}
	await writeCached(cache, salt, library);
	return library;
}

/**
 * Меняет ли событие наблюдателя состав библиотеки.
 *
 * @param root - Корень проекта
 * @param library - Прочитанный состав
 * @param file - Путь из события
 * @param listing - Путь появился или исчез; иначе изменилось содержимое файла
 */
export function affectsLibrary(root: string, library: OneScriptLibrary, file: string, listing: boolean): boolean {
	const { all, content } = inputKeys(root, library);
	const key = directoryKey(file);
	if (all.has(key)) {
		return listing || content.has(key);
	}
	if (!listing) {
		return false;
	}
	if (all.has(directoryKey(path.dirname(file)))) {
		return true;
	}
	// Прочитанный каталог исчезает вместе с родителем
	const prefix = key + path.sep;
	return [...all].some((input) => input.startsWith(prefix));
}

/** Наблюдатель спрашивает про каждое событие в проекте, а путей в ответе сотни. */
const keysByLibrary = new WeakMap<OneScriptLibrary, { all: ReadonlySet<string>; content: ReadonlySet<string> }>();

function inputKeys(root: string, library: OneScriptLibrary): { all: ReadonlySet<string>; content: ReadonlySet<string> } {
	let keys = keysByLibrary.get(library);
	if (!keys) {
		const all = new Set<string>();
		const content = new Set<string>();
		for (const input of library.inputs) {
			const key = directoryKey(path.resolve(root, input.file));
			all.add(key);
			if (input.modified !== undefined) {
				content.add(key);
			}
		}
		keys = { all, content };
		keysByLibrary.set(library, keys);
	}
	return keys;
}

/** Время сравнивается в целых миллисекундах: так его отдаёт md-sparrow. */
async function unchanged(root: string, inputs: readonly OneScriptLibraryInput[]): Promise<boolean> {
	const states = await Promise.all(inputs.map(async (input) => {
		try {
			const stat = await fs.stat(path.resolve(root, input.file), { bigint: true });
			const kind: InputKind = stat.isFile() ? 'file' : stat.isDirectory() ? 'directory' : 'other';
			return kind === input.kind && (input.modified === undefined || Number(stat.mtimeMs) === input.modified);
		} catch {
			return input.kind === 'missing';
		}
	}));
	return states.every(Boolean);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isMember(value: unknown): value is OneScriptLibraryMember {
	return isRecord(value) && (value.kind === 'class' || value.kind === 'module' || value.kind === 'controller')
		&& typeof value.name === 'string' && typeof value.file === 'string';
}

function isInput(value: unknown): value is OneScriptLibraryInput {
	return isRecord(value) && typeof value.file === 'string'
		&& ['file', 'directory', 'other', 'missing'].includes(String(value.kind))
		&& (value.modified === undefined || typeof value.modified === 'number');
}

function isOneScriptLibrary(value: unknown): value is OneScriptLibrary {
	return isRecord(value)
		&& Array.isArray(value.members) && value.members.every(isMember)
		&& Array.isArray(value.inputs) && value.inputs.every(isInput);
}
