import * as vscode from 'vscode';
import { looksLikeOneScriptPackage } from '../../shared/oneScriptLayout';
import type { VRunnerManager } from '../../shared/vrunnerManager';
import {
	currentProject, onDidChangeCurrentProject, onDidChangeProjects, outsideProject, type WorkspaceProject,
} from '../../shared/workspaceProjects';

/** Инструмент проекта по его виду и фактической версии vanessa-runner. */
export function projectTool(
	project: Pick<WorkspaceProject, 'kind' | 'root' | 'package'> | undefined,
	runnerMajor: number | undefined
): 'onec' | 'v2' | 'v3' | 'edt' | 'onescript' | undefined {
	switch (project?.kind) {
		case 'designer':
		case 'onec':
			return runnerMajor === 2 ? 'v2' : runnerMajor === 3 ? 'v3' : 'onec';
		case 'edt':
			return 'edt';
		case 'onescript':
			// Вид по умолчанию у пустого packagedef. Для значка нужен пакет или исходный код.
			return project.package || looksLikeOneScriptPackage(project.root) ? 'onescript' : undefined;
		default:
			return undefined;
	}
}

/** Версия берётся из кэша профиля запуска, без повторного вызова vrunner. */
export function bindProjectTool(vrunner: VRunnerManager): vscode.Disposable {
	let watcher: vscode.FileSystemWatcher | undefined;
	let watchedRoot: string | undefined;
	const update = () => outsideProject(() => {
		const project = currentProject();
		const root = project?.kind === 'onescript' && !project.package ? project.root : undefined;
		if (root !== watchedRoot) {
			watcher?.dispose();
			watcher = undefined;
			watchedRoot = root;
			// Создание первого и удаление последнего сценария не меняют вид проекта.
			if (root) {
				watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '{*,src/*}'), false, true, false);
				watcher.onDidCreate(update);
				watcher.onDidDelete(update);
			}
		}
		const tool = projectTool(project, vrunner.getCachedVRunnerVersion()?.major);
		void vscode.commands.executeCommand('setContext', '1c-platform-tools.tools.projectTool', tool);
	});
	update();
	return vscode.Disposable.from(
		// В view/title VS Code приглушает отключённые команды. Значки сохраняют цвет темы и ничего не запускают.
		vscode.commands.registerCommand('1c-platform-tools.tools.projectOneC', () => undefined),
		vscode.commands.registerCommand('1c-platform-tools.tools.runnerV2', () => undefined),
		vscode.commands.registerCommand('1c-platform-tools.tools.runnerV3', () => undefined),
		vscode.commands.registerCommand('1c-platform-tools.tools.projectEdt', () => undefined),
		vscode.commands.registerCommand('1c-platform-tools.tools.projectOneScript', () => undefined),
		onDidChangeProjects(update),
		onDidChangeCurrentProject(update),
		vrunner.onDidChangeVRunnerVersion(update),
		new vscode.Disposable(() => watcher?.dispose())
	);
}
