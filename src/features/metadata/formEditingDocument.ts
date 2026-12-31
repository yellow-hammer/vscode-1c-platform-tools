/** Подготавливает правки md-sparrow и передаёт их текстовому документу VS Code. */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { MdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowParamsMutation, runMdSparrowParamsRead, supportReadonlyReason, type MdSparrowParams } from './mdSparrowParams';
import { formContentFileOf, formatOfFile, formOwnerFileOf } from '../../shared/objectPaths';
import type { ListSettingsChange } from './formListEditor';
import { formTextChange } from './formEditing';
import { designerXmlVersionToMdSparrowFlag } from './mdSparrowSchemaVersion';
import {
	relativeListSettings, addDynamicListEdits, changedDynamicListFiles, dynamicListPaths, readDynamicListFiles,
	restoreDynamicListFiles, stageDynamicListFiles, type DynamicListFile,
} from './formDynamicListFiles';

const CONDITIONAL_APPEARANCE = 'ConditionalAppearance.dcssca';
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
// Автосохранение меняет файл на диске, но не завершает серию правок в редакторе формы.
interface FormCheckpoint {
	saved: string;
	disk: string;
}
const checkpoints = new WeakMap<vscode.TextDocument, FormCheckpoint>();
const discardingForms = new WeakSet<vscode.TextDocument>();
const savingForms = new WeakSet<vscode.TextDocument>();

interface BorrowedResources {
	directories: Set<string>;
	files: string[];
}

const borrowedResources = new WeakMap<vscode.TextDocument, Map<string, BorrowedResources>>();

async function removeEmptyDirectories(directories: Set<string>): Promise<void> {
	for (const directory of [...directories].reverse()) {
		// Только пустые каталоги этой операции. При изменении содержимого оставляем их на месте.
		await fs.rmdir(directory).catch(() => undefined);
	}
}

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

/** Файловая часть групповой отмены может завершиться позже текстовой. */
async function finishBorrowUndo(document: vscode.TextDocument, resources: BorrowedResources): Promise<void> {
	const version = document.version;
	for (let attempt = 0; attempt < 30 && !document.isClosed && version === document.version; attempt++) {
		const present = await Promise.all(resources.files.map((file) =>
			fs.lstat(file).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT')));
		if (!present.some(Boolean)) {
			await removeEmptyDirectories(resources.directories);
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

export function affectsFormDocument(form: vscode.TextDocument, changed: vscode.TextDocument): boolean {
	return form === changed || formCompanions.get(form)?.has(changed.uri.toString()) === true;
}

function dirtyCompanions(form: vscode.TextDocument): vscode.TextDocument[] {
	const linked = formCompanions.get(form);
	return linked ? vscode.workspace.textDocuments.filter((document) =>
		document.isDirty && linked.has(document.uri.toString())) : [];
}

/** Один снимок на документ, общий для всех его панелей. */
export async function beginFormEditing(form: vscode.TextDocument): Promise<void> {
	if (checkpoints.has(form)) { return; }
	const bytes = form.isDirty ? await readOptional(form.uri.fsPath) : undefined;
	const saved = bytes ? documentText(bytes, form) : form.getText();
	if (!checkpoints.has(form)) {
		checkpoints.set(form, { saved, disk: saved });
	}
}

function recordFormSave(form: vscode.TextDocument, explicit: boolean): void {
	const checkpoint = checkpoints.get(form);
	if (!checkpoint) { return; }
	checkpoint.disk = form.getText();
	if (explicit && !discardingForms.has(form)) {
		checkpoint.saved = checkpoint.disk;
	}
}

export function canDiscardFormChanges(form: vscode.TextDocument): boolean {
	const checkpoint = checkpoints.get(form);
	return checkpoint ? form.getText() !== checkpoint.saved : form.isDirty;
}

export function isFormDocumentDirty(form: vscode.TextDocument): boolean {
	return canDiscardFormChanges(form) || dirtyCompanions(form).length > 0;
}

/** Отмена касается только документа текущей формы, даже если правка затрагивала и модуль. */
export async function discardFormChanges(
	form: vscode.TextDocument, isOpen: () => boolean, confirm: (file: string) => Promise<boolean>
): Promise<boolean> {
	await beginFormEditing(form);
	const checkpoint = checkpoints.get(form);
	if (!checkpoint || !canDiscardFormChanges(form) || discardingForms.has(form)) {
		return false;
	}
	const file = form.uri.fsPath;
	const draft = form.getText();
	const saved = checkpoint.saved;
	discardingForms.add(form);
	try {
		if (!isOpen() || form.isClosed || !await confirm(file)) { return false; }
		const current = await readOptional(file);
		if (!isOpen() || form.isClosed || form.uri.fsPath !== file) { return false; }
		if (form.getText() !== draft) {
			throw new Error('Форма изменилась во время подтверждения. Проверьте правки и повторите отмену.');
		}
		const disk = current && documentText(current, form);
		if (disk === undefined || (disk !== checkpoint.disk && (disk !== draft || form.isDirty))) {
			throw new Error('Файл формы изменён на диске. Проверьте его перед отменой.');
		}
		const edit = new vscode.WorkspaceEdit();
		addTextChange(edit, form, draft, saved);
		if (!await vscode.workspace.applyEdit(edit) || form.getText() !== saved) {
			throw new Error('Не удалось отменить изменения формы.');
		}
		// Восстанавливаем также автосохранённый XML, не вызывая сохранение связанных документов.
		if (form.isDirty && !await form.save()) {
			throw new Error('Не удалось восстановить файл формы на диске.');
		}
		checkpoint.disk = saved;
		return true;
	} finally {
		discardingForms.delete(form);
	}
}

/** Сохраняет форму и только те связанные буферы, которые менял её редактор. */
export async function saveFormDocument(form: vscode.TextDocument, explicit = true): Promise<void> {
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
		if (!form.isDirty) { recordFormSave(form, explicit); }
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
	const undo = vscode.workspace.onDidChangeTextDocument(({ document, reason }) => {
		const history = borrowedResources.get(document);
		if (history && reason === vscode.TextDocumentChangeReason.Undo) {
			const created = history.get(textFingerprint(document.getText()));
			if (created) {
				void finishBorrowUndo(document, created);
			}
		}
	});
	const manual = new WeakSet<vscode.TextDocument>();
	const before = vscode.workspace.onWillSaveTextDocument(({ document, reason }) => {
		if (reason === vscode.TextDocumentSaveReason.Manual) {
			manual.add(document);
		} else {
			manual.delete(document);
		}
	});
	const after = vscode.workspace.onDidSaveTextDocument((document) => {
		recordFormSave(document, manual.delete(document) && !savingForms.has(document));
		const draft = companionDocuments.get(document);
		if (draft) {
			const text = document.getText();
			void readOptional(document.uri.fsPath).then((disk) => {
				if (disk && documentText(disk, document) === text) {
					draft.disk = disk;
				}
			}).catch(() => undefined);
		}
		if (formCompanions.has(document) && !savingForms.has(document) && !discardingForms.has(document)) {
			void saveFormDocument(document, false).catch((error: unknown) => {
				void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
			});
		}
	});
	return vscode.Disposable.from(undo, before, after);
}

/** Сохранённая копия BaseForm закрыта для записи независимо от правил поставщика. */
export async function formReadonlyState(runtime: MdSparrowRuntime, file: string, cwd: string):
	Promise<{ source: 'baseForm' | 'support'; reason: string } | undefined> {
	const directory = path.dirname(file);
	if (formatOfFile(file) === 'edt' && path.basename(directory) === EDT_BASE_FORM
		&& await readOptional(path.join(path.dirname(directory), EDT_FORM))) {
		return { source: 'baseForm', reason: 'Сохранённая форма BaseForm доступна только для чтения.' };
	}
	const objectXml = formatOfFile(file) === 'edt'
		? formOwnerFileOf(file) ?? path.join(path.dirname(file), path.basename(path.dirname(file)) + '.mdo')
		: file;
	const reason = await supportReadonlyReason(runtime, objectXml, cwd, 'Форма доступна только для просмотра.');
	return reason ? { source: 'support', reason } : undefined;
}

export async function formReadonlyReason(runtime: MdSparrowRuntime, file: string, cwd: string): Promise<string | undefined> {
	return (await formReadonlyState(runtime, file, cwd))?.reason;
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
		await copySavedBaseForm(document, directory);
		if (appearance) {
			await fs.writeFile(path.join(directory, CONDITIONAL_APPEARANCE), appearance);
		}
		return await action(copy);
	} finally {
		await fs.rm(directory, { recursive: true, force: true });
	}
}

async function copySavedBaseForm(form: vscode.TextDocument, directory: string): Promise<void> {
	const uri = vscode.Uri.file(path.join(path.dirname(form.uri.fsPath), EDT_BASE_FORM, EDT_FORM));
	const draft = formCompanions.get(form)?.has(uri.toString())
		&& vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString() && doc.isDirty);
	const base = draft ? Buffer.from((await readCompanion(form, draft)).before) : await readOptional(uri.fsPath);
	if (base) {
		await fs.mkdir(path.join(directory, EDT_BASE_FORM));
		await fs.writeFile(path.join(directory, EDT_BASE_FORM, EDT_FORM), base);
	}
}

interface BorrowSnapshot {
	root: string;
	changes: { snapshot: CompanionSnapshot; after: string }[];
	created: DynamicListFile[];
}

/** Дерево с теми же относительными путями позволяет библиотеке найти оригинал и вернуть зависимости. */
export async function withBorrowSnapshot<T>(
	form: vscode.TextDocument, text: string, configuration: string, related: readonly string[], plan: BorrowSnapshot,
	action: (file: string, configuration: string) => Promise<T>
): Promise<T> {
	const file = form.uri.fsPath;
	const edt = formatOfFile(file) === 'edt';
	const owner = formOwnerFileOf(file);
	const base = edt ? path.join(path.dirname(file), EDT_BASE_FORM, EDT_FORM) : undefined;
	const root = edt ? path.dirname(path.dirname(configuration)) : path.dirname(configuration);
	plan.root = root;
	const relative = (source: string) => {
		const part = path.relative(root, source);
		if (!part || part === '..' || part.startsWith('..' + path.sep) || path.isAbsolute(part)) {
			throw new Error('Не удалось определить путь формы в расширении.');
		}
		return part;
	};
	// У собственного списка источник и владелец формы совпадают. Один буфер правим только раз.
	const paths = new Set([configuration, owner, base].filter((value): value is string => Boolean(value)).map(relative));
	for (const part of related) {
		const source = path.resolve(root, part);
		if (!path.relative(file, source)) {
			throw new Error('В списке зависимостей обнаружена сама форма.');
		}
		paths.add(relative(source));
	}
	const snapshots = await Promise.all([...paths].map(async (part) =>
		readCompanion(form, await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root, part))))));
	const directory = await fs.mkdtemp(path.join(root, '.1cpt-form-'));
	try {
		const staged = new Set([relative(file)]);
		const copy = path.join(directory, relative(file));
		await fs.mkdir(path.dirname(copy), { recursive: true });
		await fs.writeFile(copy, text);
		for (const snapshot of snapshots) {
			const part = relative(snapshot.document.uri.fsPath);
			staged.add(part);
			const destination = path.join(directory, part);
			await fs.mkdir(path.dirname(destination), { recursive: true });
			const bom = snapshot.disk.subarray(0, 3).equals(Buffer.from('\uFEFF')) ? '\uFEFF' : '';
			await fs.writeFile(destination, snapshot.document.isDirty ? bom + snapshot.before : snapshot.disk);
		}
		const result = await action(copy, path.join(directory, relative(configuration)));
		for (const snapshot of snapshots) {
			const bytes = await fs.readFile(path.join(directory, relative(snapshot.document.uri.fsPath)));
			plan.changes.push({ snapshot, after: documentText(bytes, snapshot.document) });
		}
		for (const entry of await fs.readdir(directory, { recursive: true, withFileTypes: true })) {
			if (!entry.isFile()) { continue; }
			const created = path.join(entry.parentPath, entry.name);
			const relativePath = path.relative(directory, created);
			if (!staged.has(relativePath)) {
				plan.created.push({ relativePath, after: await fs.readFile(created) });
			}
		}
		return result;
	} finally {
		await fs.rm(directory, { recursive: true, force: true });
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
	companion?: FormCompanionChange, settings?: ListSettingsChange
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
	const edt = formatOfFile(document.uri.fsPath) === 'edt';
	const relative = settings && edt ? relativeListSettings(settings.attribute) : undefined;
	const paths = new Set(dynamicListPaths(operations));
	if (relative) { paths.add(relative); }
	const dynamicFiles = edt ? await readDynamicListFiles(formDirectory, [...paths]) : [];
	const settingsFile = relative && dynamicFiles.find((item) => item.relativePath === relative);
	const listDoc = settingsFile && settingsFile.before
		? await readCompanion(document, await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(formDirectory, settingsFile.relativePath))))
		: undefined;
	if (settings && (edt ? listDoc?.before : before) !== settings.before) {
		throw new Error('Настройки списка изменились. Откройте их снова.');
	}
	const updatedForm = settings && !edt ? settings.after : before;
	const borrow = operations.find(({ op }) => op === 'cf-form-attribute-borrow');
	const plan: BorrowSnapshot = { root: formDirectory, changes: [], created: [] };
	if (borrow && (!borrow.configurationXml || operations.length !== 1)) {
		throw new Error('Для заимствования выберите один реквизит формы расширения.');
	}
	const prepare = async (file: string, configurationXml?: string) => {
		const directory = path.dirname(file);
		await stageDynamicListFiles(directory, dynamicFiles);
		if (settings && relative && listDoc) {
			const bom = listDoc.disk.subarray(0, 3).equals(Buffer.from('\uFEFF')) ? '\uFEFF' : '';
			await fs.writeFile(path.join(directory, relative), bom + settings.after);
		}
		const result = operations.length ? await runMdSparrowParamsMutation(runtime, {
			op: 'batch',
			operations: operations.map((operation) => ({
				...operation, formXml: file, schemaVersion, ...(configurationXml ? { configurationXml } : {}),
			})),
		}, { cwd }) : { exitCode: 0, stdout: '[]', stderr: '' };
		if (result.exitCode !== 0) {
			throw new Error(result.stderr.trim() || result.stdout.trim() || `Код ${result.exitCode}`);
		}
		const [after, content, afterAppearance, changedLists] = await Promise.all([
			fs.readFile(file, 'utf8'), read(file),
			checkAppearance ? readOptional(path.join(directory, CONDITIONAL_APPEARANCE)) : undefined,
			changedDynamicListFiles(directory, dynamicFiles),
		]);
		return { after, content, answers: JSON.parse(result.stdout) as string[], afterAppearance, changedLists };
	};
	let related: string[] = [];
	if (borrow) {
		const result = await runMdSparrowParamsRead(runtime, {
			...borrow, op: 'cf-form-attribute-borrow-files', formXml: document.uri.fsPath, schemaVersion,
		}, { cwd });
		if (result.exitCode !== 0) {
			throw new Error(result.stderr.trim() || 'Не удалось определить связанные файлы формы.');
		}
		related = JSON.parse(result.stdout) as string[];
	}
	const { after, content, answers, afterAppearance, changedLists } = borrow?.configurationXml
		? await withBorrowSnapshot(document, updatedForm, borrow.configurationXml, related, plan, prepare)
		: await withFormSnapshot(document, updatedForm, prepare,
			appearance && (appearance.document.isDirty ? Buffer.from(appearance.before, 'utf8') : appearance.disk));
	const companions = [appearance, module, listDoc, ...plan.changes.map(({ snapshot }) => snapshot)]
		.filter((snapshot): snapshot is CompanionSnapshot => Boolean(snapshot));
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
	const listUpdate = changedLists.find((item) => item.relativePath === relative && item.before && item.after);
	const resources = borrow ? plan.created : changedLists.filter((item) => item !== listUpdate);
	const directories = new Set<string>();
	await addDynamicListEdits(edit, plan.root, resources, borrow ? directories : undefined);
	if (!isOpen() || document.version !== version) {
		throw new Error('Форма изменилась во время правки. Повторите действие.');
	}
	addTextChange(edit, document, before, after);
	const updated = plan.changes;
	if (appearance && afterAppearance) {
		updated.push({ snapshot: appearance, after: documentText(afterAppearance, appearance.document) });
	}
	if (module && companion) {
		updated.push({ snapshot: module, after: companion.after });
	}
	if (listUpdate?.after && listDoc) {
		updated.push({ snapshot: listDoc, after: documentText(listUpdate.after, listDoc.document) });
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
			await restoreDynamicListFiles(plan.root, resources);
			await removeEmptyDirectories(directories);
			throw error;
		}
	}
	if (directories.size) {
		const history = borrowedResources.get(document) ?? new Map<string, BorrowedResources>();
		history.set(textFingerprint(before), {
			directories, files: plan.created.map((file) => path.join(plan.root, file.relativePath)),
		});
		borrowedResources.set(document, history);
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
