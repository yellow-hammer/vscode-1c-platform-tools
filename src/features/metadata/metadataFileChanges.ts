/**
 * Изменения файлов описаний метаданных для тех, кто показывает прочитанное.
 *
 * Сигнал приходит двумя путями. Правка через md-sparrow сообщает о своих файлах
 * сразу после записи: дерево, палитра и панели пишут одним каналом. Запись со
 * стороны (git, внешний редактор, конфигуратор) ловит наблюдатель файловой
 * системы. Своё от чужого отличает версия содержимого: её запоминают перед
 * чтением, и событие без расхождения с ней ничего не значит. Переименование и
 * удаление объекта сообщают ещё и куда ушёл его файл.
 *
 * @module metadataFileChanges
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { directoryKey, sameOrUnder } from '../../shared/projectLayout';
import { logger } from '../../shared/logger';
import { formatOfFile } from '../../shared/objectPaths';

const changed = new vscode.EventEmitter<readonly string[]>();

/** Файлы описаний, которые записала правка через md-sparrow. */
export const onDidChangeMetadataFiles: vscode.Event<readonly string[]> = changed.event;

const supportChanged = new vscode.EventEmitter<string>();

/** У правил поддержки свой файл. Версия самого объекта при смене правила остаётся прежней. */
export function notifyMetadataSupportChanged(configuration: string): void {
	const dir = path.dirname(configuration);
	supportChanged.fire(formatOfFile(configuration) === 'edt' ? path.dirname(dir) : dir);
}

/** Обновляет доступность правки открытой панели после смены правил её конфигурации. */
export function watchMetadataSupport(
	panel: vscode.WebviewPanel,
	file: () => string,
	refresh: () => Promise<void>
): void {
	let closed = false;
	let pending = Promise.resolve();
	const subscription = supportChanged.event((root) => {
		if (sameOrUnder(file(), root)) {
			pending = pending.then(() => closed ? undefined : refresh()).catch((error: unknown) => {
				logger.scope('metadata').warn(`Не удалось обновить режим поддержки ${file()}: ${error}`);
			});
		}
	});
	panel.onDidDispose(() => {
		closed = true;
		subscription.dispose();
	});
}

/** Есть ли в редакторе несохранённые изменения этого файла. */
export function isMetadataFileDirty(file: string): boolean {
	const key = directoryKey(file);
	return vscode.workspace.textDocuments.some((doc) =>
		doc.isDirty && doc.uri.scheme === 'file' && directoryKey(doc.uri.fsPath) === key);
}

/**
 * Сообщает о записанных файлах описаний.
 *
 * @param files - Пути к файлам; пустые пропускаются
 */
export function notifyMetadataFilesChanged(files: readonly (string | undefined)[]): void {
	const written = files.filter((file): file is string => typeof file === 'string' && file.length > 0);
	if (written.length > 0) {
		changed.fire(written);
	}
}

/** Файл описания ушёл с места по правке через md-sparrow. */
export interface MetadataFileMove {
	readonly from: string;
	/** Новый путь переименованного объекта; у удалённого его нет. */
	readonly to?: string;
	/** Перемещён каталог со всеми файлами содержимого. */
	readonly directory?: boolean;
}

const moved = new vscode.EventEmitter<MetadataFileMove>();
export const onDidMoveMetadataFile: vscode.Event<MetadataFileMove> = moved.event;

/**
 * Сообщает, что объект переименован или удалён: о записи его файлов сообщают отдельно.
 *
 * @param move - Прежний путь к описанию и новый, если объект переименован
 */
export function notifyMetadataFileMoved(move: MetadataFileMove): void {
	moved.fire(move);
}

/** Запись идёт пачкой событий: проверяем версию, когда они стихли. */
const SETTLE_MS = 300;

/** Версия отсутствующего файла: удаление и переименование тоже изменение. */
const MISSING = 'нет файла';

/**
 * Версия содержимого файла: хеш байтов. Запись того же содержимого версию не меняет.
 *
 * @param file - Путь к файлу
 */
export async function metadataFileVersion(file: string): Promise<string> {
	try {
		return createHash('sha256').update(await fs.readFile(file)).digest('hex');
	} catch {
		return MISSING;
	}
}

/** Проверка перед записью по координатам из открытого макета. */
export async function templateWriteConflict(file: string, version: string): Promise<string | undefined> {
	const current = await metadataFileVersion(file);
	if (current === MISSING || current !== version) {
		return 'Макет изменился. Откройте его заново.';
	}
	if (isMetadataFileDirty(file)) {
		return `Сначала сохраните или отмените правки в файле «${path.basename(file)}».`;
	}
	return undefined;
}

/** Слежение за файлом описания, который показывает панель. */
export interface MetadataFileWatch extends vscode.Disposable {
	/** Содержимое на диске разошлось с запомненной версией. */
	readonly onDidChange: vscode.Event<void>;
	/** Запоминает и возвращает версию на диске, в том числе когда файла нет. */
	remember(): Promise<string>;
	/** Содержимое на диске и в редакторе соответствует прочитанному. */
	isCurrent(): Promise<boolean>;
	/** Переименование или удаление объекта, после которого файла нет на месте. */
	moved(): MetadataFileMove | undefined;
	/**
	 * Своя операция над файлом: события в это время откладываются и проверяются
	 * после неё, когда версия уже запомнена заново.
	 */
	run<T>(operation: () => Promise<T>): Promise<T>;
}

/**
 * Следит за файлом описания: правки через md-sparrow и запись на диск со стороны.
 *
 * О расхождении сообщает один раз на версию: повторные события той же записи
 * не будят подписчика снова. Первая проверка идёт сразу: файл мог измениться,
 * пока его читали.
 *
 * @param file - Путь к файлу описания
 * @param known - Версия, с которой читали файл, от {@link metadataFileVersion}
 * @param settleMs - Пауза, после которой проверяется версия
 * @param baseDirectory - Существующий каталог, если родительский каталог файла ещё не создан
 */
export function watchMetadataFile(
	file: string,
	known: string,
	settleMs = SETTLE_MS,
	baseDirectory = path.dirname(file)
): MetadataFileWatch {
	const key = directoryKey(file);
	const emitter = new vscode.EventEmitter<void>();
	const watcher = vscode.workspace.createFileSystemWatcher(
		new vscode.RelativePattern(vscode.Uri.file(baseDirectory), path.relative(baseDirectory, file).split(path.sep).join('/'))
	);
	let version = known;
	let reported: string | undefined;
	let move: MetadataFileMove | undefined;
	let busy = 0;
	let missed = false;
	let disposed = false;
	let timer: NodeJS.Timeout | undefined;

	const check = async (): Promise<void> => {
		timer = undefined;
		if (disposed) {
			return;
		}
		if (busy > 0) {
			missed = true;
			return;
		}
		const current = await metadataFileVersion(file);
		if (disposed) {
			return;
		}
		// Своя операция началась, пока читали файл: проверка повторится после неё
		if (busy > 0) {
			missed = true;
			return;
		}
		if (current === version || current === reported) {
			return;
		}
		reported = current;
		emitter.fire();
	};

	const schedule = (): void => {
		if (disposed) {
			return;
		}
		if (busy > 0) {
			missed = true;
			return;
		}
		if (timer) {
			clearTimeout(timer);
		}
		timer = setTimeout(() => void check(), settleMs);
	};

	const subscriptions: vscode.Disposable[] = [
		watcher,
		watcher.onDidChange(schedule),
		watcher.onDidCreate(schedule),
		watcher.onDidDelete(schedule),
		onDidChangeMetadataFiles((files) => {
			if (files.some((item) => directoryKey(item) === key)) {
				schedule();
			}
		}),
		moved.event((item) => {
			if (directoryKey(item.from) === key) {
				move = item;
			}
		}),
		emitter,
	];

	schedule();

	return {
		onDidChange: emitter.event,
		async isCurrent(): Promise<boolean> {
			return await metadataFileVersion(file) === version && !isMetadataFileDirty(file);
		},
		async remember(): Promise<string> {
			version = await metadataFileVersion(file);
			reported = undefined;
			// Файл снова на месте: прежнее переименование или удаление к нему уже не относится
			if (version !== MISSING) {
				move = undefined;
			}
			return version;
		},
		moved(): MetadataFileMove | undefined {
			return move;
		},
		async run<T>(operation: () => Promise<T>): Promise<T> {
			busy += 1;
			try {
				return await operation();
			} finally {
				busy -= 1;
				if (busy === 0 && missed) {
					missed = false;
					schedule();
				}
			}
		},
		dispose(): void {
			disposed = true;
			if (timer) {
				clearTimeout(timer);
				timer = undefined;
			}
			for (const subscription of subscriptions) {
				subscription.dispose();
			}
		},
	};
}
