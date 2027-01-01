import * as assert from 'node:assert';
import {
	applyLinkedCommands,
	readVrunnerLink,
	referencedBuildFiles,
} from '../../features/serviceFiles/vrunnerLink';

suite('ссылка профиля на файл vrunner', () => {
	test('читает ссылку из профилей vrunner 2 и 3', () => {
		const file = './tools/vrunner.local.json';
		assert.strictEqual(readVrunnerLink({ $vrunnerFile: file }, 'v2'), 'tools/vrunner.local.json');
		assert.strictEqual(readVrunnerLink({ vrunner: { serviceFile: file } }, 'v3'), 'tools/vrunner.local.json');
	});

	test('личный файл настроек ссылкой на vrunner не считается', () => {
		assert.strictEqual(readVrunnerLink({ vrunner: { settings: 'autumn-properties.local.json' } }, 'v3'), undefined);
	});

	test('секции команд и строка базы берутся из файла vrunner', () => {
		const merged = applyLinkedCommands(
			{ vrunner: { ibconnection: '/F./build/ib', test: { vanessa: { vanessasettings: './tools/VAParams.json' } } } },
			{ vrunner: { ibconnection: '/F./build/ci', test: { vanessa: { vanessasettings: './tools/VAParams.local.json' } } } },
			'v3'
		);
		const vrunner = merged.vrunner as { ibconnection: string; test: { vanessa: { vanessasettings: string } } };
		assert.strictEqual(vrunner.ibconnection, '/F./build/ci');
		assert.strictEqual(vrunner.test.vanessa.vanessasettings, './tools/VAParams.local.json');
	});

	test('без строки базы в файле vrunner остаётся строка профиля', () => {
		const merged = applyLinkedCommands(
			{ vrunner: { ibconnection: '/F./build/ib' } },
			{ vrunner: { test: { vanessa: { vanessasettings: './tools/VAParams.json' } } } },
			'v3'
		);
		const vrunner = merged.vrunner as { ibconnection: string };
		assert.strictEqual(vrunner.ibconnection, '/F./build/ib');
	});

	test('из файла vrunner читаются пути, на которые он ссылается', () => {
		assert.deepStrictEqual(
			referencedBuildFiles({ vanessa: { '--vanessasettings': './tools/VAParams.json' } }),
			['tools/VAParams.json']
		);
	});
});
