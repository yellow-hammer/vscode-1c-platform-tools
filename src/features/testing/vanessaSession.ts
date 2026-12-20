/**
 * Открытый сеанс Vanessa Automation: обработка и настройки, с которыми он
 * открывается, и разбор ответа vanessa-runner.
 *
 * Сеанс открывается с файлом настроек как есть и без каталога проекта: файл не
 * должен сам запускать сценарии и закрывать 1С, а `$workspaceRoot` Vanessa
 * Automation в нём не раскроет. Поэтому для сеанса пишется копия настроек проекта.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { SettingsSchema } from '../../shared/envProfiles';
import { parseSettingsJson } from '../../shared/settingsJson';
import { settingValue } from '../../shared/vrunnerSettings';
import { resolveConfigPath, vanessaSettingsPathFromEnv } from './projectTestConfig';

/** Переменная окружения, из которой vanessa-runner берёт обработку для test vanessa. */
export const RUNNER_PATH_VARIABLE = 'VRUNNER_PATHVANESSA';

/** Переменная окружения, из которой vanessa-runner берёт обработку сеанса. */
const SESSION_PATH_VARIABLE = 'VRUNNER_VANESSA_AUTOMATION_PATH';

/** Настройки, с которыми сеанс не открывается: запуск сценариев и закрытие 1С. */
const AUTORUN_SETTINGS = ['ВыполнитьСценарии', 'ЗавершитьРаботуСистемы', 'ЗакрытьTestClientПослеЗапускаСценариев'];
const SESSION_FLAGS = new Set([...AUTORUN_SETTINGS.map(key => key.toLowerCase()), 'vanessarun', 'vanessashutdown', 'closetestclient']);

const WORKSPACE_MACROS = ['$workspaceRoot', '$workspace'];

/** Каталог сеанса в каталоге сборки: копия настроек Vanessa Automation. */
export const VANESSA_SESSION_DIR = 'vanessa-session';

/**
 * Сценарии выполняет Vanessa Automation, а не bddRunner.epf из Vanessa-ADD.
 *
 * Отбор по имени и сеанс есть только у Vanessa Automation. Без пути vanessa-runner
 * берёт bddRunner.epf из vanessa-add.
 *
 * @param runnerPath - Путь к обработке из профиля или окружения
 * @returns true, если обработка Vanessa Automation
 */
export function runsVanessaAutomation(runnerPath: unknown): boolean {
	if (typeof runnerPath !== 'string' || runnerPath.trim() === '') {
		return false;
	}
	const name = runnerPath.trim().split(/[\\/]/).pop() ?? '';
	return name.toLowerCase() !== 'bddrunner.epf';
}

/**
 * Обработка, которой vanessa-runner выполняет сценарии test vanessa.
 *
 * @param settings - Настройки профиля
 * @param schema - Схема настроек
 * @param env - Окружение запуска
 */
export function vanessaRunnerPath(
	settings: Record<string, unknown>,
	schema: SettingsSchema,
	env: NodeJS.ProcessEnv
): unknown {
	return settingValue(settings, schema, 'vanessa', 'bddrunner-path') ?? env[RUNNER_PATH_VARIABLE];
}

/**
 * Опция сеанса, заданная в профиле для test vanessa-mcp.
 *
 * @param settings - Настройки профиля схемы 3
 * @param option - Имя опции без префикса
 */
function sessionOption(settings: Record<string, unknown>, option: string): unknown {
	return settingValue(settings, 'v3', 'vanessa-mcp-start', option);
}

/** Адрес MCP из тех же опций, что использует test vanessa-mcp start. */
export function vanessaSessionEndpoint(settings: Record<string, unknown>, env: NodeJS.ProcessEnv): string {
	const host = String(sessionOption(settings, 'mcp-host') ?? env.VRUNNER_VANESSA_MCP_HOST ?? 'localhost');
	const port = Number(sessionOption(settings, 'mcp-port') ?? env.VRUNNER_VANESSA_MCP_PORT ?? 9874);
	return new URL(`http://${host}:${port}/mcp`).href;
}

/**
 * Настройки сеанса из настроек проекта: без автозапуска и закрытия 1С, с путями от корня проекта.
 *
 * @param document - Разобранный файл настроек Vanessa Automation
 * @param workspaceRoot - Корень проекта
 * @returns Новый документ; исходный не меняется
 */
export function sessionSettingsDocument(document: unknown, workspaceRoot: string): unknown {
	const root = workspaceRoot.replace(/\\/g, '/');
	const expand = (node: unknown, scope: 'root' | 'client' | 'other' = 'other'): unknown => {
		if (typeof node === 'string') {
			return WORKSPACE_MACROS.reduce((text, macro) => text.split(macro).join(root), node);
		}
		if (Array.isArray(node)) {
			return node.map(value => expand(value));
		}
		if (typeof node === 'object' && node !== null) {
			return Object.fromEntries(Object.entries(node).map(([key, value]) => {
				const name = key.toLowerCase();
				const client = scope === 'root' && (name === 'клиенттестирования' || name === 'testclient');
				return [key, scope !== 'other' && SESSION_FLAGS.has(name) ? false : expand(value, client ? 'client' : 'other')];
			}));
		}
		return node;
	};
	const result = expand(document, 'root');
	if (typeof result === 'object' && result !== null && !Array.isArray(result)) {
		for (const key of AUTORUN_SETTINGS) {
			(result as Record<string, unknown>)[key] = false;
		}
	}
	return result;
}

/** Ключи, с которыми клиент тестирования подключается к уже запущенному серверу отладки. */
const DEBUG_CLIENT_KEYS = '-http -attach';

/**
 * Включает запуск клиента тестирования в текущей отладке.
 *
 * Vanessa Automation передаёт клиенту `/debug`, ключи и `/debuggerURL`.
 * Исходный документ не меняется.
 *
 * @param document - Настройки сеанса
 * @param url - Адрес сервера отладки, например http://localhost:1550
 */
export function attachTestClientToDebugger(document: unknown, url: string): unknown {
	if (typeof document !== 'object' || document === null || Array.isArray(document)) {
		return document;
	}
	const root = document as Record<string, unknown>;
	const section = root['КлиентТестирования'];
	const client = typeof section === 'object' && section !== null && !Array.isArray(section)
		? { ...(section as Record<string, unknown>) }
		: {};
	client['ЗапускатьТестКлиентВРежимеОтладки'] = true;
	client['КлючиОтладки'] = DEBUG_CLIENT_KEYS;
	client['АдресОтладчика'] = url;
	return { ...root, 'КлиентТестирования': client };
}

/** Обработка и настройки, которые передаются при открытии сеанса. */
export interface VanessaSessionLaunch {
	/** Обработка Vanessa Automation; undefined: vanessa-runner возьмёт её сам */
	vanessaPath?: string;
	/** Настройки сеанса; undefined: vanessa-runner возьмёт их сам или откроет без них */
	vanessaSettings?: string;
	/** Адрес, записанный в настройки сеанса: клиент тестирования подключается к этой отладке */
	debuggerUrl?: string;
}

/** Сеанс, который подтвердил загрузку настроек выбранной ИБ. */
export interface OpenVanessaManager {
	endpoint: string;
	settingsFile: string;
}

/**
 * Готовит открытие сеанса: обработку и копию настроек проекта.
 *
 * Обработку и настройки берём из настроек сеанса, с запасным вариантом из
 * test vanessa. В отладке копируем настройки сеанса, чтобы добавить адрес
 * отладчика и сохранить исходный файл.
 *
 * @param settings - Настройки профиля схемы 3
 * @param env - Окружение запуска
 * @param workspaceRoot - Корень проекта
 * @param outDir - Каталог сборки, абсолютный
 * @param debuggerUrl - Адрес сервера отладки; клиент тестирования подключается к нему
 * @param profileIdentity - ИБ и окружение запуска
 * @param writeSettings - При проверке открытого менеджера достаточно вычислить путь
 * @returns Опции открытия
 * @throws {Error} Если обработка не Vanessa Automation или настройки не читаются
 */
export async function prepareVanessaSession(
	settings: Record<string, unknown>,
	env: NodeJS.ProcessEnv,
	workspaceRoot: string,
	outDir: string,
	debuggerUrl?: string,
	profileIdentity?: string,
	writeSettings = true
): Promise<VanessaSessionLaunch> {
	const launch: VanessaSessionLaunch = {};
	if (sessionOption(settings, 'vanessa-path') === undefined && !env[SESSION_PATH_VARIABLE]) {
		const runner = vanessaRunnerPath(settings, 'v3', env);
		if (!runsVanessaAutomation(runner)) {
			throw new Error('Сеанс открывает обработка Vanessa Automation: укажите её в профиле запуска (bddrunner-path).');
		}
		launch.vanessaPath = String(runner);
	}
	const source = sessionReportSettings(settings);
	const document = source ? parseSettingsJson(await fs.readFile(resolveConfigPath(source, workspaceRoot), 'utf8')) : {};
	const session = sessionSettingsDocument(document, workspaceRoot);
	const withDebugger = debuggerUrl ? attachTestClientToDebugger(session, debuggerUrl) : session;
	// VA сообщает путь загруженного файла. Разные настройки и ИБ не должны делить этот путь.
	const key = createHash('sha256').update(JSON.stringify([
		profileIdentity, settings, launch.vanessaPath ?? env[SESSION_PATH_VARIABLE], withDebugger,
	])).digest('hex').slice(0, 24);
	const target = path.join(outDir, VANESSA_SESSION_DIR, key, 'VAParams.json');
	launch.vanessaSettings = target;
	launch.debuggerUrl = debuggerUrl;
	if (!writeSettings) {
		return launch;
	}
	await fs.mkdir(path.dirname(target), { recursive: true });
	const tmp = `${target}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(tmp, JSON.stringify(withDebugger, null, '\t'), 'utf8');
		await fs.rename(tmp, target);
	} finally {
		await fs.rm(tmp, { force: true });
	}
	return launch;
}

/**
 * Файл настроек, по которому сеанс пишет отчёты: заданный для сеанса или настройки проекта.
 *
 * @param settings - Настройки профиля схемы 3
 * @returns Путь, как он записан в профиле
 */
export function sessionReportSettings(settings: Record<string, unknown>): string | undefined {
	const own = sessionOption(settings, 'vanessasettings');
	return typeof own === 'string' && own.trim() !== '' ? own : vanessaSettingsPathFromEnv(settings, 'v3');
}

/**
 * JSON ответа vanessa-runner из вывода команды сеанса.
 *
 * Ответ печатается после строк журнала, а при упавшем прогоне за ним идёт строка ошибки.
 *
 * @param stdout - Вывод команды
 * @returns Разобранный объект или undefined, если ответа в выводе нет
 */
export function parseSessionOutput(stdout: string): Record<string, unknown> | undefined {
	const start = stdout.search(/^\{/m);
	const closings = [...stdout.matchAll(/^\}[ \t]*\r?$/gm)];
	const last = closings.at(-1);
	if (start < 0 || last?.index === undefined || last.index < start) {
		return undefined;
	}
	try {
		const value: unknown = JSON.parse(stdout.slice(start, last.index + 1));
		return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
	} catch {
		return undefined;
	}
}
