import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { installProjectFiles } from '../../shared/installProjectFiles';
import { vendorFile } from '../../shared/pathDefaults';
import { ReleasedExtension, VANESSA_MCP } from './extensionReleases';

/**
 * Загружает весь комплект до записи, чтобы при сетевой ошибке сохранить прежние файлы.
 * @param root корень проекта, в который разобран файл расширения
 * @param extension источник расширения и имена файлов
 * @param tag тег выбранного релиза
 * @param extensionPath каталог установки 1CPT с текстом GPL 3.0
 * @param assertSaved проверка несохранённых правок в редакторе
 * @returns Промис, который разрешается после записи в vendor.
 */
export async function installExtensionLicenses(
	root: string,
	extension: ReleasedExtension,
	tag: string,
	extensionPath: string,
	assertSaved: (files: string[]) => void
): Promise<void> {
	const { owner, repo, licenseFiles } = extension;
	const base = `https://raw.githubusercontent.com/${owner}/${repo}/refs/tags/${encodeURIComponent(tag)}`;
	const entries = await Promise.all(licenseFiles.map(async name => {
		const response = await fetch(`${base}/${name}`, { signal: AbortSignal.timeout(10000) });
		if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('text/plain')) {
			throw new Error(`${name}: HTTP ${response.status}, ${response.headers.get('content-type')}`);
		}
		const bytes = Buffer.from(await response.arrayBuffer());
		if (!bytes.toString().trim()) {
			throw new Error(`Пустой файл ${name}`);
		}
		return [vendorFile(repo, name), bytes] as const;
	}));
	const files = new Map(entries);
	if (repo === VANESSA_MCP.repo) {
		// В репозитории MCP есть только LGPL 3.0, которая дополняет GPL 3.0.
		const gpl = await readFile(path.join(extensionPath, 'resources', 'licenses', 'GPL-3.0.txt'));
		files.set(vendorFile(repo, 'COPYING'), gpl);
	}
	await installProjectFiles(root, files, assertSaved);
}
