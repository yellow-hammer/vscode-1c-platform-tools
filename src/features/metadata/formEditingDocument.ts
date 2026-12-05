/** Подготавливает правки md-sparrow и передаёт их текстовому документу VS Code. */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { MdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowParamsMutation, runMdSparrowParamsRead, supportEnabled, type MdSparrowParams } from './mdSparrowParams';
import { formContentFileOf, formatOfFile, formOwnerFileOf } from '../../shared/objectPaths';
import { enclosingEdtProject } from '../../shared/projectLayout';
import { formTextChange } from './formEditing';
import { designerXmlVersionToMdSparrowFlag } from './mdSparrowSchemaVersion';
import {
	addDynamicListEdits, changedDynamicListFiles, dynamicListPaths, readDynamicListFiles,
	restoreDynamicListFiles, stageDynamicListFiles,
} from './formDynamicListFiles';

const CONDITIONAL_APPEARANCE = 'ConditionalAppearance.dcssca';
const EDT_MANIFEST = path.join('DT-INF', 'PROJECT.PMF');
const EDT_BASE_FORM = 'BaseForm';
const EDT_FORM = 'Form.form';

/** Изменение связанного документа, рассчитанное по проверенной версии его текста. */
export interface FormCompanionChange {
	document: vscode.TextDocument;
	version: number;
	before: string;
	after: string;
}

interface CompanionSnapshot {
	document: vscode.TextDocument;
	version: number;
	before: string;
	disk: Buffer;
}

interface CompanionDraft {
	disk: Buffer;
	/** Храним отпечатки состояний, к которым возвращают штатные Undo и Redo. */
	structuredStates: Set<string>;
}

const formCompanions = new WeakMap<vscode.TextDocument, Map<string, CompanionDraft>>();
const companionDocuments = new WeakMap<vscode.TextDocument, CompanionDraft>();
const savingForms = new WeakSet<vscode.TextDocument>();

async function readOptional(file: string): Promise<Buffer | undefined> {
	try {
		return await fs.readFile(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
			throw error;
		}
		return undefined;
	}
}

function sameBytes(before?: Buffer, after?: Buffer): boolean {
	return before && after ? before.equals(after) : before === after;
}

function textFingerprint(text: string): string {
	return createHash('sha256').update(text).digest('hex');
}

function documentText(bytes: Buffer, document: vscode.TextDocument): string {
	const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
	return bytes.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n|\r|\n/g, eol);
}

function companionConflict(document: vscode.TextDocument): Error {
	return new Error(`Связанный файл «${path.basename(document.fileName)}» изменился. Проверьте его и повторите действие.`);
}

async function readCompanion(form: vscode.TextDocument, document: vscode.TextDocument): Promise<CompanionSnapshot> {
	const version = document.version;
	const before = document.getText();
	const disk = await readOptional(document.uri.fsPath);
	if (!disk || document.version !== version) {
		throw companionConflict(document);
	}
	const draft = formCompanions.get(form)?.get(document.uri.toString());
	const knownDraft = draft?.structuredStates.has(textFingerprint(before)) && sameBytes(draft.disk, disk);
	if (document.isDirty ? !knownDraft : documentText(disk, document) !== before) {
		throw companionConflict(document);
	}
	if (draft) {
		companionDocuments.set(document, draft);
	}
	return { document, version, before, disk };
}

function linkCompanion(form: vscode.TextDocument, snapshot: CompanionSnapshot, after: string): void {
	const { document, disk, before } = snapshot;
	const byUri = formCompanions.get(form) ?? new Map<string, CompanionDraft>();
	const draft = byUri.get(document.uri.toString()) ?? { disk, structuredStates: new Set<string>() };
	draft.disk = disk;
	draft.structuredStates.add(textFingerprint(before));
	draft.structuredStates.add(textFingerprint(after));
	byUri.set(document.uri.toString(), draft);
	formCompanions.set(form, byUri);
	companionDocuments.set(document, draft);
}

export function affectsFormDocument(form: vscode.TextDocument, changed: vscode.TextDocument): boolean {
	return form === changed || formCompanions.get(form)?.has(changed.uri.toString()) === true;
}

function dirtyCompanions(form: vscode.TextDocument): vscode.TextDocument[] {
	const linked = formCompanions.get(form);
	return linked ? vscode.workspace.textDocuments.filter((document) =>
		document.isDirty && linked.has(document.uri.toString())) : [];
}

export function isFormDocumentDirty(form: vscode.TextDocument): boolean {
	return form.isDirty || dirtyCompanions(form).length > 0;
}

/** Сохраняет форму и только те связанные буферы, которые менял её редактор. */
export async function saveFormDocument(form: vscode.TextDocument): Promise<void> {
	if (savingForms.has(form)) {
		return;
	}
	savingForms.add(form);
	try {
		const version = form.version;
		const snapshots = await Promise.all(dirtyCompanions(form).map((document) => readCompanion(form, document)));
		if (form.version !== version || snapshots.some((snapshot) => snapshot.document.version !== snapshot.version)) {
			throw new Error('Форма или связанный файл изменились во время сохранения. Повторите действие.');
		}
		if (form.isDirty && !await form.save()) {
			throw new Error('Не удалось сохранить форму.');
		}
		for (const snapshot of snapshots) {
			const { document } = snapshot;
			const disk = await readOptional(document.uri.fsPath);
			if (document.version !== snapshot.version || (document.isDirty && !sameBytes(disk, snapshot.disk))) {
				throw companionConflict(document);
			}
			if (document.isDirty && !await document.save()) {
				throw new Error(`Не удалось сохранить связанный файл «${path.basename(document.fileName)}».`);
			}
			const saved = await readOptional(document.uri.fsPath);
			const draft = formCompanions.get(form)?.get(document.uri.toString());
			if (draft && saved && documentText(saved, document) === snapshot.before) {
				draft.disk = saved;
			}
		}
	} finally {
		savingForms.delete(form);
	}
}

/** Перехватывает результат штатного сохранения формы через меню, Ctrl+S и автосохранение. */
export function registerFormCompanionSaves(): vscode.Disposable {
	return vscode.workspace.onDidSaveTextDocument((document) => {
		const draft = companionDocuments.get(document);
		if (draft) {
			const text = document.getText();
			void readOptional(document.uri.fsPath).then((disk) => {
				if (disk && documentText(disk, document) === text) {
					draft.disk = disk;
				}
			}).catch(() => undefined);
		}
		if (formCompanions.has(document) && !savingForms.has(document)) {
			void saveFormDocument(document).catch((error: unknown) => {
				void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
			});
		}
	});
}

export async function formReadonlyReason(runtime: MdSparrowRuntime, file: string, cwd: string): Promise<string | undefined> {
	const directory = path.dirname(file);
	if (formatOfFile(file) === 'edt' && path.basename(directory) === EDT_BASE_FORM
		&& await readOptional(path.join(path.dirname(directory), EDT_FORM))) {
		return 'Сохранённая форма BaseForm доступна только для чтения.';
	}
	if (!supportEnabled()) {
		return undefined;
	}
	const objectXml = formatOfFile(file) === 'edt'
		? formOwnerFileOf(file) ?? path.join(path.dirname(file), path.basename(path.dirname(file)) + '.mdo')
		: file;
	const result = await runMdSparrowParamsRead(runtime, { op: 'cf-support-object-get', objectXml }, { cwd });
	if (result.exitCode !== 0) {
		// Внешняя форма может жить без исходников конфигурации и правил поддержки.
		return undefined;
	}
	const state = JSON.parse(result.stdout) as { editable?: boolean; reason?: string };
	return state.editable === false ? state.reason || 'Форма доступна только для просмотра.' : undefined;
}

/** Путь временной формы сохраняет контекст выгрузки: язык, версию проекта EDT и данные владельца. */
export async function withFormSnapshot<T>(
	document: vscode.TextDocument,
	text: string,
	action: (file: string) => Promise<T>,
	appearance?: Buffer
): Promise<T> {
	const file = document.uri.fsPath;
	const edt = formatOfFile(file) === 'edt';
	if (!edt) {
		const copy = path.join(path.dirname(file), `.1cpt-form-${randomUUID()}.tmp`);
		await fs.writeFile(copy, text, { flag: 'wx' });
		try {
			return await action(copy);
		} finally {
			await fs.rm(copy, { force: true });
		}
	}
	const directory = await fs.mkdtemp(path.join(path.dirname(path.dirname(file)), '.1cpt-form-'));
	try {
		const copy = path.join(directory, path.basename(file));
		await fs.writeFile(copy, text);
		await copySavedBaseForm(file, directory);
		if (appearance) {
			await fs.writeFile(path.join(directory, CONDITIONAL_APPEARANCE), appearance);
		}
		return await action(copy);
	} finally {
		await fs.rm(directory, { recursive: true, force: true });
	}
}

async function copySavedBaseForm(formFile: string, directory: string): Promise<void> {
	const base = await readOptional(path.join(path.dirname(formFile), EDT_BASE_FORM, EDT_FORM));
	if (base) {
		await fs.mkdir(path.join(directory, EDT_BASE_FORM));
		await fs.writeFile(path.join(directory, EDT_BASE_FORM, EDT_FORM), base);
	}
}

export async function applyFormChanges<T>(
	document: vscode.TextDocument,
	runtime: MdSparrowRuntime,
	schemaVersion: string,
	cwd: string,
	operations: readonly MdSparrowParams[],
	version: number,
	read: (file: string) => Promise<T>,
	isOpen: () => boolean,
	companion?: FormCompanionChange
): Promise<{ content: T; answers: string[] }> {
	const reason = await formReadonlyReason(runtime, document.uri.fsPath, cwd);
	if (reason) {
		throw new Error(reason);
	}
	if (!isOpen() || document.version !== version) {
		throw new Error('Форма изменилась во время правки. Повторите действие.');
	}
	const before = document.getText();
	const checkAppearance = formatOfFile(document.uri.fsPath) === 'edt' && operations.some(({ op }) =>
		op === 'cf-form-item-rename' || op === 'cf-form-item-delete'
		|| op === 'cf-form-attribute-rename' || op === 'cf-form-attribute-delete');
	const appearancePath = path.join(path.dirname(document.uri.fsPath), CONDITIONAL_APPEARANCE);
	const appearanceUri = vscode.Uri.file(appearancePath);
	const appearanceDocument = checkAppearance && (vscode.workspace.textDocuments.find(({ uri }) =>
		uri.toString() === appearanceUri.toString()) ?? (await readOptional(appearancePath)
		? await vscode.workspace.openTextDocument(appearanceUri) : undefined));
	const appearance = appearanceDocument ? await readCompanion(document, appearanceDocument) : undefined;
	const module = companion ? await readCompanion(document, companion.document) : undefined;
	if (companion && (module?.version !== companion.version || module.before !== companion.before)) {
		throw companionConflict(companion.document);
	}
	const formDirectory = path.dirname(document.uri.fsPath);
	const dynamicFiles = formatOfFile(document.uri.fsPath) === 'edt'
		? await readDynamicListFiles(formDirectory, dynamicListPaths(operations)) : [];
	const { after, content, answers, afterAppearance, changedLists } = await withFormSnapshot(document, before, async (file) => {
		const directory = path.dirname(file);
		await stageDynamicListFiles(directory, dynamicFiles);
		const result = await runMdSparrowParamsMutation(runtime, {
			op: 'batch',
			operations: operations.map((operation) => ({ ...operation, formXml: file, schemaVersion })),
		}, { cwd });
		if (result.exitCode !== 0) {
			throw new Error(result.stderr.trim() || result.stdout.trim() || `Код ${result.exitCode}`);
		}
		const [after, content, afterAppearance, changedLists] = await Promise.all([
			fs.readFile(file, 'utf8'), read(file),
			checkAppearance ? readOptional(path.join(directory, CONDITIONAL_APPEARANCE)) : undefined,
			changedDynamicListFiles(directory, dynamicFiles),
		]);
		return { after, content, answers: JSON.parse(result.stdout) as string[], afterAppearance, changedLists };
	}, appearance && (appearance.document.isDirty ? Buffer.from(appearance.before, 'utf8') : appearance.disk));
	const companions = [appearance, module].filter((snapshot): snapshot is CompanionSnapshot => Boolean(snapshot));
	const current = await Promise.all(companions.map(({ document }) => readOptional(document.uri.fsPath)));
	if (checkAppearance && (appearance ? !afterAppearance : afterAppearance || await readOptional(appearancePath))) {
		throw new Error('Условное оформление EDT изменилось. Повторите действие.');
	}
	for (let index = 0; index < companions.length; index += 1) {
		const snapshot = companions[index];
		if (snapshot.document.version !== snapshot.version || !sameBytes(current[index], snapshot.disk)) {
			throw companionConflict(snapshot.document);
		}
	}
	const edit = new vscode.WorkspaceEdit();
	await addDynamicListEdits(edit, formDirectory, changedLists);
	if (!isOpen() || document.version !== version) {
		throw new Error('Форма изменилась во время правки. Повторите действие.');
	}
	addTextChange(edit, document, before, after);
	const updated: { snapshot: CompanionSnapshot; after: string }[] = [];
	if (appearance && afterAppearance) {
		updated.push({ snapshot: appearance, after: documentText(afterAppearance, appearance.document) });
	}
	if (module && companion) {
		updated.push({ snapshot: module, after: companion.after });
	}
	const linked = updated.filter(({ snapshot, after }) => snapshot.before !== after);
	for (const { snapshot, after } of linked) {
		addTextChange(edit, snapshot.document, snapshot.before, after);
	}
	if (edit.size > 0) {
		try {
			if (!await vscode.workspace.applyEdit(edit)) {
				throw new Error('Не удалось применить правку формы.');
			}
		} catch (error) {
			await restoreDynamicListFiles(formDirectory, changedLists);
			throw error;
		}
	}
	for (const { snapshot, after } of linked) {
		linkCompanion(document, snapshot, after);
	}
	return { content, answers };
}

function addTextChange(edit: vscode.WorkspaceEdit, document: vscode.TextDocument, before: string, after: string): void {
	if (before !== after) {
		const { start, end, text } = formTextChange(before, after);
		edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), text);
	}
}

export async function createFormPrototype(document: vscode.TextDocument): Promise<string> {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-form-'));
	const source = document.uri.fsPath;
	const edt = formatOfFile(source) === 'edt';
	const directory = edt ? path.join(root, 'src', 'CommonForms', 'Набросок') : path.join(root, 'Набросок', 'Ext');
	try {
		await fs.mkdir(directory, { recursive: true });
		const file = path.join(directory, path.basename(source));
		await fs.writeFile(file, document.getText());
		if (edt) {
			const project = enclosingEdtProject(path.parse(source).root, path.dirname(source));
			const manifest = project && await readOptional(path.join(project, EDT_MANIFEST));
			if (manifest) {
				const manifestFile = path.join(root, EDT_MANIFEST);
				await fs.mkdir(path.dirname(manifestFile), { recursive: true });
				await fs.writeFile(manifestFile, manifest);
			}
			const sourcePath = path.join(path.dirname(source), CONDITIONAL_APPEARANCE);
			const appearanceUri = vscode.Uri.file(sourcePath).toString();
			const opened = vscode.workspace.textDocuments.find(({ uri, isDirty }) => uri.toString() === appearanceUri && isDirty);
			const appearance = opened ? Buffer.from(opened.getText(), 'utf8') : await readOptional(sourcePath);
			if (appearance) {
				await fs.writeFile(path.join(directory, CONDITIONAL_APPEARANCE), appearance);
			}
		}
		return file;
	} catch (error) {
		await fs.rm(root, { recursive: true, force: true });
		throw error;
	}
}

/** Пустой набросок использует штатную заготовку управляемой формы. */
export async function createBlankFormPrototype(runtime: MdSparrowRuntime): Promise<{ file: string; config: string }> {
	const versions = await runMdSparrowParamsRead(runtime, { op: 'cf-format-versions', format: 'designer' });
	const latest = versions.exitCode === 0 ? (JSON.parse(versions.stdout) as { version: string }[]).at(-1) : undefined;
	if (!latest) {
		throw new Error('Не удалось определить формат формы.');
	}
	const schemaVersion = designerXmlVersionToMdSparrowFlag(latest.version);
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-form-'));
	const config = path.join(root, 'Configuration.xml');
	const name = 'Набросок';
	const objectXml = path.join(root, 'DataProcessors', name + '.xml');
	try {
		const result = await runMdSparrowParamsMutation(runtime, {
			op: 'batch',
			operations: [
				{ op: 'init-empty-cf', schemaVersion, targetCfRoot: root },
				{ op: 'add-md-object', schemaVersion, configurationXml: config, type: 'DATA_PROCESSOR', name },
				{ op: 'cf-form-compile', schemaVersion, objectXml, name, payloadJson: '{}' },
			],
		}, { cwd: root });
		if (result.exitCode !== 0) {
			throw new Error(result.stderr.trim() || 'Не удалось создать набросок формы.');
		}
		return { file: formContentFileOf(objectXml, name), config };
	} catch (error) {
		await fs.rm(root, { recursive: true, force: true });
		throw error;
	}
}
