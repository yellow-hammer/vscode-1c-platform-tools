/**
 * MCP-сервер BSL Language Server для агента проекта.
 *
 * Сервер поднимает расширение Language 1C (BSL): BSL LS стартует с ключом
 * --mcp, когда в `.vscode/settings.json` проекта включён MCP и задан порт.
 * Агент находит сервер по записи в конфиге MCP проекта: `.cursor/mcp.json`
 * у Cursor, `.vscode/mcp.json` у VS Code. DebugMCP точно так же: порт в
 * настройках проекта и адрес в конфиге агента.
 */

import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as vscode from 'vscode';
import * as jsonc from 'jsonc-parser';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { configurationWriteTarget } from '../../shared/configurationWriteTarget';
import { logger } from '../../shared/logger';
import { notifyQuiet } from '../../shared/notify';
import { parseSettingsJson } from '../../shared/settingsJson';
import { jsonProperty as property } from '../../shared/vrunnerSettings';
import { workspaceFolderOf } from '../../shared/workspaceProjects';

const log = logger.scope('mcp');

/** Расширение, которое запускает BSL LS. */
export const BSL_EXTENSION_ID = '1c-syntax.language-1c-bsl';

/** Имя сервера в конфиге агента. */
export const BSL_MCP_SERVER = 'bsl-language-server';

/** Расширение DebugMCP. */
export const DEBUG_MCP_EXTENSION_ID = 'ozzafar.debugmcpextension';

/** Имя сервера DebugMCP в конфиге агента. */
export const DEBUG_MCP_SERVER = 'debugmcp';

const DEBUG_MCP_SECTION = 'debugmcp';
const DEBUG_MCP_PORT_KEY = 'serverPort';
const DEFAULT_DEBUG_MCP_PORT = 3001;

const BSL_SECTION = 'language-1c-bsl';
const ENABLED_KEY = 'languageServerMcpEnabled';
const PORT_KEY = 'languageServerMcpPort';
const RESTART_COMMAND = 'language-1c-bsl.languageServer.restart';

/** С этого порта ищется свободный. */
const FIRST_PORT = 8236;
const PORT_ATTEMPTS = 100;

/** Настройки проекта, без которых сервер не стартует. */
const WORKSPACE_SETTINGS = '.vscode/settings.json';

const JSONC_EDIT = { formattingOptions: { insertSpaces: false, tabSize: 1, eol: '\n' as const } };

/** Конфиг MCP агента в папке проекта. */
export interface AgentMcpConfig {
	/** Файл от корня папки рабочей области */
	relPath: string;
	/** Ключ списка серверов */
	serversKey: 'mcpServers' | 'servers';
	/** Запись сервера по адресу */
	entry(url: string): Record<string, unknown>;
}

/** Cursor добавляет новый сервер выключенным, запись включает его явно. */
export const CURSOR_MCP: AgentMcpConfig = {
	relPath: '.cursor/mcp.json',
	serversKey: 'mcpServers',
	entry: (url) => ({ disabled: false, url }),
};

export const VSCODE_MCP: AgentMcpConfig = {
	relPath: '.vscode/mcp.json',
	serversKey: 'servers',
	entry: (url) => ({ type: 'http', url }),
};

/**
 * Конфиг MCP агента окна.
 *
 * @param appName - Имя приложения редактора
 * @returns Конфиг Cursor или VS Code
 */
export function agentMcpConfig(appName: string = vscode.env.appName): AgentMcpConfig {
	return appName.toLowerCase().includes('cursor') ? CURSOR_MCP : VSCODE_MCP;
}

/**
 * Адрес MCP-сервера BSL LS.
 *
 * @param port - Порт из настройки Language 1C (BSL)
 * @returns Адрес Streamable HTTP
 */
export function bslMcpUrl(port: string): string {
	return `http://localhost:${port}/mcp`;
}

/**
 * Записан ли у агента сервер BSL LS с этим адресом.
 *
 * @param doc - Разобранный конфиг агента
 * @param config - Конфиг MCP агента
 * @param url - Адрес сервера
 */
export function hasBslServer(doc: unknown, config: AgentMcpConfig, url: string): boolean {
	return property(property(property(doc, config.serversKey), BSL_MCP_SERVER), 'url') === url;
}

/**
 * Текст конфига агента с одной записью сервера.
 *
 * Другие серверы, комментарии и порядок полей остаются как были.
 *
 * @param text - Текущий текст конфига; пустая строка, если файла нет
 * @param config - Конфиг MCP агента
 * @param server - Имя сервера
 * @param entry - Запись сервера
 * @returns Новый текст
 * @throws {Error} Если текущий текст не разбирается
 */
function withAgentServer(text: string, config: AgentMcpConfig, server: string, entry: Record<string, unknown>): string {
	const source = text.trim() === '' ? '{}' : text;
	parseSettingsJson(source);
	const edits = jsonc.modify(source, [config.serversKey, server], entry, JSONC_EDIT);
	const result = jsonc.applyEdits(source, edits);
	return result.endsWith('\n') ? result : `${result}\n`;
}

/**
 * Текст конфига агента с записью сервера BSL LS.
 *
 * @param text - Текущий текст конфига; пустая строка, если файла нет
 * @param config - Конфиг MCP агента
 * @param url - Адрес сервера
 * @returns Новый текст
 * @throws {Error} Если текущий текст не разбирается
 */
export function withBslServer(text: string, config: AgentMcpConfig, url: string): string {
	return withAgentServer(text, config, BSL_MCP_SERVER, config.entry(url));
}

/** Состояние MCP BSL LS в проекте. */
export interface AgentMcpState {
	/** MCP включён в настройках и записан у агента */
	enabled: boolean;
	/** Адрес сервера, если порт задан */
	url?: string;
	/** Конфиг агента, если проект в папке рабочей области */
	configPath?: string;
}

/**
 * Состояние MCP BSL LS для строки панели.
 *
 * @param root - Корень проекта
 * @returns Включён ли сервер и где он записан
 */
export function bslMcpState(root: string): AgentMcpState {
	const port = projectStringSetting(root, `${BSL_SECTION}.${PORT_KEY}`);
	const url = port ? bslMcpUrl(port) : undefined;
	const configPath = agentConfigPath(root);
	if (!url || !configPath || !bslMcpEnabled(root)) {
		return { enabled: false, url, configPath };
	}
	let doc: unknown;
	try {
		doc = parseSettingsJson(fs.readFileSync(configPath, 'utf8'));
	} catch {
		return { enabled: false, url, configPath };
	}
	return { enabled: hasBslServer(doc, agentMcpConfig(), url), url, configPath };
}

/**
 * Конфиг MCP агента для проекта.
 *
 * @param root - Корень проекта
 * @returns Путь в папке рабочей области или undefined вне её
 */
export function agentConfigPath(root: string): string | undefined {
	const folder = workspaceFolderOf(root);
	return folder ? path.join(folder.uri.fsPath, agentMcpConfig().relPath) : undefined;
}

/**
 * Текст `.vscode/settings.json` с заданными настройками.
 *
 * Остальные ключи и комментарии остаются. Имя настройки пишется целиком, с точкой.
 *
 * @param text - Текущий текст; пустая строка, если файла нет
 * @param values - Ключи и значения
 * @returns Новый текст
 * @throws {Error} Если текущий текст не разбирается
 */
export function withWorkspaceSettings(text: string, values: Record<string, string | number | boolean>): string {
	let source = text.trim() === '' ? '{}' : text;
	parseSettingsJson(source);
	for (const [key, value] of Object.entries(values)) {
		source = jsonc.applyEdits(source, jsonc.modify(source, [key], value, JSONC_EDIT));
	}
	return source.endsWith('\n') ? source : `${source}\n`;
}

/** Запускает BSL LS при необходимости и дожидается ответа MCP на порту проекта. */
export async function ensureBslMcpReady(
	probe: () => Promise<boolean>,
	restart?: () => PromiseLike<unknown>,
	timeout = 60_000
): Promise<void> {
	if (await probe()) {
		return;
	}
	if (restart) {
		for (let attempt = 1; attempt <= 2; attempt++) {
			try {
				await restart();
				break;
			} catch (error) {
				if (error instanceof Error && /current state is: starting\.?$/i.test(error.message)) {
					// Language 1C уже поднимает сервер после выхода процесса.
					break;
				}
				// После тайм-аута stop клиент переходит в Stopped, повторный restart его запускает.
				if (attempt === 2 || !(error instanceof Error) || !/stopping (the )?server timed out/i.test(error.message)) {
					throw error;
				}
				log.warn('Тайм-аут остановки BSL Language Server. Повторяем запуск.');
			}
		}
	}
	const deadline = Date.now() + timeout;
	while (!(await probe())) {
		if (Date.now() >= deadline) {
			throw new Error('Сервер не ответил на запрос инструментов BSL.');
		}
		await delay(1000);
	}
}

/** Проверяет MCP на настроенном порту и завершает только свою проверочную сессию. */
async function bslMcpResponds(url: string): Promise<boolean> {
	const client = new Client({ name: '1c-platform-tools', version: '1' });
	const signal = AbortSignal.timeout(3_000);
	const transport = new StreamableHTTPClientTransport(new URL(url), {
		fetch: (input, init) => fetch(input, {
			...init,
			signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
		}),
	});
	try {
		await client.connect(transport, { signal });
		const { tools } = await client.listTools(undefined, { signal });
		return tools.some((tool) => tool.name === 'hover') && tools.some((tool) => tool.name === 'definition');
	} catch {
		return false;
	} finally {
		await transport.terminateSession().catch(() => undefined);
		await client.close();
	}
}

/**
 * Включает MCP BSL LS: настройки Language 1C (BSL) и запись сервера у агента.
 *
 * Заданный порт сохраняется, иначе берётся свободный.
 *
 * @param root - Корень проекта
 * @returns Промис, который разрешается после записи и перезапуска BSL LS
 */
export async function enableBslMcp(root: string): Promise<void> {
	const bsl = vscode.extensions.getExtension(BSL_EXTENSION_ID);
	if (!bsl) {
		const install = 'Установить';
		const action = await vscode.window.showWarningMessage('Нужно расширение Language 1C (BSL).', install);
		if (action === install) {
			await vscode.commands.executeCommand('workbench.extensions.installExtension', BSL_EXTENSION_ID);
		}
		return;
	}
	if (!supportsMcp(bsl.packageJSON)) {
		void vscode.window.showWarningMessage('Обновите расширение Language 1C (BSL): в установленной версии нет MCP.');
		return;
	}
	const configPath = agentConfigPath(root);
	if (!configPath) {
		void vscode.window.showErrorMessage('Проект вне папки рабочей области: конфиг MCP агента некуда записать.');
		return;
	}

	const settings = sectionConfig(BSL_SECTION, root);
	const port = projectStringSetting(root, `${BSL_SECTION}.${PORT_KEY}`) || settings.get<string>(PORT_KEY)?.trim() || (await freePort());
	if (!port) {
		void vscode.window.showErrorMessage(`Нет свободного порта для MCP: задайте его в настройке ${BSL_SECTION}.${PORT_KEY}.`);
		return;
	}
	if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
		void vscode.window.showErrorMessage(`Укажите порт от 1 до 65535 в настройке ${BSL_SECTION}.${PORT_KEY}.`);
		return;
	}
	const active = bsl.isActive;
	const changed = !settings.get<boolean>(ENABLED_KEY) || port !== settings.get<string>(PORT_KEY)?.trim();
	const url = bslMcpUrl(port);
	const config = agentMcpConfig();
	let text: string;
	try {
		text = fs.existsSync(configPath) ? await fs.promises.readFile(configPath, 'utf8') : '';
		text = withBslServer(text, config, url);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		void vscode.window.showErrorMessage(`Не удалось разобрать ${config.relPath}: ${message}`);
		return;
	}

	try {
		const values = { [PORT_KEY]: port, [ENABLED_KEY]: true };
		// У Language 1C один клиент на окно. Настройки соседних папок менять нельзя.
		if (configurationWriteTarget(root) === vscode.ConfigurationTarget.WorkspaceFolder) {
			await writeProjectSettingsFile(root, BSL_SECTION, values);
		} else {
			await rememberProjectSettings(root, BSL_SECTION, values);
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		void vscode.window.showErrorMessage(`Не удалось записать настройки MCP: ${message}`);
		return;
	}
	await fs.promises.mkdir(path.dirname(configPath), { recursive: true });
	await fs.promises.writeFile(configPath, text, 'utf8');
	log.info(`MCP для BSL Language Server: ${url} записан в ${configPath}`);

	try {
		if (configurationWriteTarget(root) === vscode.ConfigurationTarget.WorkspaceFolder) {
			const windowSettings = vscode.workspace.getConfiguration(BSL_SECTION);
			if (!windowSettings.get<boolean>(ENABLED_KEY) || windowSettings.get<string>(PORT_KEY)?.trim() !== port) {
				void vscode.window.showWarningMessage('Настройки MCP сохранены. Откройте папку проекта в отдельном окне для запуска BSL Language Server.');
				return;
			}
		}
		await bsl.activate();
		await ensureBslMcpReady(() => bslMcpResponds(url), active ? async () => {
			if (changed) {
				// Команда restart повторно использует аргументы, сохранённые при активации Language 1C.
				throw new Error('Новые настройки вступят в силу после перезагрузки окна.');
			}
			await vscode.commands.executeCommand(RESTART_COMMAND);
		} : undefined);
	} catch (error) {
		const message = `Настройки сохранены. BSL MCP недоступен по адресу ${url}. ${error instanceof Error ? error.message : String(error)}`;
		log.warn(message);
		const reload = 'Перезагрузить окно';
		void vscode.window.showWarningMessage(message, reload).then((action) => {
			if (action === reload) {
				return vscode.commands.executeCommand('workbench.action.reloadWindow');
			}
		});
		return;
	}
	if (config === CURSOR_MCP) {
		void vscode.window.showInformationMessage(
			`Настроить MCP для BSL Language Server: готово. Перезагрузите окно и включите сервер в настройках MCP.`
		);
	} else {
		notifyQuiet('Настроить MCP для BSL Language Server: готово');
	}
}

/**
 * Адрес MCP-сервера DebugMCP.
 *
 * @param port - Порт из настройки DebugMCP
 * @returns Адрес Streamable HTTP
 */
export function debugMcpUrl(port: number): string {
	return `http://localhost:${port}/mcp`;
}

/** Запись сервера DebugMCP в формате агента. */
export function debugMcpEntry(config: AgentMcpConfig, url: string): Record<string, unknown> {
	return config === CURSOR_MCP
		? { disabled: false, type: 'streamableHttp', url }
		: { type: 'http', url };
}

/**
 * Записан ли у агента сервер DebugMCP с этим адресом.
 *
 * @param doc - Разобранный конфиг агента
 * @param config - Конфиг MCP агента
 * @param url - Адрес сервера
 */
export function hasDebugMcpServer(doc: unknown, config: AgentMcpConfig, url: string): boolean {
	return property(property(property(doc, config.serversKey), DEBUG_MCP_SERVER), 'url') === url;
}

/**
 * Текст конфига агента с записью сервера DebugMCP.
 *
 * @param text - Текущий текст конфига; пустая строка, если файла нет
 * @param config - Конфиг MCP агента
 * @param url - Адрес сервера
 * @returns Новый текст
 * @throws {Error} Если текущий текст не разбирается
 */
export function withDebugMcpServer(text: string, config: AgentMcpConfig, url: string): string {
	return withAgentServer(text, config, DEBUG_MCP_SERVER, debugMcpEntry(config, url));
}

/**
 * Состояние MCP DebugMCP для строки панели.
 *
 * @param root - Корень проекта
 * @returns Записан ли сервер и где
 */
export function debugMcpState(root: string): AgentMcpState {
	const port = projectNumberSetting(root, `${DEBUG_MCP_SECTION}.${DEBUG_MCP_PORT_KEY}`);
	const configPath = agentConfigPath(root);
	if (port === undefined || !configPath) {
		return { enabled: false, url: port === undefined ? undefined : debugMcpUrl(port), configPath };
	}
	const url = debugMcpUrl(port);
	let doc: unknown;
	try {
		doc = parseSettingsJson(fs.readFileSync(configPath, 'utf8'));
	} catch {
		return { enabled: false, url, configPath };
	}
	return { enabled: hasDebugMcpServer(doc, agentMcpConfig(), url), url, configPath };
}

/**
 * Записывает сервер DebugMCP в конфиг агента проекта.
 *
 * Порт берётся из `.vscode/settings.json` проекта, иначе из настройки расширения.
 *
 * @param root - Корень проекта
 */
export async function enableDebugMcp(root: string): Promise<void> {
	const extension = vscode.extensions.getExtension(DEBUG_MCP_EXTENSION_ID);
	if (!extension) {
		const install = 'Установить';
		const action = await vscode.window.showWarningMessage('Нужно расширение DebugMCP.', install);
		if (action === install) {
			await vscode.commands.executeCommand('workbench.extensions.installExtension', DEBUG_MCP_EXTENSION_ID);
		}
		return;
	}
	const configPath = agentConfigPath(root);
	if (!configPath) {
		void vscode.window.showErrorMessage('Проект вне папки рабочей области: конфиг MCP агента некуда записать.');
		return;
	}
	const port = debugMcpPort(root);
	const url = debugMcpUrl(port);
	const config = agentMcpConfig();
	let text: string;
	try {
		text = fs.existsSync(configPath) ? await fs.promises.readFile(configPath, 'utf8') : '';
		text = withDebugMcpServer(text, config, url);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		void vscode.window.showErrorMessage(`Не удалось разобрать ${config.relPath}: ${message}`);
		return;
	}
	try {
		await rememberProjectSettings(root, DEBUG_MCP_SECTION, { [DEBUG_MCP_PORT_KEY]: port });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		void vscode.window.showErrorMessage(`Не удалось записать настройки MCP: ${message}`);
		return;
	}
	await fs.promises.mkdir(path.dirname(configPath), { recursive: true });
	await fs.promises.writeFile(configPath, text, 'utf8');
	log.info(`MCP для DebugMCP: ${url} записан в ${configPath}`);
	if (config === CURSOR_MCP) {
		void vscode.window.showInformationMessage(
			'Настроить MCP для DebugMCP: готово. Перезагрузите окно и включите сервер в настройках MCP.'
		);
	} else {
		notifyQuiet('Настроить MCP для DebugMCP: готово');
	}
}

function sectionConfig(section: string, root: string): vscode.WorkspaceConfiguration {
	const folder = workspaceFolderOf(root);
	return vscode.workspace.getConfiguration(section, folder?.uri);
}

function projectSettingsPath(root: string): string | undefined {
	const folder = workspaceFolderOf(root);
	return folder ? path.join(folder.uri.fsPath, WORKSPACE_SETTINGS) : undefined;
}

function projectSetting(root: string, key: string): unknown {
	const file = projectSettingsPath(root);
	if (!file || !fs.existsSync(file)) {
		return undefined;
	}
	try {
		return property(parseSettingsJson(fs.readFileSync(file, 'utf8')), key);
	} catch {
		return undefined;
	}
}

function projectStringSetting(root: string, key: string): string | undefined {
	const value = projectSetting(root, key);
	return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function projectNumberSetting(root: string, key: string): number | undefined {
	const value = projectSetting(root, key);
	return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function bslMcpEnabled(root: string): boolean {
	return projectSetting(root, `${BSL_SECTION}.${ENABLED_KEY}`) === true;
}

function debugMcpPort(root: string): number {
	return projectNumberSetting(root, `${DEBUG_MCP_SECTION}.${DEBUG_MCP_PORT_KEY}`)
		?? sectionConfig(DEBUG_MCP_SECTION, root).get<number>(DEBUG_MCP_PORT_KEY, DEFAULT_DEBUG_MCP_PORT);
}

/**
 * Пишет настройки в `.vscode/settings.json` проекта и в конфигурацию окна.
 *
 * Сначала пишется `.vscode/settings.json` проекта, затем та же запись
 * в настройках окна, чтобы сервер увидел порт и включение сразу.
 *
 * @param root - Корень проекта
 * @param section - Секция настроек
 * @param values - Ключи внутри секции
 */
async function rememberProjectSettings(
	root: string,
	section: string,
	values: Record<string, string | number | boolean>
): Promise<void> {
	await writeProjectSettingsFile(root, section, values);
	await applyConfiguration(root, section, values, configurationWriteTarget(root));
}

async function writeProjectSettingsFile(
	root: string,
	section: string,
	values: Record<string, string | number | boolean>
): Promise<void> {
	const file = projectSettingsPath(root);
	if (!file) {
		throw new Error('проект вне папки рабочей области');
	}
	const current = fs.existsSync(file) ? await fs.promises.readFile(file, 'utf8') : '';
	const full: Record<string, string | number | boolean> = {};
	for (const [key, value] of Object.entries(values)) {
		full[`${section}.${key}`] = value;
	}
	const text = withWorkspaceSettings(current, full);
	await fs.promises.mkdir(path.dirname(file), { recursive: true });
	await fs.promises.writeFile(file, text, 'utf8');
}

async function applyConfiguration(
	root: string,
	section: string,
	values: Record<string, string | number | boolean>,
	target: vscode.ConfigurationTarget
): Promise<void> {
	const config = sectionConfig(section, root);
	for (const [key, value] of Object.entries(values)) {
		try {
			await config.update(key, value, target);
		} catch (error) {
			if (target === vscode.ConfigurationTarget.Workspace) {
				throw error;
			}
			await config.update(key, value, vscode.ConfigurationTarget.Workspace);
		}
	}
}

/** Расширение Language 1C (BSL) знает настройку MCP. */
function supportsMcp(packageJson: unknown): boolean {
	const configuration = property(property(packageJson, 'contributes'), 'configuration');
	const sections = Array.isArray(configuration) ? configuration : [configuration];
	return sections.some((section) => property(property(section, 'properties'), `${BSL_SECTION}.${ENABLED_KEY}`) !== undefined);
}

async function freePort(): Promise<string | undefined> {
	for (let port = FIRST_PORT; port < FIRST_PORT + PORT_ATTEMPTS; port++) {
		if (await portIsFree(port)) {
			return String(port);
		}
	}
	return undefined;
}

function portIsFree(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const server = net.createServer();
		server.once('error', () => resolve(false));
		server.once('listening', () => server.close(() => resolve(true)));
		server.listen(port);
	});
}
