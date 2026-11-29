import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isHolidaySeason, registerHolidayGreeting } from '../../features/holiday/holidayGreeting';
import { HolidayTerminal } from '../../features/holiday/holidayTerminal';
import { getHolidayGreetingCommandName } from '../../features/tools/commandNames';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

const EXTENSION_ROOT = path.resolve(__dirname, '../../..');
const SHOWN_KEY = '1c-platform-tools.holidayGreeting.shown';
const COMMAND_ID = getHolidayGreetingCommandName().id;
const IN_SEASON = new Date(2026, 11, 28);
const OUT_OF_SEASON = new Date(2026, 11, 27);

suite('Новогоднее настроение', () => {
	test('сезон начинается 28 декабря и заканчивается 3 января включительно', () => {
		assert.equal(isHolidaySeason(new Date(2026, 11, 1)), false);
		assert.equal(isHolidaySeason(new Date(2026, 11, 27, 23, 59)), false);
		assert.equal(isHolidaySeason(new Date(2026, 11, 28)), true);
		assert.equal(isHolidaySeason(new Date(2026, 11, 31)), true);
		assert.equal(isHolidaySeason(new Date(2027, 0, 1)), true);
		assert.equal(isHolidaySeason(new Date(2027, 0, 3, 23, 59)), true);
		assert.equal(isHolidaySeason(new Date(2027, 0, 4)), false);
	});

	test('терминал выводит фазы по порядку и обновляет угол после поздравления', () => {
		const terminal = new HolidayTerminal(() => undefined);
		const output: string[] = [];
		const subscription = terminal.onDidWrite((text) => output.push(text));
		try {
			terminal.advance(1);
			assert.deepEqual(output, []);
			terminal.open();
			terminal.advance(1);
			terminal.rotate(17);
			assert.equal(output.length, 3);
			assert.match(output[1], /Пошёл снег/);
			assert.match(output[2], /Растут ярусы ёлки/);
			terminal.advance(5);
			terminal.advance(6);
			terminal.rotate(222);
			assert.equal(output.length, 8);
			assert.match(output[5], /Подарки под ёлкой/);
			assert.match(output[6], /С Новым годом!/);
			assert.equal(output[7], '\r\x1b[2K\x1b[2mПоворот ёлки\x1b[0m  222°');
		} finally {
			subscription.dispose();
			terminal.close();
		}
	});

	test('Ctrl+C останавливает сцену из терминала', () => {
		let closed = false;
		const terminal = new HolidayTerminal(() => { closed = true; });
		try {
			terminal.handleInput('q');
			assert.equal(closed, false);
			terminal.handleInput('\x03');
			assert.equal(closed, true);
		} finally {
			terminal.close();
		}
	});
});

interface FakePanel {
	disposed: boolean;
	dispose(): void;
}

/** Подменяет окно: автопоказ не должен открывать настоящую вкладку и терминал. */
function installHolidayFakes(): {
	panels: FakePanel[];
	focus: (focused: boolean) => void;
	setEnabled: (value: boolean) => void;
	failNextTerminal: () => void;
	manual: () => Promise<void>;
	restore: () => void;
} {
	const panels: FakePanel[] = [];
	const focusListeners: Array<(state: vscode.WindowState) => void> = [];
	let enabled = true;
	let focused = true;
	let terminalFailures = 0;
	let manualShow: (() => Thenable<void>) | undefined;
	const undo: Array<() => void> = [];
	const getConfiguration = vscode.workspace.getConfiguration.bind(vscode.workspace);
	const registerCommand = vscode.commands.registerCommand.bind(vscode.commands);

	const replace = (target: object, key: string, descriptor: PropertyDescriptor): void => {
		const own = Object.getOwnPropertyDescriptor(target, key);
		Object.defineProperty(target, key, { configurable: true, ...descriptor });
		undo.push(() => {
			if (own) {
				Object.defineProperty(target, key, own);
			} else {
				Reflect.deleteProperty(target, key);
			}
		});
	};

	replace(vscode.window, 'state', { get: () => ({ focused, active: focused }) });
	replace(vscode.window, 'onDidChangeWindowState', {
		value: (listener: (state: vscode.WindowState) => void) => {
			focusListeners.push(listener);
			return new vscode.Disposable(() => {
				const index = focusListeners.indexOf(listener);
				if (index >= 0) {
					focusListeners.splice(index, 1);
				}
			});
		},
	});
	replace(vscode.window, 'createWebviewPanel', { value: () => createFakePanel(panels) });
	replace(vscode.window, 'createTerminal', {
		value: (options: { pty?: vscode.Pseudoterminal }) => {
			if (terminalFailures > 0) {
				terminalFailures -= 1;
				throw new Error('терминал недоступен');
			}
			return { show: () => undefined, dispose: () => options.pty?.close() };
		},
	});
	replace(vscode.commands, 'registerCommand', {
		value: (command: string, callback: () => Thenable<void>) => {
			if (command === COMMAND_ID) {
				manualShow = callback;
				return new vscode.Disposable(() => { manualShow = undefined; });
			}
			return registerCommand(command, callback);
		},
	});
	replace(vscode.workspace, 'getConfiguration', {
		value: (section?: string, scope?: vscode.ConfigurationScope) => {
			const config = getConfiguration(section, scope);
			if (section !== '1c-platform-tools') {
				return config;
			}
			return {
				get: (key: string, defaultValue?: unknown) => (
					key === 'holidayGreeting.enabled' ? enabled : config.get(key, defaultValue)
				),
			};
		},
	});

	return {
		panels,
		focus: (value: boolean) => {
			focused = value;
			if (!value) {
				return;
			}
			for (const listener of [...focusListeners]) {
				listener({ focused: true, active: true });
			}
		},
		setEnabled: (value: boolean) => { enabled = value; },
		failNextTerminal: () => { terminalFailures += 1; },
		manual: async () => {
			if (!manualShow) {
				throw new Error('команда новогодней сцены не зарегистрирована');
			}
			await manualShow();
		},
		restore: () => {
			for (const step of undo.splice(0).reverse()) {
				step();
			}
		},
	};
}

function createFakePanel(panels: FakePanel[]): vscode.WebviewPanel {
	const disposeListeners: Array<() => void> = [];
	const panel: FakePanel = {
		disposed: false,
		dispose: () => {
			if (panel.disposed) {
				return;
			}
			panel.disposed = true;
			for (const listener of [...disposeListeners]) {
				listener();
			}
		},
	};
	panels.push(panel);
	return {
		webview: {
			html: '',
			cspSource: 'test',
			asWebviewUri: (uri: vscode.Uri) => uri,
			onDidReceiveMessage: () => new vscode.Disposable(() => undefined),
		},
		onDidDispose: (listener: () => void) => {
			disposeListeners.push(listener);
			return new vscode.Disposable(() => {
				const index = disposeListeners.indexOf(listener);
				if (index >= 0) {
					disposeListeners.splice(index, 1);
				}
			});
		},
		dispose: () => panel.dispose(),
		reveal: () => undefined,
	} as unknown as vscode.WebviewPanel;
}

function rememberingContext(alreadyShown: boolean): { context: vscode.ExtensionContext; state: Map<string, unknown> } {
	const state = new Map<string, unknown>();
	if (alreadyShown) {
		state.set(SHOWN_KEY, true);
	}
	const context = createMockExtensionContext(undefined, EXTENSION_ROOT);
	Object.defineProperty(context, 'globalState', {
		configurable: true,
		value: {
			get: <T>(key: string, defaultValue?: T): T => (state.has(key) ? state.get(key) as T : defaultValue as T),
			update: (key: string, value: unknown) => {
				state.set(key, value);
				return Promise.resolve();
			},
			keys: () => [...state.keys()],
			setKeysForSync: () => undefined,
		},
	});
	return { context, state };
}

const pause = (ms = 800): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(condition: () => boolean): Promise<void> {
	const deadline = Date.now() + 5_000;
	while (!condition()) {
		assert.ok(Date.now() < deadline, 'сцена не открылась');
		await pause(20);
	}
}

async function withGreeting(
	fakes: ReturnType<typeof installHolidayFakes>,
	now: Date,
	run: (handle: { fire: () => void; state: Map<string, unknown> }) => Promise<void>,
	alreadyShown = false
): Promise<void> {
	const { context, state } = rememberingContext(alreadyShown);
	const success = new vscode.EventEmitter<void>();
	registerHolidayGreeting(context, { now: () => now, onSuccess: success.event });
	try {
		await run({ fire: () => success.fire(), state });
	} finally {
		success.dispose();
		for (const item of context.subscriptions.splice(0)) {
			item.dispose();
		}
	}
}

suite('Новогоднее настроение: автопоказ один раз', () => {
	let fakes: ReturnType<typeof installHolidayFakes>;

	setup(() => {
		fakes = installHolidayFakes();
	});

	teardown(() => {
		fakes.restore();
	});

	test('несколько успехов открывают одну сцену', async () => {
		await withGreeting(fakes, IN_SEASON, async ({ fire, state }) => {
			fire();
			fire();
			await waitFor(() => fakes.panels.length === 1);
			await pause();
			assert.equal(fakes.panels.length, 1);
			assert.equal(fakes.panels[0]?.disposed, false);
			assert.equal(state.get(SHOWN_KEY), true);
			fire();
			await pause();
			assert.equal(fakes.panels.length, 1);
		});
	});

	test('вне сезона сцена не открывается', async () => {
		await withGreeting(fakes, OUT_OF_SEASON, async ({ fire }) => {
			fire();
			await pause();
			assert.equal(fakes.panels.length, 0);
		});
	});

	test('выключенная настройка не открывает сцену ни сама, ни командой', async () => {
		fakes.setEnabled(false);
		await withGreeting(fakes, IN_SEASON, async ({ fire }) => {
			fire();
			await fakes.manual();
			await pause();
			assert.equal(fakes.panels.length, 0);
		});
	});

	test('уже показанная сцена больше не открывается', async () => {
		await withGreeting(fakes, IN_SEASON, async ({ fire }) => {
			fire();
			await pause();
			assert.equal(fakes.panels.length, 0);
		}, true);
	});

	test('без фокуса показ ждёт окно и больше не повторяется', async () => {
		await withGreeting(fakes, IN_SEASON, async ({ fire }) => {
			fakes.focus(false);
			fire();
			await pause();
			assert.equal(fakes.panels.length, 0);
			fakes.focus(true);
			await waitFor(() => fakes.panels.length === 1);
			fakes.focus(true);
			fire();
			await pause();
			assert.equal(fakes.panels.length, 1);
		});
	});

	test('сбой открытия не тратит единственный показ', async () => {
		await withGreeting(fakes, IN_SEASON, async ({ fire, state }) => {
			fakes.failNextTerminal();
			fire();
			await waitFor(() => fakes.panels.length === 1 && fakes.panels[0]?.disposed === true);
			assert.equal(state.get(SHOWN_KEY), undefined);
			fire();
			await waitFor(() => fakes.panels.some((panel) => !panel.disposed));
			await pause();
			assert.equal(fakes.panels.filter((panel) => !panel.disposed).length, 1);
			assert.equal(state.get(SHOWN_KEY), true);
		});
	});

	test('команда после автопоказа открывает сцену ещё раз', async () => {
		await withGreeting(fakes, IN_SEASON, async ({ fire }) => {
			fire();
			await waitFor(() => fakes.panels.length === 1);
			await fakes.manual();
			await waitFor(() => fakes.panels.length === 2);
		});
	});

	test('команда до автопоказа запоминает показ', async () => {
		await withGreeting(fakes, IN_SEASON, async ({ fire, state }) => {
			await fakes.manual();
			await waitFor(() => fakes.panels.length === 1);
			assert.equal(state.get(SHOWN_KEY), true);
			fire();
			await pause();
			assert.equal(fakes.panels.length, 1);
		});
	});
});
