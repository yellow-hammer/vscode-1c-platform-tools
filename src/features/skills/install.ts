import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { installProjectFiles, projectFileTarget } from '../../shared/installProjectFiles';
import { Catalog, render, sources } from './catalog';
import { editInstructions } from './codexRules';
import type { Location } from './target';

async function readInstructions(root: string): Promise<Buffer> {
	const override = await projectFileTarget(root, 'AGENTS.override.md');
	if (override.size !== undefined) {
		throw new Error('Codex пропустит AGENTS.md. Перенесите инструкции из AGENTS.override.md в AGENTS.md.');
	}
	const { file } = await projectFileTarget(root, 'AGENTS.md');
	return fs.readFile(file).catch(error => {
		if (error.code !== 'ENOENT') {
			throw error;
		}
		return Buffer.alloc(0);
	});
}

async function install(loc: Location, catalog: Catalog, withInstructions: boolean): Promise<void> {
	const { root, base, agent } = loc;
	const files = render(catalog, base, root, agent);
	const original = withInstructions ? await readInstructions(root) : undefined;
	if (original) {
		const updated = editInstructions(original, catalog);
		if (!updated.equals(original)) {
			files.set('AGENTS.md', updated);
		}
	}
	// Дерево считает набор установленным по главному SKILL.md, поэтому пишем его последним.
	const marker = path.posix.join(base, sources[catalog.source].marker, 'SKILL.md');
	const main = files.get(marker);
	if (main) {
		files.delete(marker);
		files.set(marker, main);
	}
	await installProjectFiles(root, files, loc.assertSaved, original && {
		file: 'AGENTS.md',
		verify: async () => {
			if (!original.equals(await readInstructions(root))) {
				throw new Error('AGENTS.md изменился во время установки. Проверьте файл и повторите установку.');
			}
		},
	});
}

// Два набора Codex меняют один раздел AGENTS.md. Следующий читает файл после завершения предыдущего.
let pending = Promise.resolve();

/**
 * Устанавливает весь набор в выбранный каталог.
 * @param loc место установки и проверка открытых документов
 * @param catalog проверенный набор навыков
 * @returns Промис, который разрешается после записи всех файлов набора.
 */
export function installSkills(loc: Location, catalog: Catalog): Promise<void> {
	if (loc.agent !== 'codex' || !catalog.rules.size) {
		return install(loc, catalog, false);
	}
	const next = pending.then(() => install(loc, catalog, true));
	pending = next.catch(() => {});
	return next;
}
