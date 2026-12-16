import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import { fixturePath } from './fixturePath';

export interface TestWorkspaceOptions {
	template?: 'minimal-1c-project' | 'full-1c-project' | 'empty-project';
	customFiles?: Record<string, string>; // Путь относительно workspace -> содержимое
	modifyFiles?: Record<string, (content: string) => string>; // Модификация существующих файлов
}

/**
 * Рекурсивно копирует директорию
 */
async function copyDirectory(src: string, dest: string): Promise<void> {
	await fs.mkdir(dest, { recursive: true });
	const entries = await fs.readdir(src, { withFileTypes: true });

	for (const entry of entries) {
		const srcPath = path.join(src, entry.name);
		const destPath = path.join(dest, entry.name);

		if (entry.isDirectory()) {
			await copyDirectory(srcPath, destPath);
		} else {
			await fs.copyFile(srcPath, destPath);
		}
	}
}

/**
 * Создает временный тестовый workspace на основе шаблона
 */
export async function createTestWorkspace(
	options: TestWorkspaceOptions = {}
): Promise<string> {
	const {
		template = 'minimal-1c-project',
		customFiles = {},
		modifyFiles = {}
	} = options;

	// Создаем временную директорию
	const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), '1c-test-workspace-'));

	// Копируем шаблон, если он указан и не пустой
	if (template !== 'empty-project') {
		const templatePath = fixturePath('workspace-templates', template);
		try {
			await copyDirectory(templatePath, tempDir);
		} catch (error) {
			throw new Error(
				`Не удалось скопировать шаблон ${template} из ${templatePath}: ${error}`
			);
		}
	}

	// Применяем модификации к существующим файлам
	for (const [filePath, modifier] of Object.entries(modifyFiles)) {
		const fullPath = path.join(tempDir, filePath);
		try {
			const content = await fs.readFile(fullPath, 'utf8');
			const modifiedContent = modifier(content);
			await fs.writeFile(fullPath, modifiedContent, 'utf8');
		} catch (error) {
			console.warn(`Не удалось модифицировать файл ${filePath}: ${error}`);
		}
	}

	// Добавляем/перезаписываем кастомные файлы
	for (const [filePath, content] of Object.entries(customFiles)) {
		const fullPath = path.join(tempDir, filePath);
		const dir = path.dirname(fullPath);
		await fs.mkdir(dir, { recursive: true });
		await fs.writeFile(fullPath, content, 'utf8');
	}

	return tempDir;
}

/**
 * Удаляет временный workspace
 */
export async function cleanupTestWorkspace(workspacePath: string): Promise<void> {
	try {
		await fs.rm(workspacePath, { recursive: true, force: true });
	} catch (error) {
		console.error(`Ошибка при удалении тестового workspace: ${error}`);
	}
}

/**
 * Получить содержимое файла из шаблона (для чтения эталонных данных)
 */
export async function readFixtureFile(
	template: string,
	filePath: string
): Promise<string> {
	const templatePath = fixturePath('workspace-templates', template, filePath);
	return await fs.readFile(templatePath, 'utf8');
}
