import * as path from 'node:path';
import * as vscode from 'vscode';

/**
 * При переносе каталога VS Code может сообщить только о самом каталоге.
 * Внутри проекта следим за всем путём, снаружи только за файлом у его родителя.
 *
 * @param root - Корень проекта
 * @param report - Абсолютный путь отчёта
 * @returns Шаблон для наблюдателя VS Code
 */
export function reportWatchPattern(root: string, report: string): vscode.RelativePattern {
	const relative = path.relative(root, report);
	if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
		return new vscode.RelativePattern(vscode.Uri.file(path.dirname(report)), path.basename(report));
	}
	const segments = relative.split(path.sep);
	const chain = segments.map((_, index) => segments.slice(0, index + 1).join('/'));
	return new vscode.RelativePattern(vscode.Uri.file(root), chain.length === 1 ? relative : `{${chain.join(',')}}`);
}
