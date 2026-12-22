import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isWindowsFileBusy, replaceFile } from './replaceFile';

type AssertSaved = (files: string[]) => void;

/** Проверяет относительный путь в проекте, включая ограничения имён Windows. */
export function checkProjectPath(file: string): void {
	for (const part of file.split('/')) {
		if (!part || /[\\:\x00-\x1f?*"<>|]|[ .]$/.test(part)
			|| /^(?:\.git|\.1cpt|con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(part)) {
			throw new Error('Недопустимый путь ' + file);
		}
	}
}

/** Проверяем весь путь до записи, чтобы не выйти из проекта по ссылке. */
export async function projectFileTarget(root: string, file: string): Promise<{ file: string; size?: number }> {
	checkProjectPath(file);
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

/** Пишем через соседний временный файл, чтобы прерванная запись не испортила оригинал. */
async function write(file: string, bytes: Buffer, assertSaved?: AssertSaved, verify?: () => Promise<void>): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = file + '.' + randomUUID() + '.tmp';
	try {
		await fs.writeFile(temp, bytes, { flag: 'wx' });
		if (process.platform !== 'win32' && verify) {
			const stat = await fs.stat(file).catch(() => undefined);
			if (stat) {
				await fs.chmod(temp, stat.mode & 0o777);
			}
		}
		await replaceFile(temp, file, async () => {
			await verify?.();
			assertSaved?.([file]);
		});
	} finally {
		await fs.rm(temp, { force: true });
	}
}

/**
 * Проверяет все пути до начала записи и заменяет только изменившиеся файлы.
 * @param root корень установки
 * @param files содержимое по относительным путям в порядке записи
 * @param assertSaved проверка несохранённых правок в редакторе
 * @param guard повторная проверка файла, содержимое которого зависит от исходного текста
 * @returns Промис, который разрешается после установки файлов.
 */
export async function installProjectFiles(
	root: string,
	files: ReadonlyMap<string, Buffer>,
	assertSaved?: AssertSaved,
	guard?: { file: string; verify: () => Promise<void> }
): Promise<void> {
	const targets = await Promise.all([...files].map(async ([file, bytes]) => ({
		...await projectFileTarget(root, file), bytes, verify: file === guard?.file ? guard.verify : undefined
	})));
	assertSaved?.(targets.map(target => target.file));
	for (const target of targets) {
		if (!target.verify && target.size === target.bytes.length) {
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
		await write(target.file, target.bytes, assertSaved, target.verify);
	}
}
