import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { agentIds, common, readCatalog, render, installationNames } from '../../features/skills/catalog';

const fixture = path.resolve(__dirname, '../../../src/test/fixtures/skills');

test('навык с ручным вызовом запрещает неявный запуск через политику Codex', async () => {
	const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
	const selected = installationNames(catalog, ['erf-build']);
	for (const base of [common, '.cursor/skills', '.claude/skills', '.github/skills', '']) {
		const files = render(catalog, selected, base, '/project/custom');
		const prefix = base ? base + '/' : '';
		const policy = files.get(prefix + 'erf-build/agents/openai.yaml')?.toString();
		assert.match(policy ?? '', /^policy:\n  allow_implicit_invocation: false\n$/);
		assert.match(files.get(prefix + 'erf-build/SKILL.md')!.toString(), /^disable-model-invocation: true$/m);
		assert.equal(files.has(prefix + 'epf-build/agents/openai.yaml'), false);
	}
});

test('не заменяет неизвестную политику Codex из источника', async () => {
	const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
	const original = Buffer.from('policy:\n  allow_implicit_invocation: true\n');
	catalog.skills.get('erf-build')!.set('agents/openai.yaml', original);
	assert.throws(() => render(catalog, ['erf-build']), /политик.*Codex/);
	assert.equal(catalog.skills.get('erf-build')!.get('agents/openai.yaml'), original);
});

test('сохраняет уже заданную политику только ручного вызова', async () => {
	const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
	const original = Buffer.from('policy:\n  allow_implicit_invocation: false\n');
	catalog.skills.get('erf-build')!.set('agents/openai.yaml', original);
	const files = render(catalog, ['erf-build']);
	assert.deepEqual(files.get(common + '/erf-build/agents/openai.yaml'), original);
});

test('поддерживающие общий каталог агенты получают один навык и все его ресурсы', async () => {
	const catalog = await readCatalog(fixture, 'onescript', 'a'.repeat(40));
	const files = render(catalog, ['demo'], common, '', ['cursor', 'copilot', 'codex', 'windsurf']);
	assert.deepEqual([...files.keys()].sort(), ['LICENSE', 'SKILL.md', 'notes.md'].map(file => common + '/demo/' + file));
});

test('у каждого клиента работают локальные пути cc-1c-skills и запрет автоматического вызова', async () => {
	const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
	const names = installationNames(catalog, ['erf-build']);
	for (const agent of agentIds) {
		const files = render(catalog, names, common, '', [agent]);
		const base = ['grok', 'claude', 'kiro'].includes(agent) ? '.' + agent + '/skills' : common;
		const body = files.get(base + '/erf-build/SKILL.md')!.toString();
		assert.ok(body.includes(base + '/erf-build/../epf-build/scripts/test.ps1'));
		assert.ok(files.has(base + '/epf-build/scripts/test.ps1'));
		assert.match(body, /^disable-model-invocation: true$/m);
		assert.ok([...files.keys()].every(file => file.startsWith(base + '/')));
	}
});

test('при совместной установке cc-1c-skills скрипты, лицензии и политика хранятся только с оригиналом', async () => {
	const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
	const selected = installationNames(catalog, ['erf-build']);
	const files = render(catalog, selected, common, '', agentIds);
	const plugin = '.claude/skills/1cpt-cc/.claude-plugin/plugin.json';
	const { commands } = JSON.parse(files.get(plugin)!.toString());
	assert.deepEqual(Object.keys(commands), selected);
	for (const name of selected) {
		const key = common + '/' + name + '/SKILL.md';
		const imported = commands[name].content;
		assert.ok(imported.includes('@"${CLAUDE_PLUGIN_ROOT}/../../../' + key + '"'));
		assert.doesNotMatch(imported, /allowed-tools|test\.ps1/);
		assert.equal(imported.includes('disable-model-invocation: true'), name === 'erf-build');
		assert.ok(imported.startsWith('---\nname: ' + name + '\n'));
	}
	assert.ok(files.has(common + '/epf-build/scripts/test.ps1'));
	assert.ok(files.has(common + '/erf-build/agents/openai.yaml'));
	assert.ok([...files.keys()].every(file => file.startsWith(common + '/') || file === plugin || /^\.kiro\/skills\/[^/]+\/SKILL\.md$/.test(file)));
	assert.deepEqual(render(catalog, selected, common, '', [...agentIds].reverse()), files);
});

test('корень файловой системы не удваивает разделитель в путях cc-1c-skills', async () => {
	const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
	const root = path.parse(fixture).root;
	const files = render(catalog, ['erf-build'], '', root);
	const expected = path.join(root, 'erf-build').replaceAll('\\', '/');
	const body = files.get('erf-build/SKILL.md')!.toString();
	assert.ok(body.includes(expected + '/../epf-build'));
	assert.ok(!body.includes(root.replaceAll('\\', '/') + '/erf-build'));
});

test('вложенный каталог агента в пути назначения подставляется только один раз', async () => {
	const catalog = await readCatalog(fixture, 'cc', 'b'.repeat(40));
	const parent = path.join(fixture, '.agents', 'skills');
	const folder = 'свои навыки';
	const prefix = path.join(parent, folder).replaceAll('\\', '/');
	const files = render(catalog, installationNames(catalog, ['erf-build']), folder, parent);
	for (const [name, tail] of [['erf-build', 'erf-build/../epf-build'], ['epf-build', 'epf-build']]) {
		const text = files.get(folder + '/' + name + '/SKILL.md')!.toString();
		assert.equal(text.trim().split(/\r?\n/).at(-1), prefix + '/' + tail + '/scripts/test.ps1');
	}
});
