import * as assert from 'node:assert';
import * as path from 'node:path';
import {
	EDT_SCHEMA_FLAG,
	createReferenceSchemaLookup,
	designerXmlVersionToMdSparrowFlag,
	mdSparrowSchemaFlagFromConfigurationXml,
} from '../../features/metadata/mdSparrowSchemaVersion';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const FIXTURES = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout');

suite('флаг схемы для md-sparrow', () => {
	test('поиск ссылок читает основную схему один раз, даже если версия неизвестна', async () => {
		let reads = 0;
		const schemaFor = createReferenceSchemaLookup(async () => {
			reads++;
			return undefined;
		});
		const configuration = fixturePath('projectLayout', 'designer', 'src', 'cf', 'Configuration.xml');
		assert.strictEqual(await schemaFor(), undefined);
		assert.strictEqual(await schemaFor(configuration), 'V2_4');
		assert.strictEqual(await schemaFor(), undefined);
		assert.strictEqual(reads, 1);
	});

	test('выгрузка конфигуратора: версия формата из Configuration.xml', async () => {
		const flag = await mdSparrowSchemaFlagFromConfigurationXml(
			path.join(FIXTURES, 'designer', 'src', 'cf', 'Configuration.xml')
		);
		assert.strictEqual(flag, 'V2_4');
	});

	test('проект EDT: версии выгрузки нет, флаг пустой и файл не читается', async () => {
		const flag = await mdSparrowSchemaFlagFromConfigurationXml(
			path.join(FIXTURES, 'edt-workspace', 'ssl31', 'src', 'Configuration', 'Configuration.mdo')
		);
		assert.strictEqual(flag, EDT_SCHEMA_FLAG);
		// Файла может и не быть: формат виден по расширению
		assert.strictEqual(
			await mdSparrowSchemaFlagFromConfigurationXml(path.join('C:', 'нет', 'Configuration.mdo')),
			EDT_SCHEMA_FLAG
		);
	});

	test('атрибут version переводится во флаг схемы', () => {
		assert.strictEqual(designerXmlVersionToMdSparrowFlag('2.21'), 'V2_21');
		assert.strictEqual(designerXmlVersionToMdSparrowFlag('2.22'), 'V2_22');
		assert.throws(() => designerXmlVersionToMdSparrowFlag('abc'));
	});
});
