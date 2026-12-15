import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { CancellationToken } from 'vscode';
import { XMLParser } from 'fast-xml-parser';
import type { EdtRunResult } from './edtRunner';

/** Ограничиваем число одновременно открытых файлов проекта. */
const READ_BATCH = 16;

function hasCdata(node: unknown): boolean {
	return typeof node === 'object' && node !== null && Object.entries(node).some(([key, value]) => {
		if (key === '#cdata') {
			return Array.isArray(value) ? value.some(Boolean) : value !== '';
		}
		return hasCdata(value);
	});
}

/** В комментариях и инструкциях обработки XML запись CDATA текстом не считается. */
async function losesText(file: string): Promise<boolean> {
	const data = await fs.readFile(file);
	const bom = data.length >= 2 ? data.readUInt16BE() : 0;
	const xml = bom === 0xfffe || bom === 0xfeff
		? new TextDecoder(bom === 0xfffe ? 'utf-16le' : 'utf-16be').decode(data)
		: data;
	if (!xml.includes('<![CDATA[')) {
		return false;
	}
	const parser = new XMLParser({ cdataPropName: '#cdata', processEntities: false, trimValues: false, parseTagValue: false });
	return hasCdata(parser.parse(xml));
}

/**
 * 1cedtcli пропускает CDATA в моделях EDT и возвращает код успеха.
 * Проверяем все проекты до очистки предыдущей выгрузки.
 *
 * @param projects - Абсолютные пути выгружаемых проектов
 * @param token - Отмена пакетной команды
 * @returns Результат проверки с путём к первому проблемному файлу
 */
export async function checkEdtExport(projects: Iterable<string>, token?: CancellationToken): Promise<EdtRunResult> {
	const roots = new Set(Array.from(projects, (project) => path.join(project, 'src')));
	try {
		for (const root of roots) {
			if (token?.isCancellationRequested) {
				return { exitCode: 1 };
			}
			const entries = await fs.readdir(root, { recursive: true, withFileTypes: true });
			const files: string[] = [];
			for (const entry of entries) {
				const file = path.join(entry.parentPath, entry.name);
				const info = entry.isSymbolicLink() ? await fs.stat(file) : entry;
				if (entry.isSymbolicLink() && info.isDirectory()) {
					roots.add(await fs.realpath(file));
				} else if (info.isFile() && /\.(mdo|form|cmi|hpwa)$/i.test(entry.name)) {
					files.push(file);
				}
			}
			for (let i = 0; i < files.length; i += READ_BATCH) {
				const group = files.slice(i, i + READ_BATCH);
				const index = (await Promise.all(group.map(losesText))).indexOf(true);
				if (token?.isCancellationRequested) {
					return { exitCode: 1 };
				}
				if (index !== -1) {
					return { exitCode: 1, error: `При выгрузке EDT потеряет текст CDATA в «${group[index]}». Замените секцию экранированным текстом XML.` };
				}
			}
		}
	} catch (error) {
		return { exitCode: 1, error: `Не удалось проверить проект перед выгрузкой. ${(error as Error).message}` };
	}
	return { exitCode: token?.isCancellationRequested ? 1 : 0 };
}
