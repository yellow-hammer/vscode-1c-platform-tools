import * as assert from 'node:assert';
import { countWord } from '../../shared/countWord';

suite('склонение существительных после чисел', () => {
	test('учитывает последнюю цифру и исключение для чисел на 11–14', () => {
		const cases = {
			пункт: [1, 21, 101, 121],
			пункта: [2, 3, 4, 22, 24, 104],
			пунктов: [0, 5, 10, 11, 12, 13, 14, 20, 25, 100, 111, 112, 113, 114],
		};
		for (const [word, counts] of Object.entries(cases)) {
			for (const count of counts) {
				assert.strictEqual(countWord(count, 'пункт', 'пункта', 'пунктов'), word, String(count));
			}
		}
	});
});
