import * as vscode from 'vscode';
import { spawn, exec, type ChildProcess } from 'node:child_process';
import { processAlive } from './cacheDir';
import { logger } from './logger';
import { ProcessOutputDecoder } from './processOutput';
import { pidSignalSender, signalUntilExit, waitProcessGone } from './processTermination';
import { untrustedWorkspaceBlocks, WORKSPACE_TRUST_REQUIRED } from './workspaceTrust';

const log = logger.scope('process');

/**
 * Результат выполнения отменяемого процесса
 */
export interface CancellableProcessResult {
	/** Успешность выполнения (exitCode === 0 и не было отмены) */
	success: boolean;
	/** Накопленный стандартный вывод */
	stdout: string;
	/** Накопленный поток ошибок */
	stderr: string;
	/** Код возврата процесса (при завершении сигналом или ошибке запуска — -1) */
	exitCode: number;
	/** Признак, что выполнение было прервано по CancellationToken */
	cancelled: boolean;
}

/**
 * Программа со списком аргументов: запускается без оболочки.
 *
 * Пакетные файлы Windows (.bat, .cmd) так не запускаются.
 */
export interface ProgramCall {
	/** Исполняемый файл */
	file: string;
	/** Аргументы, каждый передаётся программе как есть */
	args: readonly string[];
}

/** Строка для оболочки дочернего процесса либо программа с аргументами. */
export type ProcessCommand = string | ProgramCall;

/**
 * Команда запуска вместе с её окружением и уборкой
 */
export interface CommandRun {
	/** Что запустить */
	command: ProcessCommand;
	/** Переменные этого запуска поверх окружения задачи */
	env?: NodeJS.ProcessEnv;
	/** Уборка при отмене: дерево процессов завершается после неё */
	onCancel?: () => void | Promise<void>;
	/** Уборка после выхода отменённого процесса */
	onCancelled?: () => void;
	/** Уборка после выхода процесса при любом исходе */
	onExit?: () => void;
}

/**
 * Опции выполнения отменяемого процесса
 */
export interface CancellableProcessOptions {
	/** Рабочая директория */
	cwd?: string;
	/** Дополнительные переменные окружения (поверх process.env) */
	env?: NodeJS.ProcessEnv;
	/** Токен отмены: при срабатывании дерево процессов завершается принудительно */
	token?: vscode.CancellationToken;
	/** Колбэк живого вывода: вызывается на каждый чанк stdout и stderr */
	onOutput?: (chunk: string, stream: 'stdout' | 'stderr') => void;
	/** Уборка при отмене: дерево процессов завершается после неё, если процесс ещё не вышел сам */
	onCancel?: () => void | Promise<void>;
	/** Уборка после выхода отменённого процесса: то, что он успел запустить снаружи, ещё живо */
	onCancelled?: () => void;
	/** Уборка по окончании запуска при любом исходе, в том числе когда процесс не стартовал; после onCancelled */
	onExit?: () => void;
}

/**
 * Принудительно завершает процесс вместе с дочерними.
 *
 * На Windows обязателен taskkill /t: команды вроде vrunner.bat порождают
 * дерево процессов (cmd → oscript → 1cv8), и child.kill() убил бы только cmd.
 * На POSIX потомки могут пережить оболочку, поэтому и сигнал, и проверка
 * выхода адресованы всей группе через отрицательный pid.
 *
 * @param child - Корневой процесс
 */
async function killProcessTree(child: ChildProcess): Promise<void> {
	const { pid } = child;
	if (pid === undefined) {
		return;
	}
	// Во время уборки команда могла завершиться сама.
	const running = process.platform === 'win32'
		? child.exitCode === null && child.signalCode === null
		: processAlive(-pid);
	if (!running) {
		return;
	}
	log.info(`Отмена: завершаю дерево процессов pid ${pid}`);
	if (process.platform === 'win32') {
		exec(`taskkill /pid ${pid} /t /f`, (error) => {
			if (error) {
				log.warn(`taskkill для pid ${pid} завершился с ошибкой: ${error.message}`);
			}
		});
	} else {
		try {
			await signalUntilExit(
				pidSignalSender(-pid),
				[{ signal: 'SIGTERM', waitMs: 2000 }, { signal: 'SIGKILL', waitMs: 1000 }],
				(timeoutMs) => waitProcessGone(-pid, timeoutMs)
			);
		} catch (error) {
			log.warn(`Не удалось завершить группу процессов ${pid}: ${(error as Error).message}`);
		}
	}
}

/**
 * Выполняет команду как отменяемый процесс с живым выводом.
 *
 * В отличие от child_process.exec, позволяет:
 * - прервать выполнение по CancellationToken (с завершением всего дерева процессов);
 * - получать stdout/stderr по мере поступления (для TestRun.appendOutput).
 *
 * Промис никогда не отклоняется: ошибки запуска возвращаются как
 * { success: false, exitCode: -1, stderr: <сообщение> }.
 *
 * @param command - Строка команды для оболочки либо программа с аргументами
 * @param options - Опции выполнения
 * @returns Промис с результатом выполнения
 */
export function runCancellableCommand(
	command: ProcessCommand,
	options?: CancellableProcessOptions
): Promise<CancellableProcessResult> {
	return executeCommand(command, options).finally(() => {
		try {
			options?.onExit?.();
		} catch (error) {
			log.warn(`Уборка после запуска не удалась: ${(error as Error).message}`);
		}
	});
}

async function executeCommand(command: ProcessCommand, options?: CancellableProcessOptions): Promise<CancellableProcessResult> {
	const cancelledBeforeStart = { success: false, stdout: '', stderr: '', exitCode: -1, cancelled: true };
	if (options?.token?.isCancellationRequested) {
		return cancelledBeforeStart;
	}
	if (untrustedWorkspaceBlocks(typeof command === 'string' ? command : command.file)) {
		options?.onOutput?.(`${WORKSPACE_TRUST_REQUIRED}\n`, 'stderr');
		return { success: false, stdout: '', stderr: WORKSPACE_TRUST_REQUIRED, exitCode: -1, cancelled: false };
	}

	const cleanUpOnCancel = () => Promise.resolve()
		.then(() => options?.onCancel?.())
		.catch((error: unknown) => log.warn(`Уборка при отмене не удалась: ${(error as Error).message}`));

	if (options?.token) {
		// Терминал может закрыться сразу за open(). Не создаём дерево процессов ради его остановки.
		await Promise.resolve();
		if (options.token.isCancellationRequested) {
			await cleanUpOnCancel();
			options.onCancelled?.();
			return cancelledBeforeStart;
		}
	}

	return new Promise((resolve) => {
		let stdout = '';
		let stderr = '';
		let cancellation: Promise<void> | undefined;
		let settled = false;

		const spawnOptions = {
			cwd: options?.cwd,
			env: options?.env ? { ...process.env, ...options.env } : process.env,
			windowsHide: true,
			// На POSIX — собственная группа процессов, чтобы убивать всё дерево
			detached: process.platform !== 'win32'
		};
		let child: ChildProcess;
		try {
			child = typeof command === 'string'
				? spawn(command, { ...spawnOptions, shell: true })
				: spawn(command.file, command.args, { ...spawnOptions, shell: false });
		} catch (error) {
			// Отказ запуска без оболочки (например, EINVAL у пакетного файла) приходит исключением
			const message = (error as Error).message;
			options?.onOutput?.(message, 'stderr');
			resolve({ success: false, stdout, stderr: message, exitCode: -1, cancelled: false });
			return;
		}

		const finish = async (exitCode: number) => {
			if (settled) {
				return;
			}
			settled = true;
			cancellationSubscription?.dispose();
			const cancelled = cancellation !== undefined;
			if (cancelled) {
				await cancellation;
				options?.onCancelled?.();
			}
			resolve({
				success: exitCode === 0 && !cancelled,
				stdout,
				stderr,
				exitCode,
				cancelled
			});
		};

		const cancellationSubscription = options?.token?.onCancellationRequested(() => {
			cancellation = cleanUpOnCancel().then(() => killProcessTree(child));
		});

		// Кодировку выбирает декодер: на Windows консольные программы пишут не в UTF-8
		const stdoutDecoder = new ProcessOutputDecoder();
		const stderrDecoder = new ProcessOutputDecoder();
		child.stdout?.on('data', (chunk: Buffer) => {
			const text = stdoutDecoder.push(chunk);
			if (text !== '') {
				stdout += text;
				options?.onOutput?.(text, 'stdout');
			}
		});
		child.stderr?.on('data', (chunk: Buffer) => {
			const text = stderrDecoder.push(chunk);
			if (text !== '') {
				stderr += text;
				options?.onOutput?.(text, 'stderr');
			}
		});

		child.on('error', (error) => {
			stderr += error.message;
			options?.onOutput?.(error.message, 'stderr');
			void finish(-1);
		});

		child.on('close', (code) => {
			for (const [decoder, isStdout] of [[stdoutDecoder, true], [stderrDecoder, false]] as const) {
				const rest = decoder.flush();
				if (rest === '') {
					continue;
				}
				if (isStdout) {
					stdout += rest;
				} else {
					stderr += rest;
				}
				options?.onOutput?.(rest, isStdout ? 'stdout' : 'stderr');
			}
			void finish(code ?? -1);
		});
	});
}
