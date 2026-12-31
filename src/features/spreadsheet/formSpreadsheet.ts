import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { renderEmbeddedSpreadsheet, type SpreadsheetDto } from './spreadsheetHtml';

interface Attribute {
	'@_name': string;
	Settings?: { '#text'?: string };
}

// В ответе md-sparrow 0.8 отсутствуют цвета и общая граница ячейки.
function completeFormats(sheet: SpreadsheetDto, xml: string): void {
	const parser = new XMLParser({
		removeNSPrefix: true, processEntities: false, parseTagValue: false,
		stopNodes: ['document.rowsItem', 'document.columns'],
		isArray: (_, key) => key === 'document.format'
	});
	const formats: Record<string, string>[] = parser.parse(xml).document?.format ?? [];
	sheet.formats?.forEach((format, index) => {
		const source = formats[index];
		if (!source || !format) {
			return;
		}
		for (const key of ['backColor', 'textColor', 'borderColor'] as const) {
			if (/^#[\da-f]{6}$/i.test(source[key])) {
				format[key] = source[key];
			}
		}
		if (/^\d+$/.test(source.border)) {
			format.border = Number(source.border);
		}
	});
}

/** Передаёт встроенные листы читателю макетов с унаследованными пространствами имён. */
export async function formSheetPreviews(
	xml: string, names: readonly string[], read: (file: string) => Promise<SpreadsheetDto>,
	onError: (name: string, error: unknown) => void
): Promise<Record<string, string>> {
	const parser = new XMLParser({
		ignoreAttributes: false, processEntities: false, parseTagValue: false,
		stopNodes: ['*.Settings', 'Form.ChildItems', 'Form.Commands'],
		isArray: (_, key) => key === 'Form.Attributes.Attribute'
	});
	const form: { Attributes?: { Attribute?: Attribute[] } } = parser.parse(xml).Form;
	const previews: Record<string, string> = Object.create(null);
	for (const attribute of form?.Attributes?.Attribute ?? []) {
		const name = attribute['@_name'];
		const fragment = attribute.Settings?.['#text'];
		if (!names.includes(name) || !fragment || /<!(DOCTYPE|ENTITY)/i.test(fragment)) {
			continue;
		}
		const namespaces = Object.entries({ ...form, ...form.Attributes, ...attribute, ...attribute.Settings })
			.filter(([key]) => /^@_xmlns:[\w.-]+$/.test(key))
			.map(([key, value]) => `${key.slice(2)}="${String(value).replaceAll('"', '&quot;')}"`).join(' ');
		const document = `<document xmlns="http://v8.1c.ru/8.2/data/spreadsheet" ${namespaces}>${fragment}</document>`;
		try {
			const dir = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-sheet-'));
			try {
				const file = path.join(dir, 'Template.xml');
				await fs.writeFile(file, document, 'utf8');
				const sheet = await read(file);
				completeFormats(sheet, document);
				previews[name] = renderEmbeddedSpreadsheet(sheet);
			} finally {
				await fs.rm(dir, { recursive: true, force: true });
			}
		} catch (error) {
			onError(name, error);
		}
	}
	return previews;
}
