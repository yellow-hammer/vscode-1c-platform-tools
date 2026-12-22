import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { agentIds, common, destinations, readCatalog, render } from '../../features/skills/catalog';
import { loadSource } from '../../features/skills/download';
import { parseRule } from '../../features/skills/rules';
import { installSkills } from '../../features/skills/install';
import { location } from '../../features/skills/target';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const fixture = fixturePath('scoped');
const version = 'a'.repeat(40);
const one = () => readCatalog(fixture, 'onescript');
const codex = '.agents/rules/os-tests.md';
const cursor = '.cursor/rules/os-tests.mdc';
const claude = '.claude/rules/os-tests.md';
const copilot = '.github/instructions/os-tests.instructions.md';

test('каждый агент получает все четыре правила OneScript с исходными масками', async () => {
	const catalog = await one();
	const rule = (await fs.readFile(path.join(fixture, 'rules/os-tests.mdc'), 'utf8')).replaceAll('\r\n', '\n');
	const body = rule.split('---\n\n')[1];
	assert.ok(body);
	const glob = '"tests/**/*.os"';
	const formats = {
		codex: [codex, body],
		cursor: [cursor, '---\nglobs: ' + glob + '\nalwaysApply: false\n---\n\n' + body],
		claude: [claude, '---\npaths: [' + glob + ']\n---\n\n' + body],
		copilot: [copilot, '---\napplyTo: ' + glob + '\n---\n\n' + body]
	};
	for (const agent of agentIds) {
		const [file, expected] = formats[agent];
		const files = render(catalog, destinations[agent], '', agent);
		assert.equal([...files.keys()].filter(f => path.posix.dirname(f) === path.posix.dirname(file)).length, 4);
		assert.deepEqual(files.get('vendor/skills-onescript/LICENSE'), catalog.license);
		assert.equal(files.get(file)?.toString(), expected);
	}
	assert.deepEqual(render(catalog, 'custom', '').get('rules/os-tests.mdc'), catalog.rules.get('os-tests')!.raw);
});

test('без одного обязательного правила установка всего набора отклоняется', async t => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-incomplete-'));
	t.after(() => fs.rm(dir, { recursive: true, force: true }));
	await fs.cp(fixture, dir, { recursive: true });
	await fs.unlink(path.join(dir, 'rules/os-tests.mdc'));
	await assert.rejects(readCatalog(dir, 'onescript'), /os-tests/);
});

test('явная папка сохраняет назначение и формат правил агента', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-path-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const catalog = await one();
	for (const [dir, rule] of [['.github/copilot/skills', copilot], ['.cursor/skills/team', cursor],
		['.claude/skills/team', claude], ['agents', 'rules/os-tests.mdc']]) {
		await installSkills(location(root, dir), catalog);
		await fs.access(path.join(root, dir, 'onescript/SKILL.md'));
		await fs.access(path.join(root, rule));
	}
	await assert.rejects(fs.access(path.join(root, 'AGENTS.md')), { code: 'ENOENT' });
	await assert.rejects(fs.access(path.join(root, '.agents')), { code: 'ENOENT' });
});

test('архив cc не поставляет настройки, плагины, правила, хуки и профили агентов', async t => {
	t.mock.method(globalThis, 'fetch', async (url: string) => new Response(url.endsWith('.zip') ? 'archive' : version));
	const catalog = await loadSource('cc', '', async (_, target, include) => {
		const dir = 'cc-1c-skills-' + version + '/';
		for (const name of ['.claude/settings.json', '.claude/agents/a.md', 'hooks/hooks.json',
			'.claude-plugin/plugin.json', 'rules/os-tests.mdc', '.claude/skills/epf-build/SKILL.md']) {
			assert.equal(include(dir + name), false);
		}
		await fs.cp(fixturePath('skills'), path.join(target, dir), { recursive: true });
	});
	const body = render(catalog, destinations.claude, '', 'claude').get('.claude/skills/form-remove/SKILL.md')!.toString();
	assert.doesNotMatch(body, /^(hooks|triggers):/m);
	assert.match(body, /^disable-model-invocation: true$/m);
});

test('повторная установка заменяет поставляемые правила и оставляет соседние', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-rules-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const loc = location(root, 'cursor');
	const catalog = await one();
	const file = path.join(root, cursor);
	const other = path.join(root, '.cursor/rules/project.mdc');
	await installSkills(loc, catalog);
	const bytes = await fs.readFile(file);
	await fs.writeFile(other, 'моё');
	await fs.writeFile(file, 'прежняя версия');
	await installSkills(loc, catalog);
	assert.deepEqual(await fs.readFile(file), bytes);
	assert.equal(await fs.readFile(other, 'utf8'), 'моё');
});

test('конвертация данных устанавливает три навыка и три правила с исходными масками', async () => {
	const dir = fixturePath('skills-conversion');
	const catalog = await readCatalog(dir, 'conversion');
	const files = render(catalog, destinations.cursor, '', 'cursor');
	const claudeFiles = render(catalog, destinations.claude, '', 'claude');
	assert.equal([...files.keys()].filter(file => file.endsWith('.mdc')).length, 3);
	for (const [name, id] of [['1c-kd2', 'kd2-exchange'], ['1c-kd3', 'kd3-manager'], ['1c-exchange-registration', 'exchange-registration']]) {
		const original = await fs.readFile(path.join(dir, 'rules', id + '.mdc'));
		const { glob, body } = parseRule(original, id);
		assert.match(glob, /\{.*,.+\}/);
		assert.equal(files.get('.cursor/rules/' + id + '.mdc')!.toString(), '---\nglobs: ' + JSON.stringify(glob) + '\nalwaysApply: false\n---\n\n' + body);
		assert.ok(claudeFiles.get('.claude/rules/' + id + '.md')!.toString().includes('paths: ' + JSON.stringify([glob])));
		assert.ok(claudeFiles.has('.claude/skills/' + name + '/SKILL.md'));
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
		await assert.rejects(readCatalog(dir, 'onescript'), /правил/);
	}
	await fs.writeFile(file, text);
	const skill = path.join(dir, 'skills/onescript-tests/SKILL.md');
	await fs.writeFile(skill, (await fs.readFile(skill, 'utf8')).replace('name:', 'hooks: {}\nname:'));
	const result = render(await readCatalog(dir, 'onescript'), common, '', 'codex');
	assert.doesNotMatch(result.get(common + '/onescript-tests/SKILL.md')!.toString(), /^hooks:/m);
});

test('повторная установка для другого агента оставляет прежние навыки и правила на месте', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-owner-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const catalog = await one();
	const first = location(root, 'claude');
	const second = location(root, 'cursor');
	await fs.mkdir(path.join(root, '.claude/rules'), { recursive: true });
	await fs.writeFile(path.join(root, claude), 'предыдущая версия');
	await installSkills(first, catalog);
	await assert.rejects(fs.access(path.join(root, '.claude/rules/1cpt')), { code: 'ENOENT' });
	const original = await fs.readFile(path.join(root, claude));
	await installSkills(second, catalog);

	assert.deepEqual(await fs.readFile(path.join(root, claude)), original);
	assert.match(await fs.readFile(path.join(root, cursor), 'utf8'), /alwaysApply: false/);
});
