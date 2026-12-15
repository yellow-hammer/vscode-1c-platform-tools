/**
 * Выполнение шагов моста между проектом 1С:EDT и раннером.
 *
 * Выгрузки идут до команды раннера и по очереди: `1cedtcli` не делит рабочую
 * область. Импорт результата идёт после команды и только если выгрузка
 * получилась: импорт пустого каталога положил бы в проект пустоту.
 *
 * @module edtBridgeRunner
 */

import type { Dirent } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { notifyQuietFailure } from '../../shared/notify';
import { directoryKey, invalidateProjectLayoutsContaining, resolveProjectLayout, type ProjectLayout } from '../../shared/projectLayout';
import { notifyProjectLayoutChanged } from '../../shared/projectLayoutWatch';
import { copyExternalDump, readExternalDump, readExternalDumps, type ExternalDump } from '../artifacts/externalDump';
import { objectDirectoryOf } from '../../shared/objectPaths';
import type { TaskOutputChain } from '../tasks/vrunnerTask';
import { checkEdtExport } from './edtExportCheck';
import {
	detachProject,
	edtFailureMessage,
	edtProjectName,
	edtWorkspaceDir,
	ensureProjectRegistered,
	runEdtCommand,
	type EdtRunResult,
} from './edtRunner';
import {
	designerExternalsUnder,
	EDT_IMPORT_DIR,
	edtBaseProjectOf,
	edtProjectOfExternal,
	withBaseProject,
	type EdtDesignerCopy,
	type EdtExportStep,
	type EdtImportStep,
} from './edtSourceBridge';

/** Каталоги внешних объектов в выгрузке EDT. */
const EXTERNAL_DIRECTORIES = ['ExternalDataProcessors', 'ExternalReports'];

/** Где идёт команда. */
export interface EdtBridgeContext {
	/** Корень рабочей области VS Code. */
	workspaceRoot: string;
	/** Каталог сборки относительно рабочей области. */
	buildDir: string;
	/** Вывод шагов: общий терминал или фон; без него каждая задача очищает терминал. */
	output?: TaskOutputChain;
}

/** Проект, который выгружается или принимает выгрузку; каталоги относительно рабочей области либо абсолютные. */
interface ProjectStep {
	projectDir: string;
	baseProjectDir?: string;
}

/**
 * Выполняет шаги перед командой раннера: выгрузки проектов, копии объектов
 * выгрузки конфигуратора и очистку промежуточных каталогов.
 *
 * @param steps - Что сделать
 * @param context - Рабочая область и каталог сборки
 * @returns Итог первой неудавшейся выгрузки либо успех
 */
export async function runEdtExports(steps: readonly EdtExportStep[], context: EdtBridgeContext): Promise<EdtRunResult> {
	if (steps.length === 0) {
		return { exitCode: 0 };
	}
	const projects = steps.flatMap((step) => 'projectDir' in step ? [path.resolve(context.workspaceRoot, step.projectDir)] : []);
	const checked = await checkEdtExport(projects, context.output?.io?.token);
	if (checked.exitCode !== 0) {
		return checked;
	}
	const workspaceDir = edtWorkspaceDir(context.workspaceRoot, context.buildDir);
	for (const step of steps) {
		if (context.output?.io?.token?.isCancellationRequested) {
			return { exitCode: 1 };
		}
		if ('clear' in step) {
			await fs.rm(path.resolve(context.workspaceRoot, step.clear), { recursive: true, force: true });
			continue;
		}
		if ('designerSource' in step) {
			await stageDesignerExternals(step, context.workspaceRoot, await resolveProjectLayout(context.workspaceRoot));
			continue;
		}
		const target = path.resolve(context.workspaceRoot, step.target);
		const exported = await exportProject(step, target, workspaceDir, context);
		if (exported.exitCode !== 0) {
			return exported;
		}
		if (step.externalName) {
			await flattenExternalExport(target, step.externalName);
			if (!await exists(path.join(target, `${step.externalName}.xml`))) {
				return { exitCode: 1, error: `В выгрузке EDT нет объекта «${step.externalName}».` };
			}
		}
	}
	return { exitCode: 0 };
}

/**
 * Импортирует результат команды обратно в проекты EDT.
 *
 * @param steps - Что импортировать
 * @param context - Рабочая область и каталог сборки
 */
export async function runEdtImports(steps: readonly EdtImportStep[], context: EdtBridgeContext): Promise<EdtRunResult> {
	if (steps.length === 0) {
		return { exitCode: 0 };
	}
	const workspaceDir = edtWorkspaceDir(context.workspaceRoot, context.buildDir);
	let firstFailure: EdtRunResult | undefined;
	for (const step of steps) {
		if (context.output?.io?.token?.isCancellationRequested) {
			return firstFailure ?? { exitCode: 1 };
		}
		const source = path.resolve(context.workspaceRoot, step.source);
		const projectDir = path.resolve(context.workspaceRoot, step.projectDir);
		const base = step.baseProjectDir === undefined ? undefined : path.resolve(context.workspaceRoot, step.baseProjectDir);
		if (step.external) {
			await importExternals(source, projectDir, base, workspaceDir, context, step.externalObject);
			continue;
		}
		const registered = await registerProjects([base], workspaceDir, context);
		if (registered.exitCode !== 0) {
			firstFailure ??= registered;
			continue;
		}
		if (!(await exists(path.join(source, 'Configuration.xml')))) {
			const error = `Проект ${step.projectDir} не изменён: выгрузки в ${step.source} нет`;
			if (!context.output?.io) {
				notifyQuietFailure(error);
			}
			firstFailure ??= { exitCode: 1, error };
			continue;
		}
		const baseArgs = step.needsBase && base !== undefined ? ['--base-project-name', edtProjectName(base)] : [];
		const imported = await importProject(source, projectDir, baseArgs, workspaceDir, context);
		if (imported.exitCode !== 0) {
			firstFailure ??= imported;
		} else if (step.needsBase && invalidateProjectLayoutsContaining(projectDir)) {
			// При первом импорте расширения наблюдатель может пропустить появление Configuration.mdo.
			notifyProjectLayoutChanged({ projects: false });
		}
	}
	return firstFailure ?? { exitCode: context.output?.io?.token?.isCancellationRequested ? 1 : 0 };
}

function newExternalProjectDir(source: string, container: string, dump: ExternalDump): string {
	const directory = path.dirname(dump.descriptor);
	return path.join(container, directory === source ? dump.name : path.basename(directory));
}

/** В непустом каталоге EDT может создать проект поверх исходников конфигуратора. */
async function canCreateExternalProject(target: string): Promise<boolean> {
	try {
		return (await fs.lstat(target)).isDirectory() && (await fs.readdir(target)).length === 0;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'ENOENT';
	}
}

/** Выбирает проекты по имени и виду объекта из XML выгрузки. */
export async function planEdtExternalImports(
	source: string,
	container: string,
	layout: ProjectLayout,
	externalObject?: EdtImportStep['externalObject']
): Promise<{ owned: Map<string, ExternalDump[]>; orphans: ExternalDump[] }> {
	const owned = new Map<string, ExternalDump[]>();
	const orphans: ExternalDump[] = [];
	if (externalObject) {
		const dump = await readExternalDump(source, externalObject.name);
		if (dump.kind !== externalObject.kind) {
			throw new Error(`Объект «${dump.name}» имеет другой вид. Выберите файл объекта EDT «${externalObject.name}».`);
		}
		if (dump.name.toLowerCase() !== externalObject.name.toLowerCase()) {
			throw new Error(`Файл содержит объект «${dump.name}». Выберите файл объекта EDT «${externalObject.name}».`);
		}
		owned.set(container, [{ ...dump, name: externalObject.name }]);
		return { owned, orphans };
	}

	const targets = new Map<string, string>();
	for (const dump of await readExternalDumps(source)) {
		const owner = edtProjectOfExternal(layout, dump.name, dump.kind);
		const target = owner ? path.join(owner.dir, `${owner.name}.xml`) : newExternalProjectDir(source, container, dump);
		const key = directoryKey(target);
		const previous = targets.get(key);
		if (previous) {
			const destination = owner ? `объект «${owner.name}» в проекте «${owner.dir}»` : `проект «${target}»`;
			throw new Error(`«${previous}» и «${path.relative(source, dump.descriptor)}» заменяют один ${destination}.`);
		}
		if (!owner && !await canCreateExternalProject(target)) {
			throw new Error(`Нельзя создать проект для «${dump.name}». Каталог «${target}» уже занят.`);
		}
		targets.set(key, path.relative(source, dump.descriptor));
		if (owner) {
			owned.set(owner.dir, [...(owned.get(owner.dir) ?? []), { ...dump, name: owner.name }]);
		} else {
			orphans.push(dump);
		}
	}
	return { owned, orphans };
}

/**
 * Возвращает выгрузки внешних объектов в проекты EDT.
 * Проект выгружается целиком, выбранные объекты заменяются перед импортом.
 * Объект без проекта получает новый проект в каталоге проектов.
 */
async function importExternals(
	source: string,
	container: string,
	base: string | undefined,
	workspaceDir: string,
	context: EdtBridgeContext,
	externalObject?: EdtImportStep['externalObject']
): Promise<void> {
	const layout = await resolveProjectLayout(context.workspaceRoot);
	const { owned, orphans } = await planEdtExternalImports(source, container, layout, externalObject);
	const checked = await checkEdtExport(owned.keys(), context.output?.io?.token);
	if (checked.error) {
		throw new Error(checked.error);
	}
	if (checked.exitCode !== 0) {
		return;
	}
	if (owned.size === 0 && orphans.length === 0) {
		throw new Error(`В каталоге ${source} не найдено выгрузок внешних объектов.`);
	}
	const registered = await registerProjects([base], workspaceDir, context);
	if (registered.exitCode !== 0) {
		throw new Error(edtFailureMessage(`Не удалось подключить базовый проект для ${container}.`, registered));
	}
	const configurations = [...(layout.configuration ? [layout.configuration] : []), ...layout.others]
		.filter((root) => root.format === 'edt')
		.map((root) => root.dir);

	for (const [projectDir, dumps] of owned) {
		const baseProjectDir = edtBaseProjectOf(projectDir, { configurations, projectName: edtProjectName, active: base });
		const merged = path.resolve(context.workspaceRoot, context.buildDir, EDT_IMPORT_DIR, path.basename(projectDir));
		const exported = await exportProject({ projectDir, baseProjectDir }, merged, workspaceDir, context);
		if (exported.exitCode !== 0) {
			throw new Error(edtFailureMessage(`Не удалось выгрузить проект ${edtProjectName(projectDir)}.`, exported));
		}
		await flattenExternalExport(merged);
		for (const dump of dumps) {
			if (!await exists(path.join(merged, `${dump.name}.xml`))) {
				throw new Error(`В выгрузке проекта ${edtProjectName(projectDir)} нет объекта «${dump.name}».`);
			}
			await replaceExternalObject(merged, dump.descriptor, dump.name);
		}
		const imported = await importProject(merged, projectDir, [], workspaceDir, context);
		if (imported.exitCode !== 0) {
			throw new Error(edtFailureMessage(`Не удалось импортировать проект ${edtProjectName(projectDir)}.`, imported));
		}
		if (baseProjectDir !== undefined) {
			await writeBaseProject(projectDir, edtProjectName(baseProjectDir));
		}
	}
	for (const dump of orphans) {
		const dumpDirectory = path.dirname(dump.descriptor);
		const target = newExternalProjectDir(source, container, dump);
		const imported = await importProject(dumpDirectory, target, [], workspaceDir, context);
		if (imported.exitCode !== 0) {
			throw new Error(edtFailureMessage(`Не удалось импортировать объект «${dump.name}».`, imported));
		}
		if (base !== undefined) {
			await writeBaseProject(target, edtProjectName(base));
		}
	}
}

/**
 * Выгружает проект в формат конфигуратора; прошлая выгрузка убирается целиком,
 * иначе удалённый объект остался бы в ней.
 *
 * @returns Итог выгрузки
 */
async function exportProject(
	step: ProjectStep,
	target: string,
	workspaceDir: string,
	context: EdtBridgeContext
): Promise<EdtRunResult> {
	const registered = await registerProjects([step.baseProjectDir, step.projectDir], workspaceDir, context);
	if (registered.exitCode !== 0) {
		return registered;
	}
	if (context.output?.io?.token?.isCancellationRequested) {
		return { exitCode: 1 };
	}
	await fs.rm(target, { recursive: true, force: true });
	const name = edtProjectName(path.resolve(context.workspaceRoot, step.projectDir));
	return runEdtCommand({
		command: 'export',
		args: ['--project-name', name, '--configuration-files', target],
		title: `EDT: выгрузка ${name}`,
		workspaceDir,
		cwd: context.workspaceRoot,
		output: context.output,
	});
}

/**
 * Импортирует выгрузку в проект. Подключённый проект EDT выгрузкой не обновляет,
 * поэтому перед импортом он отключается от рабочей области.
 *
 * @returns Итог импорта
 */
async function importProject(
	source: string,
	projectDir: string,
	baseArgs: readonly string[],
	workspaceDir: string,
	context: EdtBridgeContext
): Promise<EdtRunResult> {
	const detached = await detachProject(projectDir, workspaceDir, context.workspaceRoot, context.output);
	if (detached.exitCode !== 0) {
		return detached;
	}
	return runEdtCommand({
		command: 'import',
		args: ['--configuration-files', source, '--project', projectDir, ...baseArgs],
		title: `EDT: импорт в ${edtProjectName(projectDir)}`,
		workspaceDir,
		cwd: context.workspaceRoot,
		output: context.output,
	});
}

/** Вписывает базовый проект в манифест проекта внешнего объекта. */
async function writeBaseProject(projectDir: string, baseProject: string): Promise<void> {
	const manifest = path.join(projectDir, 'DT-INF', 'PROJECT.PMF');
	let text: string;
	try {
		text = await fs.readFile(manifest, 'utf8');
	} catch {
		return;
	}
	const patched = withBaseProject(text, baseProject);
	if (patched !== text) {
		await fs.writeFile(manifest, patched, 'utf8');
	}
}

/**
 * Подключает проекты по порядку: базовый раньше расширения и внешних объектов,
 * которые ссылаются на него по имени.
 *
 * @param dirs - Каталоги проектов относительно рабочей области либо абсолютные
 * @returns Итог первого неудавшегося подключения либо успех
 */
export async function registerProjects(
	dirs: readonly (string | undefined)[],
	workspaceDir: string,
	context: EdtBridgeContext
): Promise<EdtRunResult> {
	for (const dir of dirs) {
		if (dir === undefined) {
			continue;
		}
		const projectDir = path.resolve(context.workspaceRoot, dir);
		const registered = await ensureProjectRegistered(projectDir, workspaceDir, context.workspaceRoot, context.output);
		if (registered.exitCode !== 0) {
			return registered;
		}
	}
	return { exitCode: 0 };
}

/**
 * Кладёт в промежуточный каталог объекты выгрузки конфигуратора из каталога
 * исходников команды: по каталогу объекта на каждый, как их держит раннер.
 *
 * @returns Каталоги объектов в промежуточном каталоге
 */
export async function stageDesignerExternals(
	step: EdtDesignerCopy,
	workspaceRoot: string,
	layout: ProjectLayout
): Promise<string[]> {
	const target = path.resolve(workspaceRoot, step.target);
	const copied: string[] = [];
	for (const root of designerExternalsUnder(layout, workspaceRoot, step.designerSource)) {
		const destination = path.join(target, path.basename(root.dir));
		await fs.rm(destination, { recursive: true, force: true });
		await fs.cp(root.dir, destination, { recursive: true });
		copied.push(destination);
	}
	return copied;
}

/**
 * Перекладывает выгрузку внешних объектов в раскладку раннера.
 *
 * EDT пишет `ExternalDataProcessors/<Имя>.xml`, раннер и конфигуратор держат
 * описание в корне каталога объекта: `<Имя>.xml` и `<Имя>/` рядом.
 *
 * @param target - Каталог выгрузки
 * @param only - Имя объекта, когда нужен он один; остальные из выгрузки убираются
 * @returns Имена переложенных объектов
 */
export async function flattenExternalExport(target: string, only?: string): Promise<string[]> {
	const names: string[] = [];
	for (const kind of EXTERNAL_DIRECTORIES) {
		const directory = path.join(target, kind);
		let entries: Dirent[];
		try {
			entries = await fs.readdir(directory, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.xml')) {
				continue;
			}
			const name = entry.name.slice(0, -'.xml'.length);
			if (only !== undefined && name !== only) {
				continue;
			}
			await fs.rename(path.join(directory, entry.name), path.join(target, entry.name));
			const nested = path.join(directory, name);
			if (await exists(nested)) {
				await fs.rename(nested, path.join(target, name));
			}
			names.push(name);
		}
		await fs.rm(directory, { recursive: true, force: true });
	}
	return names;
}

/**
 * Подменяет объект в выгрузке проекта его новой выгрузкой: описание `<Имя>.xml`
 * и каталог `<Имя>` рядом с ним.
 *
 * @param exportDir - Выгрузка проекта в раскладке раннера
 * @param sourceDescriptor - Файл описания из новой выгрузки объекта
 * @param name - Имя объекта в проекте
 */
export async function replaceExternalObject(exportDir: string, sourceDescriptor: string, name: string): Promise<void> {
	const descriptor = path.join(exportDir, `${name}.xml`);
	await fs.rm(objectDirectoryOf(descriptor), { recursive: true, force: true });
	await copyExternalDump(sourceDescriptor, descriptor);
}

async function exists(target: string): Promise<boolean> {
	try {
		await fs.access(target);
		return true;
	} catch {
		return false;
	}
}
