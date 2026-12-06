import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { projectTaskTemplates, readOneScriptTaskFiles, type OneScriptTaskTemplateId } from '../../shared/oneScriptTaskTemplates';
import type { ProjectKind } from '../../shared/projectKind';

const LIBRARY = 'lib-1cpt';
const MODULES = 'Модули';
const MODULE_FILE = 'Задачи1С.os';
export const ONE_SCRIPT_TASK_HELPER = `${LIBRARY}/${MODULES}/${MODULE_FILE}`;

type FileState = 'missing' | 'installed' | 'modified' | 'occupied';

interface TemplateFile {
	relativePath: string;
	source: Buffer;
	state: FileState;
	previous?: Buffer;
}

interface TaskTemplateChoice {
	id: OneScriptTaskTemplateId;
	label: string;
	description: string;
	detail: string;
	picked: boolean;
	file: TemplateFile;
}

export interface TaskTemplateInstallation {
	directory: string;
	tasks: TaskTemplateChoice[];
	helper: TemplateFile;
}

export type TaskTemplateMode = 'add' | 'recreate';

async function readRegularFile(file: string): Promise<Buffer | 'occupied' | undefined> {
	try {
		return (await fs.lstat(file)).isFile() ? await fs.readFile(file) : 'occupied';
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return undefined;
		}
		throw error;
	}
}

/** Загрузчик OneScript исполняет код всего пакета, включая его собственный сценарий загрузки. */
async function libraryDirectoryAvailable(directory: string): Promise<boolean> {
	for (const [parent, allowed] of [[LIBRARY, MODULES], [path.join(LIBRARY, MODULES), MODULE_FILE]]) {
		const fullPath = path.join(directory, parent);
		try {
			if (!(await fs.lstat(fullPath)).isDirectory()) {
				return false;
			}
			if ((await fs.readdir(fullPath)).some((name) => name !== allowed)) {
				return false;
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
				return true;
			}
			throw error;
		}
	}
	return true;
}

function marker(content: Buffer): string {
	const lineEnd = content.indexOf(10);
	const end = lineEnd < 0 ? content.length : lineEnd;
	return end < 128 ? content.toString('utf8', 0, end).replace(/^\uFEFF/, '').trimEnd() : '';
}

async function inspectFile(directory: string, sourceDir: string, relativePath: string, id: string, sourcePath = relativePath): Promise<TemplateFile> {
	const source = await fs.readFile(path.join(sourceDir, sourcePath));
	const expected = `// 1cpt: ${id}`;
	if (marker(source) !== expected) {
		throw new Error(`Повреждён шаблон ${relativePath}`);
	}
	if (relativePath === ONE_SCRIPT_TASK_HELPER && !await libraryDirectoryAvailable(directory)) {
		return { relativePath, source, state: 'occupied' };
	}
	const previous = await readRegularFile(path.join(directory, relativePath));
	if (previous === undefined) {
		return { relativePath, source, state: 'missing' };
	}
	if (previous === 'occupied' || marker(previous) !== expected) {
		return { relativePath, source, state: 'occupied' };
	}
	return { relativePath, source, previous, state: source.equals(previous) ? 'installed' : 'modified' };
}

/** Снимок содержимого для списка выбора и проверки перед заменой. */
export async function inspectOneScriptTaskTemplates(
	directory: string, extensionPath: string, kind: Exclude<ProjectKind, 'onescript'>, mode: TaskTemplateMode = 'add'
): Promise<TaskTemplateInstallation> {
	const sourceDir = path.join(extensionPath, 'resources', 'templates', 'onescript-tasks');
	const available = projectTaskTemplates(kind);
	const installed = await readOneScriptTaskFiles(directory);
	const helper = await inspectFile(directory, sourceDir, ONE_SCRIPT_TASK_HELPER, 'helpers');
	const targets = mode === 'recreate'
		? installed.flatMap(({ filePath, templateId }) => {
			const template = available.find(({ id }) => id === templateId);
			return template ? [{ template, filename: path.basename(filePath) }] : [];
		})
		: available.map((template) => ({ template, filename: `${template.name}.os` }));
	const states = { missing: '', installed: 'установлена', modified: 'изменена', occupied: 'имя занято' };
	const tasks = await Promise.all(targets.map(async ({ template, filename }) => {
		const file = await inspectFile(directory, sourceDir, filename, template.id, `${template.name}.os`);
		const aliases = mode === 'add' ? installed.filter(({ templateId, filePath }) =>
			templateId === template.id && path.relative(path.join(directory, filename), filePath) !== '') : [];
		const renamed = aliases.map(({ filePath }) => path.basename(filePath)).join(', ');
		return {
			id: template.id,
			label: path.parse(filename).name,
			description: [states[file.state], renamed && `установлена как ${renamed}`].filter(Boolean).join(' · '),
			detail: template.description,
			picked: mode === 'recreate' || (file.state === 'missing' && aliases.length === 0),
			file,
		};
	}));
	const choices = mode === 'add' ? tasks : tasks.filter(({ file }) => file.state === 'installed' || file.state === 'modified');
	return { directory, tasks: choices, helper };
}

async function writeFile(directory: string, file: TemplateFile, isDirty: (file: string) => boolean): Promise<'kept' | 'written' | 'skipped'> {
	const target = path.join(directory, file.relativePath);
	if (file.state === 'occupied' || isDirty(target)) {
		return 'skipped';
	}
	const current = await readRegularFile(target);
	if (Buffer.isBuffer(current) && current.equals(file.source)) {
		return 'kept';
	}
	if (current === undefined && file.state === 'missing') {
		await fs.mkdir(path.dirname(target), { recursive: true });
		try {
			await fs.writeFile(target, file.source, { flag: 'wx' });
			return 'written';
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
				return 'skipped';
			}
			throw error;
		}
	}
	if (file.state !== 'modified' || !Buffer.isBuffer(current) || !file.previous?.equals(current)) {
		return 'skipped';
	}
	const temporary = `${target}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(temporary, file.source, { flag: 'wx', mode: (await fs.stat(target)).mode });
		await fs.rename(temporary, target);
		return 'written';
	} finally {
		await fs.rm(temporary, { force: true });
	}
}

/** Устанавливает общую библиотеку перед выбранными задачами. Отказ от замены отменяет установку. */
export async function installOneScriptTaskTemplates(
	plan: TaskTemplateInstallation,
	selected: readonly TemplateFile[],
	confirmReplacement: (paths: readonly string[]) => Promise<boolean>,
	isDirty: (file: string) => boolean = () => false
): Promise<{ written: string[]; skipped: string[] } | undefined> {
	const files = [...new Set(selected)];
	const skipped = files.filter((file) => file.state === 'occupied').map((file) => file.relativePath);
	const eligible = files.filter((file) => file.state !== 'occupied');
	const written: string[] = [];
	if (eligible.length === 0) {
		return { written, skipped };
	}
	if (plan.helper.state === 'occupied') {
		return { written, skipped: [ONE_SCRIPT_TASK_HELPER, ...files.map((file) => file.relativePath)] };
	}
	const modified = [plan.helper, ...eligible].filter((file) => file.state === 'modified');
	if (modified.length > 0 && !await confirmReplacement(modified.map((file) => file.relativePath))) {
		return undefined;
	}
	if (!await libraryDirectoryAvailable(plan.directory)) {
		return { written, skipped: [ONE_SCRIPT_TASK_HELPER, ...files.map((file) => file.relativePath)] };
	}
	for (const file of [plan.helper, ...eligible]) {
		const outcome = await writeFile(plan.directory, file, isDirty);
		if (outcome === 'written') {
			written.push(file.relativePath);
		} else if (outcome === 'skipped') {
			if (file === plan.helper) {
				return { written, skipped: [file, ...files].map((item) => item.relativePath) };
			}
			skipped.push(file.relativePath);
		}
	}
	return { written, skipped };
}
