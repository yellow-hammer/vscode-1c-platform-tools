import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { formatOfFile } from '../../shared/objectPaths';
import { beginOpenPanel, endOpenPanel, revealOpenPanel, trackOpenPanel } from '../editors/openPanels';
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

interface FormListRequest {
	attribute: string;
	mode: 'query' | 'settings';
	query: string;
	fields: string[];
	schemaFlag: string;
	apply: (edit: FormListEdit) => Promise<void>;
}

/** У модуля нет реквизита формы. Один файл может содержать несколько разных запросов. */
type ModuleQueryRequest = { mode: 'module'; query: string; caret: number };

/** Бронирует вкладку списка до создания временной схемы: её путь при каждом вызове новый. */
export async function openFormListPanel(
	file: string, attribute: string, mode: FormListRequest['mode'],
	open: () => Promise<vscode.WebviewPanel | undefined>
): Promise<vscode.WebviewPanel | undefined> {
	const key = JSON.stringify([file, attribute, mode]);
	if (revealOpenPanel('formList', key) || !beginOpenPanel('formList', key)) {
		return;
	}
	try {
		const panel = await open();
		if (panel) { trackOpenPanel('formList', key, panel); }
		return panel;
	} finally {
		endOpenPanel('formList', key);
	}
}

/** Форма принимает правку до закрытия конструктора. Модулю возвращается текст запроса. */
export async function editFormList(
	context: vscode.ExtensionContext, runtime: MdSparrowRuntime, document: vscode.TextDocument,
	request: FormListRequest | ModuleQueryRequest
): Promise<FormListEdit | undefined> {
	const file = document.uri.fsPath;
	const list = request.mode === 'module' ? undefined : request;
	const { query } = request;
	const attribute = list?.attribute ?? 'Список';
	const mode = list?.mode ?? 'query';
	const title = list?.attribute ?? path.basename(file);
	const schemaVersion = list?.schemaFlag || 'V2_20';
	async function convert(op: 'cf-form-list-schema' | 'cf-form-list-settings-preview', payload: object): Promise<string> {
		const result = await runMdSparrowParamsRead(runtime, {
			op, name: attribute, schemaVersion, payloadJson: JSON.stringify(payload),
		});
		if (result.exitCode !== 0) {
			throw new Error(result.stderr.trim() || 'Не удалось прочитать настройки динамического списка.');
		}
		return JSON.parse(result.stdout) as string;
	}
	let directory: string | undefined;
	let result: FormListEdit | undefined;
	let finish!: () => void;
	const done = new Promise<void>((resolve) => { finish = resolve; });
	const open = async () => {
		const source = mode === 'settings' ? await listSettingsSource(document, attribute) : undefined;
		const initial = await convert('cf-form-list-schema', { source, query, fields: list?.fields ?? [] });
		directory = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-list-'));
		const template = path.join(directory, 'Template.xml');
		await fs.writeFile(template, initial, 'utf8');
		const accept = async (text: string) => {
			let edit: FormListEdit;
			if (source !== undefined) {
				const schema = await fs.readFile(template, 'utf8');
				if (schema === initial) { return; }
				const after = await convert('cf-form-list-settings-preview', { source, schema });
				if (after === source) { return; }
				edit = { settings: { attribute, before: source, after } };
			} else {
				edit = { query: text };
			}
			await list?.apply(edit);
			result = edit;
		};
		return openDcsEditorPanel(context, {
			templateXmlFsPath: template, cwd: directory, schemaFlag: schemaVersion, enqueueMutation: runMdSparrowMutation,
			title: (mode === 'query' ? 'Конструктор запроса' : 'Настройки списка') + ': ' + title,
			formList: { mode, formFile: file, query, caret: request.mode === 'module' ? request.caret : undefined, accept, finish },
		});
	};
	try {
		const panel = list ? await openFormListPanel(file, attribute, mode, open) : await open();
		if (!panel) { return; }
		await done;
		return result;
	} finally {
		if (directory) { await fs.rm(directory, { recursive: true, force: true }); }
	}
}

async function listSettingsSource(document: vscode.TextDocument, attribute: string): Promise<string> {
	const file = document.uri.fsPath;
	if (formatOfFile(file) !== 'edt') { return document.getText(); }
	const directory = path.dirname(file);
	const relative = relativeListSettings(attribute);
	const [snapshot] = await readDynamicListFiles(directory, [relative]);
	if (!snapshot.before) {
		throw new Error('У реквизита «' + attribute + '» отсутствует файл настроек списка.');
	}
	const settings = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(directory, relative)));
	return settings.getText();
}
