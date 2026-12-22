/**
 * Форматы экспорта ER-диаграммы. Сам экспорт выполняет webview.
 *
 * @module er/erExporters/exporterRegistry
 */

import type { ErExportFormat } from '../erTypes';

export function supportedErFormats(): readonly ErExportFormat[] {
	return ['mermaid', 'svg', 'png', 'drawio'];
}
