import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { published } from './published';
import { ruleAgents, ruleBytes, ruleIds, rulePath, ruleTargets } from './rules';
import { Agent, agentIds, agentRoots, Catalog, checkPath, common, defaultAgents, destinations, ids, installationNames, Layout, pluginPath, render, skillRoots, Source, sources, validName, validVersion } from './catalog';

type Hashes = Record<string, string>;
interface Installation {
	repository: string;
	agents?: Agent[];
	/** Без отметки в журнале могли остаться полные копии для каждого агента. */
	layout?: Layout;
	version: string;
	names: string[];
	files: Hashes;
}
interface Transfer {
	backup: string;
	digest: string;
}
interface Manifest {
	schema: 1;
	sources: Partial<Record<Source, Installation>>;
	/** Старые и новые суммы позволяют повторить запись после сбоя без перезаписи чужих правок. */
	pending?: Omit<Installation, 'repository'> & { source: Source; replaced?: Hashes; transfer?: Transfer };
}
export interface Location {
	root: string;
	base: string;
	assertSaved?: (files: string[]) => void;
}

const legacy = [...agentRoots, '.codex/skills', '.windsurf/skills'];
const busy = new Set<string>();
const hash = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const absent = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** Явные адреса команд остаются изолированными от проектного реестра. */
export function location(root: string | undefined, destination = 'agents'): Location {
	const target = Object.hasOwn(destinations, destination.toLowerCase())
		? destinations[destination.toLowerCase() as keyof typeof destinations] : destination;
	if (!root && !path.isAbsolute(target)) {
		throw new Error('Откройте папку проекта или укажите абсолютный путь');
	}
	const dir = path.resolve(root ?? '', target);
	const normalized = dir.split(path.sep).join('/');
	for (const base of agentRoots) {
		if (normalized.endsWith('/' + base)) {
			if (base === common && destination.toLowerCase() !== 'agents') {
				break;
			}
			return { root: path.resolve(dir, ...base.split('/').map(() => '..')), base };
		}
	}
	// Правила клиента лежат вне выбранной подпапки. Реестр хранит пути от корня проекта.
	const index = Math.max(...legacy.map(folder => normalized.lastIndexOf('/' + folder + '/')));
	if (index >= 0) {
		const base = normalized.slice(index + 1);
		checkPath(base);
		return { root: path.resolve(dir, ...base.split('/').map(() => '..')), base };
	}
	const base = path.basename(dir);
	if (base) {
		checkPath(base);
	}
	return { root: base ? path.dirname(dir) : dir, base };
}

function manifestName(base: string): string {
	if (base === common) {
		return '.1cpt/skills.json';
	}
	const suffix = agentRoots.includes(base) ? base.replace(/\W+/g, '-') : 'custom-' + hash(Buffer.from(base));
	return '.1cpt/skills-' + suffix + '.json';
}

function allowed(roots: string[], file: string, names: string[]): boolean {
	checkPath(file);
	return roots.some(root => {
		const prefix = root ? root + '/' : '';
		if (!file.startsWith(prefix)) {
			return false;
		}
		const [id, ...parts] = file.slice(prefix.length).split('/');
		return names.includes(id) && parts.length > 0 && parts.every(p => !p.startsWith('.') || p === '.gitignore')
			&& (parts.length === 1 || parts.at(-1)?.toLowerCase() !== 'skill.md');
	});
}

// Файлы прежней установки остаются под защитой проверок владельца и SHA-256 до обновления.
function ownedRules(source: Source, base: string, data: Omit<Installation, 'repository'>, localKiro: boolean): Set<string> {
	const files = new Set<string>();
	const clients = ruleTargets(ruleAgents(base, data.agents ?? defaultAgents), !data.layout);
	const selected = ruleIds(source, data.names);
	for (const id of ruleIds(source)) {
		const neutral = '.agents/rules/' + id + '.md';
		const shared = !data.layout && base === common && Object.hasOwn(data.files, neutral);
		if (shared) {
			files.add(neutral);
		}
		if (localKiro && selected.includes(id)) {
			files.add('steering/' + id + '.md');
		}
		if (shared || base !== common || selected.includes(id)) {
			for (const agent of clients) {
				files.add(rulePath(agent, id));
				if (shared || base === destinations.claude) {
					files.add(rulePath(agent, id, true));
				}
			}
		}
		if (!agentRoots.includes(base) && !nested(base)) {
			files.add('rules/' + id + '.mdc');
			files.add('rules/' + base + '/' + id + '.mdc');
		}
	}
	return files;
}

function validate(state: Manifest, base: string, root: string): void {
	const owners = new Set<string>();
	const names = new Set<string>();
	const bad = (): never => { throw new Error('Проверьте реестр ' + manifestName(base)); };
	if (state?.schema !== 1 || !state.sources || typeof state.sources !== 'object' || Array.isArray(state.sources)) {
		bad();
	}
	function validateFiles(source: Source, data: Omit<Installation, 'repository'>, pending: boolean): void {
		if (!ids.includes(source) || !data || !Array.isArray(data.names) || !data.names.every(validName)
			|| !validVersion(source, data.version) || !data.files || Array.isArray(data.files) || typeof data.files !== 'object') {
			bad();
		}
		if (data.agents !== undefined && (base !== common || !Array.isArray(data.agents) || !data.agents.length
			|| new Set(data.agents).size !== data.agents.length || !data.agents.every(agent => agentIds.includes(agent)))) {
			bad();
		}
		if (data.layout !== undefined && (base !== common || (data.layout !== 'shared' && data.layout !== 'plugin'))) {
			bad();
		}
		const roots = skillRoots(base, data.agents, !data.layout);
		const rules = ownedRules(source, base, data, base === 'skills' && path.basename(root) === '.kiro');
		const plugin = data.layout === 'plugin' && roots[0] === common && roots.includes(destinations.claude)
			? pluginPath(source) : undefined;
		if (plugin) {
			roots.splice(roots.indexOf(destinations.claude), 1);
			if (data.names.length && !Object.hasOwn(data.files, plugin)) {
				bad();
			}
		}
		// Раньше общая папка сохранялась даже при выборе только Claude или Kiro.
		if (!data.layout && base === common && data.agents?.every(agent => agent === 'claude' || agent === 'kiro')
			&& data.names.every(id => Object.hasOwn(data.files, common + '/' + id + '/SKILL.md'))) {
			roots.push(common);
		}
		for (const id of data.names) {
			if ((!pending && names.has(id)) || roots.some(root => !Object.hasOwn(data.files, (root ? root + '/' : '') + id + '/SKILL.md'))) {
				bad();
			}
			if (!pending) {
				names.add(id);
			}
		}
		for (const [file, digest] of Object.entries(data.files)) {
			const key = file.toLowerCase();
			const imported = data.layout && roots.slice(1).some(root => file.startsWith(root + '/'));
			if ((imported && !file.endsWith('/SKILL.md'))
				|| (!allowed(roots, file, data.names) && !rules.has(file) && file !== plugin)
				|| typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)
				|| (!pending && owners.has(key))) {
				bad();
			}
			if (!pending) {
				owners.add(key);
			}
		}
	}
	for (const [key, data] of Object.entries(state.sources)) {
		const source = key as Source;
		validateFiles(source, data, false);
		if (data.repository !== sources[source].repo || !data.names.length) {
			bad();
		}
	}
	if (state.pending) {
		const pending = state.pending;
		if (pending.transfer && (base !== common || typeof pending.transfer.backup !== 'string'
			|| !/^\.1cpt\/backup-[a-f0-9-]{36}$/.test(pending.transfer.backup) || !/^[a-f0-9]{64}$/.test(pending.transfer.digest))) {
			bad();
		}
		validateFiles(pending.source, pending, true);
		for (const file of Object.keys(pending.files)) {
			if (owners.has(file.toLowerCase()) && !Object.hasOwn(state.sources[pending.source]?.files ?? {}, file)) {
				bad();
			}
		}
		for (const [file, digest] of Object.entries(pending.replaced ?? {})) {
			if (!Object.hasOwn(pending.files, file) || !/^[a-f0-9]{64}$/.test(digest)) {
				bad();
			}
		}
	}
}

/** Проверяем каждый компонент, включая папки клиентов и реестра. */
async function safe(root: string, rel: string): Promise<string> {
	const full = path.join(root, rel);
	let current = root;
	for (const part of ['', ...rel.split('/')]) {
		current = path.join(current, part);
		try {
			const stat = await fs.lstat(current);
			if (stat.isSymbolicLink() || !(stat.isDirectory() || stat.isFile())) {
				throw new Error('Проверьте ссылку или тип файла ' + current);
			}
		} catch (error) {
			if (!absent(error)) {
				throw error;
			}
			break;
		}
	}
	return full;
}

async function read(root: string, rel: string): Promise<Buffer | undefined> {
	try {
		return await fs.readFile(await safe(root, rel));
	} catch (error) {
		if (!absent(error)) {
			throw error;
		}
		return undefined;
	}
}

async function loadInstallation(loc: Location): Promise<Location & { record: string; state: Manifest }> {
	let { root, base } = loc;
	let record = manifestName(base);
	let bytes = await read(root, record);
	if (base === destinations.kiro || base === destinations.grok || nested(base)) {
		// До распознавания клиента это был обычный путь с реестром у родителя.
		const parent = path.posix.dirname(base);
		const name = path.posix.basename(base);
		const previous = await read(root, parent + '/' + manifestName(name));
		if (previous) {
			if (bytes) {
				throw new Error('Найдены два реестра для ' + base);
			}
			return loadInstallation({ root: path.join(root, parent), base: name });
		}
	}
	if (!agentRoots.includes(base)) {
		// В первых версиях и реестр, и все его относительные пути находились внутри назначения.
		const legacyRecord = '.1cpt/skills-custom.json';
		const legacyBytes = await read(root, base ? base + '/' + legacyRecord : legacyRecord);
		if (legacyBytes) {
			if (bytes) {
				throw new Error('Найдены два реестра для ' + path.join(root, base) + '. Проверьте обе папки .1cpt.');
			}
			root = path.join(root, base);
			base = '';
			record = legacyRecord;
			bytes = legacyBytes;
		}
	}
	const state: Manifest = bytes ? JSON.parse(bytes.toString()) : { schema: 1, sources: {} };
	validate(state, base, root);
	return { root, base, record, state };
}

export async function status(loc: Location): Promise<Manifest> {
	return (await loadInstallation(loc)).state;
}

function nested(base: string): boolean {
	return legacy.some(folder => base.startsWith(folder + '/'));
}

// Явные назначения .windsurf/skills и другие нестандартные пути имеют реестр внутри папки клиента.
function projectRoot(loc: Location): string | undefined {
	if (agentRoots.includes(loc.base) || nested(loc.base)) {
		return loc.root;
	}
	if (loc.base === 'skills' && legacy.includes(path.basename(loc.root) + '/skills')) {
		return path.dirname(loc.root);
	}
	return undefined;
}

/** Не переносим и не меняем файлы, которыми управляет команда npx skills. */
async function cliSkills(loc: Location): Promise<Set<string>> {
	const root = projectRoot(loc);
	const bytes = root && await read(root, 'skills-lock.json');
	if (!bytes) {
		return new Set();
	}
	const entries = JSON.parse(bytes.toString('utf8'))?.skills;
	if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
		throw new Error('Проверьте файл skills-lock.json');
	}
	return new Set(Object.keys(entries));
}

async function checkCliOwnership(loc: Location, names: string[]): Promise<void> {
	const external = await cliSkills(loc);
	const locked = names.find(id => external.has(id));
	if (locked) {
		throw new Error('Навыком ' + locked + ' управляет Skills CLI. Проверьте skills-lock.json.');
	}
}

/** Собирает пути относительно проекта, включая ещё не записанные файлы прерванных установок. */
async function managedFiles(loc: Location, installing?: Installation): Promise<Set<string>> {
	const result = new Set<string>();
	const root = projectRoot(loc);
	function collect(folder: string, state: Manifest): void {
		for (const entry of [...Object.values(state.sources), state.pending]) {
			for (const file of Object.keys(entry?.files ?? {})) {
				// Клиенты видят и соседние каталоги, даже если их не выбрали в менеджере.
				if (root && installing && file.endsWith('/SKILL.md')) {
					const projectFile = path.relative(root, path.join(folder, file)).split(path.sep).join('/');
					const name = path.posix.basename(path.posix.dirname(projectFile));
					if (installing.names.includes(name) && legacy.some(base => projectFile.startsWith(base + '/'))) {
						throw new Error('Конфликт установок ' + name + '. Проверьте ' + projectFile + '.');
					}
				}
				const relative = path.relative(loc.root, path.join(folder, file));
				result.add(relative.split(path.sep).join('/').toLowerCase());
			}
		}
	}
	if (root) {
		for (const base of ['agents', ...legacy]) {
			const other = location(root, base);
			if (installing && loc.root === other.root && loc.base === other.base) {
				continue;
			}
			if (other.root !== root) {
				await safe(root, base);
			}
			const installation = await loadInstallation(other);
			collect(installation.root, installation.state);
		}
	}
	// Соседние назначения делят папку правил. Даже отсутствующий файл может быть занят.
	for (const folder of new Set([loc.root, root ?? loc.root])) {
		let records;
		try {
			records = await fs.readdir(await safe(folder, '.1cpt'));
		} catch (error) {
			if (absent(error)) {
				continue;
			}
			throw error;
		}
		for (const name of records) {
			const record = '.1cpt/' + name;
			if (/^skills-custom-[a-f0-9]{64}\.json$/.test(name) && (folder !== loc.root || record !== manifestName(loc.base))) {
				const bytes = await read(folder, record);
				if (bytes) {
					collect(folder, JSON.parse(bytes.toString()));
				}
			}
		}
	}
	return result;
}

export async function verify(loc: Location, source: Source): Promise<string[]> {
	const { root, base, state } = await loadInstallation(loc);
	const installed = state.sources[source];
	if (!installed) {
		return [];
	}
	const result = await shadowingSkills(root, base, installed);
	for (const [file, digest] of Object.entries(installed.files)) {
		const current = await read(root, file);
		if (!current || hash(current) !== digest) {
			result.push(file);
		}
	}
	return result;
}

async function write(root: string, rel: string, data: Buffer, replace: boolean): Promise<void> {
	const dest = await safe(root, rel);
	await fs.mkdir(path.dirname(dest), { recursive: true });
	const tmp = dest + '.' + randomUUID() + '.tmp';
	await fs.writeFile(tmp, data, { flag: 'wx' });
	try {
		if (replace) {
			await fs.rename(tmp, dest);
		} else {
			// Публикация без перезаписи: обрыв copyFile оставил бы частичный файл с неизвестной суммой.
			await fs.link(tmp, dest);
		}
	} finally {
		await fs.rm(tmp, { force: true });
	}
}

/** Записывает только проверенные файлы одного источника. Пустой выбор удаляет набор без сети. */
export async function apply(loc: Location, catalog: Catalog, selected: string[], agents?: Agent[]): Promise<void> {
	return withInstallationLock(loc, () => commit(loc, catalog, selected, agents));
}

async function withInstallationLock<T>(loc: Location, work: () => Promise<T>): Promise<T> {
	const key = path.resolve(projectRoot(loc) ?? loc.root).toLowerCase();
	if (busy.has(key)) {
		throw new Error('Дождитесь завершения установки');
	}
	busy.add(key);
	try {
		return await work();
	} finally {
		busy.delete(key);
	}
}

function transferDigest(files: Hashes): string {
	return hash(Buffer.from(JSON.stringify(Object.keys(files).sort().map(file => [file, files[file]]))));
}

// Не подключаем чужие команды и хуки из уже существующей папки плагина.
async function checkPlugin(root: string, source: Source): Promise<void> {
	const manifest = pluginPath(source);
	const dir = path.posix.dirname(manifest);
	for (const [folder, allowed] of [[path.posix.dirname(dir), '.claude-plugin'], [dir, 'plugin.json']]) {
		try {
			const entries = await fs.readdir(await safe(root, folder));
			if (entries.some(file => file !== allowed)) {
				throw new Error('Конфликт в каталоге плагина ' + folder);
			}
		} catch (error) {
			if (!absent(error)) {
				throw error;
			}
		}
	}
}

// Cursor также находит навыки из .claude, даже если пользователь выбрал только Cursor.
// При смене агентов и миграции менеджер сам проверяет и удаляет прежние файлы.
async function shadowingSkills(root: string, base: string, entry: Installation, removing?: Set<string>): Promise<string[]> {
	const agents = entry.agents ?? defaultAgents;
	const cursor = base === destinations.cursor || (base === common && agents.includes('cursor'));
	const folders = cursor ? [common, destinations.claude, destinations.cursor]
		: base === common && agents.includes('claude') ? [destinations.claude] : [];
	const conflicts = [];
	for (const folder of folders) {
		for (const name of entry.names) {
			const file = folder + '/' + name + '/SKILL.md';
			if (!Object.hasOwn(entry.files, file) && !removing?.has(file) && await read(root, file)) {
				conflicts.push(file);
			}
		}
	}
	return conflicts;
}

async function commit(loc: Location, catalog: Catalog, selected: string[], requested?: Agent[], move?: Transfer): Promise<void> {
	const { root, base, record, state: manifest } = await loadInstallation(loc);
	const source = catalog.source;
	const pending = manifest.pending;
	if (pending && pending.source !== source) {
		throw new Error('Сначала завершите установку ' + sources[pending.source].title);
	}
	const names = installationNames(catalog, selected, Boolean(pending));
	if (pending && names.length && JSON.stringify(pending.names) !== JSON.stringify(names)) {
		throw new Error('Сначала завершите прерванную установку');
	}
	await checkCliOwnership(loc, [...names, ...(manifest.sources[source]?.names ?? []), ...(pending?.names ?? [])]);
	const installed = manifest.sources[source];
	const previous = installed?.files ?? {};
	const agents = base === common ? requested ?? (pending ?? manifest.sources[source])?.agents ?? defaultAgents : undefined;
	if (pending && names.length && agents && JSON.stringify(agents) !== JSON.stringify(pending.agents ?? defaultAgents)) {
		throw new Error('Сначала завершите прерванную установку');
	}
	// Явное назначение Kiro/Grok могло хранить реестр внутри .kiro или .grok.
	// Сохраняем его корень, но выбираем формат клиента так же, как при новой установке.
	const local = base === 'skills' && (loc.base === destinations.kiro || loc.base === destinations.grok);
	const relativeFile = (file: string): string => local ? file.slice(file.indexOf('/') + 1) : file;
	// Неполный архив не должен молча удалить уже установленное правило.
	const target = local ? loc.base : base;
	const clients = ruleAgents(target, agents ?? []);
	const priorClients = ruleAgents(target, installed?.agents ?? defaultAgents);
	for (const id of ruleIds(source, names)) {
		if (clients.length && !catalog.rules?.has(id) && priorClients.some(agent => Object.hasOwn(previous, relativeFile(rulePath(agent, id))))) {
			throw new Error('В каталоге отсутствует установленное правило ' + id + '. Проверьте источник.');
		}
	}
	const layout = base === common && !pending ? 'plugin' : pending?.layout;
	const rendered = render(catalog, names, target, root, agents, layout ?? (base === common ? 'copies' : 'shared'));
	const files = local ? new Map([...rendered].map(([file, bytes]) => [relativeFile(file), bytes])) : rendered;
	const entry: Installation = {
		repository: sources[source].repo, version: catalog.version, names, agents, layout,
		files: Object.fromEntries([...files].map(([file, bytes]) => [file, hash(bytes)]))
	};
	const next: Manifest = { schema: 1, sources: { ...manifest.sources, [source]: entry } };
	if (!names.length) {
		delete next.sources[source];
	}
	validate(next, base, root);
	// Не храним в реестре произвольные пути на удаление. При повторе проверяем тот же
	// подтверждённый набор по резервной копии, в том числе если часть уже перенесена.
	const transfer = names.length ? pending?.transfer ?? move : undefined;
	const migrated: Hashes = {};
	if (transfer) {
		const backup = await safe(root, transfer.backup);
		for (const item of await scanLegacy(location(backup), catalog)) {
			if (names.includes(item.name)) {
				Object.assign(migrated, item.files);
			}
		}
		if (transferDigest(migrated) !== transfer.digest) {
			throw new Error('Резервная копия изменилась. Проверьте ' + transfer.backup);
		}
	}
	if (files.has(pluginPath(source))) {
		await checkPlugin(root, source);
	}
	const paths = new Set([...files.keys(), ...Object.keys(previous), ...Object.keys(pending?.files ?? {}), ...Object.keys(migrated)]);
	const changes: [string, string | undefined][] = [];
	const replaced = pending?.replaced ?? Object.fromEntries(Object.entries(migrated).filter(([file]) => files.has(file)));
	const managed = await managedFiles(loc, entry);
	const [conflict] = await shadowingSkills(root, base, entry, paths);
	if (conflict) {
		throw new Error('Конфликт в ' + conflict + '. Проверьте другой экземпляр навыка.');
	}
	for (const file of paths) {
		const relative = path.relative(loc.root, path.join(root, file)).split(path.sep).join('/');
		if (managed.has(relative.toLowerCase())) {
			throw new Error('Конфликт в ' + file + '. Файл принадлежит другой установке.');
		}
		const bytes = await read(root, file);
		const actual = bytes && hash(bytes);
		if (actual && actual !== previous[file] && actual !== pending?.files[file] && actual !== replaced[file] && actual !== migrated[file]) {
			throw new Error('Конфликт в ' + file + '. Сохраните правки и переместите файл перед повтором.');
		}
		if (actual !== entry.files[file] && !(actual && !names.length && actual === replaced[file])) {
			changes.push([file, actual]);
		}
	}
	if (!changes.length && !pending && JSON.stringify(manifest) === JSON.stringify(next)) {
		return;
	}
	loc.assertSaved?.([record, ...changes.map(([file]) => file)].map(file => path.join(root, file)));
	const save = async (state: Manifest): Promise<void> => {
		await write(root, record, Buffer.from(JSON.stringify(state, null, 2) + '\n'), true);
	};
	// Для незавершённой установки не меняем набор до повтора или отмены.
	if (pending && names.length && (Object.keys(pending.files).length !== files.size ||
		Object.entries(pending.files).some(([file, digest]) => entry.files[file] !== digest))) {
		throw new Error('Отмените незавершённую установку перед изменением набора');
	}
	if (!pending) {
		manifest.pending = { source, names, agents, layout, version: entry.version, files: entry.files, replaced, transfer };
		await save(manifest);
	}
	for (const [file, actual] of changes) {
		const current = await read(root, file);
		if ((current && hash(current)) !== actual) {
			throw new Error('Файл изменён во время установки ' + file);
		}
		const data = files.get(file);
		if (data) {
			await write(root, file, data, Boolean(current));
		} else {
			await fs.unlink(await safe(root, file));
		}
	}
	await save(next);
}

export interface Candidate {
	path: string;
	name: string;
	/** Совпавшие с опубликованным содержимым файлы. Пусто при несовпадении. */
	files: Hashes;
}

/** В main пути к скриптам задавались через переменную Claude, в port-agents они уже раскрыты. */
function matchesCcPort(actual: Buffer, expected: Buffer, name: string, base: string): boolean {
	const text = actual.toString()
		.replaceAll('${CLAUDE_SKILL_DIR}/../', common + '/')
		.replaceAll('${CLAUDE_SKILL_DIR}', common + '/' + name)
		.replaceAll(base + '/', common + '/');
	return expected.equals(Buffer.from(text));
}

/** Старый установщик не вёл реестр. Одного имени для миграции недостаточно. */
export async function scanLegacy(loc: Location, catalog: Catalog): Promise<Candidate[]> {
	if (loc.base !== common) {
		return [];
	}
	const external = await cliSkills(loc);
	const known = await managedFiles(loc);
	const result: Candidate[] = [];
	for (const base of legacy) {
		let entries;
		try {
			entries = await fs.readdir(await safe(loc.root, base), { withFileTypes: true });
		} catch (error) {
			if (absent(error)) {
				continue;
			}
			throw error;
		}
		for (const entry of entries) {
			if (!entry.isDirectory() || entry.name.startsWith('.')) {
				continue;
			}
			const folder = base + '/' + entry.name;
			if (known.has(folder.toLowerCase() + '/skill.md')) {
				continue;
			}
			const bytes = await read(loc.root, folder + '/SKILL.md');
			if (!bytes) {
				continue;
			}
			const id = /^---\r?\nname: ([a-z0-9-]+)\r?$/m.exec(bytes.toString())?.[1];
			const name = id && catalog.skills.has(id) ? id : entry.name;
			const files = catalog.skills.get(name);
			if (!files || external.has(name) || external.has(entry.name)) {
				continue;
			}
			const item: Candidate = { path: folder, name, files: {} };
			result.push(item);
			const matched: Hashes = {};
			for (const [file, expected] of files) {
				const rel = folder + '/' + file;
				const actual = file === 'SKILL.md' ? bytes : await read(loc.root, rel);
				if (!actual) {
					break;
				}
				if (!expected.equals(actual) && !(catalog.source === 'cc' && file.endsWith('.md')
					&& matchesCcPort(actual, expected, name, base))) {
					if (file !== 'SKILL.md') {
						break;
					}
					const prefix = base.split('/')[0];
					const old = expected.toString().replaceAll('.claude/', prefix + '/').replaceAll('.claude\\', prefix + '\\');
					const normalize = (s: string): string => s.replaceAll('\r\n', '\n')
						.replace(/^description: "([^"\n]*)"$/m, 'description: $1');
					if (normalize(actual.toString()) !== normalize(old)
						&& hash(actual) !== published[catalog.source + '/' + name]) {
						break;
					}
				}
				matched[rel] = hash(actual);
			}
			if (Object.keys(matched).length === files.size) {
				// Переносим правило лишь вместе с выбранным навыком того же клиента.
				const [client] = ruleAgents(base, []);
				if (client === 'cursor' || client === 'claude' || client === 'copilot') {
					for (const id of ruleIds(catalog.source, [name])) {
						const file = rulePath(client, id, true);
						if (known.has(file.toLowerCase())) {
							continue;
						}
						const actual = await read(loc.root, file);
						const raw = catalog.rules?.get(id);
						if (actual && (hash(actual) === published[catalog.source + '/' + id + '/' + client]
							|| (raw && actual.equals(client === 'cursor' ? raw : ruleBytes(raw, id, client, true))))) {
							matched[file] = hash(actual);
						}
					}
				}
				item.files = matched;
			}
		}
	}
	return result;
}

/** Только после просмотра и явного согласия. Дополнительные файлы остаются на месте. */
export async function migrate(loc: Location, catalog: Catalog, approved: Candidate[], agents?: Agent[], selected?: string[]): Promise<string> {
	return withInstallationLock(loc, () => migrateFiles(loc, catalog, approved, agents, selected));
}

async function migrateFiles(loc: Location, catalog: Catalog, approved: Candidate[], agents?: Agent[], selected?: string[]): Promise<string> {
	const current = await scanLegacy(loc, catalog);
	const matches = approved.filter(item => Object.keys(item.files).length &&
		current.some(now => now.path === item.path && JSON.stringify(now.files) === JSON.stringify(item.files)));
	if (!matches.length || matches.length !== approved.length) {
		throw new Error('Состав изменился. Проверьте старые установки ещё раз.');
	}
	const state = await status(loc);
	if (state.pending) {
		throw new Error('Сначала завершите прерванную установку');
	}
	const names = installationNames(catalog, [...(selected ?? state.sources[catalog.source]?.names ?? []), ...matches.map(item => item.name)]);
	// Проверяем весь набор до резервного копирования и повторно при записи.
	await checkCliOwnership(loc, [...names, ...(state.sources[catalog.source]?.names ?? [])]);
	loc.assertSaved?.(matches.flatMap(item => Object.keys(item.files).map(file => path.join(loc.root, file))));
	const backup = '.1cpt/backup-' + randomUUID();
	const archive = Object.assign({}, ...matches.map(item => item.files)) as Hashes;
	for (const [file, digest] of Object.entries(archive)) {
		const bytes = await read(loc.root, file);
		if (!bytes || hash(bytes) !== digest) {
			throw new Error('Изменился файл ' + file);
		}
		await write(loc.root, backup + '/' + file, bytes, false);
	}
	await commit(loc, catalog, names, agents, { backup, digest: transferDigest(archive) });
	return backup;
}
