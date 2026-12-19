import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { addRules, parseRule, ruleAgents, ruleIds } from './rules';

export const common = '.agents/skills';
const ccManifest = '.cc-1c-skills.json';

/** Репозиторий и каталог заданы расширением, не читаются из проекта. */
export const sources = {
	'1cpt': { title: '1C Platform Tools', repo: 'yellow-hammer/vscode-1c-platform-tools', dir: 'resources/skills' },
	'onescript': { title: 'OneScript', repo: 'yellow-hammer/skills-onescript', dir: 'skills' },
	'vanessa': { title: 'Vanessa Automation', repo: 'yellow-hammer/skills-vanessa-automation', dir: 'skills' },
	'yaxunit': { title: 'YAxUnit', repo: 'yellow-hammer/skills-yaxunit', dir: 'skills' },
	'xunit': { title: 'xUnit', repo: 'yellow-hammer/skills-xunit', dir: 'skills' },
	'conversion': { title: '1С:Конвертация данных', repo: 'yellow-hammer/skills-data-conversion', dir: 'skills' },
	'standards': { title: 'Стандарты разработки 1С', repo: 'yellow-hammer/dev-rules', dir: 'skills' },
	'cc': { title: 'cc-1c-skills · PowerShell', repo: 'Nikolay-Shirokov/cc-1c-skills', dir: common },
} as const;

export type Source = keyof typeof sources;
export const ids = Object.keys(sources) as Source[];
export const destinations = {
	agents: common, cursor: '.cursor/skills', claude: '.claude/skills', copilot: '.github/skills',
	grok: '.grok/skills', kiro: '.kiro/skills'
};
export const agentRoots = [...Object.values(destinations), '.github/copilot/skills'];
export const agentLabels = {
	codex: 'Codex', cursor: 'Cursor / Grok Build (окно)', grok: 'Grok Build (терминал)',
	copilot: 'GitHub Copilot', claude: 'Claude Code', kiro: 'Kiro', windsurf: 'Windsurf / Devin'
};
export type Agent = keyof typeof agentLabels;
export const agentIds = Object.keys(agentLabels) as Agent[];
/** Такой состав был в общем каталоге до появления выбора агентов. */
export const defaultAgents: Agent[] = ['codex', 'cursor', 'copilot', 'claude'];
export type Files = Map<string, Buffer>;
export interface Catalog {
	source: Source;
	version: string;
	skills: Map<string, Files>;
	rules?: Files;
	license?: Buffer;
}

export function validName(name: string): boolean {
	return typeof name === 'string' && name.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);
}

export function validVersion(source: Source, version: string): boolean {
	if (source === 'standards') {
		// Тег можно перенести. Для повтора установки нужен также SHA-256 архива.
		return typeof version === 'string' && /^v\d+\.\d+\.\d+@[a-f0-9]{64}$/.test(version);
	}
	return typeof version === 'string' && (source === '1cpt'
		? /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)
		: /^[a-f0-9]{40}$/.test(version));
}

/** Все ключи манифеста относительны, включая Windows. */
export function checkPath(file: string): void {
	for (const part of file.split('/')) {
		if (!part || /[\\:\x00-\x1f?*"<>|]|[ .]$/.test(part)
			|| /^(?:\.git|\.1cpt|con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(part)) {
			throw new Error('Недопустимый путь ' + file);
		}
	}
}

async function collect(dir: string, files: Files, prefix = ''): Promise<void> {
	for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
		const key = prefix + entry.name;
		checkPath(key);
		const file = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			await collect(file, files, key + '/');
		} else if (entry.isFile() && (!prefix || entry.name.toLowerCase() !== 'skill.md')) {
			files.set(key, await fs.readFile(file));
		} else {
			throw new Error('Недопустимый файл навыка ' + key);
		}
	}
}

/** Ограниченный профиль двух текстовых полей из наших каталогов и cc-1c-skills. */
export function skillInfo(files: Files, name: string): { description: string; manual: boolean } {
	const raw = files.get('SKILL.md')?.toString('utf8') ?? '';
	const fields = /^---\r?\n([\s\S]*?)\r?\n---\r?\n+\s*\S/.exec(raw)?.[1] ?? '';
	const field = (key: string): string => {
		const values = fields.split(/\r?\n/).filter(line => line.startsWith(key + ':'));
		if (values.length !== 1) {
			throw new Error('Проверьте ' + key + ' у ' + name);
		}
		const value = values[0].slice(key.length + 1).trim();
		return value.startsWith('"') ? JSON.parse(value) : value;
	};
	const description = field('description');
	if (!validName(name) || field('name') !== name || typeof description !== 'string'
		|| !description.trim() || description.length > 1024) {
		throw new Error('Проверьте заголовок навыка ' + name);
	}
	return { description, manual: /^disable-model-invocation:\s*true\s*$/m.test(fields) };
}

/** Состав сверяем до записи, чтобы неполный архив не удалил навыки при обновлении. */
async function checkCcManifest(folder: string, skills: Map<string, Files>): Promise<void> {
	const data = JSON.parse(await fs.readFile(path.join(folder, ccManifest), 'utf8'));
	if (data?.platform !== 'agents' || data.runtime !== 'powershell' || !Array.isArray(data.skills)
		|| data.skills.length !== skills.size || new Set(data.skills).size !== skills.size
		|| !data.skills.every((name: string) => skills.has(name))) {
		throw new Error('Проверьте состав сборки cc-1c-skills из port-agents');
	}
}

/** Архив стандартов содержит один навык, только с текстовыми материалами. */
export function standardsDocument(file: string): boolean {
	return file === 'SKILL.md' || /^references\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.md$/.test(file);
}

/** Читает только поставляемые каталоги и файлы лицензии. */
export async function readCatalog(root: string, source: Source, version: string): Promise<Catalog> {
	if (!validVersion(source, version)) {
		throw new Error('Неизвестная версия ' + version);
	}
	// Смена агентов и возобновление установки используют сохранённый SHA, в том числе из прежней ветки main.
	const oldCc = source === 'cc' && !(await fs.readdir(root)).includes('.agents');
	const folder = path.join(root, oldCc ? destinations.claude : sources[source].dir);
	const skills = new Map<string, Files>();
	for (const item of await fs.readdir(folder, { withFileTypes: true })) {
		if (item.isFile() && (item.name === '.gitignore' || (source === 'cc' && item.name === ccManifest))) {
			continue;
		}
		if (!item.isDirectory()) {
			throw new Error('Ожидалась папка навыка ' + item.name);
		}
		const files: Files = new Map();
		await collect(path.join(folder, item.name), files);
		const info = skillInfo(files, item.name);
		if (source === 'standards') {
			if (item.name !== '1c-standards' || info.manual || files.size < 2
				|| [...files].some(([file, content]) => !standardsDocument(file) || !content.toString().trim())) {
				throw new Error('Проверьте состав и содержание архива стандартов 1С');
			}
			// До замены локальной справки проверяем ссылки из точки входа опубликованного навыка.
			for (const [, file] of files.get('SKILL.md')!.toString().matchAll(/\]\((references\/[^)#\s]+)(?:#[^)]*)?\)/g)) {
				if (!files.has(file)) {
					throw new Error('В архиве стандартов 1С отсутствует ' + file);
				}
			}
		}
		skills.set(item.name, files);
	}
	if (!skills.size) {
		throw new Error('В каталоге нет навыков');
	}
	if (source === 'cc' && !oldCc) {
		await checkCcManifest(folder, skills);
	}
	const rules: Files = new Map();
	const available = ruleIds(source);
	if (available.length) {
		const folder = path.join(root, 'rules');
		const entry = (await fs.readdir(root, { withFileTypes: true })).find(item => item.name === 'rules');
		if (entry && !entry.isDirectory()) {
			throw new Error('Проверьте каталог правил');
		}
		for (const item of entry ? await fs.readdir(folder, { withFileTypes: true }) : []) {
			const id = item.name.slice(0, -4);
			if (!available.includes(id) || !item.name.endsWith('.mdc')) {
				continue;
			}
			if (!item.isFile()) {
				throw new Error('Проверьте файл правила ' + id);
			}
			const raw = await fs.readFile(path.join(folder, item.name));
			parseRule(raw, id);
			rules.set(id, raw);
		}
	}
	const license = source === '1cpt' ? undefined : await fs.readFile(path.join(root, 'LICENSE'));
	if (source === 'standards' && !license?.toString().trim()) {
		throw new Error('В архиве стандартов 1С нет текста лицензии');
	}
	return { source, version, skills, rules, license };
}

/** У cc-1c-skills общие скрипты и динамические вызовы соседних навыков.
 * При возобновлении сохраняем точный состав из журнала, пустой список означает удаление. */
export function installationNames(catalog: Catalog, selected: string[], resuming = false): string[] {
	for (const name of selected) {
		if (!catalog.skills.has(name)) {
			throw new Error('В источнике отсутствует навык ' + name);
		}
	}
	if (catalog.source === 'cc' && selected.length && !resuming) {
		return [...catalog.skills.keys()].sort();
	}
	return [...new Set(selected)].sort();
}

/** Список каталогов для обнаружения. Первый содержит навык целиком. */
export function skillRoots(base: string, agents = defaultAgents, legacy = false): string[] {
	if (base !== common) {
		return [base];
	}
	const roots = new Set<string>();
	for (const agent of agents) {
		switch (agent) {
			case 'claude': roots.add(destinations.claude); break;
			case 'kiro': roots.add(destinations.kiro); break;
			case 'grok': roots.add(agents.includes('claude') ? destinations.claude : destinations.grok); break;
			default: roots.add(common);
		}
	}
	if (legacy) {
		return [...roots];
	}
	// Copilot и терминал Grok умеют читать собственные навыки Claude.
	if (agents.includes('claude') && agents.every(id => id === 'claude' || id === 'copilot' || id === 'grok')) {
		return [destinations.claude];
	}
	if (roots.has(common)) {
		roots.delete(destinations.grok);
	}
	return [common, destinations.claude, destinations.grok, destinations.kiro].filter(root => roots.has(root));
}

export type Layout = 'shared' | 'plugin';

function pluginName(source: Source): string {
	return source === '1cpt' ? '1cpt' : '1cpt-' + source;
}

/** У каждого источника свой файл, поэтому обновление одного набора не затрагивает остальные. */
export function pluginPath(source: Source): string {
	return destinations.claude + '/' + pluginName(source) + '/.claude-plugin/plugin.json';
}

type Details = Map<string, ReturnType<typeof skillInfo>>;

// Cursor выбирает одноимённый SKILL.md из .claude раньше оригинала и не раскрывает @.
// Claude Code автоматически подключает из доверенного корня команды плагина без второго SKILL.md.
function claudePlugin(catalog: Catalog, details: Details): Buffer {
	const commands = Object.fromEntries([...details].map(([name, { description, manual }]) => {
		const dir = '${CLAUDE_PLUGIN_ROOT}/../../../' + common + '/' + name + '/';
		const header = '---\nname: ' + name + '\n' + (manual ? 'disable-model-invocation: true\n' : '') + '---\n\n';
		const resources = catalog.skills.get(name)!.size > 1 ? 'Ресурсы этого навыка лежат в каталоге ' + dir + '\n\n' : '';
		return [name, { description, content: header + resources + '@"' + dir + 'SKILL.md"' }];
	}));
	return Buffer.from(JSON.stringify({ name: pluginName(catalog.source), commands }, null, 2) + '\n');
}

/** Старые форматы нужны только для точного повтора прерванной записи. */
export function render(catalog: Catalog, selected: string[], base = common, customFolder = '', agents = defaultAgents,
	layout: Layout | 'copies' = 'plugin'): Files {
	const legacy = layout === 'copies';
	const files: Files = new Map();
	const details = new Map(selected.map(name => [name, skillInfo(catalog.skills.get(name)!, name)]));
	const roots = skillRoots(base, agents, legacy);
	for (const folder of roots) {
		if (layout === 'plugin' && roots[0] === common && folder === destinations.claude) {
			if (selected.length) {
				files.set(pluginPath(catalog.source), claudePlugin(catalog, details));
			}
		} else {
			renderFolder(files, catalog, details, folder, customFolder, legacy ? folder : roots[0]);
		}
	}
	addRules(files, catalog, selected.filter(name => !details.get(name)!.manual), ruleAgents(base, agents), legacy);
	return files;
}

function renderFolder(files: Files, catalog: Catalog, details: Details,
	base: string, customFolder: string, primary: string): void {
	const custom = !agentRoots.includes(base);
	const scriptsBase = custom ? path.join(customFolder, base).replaceAll('\\', '/') : base;
	const scriptsPrefix = scriptsBase.endsWith('/') ? scriptsBase : scriptsBase + '/';
	for (const [name, { description, manual }] of details) {
		const source = catalog.skills.get(name)!;
		const dir = base ? base + '/' + name : name;
		const meta = '---\nname: ' + name + '\ndescription: ' + JSON.stringify(description) + '\n'
			+ (manual ? 'disable-model-invocation: true\ntriggers: [user]\n' : '') + '---\n\n';
		if (base !== primary) {
			const folder = primary + '/' + name + '/';
			// Прежний формат shared хранил отдельные импорты в .claude/skills.
			const fromClaude = '${CLAUDE_SKILL_DIR}/../../../' + folder;
			const resources = source.size > 1 ? 'Ресурсы этого навыка лежат в каталоге ' + fromClaude + '\n\n' : '';
			const body = base === destinations.claude ? resources + '@"' + fromClaude + 'SKILL.md"'
				: 'Прочитай ' + folder + 'SKILL.md от корня проекта и выполни инструкции. Относительные ссылки ведут из ' + folder;
			files.set(dir + '/SKILL.md', Buffer.from(meta + body + '\n'));
			continue;
		}
		for (const [file, bytes] of source) {
			let content = bytes;
			if (catalog.source === 'cc' && file.toLowerCase().endsWith('.md')) {
				const text = bytes.toString().replace(
					/\$\{CLAUDE_SKILL_DIR\}|\.(?:claude|cursor|codex|github|agents)[\\/]skills[\\/]/g,
					match => match.startsWith('$') ? scriptsPrefix + name : scriptsPrefix
				);
				content = Buffer.from(text);
			}
			if (file === 'SKILL.md') {
				// Хуки в заголовке могут выполнять команды клиента. Публикуем только известные поля.
				const body = content.toString().replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/, '');
				const note = manual ? 'Применяй только по явному запросу пользователя.\n\n' : '';
				const paths = catalog.source !== 'cc' ? '' : custom ? 'Для переноса в другую папку заново установи этот навык.\n\n'
					: 'Пути отсчитывай от корня проекта.\n\n';
				content = Buffer.from(meta + note + paths + body);
			}
			const target = dir + '/' + file;
			if (files.has(target)) {
				throw new Error('Конфликт размещения ' + target);
			}
			files.set(target, content);
		}
		if (catalog.license && !source.has('LICENSE')) {
			files.set(dir + '/LICENSE', catalog.license);
		}
		if (manual) {
			// Codex читает запрет неявного вызова из отдельной политики, а не из поля Claude.
			const policy = Buffer.from('policy:\n  allow_implicit_invocation: false\n');
			const existing = source.get('agents/openai.yaml');
			if (existing && !existing.equals(policy)) {
				throw new Error('Проверьте политику Codex для ручного вызова навыка ' + name);
			}
			files.set(dir + '/agents/openai.yaml', policy);
		}
	}
}
