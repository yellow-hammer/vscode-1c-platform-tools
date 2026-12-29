import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as vscode from 'vscode';
import { logger } from '../../shared/logger';
import { projectConfiguration } from '../../shared/projectConfiguration';
import type { VRunnerManager } from '../../shared/vrunnerManager';
import { settingValue } from '../../shared/vrunnerSettings';
import { procedureCase, readYaxunitConfig } from './adapters/yaxunitAdapter';
import { parseJUnitXml, type JUnitCase } from './parsers/junitParser';
import { yaxunitSectionFromEnv } from './projectTestConfig';
import { moduleForYaxunit, type YaxunitSelection } from './yaxunitModule';
import { cancelled, YaxunitPeer } from './yaxunitPeer';

const log = logger.scope('yaxunit');
const connectionLost = 'Сеанс YAxUnit закрыт. Запустите тест ещё раз.';

/** Ожидаем завершение именно первого прогона, даже если процесс vrunner уже вышел. */
async function firstReport(
	peer: YaxunitPeer, report: string, exitCode: string, token: vscode.CancellationToken, timeoutMs: number
): Promise<JUnitCase[]> {
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		if (token.isCancellationRequested) {
			throw new Error(cancelled);
		}
		if (peer.disposed) {
			throw new Error(connectionLost);
		}
		if (peer.connected) {
			// На 8.5 YAxUnit может записать отчёт ещё до подключения и не отправить reportFile.
			const status = await fs.readFile(exitCode, 'utf8').catch(() => '');
			if (status.trim()) {
				const xml = await fs.readFile(report, 'utf8');
				const cases = parseJUnitXml(xml);
				if (status.trim() !== '0' && !cases.some(c => c.status === 'failed' || c.status === 'error')) {
					throw new Error('YAxUnit завершил прогон с ошибкой. Проверьте сообщения 1С.');
				}
				return cases;
			}
		}
		await delay(150);
	}
	throw new Error(peer.connected ? 'YAxUnit не завершил первый прогон вовремя. Проверьте сообщения 1С.'
		: '1С не подключилась к сеансу YAxUnit. Проверьте открытые диалоги 1С и версию YAxUnit в базе.');
}

/**
 * При наличии reports YAxUnit игнорирует одиночный reportPath.
 *
 * @param base Настройки YAxUnit из профиля.
 * @param reportPath Временный файл, который читает панель тестирования.
 * @returns Отчёты профиля и отдельный jUnit для первого запуска.
 */
export function sessionReports(base: Record<string, unknown>, reportPath: string): Record<string, unknown>[] {
	if (!Array.isArray(base.reports) || !base.reports.length) {
		return [];
	}
	const reports = base.reports.map((report: unknown) => {
		if (!report || typeof report !== 'object' || Array.isArray(report)) {
			throw new Error('Проверьте список reports в настройках YAxUnit.');
		}
		return { path: base.reportPath, ...report };
	});
	return [...reports, { format: 'jUnit', path: reportPath }];
}

interface Session {
	peer: YaxunitPeer;
	ready: boolean;
	busy: boolean;
}

/** Профиль и соединение разделяются панелью тестов и агентом одного окна. */
export class YaxunitSessions implements vscode.Disposable {
	private readonly sessions = new Map<string, Session>();
	private readonly enabled = new Set<string>();
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;

	constructor(private readonly context: vscode.ExtensionContext, private readonly vrunner: VRunnerManager) {}

	/** @returns Ключ проекта и параметров подключения без хранения пароля в ключе карты. */
	key(root: string): string {
		return createHash('sha256').update(JSON.stringify([
			root, this.vrunner.getActiveEnvFile(), this.vrunner.getActiveEnvironmentId(),
			this.vrunner.getEffectiveEnvOverrides(), this.vrunner.readActiveProfileSettingSync('ibconnection'),
			this.vrunner.readActiveProfileSettingSync('db-user'), this.vrunner.readActiveProfileSettingSync('v8version'),
			this.vrunner.linkedInfobaseConnection(),
		])).digest('hex');
	}

	/** Переключает обычный запуск в панели. Уже открытое приложение закрывает пользователь в 1С. */
	setEnabled(root: string, enabled: boolean): void {
		const key = this.key(root);
		if (enabled) {
			this.enabled.add(key);
		} else {
			this.enabled.delete(key);
		}
		this.changed.fire();
	}

	/** @returns Состояние для корня YAxUnit текущего профиля. */
	state(root: string): { enabled: boolean; description?: string } {
		const key = this.key(root);
		const session = this.sessions.get(key);
		const enabled = this.enabled.has(key);
		const description = session?.busy ? 'Выполняется' : session?.ready
			? (enabled ? 'Сеанс открыт' : 'Сеанс для MCP') : enabled ? 'Первый запуск из ИБ' : undefined;
		return { enabled, description };
	}

	/**
	 * @param root Проект запуска.
	 * @param selection Модуль и выбранные методы.
	 * @param token Отмена прогона.
	 * @param output Вывод в текущий прогон панели.
	 * @returns Промис, который разрешается отчётом из ИБ или ответом на runTest.
	 */
	async run(root: string, selection: YaxunitSelection, token: vscode.CancellationToken, output: (text: string) => void) {
		const key = this.key(root);
		const timeoutMs = 1000 * projectConfiguration(root).get<number>('test.yaxunitSessionTimeout', 120);
		const open = this.sessions.get(key);
		if (open?.busy) {
			throw new Error('В сеансе YAxUnit уже выполняется тест.');
		}
		const session = open ?? {
			ready: false, busy: false,
			peer: new YaxunitPeer(() => {
				this.sessions.delete(key);
				this.changed.fire();
			})
		};
		this.sessions.set(key, session);
		session.busy = true;
		this.changed.fire();
		const source = open ? 'module' : 'infobase';
		output(open ? 'YAxUnit · сохранённый модуль' : 'YAxUnit · первый запуск из ИБ');
		try {
			const { base, common } = await this.readProfile(root);
			if (this.key(root) !== key) {
				throw new Error('Профиль запуска изменился. Запустите тест ещё раз.');
			}
			let raw: JUnitCase[];
			if (open) {
				const module = await moduleForYaxunit(this.context, selection, base);
				raw = await session.peer.run(module, token, timeoutMs);
			} else {
				raw = await this.launch(base, common, selection, session.peer, token, timeoutMs, output);
			}
			session.ready = true;
			const cases = raw.map(procedureCase);
			if (!cases.length || selection.methods.some(m => !raw.some(c => c.className === m))
				|| raw.some(c => !c.className.startsWith(selection.moduleName + '.')
					|| (selection.methods.length && !selection.methods.includes(c.className)))) {
				throw new Error(open ? 'YAxUnit не вернул результат выбранных тестов.'
					: 'В ИБ нет результата для выбранных тестов. Повторите запуск из сохранённого модуля.');
			}
			return { source, cases };
		} finally {
			session.busy = false;
			if (!session.ready) {
				session.peer.dispose();
			}
			this.changed.fire();
		}
	}

	private async readProfile(root: string) {
		const { settings, schema } = await this.vrunner.readActiveSettings();
		const base = await readYaxunitConfig(yaxunitSectionFromEnv(settings, schema), root) ?? {};
		const common: string[] = [];
		for (const name of ['additional', 'ordinaryapp']) {
			const value = settingValue(settings, schema, 'yaxunit', name);
			if ((typeof value === 'string' && value) || typeof value === 'number') {
				common.push('--' + name, String(value));
			}
		}
		return { base, common };
	}

	private async launch(base: Record<string, unknown>, common: string[], selection: YaxunitSelection,
		peer: YaxunitPeer, token: vscode.CancellationToken,
		timeoutMs: number, output: (text: string) => void): Promise<JUnitCase[]> {
		const rpc = await peer.listen();
		const dir = await fs.mkdtemp(path.join(tmpdir(), '1cpt-yaxunit-'));
		try {
			const config = path.join(dir, 'config.json');
			const reportPath = path.join(dir, 'junit.xml');
			const exitCode = path.join(dir, 'exit.txt');
			const { moduleName, methods, owner } = selection;
			const filter = {
				...(typeof base.filter === 'object' ? base.filter : {}),
				extensions: owner.isExtension ? [owner.name] : null,
				modules: methods.length ? null : [moduleName], tests: methods.length ? methods : null,
			};
			await fs.writeFile(config, JSON.stringify({
				...base, filter, rpc, reportPath, reports: sessionReports(base, reportPath),
				exitCode, reportFormat: 'jUnit', closeAfterTests: false, showReport: false,
			}), { mode: 0o600 });
			const [args] = await this.vrunner.planIntent({
				kind: 'run.enterprise', command: 'RunUnitTests=' + config, noWait: true, common,
			});
			if (token.isCancellationRequested || peer.disposed) {
				throw new Error(cancelled);
			}
			const result = await this.vrunner.executeVRunnerCancellable(args, { token, onOutput: output, appendOverrides: false });
			if (result.cancelled) {
				throw new Error(cancelled);
			}
			if (!result.success) {
				throw new Error('Не удалось запустить 1С для YAxUnit. ' + (result.stderr || result.stdout).slice(-600));
			}
			return await firstReport(peer, reportPath, exitCode, token, timeoutMs);
		} finally {
			await fs.rm(dir, { recursive: true, force: true }).catch(error => log.warn(String(error)));
		}
	}

	/** Освобождает локальные порты окна. */
	dispose(): void {
		for (const session of this.sessions.values()) {
			session.peer.dispose();
		}
		this.changed.dispose();
	}
}
