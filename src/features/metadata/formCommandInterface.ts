import * as vscode from 'vscode';
import type { MdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowParamsRead, type MdSparrowParams } from './mdSparrowParams';

export type FormInterfacePanel = 'navigation' | 'bar';

export interface FormInterfaceItem {
	panel: FormInterfacePanel;
	position: number;
	command: string;
	kind: string;
	parameter: string;
	group: string;
	index: number;
	defaultVisible?: boolean;
	visible?: boolean;
}

export type FormInterfaceAction =
	| { panel: FormInterfacePanel; action: 'add' }
	| { panel: FormInterfacePanel; action: 'up' | 'down' | 'remove' | 'edit' | 'resetVisibility'; position: number; command: string }
	| { panel: FormInterfacePanel; action: 'visibility'; position: number; command: string; visible: boolean };

const GROUPS: Record<FormInterfacePanel, Record<string, string>> = {
	navigation: {
		FormNavigationPanelImportant: 'Важное',
		FormNavigationPanelGoTo: 'Перейти',
		FormNavigationPanelSeeAlso: 'См. также',
	},
	bar: {
		FormCommandBarImportant: 'Важное',
		FormCommandBarCreateBasedOn: 'Создать на основании',
	},
};

export const FORM_INTERFACE_GROUP_LABELS = { ...GROUPS.navigation, ...GROUPS.bar };

interface PlacementOptions {
	runtime: MdSparrowRuntime;
	cfgPath?: string;
	schemaVersion: string;
	cwd: string;
	ownerCommands: Readonly<Record<string, string>>;
	dataPaths: Readonly<Record<string, string>>;
	knownDataPaths: readonly string[];
	items: readonly FormInterfaceItem[];
}

export async function configuredCommonCommands(options: Pick<PlacementOptions, 'runtime' | 'cwd' | 'schemaVersion' | 'cfgPath'>): Promise<string[]> {
	if (!options.cfgPath) {
		return [];
	}
	const result = await runMdSparrowParamsRead(options.runtime, {
		op: 'cf-list-child-objects',
		tag: 'CommonCommand',
		configurationXml: options.cfgPath,
		schemaVersion: options.schemaVersion,
	}, { cwd: options.cwd });
	return result.exitCode === 0 ? JSON.parse(result.stdout) as string[] : [];
}

export async function formInterfaceOperation(
	edit: FormInterfaceAction, options: PlacementOptions
): Promise<MdSparrowParams | undefined> {
	if (edit.action !== 'add' && edit.action !== 'edit') {
		return { op: 'cf-form-command-interface-edit', payloadJson: JSON.stringify(edit) };
	}
	const current = edit.action === 'edit' ? options.items.find((item) =>
		item.panel === edit.panel && item.position === edit.position && item.command === edit.command) : undefined;
	if (edit.action === 'edit' && current?.kind !== 'Added') {
		return undefined;
	}
	const groups = new Map(Object.entries(GROUPS[edit.panel]));
	const commands = new Map(Object.entries(options.ownerCommands));
	const paths = new Map(options.knownDataPaths.map((path) => [path, options.dataPaths[path] || path]));
	for (const [path, label] of Object.entries(options.dataPaths)) {
		paths.set(path, label || path);
	}
	for (const item of options.items) {
		if (item.panel === edit.panel && item.group.startsWith('CommandGroup.')) {
			groups.set(item.group, item.group.slice('CommandGroup.'.length));
		}
		if (item.command && item.command !== '0') {
			commands.set(item.command, commands.get(item.command) ?? item.command.split('.').at(-1) ?? item.command);
		}
		if (item.parameter && !paths.has(item.parameter)) {
			paths.set(item.parameter, item.parameter);
		}
	}
	for (const name of current ? [] : await configuredCommonCommands(options)) {
		commands.set(`CommonCommand.${name}`, name);
	}
	if (commands.size === 0) {
		void vscode.window.showInformationMessage('В конфигурации не найдены команды для размещения.');
		return undefined;
	}
	const command = current ? { value: current.command } : await vscode.window.showQuickPick(
		[...commands].map(([value, label]) => ({ value, label, description: value })),
		{ title: 'Добавить команду в интерфейс формы', matchOnDescription: true },
	);
	if (!command) {
		return undefined;
	}
	const group = await vscode.window.showQuickPick(
		[...groups].map(([value, label]) => ({ value, label, description: value === current?.group ? 'Текущая' : '' })),
		{ title: 'Группа команд' },
	);
	if (!group) {
		return undefined;
	}
	const parameter = await vscode.window.showQuickPick(
		[{ value: '', label: 'Без параметра' }, ...[...paths].map(([value, label]) => ({ value, label, description: value }))]
			.sort((a, b) => Number(b.value === current?.parameter) - Number(a.value === current?.parameter)),
		{ title: 'Параметр команды', matchOnDescription: true },
	);
	if (!parameter) {
		return undefined;
	}
	return {
		op: 'cf-form-command-interface-edit',
		payloadJson: JSON.stringify({
			...edit, command: command.value, group: group.value, parameter: parameter.value,
		}),
	};
}
