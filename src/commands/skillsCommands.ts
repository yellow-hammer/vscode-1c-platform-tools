import * as path from 'node:path';
import * as vscode from 'vscode';
import { Agent, agentIds, agentLabels, common, defaultAgents, ids, installationNames, skillInfo, skillRoots, Source, sources } from '../features/skills/catalog';
import { latest, loadSource } from '../features/skills/download';
import { apply, Candidate, Location, location, migrate, scanLegacy, status, verify } from '../features/skills/store';
import { explicitLocation } from '../features/skills/target';
import { logger } from '../shared/logger';
import { notifyQuiet } from '../shared/notify';
import { currentRoot, workspaceFolderOf } from '../shared/workspaceProjects';
import { extractZip } from '../shared/zipExtract';

const log = logger.scope('skills');

async function target(destination?: string): Promise<Location | undefined> {
	const root = currentRoot();
	const folder = root && workspaceFolderOf(root);
	if (destination) {
		if (!destination.trim()) {
			throw new Error('Укажите папку для навыков');
		}
		return explicitLocation(folder ? folder.uri.fsPath : root, destination.trim(),
			(vscode.workspace.workspaceFolders ?? []).map(item => item.uri), vscode.env.remoteName);
	}
	const folders = vscode.workspace.workspaceFolders ?? [];
	const picked = folders.length > 1 ? await vscode.window.showWorkspaceFolderPick({ placeHolder: 'Для какого проекта нужны навыки?' })
		: folder || folders.at(0);
	if (picked) {
		if (picked.uri.scheme !== 'file' && !(picked.uri.scheme === 'vscode-remote' && vscode.env.remoteName)) {
			throw new Error('Откройте проект в файловой системе хоста расширения');
		}
		return location(picked.uri.fsPath);
	}
	if (!folders.length) {
		if (root) {
			return location(root);
		}
		const selection = await vscode.window.showOpenDialog({
			title: 'Выберите проект для установки навыков', canSelectFolders: true, canSelectFiles: false, canSelectMany: false
		});
		if (selection?.length) {
			return location(selection[0].fsPath);
		}
	}
	return undefined;
}

function progress<T>(title: string, work: () => Promise<T>): Thenable<T> {
	return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, work);
}

function displayVersion(version: string): string {
	return version.includes('@') ? version.split('@')[0] : version.slice(0, 10);
}

async function chooseSource(loc: Location, bundled: string): Promise<Source | undefined> {
	const state = await status(loc);
	const options = await progress('Проверяем навыки', () => Promise.all(ids.map(async source => {
		const existing = state.sources[source];
		let description = 'Установить';
		if (state.pending?.source === source) {
			description = 'Установка прервана';
		} else if (existing) {
			description = displayVersion(existing.version) + ' · ' + existing.names.length + ' шт.';
			if ((await verify(loc, source)).length) {
				description += ' · есть изменения';
			}
			try {
				const next = await latest(source, bundled);
				if (next !== existing.version) {
					description += ' · доступно обновление ' + displayVersion(next);
				}
			} catch {
				description += ' · версия не проверена';
			}
		}
		const active = state.pending?.source === source ? state.pending : existing;
		const detail = active && loc.base === common ? (active.agents ?? defaultAgents).map(id => agentLabels[id]).join(', ') : undefined;
		return { source, label: sources[source].title, description, detail };
	})));
	const choice = await vscode.window.showQuickPick(options, {
		title: 'Навыки для AI · ' + path.basename(loc.root),
		ignoreFocusOut: true, placeHolder: 'Выберите набор навыков'
	});
	return choice?.source;
}

async function chooseAgents(title: string, current?: Agent[]): Promise<Agent[] | undefined> {
	const host = vscode.env.appName.toLowerCase();
	const suggested = host.includes('grok') ? 'cursor' : agentIds.find(id => host.includes(id)) ?? 'copilot';
	const choices = await vscode.window.showQuickPick(agentIds.map(id => ({
		id, label: agentLabels[id], picked: current ? current.includes(id) : id === suggested
	})), {
		title: title + ' · Агенты проекта', canPickMany: true, ignoreFocusOut: true,
		placeHolder: 'Выберите агентов для навыков и правил'
	});
	return choices?.length ? choices.map(item => item.id) : undefined;
}

async function manageSet(context: vscode.ExtensionContext, loc: Location, source: Source, direct: boolean): Promise<void> {
	const state = await status(loc);
	const previous = state.sources[source];
	const pending = state.pending?.source === source ? state.pending : undefined;
	const title = sources[source].title;
	const wholeSet = source === 'cc' || source === 'standards';
	const install = source === 'standards' ? 'Установить навык' : 'Установить весь набор';
	const update = source === 'standards' ? 'Обновить навык' : 'Обновить весь набор';
	const actions = pending ? ['Продолжить установку', 'Удалить управляемые файлы'] : [
		...(previous ? [wholeSet ? update : 'Обновить установленные', 'Проверить файлы'] : [install]),
		...(wholeSet ? [] : ['Выбрать навыки']),
		...(loc.base === common && previous ? ['Выбрать агентов'] : []),
		...(loc.base === common ? ['Перенести старые установки'] : []),
		...(previous ? ['Удалить набор'] : [])
	];
	const action = direct ? install : await vscode.window.showQuickPick(actions, {
		title, ignoreFocusOut: true, placeHolder: sources[source].repo + (previous ? ' · ' + displayVersion(previous.version) : '')
	});
	if (!action) {
		return;
	}
	if (action === 'Проверить файлы') {
		const problems = await verify(loc, source);
		if (problems.length) {
			await vscode.window.showQuickPick(problems, { title: 'Изменённые или отсутствующие файлы' });
		} else {
			notifyQuiet('Все файлы ' + title + ' совпадают с реестром');
		}
		return;
	}
	if (action.startsWith('Удалить') || (action === 'Продолжить установку' && !pending?.names.length)) {
		if (await vscode.window.showWarningMessage('Удалить установленные навыки ' + title + '?', { modal: true }, 'Удалить')) {
			await apply(loc, { source, version: (pending ?? previous)!.version, skills: new Map() }, []);
			notifyQuiet('Навыки ' + title + ' удалены');
		}
		return;
	}
	const changeAgents = action === 'Выбрать агентов';
	const installed = previous && (previous.agents ?? defaultAgents);
	let agents = installed;
	if (loc.base === common && !direct && !pending && (!previous || changeAgents)) {
		agents = await chooseAgents(title, installed);
		if (!agents) {
			return;
		}
	} else if (pending) {
		agents = pending.agents;
	}
	const bundled: string = context.extension.packageJSON.version;
	const catalog = await progress('Читаем каталог ' + title, async () => {
		const version = pending?.version ?? (changeAgents && source !== '1cpt' ? previous!.version : await latest(source, bundled));
		if (source === '1cpt' && version !== bundled) {
			throw new Error('Изменилась версия расширения. Удалите незавершённую установку и повторите.');
		}
		return loadSource(source, version, context.extensionPath, extractZip);
	});
	let approved: Candidate[] | undefined;
	let selected = [...catalog.skills.keys()];
	if (action === 'Перенести старые установки') {
		approved = await chooseOld(await scanLegacy(loc, catalog));
		if (!approved?.length) {
			return;
		}
		selected = [...(previous?.names ?? []), ...approved.map(item => item.name)];
	} else if (action === 'Выбрать навыки') {
		const choices = await vscode.window.showQuickPick(selected.map(label => ({
			label, detail: skillInfo(catalog.skills.get(label)!, label).description, picked: previous?.names.includes(label),
		})), { title, canPickMany: true, matchOnDetail: true, placeHolder: 'Оставьте отмеченными нужные навыки' });
		if (!choices?.length) {
			return;
		}
		selected = choices.map(item => item.label);
	} else if (changeAgents || action === 'Обновить установленные' || action === 'Продолжить установку') {
		selected = (pending ?? previous)!.names;
	}
	const names = installationNames(catalog, selected, Boolean(pending));
	if (loc.base === common && !pending && !approved) {
		const old = (await scanLegacy(loc, catalog)).filter(item => names.includes(item.name));
		if (old.length) {
			const hint = 'Найдены другие установки. Проверьте их в разделе «Перенести старые установки».';
			if (direct) {
				throw new Error(hint);
			}
			const choice = await vscode.window.showWarningMessage(hint, {
				modal: true, detail: old.map(item => item.path).join('\n')
			}, 'Перенести старые установки', 'Оставить на месте');
			if (choice === 'Перенести старые установки') {
				approved = await chooseOld(old);
				if (!approved?.length) {
					return;
				}
			}
			if (!choice) {
				return;
			}
		}
	}
	const removed = previous?.names.filter(name => !names.includes(name)) ?? [];
	const added = names.filter(name => !selected.includes(name));
	if (direct && removed.length) {
		throw new Error('Состав источника изменился. Обновите набор в менеджере.');
	}
	const disabled = changeAgents ? installed?.filter(id => !agents?.includes(id)) ?? [] : [];
	const roots = skillRoots(common, agents);
	const obsolete = changeAgents ? skillRoots(common, installed, !previous?.layout).filter(root => !roots.includes(root)) : [];
	const detail = [
		disabled.length && 'Отключить ' + disabled.map(id => agentLabels[id]).join(', '),
		obsolete.length && 'Менеджер удалит свои навыки из ' + obsolete.join(', '),
		removed.length && 'Удалить навыки ' + removed.join(', '),
		added.length && (added.length <= 3 ? 'Добавить навыки ' + added.join(', ') : 'Дополнить набор до ' + names.length + ' навыков'),
		approved && 'Исходные файлы сохранятся в .1cpt. Личные правки останутся на месте.'
	].filter(Boolean).join('\n');
	if (detail) {
		const question = approved ? 'Перенести выбранные навыки и связанные правила?' : 'Изменить набор ' + title + '?';
		if (!await vscode.window.showWarningMessage(question, { modal: true, detail }, approved ? 'Перенести' : 'Применить')) {
			return;
		}
	}
	if (approved) {
		const backup = await migrate(loc, catalog, approved, agents, names);
		void vscode.window.showInformationMessage('Резервная копия сохранена в ' + backup);
		return;
	}
	await progress('Устанавливаем ' + title, () => apply(loc, catalog, names, agents));
	notifyQuiet('Установлено навыков ' + title + ': ' + names.length);
}

async function chooseOld(found: Candidate[]): Promise<Candidate[] | undefined> {
	if (!found.length) {
		notifyQuiet('Старые установки не найдены');
		return undefined;
	}
	const options = found.map(item => ({
		label: item.path, item, description: Object.keys(item.files).length ? 'Совпадает' : 'Отличается, останется на месте',
		detail: Object.keys(item.files).filter(file => !file.startsWith(item.path + '/')).join(', ') || undefined
	}));
	const choices = await vscode.window.showQuickPick(options, {
		title: 'Перенос с резервной копией', canPickMany: true, placeHolder: 'Отметьте совпавшие установки'
	});
	return choices?.filter(c => Object.keys(c.item.files).length).map(c => c.item);
}

export class SkillsCommands {
	/** Единый вход из дерева, палитры и команд с явной папкой назначения. */
	async manage(context: vscode.ExtensionContext, preset?: Source, destination?: string): Promise<void> {
		try {
			if (!vscode.workspace.isTrusted) {
				throw new Error('Проверьте доверие к проекту перед установкой навыков');
			}
			let loc = await target(destination);
			if (!loc) {
				return;
			}
			if (!destination && preset) {
				const mode = await vscode.window.showQuickPick(['Выбрать агентов проекта', 'Другая папка…'], { title: sources[preset].title });
				if (!mode) {
					return;
				}
				if (mode === 'Другая папка…') {
					const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false });
					if (!picked?.length) {
						return;
					}
					loc = location(undefined, picked[0].fsPath);
				}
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
			const active = loc;
			const source = preset ?? await chooseSource(active, context.extension.packageJSON.version);
			if (source) {
				await manageSet(context, active, source, Boolean(destination));
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			log.error(message);
			void vscode.window.showErrorMessage('Навыки для AI. ' + message);
		}
	}
}
