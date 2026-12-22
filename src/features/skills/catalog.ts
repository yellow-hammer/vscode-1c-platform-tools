import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { checkProjectPath } from '../../shared/installProjectFiles';
import { vendorFile } from '../../shared/pathDefaults';
import { bindings, parseRule, Rule, ruleBytes, rulePath } from './rules';

export const common = '.agents/skills';
const ccManifest = '.cc-1c-skills.json';

/** Репозиторий и каталог заданы расширением, не читаются из проекта. */
export const sources = {
	'1cpt': { marker: '1c-platform-tools', title: '1C Platform Tools', repo: 'yellow-hammer/vscode-1c-platform-tools', dir: 'resources/skills' },
	'onescript': { marker: 'onescript', title: 'OneScript', repo: 'yellow-hammer/skills-onescript', dir: 'skills' },
	'vanessa': { marker: 'vanessa-automation', title: 'Vanessa Automation', repo: 'yellow-hammer/skills-vanessa-automation', dir: 'skills' },
	'yaxunit': { marker: 'yaxunit', title: 'YAxUnit', repo: 'yellow-hammer/skills-yaxunit', dir: 'skills' },
	'xunit': { marker: 'xunit', title: 'xUnit', repo: 'yellow-hammer/skills-xunit', dir: 'skills' },
	'conversion': { marker: '1c-kd2', title: 'Конвертация данных 1С', repo: 'yellow-hammer/skills-data-conversion', dir: 'skills' },
	'standards': { marker: '1c-standards', title: 'Стандарты разработки 1С', repo: 'yellow-hammer/dev-rules', dir: 'skills' },
	'cc': { marker: 'cf-edit', title: 'Навыки разработчика 1С', repo: 'Nikolay-Shirokov/cc-1c-skills', dir: common },
} as const;

export type Source = keyof typeof sources;
export const destinations = {
	codex: common, claude: '.claude/skills', copilot: '.github/skills', cursor: '.cursor/skills'
};
export type Agent = keyof typeof destinations;
export const agentRoots = [...Object.values(destinations), '.github/copilot/skills'];
export const agentLabels: Record<Agent, string> = {
	codex: 'Codex', claude: 'Claude Code', copilot: 'GitHub Copilot', cursor: 'Cursor'
};
export const agentIds = Object.keys(destinations) as Agent[];
export type Files = Map<string, Buffer>;
interface Skill {
	files: Files;
	description: string;
	manual: boolean;
	hint?: string;
}

export interface Catalog {
	source: Source;
	skills: Map<string, Skill>;
	rules: Map<string, Rule>;
	license: Buffer;
}

function validName(name: string): boolean {
	return typeof name === 'string' && name.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);
}

async function collect(dir: string, files: Files, prefix = ''): Promise<void> {
	for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
		const key = prefix + entry.name;
		checkProjectPath(key);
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

// Читаем только поля, которые передаём агенту. Хуки и разрешения из архива не наследуем.
function skillInfo(files: Files, name: string): Skill {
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
	const hint = /^argument-hint:/m.test(fields) ? field('argument-hint') : undefined;
	if (hint !== undefined && typeof hint !== 'string') {
		throw new Error('Проверьте подсказку аргументов у ' + name);
	}
	return { files, description, hint, manual: /^disable-model-invocation:\s*true\s*$/m.test(fields) };
}

/** cc-1c-skills поставляет взаимозависимые навыки. Сверяем состав архива до записи. */
async function checkCcManifest(folder: string, skills: Map<string, Skill>): Promise<void> {
	const data = JSON.parse(await fs.readFile(path.join(folder, ccManifest), 'utf8'));
	if (data?.platform !== 'agents' || data.runtime !== 'powershell' || !Array.isArray(data.skills)
		|| data.skills.length !== skills.size || new Set(data.skills).size !== skills.size
		|| !data.skills.every((name: string) => skills.has(name))) {
		throw new Error('Набор «Навыки разработчика 1С» загружен не полностью. Повторите установку.');
	}
}

/** Читает только поставляемые каталоги и файлы лицензии. */
export async function readCatalog(root: string, source: Source): Promise<Catalog> {
	const folder = path.join(root, sources[source].dir);
	const skills = new Map<string, Skill>();
	for (const item of await fs.readdir(folder, { withFileTypes: true })) {
		if (source === '1cpt' && item.name === 'rules') {
			continue;
		}
		if (item.isFile() && (item.name === '.gitignore' || (source === 'cc' && item.name === ccManifest))) {
			continue;
		}
		if (!item.isDirectory()) {
			throw new Error('Ожидалась папка навыка ' + item.name);
		}
		const files: Files = new Map();
		await collect(path.join(folder, item.name), files);
		skills.set(item.name, skillInfo(files, item.name));
	}
	if (source === 'cc') {
		await checkCcManifest(folder, skills);
	}
	const marker = sources[source].marker;
	if (!skills.has(marker)) {
		throw new Error('В наборе отсутствует навык ' + marker);
	}
	if (source === 'standards') {
		const skill = skills.get(marker)!;
		if (skills.size !== 1 || skill.manual || !skill.files.has('references/contents.md')
			|| skill.files.size < 3 || [...skill.files.values()].some(bytes => !bytes.toString().trim())) {
			throw new Error('В архиве стандартов 1С нет указателя или материалов');
		}
	}
	const rules = new Map<string, Rule>();
	const required = bindings[source];
	if (required) {
		const parent = source === '1cpt' ? folder : root;
		const entries = await fs.readdir(parent, { withFileTypes: true });
		const files = entries.some(item => item.name === 'rules' && item.isDirectory())
			? await fs.readdir(path.join(parent, 'rules'), { withFileTypes: true }) : [];
		for (const [id, name] of Object.entries(required)) {
			const skill = skills.get(name);
			const file = files.find(item => item.name === id + '.mdc');
			if (!skill || !file?.isFile()) {
				throw new Error('Проверьте поставку навыка ' + name + ' и правила ' + id);
			}
			if (!skill.manual) {
				rules.set(id, parseRule(await fs.readFile(path.join(parent, 'rules', file.name)), id));
			}
		}
	}
	// При упаковке расширения vsce переименовывает LICENSE в LICENSE.txt.
	const license = await fs.readFile(path.join(root, 'LICENSE')).catch(error => {
		if (source === '1cpt' && error.code === 'ENOENT') {
			return fs.readFile(path.join(root, 'LICENSE.txt'));
		}
		throw error;
	});
	if (!license.toString().trim()) {
		throw new Error(`В наборе «${sources[source].title}» нет текста лицензии. Проверьте поставку навыков.`);
	}
	return { source, skills, rules, license };
}

/**
 * Готовит файлы одного агента или отдельного каталога со всеми ресурсами навыков.
 * @param catalog проверенный источник навыков и правил
 * @param folder каталог навыков относительно корня
 * @param customFolder корень для абсолютных путей к скриптам своего каталога
 * @param agent агент для этой установки
 * @returns содержимое файлов по относительным путям
 */
export function render(catalog: Catalog, folder: string, customFolder: string, agent?: Agent): Files {
	const files: Files = new Map();
	const client = agent ?? 'plain';
	const custom = client === 'plain';
	const scriptsBase = custom ? path.join(customFolder, folder).replaceAll('\\', '/') : folder;
	const scriptsPrefix = scriptsBase.endsWith('/') ? scriptsBase : scriptsBase + '/';
	const codexPolicy = custom || client === 'codex';
	for (const [name, { files: source, description, manual, hint }] of catalog.skills) {
		const dir = folder ? folder + '/' + name : name;
		const meta = '---\nname: ' + name + '\ndescription: ' + JSON.stringify(description) + '\n'
			+ (client === 'claude' && hint !== undefined ? 'argument-hint: ' + JSON.stringify(hint) + '\n' : '')
			+ (manual && client !== 'codex' ? 'disable-model-invocation: true\n' : '') + '---\n\n';
		for (const [file, bytes] of source) {
			if (file === 'agents/openai.yaml' && !codexPolicy) {
				continue;
			}
			let content = bytes;
			if (catalog.source === 'cc' && file.toLowerCase().endsWith('.md')) {
				content = Buffer.from(bytes.toString().replace(/\.agents[\\/]skills[\\/]/g, () => scriptsPrefix));
			}
			if (file === 'SKILL.md') {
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
		if (!agent && catalog.source !== '1cpt' && name === sources[catalog.source].marker && !source.has('LICENSE')) {
			files.set(dir + '/LICENSE', catalog.license);
		}
		if (manual && codexPolicy) {
			const policy = Buffer.from('policy:\n  allow_implicit_invocation: false\n');
			const existing = source.get('agents/openai.yaml');
			if (existing && !existing.equals(policy)) {
				throw new Error('Проверьте политику Codex для ручного вызова навыка ' + name);
			}
			files.set(dir + '/agents/openai.yaml', policy);
		}
	}
	if (agent) {
		const [, repo] = sources[catalog.source].repo.split('/');
		files.set(vendorFile(repo, 'LICENSE'), catalog.license);
	}
	for (const [id, rule] of catalog.rules) {
		files.set(rulePath(client, id), ruleBytes(rule, client));
	}
	return files;
}
