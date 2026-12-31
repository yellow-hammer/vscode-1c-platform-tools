/** Снимок внешних настроек динамических списков EDT для правок формы. */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { MdSparrowParams } from './mdSparrowParams';
import { isDynamicList } from './formDynamicList';
import type { FormValueType } from './formViewerPanel';

export interface DynamicListFile {
	relativePath: string;
	before?: Buffer;
	after?: Buffer;
}

export function relativeListSettings(name: string): string {
	if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) { throw new Error('Некорректное имя реквизита.'); }
	return path.join('Attributes', name, 'ExtInfo', 'ListSettings.dcss');
}

/** Файлы, которые могут поменяться при изменении состава реквизитов. */
export function dynamicListPaths(operations: readonly MdSparrowParams[]): string[] {
	const names = new Set<string>();
	for (const operation of operations) {
		let candidates: (string | undefined)[];
		switch (operation.op) {
			case 'cf-form-attribute-add':
			case 'cf-form-attribute-set': {
				const payload = JSON.parse(operation.payloadJson ?? '{}') as { name?: string; type?: FormValueType };
				candidates = operation.op === 'cf-form-attribute-add'
					? [isDynamicList(payload.type) ? payload.name : undefined] : [payload.type ? operation.name : undefined];
				break;
			}
			case 'cf-form-attribute-rename': candidates = [operation.oldName, operation.newName]; break;
			case 'cf-form-attribute-delete': candidates = [operation.name]; break;
			default: continue;
		}
		for (const name of candidates) {
			if (name && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
				names.add(name);
			}
		}
	}
	return Array.from(names, relativeListSettings);
}

async function stat(file: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | undefined> {
	try {
		return await fs.lstat(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return undefined;
		}
		throw error;
	}
}

function conflict(file: string): Error {
	return new Error(`Проверьте связанный файл «${file}» и повторите действие.`);
}

async function readFile(directory: string, relative: string, missing?: Set<string>): Promise<Buffer | undefined> {
	const parts = relative.split(path.sep);
	const file = parts.pop()!;
	for (const part of parts) {
		directory = path.join(directory, part);
		const info = await stat(directory);
		if (!info) {
			if (!missing) { return undefined; }
			missing.add(directory);
			continue;
		}
		if (!info.isDirectory()) {
			throw conflict(relative);
		}
	}
	const target = path.join(directory, file);
	const info = await stat(target);
	if (!info) {
		return undefined;
	}
	if (!info.isFile()) {
		throw conflict(relative);
	}
	return fs.readFile(target);
}

function equal(first?: Buffer, second?: Buffer): boolean {
	return first && second ? first.equals(second) : first === second;
}

export async function readDynamicListFiles(directory: string, files: readonly string[]): Promise<DynamicListFile[]> {
	return Promise.all(files.map(async (relativePath) => ({ relativePath, before: await readFile(directory, relativePath) })));
}

export async function stageDynamicListFiles(directory: string, files: readonly DynamicListFile[]): Promise<void> {
	for (const { relativePath, before } of files) {
		if (before) {
			const target = path.join(directory, relativePath);
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, before);
		}
	}
}

export async function changedDynamicListFiles(directory: string, files: readonly DynamicListFile[]): Promise<DynamicListFile[]> {
	const updated = await Promise.all(files.map(async (file) => ({ ...file, after: await readFile(directory, file.relativePath) })));
	return updated.filter(({ before, after }) => !equal(before, after));
}

/** Ресурсы и буфер попадают в одну операцию Undo. Существующие файлы проверяются перед записью. */
export async function addDynamicListEdits(
	edit: vscode.WorkspaceEdit, directory: string, files: readonly DynamicListFile[], missing?: Set<string>
): Promise<void> {
	for (const { relativePath, before, after } of files) {
		const uri = vscode.Uri.file(path.join(directory, relativePath));
		const document = vscode.workspace.textDocuments.find(({ uri: opened }) => uri.toString() === opened.toString());
		if (document?.isDirty || !equal(await readFile(directory, relativePath, missing), before) || before && after) {
			throw conflict(relativePath);
		}
		if (after) {
			edit.createFile(uri, { contents: after });
		} else {
			edit.deleteFile(uri);
		}
	}
}

/** VS Code может успеть выполнить часть изменений ресурсов перед отказом WorkspaceEdit. */
export async function restoreDynamicListFiles(directory: string, files: readonly DynamicListFile[]): Promise<void> {
	for (const { relativePath, before, after } of [...files].reverse()) {
		const target = path.join(directory, relativePath);
		if (!equal(await readFile(directory, relativePath), after)) {
			continue;
		}
		if (before) {
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, before, { flag: 'wx' });
		} else {
			await fs.unlink(target);
		}
	}
}
