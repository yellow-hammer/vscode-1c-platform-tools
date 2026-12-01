import * as assert from 'node:assert';
import * as path from 'node:path';
import {
	ENV_OPTIONAL_SECTIONS,
	mergeEnvSections,
	AUTUMN_OPTIONAL_SECTIONS,
	mergeAutumnSections,
} from '../../features/serviceFiles/envSections';
import { syntaxCheckJUnitPathFromEnv } from '../../features/testing/projectTestConfig';
import { autumnDefaults } from '../../features/serviceFiles/envDefaults';
import { buildAutumnPropertiesWithSections } from '../../features/serviceFiles/envJsonBuilder';

const LAYOUTS = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout');

suite('serviceFiles/envSections', () => {
	const base = { $schema: 'x', default: { '--v8version': '8.3' } };

	test('без выбора — только базовые ключи', () => {
		const result = mergeEnvSections(base, []);
		assert.deepStrictEqual(Object.keys(result), ['$schema', 'default']);
	});

	test('выбранные секции добавляются по своим ключам', () => {
		const result = mergeEnvSections(base, ['vanessa', 'syntax-check']);
		assert.ok(result.vanessa, 'должна быть секция vanessa');
		assert.ok(result['syntax-check'], 'должна быть секция syntax-check');
		assert.strictEqual(result.xunit, undefined, 'невыбранная секция не добавляется');
	});

	test('неизвестные id игнорируются, база не теряется', () => {
		const result = mergeEnvSections(base, ['unknown']);
		assert.deepStrictEqual(Object.keys(result), ['$schema', 'default']);
	});

	test('каждая опция имеет id, label, непустую секцию', () => {
		for (const option of ENV_OPTIONAL_SECTIONS) {
			assert.ok(option.id && option.label, 'id и label заданы');
			assert.ok(Object.keys(option.section).length > 0, `секция ${option.id} не пуста`);
		}
	});

	test('секция yaxunit есть в обоих форматах и указывает на tools/yaxunit.json', () => {
		const env = ENV_OPTIONAL_SECTIONS.find((option) => option.id === 'yaxunit');
		assert.ok(env, 'секция yaxunit для env.json');
		assert.strictEqual(env.section['--command'], 'RunUnitTests=tools/yaxunit.json');
		const result = mergeAutumnSections({ vrunner: {} }, ['yaxunit']) as {
			vrunner: { test: { yaxunit: Record<string, unknown> } };
		};
		assert.strictEqual(result.vrunner.test.yaxunit['yaxunit-config'], 'tools/yaxunit.json');
		assert.deepStrictEqual(result.vrunner.test.yaxunit['report-format'], ['junit']);
		assert.strictEqual(result.vrunner.test.yaxunit['report-path'], 'build/out/yaxunit/junit.xml');
		assert.deepStrictEqual(
			Object.keys(result.vrunner.test.yaxunit),
			['yaxunit-config', 'report-format', 'report-path', 'additional']
		);
	});

	test('новый autumn-профиль собирает cf и cfe во временной базе', () => {
		const vrunner = autumnDefaults(false).vrunner;
		assert.strictEqual(vrunner.cf.compile['temp-db'], true);
		assert.strictEqual(vrunner.cfe.compile['temp-db'], true);
		assert.strictEqual('decompile' in vrunner.cf, false);
		assert.strictEqual('decompile' in vrunner.cfe, false);
		assert.strictEqual('temp-db' in vrunner, false);
	});

	test('новый autumn-профиль хранит рабочие области EDT в каталоге сборки, кроме проекта EDT в корне', async () => {
		const read = async (root: string): Promise<Record<string, unknown>> =>
			JSON.parse((await buildAutumnPropertiesWithSections(root, true)) ?? '{}').vrunner;

		assert.strictEqual((await read(path.join(LAYOUTS, 'designer')))['edt-workspace'], './build/out/edt-workspace');
		assert.strictEqual((await read(path.join(LAYOUTS, 'edt-workspace')))['edt-workspace'], './build/out/edt-workspace');
		assert.strictEqual('edt-workspace' in (await read(path.join(LAYOUTS, 'edt-workspace', 'ssl31'))), false);
	});

	suite('autumn (v3)', () => {
		const autumnBase = { vrunner: { ibconnection: '/F./build/ib' } };

		test('без выбора — только базовый vrunner', () => {
			const result = mergeAutumnSections(autumnBase, []) as { vrunner: Record<string, unknown> };
			assert.deepStrictEqual(Object.keys(result.vrunner), ['ibconnection']);
		});

		test('секции вкладываются в каскад vrunner.test/validate', () => {
			const result = mergeAutumnSections(autumnBase, ['vanessa', 'xunit', 'syntax-check']) as {
				vrunner: { ibconnection: string; test: { vanessa: unknown; xunit: unknown }; validate: { 'syntax-check': unknown } };
			};
			assert.strictEqual(result.vrunner.ibconnection, '/F./build/ib', 'база не потеряна');
			assert.ok(result.vrunner.test.vanessa, 'vrunner.test.vanessa');
			assert.ok(result.vrunner.test.xunit, 'vrunner.test.xunit');
			assert.ok(result.vrunner.validate['syntax-check'], 'vrunner.validate.syntax-check');
		});

		test('невыбранная секция отсутствует; база не мутируется', () => {
			const result = mergeAutumnSections(autumnBase, ['vanessa']) as {
				vrunner: { test: { vanessa: unknown; xunit?: unknown } };
			};
			assert.ok(result.vrunner.test.vanessa);
			assert.strictEqual(result.vrunner.test.xunit, undefined);
			assert.deepStrictEqual(Object.keys(autumnBase.vrunner), ['ibconnection'], 'исходный объект не изменён');
		});

		test('формат v3: bddrunner-path, jUnit{}/allure{}, mode без дефиса', () => {
			const vanessa = AUTUMN_OPTIONAL_SECTIONS.find((s) => s.id === 'vanessa')!;
			assert.ok('bddrunner-path' in vanessa.section, 'опция bddrunner-path (не pathvanessa)');
			const xunit = AUTUMN_OPTIONAL_SECTIONS.find((s) => s.id === 'xunit')!;
			assert.ok(String(xunit.section.reportsxunit).includes('jUnit{'), 'генератор jUnit{}');
			const syntax = AUTUMN_OPTIONAL_SECTIONS.find((s) => s.id === 'syntax-check')!;
			assert.ok((syntax.section.mode as string[]).every((m) => !m.startsWith('-')), 'режимы без ведущего -');
			assert.deepStrictEqual(syntax.section.target, ['main', 'AllExtensions']);
			assert.deepStrictEqual(syntax.section['report-format'], ['junit', 'allure'], 'отчёты парой report-format/report-path');
			assert.strictEqual(
				syntaxCheckJUnitPathFromEnv(mergeAutumnSections({ vrunner: {} }, ['syntax-check']), 'v3'),
				'build/out/syntax-check/junit.xml',
				'панель находит jUnit-отчёт созданной секции'
			);
		});
	});
});
