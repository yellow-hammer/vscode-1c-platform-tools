import * as vscode from 'vscode';

const PHASES = [
	'Пошёл снег',
	'Растут ярусы ёлки',
	'Зажигается гирлянда',
	'Звезда на верхушке',
	'Подарки под ёлкой',
	'С Новым годом!',
];

/**
 * Вывод фаз сцены в терминал. Угол пишется после поздравления, Ctrl+C закрывает сцену.
 */
export class HolidayTerminal implements vscode.Pseudoterminal {
	private readonly output = new vscode.EventEmitter<string>();
	readonly onDidWrite = this.output.event;
	private opened = false;
	private phase = -1;
	private printed = -1;

	/**
	 * Запоминает закрытие сцены.
	 *
	 * @param stop - Закрывает вкладку и терминал.
	 */
	constructor(private readonly stop: () => void) {}

	open(): void {
		this.opened = true;
		this.output.fire('\x1b[1;36m1cpt\x1b[0m  Новогоднее настроение\r\n\x1b[2mCtrl+C закрывает сцену\x1b[0m\r\n\r\n');
		this.printPhases();
	}

	/**
	 * Печатает фазы по порядку. Повтор и неизвестный номер пропускаются.
	 *
	 * @param phase - Номер фазы с нуля.
	 */
	advance(phase: number): void {
		if (!Number.isInteger(phase) || phase <= this.phase || phase >= PHASES.length) {
			return;
		}
		this.phase = phase;
		this.printPhases();
	}

	/**
	 * Обновляет угол, когда поздравление уже напечатано.
	 *
	 * @param degrees - Угол поворота, от 0 до 359.
	 */
	rotate(degrees: number): void {
		if (this.opened && this.printed === PHASES.length - 1 && Number.isInteger(degrees) && degrees >= 0 && degrees < 360) {
			this.output.fire(`\r\x1b[2K\x1b[2mПоворот ёлки\x1b[0m  ${String(degrees).padStart(3)}°`);
		}
	}

	/**
	 * Закрывает сцену по Ctrl+C.
	 *
	 * @param data - Ввод терминала.
	 */
	handleInput(data: string): void {
		if (data === '\x03') {
			this.stop();
		}
	}

	close(): void {
		this.opened = false;
		this.output.dispose();
	}

	private printPhases(): void {
		while (this.opened && this.printed < this.phase) {
			this.printed++;
			const color = this.printed === PHASES.length - 1 ? '33' : '32';
			this.output.fire(`\x1b[${color}m·\x1b[0m  ${PHASES[this.printed]}\r\n`);
		}
	}
}
