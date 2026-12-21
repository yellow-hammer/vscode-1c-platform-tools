import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { CommandExecutionOptions } from '../../shared/commandExecutionTypes';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { onDidChangeCurrentProject, outsideProject } from '../../shared/workspaceProjects';
import { isWorkspaceTrusted } from '../../shared/workspaceTrust';
import { resolveConfigPath } from './projectTestConfig';
import { openSessionDebuggerUrl, readManagerSettings } from './vanessaPanelSession';
import { prepareVanessaSession, VANESSA_SESSION_DIR, vanessaSessionEndpoint, type OpenVanessaManager } from './vanessaSession';

/** Учитывает ИБ из профиля, окружения и явных опций MCP. */
export function vanessaProfileIdentity(
	root: string, vrunner: VRunnerManager, env: NodeJS.ProcessEnv, opts?: CommandExecutionOptions
): string {
	const profile = path.resolve(root, opts?.settingsFile ?? vrunner.getActiveEnvFile());
	return JSON.stringify([root, profile, opts?.ibConnection,
		env.RUNNER_IBCONNECTION, env.VRUNNER_IBCONNECTION, vrunner.launchSummary().environment]);
}

/** Ищет уже открытый менеджер текущей ИБ, ничего не запуская и не записывая. */
export async function findOpenVanessaManager(
	vrunner: VRunnerManager, opts?: CommandExecutionOptions
): Promise<OpenVanessaManager | undefined> {
	const root = vrunner.getWorkspaceRoot();
	if (!root || !isWorkspaceTrusted() || !vrunner.usesVanessaRunner()) {
		return undefined;
	}
	const outDir = resolveConfigPath(vrunner.getOutPath(), root);
	try {
		await fs.access(path.join(outDir, VANESSA_SESSION_DIR));
		const { settings, schema } = opts?.settingsFile
			? await vrunner.readSettingsLayers(opts.settingsFile)
			: await vrunner.readActiveSettings();
		if (schema !== 'v3') {
			return undefined;
		}
		const env = vrunner.launchEnv();
		const endpoint = vanessaSessionEndpoint(settings, env);
		const live = await readManagerSettings(endpoint);
		const file = live.launch_file?.path;
		if (!live.ok || !file) {
			return undefined;
		}
		const url = live.items?.find(item => item.key === 'АдресОтладчика')?.current;
		const identity = vanessaProfileIdentity(root, vrunner, env, opts);
		for (const debuggerUrl of typeof url === 'string' && url ? [undefined, url] : [undefined]) {
			if (opts?.testDebuggerUrl && (debuggerUrl !== opts.testDebuggerUrl || !openSessionDebuggerUrl(live, debuggerUrl, [file]))) {
				continue;
			}
			const launch = await prepareVanessaSession(settings, env, root, outDir, debuggerUrl, identity, false);
			if (launch.vanessaSettings && path.relative(launch.vanessaSettings, file) === '') {
				return { endpoint, settingsFile: file };
			}
		}
	} catch {
		// В закрытом сеансе порт не слушает. Проверка состояния не показывает уведомлений.
	}
	return undefined;
}

type SessionState = 'closed' | 'busy' | 'open';

/** Одна кнопка в шапке тестирования, в палитре и в дереве команд. */
class VanessaSessionButton {
	private state: SessionState = 'closed';
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;
	private readonly busy = new Map<string, Promise<unknown>>();
	private generation = 0;
	private checking = false;

	get currentState(): SessionState { return this.state; }

	private key(vrunner: VRunnerManager): string {
		return JSON.stringify([vrunner.getWorkspaceRoot(), vrunner.getActiveEnvFile(), vrunner.getActiveEnvironmentId()]);
	}

	/** На время запуска и закрытия повторное нажатие отключено. */
	async transition<T>(vrunner: VRunnerManager, action: () => Promise<T>): Promise<T> {
		const key = this.key(vrunner);
		if (this.busy.has(key)) {
			throw new Error('Дождитесь завершения операции с сеансом VA.');
		}
		const operation = Promise.resolve().then(action);
		this.busy.set(key, operation);
		this.refresh(vrunner);
		try {
			return await operation;
		} finally {
			this.busy.delete(key);
			this.refresh(vrunner);
		}
	}

	/** Запуск из дерева дожидается выбранного пользователем открытия или закрытия. */
	async forTestRun(vrunner: VRunnerManager): Promise<OpenVanessaManager | undefined> {
		await this.busy.get(this.key(vrunner));
		return findOpenVanessaManager(vrunner);
	}

	private publish(state: SessionState): void {
		if (this.state !== state) {
			this.state = state;
			void vscode.commands.executeCommand('setContext', '1c-platform-tools.vaSession', state);
			this.changed.fire();
		}
	}

	private refresh(vrunner: VRunnerManager, reset = false): void {
		const revision = ++this.generation;
		outsideProject(() => {
			if (this.busy.has(this.key(vrunner))) {
				this.checking = false;
				this.publish('busy');
				return;
			}
			if (reset) {
				this.publish('closed');
			}
			this.checking = true;
			void findOpenVanessaManager(vrunner).then(manager => {
				if (revision === this.generation) {
					this.checking = false;
					this.publish(manager ? 'open' : 'closed');
				}
			});
		});
	}

	/** Восстанавливает кнопку при перезагрузке окна, смене профиля и ручном закрытии 1С. */
	watch(context: vscode.ExtensionContext, vrunner: VRunnerManager): void {
		const reset = () => this.refresh(vrunner, true);
		const tick = () => {
			if (!this.checking && vscode.window.state.focused) {
				this.refresh(vrunner);
			}
		};
		const timer = setInterval(tick, 5000);
		context.subscriptions.push(
			onDidChangeCurrentProject(reset), vrunner.onDidChangeActiveEnvProfile(reset),
			vrunner.onDidChangeActiveEnvironment(reset), vscode.window.onDidChangeWindowState(tick),
			{ dispose: () => { clearInterval(timer); this.generation++; } }
		);
		reset();
	}
}

export const vanessaSessionButton = new VanessaSessionButton();
