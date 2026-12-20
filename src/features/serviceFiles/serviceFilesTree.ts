/**
 * Дерево панели «1С: Служебные файлы».
 *
 * Щелчок по отсутствующей строке только создаёт файл. Щелчок по профилю запуска,
 * файлу Vanessa Runner и окружению выбирает их, по остальным строкам открывает файл:
 * профиль, хуки и пайплайны своим редактором, остальные текстом. VS Code присылает
 * команду строки на каждый щелчок, поэтому выбранная строка второй щелчок пропускает.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { currentRoot, isOneScriptProject, onDidChangeCurrentProject, onDidChangeProjects, projectByRoot, workspaceFolderOf } from '../../shared/workspaceProjects';
import { isOneCProjectKind, type ProjectKind } from '../../shared/projectKind';
import { projectStructureDirectories } from '../../shared/projectStructure';
import { SERVICE_FILES_EXPANDED_GROUPS_STATE, projectMemento } from '../../shared/projectState';
import { detectSettingsFormat, parseEnvFileName, type SettingsFileFormat, type SettingsSchema } from '../../shared/envProfiles';
import { readSettingsJsonSync } from '../../shared/settingsJson';
import { parseEnvironmentFileName, BASE_DOTENV_FILE } from '../../shared/environments';
import { getServiceFileSpec, resolveLaunchProfileSpec, serviceFileLabel, serviceFilesFor } from './registry';
import { canRecreateServiceFile } from './recreate';
import { referencedSettingFiles } from '../testing/projectTestConfig';
import { readPipelines } from '../../shared/pipelines/pipelineFile';
import { PIPELINE_TEMPLATE_ID_PREFIX } from '../../shared/pipelines/pipelineTemplates';
import { oneScriptTasksDirectory } from '../../shared/oneScriptLayout';
import { ADD_PROJECT_TASKS_TITLE, projectTaskTemplates, readOneScriptTaskFiles } from '../../shared/oneScriptTaskTemplates';
import {
	BUILD_KINDS,
	pathIsNotable,
	classifyServiceFile,
	environmentFileRows,
	LOCAL_DOTENV_FILE,
	profileFileRows,
	rowsOf,
	sortServiceRows,
	vrunnerFileRows,
	scanServiceFiles,
	variantPath,
	type DiscoveredServiceFile,
	type ServiceFileKind,
	type ServiceFileRow,
} from './catalog';
import { CURSOR_MCP, VSCODE_MCP, bslMcpState, debugMcpState } from './bslMcp';
import { getAdd1cptSkillsCommandName } from '../tools/commandNames';

/** Группа дерева: вид файла или сборная группа. */
type ServiceGroupId = ServiceFileKind | 'repo' | 'automation' | 'skills';

/** Группа или файл в дереве. */
class ServiceNode extends vscode.TreeItem {
	readonly group: ServiceGroupId | undefined;
	readonly row: ServiceFileRow | undefined;
	/** Команда, которую повторяет «Пересоздать» у навыков и MCP. */
	recreateCommand?: string;

	constructor(
		label: string,
		group: ServiceGroupId | undefined,
		row: ServiceFileRow | undefined,
		collapsible: vscode.TreeItemCollapsibleState,
		readonly recreateTemplates?: vscode.Command
	) {
		super(label, collapsible);
		this.group = group;
		this.row = row;
		if (recreateTemplates) {
			this.contextValue = 'serviceFileRecreatable';
		}
	}
}

const GROUPS: { id: ServiceGroupId; label: string; icon: string }[] = [
	{ id: 'profile', label: 'Профиль запуска', icon: 'rocket' },
	{ id: 'environment', label: 'Окружение', icon: 'variable-group' },
	{ id: 'repo', label: 'Репозиторий', icon: 'source-control' },
	{ id: 'automation', label: 'Автоматизация', icon: 'run-all' },
	{ id: 'skills', label: 'Навыки и AI', icon: 'sparkle' },
	{ id: 'vrunner', label: 'Vanessa Runner', icon: 'rocket' },
	{ id: 'vanessa', label: 'Vanessa Automation', icon: 'beaker' },
	{ id: 'xunit', label: 'xUnit', icon: 'beaker' },
	{ id: 'yaxunit', label: 'YAxUnit', icon: 'beaker' },
	{ id: 'syntax', label: 'Синтаксический контроль', icon: 'beaker' },
];

/**
 * Дерево служебных файлов текущего проекта.
 */
export class ServiceFilesTreeProvider implements vscode.TreeDataProvider<ServiceNode>, vscode.Disposable {
	private readonly onDidChange = new vscode.EventEmitter<void>();
	readonly onDidChangeTreeData = this.onDidChange.event;
	private readonly disposables: vscode.Disposable[] = [];
	private watcher: vscode.Disposable | undefined;
	private watchTimer: ReturnType<typeof setTimeout> | undefined;
	private discovered: DiscoveredServiceFile[] = [];
	private missingStructure: readonly string[] = [];
	private linkedFiles = new Set<string>();
	private profileLabel = '';
	private rootNodes: ServiceNode[] | undefined;
	private readonly files = new Map<string, ServiceNode>();
	private readonly groupChildren = new Map<string, ServiceNode[]>();

	constructor(private readonly vrunner: VRunnerManager) {
		this.disposables.push(
			this.vrunner.onDidChangeActiveEnvProfile(() => this.refresh()),
			this.vrunner.onDidChangeActiveEnvironment(() => this.refresh()),
			onDidChangeProjects(() => this.refresh()),
			onDidChangeCurrentProject(() => {
				this.watch(currentRoot());
				this.refresh();
			}),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration('1c-platform-tools.path.onescriptTasks')) {
					this.watch(currentRoot());
					this.refresh();
				}
			}),
			vscode.workspace.onDidCreateFiles((event) => {
				if (event.files.some((uri) => this.affectsTree(uri))) {
					this.scheduleRefresh();
				}
			}),
			vscode.workspace.onDidDeleteFiles((event) => {
				if (event.files.some((uri) => this.affectsTree(uri))) {
					this.scheduleRefresh();
				}
			}),
			vscode.workspace.onDidRenameFiles((event) => {
				if (event.files.some((entry) => this.affectsTree(entry.oldUri) || this.affectsTree(entry.newUri))) {
					this.scheduleRefresh();
				}
			}),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration('language-1c-bsl') || event.affectsConfiguration('debugmcp')) {
					this.scheduleRefresh();
				}
			}),
			new vscode.Disposable(() => this.watcher?.dispose())
		);
		this.watch(currentRoot());
	}

	refresh(): void {
		this.rootNodes = undefined;
		this.files.clear();
		this.groupChildren.clear();
		this.onDidChange.fire();
	}

	getParent(element: ServiceNode): ServiceNode | undefined {
		if (!element.row || !element.group) {
			return undefined;
		}
		return this.rootNodes?.find((node) => node.group === element.group && !node.row);
	}

	/** Строка дерева для открытого файла. Дерево при этом заполняется. */
	async nodeFor(relPath: string): Promise<ServiceNode | undefined> {
		const roots = await this.getChildren();
		const known = this.files.get(relPath);
		if (known) {
			return known;
		}
		const parent = roots.find((node) => node.group === parentGroupOf(relPath) && !node.row);
		if (!parent) {
			return undefined;
		}
		await this.getChildren(parent);
		return this.files.get(relPath);
	}

	/** Запоминает раскрытие группы в состоянии текущего проекта. */
	rememberExpanded(element: unknown, expanded: boolean): Thenable<void> {
		if (!(element instanceof ServiceNode) || element.row || !element.group) {
			return Promise.resolve();
		}
		const root = currentRoot();
		const current = expandedGroups(root);
		if (expanded) {
			current.add(element.group);
		} else {
			current.delete(element.group);
		}
		return projectMemento(root).update(SERVICE_FILES_EXPANDED_GROUPS_STATE, [...current]);
	}

	dispose(): void {
		if (this.watchTimer !== undefined) {
			clearTimeout(this.watchTimer);
		}
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}

	getTreeItem(element: ServiceNode): vscode.TreeItem {
		return element;
	}

	async getChildren(element?: ServiceNode): Promise<ServiceNode[]> {
		const root = currentRoot();
		if (!root) {
			void vscode.commands.executeCommand('setContext', BASE_SET_READY, false);
			return [];
		}
		if (!element) {
			if (this.rootNodes) {
				return this.rootNodes;
			}
			await this.load(root);
			this.files.clear();
			this.rootNodes = this.roots(isOneScriptProject(root));
			return this.rootNodes;
		}
		if (element.row) {
			return [];
		}
		const group = element.group;
		if (!group) {
			return [];
		}
		const cached = this.groupChildren.get(group);
		if (cached) {
			return cached;
		}
		const children = await this.groupNodes(group, root);
		this.groupChildren.set(group, children);
		return children;
	}

	private async groupNodes(group: ServiceGroupId, root: string): Promise<ServiceNode[]> {
		if (group === 'skills') {
			return skillsNodes(root);
		}
		if (group === 'repo') {
			const structure = new ServiceNode('Структура проекта', undefined, undefined, vscode.TreeItemCollapsibleState.None);
			structure.iconPath = new vscode.ThemeIcon(this.missingStructure.length === 0 ? 'check' : 'add');
			structure.tooltip = this.missingStructure.length === 0 ? undefined : `Отсутствуют: ${this.missingStructure.join(', ')}`;
			structure.command = { command: '1c-platform-tools.dependencies.initializeProjectStructure', title: 'Структура проекта' };
			return [
				...this.fileNodes('gitignore', 'repo'),
				...this.fileNodes('gitattributes', 'repo'),
				...this.fileNodes('bsl', 'repo'),
				...(isOneScriptProject(root) ? [] : this.fileNodes('objlist', 'repo')),
				...this.fileNodes('packagedef', 'repo'),
				structure,
			];
		}
		if (group === 'automation') {
			const kind = projectByRoot(root)?.kind;
			const installed = (await readPipelines(root)).some((pipeline) => pipeline.id.startsWith(PIPELINE_TEMPLATE_ID_PREFIX));
			const addTemplates = { command: '1c-platform-tools.pipelines.addTemplates', title: 'Типовые пайплайны' };
			const templates = new ServiceNode('1cpt: типовые пайплайны', undefined, undefined,
				vscode.TreeItemCollapsibleState.None, installed ? addTemplates : undefined);
			templates.iconPath = new vscode.ThemeIcon(installed ? 'check' : 'add');
			templates.tooltip = installed ? 'Открыть редактор' : 'Добавить типовые пайплайны';
			templates.command = installed
				? { command: '1c-platform-tools.pipelines.openEditor', title: 'Пайплайны' }
				: addTemplates;
			return [
				...this.fileNodes('hooks', 'automation'), ...this.fileNodes('pipelines', 'automation'),
				templates, ...(isOneCProjectKind(kind) ? [await this.oneScriptTaskTemplatesNode(root, kind)] : []),
			];
		}
		if (group === 'profile' || group === 'environment' || variantPath(group, 'ci')) {
			return [...this.fileNodes(group, group), addNode(group)];
		}
		return this.fileNodes(group, group);
	}

	private async oneScriptTaskTemplatesNode(root: string, kind: Exclude<ProjectKind, 'onescript'>): Promise<ServiceNode> {
		const available = projectTaskTemplates(kind);
		const installed = await readOneScriptTaskFiles(oneScriptTasksDirectory(root))
			.then((tasks) => tasks.some((task) => available.some(({ id }) => id === task.templateId)), () => false);
		const addTasks = { command: '1c-platform-tools.tasks.addOscriptTemplates', title: ADD_PROJECT_TASKS_TITLE };
		const node = new ServiceNode(ADD_PROJECT_TASKS_TITLE, undefined, undefined, vscode.TreeItemCollapsibleState.None,
			installed ? { ...addTasks, arguments: ['recreate'] } : undefined);
		node.iconPath = new vscode.ThemeIcon(installed ? 'check' : 'add');
		node.tooltip = 'Выбрать задачи OneScript для работы с платформой 1С';
		node.command = addTasks;
		return node;
	}

	private roots(oneScript: boolean): ServiceNode[] {
		const open = expandedGroups(currentRoot());
		return GROUPS
			.filter((group) => !(oneScript && BUILD_KINDS.has(group.id as ServiceFileKind)))
			.map((group) => {
				const node = new ServiceNode(
					group.label,
					group.id,
					undefined,
					open.has(group.id)
						? vscode.TreeItemCollapsibleState.Expanded
						: vscode.TreeItemCollapsibleState.Collapsed
				);
				node.iconPath = new vscode.ThemeIcon(group.icon);
				return node;
			});
	}

	private fileNodes(kind: ServiceFileKind, parent: ServiceGroupId): ServiceNode[] {
		const schema = this.vrunner.getActiveSettingsSchema();
		const rows = kind === 'profile'
			? profileFileRows(this.discovered, schema)
			: kind === 'vrunner'
				? this.vrunnerRows(schema)
				: kind === 'environment'
					? environmentFileRows(this.discovered)
					: rowsOf(kind, this.discovered);
		return sortServiceRows(rows).map((row) => this.fileNode(row, schema, parent));
	}

	private fileNode(row: ServiceFileRow, schema: SettingsSchema, parent: ServiceGroupId): ServiceNode {
		const node = new ServiceNode(fileLabel(row, schema), parent, row, vscode.TreeItemCollapsibleState.None);
		this.files.set(row.relPath, node);
		const marks = marksOf(row, selectionOf(this.vrunner), this.linkedFiles, this.profileLabel);
		node.description = [marks, pathIsNotable(row.kind, row.relPath) ? row.relPath : ''].filter((part) => part.length > 0).join(' · ');
		node.iconPath = new vscode.ThemeIcon(row.exists ? 'check' : 'add');
		node.tooltip = databaseTooltip(currentRoot(), row);
		node.contextValue = rowContext(row, schema);
		node.command = rowClickCommand(row, schema);
		return node;
	}

	/** Уже лежащие файлы Vanessa Runner только текущей схемы. Места для новых остаются. */
	private vrunnerRows(schema: SettingsSchema): ServiceFileRow[] {
		const root = currentRoot();
		return vrunnerFileRows(this.discovered, schema, (relPath) => this.vrunnerFormat(root, relPath));
	}

	private vrunnerFormat(root: string | undefined, relPath: string): SettingsFileFormat | undefined {
		if (!root) {
			return undefined;
		}
		try {
			return detectSettingsFormat(readSettingsJsonSync(path.join(root, relPath)));
		} catch {
			return undefined;
		}
	}

	private async load(root: string): Promise<void> {
		this.discovered = await scanServiceFiles(root);
		this.missingStructure = await missingStructurePaths(root, projectByRoot(root)?.kind);
		await this.rememberProfileCalls();
		void vscode.commands.executeCommand('setContext', BASE_SET_READY, baseSetReady(root, this.vrunner.getActiveSettingsSchema()));
	}

	private async rememberProfileCalls(): Promise<void> {
		const { settings, schema } = await this.vrunner.readActiveSettings();
		const files = [...referencedSettingFiles(settings, schema), this.vrunner.linkedVrunnerFile()];
		this.linkedFiles = new Set(files.filter((file): file is string => file !== undefined).map(servicePathKey));
		this.profileLabel = this.linkedFiles.size > 0 ? this.vrunner.launchSummary().profile.label : '';
	}

	private affectsTree(uri: vscode.Uri): boolean {
		const root = currentRoot();
		if (!root || uri.scheme !== 'file') {
			return false;
		}
		const rel = path.relative(root, uri.fsPath).replace(/\\/g, '/');
		return rel === '.1cpt' || rel.startsWith('.1cpt/') || STRUCTURE_DIRECTORIES.has(rel) || classifyServiceFile(rel) !== undefined
			|| AGENT_CONFIG_FILES.has(rel) || skillMarkerPath(rel);
	}

	private watch(root: string | undefined): void {
		this.watcher?.dispose();
		this.watcher = undefined;
		if (!root) {
			return;
		}
		const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(
			root,
			`{**/vrunner*.json,**/VAParams*.json,**/xUnitParams*.json,**/yaxunit*.json,**/vanessaConf.json,**/syntax-check*.txt,**/.env*,**/env*.json,**/autumn-properties*.json,.gitignore,.gitattributes,.bsl-language-server.json,packagedef,.1cpt,**/.1cpt/**,.cursor/skills/**/SKILL.md,.github/skills/**/SKILL.md,.github/copilot/skills/**/SKILL.md,.claude/skills/**/SKILL.md,${[...AGENT_CONFIG_FILES, ...STRUCTURE_DIRECTORIES].join(',')}}`
		));
		const refresh = (): void => this.scheduleRefresh();
		const taskWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(
			oneScriptTasksDirectory(root), '{*.[oO][sS],oscript.cfg}'
		));
		this.watcher = vscode.Disposable.from(
			watcher,
			taskWatcher,
			taskWatcher.onDidCreate(refresh),
			taskWatcher.onDidChange(refresh),
			taskWatcher.onDidDelete(refresh),
			watcher.onDidCreate(refresh),
			watcher.onDidChange(refresh),
			watcher.onDidDelete(refresh)
		);
	}

	/** Появление, правка и удаление файла сами обновляют отметки в дереве. */
	private scheduleRefresh(): void {
		if (this.watchTimer !== undefined) {
			clearTimeout(this.watchTimer);
		}
		this.watchTimer = setTimeout(() => {
			this.watchTimer = undefined;
			this.refresh();
		}, 200);
	}
}

const BASE_SET_READY = '1c-platform-tools.serviceFiles.baseSetReady';

/** Конфиги MCP агентов: в них записан сервер BSL LS. */
const AGENT_CONFIG_FILES = new Set([CURSOR_MCP.relPath, VSCODE_MCP.relPath]);

/** Каталоги шаблона у проектов всех видов: их появление и удаление меняет отметку структуры. */
const STRUCTURE_DIRECTORIES = new Set([...projectStructureDirectories('designer'), ...projectStructureDirectories('onescript')]);

async function missingStructurePaths(root: string, kind: ProjectKind | undefined): Promise<string[]> {
	const dirs = projectStructureDirectories(kind);
	const present = await Promise.all(dirs.map((dir) => fs.promises.stat(path.join(root, dir)).then((stat) => stat.isDirectory(), () => false)));
	const missing = dirs.filter((_, index) => !present[index]);
	if (isOneCProjectKind(kind)) {
		const config = path.join(oneScriptTasksDirectory(root), 'oscript.cfg');
		if (!await fs.promises.stat(config).then((stat) => stat.isFile(), () => false)) {
			missing.push(path.relative(root, config));
		}
	}
	return missing;
}

/** Раскрытые группы проекта. Пока человек ничего не раскрывал, групп в списке нет. */
function expandedGroups(root: string | undefined): Set<string> {
	const saved = projectMemento(root).get<unknown>(SERVICE_FILES_EXPANDED_GROUPS_STATE);
	if (!Array.isArray(saved)) {
		return new Set();
	}
	return new Set(saved.filter((id): id is string => typeof id === 'string'));
}

function baseSetReady(root: string, schema: SettingsSchema): boolean {
	const oneScript = isOneScriptProject(root);
	return serviceFilesFor(oneScript)
		.filter((spec) => spec.recommended)
		.every((spec) => {
			const relPath = spec.id === 'launchProfile' ? resolveLaunchProfileSpec(schema, oneScript).relPath : spec.relPath;
			return fs.existsSync(path.join(root, relPath));
		});
}

function parentGroupOf(relPath: string): ServiceGroupId | undefined {
	const kind = classifyServiceFile(relPath);
	if (!kind) {
		return undefined;
	}
	if (kind === 'gitignore' || kind === 'gitattributes' || kind === 'bsl' || kind === 'packagedef' || kind === 'objlist') {
		return 'repo';
	}
	if (kind === 'hooks' || kind === 'pipelines') {
		return 'automation';
	}
	return kind;
}

/** Каталоги навыков агентов в папке рабочей области. */
const SKILL_PLACES = ['.cursor/skills', '.github/skills', '.github/copilot/skills', '.claude/skills'];

/** Команды группы «Навыки и AI»: MCP и навыки для агента. */
function skillsNodes(root: string): ServiceNode[] {
	const oneScript = isOneScriptProject(root);
	const bsl = bslMcpState(root);
	const debugMcp = debugMcpState(root);
	const skills = getAdd1cptSkillsCommandName();
	const nodes = [
		mcpSetupNode('Настроить MCP для Cursor', '1c-platform-tools.mcp.configureCursor', cursorMcpReady(root), cursorMcpPath(root)),
		mcpSetupNode('Настроить MCP для BSL Language Server', '1c-platform-tools.mcp.configureBslLanguageServer', bsl.enabled, bsl.configPath, bsl.enabled ? bsl.url : undefined),
		mcpSetupNode('Настроить MCP для DebugMCP', '1c-platform-tools.mcp.configureDebugMcp', debugMcp.enabled, debugMcp.configPath, debugMcp.enabled ? debugMcp.url : undefined),
		commandNode(skills.title, skills.id, skillReady(root, '1c-platform-tools')),
	];
	if (!oneScript) {
		nodes.push(commandNode('Добавить навыки разработки 1С (cc-1c-skills)', '1c-platform-tools.skills.addDevSkills', skillReady(root, 'cf-edit')));
	}
	nodes.push(commandNode('Добавить навыки OneScript', '1c-platform-tools.skills.addOnescript', skillReady(root, 'onescript')));
	if (!oneScript) {
		nodes.push(
			commandNode('Добавить навыки Vanessa Automation', '1c-platform-tools.skills.addVanessaAutomation', skillReady(root, 'vanessa-automation')),
			commandNode('Добавить навыки YAxUnit', '1c-platform-tools.skills.addYaxunit', skillReady(root, 'yaxunit')),
			commandNode('Добавить навыки xUnit', '1c-platform-tools.skills.addXunit', skillReady(root, 'xunit')),
		);
	}
	return nodes;
}

/** Навык уже лежит в каталоге агента. */
function skillReady(root: string, folder: string): boolean {
	const base = workspaceFolderOf(root)?.uri.fsPath ?? root;
	return SKILL_PLACES.some((place) => fs.existsSync(path.join(base, place, folder, 'SKILL.md')));
}

/** Файл настроек MCP Cursor. */
function cursorMcpPath(root: string): string | undefined {
	const folder = workspaceFolderOf(root);
	return folder ? path.join(folder.uri.fsPath, CURSOR_MCP.relPath) : undefined;
}

/** В конфиге Cursor уже записан сервер 1c-platform-tools. */
function cursorMcpReady(root: string): boolean {
	const configPath = cursorMcpPath(root);
	if (!configPath) {
		return false;
	}
	try {
		const doc = readSettingsJsonSync(configPath);
		const servers = doc !== null && typeof doc === 'object' ? (doc as { mcpServers?: unknown }).mcpServers : undefined;
		return servers !== null && typeof servers === 'object' && 'mcp-1c-platform-tools' in servers;
	} catch {
		return false;
	}
}

/** Путь SKILL.md в каталоге агента: его появление меняет отметку строки. */
function skillMarkerPath(rel: string): boolean {
	return /^(?:\.cursor\/skills|\.claude\/skills|\.github\/skills|\.github\/copilot\/skills)\/[^/]+\/SKILL\.md$/i.test(rel);
}

/**
 * Строка настройки MCP.
 *
 * Пока записи нет, щелчок её создаёт. У созданной щелчок открывает файл настроек,
 * «Пересоздать» записывает сервер заново.
 */
function mcpSetupNode(label: string, configureCommand: string, ready: boolean, configPath: string | undefined, tooltip?: string): ServiceNode {
	const node = new ServiceNode(label, undefined, undefined, vscode.TreeItemCollapsibleState.None);
	node.iconPath = new vscode.ThemeIcon(ready ? 'check' : 'add');
	node.tooltip = tooltip;
	node.command = ready && configPath
		? { command: 'vscode.open', title: 'Открыть', arguments: [vscode.Uri.file(configPath)] }
		: { command: configureCommand, title: label };
	if (ready) {
		node.contextValue = 'serviceFileRecreatable';
		node.recreateCommand = configureCommand;
	}
	return node;
}

/** Строка команды: щелчок выполняет её, у уже подключённого есть «Пересоздать». */
function commandNode(label: string, command: string, ready: boolean): ServiceNode {
	const node = new ServiceNode(label, undefined, undefined, vscode.TreeItemCollapsibleState.None);
	node.iconPath = new vscode.ThemeIcon(ready ? 'check' : 'add');
	node.command = { command, title: label };
	if (ready) {
		node.contextValue = 'serviceFileRecreatable';
		node.recreateCommand = command;
	}
	return node;
}

function addNode(kind: ServiceFileKind): ServiceNode {
	const node = new ServiceNode(addLabel(kind), undefined, undefined, vscode.TreeItemCollapsibleState.None);
	node.iconPath = new vscode.ThemeIcon('add');
	node.command = addCommand(kind);
	return node;
}

function addLabel(kind: ServiceFileKind): string {
	switch (kind) {
		case 'profile':
			return 'Создать профиль…';
		case 'environment':
			return 'Создать окружение…';
		default:
			return 'Другое имя…';
	}
}

function addCommand(kind: ServiceFileKind): vscode.Command {
	switch (kind) {
		case 'profile':
			return { command: '1c-platform-tools.env.createProfile', title: 'Создать профиль' };
		case 'environment':
			return { command: '1c-platform-tools.env.createEnvironment', title: 'Создать окружение' };
		case 'vrunner':
			return { command: '1c-platform-tools.serviceFiles.addVrunner', title: addLabel(kind) };
		case 'vanessa':
			return { command: '1c-platform-tools.serviceFiles.addVanessa', title: addLabel(kind) };
		case 'xunit':
			return { command: '1c-platform-tools.serviceFiles.addXunit', title: addLabel(kind) };
		case 'yaxunit':
			return { command: '1c-platform-tools.serviceFiles.addYaxunit', title: addLabel(kind) };
		case 'gitignore':
		case 'gitattributes':
		case 'packagedef':
		case 'objlist':
		case 'hooks':
		case 'pipelines':
		case 'syntax':
		case 'bsl':
			return { command: '1c-platform-tools.serviceFiles.addVariant', title: addLabel(kind) };
		default: {
			const unknown: never = kind;
			return unknown;
		}
	}
}

function fileLabel(row: ServiceFileRow, schema: SettingsSchema): string {
	const name = row.relPath.split('/').pop() ?? row.relPath;
	switch (row.kind) {
		case 'profile': {
			const parsed = parseEnvFileName(name, schema);
			if (!parsed) {
				return name;
			}
			return parsed.isBase ? launchProfileLabel() : parsed.label;
		}
		case 'environment':
			if (name === BASE_DOTENV_FILE) {
				return getServiceFileSpec('environment')?.label ?? 'Осн. настройка окружения';
			}
			if (name === LOCAL_DOTENV_FILE) {
				return 'Локально';
			}
			return parseEnvironmentFileName(name) ?? name;
		case 'gitignore':
		case 'gitattributes':
		case 'packagedef':
		case 'objlist':
		case 'hooks':
		case 'pipelines':
		case 'vrunner':
		case 'vanessa':
		case 'xunit':
		case 'yaxunit':
		case 'syntax':
		case 'bsl':
			return serviceFileLabel(name);
		default: {
			const neverKind: never = row.kind;
			return neverKind;
		}
	}
}

function databaseTooltip(root: string | undefined, row: ServiceFileRow): string {
	if (!root || !row.exists || (row.kind !== 'profile' && row.kind !== 'vrunner')) {
		return row.relPath;
	}
	const own = ibConnectionOf(readSettingsQuiet(path.join(root, row.relPath)));
	return own ? `${row.relPath}\nБаза: ${own}` : `${row.relPath}\nБаза не задана`;
}

function readSettingsQuiet(fullPath: string): unknown {
	try {
		return readSettingsJsonSync(fullPath);
	} catch {
		return undefined;
	}
}

function ibConnectionOf(doc: unknown): string | undefined {
	if (typeof doc !== 'object' || doc === null) {
		return undefined;
	}
	const record = doc as { vrunner?: { ibconnection?: unknown }; default?: { '--ibconnection'?: unknown } };
	const v3 = record.vrunner?.ibconnection;
	if (typeof v3 === 'string' && v3.trim().length > 0) {
		return v3.trim();
	}
	const v2 = record.default?.['--ibconnection'];
	if (typeof v2 === 'string' && v2.trim().length > 0) {
		return v2.trim();
	}
	return undefined;
}

function launchProfileLabel(): string {
	return getServiceFileSpec('launchProfile')?.label ?? 'Осн. профиль запуска';
}

/** Выбранные файлы: профиль запуска и окружение. */
export interface ServiceSelection {
	profile: string;
	environmentFile: string;
}

function selectionOf(vrunner: VRunnerManager): ServiceSelection {
	const id = vrunner.activeEnvironment().id;
	return {
		profile: vrunner.getActiveEnvFile().replace(/\\/g, '/'),
		environmentFile: id ? `.env.${id}` : BASE_DOTENV_FILE,
	};
}

/** Выбор профиля, файла Vanessa Runner или окружения; undefined, если выбирать в строке нечего. */
function selectCommand(row: ServiceFileRow, schema: SettingsSchema): vscode.Command | undefined {
	if (!row.exists) {
		return undefined;
	}
	if (row.kind === 'profile') {
		const parsed = parseEnvFileName(path.posix.basename(row.relPath), schema);
		return parsed ? { command: '1c-platform-tools.env.selectProfile', title: 'Выбрать', arguments: [parsed.id] } : undefined;
	}
	if (row.kind === 'vrunner') {
		return { command: '1c-platform-tools.env.selectProfile', title: 'Выбрать', arguments: [row.relPath] };
	}
	if (row.kind === 'environment' && row.relPath !== LOCAL_DOTENV_FILE) {
		const id = row.relPath === BASE_DOTENV_FILE ? '' : parseEnvironmentFileName(path.posix.basename(row.relPath));
		return id === undefined ? undefined : { command: '1c-platform-tools.env.selectEnvironment', title: 'Выбрать', arguments: [id] };
	}
	return undefined;
}

function isSelected(row: ServiceFileRow, selection: ServiceSelection): boolean {
	return row.kind === 'environment' ? row.relPath === selection.environmentFile : row.relPath === selection.profile;
}

/**
 * Что делает щелчок по строке.
 *
 * @param row - Строка с наличием файла на диске
 * @param schema - Схема настроек установленного vanessa-runner
 * @param selection - Выбранные профиль и окружение
 * @returns Команда; undefined, если строка уже выбрана
 */
export function clickCommand(row: ServiceFileRow, schema: SettingsSchema, selection: ServiceSelection): vscode.Command | undefined {
	if (!row.exists) {
		return createCommand(row);
	}
	const select = selectCommand(row, schema);
	if (select) {
		return isSelected(row, selection) ? undefined : select;
	}
	return openCommand(row, schema);
}

/** Признаки строки для меню: файл лежит, щелчок выбирает, есть шаблон для пересоздания. */
function rowContext(row: ServiceFileRow, schema: SettingsSchema): string | undefined {
	if (!row.exists) {
		return undefined;
	}
	return [
		'serviceFile',
		selectCommand(row, schema) ? 'serviceFileSelectable' : '',
		canRecreateServiceFile(row.relPath, isOneScriptProject(currentRoot())) ? 'serviceFileRecreatable' : '',
	].filter((part) => part.length > 0).join(' ');
}

/** Строка панели под узлом дерева. */
export function serviceRowOf(element: unknown): ServiceFileRow | undefined {
	return element instanceof ServiceNode ? element.row : undefined;
}

/** Команда пересоздания для строки установленных шаблонов. */
export function templateRecreationOf(element: unknown): vscode.Command | undefined {
	return element instanceof ServiceNode ? element.recreateTemplates : undefined;
}

/** Команда «Пересоздать» у уже подключённого навыка или MCP. */
export function recreateCommandOf(element: unknown): { command: string; title: string } | undefined {
	if (!(element instanceof ServiceNode) || !element.recreateCommand) {
		return undefined;
	}
	const title = typeof element.label === 'string' ? element.label : element.recreateCommand;
	return { command: element.recreateCommand, title };
}

/**
 * «Открыть» в строке и в меню: профиль, хуки и пайплайны своим редактором, остальные файлы текстом.
 *
 * @param element - Строка панели
 */
export async function openServiceFile(element: unknown): Promise<void> {
	const row = serviceRowOf(element);
	const root = currentRoot();
	if (!row || !root || !fs.existsSync(path.join(root, row.relPath))) {
		return;
	}
	const action = openCommand(row, VRunnerManager.getInstance().getActiveSettingsSchema());
	await vscode.commands.executeCommand(action.command, ...(action.arguments ?? []));
}

function marksOf(
	row: ServiceFileRow,
	selection: ServiceSelection,
	linkedFiles: ReadonlySet<string>,
	profileLabel: string,
): string {
	if (row.exists && (row.kind === 'profile' || row.kind === 'vrunner') && row.relPath === selection.profile) {
		return 'выбран';
	}
	if (row.exists && row.kind === 'environment' && row.relPath === selection.environmentFile) {
		return 'выбрано';
	}
	if (profileLabel.length > 0 && linkedFiles.has(servicePathKey(row.relPath))) {
		return profileLabel;
	}
	return '';
}

function servicePathKey(file: string): string {
	return file.replace(/\\/g, '/').replace(/^\.\//, '');
}

const CREATE_ONLY = { createOnly: true };

/** Команды строк, уже зарегистрированные. Повторная регистрация того же пути не нужна. */
const rowCommands = new Set<string>();

/**
 * Щелчок по строке. Путь записан в имени команды, без аргументов.
 *
 * @param row - Строка, по которой щёлкают
 * @param schema - Схема настроек установленного vanessa-runner
 */
function rowClickCommand(row: ServiceFileRow, schema: SettingsSchema): vscode.Command {
	const id = `1c-platform-tools.serviceFiles.row.${Buffer.from(row.relPath, 'utf8').toString('base64url')}`;
	if (!rowCommands.has(id)) {
		rowCommands.add(id);
		const relPath = row.relPath;
		const kind = row.kind;
		vscode.commands.registerCommand(id, () => clickServiceRow(relPath, kind));
	}
	const title = !row.exists ? 'Создать' : selectCommand(row, schema) ? 'Выбрать' : 'Открыть';
	return { command: id, title };
}

/** Наличие файла и выбор смотрит в момент щелчка, а не в устаревшей строке. */
async function clickServiceRow(relPath: string, kind: ServiceFileKind): Promise<void> {
	const root = currentRoot();
	if (!root) {
		return;
	}
	const vrunner = VRunnerManager.getInstance();
	const normalized = relPath.replace(/\\/g, '/');
	const row: ServiceFileRow = { kind, relPath: normalized, exists: fs.existsSync(path.join(root, normalized)) };
	const action = clickCommand(row, vrunner.getActiveSettingsSchema(), selectionOf(vrunner));
	if (action) {
		await vscode.commands.executeCommand(action.command, ...(action.arguments ?? []));
	}
}

function createCommand(row: ServiceFileRow): vscode.Command {
	if (row.kind === 'environment' && (row.relPath === BASE_DOTENV_FILE || row.relPath === LOCAL_DOTENV_FILE)) {
		const local = row.relPath === LOCAL_DOTENV_FILE;
		return {
			command: '1c-platform-tools.serviceFiles.ensure',
			title: 'Окружение',
			arguments: [local ? 'environmentLocal' : 'environment', CREATE_ONLY],
		};
	}
	if (row.kind === 'profile') {
		return { command: '1c-platform-tools.serviceFiles.ensure', title: 'Профиль', arguments: ['launchProfile', CREATE_ONLY] };
	}
	if (row.kind === 'packagedef') {
		return { command: '1c-platform-tools.dependencies.initializePackagedef', title: 'packagedef', arguments: [currentRoot()] };
	}
	return { command: '1c-platform-tools.serviceFiles.createBuildFile', title: 'Создать', arguments: [row.relPath, CREATE_ONLY] };
}

function openCommand(row: ServiceFileRow, schema: SettingsSchema): vscode.Command {
	const uri = vscode.Uri.file(path.join(currentRoot() ?? '', row.relPath));
	if (row.kind === 'hooks') {
		return { command: '1c-platform-tools.hooks.openEditor', title: 'Хуки' };
	}
	if (row.kind === 'pipelines') {
		return { command: '1c-platform-tools.pipelines.openEditor', title: 'Пайплайны' };
	}
	if (row.kind === 'profile' && parseEnvFileName(path.posix.basename(row.relPath), schema)) {
		return { command: 'vscode.openWith', title: 'Редактор', arguments: [uri, '1c-platform-tools.profileEditor'] };
	}
	if (row.kind === 'environment' && (row.relPath === BASE_DOTENV_FILE || row.relPath === LOCAL_DOTENV_FILE)) {
		const local = row.relPath === LOCAL_DOTENV_FILE;
		return {
			command: '1c-platform-tools.serviceFiles.ensure',
			title: 'Окружение',
			arguments: [local ? 'environmentLocal' : 'environment'],
		};
	}
	return { command: 'vscode.open', title: 'Открыть', arguments: [uri] };
}
