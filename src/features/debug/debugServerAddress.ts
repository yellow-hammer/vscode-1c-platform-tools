/**
 * Разбор адреса сервера отладки без обращения к процессам.
 *
 * Файловая база поднимает dbgs в диапазоне 1550-1559. Порт выбирает dbgs,
 * в конфигурации запуска его нет.
 */

/** Диапазон портов, который адаптер отдаёт dbgs. */
export const DEBUG_SERVER_PORT_MIN = 1550;
const DEBUG_SERVER_PORT_MAX = 1559;

/**
 * Один порт отладки среди найденных. Несколько портов не угадываются.
 *
 * @param ports - Порты dbgs этого окна
 */
export function chooseDebugServerPort(ports: readonly number[]): number | undefined {
	const unique = [...new Set(ports.filter(
		(port) => Number.isInteger(port) && port >= DEBUG_SERVER_PORT_MIN && port <= DEBUG_SERVER_PORT_MAX
	))];
	return unique.length === 1 ? unique[0] : undefined;
}

/**
 * Порты LISTENING из вывода netstat, в диапазоне сервера отладки.
 *
 * @param netstat - Вывод `netstat -ano -p tcp`
 * @returns Порты по pid слушателя
 */
export function parseListeningDebugPorts(netstat: string): Map<number, number[]> {
	const ports = new Map<number, number[]>();
	for (const line of netstat.split(/\r?\n/)) {
		const match = /^\s*TCP\s+\S+:(\d+)\s+\S+\s+(?:LISTENING|ПРОСЛУШИВАНИЕ)\s+(\d+)\s*$/i.exec(line);
		if (!match) {
			continue;
		}
		const port = Number(match[1]);
		const pid = Number(match[2]);
		if (port < DEBUG_SERVER_PORT_MIN || port > DEBUG_SERVER_PORT_MAX) {
			continue;
		}
		const list = ports.get(pid) ?? [];
		list.push(port);
		ports.set(pid, list);
	}
	return ports;
}

/**
 * Порт dbgs, чей процесс-предок это окно редактора.
 *
 * @param chains - Цепочки pid: первый элемент dbgs, дальше родители
 * @param portsByPid - Слушающие порты
 * @param ancestorPid - Процесс окна, в котором идёт отладка
 */
export function portOfOwnedDebugServer(
	chains: readonly (readonly number[])[],
	portsByPid: ReadonlyMap<number, readonly number[]>,
	ancestorPid: number
): number | undefined {
	const ports: number[] = [];
	for (const chain of chains) {
		const pid = chain[0];
		if (pid === undefined || !chain.includes(ancestorPid)) {
			continue;
		}
		ports.push(...(portsByPid.get(pid) ?? []));
	}
	return chooseDebugServerPort(ports);
}

/** Снимок процессов dbgs и слушающих портов. */
export interface DebugSnapshot {
	chains: number[][];
	portsByPid: Map<number, number[]>;
}

/**
 * Цепочки dbgs и слушающие порты из снимка Windows.
 *
 * @param text - Вывод сценария: блоки CHAIN и PORT
 */
export function parseDebugSnapshot(text: string): DebugSnapshot {
	const chainLines: string[] = [];
	const portLines: string[] = [];
	let section: 'none' | 'chain' | 'port' = 'none';
	for (const line of text.split(/\r?\n/)) {
		if (line.trim() === 'CHAIN') {
			section = 'chain';
			continue;
		}
		if (line.trim() === 'PORT') {
			section = 'port';
			continue;
		}
		if (section === 'chain' && line.trim() !== '') {
			chainLines.push(line.trim());
		} else if (section === 'port') {
			portLines.push(line);
		}
	}
	return {
		chains: chainLines.map((line) => line.split(/\s+/).map(Number).filter((value) => Number.isInteger(value) && value > 0)),
		portsByPid: parseListeningDebugPorts(portLines.join('\n')),
	};
}

/**
 * Цепочки dbgs и слушающие порты из ps и ss.
 *
 * @param processes - Вывод `ps -eo pid=,ppid=,comm=`
 * @param sockets - Вывод `ss -ltnp`
 */
export function parseUnixDebugSnapshot(processes: string, sockets: string): DebugSnapshot {
	const parents = new Map<number, number>();
	const dbgs: number[] = [];
	for (const line of processes.split(/\r?\n/)) {
		const match = /^\s*(\d+)\s+(\d+)\s+(\S+)/.exec(line);
		if (!match) {
			continue;
		}
		const pid = Number(match[1]);
		parents.set(pid, Number(match[2]));
		if (/dbgs/i.test(match[3])) {
			dbgs.push(pid);
		}
	}
	const chains = dbgs.map((pid) => {
		const chain = [pid];
		let parent = parents.get(pid) ?? 0;
		for (let i = 0; i < 12 && parent > 0; i++) {
			chain.push(parent);
			parent = parents.get(parent) ?? 0;
		}
		return chain;
	});
	const portsByPid = new Map<number, number[]>();
	for (const line of sockets.split(/\r?\n/)) {
		const portMatch = /:(\d+)\s+/.exec(line);
		const pidMatch = /pid=(\d+)/.exec(line);
		if (!portMatch || !pidMatch) {
			continue;
		}
		const port = Number(portMatch[1]);
		const pid = Number(pidMatch[1]);
		if (port < DEBUG_SERVER_PORT_MIN || port > DEBUG_SERVER_PORT_MAX) {
			continue;
		}
		const list = portsByPid.get(pid) ?? [];
		list.push(port);
		portsByPid.set(pid, list);
	}
	return { chains, portsByPid };
}

/**
 * Адрес подключения к серверу отладки серверной базы.
 *
 * @param configuration - Конфигурация сессии с request attach
 * @returns Адрес или undefined, если это запуск файловой базы
 */
export function attachedDebugServerUrl(
	configuration: { request?: string; debugServerHost?: unknown; debugServerPort?: unknown }
): string | undefined {
	if (configuration.request !== 'attach') {
		return undefined;
	}
	const host = typeof configuration.debugServerHost === 'string' && configuration.debugServerHost.trim() !== ''
		? configuration.debugServerHost.trim()
		: '127.0.0.1';
	const port = Number(configuration.debugServerPort ?? DEBUG_SERVER_PORT_MIN);
	return Number.isInteger(port) && port > 0 ? `http://${host}:${port}` : undefined;
}
