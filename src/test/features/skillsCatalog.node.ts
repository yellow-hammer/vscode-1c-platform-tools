import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { agentIds, common, destinations, readCatalog, render } from '../../features/skills/catalog';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const fixture = fixturePath('skills');
const bundled = fixturePath('../../..');
const debug = '1c-platform-tools-debug';
const cc = () => readCatalog(fixture, 'cc');

test('правило отладки входит в поставку для каждого агента', async () => {
	const catalog = await readCatalog(bundled, '1cpt');
	const raw = await fs.readFile(path.join(bundled, 'resources/skills/rules', debug + '.mdc'));
	assert.ok(catalog.skills.has(debug));
	assert.equal(catalog.skills.has('rules'), false);
	assert.deepEqual(catalog.rules.get(debug)?.raw, raw);
	const body = raw.toString().replaceAll('\r\n', '\n').split('---\n\n')[1];
	assert.match(body, /DebugMCP/);
	const formats = {
		codex: ['.agents/rules/' + debug + '.md', ''],
		claude: ['.claude/rules/' + debug + '.md', '---\npaths: ["**/*.bsl"]\n---\n\n'],
		copilot: ['.github/instructions/' + debug + '.instructions.md', '---\napplyTo: "**/*.bsl"\n---\n\n'],
		cursor: ['.cursor/rules/' + debug + '.mdc', '---\nglobs: "**/*.bsl"\nalwaysApply: false\n---\n\n']
	};
	for (const agent of agentIds) {
		const [file, header] = formats[agent];
		const files = render(catalog, destinations[agent], '', agent);
		assert.equal(files.get(file)?.toString(), header + body);
		assert.deepEqual(files.get('vendor/vscode-1c-platform-tools/LICENSE'), catalog.license);
	}
});

test('встроенный набор из VSIX использует LICENSE.txt', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-vsix-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	await fs.cp(path.join(bundled, 'resources/skills'), path.join(root, 'resources/skills'), { recursive: true });
	const license = await fs.readFile(path.join(bundled, 'LICENSE'));
	await fs.writeFile(path.join(root, 'LICENSE.txt'), license);
	const files = render(await readCatalog(root, '1cpt'), common, root, 'codex');
	assert.deepEqual(files.get('vendor/vscode-1c-platform-tools/LICENSE'), license);
	assert.equal(files.has(common + '/1c-platform-tools/LICENSE'), false);
});

test('без обязательного правила отладки поставка неполна', async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-bundled-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	for (const name of ['1c-platform-tools', debug]) {
		const skill = path.join('resources/skills', name);
		await fs.cp(path.join(bundled, skill), path.join(root, skill), { recursive: true });
	}
	await assert.rejects(readCatalog(root, '1cpt'), /1c-platform-tools-debug/);
});

test('общая лицензия и ресурсы устанавливаются один раз для выбранного агента', async () => {
	const catalog = await readCatalog(fixturePath('skills-conversion'), 'conversion');
	for (const agent of agentIds) {
		const base = destinations[agent];
		const files = render(catalog, base, '', agent);
		assert.deepEqual([...files.keys()].filter(file => file.endsWith('/LICENSE')), ['vendor/skills-data-conversion/LICENSE']);
		const file = 'references/manager.md';
		assert.ok(files.get(base + '/1c-kd3/SKILL.md')!.toString().includes('(' + file + ')'));
		assert.deepEqual(files.get(base + '/1c-kd3/' + file), catalog.skills.get('1c-kd3')!.files.get(file));
	}
});

test('навыки cc используют локальные скрипты и формат ручного вызова выбранного агента', async () => {
	const catalog = await cc();
	const names = [...catalog.skills.keys()].sort();
	assert.deepEqual(names, ['cf-edit', 'epf-build', 'erf-build', 'form-remove']);
	for (const agent of agentIds) {
		const files = render(catalog, destinations[agent], '', agent);
		const base = destinations[agent];
		const body = files.get(base + '/form-remove/SKILL.md')!.toString();
		assert.deepEqual(files.get('vendor/cc-1c-skills/LICENSE'), catalog.license);
		assert.equal(/^argument-hint: "<ObjectName> <FormName>"$/m.test(body), agent === 'claude');
		assert.ok(files.get(base + '/erf-build/SKILL.md')!.toString().includes(base + '/epf-build/scripts/epf-build.ps1'));
		assert.ok(files.has(base + '/epf-build/scripts/epf-build.ps1'));
		assert.match(body, /Применяй только по явному запросу пользователя/);
		assert.equal(/^disable-model-invocation: true$/m.test(body), agent !== 'codex');
		assert.doesNotMatch(body, /^(allowed-tools|triggers):/m);
		const policy = files.get(base + '/form-remove/agents/openai.yaml')?.toString();
		assert.equal(policy, agent === 'codex' ? 'policy:\n  allow_implicit_invocation: false\n' : undefined);
		assert.equal(files.has(base + '/epf-build/agents/openai.yaml'), false);
		assert.ok([...files.keys()].every(file => file === 'vendor/cc-1c-skills/LICENSE' || file.startsWith(base + '/')));
		assert.equal(files.has(base + '/cf-edit/LICENSE'), false);
	}
});

test('в отдельном каталоге сохраняются оба способа запрета неявного вызова', async () => {
	const catalog = await cc();
	const files = render(catalog, '', fixture);
	assert.match(files.get('form-remove/SKILL.md')!.toString(), /^disable-model-invocation: true$/m);
	assert.equal(files.get('form-remove/agents/openai.yaml')?.toString(), 'policy:\n  allow_implicit_invocation: false\n');
});

test('не заменяет неизвестную политику Codex и не копирует её другим агентам', async () => {
	const catalog = await cc();
	const original = Buffer.from('policy:\n  allow_implicit_invocation: true\n');
	catalog.skills.get('form-remove')!.files.set('agents/openai.yaml', original);
	assert.throws(() => render(catalog, common, '', 'codex'), /политик.*Codex/);
	assert.equal(catalog.skills.get('form-remove')!.files.get('agents/openai.yaml'), original);
	const files = render(catalog, destinations.claude, '', 'claude');
	assert.equal(files.has('.claude/skills/form-remove/agents/openai.yaml'), false);
});

test('сохраняет уже заданную политику только ручного вызова', async () => {
	const catalog = await cc();
	const original = Buffer.from('policy:\n  allow_implicit_invocation: false\n');
	catalog.skills.get('form-remove')!.files.set('agents/openai.yaml', original);
	const files = render(catalog, common, '', 'codex');
	assert.deepEqual(files.get(common + '/form-remove/agents/openai.yaml'), original);
});

test('корень файловой системы не удваивает разделитель в путях cc-1c-skills', async () => {
	const catalog = await cc();
	const root = path.parse(fixture).root;
	const files = render(catalog, '', root);
	const expected = path.join(root, 'epf-build').replaceAll('\\', '/');
	const body = files.get('erf-build/SKILL.md')!.toString();
	assert.ok(body.includes(expected + '/scripts/epf-build.ps1'));
	assert.ok(!body.includes(root.replaceAll('\\', '/') + '/epf-build'));
});

test('вложенный каталог агента в пути назначения подставляется только один раз', async () => {
	const catalog = await cc();
	const parent = path.join(fixture, '.agents', 'skills');
	const folder = 'свои навыки';
	const prefix = path.join(parent, folder).replaceAll('\\', '/');
	const files = render(catalog, folder, parent);
	for (const name of ['erf-build', 'epf-build']) {
		const text = files.get(folder + '/' + name + '/SKILL.md')!.toString();
		assert.ok(text.includes('"' + prefix + '/epf-build/scripts/epf-build.ps1"'));
	}
});
