import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
	cfeFileEntries,
	extensionContaining,
	extensionEntries,
	designerTestCatalogNames,
	newEdtExtensionDir,
	newExtensionDir,
	vacantExtensionEntries,
} from '../../features/extensions/extensionRoots';
import { findExtension, selectionKey } from '../../features/extensions/extensionSelection';
import { invalidateProjectLayout, setLayoutExclusions } from '../../shared/projectLayout';
import { projectPaths, type ProjectPaths } from '../../shared/projectPaths';

/** Рабочие области с исходным кодом в обоих форматах. */
const FIXTURES = path.resolve(__dirname, '../../../src/test/fixtures/projectLayout');
const DESIGNER_WORKSPACE = path.join(FIXTURES, 'designer');
const EDT_WORKSPACE = path.join(FIXTURES, 'edt-workspace');

suite('расширения раскладки', () => {
	setup(() => {
		setLayoutExclusions(() => []);
		invalidateProjectLayout();
	});

	test('проекты EDT: каталог проекта, имя каталога и имя из метаданных', async () => {
		const paths = await projectPaths(EDT_WORKSPACE);

		assert.deepStrictEqual(extensionEntries(paths, 'solution'), [
			{ dir: 'ssl31._ДемоРасширение', folder: 'ssl31._ДемоРасширение', name: '_ДемоРасширение', format: 'edt' },
			{ dir: 'учёт.РасширениеУчёта', folder: 'учёт.РасширениеУчёта', name: 'РасширениеУчёта', format: 'edt' },
		]);
		assert.deepStrictEqual(extensionEntries(paths, 'tests'), [
			{ dir: 'tests/cfe/yaxunit-test', folder: 'yaxunit-test', name: 'Тесты', format: 'edt' },
		]);
		// Установка версии предлагает и решение, и тестовые
		assert.deepStrictEqual(
			extensionEntries(paths, 'all').map((entry) => entry.folder),
			['ssl31._ДемоРасширение', 'учёт.РасширениеУчёта', 'yaxunit-test']
		);
		assert.deepStrictEqual(extensionEntries(undefined, 'all'), []);
	});

	test('выгрузка конфигуратора: вложенное расширение зовётся по своему каталогу', async () => {
		const paths = await projectPaths(DESIGNER_WORKSPACE);

		assert.deepStrictEqual(extensionEntries(paths, 'solution'), [
			{ dir: 'src/cfe/МоёРасширение', folder: 'МоёРасширение', name: 'Расширение', format: 'designer' },
			{ dir: 'src/cfe/подмодуль/src/cfe/Вложенное', folder: 'Вложенное', name: 'Вложенное', format: 'designer' },
		]);
		assert.deepStrictEqual(extensionEntries(paths, 'tests'), [
			{ dir: 'tests/cfe/Тесты', folder: 'Тесты', name: 'Тесты', format: 'designer' },
		]);
	});

	test('одно расширение под любым из имён: каталог, путь, имя из метаданных', async () => {
		const entries = extensionEntries(await projectPaths(EDT_WORKSPACE), 'all');
		const tests = entries[2];

		assert.strictEqual(findExtension(entries, 'yaxunit-test'), tests);
		assert.strictEqual(findExtension(entries, 'Тесты'), tests);
		assert.strictEqual(findExtension(entries, 'tests/cfe/yaxunit-test'), tests);
		assert.strictEqual(findExtension(entries, 'TESTS\\CFE\\YAXUNIT-TEST'), tests);
		assert.strictEqual(findExtension(entries, '_ДемоРасширение'), entries[0]);
		assert.strictEqual(findExtension(entries, 'ssl31._ДемоРасширение'), entries[0]);
		// В окне выбора ключом служит имя каталога
		assert.deepStrictEqual(entries.map((entry) => selectionKey(entry, entries)), ['ssl31._ДемоРасширение', 'учёт.РасширениеУчёта', 'yaxunit-test']);
	});

	test('файл *.cfe приводится к расширению по имени каталога или из метаданных', async () => {
		const roots = extensionEntries(await projectPaths(EDT_WORKSPACE), 'solution');
		const entries = cfeFileEntries(['ssl31._ДемоРасширение.cfe', '_ДемоРасширение.cfe', 'YAxUnit.cfe', 'YAxUnit.cfe'], roots);

		assert.deepStrictEqual(
			entries.map((entry) => [entry.folder, entry.name, entry.dir, entry.root?.dir]),
			[
				['ssl31._ДемоРасширение', '_ДемоРасширение', 'ssl31._ДемоРасширение', 'ssl31._ДемоРасширение'],
				['_ДемоРасширение', '_ДемоРасширение', 'ssl31._ДемоРасширение', 'ssl31._ДемоРасширение'],
				['YAxUnit', 'YAxUnit', undefined, undefined],
			]
		);
	});

	test('путь внутри расширения ведёт к нему: сборке нужен каталог проекта, а не его src', async () => {
		const entries = extensionEntries(await projectPaths(EDT_WORKSPACE), 'all');
		const project = path.join(EDT_WORKSPACE, 'ssl31._ДемоРасширение');

		assert.strictEqual(extensionContaining(entries, EDT_WORKSPACE, path.join(project, 'src'))?.dir, 'ssl31._ДемоРасширение');
		assert.strictEqual(extensionContaining(entries, EDT_WORKSPACE, project)?.folder, 'ssl31._ДемоРасширение');
		assert.strictEqual(extensionContaining(entries, EDT_WORKSPACE, path.join(EDT_WORKSPACE, 'tests', 'cfe', 'yaxunit-test', 'src'))?.name, 'Тесты');
		assert.strictEqual(extensionContaining(entries, EDT_WORKSPACE, path.join(EDT_WORKSPACE, 'ssl31', 'src')), undefined);
	});

	test('новое расширение: проект EDT рядом с конфигурацией, выгрузка в общий каталог, тестовое под tests', async () => {
		const edt = await projectPaths(EDT_WORKSPACE);
		assert.strictEqual(await newExtensionDir(EDT_WORKSPACE, edt, 'Новое', 'solution'), 'ssl31.Новое');
		assert.strictEqual(await newExtensionDir(EDT_WORKSPACE, edt, 'Новое', 'tests'), 'tests/cfe/Новое');

		const designer = await projectPaths(DESIGNER_WORKSPACE);
		assert.strictEqual(await newExtensionDir(DESIGNER_WORKSPACE, designer, 'Новое', 'solution'), 'src/cfe/Новое');
		assert.strictEqual(await newExtensionDir(DESIGNER_WORKSPACE, designer, 'Новое', 'tests'), 'tests/cfe/Новое');

		// Без раскладки привычные места
		assert.strictEqual(await newExtensionDir(DESIGNER_WORKSPACE, undefined, 'Новое', 'solution'), 'src/cfe/Новое');

		// Проект конфигурации EDT открыт как рабочая область: рядом с ним места нет
		const projectDir = path.join(EDT_WORKSPACE, 'ssl31');
		const rootProject = await projectPaths(projectDir);
		assert.strictEqual(await newExtensionDir(projectDir, rootProject, 'Новое', 'solution'), undefined);
		assert.strictEqual(await newExtensionDir(projectDir, rootProject, 'Новое', 'tests'), 'tests/cfe/Новое');
	});

	suite('каталог расширения 1C:EDT', () => {
		let temp: string;
		let root: string;

		async function copyProject(project: string, dir: string): Promise<void> {
			await fs.cp(path.join(EDT_WORKSPACE, project), path.join(root, dir), { recursive: true });
		}

		setup(async () => {
			temp = await fs.mkdtemp(path.join(os.tmpdir(), 'edt-cfe-'));
			root = path.join(temp, 'project');
			await copyProject('учёт', 'cfg/Base');
		});

		teardown(async () => {
			await fs.rm(temp, { recursive: true, force: true });
		});

		test('у каждой базы своё имя из .project и свой каталог расширений', async () => {
			await copyProject('учёт.РасширениеУчёта', 'cfe/Legacy');
			await copyProject('ssl31', 'cfg/Second');
			await copyProject('ssl31._ДемоРасширение', 'other/ssl31._ДемоРасширение');

			const paths = await projectPaths(root);
			assert.strictEqual(await newExtensionDir(root, paths, 'Новое', 'solution'), 'cfe/УчётДемо.Новое');
			assert.strictEqual(await newExtensionDir(root, paths, 'РасширениеУчёта', 'solution'), 'cfe/Legacy');
			const second = path.join(root, 'cfg', 'Second');
			assert.strictEqual(await newEdtExtensionDir(root, second, 'Новое'), 'other/ssl31.Новое');

			await copyProject('tests/cfe/yaxunit-test', 'another/Тесты');
			invalidateProjectLayout(root);
			assert.strictEqual(await newEdtExtensionDir(root, second, 'Новое'), 'cfg/ssl31.Новое');
		});

		test('из пустых cfe и src/cfe подходит только однозначный каталог вне проектов', async () => {
			const paths = await projectPaths(root);
			const target = () => newExtensionDir(root, paths, 'Новое', 'solution');
			assert.strictEqual(await target(), 'cfg/УчётДемо.Новое');
			await fs.mkdir(path.join(root, 'cfe'));
			assert.strictEqual(await target(), 'cfe/УчётДемо.Новое');
			await fs.mkdir(path.join(root, 'src', 'cfe'), { recursive: true });
			assert.strictEqual(await target(), 'cfg/УчётДемо.Новое');
			await fs.rmdir(path.join(root, 'cfe'));
			assert.strictEqual(await target(), 'src/cfe/УчётДемо.Новое');
			await copyProject('ssl31', 'src');
			assert.strictEqual(await target(), 'cfg/УчётДемо.Новое');
		});

		test('имя и ссылка не выводят проект расширения за границы рабочей области', async () => {
			const paths = await projectPaths(root);
			assert.strictEqual(await newExtensionDir(root, paths, '../../Выход', 'solution'), undefined);
			const outside = path.join(temp, 'outside');
			await fs.mkdir(outside);
			await fs.symlink(outside, path.join(root, 'cfe'), 'junction');
			assert.strictEqual(await newExtensionDir(root, paths, 'Новое', 'solution'), 'cfg/УчётДемо.Новое');
		});
	});

	test('в фикстурах нет пустых каталогов расширений', async () => {
		const designer = await projectPaths(DESIGNER_WORKSPACE);
		const edt = await projectPaths(EDT_WORKSPACE);
		assert.deepStrictEqual(await vacantExtensionEntries(DESIGNER_WORKSPACE, designer, extensionEntries(designer, 'all')), []);
		assert.deepStrictEqual(await vacantExtensionEntries(EDT_WORKSPACE, edt, extensionEntries(edt, 'all')), []);
	});

	test('пустой каталог становится расширением для выгрузки, занятый и уже известное нет', async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cfe-vacant-'));
		try {
			await fs.mkdir(path.join(root, 'src', 'cfe', 'Новое'), { recursive: true });
			await fs.mkdir(path.join(root, 'src', 'cfe', 'Занято'), { recursive: true });
			await fs.writeFile(path.join(root, 'src', 'cfe', 'Занято', 'readme.txt'), 'x');
			await fs.mkdir(path.join(root, 'src', 'cfe', 'Уже'), { recursive: true });

			const paths: ProjectPaths = {
				configuration: { name: 'Конф', dir: 'src/cf', format: 'designer' },
				extensions: [],
				testExtensions: [],
				processors: [],
				reports: [],
				testProcessors: [],
				extensionsContainer: 'src/cfe',
			};
			const existing = [{ folder: 'Уже', name: 'УжеЕсть', dir: 'src/cfe/Уже', format: 'designer' as const }];
			const vacant = await vacantExtensionEntries(root, paths, existing);
			assert.deepStrictEqual(vacant, [
				{ dir: 'src/cfe/Новое', folder: 'Новое', name: 'Новое', format: 'designer' },
			]);
			await fs.mkdir(path.join(root, 'tests', 'cfe', 'YAXUNIT'), { recursive: true });
			await fs.mkdir(path.join(root, 'tests', 'cfe', 'Тесты'), { recursive: true });
			assert.deepStrictEqual(
				await designerTestCatalogNames(root, paths),
				['Тесты', 'YAXUNIT']
			);
		} finally {
			await fs.rm(root, { recursive: true, force: true });
		}
	});

});
