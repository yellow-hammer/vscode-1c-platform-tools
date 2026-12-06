import * as path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CancellableProcessResult } from '../../shared/cancellableProcess';
import { parseSessionOutput } from './vanessaSession';

interface LiveSettings {
	ok?: boolean;
	launch_file?: { path?: string };
	items?: { key: string; current: unknown }[];
}

/** Проверяет настройки, уже загруженные менеджером. Записанная на диск копия могла измениться. */
export function openSessionDebuggerUrl(live: LiveSettings, url: string, settings: string[]): string | undefined {
	const source = live.launch_file?.path;
	if (!live.ok || typeof source !== 'string' || !settings.some((file) => path.relative(file, source) === '')
		|| !Array.isArray(live.items)) {
		return undefined;
	}
	const values = new Map(live.items.map((item) => [item.key, item.current]));
	const enabled = values.get('ЗапускатьТестКлиентВРежимеОтладки');
	const keys = String(values.get('КлючиОтладки')).toLowerCase().split(/\s+/);
	return (enabled === true || enabled === 'true') && values.get('АдресОтладчика') === url
		&& keys.includes('-http') && keys.includes('-attach') ? url : undefined;
}

/** Читает только параметры отладки из работающего менеджера по адресу, подтверждённому vrunner. */
export async function readOpenSessionDebuggerUrl(endpoint: string, url: string, settings: string[]): Promise<string | undefined> {
	const client = new Client({ name: '1c-platform-tools', version: '1' });
	const transport = new StreamableHTTPClientTransport(new URL(endpoint));
	const timeout = 10_000;
	try {
		await client.connect(transport, { timeout });
		const result = await client.callTool({
			name: 'get_va_settings',
			arguments: { action: 'list', group: 'КлиентТестирования', query: 'отлад', format: 'json' },
		}, undefined, { timeout });
		const block = Array.isArray(result.content) && result.content.find((part) => part.type === 'text');
		return !result.isError && block ? openSessionDebuggerUrl(JSON.parse(block.text), url, settings) : undefined;
	} finally {
		await client.close();
	}
}

/** Команды того же профиля, что и запуск. Профиль в панели может смениться, пока тест выполняется. */
export interface SessionControlCommands {
	status: string[];
	stop: string[];
}

/**
 * Ждёт завершения прогона с полученным runId. При отмене сначала узнаёт, принят ли запуск,
 * и дожидается остановки в самом менеджере до освобождения очереди панели.
 */
export async function runPanelSession(
	args: string[],
	commands: SessionControlCommands,
	token: { readonly isCancellationRequested: boolean },
	execute: (args: string[], quiet?: boolean) => Promise<CancellableProcessResult>
): Promise<CancellableProcessResult> {
	const cancelled = { success: false, stdout: '', stderr: '', exitCode: -1, cancelled: true };
	if (token.isCancellationRequested) {
		return cancelled;
	}
	const start = await execute(args);
	if (!start.success) {
		return start;
	}
	const runId = parseSessionOutput(start.stdout)?.runId;
	if (typeof runId !== 'string' || !runId) {
		throw new Error('Vanessa не вернула идентификатор прогона.');
	}
	const statusArgs = [...commands.status, '--run-id', runId];
	let stopDeadline: number | undefined;
	for (;;) {
		const result = await execute(statusArgs, true);
		const state = parseSessionOutput(result.stdout);
		if (!result.success || state?.runId !== runId || typeof state.isRunning !== 'boolean') {
			throw new Error(`Не удалось проверить прогон Vanessa ${runId}. ${result.stderr || result.stdout}`);
		}
		if (!state.isRunning) {
			if (token.isCancellationRequested) {
				return cancelled;
			}
			const summary = state.results as { runId?: string; isComplete?: boolean; status?: string } | undefined;
			const passed = summary?.runId === runId && summary.isComplete && summary.status === 'success';
			return passed ? result : { ...result, success: false, exitCode: 1 };
		}
		if (token.isCancellationRequested && stopDeadline === undefined) {
			const stop = await execute(commands.stop);
			if (!stop.success) {
				throw new Error(`Не удалось остановить прогон Vanessa ${runId}. ${stop.stderr || stop.stdout}`);
			}
			stopDeadline = Date.now() + 30_000;
			continue;
		}
		if (stopDeadline !== undefined && Date.now() >= stopDeadline) {
			throw new Error(`Vanessa не подтвердила остановку прогона ${runId}.`);
		}
		await delay(1000);
	}
}
