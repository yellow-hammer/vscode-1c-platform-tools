import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isWindowsFileBusy, replaceFile } from '../../shared/replaceFile';
import { Catalog, checkPath, render, sources } from './catalog';
import { editInstructions } from './codexRules';
import type { Location } from './target';

/** Проверяем весь путь до записи, чтобы не выйти из проекта по ссылке. */
async function destination(root: string, file: string): Promise<{ file: string; size?: number }> {
	checkPath(file);
	const full = path.join(root, file);
	let current = root;
	for (const part of ['', ...file.split('/')]) {
		current = path.join(current, part);
		try {
			const stat = await fs.lstat(current);
			if (current === full ? !stat.isFile() : !stat.isDirectory()) {
				throw new Error('Проверьте ссылку или тип файла ' + current);
			}
			if (current === full) {
				return { file: full, size: stat.size };
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				throw error;
			}
			break;
		}
	}
	return { file: full };
}

async function readInstructions(root: string): Promise<Buffer> {
	const override = await destination(root, 'AGENTS.override.md');
	if (override.size !== undefined) {
		throw new Error('Codex пропустит AGENTS.md. Перенесите инструкции из AGENTS.override.md в AGENTS.md.');
	}
	const { file } = await destination(root, 'AGENTS.md');
	return fs.readFile(file).catch(error => {
		if (error.code !== 'ENOENT') {
			throw error;
		}
		return Buffer.alloc(0);
	});
}

/** Пишем через соседний временный файл, чтобы прерванная запись не испортила оригинал. */
async function write(loc: Location, file: string, bytes: Buffer, original?: Buffer): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = file + '.' + randomUUID() + '.tmp';
	try {
		await fs.writeFile(temp, bytes, { flag: 'wx' });
		if (process.platform !== 'win32' && original) {
			const stat = await fs.stat(file).catch(() => undefined);
			if (stat) {
				await fs.chmod(temp, stat.mode & 0o777);
			}
		}
		await replaceFile(temp, file, async () => {
			if (original && !original.equals(await readInstructions(loc.root))) {
				throw new Error('AGENTS.md изменился во время установки. Проверьте файл и повторите установку.');
			}
			loc.assertSaved?.([file]);
		});
	} finally {
		await fs.rm(temp, { force: true });
	}
}

async function install(loc: Location, catalog: Catalog, withInstructions: boolean): Promise<void> {
	const { root, base, agent } = loc;
	const files = render(catalog, base, root, agent);
	const original = withInstructions ? await readInstructions(root) : undefined;
	if (original) {
		const updated = editInstructions(original, catalog);
		if (!updated.equals(original)) {
			files.set('AGENTS.md', updated);
		}
	}
	// Дерево считает набор установленным по главному SKILL.md, поэтому пишем его последним.
	const marker = path.posix.join(base, sources[catalog.source].marker, 'SKILL.md');
	const main = files.get(marker);
	if (main) {
		files.delete(marker);
		files.set(marker, main);
	}
	const targets = await Promise.all([...files].map(async ([file, bytes]) => ({
		...await destination(root, file), bytes, original: file === 'AGENTS.md' ? original : undefined
	})));
	loc.assertSaved?.(targets.map(target => target.file));
	for (const target of targets) {
		if (!target.original && target.size === target.bytes.length) {
			// Если чтение заблокировано, остаётся обычная замена с повторами на Windows.
			const current = await fs.readFile(target.file).catch(error => {
				if (error.code !== 'ENOENT' && !isWindowsFileBusy(error)) {
					throw error;
				}
				return undefined;
			});
			if (current?.equals(target.bytes)) {
				continue;
			}
		}
		await write(loc, target.file, target.bytes, target.original);
	}
}

// Два набора Codex меняют один раздел AGENTS.md. Следующий читает файл после завершения предыдущего.
let pending = Promise.resolve();

/**
 * Устанавливает весь набор в выбранный каталог.
 * @param loc место установки и проверка открытых документов
 * @param catalog проверенный набор навыков
 * @returns Промис, который разрешается после записи всех файлов набора.
 */
export function installSkills(loc: Location, catalog: Catalog): Promise<void> {
	if (loc.agent !== 'codex' || !catalog.rules.size) {
		return install(loc, catalog, false);
	}
	const next = pending.then(() => install(loc, catalog, true));
	pending = next.catch(() => {});
	return next;
}
