import * as path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CancellableProcessResult } from '../../shared/cancellableProcess';
import { parseSessionOutput, type OpenVanessaManager } from './vanessaSession';
import { closeVanessaManagerWindow, vanessaManagerPid } from './vanessaManagerProcess';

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

/** Одна MCP-сессия на последовательность обращений к менеджеру. */
async function withManager<T>(endpoint: string, action: (call: (name: string, args: Record<string, unknown>) => Promise<string>) => Promise<T>): Promise<T> {
	const client = new Client({ name: '1c-platform-tools', version: '1' });
	const transport = new StreamableHTTPClientTransport(new URL(endpoint));
	const timeout = 10_000;
	try {
		await client.connect(transport, { timeout });
		return await action(async (name, args) => {
			const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 });
			const block = Array.isArray(result.content) && result.content.find((part) => part.type === 'text');
			if (result.isError || !block || typeof block.text !== 'string') {
				throw new Error(block?.text ?? `VA не вернула результат ${name}.`);
			}
			return block.text;
		});
	} finally {
		await transport.terminateSession().catch(() => undefined);
		await client.close();
	}
}

/** Загруженный менеджером файл параметров, включая адрес отладки клиента. */
export function readManagerSettings(endpoint: string): Promise<LiveSettings> {
	return withManager(endpoint, async (call) => JSON.parse(await call('get_va_settings', {
		action: 'list', group: 'КлиентТестирования', query: 'отлад', format: 'json',
	})));
}

/** Закрывает подключённый клиент и менеджер. stop_scenario отдельно отменяет только прогон. */
export async function closeVanessaManager(manager: OpenVanessaManager): Promise<void> {
	const pid = await vanessaManagerPid(manager);
	await withManager(manager.endpoint, async call => {
		const current = async () => JSON.parse(await call('get_vanessa_automation_state', { format: 'json' }));
		let state = await current();
		if (state.isRunning) {
			await call('stop_scenario', {});
			const deadline = Date.now() + 30_000;
			while ((state = await current()).isRunning) {
				if (Date.now() >= deadline) {
					throw new Error('VA ещё выполняет сценарий. Повторите закрытие после его остановки.');
				}
				await delay(250);
			}
		}
		if (state.testClientConnected) {
			await call('close_test_client', {});
		}
	});
	await closeVanessaManagerWindow(pid, manager);
}

const selecting = new Set<string>();

/** Запускает файл или именованный сценарий с Контекст. Режим VA «со строки» пропускает подготовку. */
export async function startVanessaRun(endpoint: string, filePath: string, name?: string): Promise<string> {
	if (selecting.has(endpoint)) {
		throw new Error('В сеансе VA уже запускается сценарий.');
	}
	selecting.add(endpoint);
	try {
		return await withManager(endpoint, async (call) => {
			const state = JSON.parse(await call('get_vanessa_automation_state', { format: 'json' }));
			if (state.isRunning !== false) {
				throw new Error('Сеанс VA занят или ещё не готов.');
			}
			if (name !== undefined) {
				await call('open_feature_file', { filePath });
				await call('select_scenario', { name });
			}
			const args = name === undefined ? { mode: 'reloadAndRun', filePath } : { mode: 'selected' };
			const reply = await call('run_scenario', { ...args, wait: false });
			const id = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/i.exec(reply)?.[0];
			if (!id) {
				throw new Error(`VA не вернула идентификатор прогона. ${reply}`);
			}
			return id;
		});
	} finally {
		selecting.delete(endpoint);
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
	start: () => Promise<string>,
	commands: SessionControlCommands,
	token: { readonly isCancellationRequested: boolean },
	execute: (args: string[], quiet?: boolean) => Promise<CancellableProcessResult>
): Promise<CancellableProcessResult> {
	const cancelled = { success: false, stdout: '', stderr: '', exitCode: -1, cancelled: true };
	if (token.isCancellationRequested) {
		return cancelled;
	}
	const runId = await start();
	const statusArgs = [...commands.status, '--run-id', runId];
	return waitForSessionRun(runId, () => execute(statusArgs, true), token, () => execute(commands.stop));
}

/** У панели и MCP один контракт завершения: итог относится к принятому runId. */
export async function waitForSessionRun(
	runId: string,
	status: () => Promise<CancellableProcessResult>,
	token?: { readonly isCancellationRequested: boolean },
	stopRun?: () => Promise<CancellableProcessResult>
): Promise<CancellableProcessResult> {
	let stopDeadline: number | undefined;
	for (;;) {
		const result = await status();
		const state = parseSessionOutput(result.stdout);
		if (!result.success || state?.runId !== runId || typeof state.isRunning !== 'boolean') {
			throw new Error(`Не удалось проверить прогон Vanessa ${runId}. ${result.stderr || result.stdout}`);
		}
		if (!state.isRunning) {
			if (token?.isCancellationRequested) {
				return { ...result, success: false, exitCode: -1, cancelled: true };
			}
			const summary = state.results as { runId?: string; isComplete?: boolean; status?: string } | undefined;
			const passed = summary?.runId === runId && summary.isComplete && summary.status === 'success';
			return passed ? result : { ...result, success: false, exitCode: 1 };
		}
		if (token?.isCancellationRequested && stopRun && stopDeadline === undefined) {
			const stop = await stopRun();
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
