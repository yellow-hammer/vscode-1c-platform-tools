import assert from 'node:assert/strict';
import { promises as fileSystem } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { agentIds, common, readCatalog, render } from '../../features/skills/catalog';
import { loadSource } from '../../features/skills/download';
import { addRules, parseRule, ruleIds } from '../../features/skills/rules';
import { apply, location, migrate, scanLegacy, status, verify } from '../../features/skills/store';

const fixture = path.resolve(__dirname, '../../../src/test/fixtures/scoped');
const version = 'a'.repeat(40);
const one = () => readCatalog(fixture, 'onescript', version);
const selected = ['onescript-tests'];
const cursor = '.cursor/rules/os-tests.mdc';
const claude = '.claude/rules/1cpt/os-tests.md';
const copilot = '.github/instructions/os-tests.instructions.md';

test('выбранный навык получает один текст правила, остальные клиенты сохраняют маски и ссылку', async () => {
	const catalog = await one();
	const files = render(catalog, selected, common, '', agentIds);
	const rule = (await fs.readFile(path.join(fixture, 'rules/os-tests.mdc'), 'utf8')).replaceAll('\r\n', '\n');
	const body = rule.split('---\n\n')[1];
	assert.ok(body);
	const glob = '"**/tests/**/*.os"';
	const headers = new Map([
		[cursor, 'globs: ' + glob + '\nalwaysApply: false'],
		[claude, 'paths: [' + glob + ']'],
		[copilot, 'applyTo: ' + glob],
		['.kiro/steering/os-tests.md', 'inclusion: fileMatch\nfileMatchPattern: ' + glob],
		['.windsurf/rules/os-tests.md', 'trigger: glob\nglobs: ' + glob]
	]);
	const legacy = new Map<string, Buffer>();
	addRules(legacy, catalog, selected, ['claude', 'copilot', 'cursor', 'kiro', 'windsurf'], true);
	for (const [file, header] of headers) {
		const prefix = '---\n' + header + '\n---\n\n';
		assert.equal(legacy.get(file)?.toString(), prefix + body, file);
		if (file === copilot) {
			assert.ok(!files.has(copilot));
			assert.equal(render(catalog, selected, common, '', ['copilot']).get(file)?.toString(), prefix + body);
		} else {
			const expected = file === claude ? body : 'Прочитай файл ' + claude + ' от корня проекта и примени правило.\n';
			assert.equal(files.get(file)?.toString(), prefix + expected, file);
		}
	}
	assert.deepEqual([...files.keys()].filter(f => !f.includes('/skills/')).sort(), [...headers.keys()].filter(f => f !== copilot).sort());
	for (const selection of [['onescript'], []]) {
		assert.ok([...render(catalog, selection, common, '', agentIds).keys()].every(f => f.includes('/skills/')));
	}
	for (const agent of ['codex', 'grok'] as const) {
		assert.ok([...render(catalog, selected, common, '', [agent]).keys()].every(f => f.includes('/skills/')));
	}
	assert.equal(render(catalog, selected, '.cursor/skills').get(cursor)?.toString(), rule);
	assert.ok(render(catalog, selected, '.claude/skills').has(claude));
	assert.deepEqual(render(catalog, selected, 'custom').get('rules/os-tests.mdc'), catalog.rules?.get('os-tests'));
});

test('смена агентов переносит текст и обновляет ссылки, порядок выбора не влияет на результат', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-routes-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const loc = location(root);
	const catalog = await one();
	const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
	const body = catalog.rules!.get('os-tests')!.toString().replaceAll('\r\n', '\n').split('---\n\n')[1];
	await apply(loc, catalog, selected, ['cursor', 'copilot', 'claude']);
	assert.ok((await read(claude)).endsWith(body));
	assert.ok((await read(cursor)).includes(claude));
	await assert.rejects(read(copilot), { code: 'ENOENT' });
	const before = await status(loc);
	await assert.rejects(apply(loc, { ...catalog, rules: new Map() }, selected, ['copilot']), /os-tests/);
	assert.deepEqual(await status(loc), before);
	assert.deepEqual(await verify(loc, 'onescript'), []);
	await apply(loc, catalog, selected, ['cursor', 'copilot']);
	await assert.rejects(read(claude), { code: 'ENOENT' });
	assert.equal(await read(copilot), '---\napplyTo: "**/tests/**/*.os"\n---\n\n' + body);
	assert.ok((await read(cursor)).includes(copilot));
	const files = (await status(loc)).sources.onescript!.files;
	await apply(loc, catalog, selected, ['copilot', 'cursor']);
	assert.deepEqual((await status(loc)).sources.onescript!.files, files);
	await apply(loc, catalog, selected, ['cursor']);
	await assert.rejects(read(copilot), { code: 'ENOENT' });
	assert.ok((await read(cursor)).endsWith(body));
	assert.deepEqual(await verify(loc, 'onescript'), []);
});

test('архив cc не поставляет настройки, плагины, правила, хуки и профили агентов', async t => {
	t.mock.method(globalThis, 'fetch', async () => new Response('archive'));
	const catalog = await loadSource('cc', version, '', async (_, target, include) => {
		const dir = 'cc-1c-skills-' + version + '/';
		for (const name of ['.claude/settings.json', '.claude/agents/a.md', 'hooks/hooks.json',
			'.claude-plugin/plugin.json', 'rules/os-tests.mdc', '.grok/hooks.json']) {
			assert.equal(include(dir + name), false);
		}
		await fs.cp(path.join(fixture, '../skills'), path.join(target, dir), { recursive: true });
	});
	const files = catalog.skills.get('erf-build')!;
	const text = files.get('SKILL.md')!.toString().replace('allowed-tools:', 'hooks:');
	files.set('SKILL.md', Buffer.from(text));
	const body = render(catalog, ['erf-build']).get(common + '/erf-build/SKILL.md')!.toString();
	assert.doesNotMatch(body, /^hooks:/m);
	assert.match(body, /^triggers: \[user\]$/m);
	assert.match(body, /^disable-model-invocation: true$/m);
});

test('смена агентов и удаление защищают локальные правки и оставляют чужие правила', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-rules-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const loc = location(root);
	const catalog = await one();
	const file = path.join(root, cursor);
	const other = path.join(root, '.cursor/rules/project.mdc');
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(other, 'моё');
	await apply(loc, catalog, selected, ['cursor', 'claude']);
	const bytes = await fs.readFile(file);
	await fs.writeFile(file, 'правка');
	await assert.rejects(apply(loc, catalog, selected, ['codex']), /Конфликт/);
	assert.deepEqual(await verify(loc, 'onescript'), [cursor]);
	await fs.access(path.join(root, claude));
	await fs.writeFile(file, bytes);
	await apply(loc, catalog, selected, ['codex']);
	assert.deepEqual(await verify(loc, 'onescript'), []);
	await assert.rejects(fs.access(file), { code: 'ENOENT' });
	await assert.rejects(fs.access(path.join(root, claude)), { code: 'ENOENT' });
	await apply(loc, catalog, []);
	assert.deepEqual((await status(loc)).sources, {});
	assert.equal(await fs.readFile(other, 'utf8'), 'моё');
});

test('конвертация данных устанавливает только правило выбранного навыка с его маской', async t => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-kd-'));
	t.after(() => fs.rm(dir, { recursive: true, force: true }));
	await fs.copyFile(path.join(fixture, 'LICENSE'), path.join(dir, 'LICENSE'));
	await fs.mkdir(path.join(dir, 'rules'));
	const cases = [
		['1c-kd2', 'kd2-exchange', '**/{ПравилаОбмена.xml,ExchangeRules.xml,ПравилаОбмена/Ext/Template.txt}'],
		['1c-kd3', 'kd3-manager', '**/{МенеджерОбмена*/Ext/Module.bsl,МенеджерОбмена*.bsl}'],
		['1c-exchange-registration', 'exchange-registration', '**/{RegistrationRules.xml,ПравилаРегистрации/Template.txt}']
	];
	for (const [name, id, mask] of cases) {
		const folder = path.join(dir, 'skills', name);
		await fs.mkdir(folder, { recursive: true });
		await fs.writeFile(path.join(folder, 'SKILL.md'), '---\nname: ' + name + '\ndescription: Обмен\n---\n\nТекст ' + name);
		await fs.writeFile(path.join(dir, 'rules', id + '.mdc'), '---\nglobs: "' + mask + '"\nalwaysApply: false\n---\n\nПроверка ' + id);
	}
	const catalog = await readCatalog(dir, 'conversion', version);
	for (const [name, id, mask] of cases) {
		assert.deepEqual(ruleIds('conversion', [name]), [id]);
		const files = render(catalog, [name], common, '', ['cursor', 'codex', 'claude']);
		assert.deepEqual([...files.keys()].filter(file => file.endsWith('.mdc')), ['.cursor/rules/' + id + '.mdc']);
		const rule = '.claude/rules/1cpt/' + id + '.md';
		const raw = files.get('.cursor/rules/' + id + '.mdc')!;
		assert.equal(parseRule(raw, id).glob, mask);
		assert.ok(raw.toString().includes(rule));
		assert.ok(files.get(rule)!.toString().includes('paths: ' + JSON.stringify([mask])));
		assert.ok(files.has(common + '/' + name + '/SKILL.md'));
	}
});

test('маска КД не разрешает обход путей, пустые варианты и произвольные файлы', () => {
	for (const mask of ['**/{a.xml,../b.xml}', '**/{a.xml,b.xml,}', '**/{a.xml,*}', '**/{a.xml,{b,c}.xml}',
		'**/{a.xml,**/*.xml}', '**/{a.xml,config.txt}', '**/{a.xml,README.md}', '**/*.xml']) {
		const raw = Buffer.from('---\nglobs: "' + mask + '"\nalwaysApply: false\n---\n\nПроверка');
		assert.throws(() => parseRule(raw, 'kd2-exchange'), /маску/);
	}
});

test('опасные заголовки правил не превращаются в глобальные правила или хуки', async t => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-headers-'));
	t.after(() => fs.rm(dir, { recursive: true, force: true }));
	await fs.cp(fixture, dir, { recursive: true });
	const file = path.join(dir, 'rules/os-tests.mdc');
	const text = await fs.readFile(file, 'utf8');
	for (const value of ['true', 'false\nhooks: {}', 'false\nglobs: "**"']) {
		await fs.writeFile(file, text.replace('alwaysApply: false', 'alwaysApply: ' + value));
		await assert.rejects(async () => render(await readCatalog(dir, 'onescript', version), selected), /правил/);
	}
	await fs.writeFile(file, text);
	const skill = path.join(dir, 'skills/onescript-tests/SKILL.md');
	await fs.writeFile(skill, (await fs.readFile(skill, 'utf8')).replace('name:', 'hooks: {}\nname:'));
	const result = render(await readCatalog(dir, 'onescript', version), selected);
	assert.doesNotMatch(result.get(common + '/onescript-tests/SKILL.md')!.toString(), /^hooks:/m);
});

test('перенос подтверждает конкретные файлы, замечает правки после просмотра и сохраняет резерв', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-move-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const loc = location(root);
	const catalog = await one();
	const file = path.join(root, cursor);
	const source = path.join(fixture, 'rules/os-tests.mdc');
	await fs.cp(path.join(fixture, 'skills/onescript-tests'), path.join(root, '.cursor/skills/onescript-tests'), { recursive: true });
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.copyFile(source, file);
	const approved = await scanLegacy(loc, catalog);
	assert.ok(approved[0].files[cursor]);
	await fs.writeFile(file, 'пользовательская правка');
	await assert.rejects(migrate(loc, catalog, approved, ['cursor']), /Состав изменился/);
	assert.equal(await fs.readFile(file, 'utf8'), 'пользовательская правка');
	await fs.copyFile(source, file);
	const backup = await migrate(loc, catalog, approved, ['cursor']);
	assert.deepEqual(await fs.readFile(path.join(root, backup, cursor)), await fs.readFile(source));
	assert.deepEqual(await verify(loc, 'onescript'), []);
});

test('прежнее явное размещение Kiro получает правила и сохраняет адрес реестра', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-kiro-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const catalog = await one();
	const old = { root: path.join(root, '.kiro'), base: 'skills' };
	const loc = location(root, 'kiro');
	await apply(old, catalog, selected);
	assert.deepEqual((await status(loc)).sources.onescript?.names, selected);
	await apply(loc, catalog, selected);
	assert.deepEqual(await verify(loc, 'onescript'), []);
	const file = path.join(root, '.kiro/steering/os-tests.md');
	assert.match(await fs.readFile(file, 'utf8'), /inclusion: fileMatch/);
	await assert.rejects(apply(loc, { ...catalog, rules: new Map() }, selected), /os-tests/);
	assert.deepEqual(await verify(loc, 'onescript'), []);
	await apply(loc, catalog, []);
	await assert.rejects(fs.access(file), { code: 'ENOENT' });
});

test('после сбоя переноса сохраняется резерв и не остаётся глобального правила Claude', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-resume-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const loc = location(root);
	const catalog = await one();
	const flat = '.claude/rules/os-tests.md';
	const original = (await fs.readFile(path.join(fixture, 'rules/os-tests.mdc'), 'utf8'))
		.replaceAll('\r\n', '\n').replace('globs:', 'paths:').replace('alwaysApply: false\n', '');
	await fs.cp(path.join(fixture, 'skills/onescript-tests'), path.join(root, '.claude/skills/onescript-tests'), { recursive: true });
	await fs.mkdir(path.join(root, '.claude/rules'), { recursive: true });
	await fs.writeFile(path.join(root, flat), original);
	const approved = await scanLegacy(loc, catalog);
	assert.ok(approved[0].files[flat]);
	const unlink = fs.unlink;
	const fault = t.mock.method(fileSystem, 'unlink', async (file: Parameters<typeof fs.unlink>[0]) => {
		if (file === path.join(root, flat)) {
			throw new Error('Обрыв переноса');
		}
		return unlink(file);
	});
	await assert.rejects(migrate(loc, catalog, approved, ['claude']), /Обрыв переноса/);
	fault.mock.restore();
	const pending = (await status(loc)).pending!;
	const saved = path.join(root, pending.transfer!.backup, flat);
	assert.equal(await fs.readFile(saved, 'utf8'), original);
	await fs.writeFile(saved, 'подмена');
	await assert.rejects(apply(loc, catalog, selected), /Резервная копия/);
	await fs.writeFile(saved, original);
	await fs.writeFile(path.join(root, flat), 'правка');
	await assert.rejects(apply(loc, catalog, selected), /Конфликт/);
	assert.equal(await fs.readFile(path.join(root, flat), 'utf8'), 'правка');
	await fs.writeFile(path.join(root, flat), original);
	await apply(loc, catalog, selected);
	assert.equal((await status(loc)).pending, undefined);
	await assert.rejects(fs.access(path.join(root, flat)), { code: 'ENOENT' });
	await fs.access(path.join(root, claude));
	assert.equal(await fs.readFile(saved, 'utf8'), original);
});

test('соседние папки не присваивают общее правило, даже если файл удалён', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-plain-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const catalog = await one();
	const a = location(root, 'A');
	const b = location(root, 'B');
	const rule = path.join(root, 'rules/os-tests.mdc');
	await apply(a, catalog, selected);
	assert.deepEqual(await fs.readFile(rule), catalog.rules?.get('os-tests'));
	await fs.unlink(rule);
	await assert.rejects(apply(b, catalog, selected), /Конфликт/);
	await assert.rejects(fs.access(path.join(root, 'B')), { code: 'ENOENT' });
	await apply(a, catalog, selected);
	await fs.writeFile(rule, 'личное правило');
	await assert.rejects(apply(a, catalog, []), /Конфликт/);
	assert.equal(await fs.readFile(rule, 'utf8'), 'личное правило');
	await fs.writeFile(rule, catalog.rules!.get('os-tests')!);
	await apply(a, catalog, []);
	await apply(b, catalog, selected);
	assert.deepEqual(await verify(b, 'onescript'), []);
});

test('вложенные назначения используют правила клиента и учитывают общий реестр', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-nested-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const catalog = await one();
	for (const [base, rule] of [['.cursor/skills', cursor], ['.claude/skills', claude],
		['.github/skills', copilot], ['.github/copilot/skills', copilot]]) {
		const target = location(root, base + '/team');
		await apply(target, catalog, selected);
		await fs.access(path.join(root, base, 'team/onescript-tests/SKILL.md'));
		assert.deepEqual(await fs.readFile(path.join(root, rule)), render(catalog, selected, base).get(rule));
		await fs.unlink(path.join(root, rule));
		await assert.rejects(apply(location(root), catalog, selected), /Конфликт/);
		await apply(target, catalog, []);
	}
});

test('явный путь .agents/skills не включает других клиентов, прерванная запись защищена в обоих направлениях', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-path-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const catalog = await one();
	const direct = location(root, common);
	const shared = location(root, 'agents');
	for (const [first, other] of [[direct, shared], [shared, direct]]) {
		const fault = t.mock.method(fileSystem, 'link', async () => { throw new Error('Обрыв'); });
		await assert.rejects(apply(first, catalog, selected), /Обрыв/);
		fault.mock.restore();
		assert.ok((await status(first)).pending);
		await assert.rejects(apply(other, catalog, selected), /Конфликт/);
		assert.equal((await status(other)).pending, undefined);
		await apply(first, catalog, selected);
		const files = (await status(first)).sources.onescript!.files;
		assert.equal(Object.hasOwn(files, cursor), first === shared);
		assert.equal(Object.hasOwn(files, claude), first === shared);
		assert.equal(Object.hasOwn(files, 'rules/os-tests.mdc'), first === direct);
		assert.deepEqual(await scanLegacy(shared, catalog), []);
		await apply(first, catalog, []);
	}
});

test('навык под управлением Skills CLI не присваивается при переносе и удалении', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-lock-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const loc = location(root);
	const catalog = await one();
	const folder = path.join(root, common, selected[0]);
	await fs.cp(path.join(fixture, 'skills', selected[0]), folder, { recursive: true });
	const before = await scanLegacy(loc, catalog);
	assert.equal(before.length, 1);
	const lock = path.join(root, 'skills-lock.json');
	const raw = JSON.stringify({ version: 2, skills: { [selected[0]]: { source: 'yellow-hammer/skills-onescript' } } });
	await fs.writeFile(lock, raw);
	assert.deepEqual(await scanLegacy(loc, catalog), []);
	await assert.rejects(migrate(loc, catalog, before, ['codex']), /Состав изменился|Skills CLI/);
	await assert.rejects(apply(loc, catalog, selected, ['claude']), /Skills CLI/);
	assert.equal(await fs.readFile(lock, 'utf8'), raw);
	await fs.access(path.join(folder, 'SKILL.md'));
	await assert.rejects(fs.access(path.join(root, '.1cpt')), { code: 'ENOENT' });
	await fs.unlink(lock);
	await migrate(loc, catalog, before, ['codex']);
	await fs.writeFile(lock, raw);
	await assert.rejects(apply(loc, catalog, []), /Skills CLI/);
	assert.deepEqual(await verify(loc, 'onescript'), []);
});

test('один клиент не получает два управляемых экземпляра одного навыка', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-owner-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const catalog = await readCatalog(fixture, 'onescript', version);
	const shared = location(root);
	const direct = location(root, 'cursor');
	for (const [first, other] of [[shared, direct], [direct, shared]]) {
		await apply(first, catalog, ['onescript'], ['cursor']);
		await assert.rejects(apply(other, catalog, ['onescript'], ['cursor']), /Конфликт/);
		assert.deepEqual(await verify(first, 'onescript'), []);
		await apply(first, catalog, []);
	}
});

test('пропажа правила из архива не удаляет его из прежней установки', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-missing-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const catalog = await one();
	const loc = location(root);
	await apply(loc, catalog, selected, ['cursor']);
	const before = await status(loc);
	const missing = { ...catalog, version: 'b'.repeat(40), rules: new Map() };
	await assert.rejects(apply(loc, missing, selected), /os-tests/);
	assert.deepEqual(await status(loc), before);
	assert.deepEqual(await verify(loc, 'onescript'), []);
	await apply(loc, missing, []);
	await assert.rejects(fs.access(path.join(root, cursor)), { code: 'ENOENT' });
});
