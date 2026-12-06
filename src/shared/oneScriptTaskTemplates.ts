import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { ProjectKind } from './projectKind';

export const ADD_PROJECT_TASKS_TITLE = 'Добавить задачи проекта 1С';

/** Типовые задачи OneScript, поставляемые в resources/templates/onescript-tasks. */
export const ONE_SCRIPT_TASK_TEMPLATES = [
	{ id: 'compile-cf', name: 'compile-cf', description: 'Собрать конфигурацию из исходников в CF', designerOnly: true },
	{ id: 'compile-cfe', name: 'compile-cfe', description: 'Собрать все расширения из исходников в CFE', designerOnly: true },
	{ id: 'compile-epf', name: 'compile-epf', description: 'Собрать все внешние обработки из исходников в EPF', designerOnly: true },
	{ id: 'compile-erf', name: 'compile-erf', description: 'Собрать все внешние отчёты из исходников в ERF', designerOnly: true },
	{ id: 'check-syntax', name: 'db-check-syntax', description: 'Проверить модули информационной базы', designerOnly: false },
	{ id: 'update-db', name: 'db-update', description: 'Применить изменения конфигурации к базе данных', designerOnly: false },
	{ id: 'decompile-cf', name: 'decompile-cf', description: 'Разобрать конфигурацию из CF в исходники', designerOnly: true },
	{ id: 'decompile-cfe', name: 'decompile-cfe', description: 'Разобрать все расширения из CFE в исходники', designerOnly: true },
	{ id: 'decompile-epf', name: 'decompile-epf', description: 'Разобрать все внешние обработки из EPF в исходники', designerOnly: true },
	{ id: 'decompile-erf', name: 'decompile-erf', description: 'Разобрать все внешние отчёты из ERF в исходники', designerOnly: true },
	{ id: 'dump-dt', name: 'dt-dump', description: 'Сохранить информационную базу в файл DT', designerOnly: false },
	{ id: 'restore-dt', name: 'dt-restore', description: 'Заменить содержимое информационной базы из файла DT', designerOnly: false },
	{ id: 'designer', name: 'open-designer', description: 'Запустить Конфигуратор с параметрами профиля', designerOnly: false },
	{ id: 'enterprise', name: 'open-enterprise', description: 'Запустить 1С:Предприятие с параметрами профиля', designerOnly: false },
	{ id: 'xml-dump-cf', name: 'xml-dump-cf', description: 'Выгрузить конфигурацию в src/cf', designerOnly: true },
	{ id: 'xml-dump-cfe', name: 'xml-dump-cfe', description: 'Выгрузить все расширения базы в src/cfe', designerOnly: true },
	{ id: 'xml-load-cf', name: 'xml-load-cf', description: 'Загрузить конфигурацию из src/cf', designerOnly: true },
	{ id: 'xml-load-cfe', name: 'xml-load-cfe', description: 'Загрузить все расширения из src/cfe', designerOnly: true },
] as const;

export type OneScriptTaskTemplateId = typeof ONE_SCRIPT_TASK_TEMPLATES[number]['id'];

const taskNames = new Intl.Collator('ru', { numeric: true });

export function projectTaskTemplates(kind: Exclude<ProjectKind, 'onescript'>) {
	return ONE_SCRIPT_TASK_TEMPLATES.filter((template) => kind !== 'edt' || !template.designerOnly)
		.sort((left, right) => taskNames.compare(left.name, right.name));
}

export interface OneScriptTaskFile {
	/** Имя файла без расширения для отображения и команды opm run. */
	name: string;
	/** Путь с фактическим именем файла в каталоге задач проекта. */
	filePath: string;
	templateId?: OneScriptTaskTemplateId;
}

export function findOneScriptTaskTemplate(id: string) {
	return ONE_SCRIPT_TASK_TEMPLATES.find((template) => template.id === id);
}

/** Принадлежность шаблону задаёт первая строка, пользовательская одноимённая задача остаётся своей. */
export function oneScriptTaskTemplateIdFromMarker(line: string): OneScriptTaskTemplateId | undefined {
	const marker = /^\uFEFF?\/\/ 1cpt: ([a-z-]+)$/.exec(line.trimEnd());
	return marker ? findOneScriptTaskTemplate(marker[1])?.id : undefined;
}

/** Узнаёт типовую задачу по началу обычного файла, в том числе после переименования. */
export async function readOneScriptTaskTemplateId(filePath: string): Promise<OneScriptTaskTemplateId | undefined> {
	try {
		if (!(await fs.lstat(filePath)).isFile()) {
			return undefined;
		}
		const file = await fs.open(filePath, 'r');
		try {
			const buffer = Buffer.alloc(128);
			const { bytesRead } = await file.read(buffer);
			const prefix = buffer.toString('utf8', 0, bytesRead);
			const end = prefix.indexOf('\n');
			if (end < 0 && bytesRead === buffer.length) {
				return undefined;
			}
			return oneScriptTaskTemplateIdFromMarker(end < 0 ? prefix : prefix.slice(0, end));
		} finally {
			await file.close();
		}
	} catch {
		return undefined;
	}
}

/** Задачи верхнего уровня и их маркеры, независимо от того, как пользователь назвал файлы. */
export async function readOneScriptTaskFiles(directory: string): Promise<OneScriptTaskFile[]> {
	const tasks: OneScriptTaskFile[] = [];
	try {
		for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.os')) {
				continue;
			}
			const name = entry.name.slice(0, -'.os'.length);
			const filePath = path.join(directory, entry.name);
			const templateId = await readOneScriptTaskTemplateId(filePath);
			tasks.push({ name, filePath, templateId });
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
			throw error;
		}
	}
	return tasks.sort((left, right) => taskNames.compare(left.name, right.name));
}
