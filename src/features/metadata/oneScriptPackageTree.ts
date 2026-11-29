/**
 * Дерево исходников и задач проекта OneScript.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { oneScriptTasksDirectory } from '../../shared/oneScriptLayout';
import { directoryKey, PROJECT_FILE } from '../../shared/projectLayout';
import { packageMembers, parsePackagedef, type PackageMember, type PackageMemberKind } from '../../shared/packagedef';
import type { OneScriptLibraryMember } from './oneScriptLibrary';

type OneScriptTreeKind = PackageMemberKind | OneScriptLibraryMember['kind'];

const GROUPS = {
	class: { label: 'Классы', icon: 'symbol-class', context: 'oneScriptPackageGroupClass' },
	module: { label: 'Модули', icon: 'symbol-module', context: 'oneScriptPackageGroupModule' },
	controller: { label: 'Контроллеры', icon: 'symbol-event', context: 'oneScriptPackageGroupController' },
	executable: { label: 'Программы', icon: 'terminal', context: 'oneScriptPackageGroupExecutable' },
} satisfies Record<OneScriptTreeKind, { label: string; icon: string; context: string }>;

/** Цвет обычной иконки темы. Без него VS Code красит `symbol-*` своим цветом символа. */
const PLAIN_ICON = new vscode.ThemeColor('icon.foreground');

function plainIcon(id: string): vscode.ThemeIcon {
	return new vscode.ThemeIcon(id, PLAIN_ICON);
}

function oneScriptExpansionId(kind: OneScriptTreeKind | 'tasks'): string {
	return `oscript:${kind}`;
}

/** Раскрыта группа или свёрнута. Без сохранённого состояния верхний уровень свёрнут. */
function groupState(hasChildren: boolean, expanded: boolean | undefined): vscode.TreeItemCollapsibleState {
	if (!hasChildren) {
		return vscode.TreeItemCollapsibleState.None;
	}
	return (expanded ?? false)
		? vscode.TreeItemCollapsibleState.Expanded
		: vscode.TreeItemCollapsibleState.Collapsed;
}

/** Группа состава пакета. */
export class OneScriptGroupTreeItem extends vscode.TreeItem {
	readonly kind: OneScriptTreeKind;

	readonly members: readonly OneScriptMemberTreeItem[];

	readonly expansionId: string;

	constructor(kind: OneScriptTreeKind, members: readonly OneScriptMemberTreeItem[], expanded?: boolean) {
		super(GROUPS[kind].label, groupState(members.length > 0, expanded));
		this.kind = kind;
		this.members = members;
		this.expansionId = oneScriptExpansionId(kind);
		this.contextValue = GROUPS[kind].context;
		this.iconPath = plainIcon(GROUPS[kind].icon);
	}
}

/** Исходник проекта. Удаление доступно узлам с объявлением в packagedef. */
export class OneScriptMemberTreeItem extends vscode.TreeItem {
	constructor(
		readonly kind: OneScriptTreeKind,
		name: string,
		readonly file: string,
		root: string,
		readonly declared: boolean
	) {
		super(name, vscode.TreeItemCollapsibleState.None);
		this.description = file;
		this.contextValue = declared ? 'oneScriptPackageMemberDeletable' : 'oneScriptPackageMember';
		this.resourceUri = vscode.Uri.file(path.resolve(root, file));
		this.command = { command: 'vscode.open', title: 'Открыть', arguments: [this.resourceUri] };
		this.iconPath = plainIcon('file');
	}
}

/** Файл задачи: `*.os` в каталоге задач. */
export class OneScriptTaskTreeItem extends vscode.TreeItem {
	constructor(name: string, file: vscode.Uri) {
		super(name, vscode.TreeItemCollapsibleState.None);
		this.contextValue = 'oneScriptTask';
		this.resourceUri = file;
		this.command = { command: 'vscode.open', title: 'Открыть', arguments: [file] };
		this.iconPath = new vscode.ThemeIcon('rocket');
		this.tooltip = file.fsPath;
	}
}

/** Группа задач внизу дерева метаданных. */
export class OneScriptTasksGroupTreeItem extends vscode.TreeItem {
	readonly tasks: readonly OneScriptTaskTreeItem[];

	readonly expansionId = oneScriptExpansionId('tasks');

	constructor(tasks: readonly OneScriptTaskTreeItem[], expanded?: boolean) {
		super('Задачи (oscript)', groupState(tasks.length > 0, expanded));
		this.tasks = tasks;
		this.contextValue = 'oneScriptTasksGroup';
		this.iconPath = new vscode.ThemeIcon('rocket');
	}
}

/**
 * Задачи проекта: файлы `*.os` из каталога задач OneScript.
 *
 * @param root - Корень проекта
 * @returns Группа или undefined, если задач нет
 */
export async function oneScriptTasksGroup(
	root: string,
	expanded?: (id: string) => boolean | undefined
): Promise<OneScriptTasksGroupTreeItem | undefined> {
	const directory = oneScriptTasksDirectory(root);
	let names: string[] = [];
	try {
		const entries = await fs.readdir(directory, { withFileTypes: true });
		names = entries
			.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.os'))
			.map((entry) => entry.name)
			.sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base' }));
	} catch {
		return undefined;
	}
	if (names.length === 0) {
		return undefined;
	}
	return new OneScriptTasksGroupTreeItem(
		names.map((file) => new OneScriptTaskTreeItem(
			path.basename(file, path.extname(file)),
			vscode.Uri.file(path.join(directory, file))
		)),
		expanded?.(oneScriptExpansionId('tasks'))
	);
}

/**
 * Корень дерева пакета: объявления `packagedef` и классы с модулями библиотек проекта.
 *
 * @param root - Корень проекта
 * @param library - Классы и модули библиотек проекта
 * @returns Группы или текст пояснения, если файла `packagedef` нет
 */
export async function oneScriptPackageRoot(
	root: string,
	library: readonly OneScriptLibraryMember[],
	expanded?: (id: string) => boolean | undefined
): Promise<OneScriptGroupTreeItem[] | string> {
	let source: string;
	try {
		source = await fs.readFile(path.join(root, PROJECT_FILE), 'utf8');
	} catch {
		return 'Нет файла packagedef';
	}
	const manifest = parsePackagedef(source);
	const declared = packageMembers(manifest);
	for (const executable of manifest.executables) {
		if (executable.file && !executable.name && !manifest.name) {
			declared.push({ kind: 'executable', name: path.basename(executable.file), file: executable.file });
		}
	}
	const fileKey = (file: string) => directoryKey(path.resolve(root, file));
	const key = (member: PackageMember | OneScriptLibraryMember) => `${member.kind}|${member.name.toLowerCase()}|${fileKey(member.file)}`;
	const known = new Set(declared.map(key));
	// Программы и задачи стоят в своих группах: модулем тот же файл не показываем
	const programs = new Set(declared.filter((member) => member.kind === 'executable').map((member) => fileKey(member.file)));
	const tasks = directoryKey(oneScriptTasksDirectory(root));
	const members = [
		...declared.map((member) => new OneScriptMemberTreeItem(member.kind, member.name, member.file, root, true)),
		...library
			.filter((member) => !known.has(key(member)) && !programs.has(fileKey(member.file))
				&& path.dirname(fileKey(member.file)) !== tasks)
			.map((member) => new OneScriptMemberTreeItem(member.kind, member.name, member.file, root, false)),
	];
	return (['class', 'module', 'controller', 'executable'] as const).flatMap((kind) => {
		const items = members.filter((member) => member.kind === kind);
		if (items.length === 0) {
			return [];
		}
		return [new OneScriptGroupTreeItem(kind, items, expanded?.(oneScriptExpansionId(kind)))];
	});
}
