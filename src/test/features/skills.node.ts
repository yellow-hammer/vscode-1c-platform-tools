import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fileSystem } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { checkPath, common, readCatalog, render, installationNames } from '../../features/skills/catalog';
import { latest, loadSource } from '../../features/skills/download';
import { apply, location, migrate, scanLegacy, status, verify } from '../../features/skills/store';

const extension = path.resolve(__dirname, '../../..');
const fixture = path.join(extension, 'src/test/fixtures/skills');
const skill = common + '/demo/SKILL.md';
const plugin = '.claude/skills/1cpt-onescript/.claude-plugin/plugin.json';
const claudeSkill = '.claude/skills/demo/SKILL.md';
const one = () => readCatalog(fixture, 'onescript', 'a'.repeat(40));

describe('менеджер навыков', () => {
	let root: string;
	const fixtureFile = (rel: string) => path.join(root, rel);
	const read = (rel: string) => fs.readFile(fixtureFile(rel), 'utf8');
	const loc = () => location(root);
	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-навыки '));
	});
	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	test('выбор нескольких агентов сохраняется при обновлении, личные инструкции остаются на месте', async () => {
		const catalog = await one();
		for (const file of ['AGENTS.md', 'CLAUDE.md']) {
			await fs.writeFile(fixtureFile(file), 'мой текст');
		}
		await apply(loc(), catalog, ['demo'], ['kiro', 'windsurf']);
		await apply(loc(), catalog, ['demo']);
		assert.deepEqual((await status(loc())).sources.onescript?.agents, ['kiro', 'windsurf']);
		assert.ok((await read('.kiro/skills/demo/SKILL.md')).includes(skill));
		assert.doesNotMatch(await read('.kiro/skills/demo/SKILL.md'), /Выполнение/);
		await assert.rejects(read('.kiro/skills/demo/notes.md'), { code: 'ENOENT' });
		await fs.access(fixtureFile(common + '/demo/notes.md'));
		for (const folder of ['.claude', '.cursor', '.github', '.windsurf', '.kiro/steering', '.agents/rules']) {
			await assert.rejects(fs.access(fixtureFile(folder)), { code: 'ENOENT' });
		}
		const canonical = await read(skill);
		await apply(loc(), catalog, ['demo'], ['codex']);
		assert.equal(await read(skill), canonical);
		assert.doesNotMatch(canonical, /rules|\.mdc/);
		await assert.rejects(read('.kiro/skills/demo/SKILL.md'));
		await assert.rejects(read('.kiro/skills/demo/notes.md'));
		await apply(loc(), catalog, ['demo'], ['claude', 'copilot']);
		assert.match(await read(claudeSkill), /Выполнение/);
		await assert.rejects(read(skill), { code: 'ENOENT' });
		assert.equal(await read(claudeSkill), canonical);
		await fs.writeFile(fixtureFile(claudeSkill), 'моё');
		await assert.rejects(apply(loc(), catalog, ['demo'], ['cursor']), /Конфликт/);
		assert.equal(await read(claudeSkill), 'моё');
		for (const file of ['AGENTS.md', 'CLAUDE.md']) {
			assert.equal(await read(file), 'мой текст');
		}
	});

	test('продолжение сохраняет выбор агентов и отклоняет подмену в реестре', async () => {
		const catalog = await one();
		await apply(loc(), catalog, ['demo'], ['cursor']);
		const current = (await status(loc())).sources.onescript!;
		const pending = { source: catalog.source, ...current };
		await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify({ schema: 1, sources: {}, pending }));
		await fs.unlink(fixtureFile(skill));
		await assert.rejects(apply(loc(), catalog, ['demo'], ['claude']), /установку/);
		await apply(loc(), catalog, ['demo']);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
		await assert.rejects(read(claudeSkill));
		const state = await status(loc());
		for (const agents of [[], ['kiro', 'kiro'], ['other'], 'cursor', ['claude'], ['cursor', 'claude']]) {
			Object.assign(state.sources.onescript!, { agents });
			await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify(state));
			await assert.rejects(status(loc()), /реестр/);
		}
	});

	test('перенос пропускает установленные явно навыки, включая прерванную запись', async () => {
		const catalog = await readCatalog(extension, '1cpt', '1.0.1');
		const explicit = location(root, 'cursor');
		const name = '1c-platform-tools-debug';
		await apply(explicit, catalog, [name]);
		assert.deepEqual(await scanLegacy(loc(), catalog), []);
		const entry = (await status(explicit)).sources['1cpt']!;
		const [record] = await fs.readdir(fixtureFile('.1cpt'));
		const pending = { source: catalog.source, ...entry };
		await fs.writeFile(fixtureFile('.1cpt/' + record), JSON.stringify({ schema: 1, sources: {}, pending }));
		assert.deepEqual(await scanLegacy(loc(), catalog), []);
		await apply(explicit, catalog, [name]);
		assert.deepEqual(await verify(explicit, '1cpt'), []);
	});

	test('общая установка и перенос не присваивают навыки другого реестра', async () => {
		const catalog = await one();
		const explicit = location(root, 'cursor');
		await apply(explicit, catalog, ['demo']);
		await fs.cp(path.join(fixture, 'skills/demo'), fixtureFile('.codex/skills/demo'), { recursive: true });
		const candidates = await scanLegacy(loc(), catalog);
		assert.deepEqual(candidates.map(item => item.path), ['.codex/skills/demo']);
		await assert.rejects(migrate(loc(), catalog, candidates, ['codex']), /Конфликт/);
		await fs.access(fixtureFile('.codex/skills/demo/SKILL.md'));
		assert.deepEqual(await verify(explicit, 'onescript'), []);
		await fs.unlink(fixtureFile('.cursor/skills/demo/SKILL.md'));
		await assert.rejects(apply(loc(), catalog, ['demo'], ['cursor']), /Конфликт/);
		assert.equal((await status(loc())).sources.onescript, undefined);
		assert.deepEqual(await verify(explicit, 'onescript'), ['.cursor/skills/demo/SKILL.md']);
		await apply(explicit, catalog, ['demo']);
		assert.deepEqual(await verify(explicit, 'onescript'), []);
		await apply(explicit, catalog, []);
		await migrate(loc(), catalog, candidates, ['codex']);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
	});

	test('явная папка Kiro и общая установка не заменяют файлы друг друга', async () => {
		const catalog = await one();
		const target = location(root, '.kiro/skills');
		const file = '.kiro/skills/demo/SKILL.md';
		await apply(target, catalog, ['demo']);
		assert.deepEqual(await scanLegacy(loc(), catalog), []);
		await fs.unlink(fixtureFile(file));
		await assert.rejects(apply(loc(), catalog, ['demo'], ['kiro']), /Конфликт/);
		await apply(target, catalog, []);
		await apply(loc(), catalog, ['demo'], ['kiro']);
		await fs.unlink(fixtureFile(file));
		await assert.rejects(apply(target, catalog, ['demo']), /Конфликт/);
		await apply(loc(), catalog, ['demo']);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
	});

	test('при переносе, обновлении и удалении навыка правила проекта остаются на месте', async () => {
		const catalog = await one();
		const rule = '.cursor/rules/os-style.mdc';
		await fs.mkdir(fixtureFile('.cursor/rules'), { recursive: true });
		await fs.writeFile(fixtureFile(rule), 'моё правило');
		await fs.cp(path.join(fixture, 'skills/demo'), fixtureFile('.codex/skills/demo'), { recursive: true });
		await migrate(loc(), catalog, await scanLegacy(loc(), catalog), ['cursor']);
		await apply(loc(), catalog, ['demo']);
		await apply(loc(), catalog, []);
		assert.equal(await read(rule), 'моё правило');
	});

	test('общий навык и справка лежат в одном месте, Claude импортирует его без симлинка', async () => {
		const catalog = await one();
		await apply(loc(), catalog, ['demo']);
		const manifest = JSON.parse(await read(plugin));
		assert.deepEqual(Object.keys(manifest), ['name', 'commands']);
		assert.equal(manifest.name, '1cpt-onescript');
		assert.deepEqual(Object.keys(manifest.commands), ['demo']);
		const entry = manifest.commands.demo.content;
		assert.ok(entry.includes('@"${CLAUDE_PLUGIN_ROOT}/../../../.agents/skills/demo/SKILL.md"'));
		assert.ok(entry.includes('Ресурсы этого навыка лежат в каталоге ${CLAUDE_PLUGIN_ROOT}/../../../.agents/skills/demo/'));
		assert.doesNotMatch(entry, /Выполнение|notes\.md/);
		assert.match(await read(skill), /notes\.md/);
		assert.match(await read(skill), /^description: ".+#Использовать.+"$/m);
		assert.deepEqual((await fs.readdir(fixtureFile(common + '/demo'))).sort(), ['LICENSE', 'SKILL.md', 'notes.md']);
		assert.deepEqual(await fs.readdir(fixtureFile('.claude/skills')), ['1cpt-onescript']);
		await assert.rejects(read(claudeSkill), { code: 'ENOENT' });
		assert.deepEqual((await fs.readdir(root)).sort(), ['.1cpt', '.agents', '.claude']);
		const first = await read('.1cpt/skills.json');
		await apply(loc(), catalog, ['demo']);
		assert.equal(await read('.1cpt/skills.json'), first);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
		assert.equal((await fs.lstat(fixtureFile(plugin))).isSymbolicLink(), false);
	});

	test('старый импорт можно дозаписать, затем заменить манифестом без потери личных правок', async () => {
		const catalog = await one();
		const names = ['demo'];
		const files = render(catalog, names, common, '', undefined, 'shared');
		const hashes = Object.fromEntries([...files].map(([file, bytes]) => [file, createHash('sha256').update(bytes).digest('hex')]));
		const pending = { source: catalog.source, version: catalog.version, names, layout: 'shared', files: hashes };
		await fs.mkdir(fixtureFile('.1cpt'));
		await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify({ schema: 1, sources: {}, pending }));
		await apply(loc(), catalog, names);
		const old = await read(claudeSkill);
		assert.ok(old.includes('${CLAUDE_SKILL_DIR}'));
		await fs.writeFile(fixtureFile(claudeSkill), 'моё');
		await assert.rejects(apply(loc(), catalog, names), /Конфликт/);
		assert.equal(await read(claudeSkill), 'моё');
		await assert.rejects(read(plugin));
		await fs.writeFile(fixtureFile(claudeSkill), old);
		await apply(loc(), catalog, names);
		await assert.rejects(read(claudeSkill), { code: 'ENOENT' });
		assert.match(await read(plugin), /CLAUDE_PLUGIN_ROOT/);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
		await apply(loc(), catalog, names, ['cursor', 'codex']);
		await assert.rejects(read(plugin), { code: 'ENOENT' });
		assert.match(await read(skill), /Выполнение/);
	});

	test('Cursor не получает одноимённый чужой навык из .claude или .cursor', async () => {
		const catalog = await one();
		for (const file of [claudeSkill, '.cursor/skills/demo/SKILL.md']) {
			await fs.mkdir(path.dirname(fixtureFile(file)), { recursive: true });
			await fs.writeFile(fixtureFile(file), 'личный');
			await assert.rejects(apply(loc(), catalog, ['demo'], ['cursor']), /Конфликт/);
			await assert.rejects(apply(loc(), catalog, ['demo'], ['cursor', 'claude']), /Конфликт/);
			assert.equal(await read(file), 'личный');
			await assert.rejects(read(skill));
			await fs.unlink(fixtureFile(file));
		}
		await apply(loc(), catalog, ['demo'], ['cursor']);
		await fs.writeFile(fixtureFile(claudeSkill), 'личный');
		assert.deepEqual(await verify(loc(), 'onescript'), [claudeSkill]);
		await apply(loc(), catalog, []);
		assert.equal(await read(claudeSkill), 'личный');
	});

	test('чужие компоненты плагина не подключаются вместе с набором', async () => {
		const hooks = fixtureFile('.claude/skills/1cpt-onescript/hooks/hooks.json');
		await fs.mkdir(path.dirname(hooks), { recursive: true });
		await fs.writeFile(hooks, '{}');
		await assert.rejects(apply(loc(), await one(), ['demo']), /Конфликт/);
		await assert.rejects(read(plugin));
		await assert.rejects(read(skill));
		assert.equal(await fs.readFile(hooks, 'utf8'), '{}');
	});

	test('обрыв прежней установки позволяет продолжить запись и затем убрать только неизменённые копии', async () => {
		const catalog = await one();
		const agents = ['claude', 'copilot'] as const;
		const files = render(catalog, ['demo'], common, '', [...agents], 'copies');
		const hashes = Object.fromEntries([...files].map(([file, bytes]) => [file, createHash('sha256').update(bytes).digest('hex')]));
		const pending = { source: catalog.source, version: catalog.version, agents, names: ['demo'], files: hashes };
		await fs.mkdir(fixtureFile('.1cpt'));
		await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify({ schema: 1, sources: {}, pending }));
		await fs.mkdir(fixtureFile(common + '/demo'), { recursive: true });
		await fs.writeFile(fixtureFile(skill), files.get(skill)!);
		await apply(loc(), catalog, ['demo']);
		assert.equal(await read(skill), await read(claudeSkill));
		const notes = common + '/demo/notes.md';
		await fs.writeFile(fixtureFile(notes), 'моя правка');
		await assert.rejects(apply(loc(), catalog, ['demo']), /Конфликт/);
		assert.equal(await read(notes), 'моя правка');
		await fs.writeFile(fixtureFile(notes), files.get(notes)!);
		await apply(loc(), catalog, ['demo']);
		await assert.rejects(read(notes), { code: 'ENOENT' });
		await assert.rejects(read(skill), { code: 'ENOENT' });
		assert.match(await read(claudeSkill), /Выполнение/);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
	});

	test('отдельная команда не дублирует навык из общего или вложенного каталога', async () => {
		const catalog = await one();
		for (const [a, b] of [['agents', 'copilot'], [common, '.github/skills/team'], ['grok', 'claude'],
			['agents', common + '/team'], ['agents', '.grok/skills/team'], ['agents', '.kiro/skills/team']]) {
			for (const [first, second] of [[a, b], [b, a]]) {
				const target = location(root, first);
				await apply(target, catalog, ['demo'], ['codex']);
				await assert.rejects(apply(location(root, second), catalog, ['demo'], ['codex']), /Конфликт/);
				assert.deepEqual(await verify(target, 'onescript'), []);
				await apply(target, catalog, []);
			}
		}
	});

	test('реестр импорта не даёт прав на чужие файлы в папке Claude', async () => {
		const catalog = await one();
		await apply(loc(), catalog, ['demo']);
		const state = await status(loc());
		for (const file of ['notes.md', 'sub/SKILL.md']) {
			const rel = '.claude/skills/demo/' + file;
			await fs.mkdir(path.dirname(fixtureFile(rel)), { recursive: true });
			await fs.writeFile(fixtureFile(rel), 'моё');
			const changed = structuredClone(state);
			changed.sources.onescript!.files[rel] = createHash('sha256').update('моё').digest('hex');
			await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify(changed));
			await assert.rejects(apply(loc(), catalog, []), /реестр/);
			assert.equal(await read(rel), 'моё');
		}
	});

	test('обновление, несколько наборов, удаление и повторная установка', async () => {
		const catalog = await one();
		const local = await readCatalog(extension, '1cpt', '1.0.1');
		await apply(loc(), catalog, ['demo']);
		await apply(loc(), local, ['1c-platform-tools-debug']);
		catalog.version = 'b'.repeat(40);
		catalog.skills.get('demo')!.set('notes.md', Buffer.from('Версия 2'));
		await apply(loc(), catalog, ['demo']);
		assert.equal(await read(common + '/demo/notes.md'), 'Версия 2');
		assert.equal((await status(loc())).sources.onescript?.version, catalog.version);
		await fs.writeFile(fixtureFile(common + '/demo/мой файл'), 'данные');
		await apply(loc(), catalog, []);
		assert.equal(await read(common + '/demo/мой файл'), 'данные');
		await assert.rejects(read(skill));
		await assert.rejects(read(claudeSkill));
		await assert.rejects(read(plugin));
		await fs.access(fixtureFile('.claude/skills/1cpt/.claude-plugin/plugin.json'));
		await assert.rejects(read('.agents/rules/os-style.md'));
		assert.deepEqual((await status(loc())).sources['1cpt']?.names, ['1c-platform-tools-debug']);
		await apply(loc(), catalog, ['demo']);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
	});

	test('не перезаписывает одноимённый файл и правки в управляемом файле', async () => {
		const catalog = await one();
		await fs.mkdir(path.dirname(fixtureFile(claudeSkill)), { recursive: true });
		await fs.writeFile(fixtureFile(claudeSkill), 'другой поставщик');
		await assert.rejects(apply(loc(), catalog, ['demo']), /Конфликт/);
		await assert.rejects(read(skill));
		assert.equal(await read(claudeSkill), 'другой поставщик');
		await fs.unlink(fixtureFile(claudeSkill));
		await apply(loc(), catalog, ['demo']);
		await fs.writeFile(fixtureFile(skill), 'правки');
		for (const selection of [[], ['demo']]) {
			await assert.rejects(apply(loc(), catalog, selection), /Конфликт/);
			assert.equal(await read(skill), 'правки');
		}
		assert.deepEqual(await verify(loc(), 'onescript'), [skill]);
	});

	test('прерванная установка возобновляется, недостающий навык восстанавливается', async () => {
		const catalog = await one();
		await apply(loc(), catalog, ['demo']);
		const current = (await status(loc())).sources.onescript!;
		const pending = { source: catalog.source, ...current };
		await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify({ schema: 1, sources: {}, pending }));
		await fs.unlink(fixtureFile(plugin));
		await apply(loc(), catalog, ['demo']);
		assert.equal((await status(loc())).pending, undefined);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
		await fs.unlink(fixtureFile(skill));
		assert.deepEqual(await verify(loc(), 'onescript'), [skill]);
		await apply(loc(), catalog, ['demo']);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
	});

	test('обрыв публикации нового файла не блокирует продолжение установки', async t => {
		const catalog = await one();
		const interruptedFile = fixtureFile(skill);
		const copyFile = fs.copyFile;
		const link = fs.link;
		const copy = t.mock.method(fileSystem, 'copyFile', async (...[from, to, mode]: Parameters<typeof fs.copyFile>) => {
			if (to === interruptedFile) {
				const bytes = await fs.readFile(from);
				await fs.writeFile(to, bytes.subarray(0, 10), { flag: 'wx' });
				throw new Error('Обрыв публикации');
			}
			return copyFile(from, to, mode);
		});
		const atomic = t.mock.method(fileSystem, 'link', async (...[from, to]: Parameters<typeof fs.link>) => {
			if (to === interruptedFile) {
				throw new Error('Обрыв публикации');
			}
			return link(from, to);
		});
		await assert.rejects(apply(loc(), catalog, ['demo']), /Обрыв публикации/);
		assert.ok((await status(loc())).pending);
		copy.mock.restore();
		atomic.mock.restore();
		await apply(loc(), catalog, ['demo']);
		assert.equal((await status(loc())).pending, undefined);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
	});

	test('повреждённый реестр и выход за пределы проекта блокируют запись', async () => {
		const catalog = await one();
		await apply(loc(), catalog, ['demo']);
		const state = await status(loc());
		state.sources.onescript!.files['../secret'] = '1'.repeat(64);
		await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify(state));
		await assert.rejects(apply(loc(), catalog, []));
		await fs.writeFile(fixtureFile('.1cpt/skills.json'), '{');
		await assert.rejects(apply(loc(), catalog, ['demo']));
		assert.match(await read(skill), /Выполнение/);
		for (const bad of ['../x', 'C:/x', 'x/../y', 'x\\y', '.git/HEAD', 'nul.txt', 'x./y']) {
			assert.throws(() => checkPath(bad));
		}
	});

	test('миграция сверяет содержимое, сохраняет резерв и не трогает чужой каталог', async () => {
		const catalog = await one();
		for (const folder of ['.cursor/skills/demo', '.github/skills/renamed', '.claude/skills/demo', '.agents/skills/demo', '.codex/skills/demo']) {
			await fs.cp(path.join(fixture, 'skills/demo'), fixtureFile(folder), { recursive: true });
		}
		await fs.writeFile(fixtureFile('.codex/skills/demo/notes.md'), 'новое');
		await fs.writeFile(fixtureFile('.cursor/skills/demo/private.txt'), 'моё');
		const found = await scanLegacy(loc(), catalog);
		assert.equal(found.length, 5);
		await assert.rejects(migrate(loc(), catalog, found));
		const matches = found.filter(x => Object.keys(x.files).length);
		assert.equal(matches.length, 4);
		const backup = await migrate(loc(), catalog, matches);
		assert.match(await read(backup + '/' + claudeSkill), /Выполнение/);
		assert.equal(await read('.cursor/skills/demo/private.txt'), 'моё');
		assert.equal(await read('.codex/skills/demo/notes.md'), 'новое');
		assert.deepEqual((await scanLegacy(loc(), catalog)).map(x => x.path), ['.codex/skills/demo']);
		assert.deepEqual(await verify(loc(), 'onescript'), []);
	});

	test('при конфликте миграции оригиналы остаются в старых папках', async () => {
		const catalog = await one();
		await fs.cp(path.join(fixture, 'skills/demo'), fixtureFile('.cursor/skills/demo'), { recursive: true });
		await fs.mkdir(fixtureFile(common + '/demo'), { recursive: true });
		await fs.writeFile(fixtureFile(common + '/demo/notes.md'), 'моя заметка');
		await assert.rejects(migrate(loc(), catalog, await scanLegacy(loc(), catalog)), /Конфликт/);
		assert.match(await read('.cursor/skills/demo/SKILL.md'), /Выполнение/);
	});

	test('миграция блокирует другую установку до завершения резервного копирования', async t => {
		const catalog = await readCatalog(extension, '1cpt', '1.0.1');
		const name = '1c-platform-tools-debug';
		await fs.cp(path.join(extension, 'resources/skills', name), fixtureFile('.cursor/skills/' + name), { recursive: true });
		const approved = await scanLegacy(loc(), catalog);
		const writeFile = fs.writeFile;
		let checked = false;
		t.mock.method(fileSystem, 'writeFile', async (...[file, data, options]: Parameters<typeof fs.writeFile>) => {
			if (!checked && String(file).includes(path.join('.1cpt', 'backup-'))) {
				checked = true;
				await assert.rejects(apply(loc(), catalog, ['1c-platform-tools-test']), /Дождитесь завершения установки/);
			}
			return writeFile(file, data, options);
		});
		await migrate(loc(), catalog, approved);
		assert.equal(checked, true);
		assert.deepEqual((await status(loc())).sources['1cpt']?.names, [name]);
		assert.deepEqual(await verify(loc(), '1cpt'), []);
	});

	test('port-agents отклоняет неполный набор, дубли и сборку для другой среды', async () => {
		await fs.cp(fixture, root, { recursive: true });
		await fs.rename(fixtureFile('.claude'), fixtureFile('.agents'));
		const manifest = fixtureFile(common + '/.cc-1c-skills.json');
		const get = () => readCatalog(root, 'cc', 'b'.repeat(40));
		await assert.rejects(get(), { code: 'ENOENT' });
		const data = { platform: 'agents', runtime: 'powershell', skills: ['epf-build', 'erf-build'] };
		for (const change of [{ skills: ['epf-build'] }, { skills: ['epf-build', 'epf-build'] },
			{ skills: ['epf-build', 'missing'] }, { platform: 'claude' }, { runtime: 'bash' }]) {
			await fs.writeFile(manifest, JSON.stringify({ ...data, ...change }));
			await assert.rejects(get(), /состав сборки/);
		}
		await fs.writeFile(manifest, JSON.stringify(data));
		assert.deepEqual([...(await get()).skills.keys()].sort(), data.skills);
	});

	test('при переносе на port-agents допустима замена путей main, но не правки пользователя', async () => {
		await fs.cp(path.join(fixture, '.claude'), fixtureFile('.claude'), { recursive: true });
		const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
		const report = catalog.skills.get('erf-build')!;
		const file = '.claude/skills/erf-build/notes.md';
		await fs.writeFile(fixtureFile(file), '${CLAUDE_SKILL_DIR}/scripts/test.ps1');
		report.set('notes.md', Buffer.from(common + '/erf-build/scripts/test.ps1'));
		report.set('SKILL.md', Buffer.from(report.get('SKILL.md')!.toString().replace('${CLAUDE_SKILL_DIR}/../', common + '/')));
		const scan = async () => (await scanLegacy(loc(), catalog)).find(item => item.name === 'erf-build')!;
		assert.equal(Object.keys((await scan()).files).length, 2);
		await fs.appendFile(fixtureFile(file), 'моё');
		assert.deepEqual((await scan()).files, {});
		assert.match(await read(file), /моё$/);
	});

	test('cc-1c-skills устанавливает весь набор даже без явной связи между навыками, удаление оставляет личные файлы', async () => {
		const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
		const target = location(root, 'cursor');
		await apply(target, catalog, ['epf-build']);
		assert.deepEqual((await status(target)).sources.cc?.names, ['epf-build', 'erf-build']);
		await fs.access(fixtureFile('.cursor/skills/epf-build/scripts/test.ps1'));
		await fs.access(fixtureFile('.cursor/skills/erf-build/SKILL.md'));
		const personal = '.cursor/skills/erf-build/personal.md';
		await fs.writeFile(fixtureFile(personal), 'моё');
		await apply(target, catalog, []);
		assert.equal((await status(target)).sources.cc, undefined);
		assert.equal(await read(personal), 'моё');
		await assert.rejects(read('.cursor/skills/erf-build/SKILL.md'), { code: 'ENOENT' });
	});

	test('перенос cc останавливается до резервной копии, если другим навыком набора управляет Skills CLI', async () => {
		const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
		const old = '.claude/skills/epf-build';
		await fs.cp(path.join(fixture, old), fixtureFile(old), { recursive: true });
		const lock = JSON.stringify({ version: 2, skills: { 'erf-build': {} } });
		await fs.writeFile(fixtureFile('skills-lock.json'), lock);
		const found = await scanLegacy(loc(), catalog);
		assert.deepEqual(found.map(item => item.name), ['epf-build']);
		await assert.rejects(migrate(loc(), catalog, found, ['codex']), /erf-build.*Skills CLI/);
		assert.deepEqual((await fs.readdir(root)).sort(), ['.claude', 'skills-lock.json']);
		assert.equal(await read('skills-lock.json'), lock);
		await fs.access(fixtureFile(old + '/SKILL.md'));
	});

	test('прерванный частичный cc возобновляется по SHA из main, следующее обновление ставит весь набор', async t => {
		const version = 'b'.repeat(40);
		t.mock.method(globalThis, 'fetch', async (url: string) => {
			assert.equal(url, 'https://github.com/Nikolay-Shirokov/cc-1c-skills/archive/' + version + '.zip');
			return new Response('archive');
		});
		const catalog = await loadSource('cc', version, extension, async (_, temp, include) => {
			const prefix = 'cc-1c-skills-' + version + '/';
			assert.ok(include(prefix + '.claude/skills/epf-build/SKILL.md'));
			assert.ok(!include(prefix + '.claude/settings.json'));
			await fs.cp(fixture, path.join(temp, prefix), { recursive: true });
		});
		const partial = { ...catalog, skills: new Map([['epf-build', catalog.skills.get('epf-build')!]]) };
		await apply(loc(), partial, ['epf-build'], ['codex']);
		const current = (await status(loc())).sources.cc!;
		const pending = { source: 'cc', ...current };
		await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify({ schema: 1, sources: {}, pending }));
		await fs.unlink(fixtureFile(common + '/epf-build/scripts/test.ps1'));
		await apply(loc(), catalog, current.names);
		assert.deepEqual((await status(loc())).sources.cc?.names, ['epf-build']);
		assert.deepEqual(await verify(loc(), 'cc'), []);
		await apply(loc(), catalog, current.names);
		assert.deepEqual((await status(loc())).sources.cc?.names, ['epf-build', 'erf-build']);
	});

	test('cc-1c-skills сохраняет отказ от автовызова и зависимость в соседнем каталоге', async () => {
		const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
		const help = 'references/connect.md';
		catalog.skills.get('epf-build')!.set(help, Buffer.from('${CLAUDE_SKILL_DIR}/scripts/test.ps1'));
		const names = installationNames(catalog, ['erf-build']);
		assert.deepEqual(names, ['epf-build', 'erf-build']);
		const files = render(catalog, names);
		const body = files.get(common + '/erf-build/SKILL.md')!.toString();
		assert.doesNotMatch(body, /CLAUDE_SKILL_DIR|allowed-tools/);
		assert.match(body, /\.agents\/skills\/erf-build\/\.\.\/epf-build/);
		assert.match(JSON.parse(files.get('.claude/skills/1cpt-cc/.claude-plugin/plugin.json')!.toString()).commands['erf-build'].content, /disable-model-invocation: true/);
		assert.ok(files.has(common + '/epf-build/scripts/test.ps1'));
		assert.equal(files.get(common + '/epf-build/' + help)!.toString(), common + '/epf-build/scripts/test.ps1');
	});

	test('корень установки и явное назначение независимы', async () => {
		const catalog = await one();
		for (const target of ['cursor', 'copilot', 'claude', 'grok', 'kiro', '.github/copilot/skills', 'свои навыки']) {
			const explicit = location(root, target);
			await apply(explicit, catalog, ['demo']);
			assert.deepEqual(await verify(explicit, 'onescript'), []);
			await apply(explicit, catalog, []);
		}
		await apply(location(fixtureFile('второй')), catalog, ['demo']);
		assert.deepEqual((await status(loc())).sources, {});
		await assert.rejects(read(skill));
	});

	async function oldInstallation(folder: string, pending = false) {
		const catalog = await one();
		const files: Record<string, string> = {};
		for (const [file, bytes] of render(catalog, ['demo'], '', fixtureFile(folder))) {
			const target = fixtureFile(folder + '/' + file);
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, bytes);
			files[file] = createHash('sha256').update(bytes).digest('hex');
		}
		const entry = { version: catalog.version, names: ['demo'], files };
		const state = pending ? { sources: {}, pending: { source: 'onescript', ...entry } }
			: { sources: { onescript: { repository: 'yellow-hammer/skills-onescript', ...entry } } };
		await fs.mkdir(fixtureFile(folder + '/.1cpt'), { recursive: true });
		await fs.writeFile(fixtureFile(folder + '/.1cpt/skills-custom.json'), JSON.stringify({ schema: 1, ...state }));
		return catalog;
	}

	test('прежний реестр внутри папки сохраняет проверку, обновление и удаление', async () => {
		const catalog = await oldInstallation('навыки');
		const target = location(root, 'навыки');
		assert.deepEqual((await status(target)).sources.onescript?.names, ['demo']);
		const notes = 'навыки/demo/notes.md';
		const original = await read(notes);
		await fs.writeFile(fixtureFile(notes), 'моя правка');
		assert.deepEqual(await verify(target, 'onescript'), ['demo/notes.md']);
		await assert.rejects(apply(target, catalog, ['demo']), /Конфликт/);
		assert.equal(await read(notes), 'моя правка');
		await fs.writeFile(fixtureFile(notes), original);
		catalog.skills.get('demo')!.set('notes.md', Buffer.from('обновление'));
		await apply(target, catalog, ['demo']);
		assert.equal(await read(notes), 'обновление');
		assert.deepEqual(await verify(target, 'onescript'), []);
		await apply(target, catalog, []);
		await assert.rejects(read(notes), { code: 'ENOENT' });
		await assert.rejects(read('навыки/rules/os-style.mdc'), { code: 'ENOENT' });
		assert.deepEqual((await status(target)).sources, {});
	});

	test('продолжает прерванную установку по прежнему реестру', async () => {
		const catalog = await oldInstallation('custom', true);
		const target = location(root, 'custom');
		await fs.unlink(fixtureFile('custom/demo/notes.md'));
		assert.equal((await status(target)).pending?.source, 'onescript');
		await apply(target, catalog, ['demo']);
		assert.equal((await status(target)).pending, undefined);
		assert.deepEqual(await verify(target, 'onescript'), []);
		await fs.access(fixtureFile('custom/demo/notes.md'));
	});

	test('два реестра одного назначения требуют явного выбора до записи', async () => {
		const target = location(root, 'custom');
		await apply(target, await one(), ['demo']);
		const catalog = await oldInstallation('custom');
		await assert.rejects(apply(target, catalog, []), /два реестра/);
		await fs.access(fixtureFile('custom/demo/notes.md'));
	});

	test('явное назначение создаёт только файлы выбранных навыков', async () => {
		const catalog = await one();
		for (const folder of ['свои навыки', 'rules']) {
			const explicit = location(root, folder);
			await apply(explicit, catalog, ['demo']);
			assert.match(await read(folder + '/demo/SKILL.md'), /Выполнение/);
			assert.deepEqual(await fs.readdir(fixtureFile(folder)), ['demo']);
			await assert.rejects(read('rules/os-style.mdc'), { code: 'ENOENT' });
			assert.deepEqual(await verify(explicit, 'onescript'), []);
			await apply(explicit, catalog, []);
			await assert.rejects(read(folder + '/demo/SKILL.md'));
		}
	});

	test('соседние установки OneScript независимо обновляют и удаляют файлы', async () => {
		const catalog = await one();
		const first = location(root, 'A');
		const second = location(root, 'B');
		await apply(first, catalog, ['demo']);
		await apply(second, catalog, ['demo']);
		const original = await read('A/demo/notes.md');
		assert.equal(await read('B/demo/notes.md'), original);
		catalog.skills.get('demo')!.set('notes.md', Buffer.from(original + '\nОбновление\n'));
		await apply(second, catalog, ['demo']);
		assert.equal(await read('A/demo/notes.md'), original);
		assert.match(await read('B/demo/notes.md'), /Обновление/);
		await apply(first, catalog, []);
		await assert.rejects(read('A/demo/notes.md'), { code: 'ENOENT' });
		assert.deepEqual(await verify(second, 'onescript'), []);
		await apply(second, catalog, []);
		await assert.rejects(read('B/demo/notes.md'), { code: 'ENOENT' });
	});

	test('установка не присваивает чужие файлы и не принимает путь соседней папки', async () => {
		const catalog = await one();
		const target = location(root, 'A');
		await fs.mkdir(fixtureFile('B/demo'), { recursive: true });
		await fs.writeFile(fixtureFile('B/demo/notes.md'), 'правки');
		await assert.rejects(apply(location(root, 'B'), catalog, ['demo']), /Конфликт/);
		await apply(target, catalog, ['demo']);
		const state = await status(target);
		state.sources.onescript!.files['B/demo/notes.md'] = createHash('sha256').update('правки').digest('hex');
		const [record] = await fs.readdir(fixtureFile('.1cpt'));
		await fs.writeFile(fixtureFile('.1cpt/' + record), JSON.stringify(state));
		await assert.rejects(apply(target, catalog, []), /реестр/);
		assert.equal(await read('B/demo/notes.md'), 'правки');
	});

	test('окно и терминал Grok Build используют одну папку при смене агентов', async () => {
		const catalog = await one();
		const terminal = '.grok/skills/demo/SKILL.md';
		await apply(loc(), catalog, ['demo'], ['grok']);
		assert.match(await read(terminal), /Выполнение/);
		await assert.rejects(read(skill), { code: 'ENOENT' });
		await apply(loc(), catalog, ['demo'], ['cursor', 'grok']);
		assert.match(await read(skill), /Выполнение/);
		await assert.rejects(read(terminal), { code: 'ENOENT' });
		assert.deepEqual(await scanLegacy(loc(), catalog), []);
		await apply(loc(), catalog, ['demo'], ['grok', 'claude']);
		assert.match(await read(claudeSkill), /Выполнение/);
		await assert.rejects(read(skill), { code: 'ENOENT' });
		await assert.rejects(read(terminal), { code: 'ENOENT' });
		assert.deepEqual(await verify(loc(), 'onescript'), []);
	});

	test('явные папки с кириллицей имеют разные реестры и удаляются независимо', async () => {
		const catalog = await readCatalog(extension, '1cpt', '1.0.1');
		const first = location(root, 'навыки один');
		const second = location(root, 'навыки два');
		await apply(first, catalog, ['1c-platform-tools-debug']);
		await apply(second, catalog, ['1c-platform-tools-test']);
		assert.deepEqual(await verify(first, '1cpt'), []);
		assert.deepEqual(await verify(second, '1cpt'), []);
		await apply(first, catalog, []);
		assert.deepEqual((await status(second)).sources['1cpt']?.names, ['1c-platform-tools-test']);
		assert.match(await read('навыки два/1c-platform-tools-test/SKILL.md'), /name: 1c-platform-tools-test/);
	});

	test('cc-1c-skills сохраняет абсолютные пути в произвольной папке', async () => {
		const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
		const explicit = location(root, 'свои навыки');
		await apply(explicit, catalog, ['erf-build']);
		const expected = path.join(root, 'свои навыки/erf-build').replaceAll('\\', '/');
		assert.ok((await read('свои навыки/erf-build/SKILL.md')).includes(expected + '/../epf-build'));
		assert.deepEqual(await verify(explicit, 'cc'), []);
	});

	test('реестр не разрешает удалять чужие правила даже при совпадении контрольной суммы', async () => {
		const catalog = await one();
		await apply(loc(), catalog, ['demo']);
		const state = await status(loc());
		const file = '.cursor/rules/os-style.mdc';
		await fs.mkdir(fixtureFile('.cursor/rules'), { recursive: true });
		await fs.writeFile(fixtureFile(file), 'правило');
		state.sources.onescript!.files[file] = createHash('sha256').update('правило').digest('hex');
		await fs.writeFile(fixtureFile('.1cpt/skills.json'), JSON.stringify(state));
		await assert.rejects(apply(loc(), catalog, []), /реестр/);
		assert.equal(await read(file), 'правило');
	});

	test('из архива извлекаются навыки, лицензия и разрешённые правила', async t => {
		const version = 'a'.repeat(40);
		t.mock.method(globalThis, 'fetch', async () => new Response('archive'));
		const catalog = await loadSource('onescript', version, extension, async (_, temp, include) => {
			const prefix = 'skills-onescript-' + version + '/';
			const entries = ['skills/demo/SKILL.md', 'skills/demo/notes.md', 'LICENSE', 'rules/os-tests.mdc'];
			const ignored = ['rules/os-style.mdc', 'example-for-project/AGENTS.md.example', 'README.md'];
			assert.deepEqual([...entries, ...ignored].filter(file => include(prefix + file)), entries);
			await fs.cp(fixture, path.join(temp, prefix), { recursive: true });
		});
		assert.deepEqual([...catalog.skills.keys()], ['demo']);
		assert.ok(catalog.license);
	});

	test('стандарты требуют стабильный выпуск с архивом и SHA-256 без отката на main', async t => {
		const release = JSON.parse(await fs.readFile(path.join(extension, 'src/test/fixtures/standards/release.json'), 'utf8'));
		const asset = release.assets[0];
		const responses = [
			new Response('', { status: 404 }),
			...[{ assets: [] }, { tag_name: '../main' }, { draft: true }, { prerelease: true },
				{ assets: [{ ...asset, digest: null }] }, { assets: [{ ...asset, digest: 'sha256:abcd' }] },
				{ assets: [{ ...asset, name: 'other.zip' }] }
			].map(change => Response.json({ ...release, ...change }))
		];
		const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift());
		const count = responses.length;
		for (let i = 0; i < count; i++) {
			await assert.rejects(latest('standards', '1.0.0'), /dev-rules/);
		}
		assert.equal(fetch.mock.callCount(), count);
	});

	test('неверная версия стандартов отклоняется до запроса, подмена архива — до распаковки', async t => {
		const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('подменено'));
		const unzip = async () => assert.fail('нельзя извлекать непроверенный архив');
		const digest = 'a'.repeat(64);
		for (const version of ['main', '../v1.0.0@' + digest, 'v1.0.0', 'v1.0.0@abc', 'a'.repeat(40)]) {
			await assert.rejects(loadSource('standards', version, extension, unzip), /версию/);
		}
		assert.equal(fetch.mock.callCount(), 0);
		await assert.rejects(loadSource('standards', 'v1.0.0@' + digest, extension, unzip), /SHA-256/);
		assert.equal(fetch.mock.callCount(), 1);
	});

	test('неполный выпуск стандартов оставляет прежний общий справочник доступным обоим агентам', async () => {
		const version = 'v1.2.3@' + 'b'.repeat(64);
		const dir = fixtureFile('archive');
		await fs.cp(path.join(extension, 'src/test/fixtures/standards'), dir, { recursive: true });
		const catalog = await readCatalog(dir, 'standards', version);
		const name = '1c-standards';
		const reference = 'references/metadata/documents.md';
		await apply(loc(), catalog, [name], ['codex', 'claude']);
		const original = await read(common + '/' + name + '/' + reference);
		await fs.rename(path.join(dir, 'skills', name, reference), path.join(dir, 'skills', name, 'references/other.md'));
		await assert.rejects(readCatalog(dir, 'standards', 'v1.2.4@' + 'c'.repeat(64)), /documents\.md/);
		assert.equal(await read(common + '/' + name + '/' + reference), original);
		assert.equal((await status(loc())).sources.standards?.version, version);
		assert.deepEqual(await verify(loc(), 'standards'), []);
	});

	test('навык стандартов без материалов или с пустым текстом не устанавливается', async () => {
		const version = 'v1.2.3@' + 'b'.repeat(64);
		await fs.cp(path.join(extension, 'src/test/fixtures/standards'), root, { recursive: true });
		const file = fixtureFile('skills/1c-standards/references/metadata/documents.md');
		await fs.writeFile(file, '  \n');
		await assert.rejects(readCatalog(root, 'standards', version), /стандартов/);
		await fs.unlink(file);
		await assert.rejects(readCatalog(root, 'standards', version), /стандартов/);
		await fs.copyFile(fixtureFile('LICENSE'), file + '.js');
		await assert.rejects(readCatalog(root, 'standards', version), /стандартов/);
	});

	test('ошибка сети не мешает работе со встроенными навыками и удалению', async t => {
		const catalog = await one();
		await apply(loc(), catalog, ['demo']);
		t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
		await assert.rejects(latest('cc', '1.0.0'), /offline/);
		await assert.rejects(loadSource('cc', 'a'.repeat(40), extension, async () => {}), /offline/);
		assert.equal(await latest('1cpt', '1.0.0'), '1.0.0');
		assert.deepEqual(await verify(loc(), 'onescript'), []);
		await apply(loc(), catalog, []);
	});

	test('не следует по подменённой ссылке', async () => {
		await fs.mkdir(fixtureFile('outside'));
		await fs.symlink(fixtureFile('outside'), fixtureFile('.agents'), 'junction');
		await assert.rejects(apply(loc(), await one(), ['demo']), /ссылку/);
		assert.deepEqual(await fs.readdir(fixtureFile('outside')), []);
	});
});
