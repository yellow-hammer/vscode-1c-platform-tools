import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	platformDebuggerArguments,
	withDebuggerArguments,
} from '../../features/testing/debugLaunchArguments';

describe('ключи подключения тестов к отладке', () => {
	test('клиент присоединяется к адресу сервера отладки', () => {
		assert.equal(
			platformDebuggerArguments('http://localhost:1550'),
			'/DEBUG -http -attach /DEBUGGERURL "http://localhost:1550"'
		);
	});

	test('ключи отладки дописываются к параметрам профиля', () => {
		assert.equal(
			withDebuggerArguments('/L ru', 'http://localhost:1551'),
			'/L ru /DEBUG -http -attach /DEBUGGERURL "http://localhost:1551"'
		);
	});

	test('пустые параметры профиля не оставляют лишний пробел', () => {
		assert.equal(
			withDebuggerArguments('  ', 'http://localhost:1550'),
			platformDebuggerArguments('http://localhost:1550')
		);
	});
});
