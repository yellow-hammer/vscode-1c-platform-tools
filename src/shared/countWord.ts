/**
 * Выбирает форму русского существительного для счётчика.
 *
 * @param count - Неотрицательное целое число
 * @param one - Форма для 1
 * @param few - Форма для 2
 * @param many - Форма для 5
 * @returns Слово в нужной форме без числа
 */
export function countWord(count: number, one: string, few: string, many: string): string {
	const tail = count % 100;
	if (tail >= 11 && tail <= 14) {
		return many;
	}
	const last = count % 10;
	if (last === 1) {
		return one;
	}
	return last >= 2 && last <= 4 ? few : many;
}
