import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { logger } from '../../shared/logger';
import { fillWebviewTemplate, loadWebviewTemplate } from '../../shared/webviewTemplate';
import { onCommandSucceeded } from '../tasks/taskFinishSignal';
import { getHolidayGreetingCommandName } from '../tools/commandNames';
import { HolidayTerminal } from './holidayTerminal';

const SECTION = '1c-platform-tools';
const SETTING = 'holidayGreeting.enabled';
const SHOWN_KEY = '1c-platform-tools.holidayGreeting.shown';
const PANEL_TYPE = '1c-platform-tools.holidayGreeting';
const log = logger.scope('holidayGreeting');

interface HolidayScene {
	panel: vscode.WebviewPanel;
	terminal: vscode.Terminal;
	listeners: vscode.Disposable;
}

/**
 * Сезон с 28 декабря по 3 января включительно.
 *
 * @param date - Проверяемый день.
 * @returns Попадает ли день в сезон.
 */
export function isHolidaySeason(date: Date): boolean {
	const month = date.getMonth();
	const day = date.getDate();
	return (month === 11 && day >= 28) || (month === 0 && day <= 3);
}

/**
 * Регистрирует однократный автопоказ и команду повторного запуска.
 *
 * @param context - Контекст расширения. Факт показа хранится в нём.
 * @param controls - Дата и сигнал успеха. Без них берутся календарь и завершение команды.
 */
export function registerHolidayGreeting(
	context: vscode.ExtensionContext,
	controls?: { now?: () => Date; onSuccess?: vscode.Event<void> }
): void {
	const command = getHolidayGreetingCommandName();
	const now = controls?.now ?? ((): Date => new Date());
	const onSuccess = controls?.onSuccess ?? onCommandSucceeded;
	let scene: HolidayScene | undefined;
	let pendingSuccess = false;
	let showingAutomatically = false;
	let disposed = false;
	// Сразу в памяти: запись в профиль ещё идёт, а второй успех уже не должен открыть сцену.
	let shown = context.globalState.get<boolean>(SHOWN_KEY, false);

	const enabled = (): boolean =>
		!disposed && vscode.workspace.getConfiguration(SECTION).get<boolean>(SETTING, true);
	const hasShown = (): boolean => shown;
	const closeScene = (): void => {
		const current = scene;
		scene = undefined;
		current?.listeners.dispose();
		current?.terminal.dispose();
		current?.panel.dispose();
	};

	const autoShowAvailable = (): boolean => enabled() && !hasShown() && isHolidaySeason(now());
	const canAutoShow = (): boolean => pendingSuccess && vscode.window.state.focused && autoShowAvailable();

	const show = async (automatic: boolean): Promise<void> => {
		if (!enabled()) {
			return;
		}
		const template = await loadWebviewTemplate(context.extensionUri, 'holiday-greeting.html');
		if (!enabled() || (automatic && !canAutoShow())) {
			return;
		}
		closeScene();
		const root = vscode.Uri.joinPath(context.extensionUri, 'resources', 'webview');
		const panel = vscode.window.createWebviewPanel(
			PANEL_TYPE,
			command.title,
			{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: automatic },
			{ enableScripts: true, localResourceRoots: [root] }
		);
		const pty = new HolidayTerminal(closeScene);
		let terminal: vscode.Terminal;
		try {
			// eslint-disable-next-line no-restricted-syntax -- Pseudoterminal отображает сцену без запуска оболочки и ConPTY
			terminal = vscode.window.createTerminal({
				name: command.title,
				pty,
				location: vscode.TerminalLocation.Panel,
				iconPath: new vscode.ThemeIcon('sparkle'),
				isTransient: true,
			});
		} catch (error) {
			pty.close();
			panel.dispose();
			throw error;
		}
		const listeners = vscode.Disposable.from(
			panel.onDidDispose(closeScene),
			panel.webview.onDidReceiveMessage((message: { type?: unknown; phase?: unknown; degrees?: unknown } | undefined) => {
				if (message?.type === 'phase' && typeof message.phase === 'number') {
					pty.advance(message.phase);
				} else if (message?.type === 'rotation' && typeof message.degrees === 'number') {
					pty.rotate(message.degrees);
				}
			})
		);
		scene = { panel, terminal, listeners };
		const scriptUri = panel.webview.asWebviewUri(vscode.Uri.joinPath(root, 'holiday-scene.js'));
		panel.webview.html = fillWebviewTemplate(template, {
			NONCE: randomBytes(16).toString('hex'),
			SCRIPT: scriptUri.toString(),
		});
		terminal.show(true);
		pendingSuccess = false;
		if (!shown) {
			shown = true;
			await context.globalState.update(SHOWN_KEY, true);
		}
	};

	const tryAutoShow = async (): Promise<void> => {
		if (showingAutomatically || !canAutoShow()) {
			return;
		}
		showingAutomatically = true;
		try {
			await show(true);
		} catch (error) {
			log.warn(`Не удалось показать новогоднюю сцену: ${String(error)}`);
		} finally {
			showingAutomatically = false;
		}
	};

	context.subscriptions.push(
		vscode.commands.registerCommand('1c-platform-tools.help.showHolidayGreeting', () => show(false)),
		vscode.window.onDidCloseTerminal((terminal) => {
			if (terminal === scene?.terminal) {
				closeScene();
			}
		}),
		onSuccess(() => {
			if (autoShowAvailable()) {
				pendingSuccess = true;
				void tryAutoShow();
			}
		}),
		vscode.window.onDidChangeWindowState(({ focused }) => {
			if (focused) {
				void tryAutoShow();
			}
		}),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration(`${SECTION}.${SETTING}`) && !enabled()) {
				pendingSuccess = false;
				closeScene();
			}
		}),
		new vscode.Disposable(() => {
			disposed = true;
			closeScene();
		})
	);
}
