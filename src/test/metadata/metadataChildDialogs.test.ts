import * as assert from 'node:assert';
import { validateMetadataName } from '../../features/metadata/metadataChildDialogs';

suite('имя объекта и узла состава', () => {
	test('диалог отклоняет пустое имя, разделители и цифру в начале', () => {
		for (const name of ['  ', '1Имя', 'Имя с пробелом', 'Имя.Точка', 'Имя-Дефис']) {
			assert.ok(validateMetadataName(name), name);
		}
	});

	test('принимает буквы, подчёркивания и цифры после первого символа', () => {
		for (const name of ['_ДемоДвижениеТоваров', 'Счёт1', 'Doc_1', 'Склад٢']) {
			assert.strictEqual(validateMetadataName(name), null, name);
		}
	});

	test('при переименовании сравнивает обрезанное имя с текущим', () => {
		assert.ok(validateMetadataName(' Склады ', 'Склады'));
		assert.strictEqual(validateMetadataName('СкладыКопия', 'Склады'), null);
	});
});
