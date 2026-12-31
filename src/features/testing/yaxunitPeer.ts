import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { CancellationToken } from 'vscode';
import { WebSocket, WebSocketServer } from 'ws';
import { logger } from '../../shared/logger';
import type { JUnitCase } from './parsers/junitParser';

/** Данные runTest в протоколе YAxUnit 1.0.0. */
export interface YaxunitModule {
	moduleName: string;
	module: string;
	methods: string[];
	server: boolean;
	client: boolean;
	ordinaryClient: boolean;
}

interface Reply {
	id: number;
	resolve: (cases: JUnitCase[]) => void;
	reject: (error: Error) => void;
}

const log = logger.scope('yaxunit');
const disconnected = 'Соединение с YAxUnit закрыто. Запустите тест ещё раз.';
export const cancelled = 'Ожидание результата YAxUnit отменено.';

/** Одно подключение клиента 1С. Ключ выдаётся только запускаемому экземпляру YAxUnit. */
export class YaxunitPeer {
	private readonly key = randomUUID();
	private readonly server = new WebSocketServer({
		host: '127.0.0.1', port: 0, maxPayload: 16 * 1024 * 1024,
		verifyClient: (info: { origin?: string }) => !info.origin,
	});
	private client?: WebSocket;
	private pending?: Reply;
	private sequence = 0;
	private closed = false;

	constructor(private readonly onClose: () => void) {
		this.server.on('connection', socket => this.accept(socket));
		this.server.on('error', error => {
			log.warn('Ошибка локального сервера YAxUnit: ' + error.message);
			this.dispose();
		});
	}

	/** @returns Параметры подключения для временного файла RunUnitTests. */
	async listen() {
		if (!this.server.address()) {
			await once(this.server, 'listening');
		}
		const address = this.server.address();
		if (!address || typeof address === 'string') {
			throw new Error('Не удалось открыть локальный порт YAxUnit.');
		}
		return { enable: true, transport: 'ws', port: address.port, key: this.key };
	}

	get connected(): boolean {
		return this.client?.readyState === WebSocket.OPEN;
	}

	get disposed(): boolean {
		return this.closed;
	}

	private accept(socket: WebSocket): void {
		const timer = setTimeout(() => socket.terminate(), 30000);
		socket.on('error', () => socket.terminate());
		socket.once('close', () => {
			clearTimeout(timer);
			if (socket === this.client) {
				this.dispose();
			}
		});
		socket.on('message', raw => {
			try {
				const message = JSON.parse(raw.toString()) as { type: string; id: number; data: unknown };
				if (socket !== this.client) {
					// На 8.3 сообщение reportFile может опередить hello. Путь берём только из своего конфига.
					if (message.type === 'reportFile') {
						log.debug('Отчёт YAxUnit поступил до приветствия');
						return;
					}
					const hello = message.data as { key?: string; protocolVersion?: string };
					if (this.client || message.type !== 'hello' || hello?.key !== this.key || hello.protocolVersion !== '1.0.0') {
						log.debug('Отклонено подключение YAxUnit: неверное приветствие или сеанс уже подключён');
						socket.terminate();
						return;
					}
					clearTimeout(timer);
					this.client = socket;
					log.debug('Сеанс YAxUnit подключён');
					return;
				}
				if (message.type === 'report' && this.pending && message.id === this.pending.id) {
					this.pending.resolve(parseYaxunitReport(message.data));
				}
			} catch {
				if (socket === this.client) {
					this.pending?.reject(new Error('YAxUnit прислал некорректный отчёт.'));
				} else {
					socket.terminate();
				}
			}
		});
	}

	/**
	 * @param data Текст модуля и отбор по именам процедур.
	 * @param token Отмена ожидания в панели. Протокол не останавливает код 1С.
	 * @param timeoutMs Время ожидания ответа именно на этот запрос.
	 * @returns Промис, который разрешается при получении отчёта с тем же id.
	 */
	async run(data: YaxunitModule, token: CancellationToken, timeoutMs: number): Promise<JUnitCase[]> {
		const socket = this.client;
		if (!socket || !this.connected) {
			throw new Error(disconnected);
		}
		if (token.isCancellationRequested) {
			throw new Error(cancelled);
		}
		if (this.pending) {
			throw new Error('В сеансе YAxUnit уже выполняется тест.');
		}
		const id = ++this.sequence;
		let timer: NodeJS.Timeout | undefined;
		const cancellation = token.onCancellationRequested(() => this.pending?.reject(new Error(cancelled)));
		try {
			return await new Promise<JUnitCase[]>((resolve, reject) => {
				this.pending = { id, resolve, reject };
				timer = setTimeout(() => reject(new Error(
					'YAxUnit не вернул результат вовремя. Проверьте код модуля и сообщения 1С.'
				)), timeoutMs);
				socket.send(JSON.stringify({ type: 'runTest', id, data }), error => {
					if (error) {
						reject(error);
					}
				});
			});
		} finally {
			clearTimeout(timer);
			cancellation.dispose();
			this.pending = undefined;
		}
	}

	/** Закрывает транспорт при выходе клиента или выгрузке расширения. */
	dispose(): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		this.pending?.reject(new Error(disconnected));
		this.client = undefined;
		for (const socket of this.server.clients) {
			socket.terminate();
		}
		this.server.close();
		this.onClose();
	}
}

function valueOf(text?: string): string | undefined {
	if (!text) {
		return undefined;
	}
	try {
		return String(JSON.parse(text)['#value'] ?? text);
	} catch {
		return text;
	}
}

interface Failure {
	message?: string;
	trace?: string;
	expected?: string;
	actual?: string;
}

interface Suite {
	name: string;
	tests: number;
	errors: number;
	failures: number;
	skipped: number;
	testcase: {
		classname: string;
		name: string;
		time: number;
		failure?: Failure[];
		error?: Failure[];
		skipped?: unknown[];
	}[];
}

/**
 * @param data Массив наборов в сообщении report, без XML-обёртки.
 * @returns Результаты для общего сопоставления с деревом тестов.
 */
export function parseYaxunitReport(data: unknown): JUnitCase[] {
	if (!Array.isArray(data)) {
		throw new Error('Нет наборов тестов YAxUnit.');
	}
	return (data as Suite[]).flatMap(suite => {
		const cases = suite.testcase.map((item): JUnitCase => {
			const failure = item.failure?.[0] ?? item.error?.[0];
			return {
				suiteName: suite.name, name: item.name, className: item.classname,
				timeMs: Math.round(item.time * 1000),
				status: item.failure?.length ? 'failed' : item.error?.length ? 'error' : item.skipped?.length ? 'skipped' : 'passed',
				message: failure?.message, details: failure?.trace,
				expected: valueOf(failure?.expected), actual: valueOf(failure?.actual),
			};
		});
		if (cases.length !== suite.tests || cases.filter(c => c.status === 'failed').length !== suite.failures
			|| cases.filter(c => c.status === 'error').length !== suite.errors
			|| cases.filter(c => c.status === 'skipped').length !== suite.skipped) {
			throw new Error('Состав отчёта YAxUnit не совпадает с итогом набора.');
		}
		return cases;
	});
}
