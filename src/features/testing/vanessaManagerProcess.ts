import { execFile } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { networkInterfaces } from 'node:os';
import * as path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { processAlive } from '../../shared/cacheDir';
import { readProcessCommandLine } from '../../shared/ibsrvDataLock';
import type { OpenVanessaManager } from './vanessaSession';

const execute = promisify(execFile);
const psOptions = ['-NoProfile', '-NonInteractive', '-Command'];

/** Узнаёт менеджер по роли, порту MCP и точному пути его копии VBParams. */
export function isVanessaManager(line: string, manager: OpenVanessaManager): boolean {
	const file = /(?:^|;)VBParams=(.+?)(?=[;"]|\s+\/\w|$)/i.exec(line)?.[1];
	const port = /(?:^|;)mcpPort=(\d+)(?:;|"|$)/i.exec(line)?.[1];
	return /(?:^|\s)\/TESTMANAGER(?:\s|$)/i.test(line) && !!file && path.relative(file, manager.settingsFile) === ''
		&& port === (new URL(manager.endpoint).port || '80');
}

/** Возвращает единственный процесс менеджера, которому принадлежат настройки и адрес. */
export async function vanessaManagerPid(manager: OpenVanessaManager): Promise<number> {
	const hostname = new URL(manager.endpoint).hostname.replace(/^\[|\]$/g, '');
	const { address } = await lookup(hostname);
	const local = address === '::1' || address.startsWith('127.') || Object.values(networkInterfaces())
		.some(interfaces => interfaces?.some(entry => entry.address === address));
	if (!local) {
		throw new Error('Закройте менеджер VA на компьютере, где он запущен.');
	}
	let ids: number[];
	if (process.platform === 'win32') {
		const { stdout } = await execute('powershell.exe', [...psOptions,
			"Get-Process -Name 1cv8,1cv8c -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id; exit 0"
		], { windowsHide: true });
		ids = stdout.trim().split(/\s+/).map(Number).filter(n => n > 0);
	} else {
		const { stdout } = await execute('ps', ['-axo', 'pid=,comm=']);
		ids = stdout.split('\n').flatMap(line => {
			const match = /^\s*(\d+)\s+(?:.*\/)?1cv8c?\s*$/i.exec(line);
			return match ? [Number(match[1])] : [];
		});
	}
	const matches = await Promise.all(ids.map(async pid =>
		isVanessaManager(await readProcessCommandLine(pid) ?? '', manager) ? pid : undefined));
	const found = matches.filter(pid => pid !== undefined);
	if (found.length !== 1) {
		throw new Error('Не удалось определить процесс менеджера VA. Закройте его окно в 1С.');
	}
	return found[0];
}

/** Запрашивает обычное закрытие окна 1С и ждёт выхода именно этого менеджера. */
export async function closeVanessaManagerWindow(pid: number, manager: OpenVanessaManager): Promise<void> {
	if (!isVanessaManager(await readProcessCommandLine(pid) ?? '', manager)) {
		throw new Error('Процесс менеджера VA изменился. Обновите состояние сеанса.');
	}
	if (process.platform === 'win32') {
		await execute('powershell.exe', [...psOptions,
			`if (!(Get-Process -Id ${pid}).CloseMainWindow()) { exit 1 }`
		], { windowsHide: true });
	} else {
		process.kill(pid, 'SIGTERM');
	}
	const deadline = Date.now() + 30_000;
	while (processAlive(pid)) {
		if (Date.now() >= deadline) {
			throw new Error('Менеджер VA ожидает закрытия. Проверьте окно 1С.');
		}
		await delay(250);
	}
}
