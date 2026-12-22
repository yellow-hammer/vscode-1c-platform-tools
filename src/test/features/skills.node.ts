import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { checkProjectPath } from '../../shared/installProjectFiles';
import { common, readCatalog } from '../../features/skills/catalog';
import { loadSource } from '../../features/skills/download';
import { installSkills } from '../../features/skills/install';
import { location } from '../../features/skills/target';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const extension = fixturePath('../../..');
const fixture = fixturePath('skills');
const skill = common + '/1c-kd3/SKILL.md';
const claudeSkill = '.claude/skills/1c-kd3/SKILL.md';
const conversion = () => readCatalog(fixturePath('skills-conversion'), 'conversion');

describe('установка навыков', () => {
	let root: string;
	const fixtureFile = (rel: string) => path.join(root, rel);
	const read = (rel: string) => fs.readFile(fixtureFile(rel), 'utf8');
	const loc = () => location(root, 'codex');
	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-навыки '));
	});
	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	test('стандарты требуют стабильный выпуск с архивом и SHA-256 без отката на main', async t => {
		const release = JSON.parse(await fs.readFile(fixturePath('standards/release.json'), 'utf8'));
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
			await assert.rejects(loadSource('standards', extension, async () => assert.fail()), /Стандарты разработки 1С/);
		}
		assert.equal(fetch.mock.callCount(), count);
	});

	test('подмена архива стандартов обнаруживается до распаковки', async t => {
		const release = JSON.parse(await fs.readFile(fixturePath('standards/release.json'), 'utf8'));
		t.mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('.zip') ? new Response('подменено') : Response.json(release));
		await assert.rejects(loadSource('standards', extension, async () => assert.fail('Архив не проверен')), /целостность/);
	});

	test('без указателя, материалов или лицензии выпуск стандартов отклоняется', async () => {
		const dir = fixtureFile('archive');
		await fs.cp(fixturePath('standards'), dir, { recursive: true });
		for (const name of ['skills/1c-standards/references/contents.md', 'skills/1c-standards/references/metadata/documents.md', 'LICENSE']) {
			const file = path.join(dir, name);
			const original = await fs.readFile(file);
			await fs.writeFile(file, ' ');
			await assert.rejects(readCatalog(dir, 'standards'), name === 'LICENSE' ? /лицензии/ : /стандартов/);
			await fs.unlink(file);
			await assert.rejects(readCatalog(dir, 'standards'));
			await fs.writeFile(file, original);
		}
	});

	test('сбой записи справки не оставляет галочку стандартов', async () => {
		const target = loc();
		const name = common + '/1c-standards/';
		const page = fixtureFile(name + 'references/contents.md');
		target.assertSaved = files => {
			if (files.length === 1 && files[0] === page) {
				throw new Error('Не удалось записать указатель');
			}
		};
		const catalog = await readCatalog(fixturePath('standards'), 'standards');
		await assert.rejects(installSkills(target, catalog), /указатель/);
		await assert.rejects(read(name + 'SKILL.md'), { code: 'ENOENT' });
		await installSkills(loc(), catalog);
		await fs.access(fixtureFile(name + 'SKILL.md'));
		await fs.access(page);
	});

	test('выбранный каталог получает навык со справкой, обновление сохраняет личные инструкции', async () => {
		const catalog = await conversion();
		for (const file of ['AGENTS.md', 'CLAUDE.md']) {
			await fs.writeFile(fixtureFile(file), 'мой текст');
		}
		const target = location(root, 'claude');
		await installSkills(target, catalog);
		const first = await read(claudeSkill);
		await installSkills(target, catalog);
		assert.equal(await read(claudeSkill), first);
		await assert.rejects(fs.access(fixtureFile('.1cpt')), { code: 'ENOENT' });
		assert.match(await read(claudeSkill), /manager\.md/);
		assert.match(await read(claudeSkill), /^description: ".*EnterpriseData.*"$/m);
		assert.deepEqual((await fs.readdir(fixtureFile('.claude/skills/1c-kd3'))).sort(), ['SKILL.md', 'references']);
		assert.deepEqual((await fs.readdir(fixtureFile('.claude/skills'))).sort(), ['1c-exchange-registration', '1c-kd2', '1c-kd3']);
		assert.equal((await fs.lstat(fixtureFile(claudeSkill))).isSymbolicLink(), false);
		for (const folder of ['.agents', '.cursor', '.github']) {
			await assert.rejects(fs.access(fixtureFile(folder)), { code: 'ENOENT' });
		}
		for (const file of ['AGENTS.md', 'CLAUDE.md']) {
			assert.equal(await read(file), 'мой текст');
		}
	});

	test('установка и обновление навыка не затрагивают личные правила проекта', async () => {
		const catalog = await conversion();
		const rule = '.cursor/rules/os-style.mdc';
		await fs.mkdir(fixtureFile('.cursor/rules'), { recursive: true });
		await fs.writeFile(fixtureFile(rule), 'моё правило');
		await installSkills(location(root, 'cursor'), catalog);
		await installSkills(location(root, 'cursor'), catalog);
		assert.equal(await read(rule), 'моё правило');
	});

	test('повторная установка после ручного удаления не затрагивает другие наборы', async () => {
		const catalog = await conversion();
		const local = await readCatalog(extension, '1cpt');
		await installSkills(loc(), catalog);
		await installSkills(loc(), local);
		catalog.skills.get('1c-kd3')!.files.set('references/manager.md', Buffer.from('Версия 2'));
		await installSkills(loc(), catalog);
		assert.equal(await read(common + '/1c-kd3/references/manager.md'), 'Версия 2');
		await fs.writeFile(fixtureFile(common + '/1c-kd3/мой файл'), 'данные');
		await fs.unlink(fixtureFile(skill));
		assert.equal(await read(common + '/1c-kd3/мой файл'), 'данные');
		await assert.rejects(read(skill));
		await assert.rejects(read(claudeSkill));
		await fs.access(fixtureFile(common + '/1c-platform-tools-debug/SKILL.md'));
		await assert.rejects(read('.agents/rules/os-style.md'));
		await installSkills(loc(), catalog);
		await fs.access(fixtureFile(skill));
	});

	test('обновление набора оставляет файлы, которых больше нет в источнике', async () => {
		const catalog = await conversion();
		await installSkills(loc(), catalog);
		const file = common + '/1c-kd3/references/manager.md';
		const original = await read(file);
		catalog.skills.get('1c-kd3')!.files.delete('references/manager.md');
		await installSkills(loc(), catalog);
		assert.equal(await read(file), original);
	});

	test('port-agents отклоняет неполный набор, дубли и сборку для другой среды', async () => {
		await fs.cp(fixture, root, { recursive: true });
		const manifest = fixtureFile(common + '/.cc-1c-skills.json');
		const data = JSON.parse(await fs.readFile(manifest, 'utf8'));
		await fs.unlink(manifest);
		const get = () => readCatalog(root, 'cc');
		await assert.rejects(get(), { code: 'ENOENT' });
		for (const change of [{ skills: ['epf-build'] }, { skills: [...data.skills.slice(1), 'epf-build'] },
			{ skills: [...data.skills.slice(1), 'missing'] }, { platform: 'claude' }, { runtime: 'bash' }]) {
			await fs.writeFile(manifest, JSON.stringify({ ...data, ...change }));
			await assert.rejects(get(), /загружен не полностью/);
		}
		await fs.writeFile(manifest, JSON.stringify(data));
		assert.deepEqual([...(await get()).skills.keys()].sort(), data.skills);
	});

	test('повторная установка cc-1c-skills не перезаписывает совпадающие файлы и сохраняет личные', async t => {
		const catalog = await readCatalog(fixture, 'cc');
		const target = location(root, 'cursor');
		await installSkills(target, catalog);
		await fs.access(fixtureFile('.cursor/skills/epf-build/scripts/epf-build.ps1'));
		await fs.access(fixtureFile('.cursor/skills/erf-build/SKILL.md'));
		const personal = '.cursor/skills/erf-build/personal.md';
		await fs.writeFile(fixtureFile(personal), 'моё');
		const write = t.mock.method(fs, 'writeFile');
		const rename = t.mock.method(fs, 'rename');
		await installSkills(target, catalog);
		assert.equal(write.mock.callCount(), 0);
		assert.equal(rename.mock.callCount(), 0);
		assert.equal(await read(personal), 'моё');
	});

	test('ошибка чтения при сравнении файлов прерывает установку до замены', async t => {
		const catalog = await readCatalog(fixture, 'cc');
		const target = location(root, 'cursor');
		await installSkills(target, catalog);
		const failure = Object.assign(new Error('Ошибка чтения'), { code: 'EIO' });
		t.mock.method(fs, 'readFile', async () => { throw failure; });
		const rename = t.mock.method(fs, 'rename');
		await assert.rejects(installSkills(target, catalog), error => error === failure);
		assert.equal(rename.mock.callCount(), 0);
	});

	for (const transient of [true, false]) {
		const scenario = transient ? 'завершает замену после снятия блокировки' : 'сохраняет оригинал при постоянной блокировке';
		test('Windows: установка ' + scenario, { skip: process.platform !== 'win32' }, async t => {
			const catalog = await readCatalog(fixture, 'cc');
			const target = location(root, 'cursor');
			const file = fixtureFile('.cursor/skills/erf-build/SKILL.md');
			await installSkills(target, catalog);
			const expected = await fs.readFile(file, 'utf8');
			const previous = expected.replace('ERF', 'erf');
			assert.notEqual(previous, expected);
			await fs.writeFile(file, previous);

			// Закрываем файл по фактическому отказу Windows, чтобы не зависеть от скорости машины.
			const handle = await fs.open(file, 'r');
			const rename = fs.rename;
			const attempts = t.mock.method(fs, 'rename', async (...args: Parameters<typeof rename>) => {
				assert.equal(args[1], file);
				try {
					await rename(...args);
				} catch (error) {
					assert.match((error as NodeJS.ErrnoException).code ?? '', /^(EPERM|EBUSY|EACCES)$/);
					if (transient) {
						await handle.close();
					}
					throw error;
				}
			});
			try {
				if (transient) {
					await installSkills(target, catalog);
				} else {
					await assert.rejects(installSkills(target, catalog), { syscall: 'rename', dest: file });
				}
			} finally {
				await handle.close();
			}
			assert.ok(attempts.mock.callCount() > 1);
			assert.equal(await fs.readFile(file, 'utf8'), transient ? expected : previous);
			assert.deepEqual(await fs.readdir(path.dirname(file)), ['SKILL.md']);
		});
	}

	test('cc-1c-skills сохраняет ручной вызов и доступ к соседнему скрипту у Codex и Claude Code', async t => {
		const version = 'b'.repeat(40);
		t.mock.method(globalThis, 'fetch', async (url: string) => {
			if (url.endsWith('/commits/port-agents')) {
				return new Response(version);
			}
			assert.equal(url, 'https://github.com/Nikolay-Shirokov/cc-1c-skills/archive/' + version + '.zip');
			return new Response('archive');
		});
		const catalog = await loadSource('cc', extension, async (_, temp, include) => {
			const prefix = 'cc-1c-skills-' + version + '/';
			assert.ok(include(prefix + '.agents/skills/.cc-1c-skills.json'));
			assert.ok(include(prefix + '.agents/skills/epf-build/SKILL.md'));
			assert.ok(!include(prefix + '.claude/skills/epf-build/SKILL.md'));
			await fs.cp(fixture, path.join(temp, prefix), { recursive: true });
		});
		const policy = common + '/form-remove/agents/openai.yaml';
		const script = '/epf-build/scripts/epf-build.ps1';
		await installSkills(loc(), catalog);
		const original = await read(common + '/form-remove/SKILL.md');
		assert.doesNotMatch(original, /CLAUDE_SKILL_DIR|allowed-tools|disable-model-invocation/);
		assert.ok((await read(common + '/erf-build/SKILL.md')).includes(common + script));
		assert.match(await read(policy), /allow_implicit_invocation: false/);
		const second = location(fixtureFile('второй'), 'claude');
		await installSkills(second, catalog);
		const body = await read('второй/.claude/skills/form-remove/SKILL.md');
		assert.match(body, /^disable-model-invocation: true$/m);
		assert.ok((await read('второй/.claude/skills/erf-build/SKILL.md')).includes('.claude/skills' + script));
		await fs.access(fixtureFile('второй/.claude/skills' + script));
		await assert.rejects(read('второй/' + policy), { code: 'ENOENT' });
		assert.equal(await read(common + '/form-remove/SKILL.md'), original);
	});

	test('произвольная папка и соседний проект получают независимые установки', async () => {
		const catalog = await conversion();
		const separate = location(fixtureFile('второй'), 'cursor');
		const project = location(root, 'copilot');
		const custom = location(root, 'свои навыки');
		await installSkills(project, catalog);
		await installSkills(custom, catalog);
		await installSkills(separate, catalog);
		for (const file of ['.github/skills/1c-kd3/SKILL.md', 'свои навыки/1c-kd3/SKILL.md', 'второй/.cursor/skills/1c-kd3/SKILL.md']) {
			assert.match(await read(file), /EnterpriseData/);
		}
	});

	test('явное назначение сохраняет каталог соседних правил', async () => {
		const catalog = await conversion();
		for (const folder of ['свои навыки', 'rules']) {
			const explicit = location(root, folder);
			await installSkills(explicit, catalog);
			assert.match(await read(folder + '/1c-kd3/SKILL.md'), /EnterpriseData/);
			await fs.access(fixtureFile('rules/kd3-manager.mdc'));
			await assert.rejects(read('rules/os-style.mdc'), { code: 'ENOENT' });

		}
	});

	test('соседние установки КД независимо обновляют файлы', async () => {
		const catalog = await conversion();
		const first = location(root, 'A');
		const second = location(root, 'B');
		await installSkills(first, catalog);
		await installSkills(second, catalog);
		const original = await read('A/1c-kd3/references/manager.md');
		assert.equal(await read('B/1c-kd3/references/manager.md'), original);
		catalog.skills.get('1c-kd3')!.files.set('references/manager.md', Buffer.from(original + '\nОбновление\n'));
		await installSkills(second, catalog);
		assert.equal(await read('A/1c-kd3/references/manager.md'), original);
		assert.match(await read('B/1c-kd3/references/manager.md'), /Обновление/);
		await fs.unlink(fixtureFile('A/1c-kd3/references/manager.md'));

		assert.match(await read('B/1c-kd3/references/manager.md'), /Обновление/);
	});

	test('cc-1c-skills сохраняет абсолютные пути в произвольной папке', async () => {
		const catalog = await readCatalog(fixture, 'cc');
		const explicit = location(root, 'свои навыки');
		await installSkills(explicit, catalog);
		const expected = path.join(root, 'свои навыки/epf-build').replaceAll('\\', '/');
		assert.ok((await read('свои навыки/erf-build/SKILL.md')).includes(expected + '/scripts/epf-build.ps1'));
	});

	test('общая лицензия набора навыков обновляется один раз на проект', async () => {
		const catalog = await readCatalog(fixture, 'cc');
		const license = 'vendor/cc-1c-skills/LICENSE';
		await installSkills(loc(), catalog);
		assert.deepEqual(await fs.readFile(fixtureFile(license)), catalog.license);
		await fs.writeFile(fixtureFile(license), 'прежняя версия');
		await installSkills(location(root, 'claude'), catalog);
		assert.deepEqual(await fs.readFile(fixtureFile(license)), catalog.license);
		await assert.rejects(read(common + '/cf-edit/LICENSE'), { code: 'ENOENT' });
		await assert.rejects(read('.claude/skills/cf-edit/LICENSE'), { code: 'ENOENT' });
	});

	test('ссылка вместо vendor останавливает установку до записи навыков', async () => {
		await fs.mkdir(fixtureFile('outside'));
		await fs.symlink(fixtureFile('outside'), fixtureFile('vendor'), 'junction');
		await assert.rejects(installSkills(loc(), await readCatalog(fixture, 'cc')), /ссылку/);
		assert.deepEqual(await fs.readdir(fixtureFile('outside')), []);
		await assert.rejects(fs.access(fixtureFile(common)), { code: 'ENOENT' });
	});

	test('из архива извлекаются навыки, лицензия и разрешённые правила', async t => {
		const version = 'a'.repeat(40);
		t.mock.method(globalThis, 'fetch', async (url: string) => new Response(url.endsWith('.zip') ? 'archive' : version));
		const catalog = await loadSource('onescript', extension, async (_, temp, include) => {
			const prefix = 'skills-onescript-' + version + '/';
			const entries = ['skills/onescript/SKILL.md', 'skills/onescript-tests/SKILL.md', 'LICENSE', 'rules/os-tests.mdc'];
			const ignored = ['rules/os-style.mdc', 'example-for-project/AGENTS.md.example', 'README.md'];
			assert.deepEqual([...entries, ...ignored].filter(file => include(prefix + file)), entries);
			await fs.cp(fixturePath('scoped'), path.join(temp, prefix), { recursive: true });
		});
		assert.deepEqual([...catalog.skills.keys()].sort(), ['onescript', 'onescript-tests']);
		assert.ok(catalog.license);
	});

	test('обрыв соединения после ответа GitHub не раскрывает техническую ошибку и не запускает распаковку', async t => {
		const cause = new TypeError('terminated');
		t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
			start(controller) { controller.error(cause); }
		})));
		const expected = { message: /Проверьте соединение/, cause };
		await assert.rejects(loadSource('cc', extension, async () => assert.fail()), expected);
		t.mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('.zip')
			? new Response(new ReadableStream({ start(controller) { controller.error(cause); } }))
			: new Response('a'.repeat(40)));
		await assert.rejects(loadSource('cc', extension, async () => assert.fail('Архив не загружен')), expected);
	});

	test('ошибка сети не мешает работе со встроенными навыками', async t => {
		const catalog = await conversion();
		await installSkills(loc(), catalog);
		t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
		await assert.rejects(loadSource('cc', extension, async () => {}), /Проверьте соединение/);
		assert.ok((await loadSource('1cpt', extension, async () => assert.fail())).skills.has('1c-platform-tools'));
	});

	test('проверяет все пути до записи и не выходит за пределы проекта', async () => {
		for (const bad of ['../x', 'C:/x', 'x/../y', 'x\\y', '.git/HEAD', 'nul.txt', 'x./y']) {
			assert.throws(() => checkProjectPath(bad));
		}
		const catalog = await conversion();
		catalog.skills.get('1c-kd3')!.files.set('../../../../secret', Buffer.from('текст'));
		await assert.rejects(installSkills(loc(), catalog), /Недопустимый путь/);
		assert.deepEqual(await fs.readdir(root), []);
	});

	test('не следует по подменённой ссылке', async () => {
		await fs.mkdir(fixtureFile('outside'));
		await fs.symlink(fixtureFile('outside'), fixtureFile('.agents'), 'junction');
		await assert.rejects(installSkills(loc(), await conversion()), /ссылку/);
		assert.deepEqual(await fs.readdir(fixtureFile('outside')), []);
	});
});
