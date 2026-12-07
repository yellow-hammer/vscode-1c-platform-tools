import * as assert from 'node:assert';
import {
	parseServerIbConnection,
	serverDbmsFromProfile,
	serverInfobaseKey,
} from '../../shared/serverInfobase';

suite('серверная информационная база', () => {
	test('строка /S разбирается, кавычки снимаются', () => {
		assert.deepStrictEqual(parseServerIbConnection(String.raw`/S"srv-1c:1541\erp"`), {
			host: 'srv-1c:1541',
			name: 'erp',
		});
		assert.strictEqual(parseServerIbConnection('/F./build/ib'), undefined);
		const plain = parseServerIbConnection(String.raw`/Slocalhost\ib`);
		const quoted = parseServerIbConnection(String.raw`/S"LOCALHOST\ib"`);
		assert.ok(plain && quoted);
		assert.strictEqual(serverInfobaseKey(plain), serverInfobaseKey(quoted));
	});

	test('сокращение типа СУБД из профиля приводится к имени ibsrv', () => {
		assert.deepStrictEqual(serverDbmsFromProfile({
			type: 'postgresql',
			server: 'localhost',
			base: 'ssl31',
			user: 'postgres',
			password: 'secret',
		}), {
			ok: true,
			database: {
				kind: 'dbms',
				dbms: 'PostgreSQL',
				server: 'localhost',
				name: 'ssl31',
				user: 'postgres',
				password: 'secret',
			},
		});
	});

	test('пустые параметры СУБД и неизвестный тип не принимаются', () => {
		assert.deepStrictEqual(
			serverDbmsFromProfile({ type: 'PostgreSQL', server: 'localhost' }),
			{ ok: false, message: 'Для серверной базы заполните в профиле параметры СУБД.' }
		);
		assert.deepStrictEqual(
			serverDbmsFromProfile({ type: 'mysql', server: 'localhost', base: 'ssl31', user: 'postgres' }),
			{ ok: false, message: 'В профиле указан неизвестный тип СУБД.' }
		);
	});
});
