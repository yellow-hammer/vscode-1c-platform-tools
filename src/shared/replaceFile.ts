import * as fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** Коды, с которыми Windows не заменяет файл, пока его читает другой процесс. */
const BUSY_CODES: ReadonlySet<string> = new Set(['EBUSY', 'EPERM', 'EACCES']);
const REPLACE_ATTEMPTS = 5;
const REPLACE_RETRY_MS = 50;

/**
 * Определяет ошибки, при которых Windows может временно блокировать доступ к файлу.
 * @param error ошибка файловой операции
 * @returns true, если операция может пройти после короткой паузы
 */
export function isWindowsFileBusy(error: unknown): boolean {
	return process.platform === 'win32' && BUSY_CODES.has((error as NodeJS.ErrnoException).code ?? '');
}

/**
 * Заменяет файл переименованием. На Windows повторяет попытку, если файл занят.
 * @param source временный файл рядом с целевым
 * @param target путь назначения
 * @param beforeReplace проверка перед каждой попыткой, включая повторы после паузы
 * @returns Промис, который разрешается после замены файла.
 */
export async function replaceFile(source: string, target: string, beforeReplace?: () => Promise<void>): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		if (beforeReplace) {
			await beforeReplace();
		}
		try {
			await fs.rename(source, target);
			return;
		} catch (error) {
			if (!isWindowsFileBusy(error) || attempt >= REPLACE_ATTEMPTS) {
				throw error;
			}
			await delay(REPLACE_RETRY_MS);
		}
	}
}
