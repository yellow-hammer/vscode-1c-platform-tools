import * as path from 'node:path';
import * as vscode from 'vscode';
import { editFormList } from './formListEditor';
import { ensureMdSparrowRuntime } from './mdSparrowBootstrap';
import { supportReadonlyReason } from './mdSparrowParams';

export interface ModuleQuery {
	start: number;
	end: number;
	text: string;
	prefix: string;
	/** Исходные переводы строк и отступы до разделителя включительно. */
	separators: string[];
	caret: number;
	eol: string;
}

/** Смещения включают кавычки BSL. Не объединяем части выражения с подстановками. */
export function moduleQueryAt(source: string, offset: number): ModuleQuery | undefined {
	const tokens = /\/\/[^\r\n]*|"(?:""|[^"\r\n]|\r?\n[ \t]*\|)*"/g;
	let previousEnd = 0;
	let concatenated = false;
	for (const match of source.matchAll(tokens)) {
		const start = match.index!;
		if (start > offset) { break; }
		const raw = match[0];
		const end = start + raw.length;
		const before = source.slice(previousEnd, start).trimEnd();
		if (before) { concatenated = before.endsWith('+'); }
		previousEnd = end;
		if (raw.startsWith('//')) { continue; }
		if (offset >= end) { concatenated = false; continue; }
		const text = raw.slice(1, -1).replaceAll('""', '"').replace(/\r?\n[ \t]*\|/g, '\n');
		if (!/^(?:\s|\/\/[^\n]*\n)*(?:выбрать|select|уничтожить|drop)(?=\s|$)/iu.test(text)) {
			return undefined;
		}
		if (concatenated || /^(?:\s|\/\/[^\n]*\n)*\+/.test(source.slice(end))) {
			return undefined;
		}
		const indent = /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', start) + 1, start))![0];
		const prefix = /\n([ \t]*\|)/.exec(raw)?.[1] ?? indent + '|';
		const caret = raw.slice(1, offset - start).replaceAll('""', '"').replace(/\r?\n[ \t]*\|/g, '\n').length;
		const separators = raw.match(/\r?\n[ \t]*\|/g) ?? [];
		return { start, end, text, prefix, separators, caret, eol: source.includes('\r\n') ? '\r\n' : '\n' };
	}
	return undefined;
}

// Сопоставляем строки между правками по уникальным строкам запроса. Для одинаковых
// строк сохраняем исходный порядок, для добавленных берём отступ соседнего поля.
function queryLineSources(before: string[], after: string[]): number[] {
	const positions = new Map<string, number>();
	before.forEach((line, index) => positions.set(line, positions.has(line) ? -1 : index));
	const sources: number[] = [];
	let next = 0;
	const fill = (end: number, limit: number) => {
		while (sources.length < end) {
			sources.push(Math.min(next++, limit - 1));
		}
		next = limit;
	};
	let tail = 0;
	while (tail < Math.min(before.length, after.length) && before.at(-1 - tail) === after.at(-1 - tail)) {
		tail++;
	}
	for (let i = 0; i < after.length - tail; i++) {
		const index = positions.get(after[i]);
		if (index !== undefined && index >= next && index < before.length - tail) {
			fill(i, index);
			sources.push(next++);
		}
	}
	fill(after.length - tail, before.length - tail);
	fill(after.length, before.length);
	return sources;
}

/** Кодирует результат конструктора обратно в строку модуля с исходными отступами. */
export function moduleQueryLiteral(query: ModuleQuery, text: string): string {
	const after = text.split(/\r?\n/);
	const sources = queryLineSources(query.text.split('\n'), after);
	return '"' + after.map((line, index) => {
		const source = sources[index];
		const separator = query.separators[source - 1] ?? query.eol + query.prefix;
		return (index === 0 ? '' : separator) + line.replaceAll('"', '""');
	}).join('') + '"';
}

/** Конструктор редактирует временную схему. В модуль попадает одна отменяемая правка. */
export async function editModuleQuery(context: vscode.ExtensionContext): Promise<void> {
	const editor = vscode.window.activeTextEditor;
	if (!editor || editor.document.uri.scheme !== 'file' || !/\.bsl$/i.test(editor.document.fileName)) {
		return;
	}
	const { document } = editor;
	const version = document.version;
	const query = moduleQueryAt(document.getText(), document.offsetAt(editor.selection.active));
	if (!query) {
		void vscode.window.showInformationMessage('Поставьте курсор внутри строки запроса без конкатенации.');
		return;
	}
	const file = document.fileName;
	const cwd = path.dirname(file);
	try {
		const runtime = await ensureMdSparrowRuntime(context);
		const lock = () => supportReadonlyReason(runtime, file, cwd, 'Модуль доступен только для чтения.');
		const reason = await lock();
		if (reason) {
			void vscode.window.showWarningMessage(reason);
			return;
		}
		const result = await editFormList(context, runtime, document, 'Список', 'query', query.text, [], '', path.basename(file), query.caret);
		if (!result || !('query' in result) || result.query.replace(/\r\n/g, '\n') === query.text) {
			return;
		}
		const locked = await lock();
		if (locked) {
			void vscode.window.showWarningMessage(locked);
			return;
		}
		const target = !document.isClosed && await vscode.window.showTextDocument(document, editor.viewColumn);
		if (!target || document.version !== version) {
			const action = await vscode.window.showWarningMessage(
				'Модуль изменён или закрыт. Результат конструктора можно открыть отдельно.', 'Открыть запрос'
			);
			if (action) {
				await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: result.query }));
			}
			return;
		}
		const range = new vscode.Range(document.positionAt(query.start), document.positionAt(query.end));
		if (!await target.edit((edit) => edit.replace(range, moduleQueryLiteral(query, result.query)))) {
			throw new Error('Модуль не принял правку. Проверьте доступ к файлу.');
		}
	} catch (error) {
		void vscode.window.showErrorMessage('Не удалось изменить запрос. ' + (error instanceof Error ? error.message : String(error)));
	}
}
