import * as path from 'node:path';
import * as vscode from 'vscode';
import { isAgentOptions, agentInteractiveError } from '../../shared/agentGate';
import { inCurrentProject } from '../../commands/projectScope';
import { logger } from '../../shared/logger';
import { OscriptTasksCommands } from '../../commands/oscriptTasksCommands';
import { SetVersionCommands } from '../../commands/setVersionCommands';
import { WorkspaceTasksCommands } from '../../commands/workspaceTasksCommands';
import { PlatformTreeDataProvider } from './treeViewProvider';
import { favoriteKey, favoritesFromElsewhere, mergeFavorites, type TreeGroup, type TreeProjectTrait } from './treeStructure';
import { ADD_OSCRIPT_TASK, getPickableCommandsByGroup, getFavorites, setFavorites, type FavoriteEntry } from './favorites';
import {
	getHideableToolGroups,
	getHiddenToolGroups,
	setHiddenToolGroups,
	syncHiddenToolGroupsContext,
} from './toolsGroupVisibility';
import { notifyQuiet } from '../../shared/notify';
import { readPipelines } from '../../shared/pipelines/pipelineFile';
import type { Pipeline } from '../../shared/pipelines/pipelineTypes';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { withWorkspaceTrust } from '../../shared/workspaceTrust';
import { currentProject } from '../../shared/workspaceProjects';

const log = logger.scope('ui');

type FavoritesSelectableItem = vscode.QuickPickItem & {
	command: string;
	title: string;
	groupLabel: string;
	sectionType: string;
	arguments?: unknown[];
};

type GroupVisibilityItem = vscode.QuickPickItem & {
	sectionType: string;
};

export interface RegisterMainTreeCommandsParams {
	context: vscode.ExtensionContext;
	treeDataProvider: PlatformTreeDataProvider;
	isProjectRef: { current: boolean };
	showNot1CProjectMessage: () => void;
	setVersionCommands: SetVersionCommands;
	oscriptTasksCommands: OscriptTasksCommands;
	workspaceTasksCommands: WorkspaceTasksCommands;
}

async function pushSetVersionDynamicItems(
	items: vscode.QuickPickItem[],
	group: TreeGroup,
	favoriteKeys: Set<string>,
	setVersionCommands: SetVersionCommands
): Promise<void> {
	items.push({ label: '🏷️ Внешнего отчёта', kind: vscode.QuickPickItemKind.Separator });
	const reports = await setVersionCommands.getReportNames();
	for (const name of reports) {
		const command = '1c-platform-tools.epf.setVersionReport';
		const args = [name];
		items.push({
			label: `🏷️ Отчёт: ${name}`,
			description: command,
			picked: favoriteKeys.has(`${command}|${JSON.stringify(args)}`),
			command,
			title: name,
			groupLabel: group.groupLabel,
			sectionType: group.sectionType,
			arguments: args,
		} as FavoritesSelectableItem);
	}
	items.push({ label: '🏷️ Внешней обработки', kind: vscode.QuickPickItemKind.Separator });
	const processors = await setVersionCommands.getProcessorNames();
	for (const name of processors) {
		const command = '1c-platform-tools.epf.setVersionProcessor';
		const args = [name];
		items.push({
			label: `🏷️ Обработка: ${name}`,
			description: command,
			picked: favoriteKeys.has(`${command}|${JSON.stringify(args)}`),
			command,
			title: name,
			groupLabel: group.groupLabel,
			sectionType: group.sectionType,
			arguments: args,
		} as FavoritesSelectableItem);
	}
}

/** Аргументы запуска цепочки: команда принимает идентификатор или название. */
export function pipelineRunArguments(pipelineId: string): unknown[] {
	return [{ pipeline: pipelineId }];
}

/**
 * Пункты списка избранного для цепочек проекта: избранная цепочка запускается одним кликом.
 */
export function buildPipelineFavoriteItems(
	pipelines: Pipeline[],
	favoriteKeys: Set<string>
): vscode.QuickPickItem[] {
	if (pipelines.length === 0) {
		return [];
	}
	const items: vscode.QuickPickItem[] = [
		{ label: 'Автоматизация', kind: vscode.QuickPickItemKind.Separator },
	];
	for (const pipeline of pipelines) {
		const command = '1c-platform-tools.pipelines.run';
		const args = pipelineRunArguments(pipeline.id);
		items.push({
			label: `▶️ ${pipeline.name}`,
			description: command,
			picked: favoriteKeys.has(`${command}|${JSON.stringify(args)}`),
			command,
			title: pipeline.name,
			groupLabel: 'Автоматизация',
			sectionType: 'pipelines',
			arguments: args,
		} as FavoritesSelectableItem);
	}
	return items;
}

async function pushPipelineItems(
	items: vscode.QuickPickItem[],
	favoriteKeys: Set<string>
): Promise<void> {
	const workspaceRoot = VRunnerManager.getInstance().getWorkspaceRoot();
	if (!workspaceRoot) {
		return;
	}
	items.push(...buildPipelineFavoriteItems(await readPipelines(workspaceRoot), favoriteKeys));
}

async function pushOscriptTasksItems(
	items: vscode.QuickPickItem[],
	favoriteKeys: Set<string>,
	oscriptTasksCommands: OscriptTasksCommands
): Promise<void> {
	items.push(
		{ label: ADD_OSCRIPT_TASK.groupLabel, kind: vscode.QuickPickItemKind.Separator },
		{
			...ADD_OSCRIPT_TASK,
			label: `➕ ${ADD_OSCRIPT_TASK.title}`,
			description: ADD_OSCRIPT_TASK.command,
			picked: favoriteKeys.has(favoriteKey(ADD_OSCRIPT_TASK)),
		} as FavoritesSelectableItem
	);
	const tasks = await oscriptTasksCommands.getOscriptTasks();
	for (const task of tasks) {
		const command = '1c-platform-tools.tasks.runOscript';
		const args = [task.name];
		items.push({
			label: `▶️ ${task.name}`,
			description: command,
			picked: favoriteKeys.has(`${command}|${JSON.stringify(args)}`),
			command,
			title: task.name,
			groupLabel: 'Задачи (oscript)',
			sectionType: 'oscriptTasks',
			arguments: args,
		} as FavoritesSelectableItem);
	}
}

function appendStaticGroupCommands(
	items: vscode.QuickPickItem[],
	group: TreeGroup,
	favoriteKeys: Set<string>
): void {
	for (const command of group.commands) {
		items.push({
			label: command.treeLabel,
			description: command.command,
			picked: favoriteKeys.has(`${command.command}|[]`),
			command: command.command,
			title: command.title,
			groupLabel: group.groupLabel,
			sectionType: group.sectionType,
		} as FavoritesSelectableItem);
	}
}

async function buildFavoritesQuickPickItems(
	favoriteKeys: Set<string>,
	setVersionCommands: SetVersionCommands,
	oscriptTasksCommands: OscriptTasksCommands,
	traits: ReadonlySet<TreeProjectTrait>
): Promise<vscode.QuickPickItem[]> {
	const groups = getPickableCommandsByGroup(traits);
	const items: vscode.QuickPickItem[] = [];

	for (const group of groups) {
		items.push({
			label: group.groupLabel,
			kind: vscode.QuickPickItemKind.Separator,
		});
		appendStaticGroupCommands(items, group, favoriteKeys);

		if (group.sectionType === 'setVersion') {
			await pushSetVersionDynamicItems(items, group, favoriteKeys, setVersionCommands);
		}
	}

	// Порядок групп как в дереве: автоматизация идёт перед задачами.
	await pushPipelineItems(items, favoriteKeys);
	await pushOscriptTasksItems(items, favoriteKeys, oscriptTasksCommands);

	return items;
}

function toFavoriteEntries(selected: readonly vscode.QuickPickItem[]): FavoriteEntry[] {
	return (selected as FavoritesSelectableItem[])
		.filter((item) => item.command !== undefined)
		.map((item) => ({
			command: item.command,
			title: item.title,
			groupLabel: item.groupLabel,
			sectionType: item.sectionType,
			arguments: item.arguments,
		}));
}

/**
 * Регистрирует команды главного дерева «1С: Инструменты».
 */
export function registerMainTreeCommands(
	params: RegisterMainTreeCommandsParams
): vscode.Disposable[] {
	const {
		context,
		treeDataProvider,
		isProjectRef,
		showNot1CProjectMessage,
		setVersionCommands,
		oscriptTasksCommands,
		workspaceTasksCommands,
	} = params;

	const refreshCommand = vscode.commands.registerCommand('1c-platform-tools.tools.refresh', async (options?: { silent?: boolean }) => {
		if (!isProjectRef.current) {
			showNot1CProjectMessage();
			return;
		}
		treeDataProvider.refresh();
		if (options?.silent) {
			log.debug('Дерево обновлено');
			return;
		}
		const kind = currentProject()?.kind;
		if (vscode.workspace.isTrusted && (kind === 'designer' || kind === 'onec')) {
			await VRunnerManager.getInstance().getVRunnerVersion(true);
		}
		notifyQuiet('Дерево обновлено');
	});

	const launchViewCommand = vscode.commands.registerCommand('1c-platform-tools.tasks.view', () => {
		if (!isProjectRef.current) {
			showNot1CProjectMessage();
			return;
		}
		treeDataProvider.refresh();
	});

	const launchRunCommand = vscode.commands.registerCommand(
		'1c-platform-tools.tasks.run',
		// Задача и конфигурация запуска описаны в папке рабочей области
		withWorkspaceTrust('1c-platform-tools.tasks.run', inCurrentProject(async (taskLabel: string) => {
			if (!isProjectRef.current) {
				showNot1CProjectMessage();
				return;
			}
			await workspaceTasksCommands.runTask(taskLabel);
		}))
	);

	const oscriptRunCommand = vscode.commands.registerCommand(
		'1c-platform-tools.tasks.runOscript',
		withWorkspaceTrust('1c-platform-tools.tasks.runOscript', inCurrentProject(async (taskName?: unknown) => {
			if (isAgentOptions(taskName)) {
				return agentInteractiveError('Передайте имя задачи строкой.');
			}
			if (!isProjectRef.current) {
				showNot1CProjectMessage();
				return;
			}
			await oscriptTasksCommands.runOscriptTask(typeof taskName === 'string' ? taskName : undefined);
		}))
	);

	const oscriptAddTaskCommand = vscode.commands.registerCommand(
		'1c-platform-tools.tasks.addOscript',
		inCurrentProject(async (arg?: unknown) => {
			if (isAgentOptions(arg)) {
				return agentInteractiveError('Имя файла задачи запрашивается в окне VS Code; создайте файл в tasks/ напрямую.');
			}
			if (!isProjectRef.current) {
				showNot1CProjectMessage();
				return;
			}
			const created = await oscriptTasksCommands.addOscriptTask();
			if (!created) {
				return;
			}
			treeDataProvider.refresh();
			void vscode.commands.executeCommand('1c-platform-tools.metadata.refresh');
		})
	);

	const launchEditCommand = vscode.commands.registerCommand('1c-platform-tools.tasks.edit', inCurrentProject(() => {
		if (!isProjectRef.current) {
			showNot1CProjectMessage();
			return;
		}
		workspaceTasksCommands.editTasks();
	}));

	const fileOpenCommand = vscode.commands.registerCommand(
		'1c-platform-tools.file.open',
		async (filePath: string) => {
			if (!isProjectRef.current) {
				showNot1CProjectMessage();
				return;
			}
			const uri = vscode.Uri.file(filePath);
			const doc = await vscode.workspace.openTextDocument(uri);
			await vscode.window.showTextDocument(doc);
		}
	);

	const launchEditConfigurationsCommand = vscode.commands.registerCommand(
		'1c-platform-tools.launch.editConfigurations',
		inCurrentProject(() => {
			if (!isProjectRef.current) {
				showNot1CProjectMessage();
				return;
			}
			return workspaceTasksCommands.editLaunchConfigurations();
		})
	);

	const onWorkspaceTasksSave = vscode.workspace.onDidSaveTextDocument((document) => {
		if (!isProjectRef.current) {
			return;
		}
		const folder = vscode.workspace.getWorkspaceFolder(document.uri);
		if (!folder) {
			return;
		}
		const relativePath = path.relative(folder.uri.fsPath, document.uri.fsPath).split(path.sep).join('/');
		if (relativePath === '.vscode/tasks.json' || relativePath === '.vscode/launch.json') {
			treeDataProvider.refresh();
		}
	});

	const favoritesConfigureCommand = vscode.commands.registerCommand(
		'1c-platform-tools.tools.configureFavorites',
		inCurrentProject(async () => {
			if (!isProjectRef.current) {
				showNot1CProjectMessage();
				return;
			}
			const currentFavorites = getFavorites(context);
			const favoriteKeys = new Set(currentFavorites.map(favoriteKey));
			const traits = treeDataProvider.projectTraits();
			const items = await buildFavoritesQuickPickItems(
				favoriteKeys,
				setVersionCommands,
				oscriptTasksCommands,
				traits
			);
			const offered = new Set(
				(items as FavoritesSelectableItem[]).filter((item) => item.command !== undefined).map(favoriteKey)
			);
			const elsewhere = favoritesFromElsewhere(currentFavorites, offered, traits);
			if (elsewhere.length > 0) {
				items.push(
					{ label: 'Из других проектов', kind: vscode.QuickPickItemKind.Separator },
					...elsewhere.map((favorite) => ({
						label: favorite.title,
						description: favorite.groupLabel ?? favorite.command,
						picked: true,
						command: favorite.command,
						title: favorite.title,
						groupLabel: favorite.groupLabel,
						sectionType: favorite.sectionType,
						arguments: favorite.arguments,
					}) as FavoritesSelectableItem)
				);
				for (const favorite of elsewhere) {
					offered.add(favoriteKey(favorite));
				}
			}

			const selected = await vscode.window.showQuickPick(items, {
				canPickMany: true,
				placeHolder: 'Выберите команды для избранного (отмеченные уже в нём)',
				matchOnDescription: true,
			});
			if (selected === undefined) {
				return;
			}
			const chosen = toFavoriteEntries(selected);
			await setFavorites(context, mergeFavorites(currentFavorites, chosen, offered));
			treeDataProvider.refresh();
			log.info(`Избранное обновлено: ${chosen.length} команд`);
			notifyQuiet(
				`Избранное обновлено: ${chosen.length} команд`
			);
		})
	);

	const configureGroupVisibility = async (): Promise<void> => {
		if (!isProjectRef.current) {
			showNot1CProjectMessage();
			return;
		}
		const groups = getHideableToolGroups(treeDataProvider.projectTraits());
		const hidden = getHiddenToolGroups(context);
		const items: GroupVisibilityItem[] = groups.map((group) => ({
			label: group.label,
			picked: !hidden.has(group.sectionType),
			sectionType: group.sectionType,
		}));

		const selected = await vscode.window.showQuickPick(items, {
			canPickMany: true,
			placeHolder: 'Отмеченные группы отображаются в панели «Команды»',
		});
		if (selected === undefined) {
			return;
		}
		const visible = new Set((selected as GroupVisibilityItem[]).map((item) => item.sectionType));
		const offered = new Set(groups.map((group) => group.sectionType));
		// Группы, которых у проекта этого вида нет, остаются скрытыми, как были
		const newHidden = [
			...[...hidden].filter((sectionType) => !offered.has(sectionType)),
			...groups.map((group) => group.sectionType).filter((sectionType) => !visible.has(sectionType)),
		];
		await setHiddenToolGroups(context, newHidden);
		await syncHiddenToolGroupsContext(context);
		treeDataProvider.refresh();
		log.info(`Видимость групп обновлена: скрыто ${newHidden.length}`);
	};

	// Кнопка в тулбаре: тот же обработчик под двумя id ради смены иконки
	// (обычный «глаз» / перечёркнутый «глаз» при наличии скрытых групп).
	const configureGroupVisibilityCommand = vscode.commands.registerCommand(
		'1c-platform-tools.tools.configureGroupVisibility',
		configureGroupVisibility
	);
	const configureGroupVisibilityActiveCommand = vscode.commands.registerCommand(
		'1c-platform-tools.tools.configureGroupVisibilityActive',
		configureGroupVisibility
	);
	void syncHiddenToolGroupsContext(context);

	return [
		refreshCommand,
		launchViewCommand,
		launchRunCommand,
		oscriptRunCommand,
		oscriptAddTaskCommand,
		launchEditCommand,
		fileOpenCommand,
		launchEditConfigurationsCommand,
		onWorkspaceTasksSave,
		favoritesConfigureCommand,
		configureGroupVisibilityCommand,
		configureGroupVisibilityActiveCommand,
	];
}
