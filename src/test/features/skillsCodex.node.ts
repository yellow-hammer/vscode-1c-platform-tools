import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { test, type TestContext } from 'node:test';
import { readCatalog } from '../../features/skills/catalog';
import { installSkills } from '../../features/skills/install';
import { location } from '../../features/skills/target';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const fixture = fixturePath('scoped');
const glob = '`tests/**/*.os`';
const rule = '.agents/rules/os-tests.md';
const cursor = '.cursor/rules/os-tests.mdc';
const marker = '.agents/skills/onescript/SKILL.md';
const debug = '1c-platform-tools-debug';
const debugRule = '.agents/rules/' + debug + '.md';
const bundled = () => readCatalog(fixturePath('../../..'), '1cpt');
const title = '# Тесты OneUnit';

async function project(t: TestContext) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-codex-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const loc = location(root, 'codex');
	const catalog = await readCatalog(fixture, 'onescript');
	const read = (file = 'AGENTS.md') => fs.readFile(path.join(root, file), 'utf8');
	const missing = (file?: string) => assert.rejects(read(file), { code: 'ENOENT' });
	return { root, loc, catalog, read, missing };
}

test('Codex автоматически подключает правила и сохраняет права и исходные байты AGENTS.md', async t => {
	const { root, loc, catalog, read } = await project(t);
	const file = path.join(root, 'AGENTS.md');
	const original = Buffer.from('\uFEFF# Проект\r\n\r\nМои инструкции');
	await fs.writeFile(file, original);
	if (process.platform !== 'win32') {
		await fs.chmod(file, 0o660);
	}
	await installSkills(loc, catalog);

	if (process.platform !== 'win32') {
		assert.equal((await fs.stat(file)).mode & 0o777, 0o660);
	}
	const text = await read();
	assert.ok(text.startsWith(original.toString()));
	assert.doesNotMatch(text, /(?<!\r)\n/);
	assert.ok(text.includes(glob) && text.includes(rule) && !text.includes(title));
	assert.ok((await read(rule)).includes(title));
	await installSkills(loc, catalog);
	assert.equal(await read(), text);
});

test('Codex сохраняет один раздел для двух наборов при параллельной и повторной установке', async t => {
	const { loc, root, catalog, read } = await project(t);
	const local = await bundled();
	await Promise.all([installSkills(loc, catalog), installSkills(location(root, 'codex'), local)]);
	const text = await read();
	assert.equal(text.match(/<!-- 1cpt:rules -->/g)?.length, 1);
	assert.ok(text.includes(rule) && text.includes('**/*.bsl') && text.includes(debugRule));
	assert.equal(text.match(/ → /g)?.length, 5);
	await installSkills(loc, catalog);
	await installSkills(loc, local);
	assert.equal(await read(), text);
});

test('сохранённая во время установки правка AGENTS.md не затирается', async t => {
	const { loc, root, catalog, read, missing } = await project(t);
	const file = path.join(root, 'AGENTS.md');
	await fs.writeFile(file, 'Проект');
	loc.assertSaved = files => {
		if (files.includes(file)) {
			writeFileSync(file, 'Новые инструкции');
		}
	};
	await assert.rejects(installSkills(loc, catalog), /AGENTS\.md/);
	assert.equal(await read(), 'Новые инструкции');
	await missing(marker);
});

test('несохранённая правка после проверки файлов останавливает замену AGENTS.md', async t => {
	const { loc, root, catalog, missing } = await project(t);
	let dirty = false;
	loc.assertSaved = files => {
		if (files.includes(path.join(root, 'AGENTS.md'))) {
			if (dirty) {
				throw new Error('Сохраните AGENTS.md');
			}
			dirty = true;
		}
	};
	await assert.rejects(installSkills(loc, catalog), /Сохраните AGENTS\.md/);
	await missing();
	await missing(marker);
});

test('сбой записи правила после проверки путей не оставляет отметку об установке', async t => {
	const { loc, root, catalog, missing } = await project(t);
	loc.assertSaved = files => {
		if (files.includes(path.join(root, rule))) {
			mkdirSync(path.join(root, rule), { recursive: true });
		}
	};
	await assert.rejects(installSkills(loc, catalog), /os-tests\.md/);
	await missing(marker);
	await missing();
});

test('лимит Codex проверяется в байтах UTF-8 до записи инструкции и навыка', async t => {
	const { root, loc, catalog, read, missing } = await project(t);
	const original = 'Я'.repeat(16 * 1024);
	await fs.writeFile(path.join(root, 'AGENTS.md'), original);
	await assert.rejects(installSkills(loc, catalog), /32 КиБ/);
	assert.equal(await read(), original);
	await missing(rule);
	await missing('.agents/skills/onescript-tests/SKILL.md');
});

test('правки вне раздела Codex сохраняются по обе стороны при повторной установке', async t => {
	const { root, loc, catalog, read } = await project(t);
	const file = path.join(root, 'AGENTS.md');
	await fs.writeFile(file, 'Первая строка');
	await installSkills(loc, catalog);
	await fs.appendFile(file, 'Последняя строка\r\n');

	const text = await read();
	await installSkills(loc, catalog);
	assert.equal(await read(), text);
});

test('незакрытый раздел или AGENTS.override.md останавливает запись до установки', async t => {
	const { root, loc, catalog, read, missing } = await project(t);
	for (const file of ['AGENTS.override.md', 'AGENTS.md']) {
		const target = path.join(root, file);
		const original = 'Мои инструкции\n<!-- 1cpt:rules -->';
		await fs.writeFile(target, original);
		await assert.rejects(installSkills(loc, catalog), /AGENTS/);
		assert.equal(await read(file), original);
		await missing('.agents/skills/onescript-tests/SKILL.md');
		await fs.unlink(target);
	}
});

test('правило навыка только для ручного вызова не подключается через AGENTS.md', async t => {
	const { loc, root, read, missing } = await project(t);
	const source = path.join(root, 'source');
	await fs.cp(fixture, source, { recursive: true });
	const skill = path.join(source, 'skills/onescript-tests/SKILL.md');
	const text = await fs.readFile(skill, 'utf8');
	await fs.writeFile(skill, text.replace('name:', 'disable-model-invocation: true\nname:'));
	await installSkills(loc, await readCatalog(source, 'onescript'));
	const instructions = await read();
	assert.ok(instructions.includes('.agents/rules/os-code-style.md'));
	assert.ok(!instructions.includes(rule));
	await missing(rule);
	await missing(cursor);
	assert.match(await read('.agents/skills/onescript-tests/agents/openai.yaml'), /allow_implicit_invocation: false/);
});

test('повторная установка восстанавливает вручную удалённый AGENTS.md', async t => {
	const { loc, root, catalog, read } = await project(t);
	await installSkills(loc, catalog);
	const text = await read();
	await fs.unlink(path.join(root, 'AGENTS.md'));
	await installSkills(loc, catalog);
	assert.equal(await read(), text);
});

test('несохранённый AGENTS.md блокирует установку до записи файлов', async t => {
	const { loc, root, catalog, missing } = await project(t);
	loc.assertSaved = files => {
		if (files.includes(path.join(root, 'AGENTS.md'))) {
			throw new Error('Сохраните AGENTS.md');
		}
	};
	await assert.rejects(installSkills(loc, catalog), /Сохраните AGENTS\.md/);
	await missing('.agents/skills/onescript-tests/SKILL.md');
	await missing();
	await missing(rule);
});
