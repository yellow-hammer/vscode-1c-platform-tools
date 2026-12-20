import * as path from 'node:path';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CancellableProcessResult } from '../../shared/cancellableProcess';
import { parseSessionOutput, type OpenVanessaManager } from './vanessaSession';
import { closeVanessaManagerWindow, vanessaManagerPid } from './vanessaManagerProcess';
import { parseFeatureFile } from './parsers/featureParser';

interface StoppedStep {
	lineNumber?: number;
	name?: string;
	status?: string;
}

const STOP_TIMEOUT_MS = 30_000;

/**
 * Диагностика прерванного сценария. В Cucumber JSON у шагов контекста может
 * стоять строка объявления сценария, поэтому сверяем шаги из статуса самого прогона.
 */
export async function vanessaCancellationMessage(stdout: string, file: string, scenario?: string): Promise<string> {
	const stopped = 'Прогон остановлен.';
	const state = parseSessionOutput(stdout);
	const result = state?.results as {
		runId?: string; isComplete?: boolean; scenarioName?: string; finishedAt?: string; steps?: StoppedStep[];
	} | undefined;
	if (!scenario || !state?.runId || result?.runId !== state.runId || result.scenarioName !== scenario
		|| result.isComplete !== false || result.finishedAt === '' || !Array.isArray(result.steps) || !result.steps.length) {
		return stopped;
	}
	const passed = result.steps.filter(step => step?.status === 'success');
	const progress = `${stopped} Успешных шагов: ${passed.length}.`;
	if (passed.length !== result.steps.length) {
		return progress;
	}
	const text = await readFile(file, 'utf8').catch(() => undefined);
	const cases = text && parseFeatureFile(text)?.cases;
	if (!cases || !cases.some(item => item.name === scenario)) {
		return progress;
	}
	const lines = text.split(/\r\n|\r|\n/).slice(0, cases[0].line).map(line => line.trim());
	const start = lines.findIndex(line => /^(?:Контекст|Background)\s*:/i.test(line));
	if (start < 0) {
		return progress;
	}
	const context = lines.flatMap((line, index) =>
		index > start && line && !/^[#@|]/.test(line) ? [{ line, number: index + 1 }] : []);
	return context.length === passed.length && context.every(({ line, number }, i) =>
		passed[i].lineNumber === number && passed[i].name === line)
		? `${stopped} Выполнен только контекст.`
		: progress;
}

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

type ManagerCall = (name: string, args: Record<string, unknown>) => Promise<string>;

/** Одна MCP-сессия на последовательность обращений к менеджеру. */
async function withManager<T>(endpoint: string, action: (call: ManagerCall) => Promise<T>): Promise<T> {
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
async function managerSettings(call: ManagerCall): Promise<LiveSettings> {
	return JSON.parse(await call('get_va_settings', {
		action: 'list', group: 'КлиентТестирования', query: 'отлад', format: 'json',
	}));
}

export function readManagerSettings(endpoint: string): Promise<LiveSettings> {
	return withManager(endpoint, managerSettings);
}

/** На том же порту между опросами мог появиться менеджер другого проекта. */
async function withVerifiedManager<T>(manager: OpenVanessaManager, action: (call: ManagerCall) => Promise<T>): Promise<T> {
	return withManager(manager.endpoint, async call => {
		const live = await managerSettings(call);
		const source = live.launch_file?.path;
		if (!live.ok || !source || path.relative(source, manager.settingsFile) !== '') {
			throw new Error('Сеанс VA изменился. Проверьте проект и профиль запуска.');
		}
		return action(call);
	});
}

/** Закрывает подключённый клиент и менеджер. stop_scenario отдельно отменяет только прогон. */
export async function closeVanessaManager(manager: OpenVanessaManager): Promise<void> {
	const pid = await vanessaManagerPid(manager);
	await withVerifiedManager(manager, async call => {
		const current = async () => JSON.parse(await call('get_vanessa_automation_state', { format: 'json' }));
		let state = await current();
		if (state.isRunning) {
			await call('stop_scenario', {});
			const deadline = Date.now() + STOP_TIMEOUT_MS;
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
export async function startVanessaRun(manager: OpenVanessaManager, filePath: string, name?: string): Promise<string> {
	const { endpoint } = manager;
	if (selecting.has(endpoint)) {
		throw new Error('В сеансе VA уже запускается сценарий.');
	}
	selecting.add(endpoint);
	try {
		return await withVerifiedManager(manager, async (call) => {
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
			if (!id || id === state.runId) {
				throw new Error(`VA не вернула идентификатор прогона. ${reply}`);
			}
			return id;
		});
	} finally {
		selecting.delete(endpoint);
	}
}

interface SessionControl {
	status: (runId?: string) => Promise<CancellableProcessResult>;
	stop: (runId?: string) => Promise<CancellableProcessResult>;
}

/** Прогон привязан к менеджеру, который его принял, даже при смене профиля в панели. */
export function vanessaRunControl(manager: OpenVanessaManager): SessionControl {
	const execute = async (action: 'status' | 'stop', expected?: string): Promise<CancellableProcessResult> => {
		try {
			return await withVerifiedManager(manager, async call => {
				const state = JSON.parse(await call('get_vanessa_automation_state', { format: 'json' }));
				const { runId, isRunning } = state;
				if (!state.ok || typeof isRunning !== 'boolean') {
					throw new Error('VA не подтвердила состояние сеанса. Проверьте окно менеджера.');
				}
				if (expected !== undefined && expected !== runId) {
					throw new Error(`Прогон VA ${expected} уже недоступен. Проверьте идентификатор последнего прогона.`);
				}
				// stop_scenario не принимает runId. Проверяем его непосредственно перед остановкой.
				if (action === 'stop') {
					const stdout = isRunning ? await call('stop_scenario', {}) : 'Сейчас в сеансе VA нет активного прогона.';
					return { success: true, exitCode: 0, stdout, stderr: '', cancelled: false };
				}
				const results = JSON.parse(await call('get_test_results', { format: 'json' }));
				if (results.runId && results.runId !== runId) {
					throw new Error('Прогон VA сменился во время проверки. Запросите статус по runId.');
				}
				// Сохраняем формат test vanessa-mcp status для панели, отчётов и агента.
				const stdout = JSON.stringify({ runId, isRunning, state, results }, null, 2);
				return { success: true, exitCode: 0, stdout, stderr: '', cancelled: false };
			});
		} catch (error) {
			const stderr = error instanceof Error ? error.message : String(error);
			return { success: false, exitCode: -1, stdout: '', stderr, cancelled: false };
		}
	};
	return { status: id => execute('status', id), stop: id => execute('stop', id) };
}

/**
 * Ждёт завершения прогона с полученным runId. При отмене сначала узнаёт, принят ли запуск,
 * и дожидается остановки в самом менеджере до освобождения очереди панели.
 */
export async function runPanelSession(
	start: () => Promise<string>,
	control: SessionControl,
	token: { readonly isCancellationRequested: boolean },
	paused?: () => boolean
): Promise<CancellableProcessResult> {
	const cancelled = { success: false, stdout: '', stderr: '', exitCode: -1, cancelled: true };
	if (token.isCancellationRequested) {
		return cancelled;
	}
	const runId = await start();
	return waitForSessionRun(runId, () => control.status(runId), token, () => control.stop(runId), paused);
}

/** У панели и MCP один контракт завершения: итог относится к принятому runId. */
export async function waitForSessionRun(
	runId: string,
	status: () => Promise<CancellableProcessResult>,
	token?: { readonly isCancellationRequested: boolean },
	stopRun?: () => Promise<CancellableProcessResult>,
	paused?: () => boolean
): Promise<CancellableProcessResult> {
	let stopDeadline: number | undefined;
	for (;;) {
		// Пока клиент стоит в отладчике, менеджер может ждать ответа клиента.
		if (!token?.isCancellationRequested && paused?.()) {
			await delay(1000);
			continue;
		}
		const result = await status();
		const state = parseSessionOutput(result.stdout);
		// Останов мог произойти и во время уже отправленного запроса.
		if (!result.success && !state && !token?.isCancellationRequested && paused?.()) {
			continue;
		}
		if (!result.success || state?.runId !== runId || typeof state.isRunning !== 'boolean') {
			throw new Error(`Не удалось проверить прогон Vanessa ${runId}. ${result.stderr || result.stdout}`);
		}
		if (!state.isRunning) {
			const summary = state.results as {
				runId?: string; ok?: boolean; isRunning?: boolean; isComplete?: boolean;
				status?: string; startedAt?: string; finishedAt?: string; error?: { message?: string };
			} | undefined;
			// После stop_scenario в другом клиенте локальный токен не меняется.
			// VA сохраняет успешные шаги Контекста без итогового статуса сценария.
			const stopped = summary?.runId === runId && summary.ok === true && summary.isRunning === false
				&& summary.isComplete === false && summary.status === '' && !summary.error?.message;
			// В асинхронном режиме VA снимает isRunning до записи результата последнего шага.
			if (stopped && summary.startedAt && summary.finishedAt === '') {
				stopDeadline ??= Date.now() + STOP_TIMEOUT_MS;
				if (Date.now() < stopDeadline) {
					await delay(1000);
					continue;
				}
			}
			if (token?.isCancellationRequested || stopped) {
				return { ...result, success: false, exitCode: -1, cancelled: true };
			}
			if (summary?.runId !== runId || summary.isComplete !== true || summary.ok === false || summary.isRunning === true) {
				throw new Error(`VA не подтвердила результат прогона ${runId}.`);
			}
			return summary.status === 'success' ? result : { ...result, success: false, exitCode: 1 };
		}
		if (token?.isCancellationRequested && stopRun && stopDeadline === undefined) {
			const stop = await stopRun();
			if (!stop.success) {
				throw new Error(`Не удалось остановить прогон Vanessa ${runId}. ${stop.stderr || stop.stdout}`);
			}
			stopDeadline = Date.now() + STOP_TIMEOUT_MS;
			continue;
		}
		if (stopDeadline !== undefined && Date.now() >= stopDeadline) {
			throw new Error(`Vanessa не подтвердила остановку прогона ${runId}.`);
		}
		await delay(1000);
	}
}
