import * as path from 'node:path';
import * as vscode from 'vscode';
import * as onecDebugTargets from './debugTargets';
import {
	OnecDebugConfigurationProvoider,
	debugConfigurationRoot,
	watchTargetTypesChanged,
} from './debugConfigurations';
import {
	checkOnecDebugAdapterUpdateInBackground,
	ensureOnecDebugAdapter,
} from './onecDebugAdapterBootstrap';
import { logger } from '../../shared/logger';
import { registerBslBreakpointNormalizer } from './bslBreakpoints';
import { DEBUG_TYPE } from './debugConstants';
import { registerMeasureFeature } from './measure';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { offerGithubTokenOnRateLimit } from '../../shared/githubToken';
import { runWithProject } from '../../shared/workspaceProjects';

const log = logger.scope('dap');

/**
 * Фабрика дескриптора DAP: скачивает onec-debug-adapter в рантайме (как md-sparrow) и запускает его
 * через dotnet. Переопределяет статический `program` из package.json — адаптер больше не бандлится в VSIX.
 */
class OnecDebugAdapterDescriptorFactory implements vscode.DebugAdapterDescriptorFactory {
	constructor(private readonly context: vscode.ExtensionContext) {}

	async createDebugAdapterDescriptor(session: vscode.DebugSession): Promise<vscode.DebugAdapterDescriptor> {
		const root = debugConfigurationRoot(session.workspaceFolder, session.configuration);
		let runtime;
		try {
			runtime = await ensureOnecDebugAdapter(this.context, root);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			log.error(`не удалось подготовить адаптер отладки: ${message}`);
			await offerGithubTokenOnRateLimit(message);
			throw error;
		}
		const cwd = runtime.args[0]
			? path.dirname(runtime.args[0])
			: path.dirname(runtime.command);
		// Платформу запускает адаптер: окружение проекта она наследует от него
		const env = runWithProject(root, () => VRunnerManager.getInstance(this.context).activeEnvironment().variables);
		return new vscode.DebugAdapterExecutable(runtime.command, runtime.args, { cwd, env });
	}
}

/** Куда смотреть за подробностями; добавляется к уведомлениям о проблемах адаптера. */
const ADAPTER_FAILURE_HINT = 'Подробности в панели Output, канал 1C: Platform Tools.';

/**
 * Текст об аварийном завершении процесса адаптера; undefined, если адаптер завершился штатно
 * или сессию остановили кнопкой (канал stdio закрывается, процесс часто выходит с кодом 1).
 */
export function adapterExitMessage(
	code?: number,
	signal?: string,
	sessionStopping = false
): string | undefined {
	if (code === 0) {
		return undefined;
	}
	if (sessionStopping && (code === 1 || code === undefined)) {
		return undefined;
	}
	const reason = code === undefined ? `сигнал ${signal ?? 'неизвестен'}` : `код возврата ${code}`;
	return `процесс адаптера отладки завершился аварийно: ${reason}`;
}

/** VS Code сообщает о закрытии stdout всегда, а закрытие TCP до ответа на disconnect может быть обрывом. */
export function isAdapterShutdownNoise(error: Error, disconnectSucceeded = false): boolean {
	const message = error.message.toLowerCase();
	return (
		(disconnectSucceeded && message === 'connection closed') ||
		message === 'read error' ||
		message.includes('epipe') ||
		message.includes('eof') ||
		message.includes('broken pipe')
	);
}

/**
 * Отслеживает жизненный цикл процесса адаптера. Без этого аварийное завершение адаптера выглядит как
 * молчаливое закрытие сессии: панель отладки исчезает, консоль отладки пуста, в Output ничего нет.
 * Остановку кнопкой не показываем как аварию: клиент закрывает pipe раньше ответа disconnect.
 */
export class OnecDebugAdapterTrackerFactory implements vscode.DebugAdapterTrackerFactory {
	createDebugAdapterTracker(): vscode.DebugAdapterTracker {
		let sessionStopping = false;
		let disconnectSucceeded = false;
		return {
			onDidSendMessage(message: { type: string; command?: string; success?: boolean }) {
				// Сокет может закрыться и до onWillStopSession. Ориентируемся на ответ адаптера.
				if (message.type === 'response' && message.command === 'disconnect') {
					disconnectSucceeded = message.success === true;
				}
			},
			onWillStopSession() {
				sessionStopping = true;
			},
			onError(error: Error) {
				if (isAdapterShutdownNoise(error, disconnectSucceeded)) {
					log.debug(`канал адаптера закрыт: ${error.message}`);
					return;
				}
				const message = `ошибка процесса адаптера отладки: ${error.message}`;
				log.error(message);
				void vscode.window.showErrorMessage(`${capitalize(message)}. ${ADAPTER_FAILURE_HINT}`);
			},
			onExit(code: number | undefined, signal: string | undefined) {
				const message = adapterExitMessage(code, signal, sessionStopping);
				if (!message) {
					return;
				}
				log.error(message);
				void vscode.window.showErrorMessage(`${capitalize(message)}. ${ADAPTER_FAILURE_HINT}`);
			},
		};
	}
}

function capitalize(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Регистрирует интеграцию DAP 1С и обновление debug targets.
 */
export function registerDebugFeature(context: vscode.ExtensionContext): void {
	vscode.debug.registerDebugConfigurationProvider(
		DEBUG_TYPE,
		new OnecDebugConfigurationProvoider(VRunnerManager.getInstance(context))
	);
	context.subscriptions.push(
		vscode.debug.registerDebugAdapterDescriptorFactory(
			DEBUG_TYPE,
			new OnecDebugAdapterDescriptorFactory(context)
		)
	);
	context.subscriptions.push(
		vscode.debug.registerDebugAdapterTrackerFactory(DEBUG_TYPE, new OnecDebugAdapterTrackerFactory())
	);
	watchTargetTypesChanged(context);
	context.subscriptions.push(
		vscode.debug.onDidStartDebugSession((session) => {
			if (session.type === DEBUG_TYPE) {
				log.info(`сессия отладки запущена: ${session.name}`);
				onecDebugTargets.updateDebugTargets(session);
			}
		})
	);
	context.subscriptions.push(
		vscode.debug.onDidTerminateDebugSession((session) => {
			if (session.type === DEBUG_TYPE) {
				log.info(`сессия отладки завершена: ${session.name}`);
				onecDebugTargets.clearDebugTargets();
			}
		})
	);
	context.subscriptions.push(
		vscode.debug.onDidReceiveDebugSessionCustomEvent((ev) => {
			if (ev.event === 'DebugTargetsUpdated') {
				onecDebugTargets.updateDebugTargets(ev.session);
			} else if (ev.event === 'AdapterLog') {
				// Диагностика DAP-адаптера — в общий Output-канал, как остальные логи расширения.
				log.debug((ev.body as { message?: string })?.message ?? '');
			}
		})
	);
	context.subscriptions.push(
		vscode.commands.registerCommand(
			'1c-platform-tools.debug.showVariableInWindow',
			(arg?: unknown) => showVariableInWindow(arg)
		)
	);
	registerBslBreakpointNormalizer(context);
	registerMeasureFeature(context);
	checkOnecDebugAdapterUpdateInBackground(context);
	onecDebugTargets.init(context);
}

interface VariableContext {
	sessionId?: string;
	threadId?: number;
	frameId?: number;
	variable: Record<string, unknown>;
}

/** Значение из выбранного кадра. Ссылки на переменные действуют только до продолжения отладки. */
export async function debugVariableValue(
	context: VariableContext,
	frame: { session: Pick<vscode.DebugSession, 'id' | 'customRequest'>; threadId: number; frameId?: number } | undefined,
	stillStopped: () => boolean
): Promise<string> {
	const { variable } = context;
	const original = String(variable.value ?? '');
	if (frame?.frameId === undefined
		|| (context.sessionId && context.sessionId !== frame.session.id)
		|| (context.threadId !== undefined && context.threadId !== frame.threadId)
		|| (context.frameId !== undefined && context.frameId !== frame.frameId)) {
		return original;
	}
	let reference = variable.variablesReference;
	let value = original;
	try {
		if (!reference && typeof variable.evaluateName === 'string' && variable.evaluateName) {
			const result = await frame.session.customRequest('evaluate', {
				expression: variable.evaluateName,
				frameId: frame.frameId,
				context: 'clipboard',
			});
			if (!stillStopped()) {
				return original;
			}
			if (typeof result?.result === 'string' && result.result) {
				value = result.result;
			}
			reference = result?.variablesReference;
		}
		if (typeof reference !== 'number' || reference <= 0) {
			return value;
		}
		const response = await frame.session.customRequest('variables', { variablesReference: reference });
		if (!stillStopped()) {
			return original;
		}
		const members = response?.variables;
		if (!Array.isArray(members) || !members.length) {
			return value;
		}
		const lines = members.map((item) => `${item.name} = ${item.value}`);
		if (value && value !== variable.type) {
			lines.unshift(value);
		}
		return lines.join('\n');
	} catch {
		return stillStopped() ? value : original;
	}
}

/** Открывает значение переменной в текстовом редакторе. */
async function showVariableInWindow(arg?: unknown): Promise<void> {
	if (!arg || typeof arg !== 'object') {
		void vscode.window.showWarningMessage('Не удалось определить переменную отладки.');
		return;
	}

	const context = 'variable' in arg && arg.variable
		? arg as VariableContext
		: { variable: arg as Record<string, unknown> };
	const { variable } = context;
	const name = String(variable.name ?? variable.evaluateName ?? 'значение');
	const type = typeof variable.type === 'string' ? variable.type : undefined;
	const header = type && !name.endsWith(`(${type})`) ? `// ${name}: ${type}\n` : `// ${name}\n`;
	let stopped = true;
	const listener = vscode.debug.onDidChangeActiveStackItem?.(() => { stopped = false; });
	let value: string;
	try {
		value = await debugVariableValue(context, vscode.debug.activeStackItem, () => stopped);
	} finally {
		listener?.dispose();
	}
	const doc = await vscode.workspace.openTextDocument({ content: header + value, language: 'plaintext' });
	await vscode.window.showTextDocument(doc, { preview: false });
}
