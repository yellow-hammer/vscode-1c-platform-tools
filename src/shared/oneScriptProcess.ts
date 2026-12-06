import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import crossSpawn = require('cross-spawn');
import { findExecutable } from './executableLookup';
import { decodeProcessOutput } from './processOutput';

/** Читает не более maxBuffer байт из каждого потока, как execFile. */
async function readOutput(stream: Readable, chunks: Buffer[], maxBuffer: number): Promise<void> {
	let bytes = 0;
	for await (const chunk of stream) {
		if (bytes + chunk.length > maxBuffer) {
			chunks.push(chunk.subarray(0, maxBuffer - bytes));
			throw new Error(`Вывод процесса превысил ${maxBuffer} байт`);
		}
		chunks.push(chunk);
		bytes += chunk.length;
	}
}

/** Запускает OneScript или opm с отдельными аргументами, включая пакетные файлы Windows. */
export async function runOneScriptTool(
	command: string,
	args: string[],
	options: { env: NodeJS.ProcessEnv; cwd?: string; timeout?: number; maxBuffer?: number }
): Promise<{ success: boolean; stdout: string; stderr: string; exitCode: number }> {
	const { env, cwd, timeout, maxBuffer = 1024 * 1024 } = options;
	let child: ChildProcessByStdio<null, Readable, Readable> | undefined;
	const stdout: Buffer[] = [];
	const stderr: Buffer[] = [];
	let exitCode = 1;
	let failure = '';
	try {
		// Для имени из PATH запускаем именно файл из окружения проекта.
		const file = process.platform === 'win32' ? findExecutable(command, env, cwd) : command;
		if (!file) {
			throw new Error(`Программа не найдена: ${command}`);
		}
		const spawnFile = process.platform === 'win32' && /\.(bat|cmd)$/i.test(file) ? crossSpawn.spawn : spawn;
		child = spawnFile(file, args, { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
		const signal = timeout === undefined ? undefined : AbortSignal.timeout(timeout);
		const [[code]] = await Promise.all([
			once(child, 'close', { signal }),
			readOutput(child.stdout, stdout, maxBuffer),
			readOutput(child.stderr, stderr, maxBuffer),
		]);
		exitCode = code ?? 1;
	} catch (error) {
		child?.kill();
		child?.stdout.destroy();
		child?.stderr.destroy();
		failure = (error as Error).message;
	}
	return {
		success: exitCode === 0,
		stdout: decodeProcessOutput(Buffer.concat(stdout)),
		stderr: decodeProcessOutput(Buffer.concat(stderr)) || failure,
		exitCode,
	};
}
