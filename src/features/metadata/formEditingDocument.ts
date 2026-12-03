/** Подготавливает правки md-sparrow и передаёт их текстовому документу VS Code. */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import type { MdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowParamsMutation, runMdSparrowParamsRead, supportEnabled, type MdSparrowParams } from './mdSparrowParams';
import { formContentFileOf, formatOfFile, formOwnerFileOf } from '../../shared/objectPaths';
import { formTextChange } from './formEditing';
import { designerXmlVersionToMdSparrowFlag } from './mdSparrowSchemaVersion';

const CONDITIONAL_APPEARANCE = 'ConditionalAppearance.dcssca';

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

export async function formReadonlyReason(runtime: MdSparrowRuntime, file: string, cwd: string): Promise<string | undefined> {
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
	checkAppearance = false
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
		const appearance = path.join(directory, CONDITIONAL_APPEARANCE);
		const originalPath = path.join(path.dirname(file), CONDITIONAL_APPEARANCE);
		const isAppearanceDirty = () => vscode.workspace.textDocuments.some((document) =>
			document.uri.fsPath === originalPath && document.isDirty);
		if (checkAppearance && isAppearanceDirty()) {
			throw new Error('Сохраните изменения условного оформления EDT перед правкой формы.');
		}
		const originalAppearance = checkAppearance
			? await readOptional(originalPath)
			: undefined;
		await fs.writeFile(copy, text);
		if (originalAppearance) {
			await fs.writeFile(appearance, originalAppearance);
		}
		const result = await action(copy);
		if (checkAppearance) {
			const currentAppearance = await readOptional(originalPath);
			if (isAppearanceDirty() || !sameBytes(originalAppearance, currentAppearance)) {
				throw new Error('Условное оформление EDT изменилось. Повторите действие.');
			}
			if (!sameBytes(originalAppearance, await readOptional(appearance))) {
				throw new Error('Переименование затрагивает условное оформление EDT. Сначала уберите ссылку из условного оформления.');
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
	isOpen: () => boolean
): Promise<{ content: T; answers: string[] }> {
	const reason = await formReadonlyReason(runtime, document.uri.fsPath, cwd);
	if (reason) {
		throw new Error(reason);
	}
	if (!isOpen() || document.version !== version) {
		throw new Error('Форма изменилась во время правки. Повторите действие.');
	}
	const before = document.getText();
	const checkAppearance = operations.some(({ op }) =>
		op === 'cf-form-item-rename' || op === 'cf-form-item-delete'
		|| op === 'cf-form-attribute-rename' || op === 'cf-form-attribute-delete');
	const { after, content, answers } = await withFormSnapshot(document, before, async (file) => {
		const result = await runMdSparrowParamsMutation(runtime, {
			op: 'batch',
			operations: operations.map((operation) => ({ ...operation, formXml: file, schemaVersion })),
		}, { cwd });
		if (result.exitCode !== 0) {
			throw new Error(result.stderr.trim() || result.stdout.trim() || `Код ${result.exitCode}`);
		}
		const [after, content] = await Promise.all([fs.readFile(file, 'utf8'), read(file)]);
		return { after, content, answers: JSON.parse(result.stdout) as string[] };
	}, checkAppearance);
	if (!isOpen() || document.version !== version) {
		throw new Error('Форма изменилась во время правки. Повторите действие.');
	}
	if (before !== after) {
		const { start, end, text } = formTextChange(before, after);
		const edit = new vscode.WorkspaceEdit();
		edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), text);
		if (!await vscode.workspace.applyEdit(edit)) {
			throw new Error('Не удалось применить правку формы.');
		}
	}
	return { content, answers };
}

export async function createFormPrototype(document: vscode.TextDocument): Promise<string> {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-form-'));
	const edt = formatOfFile(document.uri.fsPath) === 'edt';
	const directory = edt ? path.join(root, 'Набросок') : path.join(root, 'Набросок', 'Ext');
	try {
		await fs.mkdir(directory, { recursive: true });
		const file = path.join(directory, path.basename(document.uri.fsPath));
		await fs.writeFile(file, document.getText());
		if (edt) {
			const appearance = await readOptional(path.join(path.dirname(document.uri.fsPath), CONDITIONAL_APPEARANCE));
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
