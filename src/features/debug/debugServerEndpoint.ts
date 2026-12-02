/**
 * Адрес HTTP-сервера отладки текущего окна.
 *
 * Файловая база поднимает dbgs, и порт знает только он. Клиент тестирования
 * подключается к отладке, если сеанс Vanessa открыт уже после неё.
 */

import { execFile } from 'node:child_process';
import { logger } from '../../shared/logger';
import {
	attachedDebugServerUrl,
	parseDebugSnapshot,
	parseUnixDebugSnapshot,
	portOfOwnedDebugServer,
} from './debugServerAddress';

const log = logger.scope('dap');

/** Сколько ждать снимок процессов. */
const PROBE_TIMEOUT_MS = 20_000;

/**
 * Адрес отладчика для клиента тестирования.
 *
 * Запуск файловой базы ищет dbgs этого окна. Подключение к серверной базе
 * берёт адрес из конфигурации отладки: свой dbgs там не стартует.
 *
 * @param configuration - Активная сессия отладки 1С
 * @param ancestorPid - Процесс окна
 */
export async function resolveDebugServerUrl(
	configuration: { request?: string; debugServerHost?: unknown; debugServerPort?: unknown },
	ancestorPid: number = process.pid
): Promise<string | undefined> {
	const attached = attachedDebugServerUrl(configuration);
	if (attached !== undefined) {
		return attached;
	}
	const port = await ownedDebugServerPort(ancestorPid);
	return port === undefined ? undefined : `http://localhost:${port}`;
}

/**
 * Порт dbgs, запущенного из этого окна.
 *
 * @param ancestorPid - Процесс окна
 */
export async function ownedDebugServerPort(ancestorPid: number): Promise<number | undefined> {
	try {
		const snapshot = process.platform === 'win32'
			? await windowsDebugSnapshot()
			: await unixDebugSnapshot();
		const port = portOfOwnedDebugServer(snapshot.chains, snapshot.portsByPid, ancestorPid);
		if (port === undefined && snapshot.chains.length > 0) {
			log.debug('dbgs запущен, порт этого окна не выбран');
		}
		return port;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		log.warn(`не удалось прочитать порт сервера отладки: ${message}`);
		return undefined;
	}
}

function windowsDebugSnapshot() {
	const script = [
		"Write-Output 'CHAIN'",
		"Get-CimInstance Win32_Process -Filter \"Name = 'dbgs.exe'\" | ForEach-Object {",
		'  $chain = New-Object System.Collections.Generic.List[int]',
		'  [void]$chain.Add([int]$_.ProcessId)',
		'  $parent = [int]$_.ParentProcessId',
		'  for ($i = 0; $i -lt 12 -and $parent -gt 0; $i++) {',
		'    [void]$chain.Add($parent)',
		'    $next = Get-CimInstance Win32_Process -Filter "ProcessId = $parent" -ErrorAction SilentlyContinue',
		'    if (-not $next) { break }',
		'    $parent = [int]$next.ParentProcessId',
		'  }',
		"  Write-Output ($chain -join ' ')",
		'}',
		"Write-Output 'PORT'",
		'netstat -ano -p tcp',
	].join('\n');
	const powershell = process.env.SystemRoot
		? `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
		: 'powershell.exe';
	return run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script]).then(parseDebugSnapshot);
}

function unixDebugSnapshot() {
	return run('ps', ['-eo', 'pid=,ppid=,comm=']).then(async (processes) => {
		const portsText = await run('ss', ['-ltnp']).catch(() => '');
		return parseUnixDebugSnapshot(processes, portsText);
	}).catch(() => ({ chains: [], portsByPid: new Map<number, number[]>() }));
}

function run(file: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(file, args, { encoding: 'utf8', windowsHide: true, timeout: PROBE_TIMEOUT_MS }, (error, stdout) => {
			if (error) {
				reject(error);
				return;
			}
			resolve(stdout);
		});
	});
}
