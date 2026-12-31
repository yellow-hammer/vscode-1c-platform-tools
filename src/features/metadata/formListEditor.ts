import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { formatOfFile } from '../../shared/objectPaths';
import { openDcsEditorPanel } from './dcsEditorPanel';
import { readDynamicListFiles, relativeListSettings } from './formDynamicListFiles';
import type { MdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowMutation } from './mdSparrowMutationQueue';
import { runMdSparrowParamsRead } from './mdSparrowParams';

export interface ListSettingsChange {
	attribute: string;
	before: string;
	after: string;
}

type FormListEdit = { query: string } | { settings: ListSettingsChange };

/** Открывает конструктор СКД на временной схеме. Изменения возвращаются редактору формы для общего Undo. */
export async function editFormList(
	context: vscode.ExtensionContext, runtime: MdSparrowRuntime, document: vscode.TextDocument,
	attribute: string, mode: 'query' | 'settings', query: string, fields: string[], schemaFlag: string, title = attribute, caret?: number
): Promise<FormListEdit | undefined> {
	const file = document.uri.fsPath;
	const schemaVersion = schemaFlag || 'V2_20';
	async function convert(op: 'cf-form-list-schema' | 'cf-form-list-settings-preview', payload: object): Promise<string> {
		const result = await runMdSparrowParamsRead(runtime, {
			op, name: attribute, schemaVersion, payloadJson: JSON.stringify(payload),
		});
		if (result.exitCode !== 0) {
			throw new Error(result.stderr.trim() || 'Не удалось прочитать настройки динамического списка.');
		}
		return JSON.parse(result.stdout) as string;
	}
	let source: string | undefined;
	if (mode === 'settings') {
		let settingsDocument = document;
		if (formatOfFile(file) === 'edt') {
			const directory = path.dirname(file);
			const relative = relativeListSettings(attribute);
			const [snapshot] = await readDynamicListFiles(directory, [relative]);
			if (!snapshot.before) {
				throw new Error('У реквизита «' + attribute + '» отсутствует файл настроек списка.');
			}
			settingsDocument = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(directory, relative)));
		}
		source = settingsDocument.getText();
	}
	const initial = await convert('cf-form-list-schema', { source, query, fields });
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-list-'));
	try {
		const template = path.join(directory, 'Template.xml');
		await fs.writeFile(template, initial, 'utf8');
		let finish!: (result?: string) => void;
		const done = new Promise<string | undefined>((resolve) => { finish = resolve; });
		const panel = await openDcsEditorPanel(context, {
			templateXmlFsPath: template, cwd: directory, schemaFlag: schemaVersion, enqueueMutation: runMdSparrowMutation,
			title: (mode === 'query' ? 'Конструктор запроса' : 'Настройки списка') + ': ' + title,
			formList: { mode, formFile: file, query, caret, finish },
		});
		const result = panel && await done;
		if (result === undefined) {
			return undefined;
		}
		if (source === undefined) {
			return { query: result };
		}
		const schema = await fs.readFile(template, 'utf8');
		if (schema === initial) {
			return undefined;
		}
		const after = await convert('cf-form-list-settings-preview', { source, schema });
		return after === source ? undefined : { settings: { attribute, before: source, after } };
	} finally {
		await fs.rm(directory, { recursive: true, force: true });
	}
}
