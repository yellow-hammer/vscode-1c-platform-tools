import * as vscode from 'vscode';
import { agentIds, agentLabels, Source, sources } from '../features/skills/catalog';
import { loadSource } from '../features/skills/download';
import { installSkills } from '../features/skills/install';
import { explicitLocation, Location, location } from '../features/skills/target';
import { logger } from '../shared/logger';
import { notifyQuiet } from '../shared/notify';
import { currentRoot } from '../shared/workspaceProjects';
import { extractZip } from '../shared/zipExtract';
import { projectLabel } from './projectScope';

const log = logger.scope('skills');

async function target(destination?: string): Promise<Location | undefined> {
	const root = currentRoot();
	if (destination !== undefined) {
		if (!destination.trim()) {
			throw new Error('Укажите папку для навыков');
		}
		return explicitLocation(root, destination.trim(),
			(vscode.workspace.workspaceFolders ?? []).map(item => item.uri), vscode.env.remoteName);
	}
	if (!root) {
		throw new Error('Выберите проект в панели «1С: Служебные файлы».');
	}
	const options = agentIds.map(id => ({ id, label: agentLabels[id] }));
	const choice = await vscode.window.showQuickPick(options, {
		title: 'Установка · ' + projectLabel(root),
		placeHolder: 'Выберите агента', ignoreFocusOut: true
	});
	return choice && location(root, choice.id);
}

export class SkillsCommands {
	/** Единый вход из дерева, палитры и команд с явной папкой назначения. */
	async install(context: vscode.ExtensionContext, source: Source, destination?: string): Promise<void> {
		try {
			if (!vscode.workspace.isTrusted) {
				throw new Error('Проверьте доверие к проекту перед установкой навыков');
			}
			const loc = await target(destination);
			if (!loc) {
				return;
			}
			loc.assertSaved = files => {
				const key = (file: string) => process.platform === 'linux' ? file : file.toLowerCase();
				const targets = new Set(files.map(key));
				for (const doc of vscode.workspace.textDocuments) {
					if (doc.isDirty && targets.has(key(doc.uri.fsPath))) {
						throw new Error('Есть несохранённые изменения в ' + doc.uri.fsPath + '. Сохраните файл и повторите.');
					}
				}
			};
			const title = sources[source].title;
			await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification, title: 'Устанавливаем ' + title
			}, async () => {
				const catalog = await loadSource(source, context.extensionPath, extractZip);
				await installSkills(loc, catalog);
			});
			await vscode.commands.executeCommand('1c-platform-tools.serviceFiles.refresh');
			notifyQuiet('Установлено: ' + title);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			log.error(error instanceof Error && error.cause ? message + ' ' + String(error.cause) : message);
			void vscode.window.showErrorMessage('Навыки для AI. ' + message);
		}
	}
}
