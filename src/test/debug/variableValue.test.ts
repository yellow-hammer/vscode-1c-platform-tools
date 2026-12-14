import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { debugVariableValue } from '../../features/debug/registerDebugFeature';
import { fixturePath } from '../fixtures/helpers/fixturePath';

interface Sample {
	frameId: number;
	variable: { name: string; type: string; variablesReference: number; value: string };
	body: { variables: Sample['variable'][] };
}

const samples: Sample[] = JSON.parse(readFileSync(fixturePath('debug', 'variables.json'), 'utf8'));
const [inner, array, outer] = samples;

suite('Значение в окне отладки', () => {
	test('у одноимённых структур берутся поля своего кадра, вложенный элемент массива не раскрывается', async () => {
		const requests: unknown[] = [];
		const session = {
			id: 'session',
			async customRequest(command: string, args: { variablesReference: number }) {
				if (command === 'variables') {
					requests.push(args);
					return samples.find((item) => item.variable.variablesReference === args.variablesReference)?.body;
				}
			},
		};
		const read = (sample: Sample, frameId = sample.frameId) =>
			debugVariableValue(sample, { frameId, threadId: 1, session }, () => true);

		assert.match(await read(inner), /^Наименование .+\nКоличество \(Число\) = 42/);
		assert.match(await read(outer), /Количество \(Число\) = 7/);
		assert.match(await read(array), /2 \(Структура\) = Структура$/);
		assert.strictEqual(await read(inner, outer.frameId), inner.variable.value);
		assert.deepStrictEqual(requests, [inner, outer, array].map(({ variable }) => ({
			variablesReference: variable.variablesReference,
		})));
	});

	test('смена сеанса и продолжение отладки оставляют исходное представление', async () => {
		let stopped = true;
		const session = {
			id: 'current',
			async customRequest() {
				stopped = false;
				return inner.body;
			},
		};
		const frame = { frameId: inner.frameId, threadId: 1, session };
		assert.strictEqual(await debugVariableValue({ ...inner, sessionId: 'previous' }, frame, () => stopped), inner.variable.value);
		assert.ok(stopped);
		assert.strictEqual(await debugVariableValue(inner, frame, () => stopped), inner.variable.value);
		assert.ok(!stopped);
	});

	test('ошибка чтения полей после продолжения не подменяет исходное значение результатом evaluate', async () => {
		let stopped = true;
		const session = {
			id: 'current',
			async customRequest(command: string) {
				if (command === 'evaluate') {
					return { result: inner.variable.value, variablesReference: inner.variable.variablesReference };
				}
				stopped = false;
				throw new Error('Нет кадра');
			},
		};
		const frame = { frameId: inner.frameId, threadId: 1, session };
		const variable = { evaluateName: inner.variable.name, value: '' };
		assert.strictEqual(await debugVariableValue({ variable }, frame, () => stopped), '');
		assert.ok(!stopped);
	});
});
