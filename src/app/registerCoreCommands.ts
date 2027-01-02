import * as vscode from 'vscode';
import * as path from 'node:path';
import { SourceUpdates } from '../features/tools/sourceUpdates';
import { registerCommands } from '../commands/commandRegistry';
import { InfobaseCommands } from '../commands/infobaseCommands';
import { ConfigurationCommands } from '../commands/configurationCommands';
import { ExtensionsCommands } from '../commands/extensionsCommands';
import { ExternalFilesCommands } from '../commands/externalFilesCommands';
import { SupportCommands } from '../commands/supportCommands';
import { DependenciesCommands } from '../commands/dependenciesCommands';
import { RunCommands } from '../commands/runCommands';
import { TestCommands } from '../commands/testCommands';
import type { TestingController } from '../features/testing/testController';
import { SessionCommands } from '../commands/sessionCommands';
import { PipelineCommands } from '../commands/pipelineCommands';
import { HooksCommands } from '../commands/hooksCommands';
import { SetVersionCommands } from '../commands/setVersionCommands';
import { WorkspaceTasksCommands } from '../commands/workspaceTasksCommands';
import { ArtifactCommands } from '../commands/artifactCommands';
import { OscriptTasksCommands } from '../commands/oscriptTasksCommands';
import { SkillsCommands } from '../commands/skillsCommands';
import { ServiceFilesCommands } from '../commands/serviceFilesCommands';
import { ODataCommands } from '../commands/odataCommands';
import { PackageCommands } from '../commands/packageCommands';

export interface CoreCommands {
	dependencies: DependenciesCommands;
	setVersion: SetVersionCommands;
	oscriptTasks: OscriptTasksCommands;
	workspaceTasks: WorkspaceTasksCommands;
}

export interface CoreCommandsRegistration {
	commands: CoreCommands;
	commandDisposables: vscode.Disposable[];
}

/**
 * Создаёт основные объекты команд и регистрирует команды расширения.
 */
export function registerCoreCommands(
	context: vscode.ExtensionContext,
	testing: TestingController
): CoreCommandsRegistration {
	const updates: SourceUpdates = new SourceUpdates(
		path.join((context.storageUri ?? context.globalStorageUri).fsPath, 'source-changes'),
		sources => commandObjects.configuration.loadChanged(sources)
	);
	const commandObjects = {
		updates,
		infobase: new InfobaseCommands(),
		configuration: new ConfigurationCommands(context, updates),
		extensions: new ExtensionsCommands(context, updates),
		artifact: new ArtifactCommands(),
		externalFiles: new ExternalFilesCommands(context),
		support: new SupportCommands(),
		dependencies: new DependenciesCommands(context),
		run: new RunCommands(updates),
		test: new TestCommands(context, testing),
		session: new SessionCommands(),
		pipelines: new PipelineCommands(),
		hooks: new HooksCommands(),
		setVersion: new SetVersionCommands(context),
		oscriptTasks: new OscriptTasksCommands(),
		workspaceTasks: new WorkspaceTasksCommands(),
		skills: new SkillsCommands(),
		serviceFiles: new ServiceFilesCommands(),
		odata: new ODataCommands(context),
		package: new PackageCommands(),
	};
	const commandDisposables = registerCommands(context, commandObjects);

	return {
		commands: {
			dependencies: commandObjects.dependencies,
			setVersion: commandObjects.setVersion,
			oscriptTasks: commandObjects.oscriptTasks,
			workspaceTasks: commandObjects.workspaceTasks,
		},
		commandDisposables: [...commandDisposables, updates],
	};
}
