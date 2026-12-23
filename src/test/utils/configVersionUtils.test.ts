import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import {
	handleMissingVersionFile,
	readConfigurationDeliveryProperties,
	readConfigurationVersion,
} from '../../utils/configVersionUtils';

const FIXTURES = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout');

suite('версия и свойства поставки из описания конфигурации', () => {
	test('проект EDT: версия, имя и поставщик из Configuration.mdo', async () => {
		const mdo = path.join(FIXTURES, 'edt-workspace', 'ssl31', 'src', 'Configuration', 'Configuration.mdo');
		assert.strictEqual(await readConfigurationVersion(mdo), '3.1.11.392');
		const props = await readConfigurationDeliveryProperties(mdo);
		assert.ok(props);
		assert.strictEqual(props.version, '3.1.11.392');
		assert.strictEqual(props.name, 'БиблиотекаСтандартныхПодсистемДемо');
		// Кавычки в файле записаны сущностями, а в поставке нужен сам текст
		assert.strictEqual(props.vendor, 'Фирма "1С"');
	});

	test('выгрузка конфигуратора: те же свойства из Configuration.xml', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-version-'));
		const xml = path.join(dir, 'Configuration.xml');
		fs.writeFileSync(
			xml,
			[
				'<MetaDataObject version="2.21"><Configuration><Properties>',
				'<Name>Демо</Name>',
				'<Synonym><v8:item><v8:lang>ru</v8:lang><v8:content>Демо конфигурация</v8:content></v8:item></Synonym>',
				'<Vendor>Фирма &quot;1С&quot;</Vendor>',
				'<Version>1.2.3.4</Version>',
				'<CompatibilityMode>Version8_3_24</CompatibilityMode>',
				'</Properties></Configuration></MetaDataObject>',
			].join('\n'),
			'utf8'
		);
		try {
			assert.strictEqual(await readConfigurationVersion(xml), '1.2.3.4');
			const props = await readConfigurationDeliveryProperties(xml);
			assert.ok(props);
			assert.strictEqual(props.name, 'Демо');
			assert.strictEqual(props.synonym, 'Демо конфигурация');
			assert.strictEqual(props.vendor, 'Фирма "1С"');
			assert.strictEqual(props.appVersion, '8.3');
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test('конфигурация не на русском: подпись берётся на её языке', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-version-de-'));
		const xml = path.join(dir, 'Configuration.xml');
		fs.writeFileSync(
			xml,
			[
				'<MetaDataObject version="2.21"><Configuration><Properties>',
				'<Name>Zweisprachig</Name>',
				'<Synonym><v8:item><v8:lang>de</v8:lang><v8:content>Demo</v8:content></v8:item></Synonym>',
				'<Version>1.0.0.1</Version>',
				'</Properties></Configuration></MetaDataObject>',
			].join('\n'),
			'utf8'
		);
		try {
			const props = await readConfigurationDeliveryProperties(xml);
			assert.ok(props);
			assert.strictEqual(props.synonym, 'Demo');
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test('без файла версия не определена', async () => {
		assert.strictEqual(await readConfigurationVersion(path.join(FIXTURES, 'нет', 'Configuration.xml')), undefined);
	});
});

suite('выгрузка изменений без ConfigDumpInfo.xml', () => {
	const CLEAR = 'Выполнить полную выгрузку (очистить каталог)';
	let dir: string;
	let offered: string[][];

	const put = (...files: string[]) => {
		for (const file of files) {
			fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
			fs.writeFileSync(path.join(dir, file), '');
		}
	};

	setup(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-dump-'));
		offered = [];
		// Отвечает согласием на очистку, если она предложена
		mock.method(vscode.window, 'showWarningMessage', async (_: string, ...actions: string[]) => {
			offered.push(actions);
			return actions.find((action) => action === CLEAR);
		});
	});

	teardown(() => {
		mock.restoreAll();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	for (const [name, srcPath, marker] of [
		['корень проекта', '.', 'readme.md'],
		['каталог с packagedef', 'demo', 'packagedef'],
		['каталог с .git', 'demo', '.git/HEAD'],
	]) {
		test(`${name} не очищается`, async () => {
			put('Configuration.xml', marker);

			assert.strictEqual(await handleMissingVersionFile(dir, srcPath), false);
			assert.deepStrictEqual(offered, [[]]);
			assert.ok(fs.existsSync(path.join(dir, 'Configuration.xml')));
			assert.ok(fs.existsSync(path.join(dir, marker)));
		});
	}

	test('отдельный каталог исходного кода очищается после согласия', async () => {
		put('Configuration.xml', 'Catalogs/Товары.xml');

		assert.strictEqual(await handleMissingVersionFile(dir, 'src/cf'), true);
		assert.deepStrictEqual(offered, [[CLEAR, 'Отмена']]);
		assert.deepStrictEqual(fs.readdirSync(dir), []);
	});
});
