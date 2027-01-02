import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { SourceChanges, updateSources, type UpdateSource } from '../../features/tools/sourceChanges';
import { resolveProjectLayout } from '../../shared/projectLayout';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('Незагруженные изменения исходников', () => {
	let root: string;
	let cf: UpdateSource;
	let cfe: UpdateSource;
	const open = (source: UpdateSource, database = '/F./build/ib') =>
		SourceChanges.open(source, path.join(root, 'snapshots'), database, path.join(root, 'build'));

	setup(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-changes-'));
		await fs.cp(fixturePath('projectLayout', 'designer', 'src'), path.join(root, 'src'), { recursive: true });
		const sources = updateSources(await resolveProjectLayout(root));
		cf = sources.find(item => item.kind === 'cf')!;
		cfe = sources.find(item => item.kind === 'cfe')!;
		assert.ok(cf && cfe);
	});

	teardown(async () => {
		await fs.rm(root, { force: true, recursive: true });
	});

	test('правка без Git, возврат к исходному содержимому и служебный индекс платформы', async () => {
		const state = await open(cf);
		const file = path.join(cf.dir, 'Configuration.xml');
		const original = await fs.readFile(file);
		await fs.appendFile(file, '\n');
		await state.refresh(file);
		assert.deepEqual([...state.changed], ['Configuration.xml']);
		await fs.writeFile(file, original);
		await state.refresh(file);
		assert.equal(state.changed.size, 0);
		assert.equal(state.relative(path.join(cf.dir, 'ConfigDumpInfo.xml')), undefined);
		assert.equal(state.relative(path.join(cf.dir, 'lastUploadedCommit.txt')), undefined);
		assert.equal(state.relative(path.join(cf.dir, 'build', 'ib', '1Cv8.1CD')), undefined);
		assert.equal(state.relative(path.join(cfe.dir, 'Configuration.xml')), undefined);
	});

	test('успех конфигурации не сбрасывает расширение, неудачу и правки во время загрузки', async () => {
		const main = await open(cf);
		const extension = await open(cfe);
		for (const item of [main, extension]) {
			const file = path.join(item.source.dir, 'Configuration.xml');
			await fs.appendFile(file, '\n');
			await item.refresh(file);
		}
		const finish = main.capture();
		const name = path.join('Catalogs', 'Валюты.xml');
		await fs.unlink(path.join(cf.dir, name));
		await main.refresh(path.join(cf.dir, name));
		await finish();
		assert.deepEqual([...main.changed], [name]);
		assert.deepEqual([...(await open(cf)).changed], [name]);
		assert.deepEqual([...(await open(cfe)).changed], ['Configuration.xml']);
	});

	test('для инкремента нужна успешная предыдущая загрузка компонента', async () => {
		const state = await open(cfe);
		assert.ok(!state.source.increment);
		const success = state.capture();
		await success();
		assert.ok(state.source.increment);
		state.capture();
		assert.ok(!state.source.increment);
	});

	test('повторное открытие и смена базы не смешивают снимки', async () => {
		const old = await open(cf);
		const file = path.join(cf.dir, 'Configuration.xml');
		await fs.appendFile(file, '\n');
		await old.refresh(file);
		assert.equal((await open(cf, '/F./другая')).changed.size, 0);
		assert.equal((await open(cf)).changed.size, 1);
		const finish = old.capture();
		await finish();
		assert.equal((await open(cf)).changed.size, 0);
	});

	test('удаление каталога учитывает его файлы, восстановление возвращает исходное состояние', async () => {
		const state = await open(cf);
		const dir = path.join(cf.dir, 'Catalogs');
		const moved = path.join(root, 'removed');
		await fs.rename(dir, moved);
		await state.refresh(dir);
		assert.deepEqual([...state.changed], [path.join('Catalogs', 'Валюты.xml')]);
		await fs.rename(moved, dir);
		await state.refresh(dir);
		assert.equal(state.changed.size, 0);
	});

	test('обработка и отчёт в одном проекте 1C:EDT обновляются независимо', async () => {
		const source = path.join(root, 'dp');
		await fs.cp(fixturePath('projectLayout', 'edt-workspace', 'dp'), source, { recursive: true });
		const targets = updateSources(await resolveProjectLayout(source));
		const epf = await open(targets.find(item => item.kind === 'processor')!);
		const erf = await open(targets.find(item => item.kind === 'report')!);
		const module = path.join(epf.source.dir, 'ObjectModule.bsl');
		await fs.appendFile(module, '\n');
		await epf.refresh(module);
		await erf.refresh(module);
		assert.deepEqual([...epf.changed], ['ObjectModule.bsl']);
		assert.equal(erf.changed.size, 0);
	});
});
