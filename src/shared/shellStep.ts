import * as vscode from 'vscode';
import { runCancellableCommand } from './cancellableProcess';

const MAX_EXEC_BUFFER_SIZE = 10 * 1024 * 1024;

/** Результат шага оболочки в пайплайне или хуке. */
interface ShellStepResult {
	exitCode: number;
	stdout: string;
	stderr: string;
	timeoutMessage?: string;
}

/**
 * Выполняет шаг оболочки с ограничением времени.
 *
 * @param command - Команда оболочки
 * @param cwd - Рабочий каталог
 * @param env - Окружение запуска
 * @param timeout - Ограничение в секундах, без него время не ограничено
 * @returns Промис с выводом процесса и причиной остановки по времени
 */
export async function runShellStep(
	command: string,
	cwd: string,
	env: NodeJS.ProcessEnv,
	timeout?: number
): Promise<ShellStepResult> {
	const cancellation = new vscode.CancellationTokenSource();
	const timer = timeout !== undefined && timeout > 0
		? setTimeout(() => cancellation.cancel(), timeout * 1000)
		: undefined;
	try {
		const { stdout, stderr, exitCode, cancelled } = await runCancellableCommand(command, {
			cwd, env, token: cancellation.token, maxBuffer: MAX_EXEC_BUFFER_SIZE,
		});
		return {
			exitCode: cancelled || exitCode < 0 ? 1 : exitCode,
			stdout,
			stderr,
			timeoutMessage: cancelled ? `превышено время выполнения шага (${timeout} с)` : undefined,
		};
	} finally {
		clearTimeout(timer);
		cancellation.dispose();
	}
}
