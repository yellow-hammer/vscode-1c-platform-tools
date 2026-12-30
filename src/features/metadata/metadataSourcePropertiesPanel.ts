import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { watchMetadataSupport } from './metadataFileChanges';
import { webviewUiScriptUri } from '../../shared/webviewTemplate';
import { logger } from '../../shared/logger';
import type { MdSparrowParams } from './mdSparrowParams';
import type { MdSparrowRunResult } from './mdSparrowRunner';
import { metadataHeaderIcon } from './metadataIcons';
import { registerFormPanel } from '../editors/formPanels';
import { beginOpenPanel, endOpenPanel, revealOpenPanel, trackOpenPanel } from '../editors/openPanels';

export interface SourcePropertiesInput {
	label: string;
	sourceKind: string;
	/** Configuration.xml источника: по нему вкладка находит себя при повторном открытии. */
	configurationXmlAbs: string;
	/** Словари формата: варианты перечислимых свойств и русские подписи значений. */
	dictionaries: SourcePropertyDictionaries;
	/** Поддержка поставщика выгрузки: поставщик, версия и состояние правил. */
	support?: SourceSupportState;
	readSupport?: () => Promise<SourceSupportState | undefined>;
}

/** Состояние поддержки выгрузки из правил поставки. */
export interface SourceSupportState {
	vendor?: string;
	version?: string;
	/** Правило корня конфигурации: locked либо editable. */
	configurationState?: string;
	/** Возможность изменения включена конфигуратором. */
	editingEnabled?: boolean;
	/** Правило самого корня конфигурации: locked либо editable. */
	rootState?: string;
}

/** Перечисления и подписи приходят от md-sparrow: панель своей копии формата не держит. */
export interface SourcePropertyDictionaries {
	enums: Record<string, string[]>;
	labels: { values: Record<string, string>; byProperty: Record<string, Record<string, string>> };
	/** Роли конфигурации: кандидаты в основные роли. */
	roleNames?: string[];
}

/** Ошибка чтения ролей не должна сбрасывать подписи и варианты выбора свойств. */
export async function loadSourcePropertyDictionaries(
	configurationXml: string, schemaVersion: string, readParams: (params: MdSparrowParams) => Promise<MdSparrowRunResult>
): Promise<SourcePropertyDictionaries> {
	async function read<T>(params: MdSparrowParams, fallback: T): Promise<T> {
		try {
			const result = await readParams(params);
			if (result.exitCode !== 0) { throw new Error(result.stderr || result.stdout); }
			return JSON.parse(result.stdout) as T;
		} catch (error) {
			logger.scope('metadata').warn(params.op + ' ' + String(error));
			return fallback;
		}
	}
	const [all, labels, roleNames] = await Promise.all([
		read<Record<string, string[]>>({ op: 'cf-md-object-enums', configurationXml, schemaVersion }, {}),
		read<SourcePropertyDictionaries['labels']>({ op: 'cf-enum-labels' }, { values: {}, byProperty: {} }),
		read<string[]>({ op: 'cf-list-child-objects', configurationXml, schemaVersion, tag: 'Role' }, []),
	]);
	const enums: Record<string, string[]> = {};
	for (const [key, values] of Object.entries(all)) {
		if (key.startsWith('configuration.')) {
			enums[key.slice('configuration.'.length)] = values;
		}
	}
	return { enums, labels, roleNames };
}

export interface SourcePropertiesDto {
	name: string;
	synonym: string;
	comment: string;
	defaultRunMode: string;
	usePurposes: string[];
	scriptVariant: string;
	defaultRoles: string[];
	managedApplicationModule: string;
	sessionModule: string;
	externalConnectionModule: string;
	briefInformation: string;
	detailedInformation: string;
	copyright: string;
	vendorInformationAddress: string;
	configurationInformationAddress: string;
	vendor: string;
	version: string;
	updateCatalogAddress: string;
	dataLockControlMode: string;
	objectAutonumerationMode: string;
	modalityUseMode: string;
	synchronousPlatformExtensionAndAddInCallUseMode: string;
	interfaceCompatibilityMode: string;
	compatibilityMode: string;
}

interface SourceDraft {
	base: Partial<SourcePropertiesDto>;
	changes: Partial<SourcePropertiesDto>;
}

function same(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/** Храним только изменённые свойства. При повторном открытии остальные берём с диска. */
export function sourceDraft(base: SourcePropertiesDto, fields: Partial<SourcePropertiesDto>): SourceDraft | undefined {
	const keys = (Object.keys(fields) as (keyof SourcePropertiesDto)[]).filter((key) =>
		Object.hasOwn(base, key) && !same(base[key], fields[key]));
	return keys.length ? {
		base: Object.fromEntries(keys.map((key) => [key, base[key]])),
		changes: Object.fromEntries(keys.map((key) => [key, fields[key]])),
	} : undefined;
}

interface SourcePanelMessage {
	type?: string;
	payload?: SourcePropertiesDto;
	module?: 'externalConnection' | 'application' | 'session';
	/** Уже выбранные основные роли при подборе новой. */
	taken?: unknown;
}

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

function sourceKindLabel(sourceKind: string): string {
	switch (sourceKind) {
		case 'main':
			return 'Основная конфигурация';
		case 'extension':
			return 'Расширение';
		case 'externalErf':
			return 'Внешние отчёты';
		case 'externalEpf':
			return 'Внешние обработки';
		default:
			return sourceKind;
	}
}

export async function openMetadataSourcePropertiesPanel(
	context: vscode.ExtensionContext,
	input: SourcePropertiesInput,
	dto: SourcePropertiesDto,
	onSave: (nextDto: SourcePropertiesDto) => Promise<boolean>,
	onOpenModule: (module: 'externalConnection' | 'application' | 'session') => Promise<void>
): Promise<void> {
	if (revealOpenPanel('sourceProperties', input.configurationXmlAbs)) {
		return;
	}
	// Бронь на время чтения: повторный щелчок не открывает копию вкладки
	if (!beginOpenPanel('sourceProperties', input.configurationXmlAbs)) {
		return;
	}
	const draftKey = 'sourceDraft.' + vscode.Uri.file(input.configurationXmlAbs).toString();
	let locked = input.support?.rootState === 'locked' || input.support?.editingEnabled === false;
	const previous = locked ? undefined : context.workspaceState.get<SourceDraft>(draftKey);
	let baseline = dto;
	let latest = dto;
	if (previous) {
		const draft = sourceDraft(dto, previous.changes);
		const conflict = draft && (Object.keys(draft.changes) as (keyof SourcePropertiesDto)[])
			.some((key) => !same(dto[key], previous.base[key]));
		let restore = true;
		if (conflict) {
			const action = await vscode.window.showWarningMessage(
				'Свойства конфигурации изменились и в черновике, и на диске.',
				{ modal: true }, 'Восстановить правки', 'Удалить черновик');
			if (!action) {
				endOpenPanel('sourceProperties', input.configurationXmlAbs);
				return;
			}
			restore = action === 'Восстановить правки';
		}
		if (draft && restore) {
			latest = { ...dto, ...draft.changes };
		} else {
			await context.workspaceState.update(draftKey, undefined);
		}
	}
	const webviewRoot = vscode.Uri.joinPath(context.extensionUri, 'resources', 'webview');
	const panel = vscode.window.createWebviewPanel(
		'1cMetadataSourceProperties',
		`Свойства: ${input.label}`,
		vscode.ViewColumn.Active,
		{
			enableScripts: true,
			retainContextWhenHidden: true,
			localResourceRoots: [webviewRoot],
		}
	);
	registerFormPanel(panel);
	trackOpenPanel('sourceProperties', input.configurationXmlAbs, panel);
	endOpenPanel('sourceProperties', input.configurationXmlAbs);
	const nonce = randomUUID();
	panel.webview.html = await loadMetadataSourceHtml(
		panel.webview,
		context.extensionUri,
		dto,
		latest === dto ? undefined : latest,
		nonce,
		input.sourceKind,
		sourceKindLabel(input.sourceKind),
		input.label,
		input.dictionaries,
		input.support
	);

	let closed = false;
	panel.onDidDispose(() => { closed = true; });
	const readSupport = input.readSupport;
	if (readSupport) {
		watchMetadataSupport(panel, () => input.configurationXmlAbs, async () => {
			const support = await readSupport();
			if (!closed) {
				locked = support?.rootState === 'locked' || support?.editingEnabled === false;
				await panel.webview.postMessage({ type: 'supportChanged', support });
			}
		});
	}
	panel.webview.onDidReceiveMessage(
		async (msg: SourcePanelMessage) => {
			if (!msg || typeof msg !== 'object') {
				return;
			}
			if (msg.type === 'openModule' && msg.module) {
				await onOpenModule(msg.module);
				return;
			}
			if (msg.type === 'pickRole') {
				const taken = new Set(Array.isArray(msg.taken) ? msg.taken.map(String) : []);
				const roleNames = input.dictionaries.roleNames ?? [];
				const candidates = roleNames
					.map((name) => `Role.${name}`)
					.filter((ref) => !taken.has(ref));
				if (candidates.length === 0) {
					void vscode.window.showInformationMessage(
						roleNames.length === 0 ? 'Ролей в конфигурации не найдено.' : 'Все роли конфигурации уже выбраны.'
					);
					return;
				}
				const picked = await vscode.window.showQuickPick(
					candidates.map((ref) => ({ label: ref.replace(/^Role\./, ''), ref })),
					{ placeHolder: 'Какую роль добавить в основные' }
				);
				if (picked) {
					void panel.webview.postMessage({ type: 'rolePicked', role: picked.ref });
				}
				return;
			}
			if (locked || !msg.payload || (msg.type !== 'save' && msg.type !== 'draft')) {
				return;
			}
			latest = { ...baseline, ...msg.payload };
			await context.workspaceState.update(draftKey, sourceDraft(baseline, latest));
			if (msg.type === 'draft') {
				return;
			}
			const ok = await onSave(msg.payload);
			if (ok) {
				const previousDraft = sourceDraft(baseline, latest);
				baseline = { ...baseline, ...msg.payload };
				const current = context.workspaceState.get<SourceDraft>(draftKey);
				if (!closed || same(current, previousDraft)) {
					await context.workspaceState.update(draftKey, sourceDraft(baseline, latest));
				}
			}
			if (closed) { return; }
			// После неудачи поля не заменяются: введённое можно исправить и сохранить снова
			void panel.webview.postMessage(ok ? { type: 'saved', ok, payload: msg.payload } : { type: 'saved', ok });
		},
		undefined,
		context.subscriptions
	);
}

async function loadMetadataSourceHtml(
	webview: vscode.Webview,
	extensionUri: vscode.Uri,
	dto: SourcePropertiesDto,
	draft: SourcePropertiesDto | undefined,
	nonce: string,
	sourceKind: string,
	sourceKindLabelValue: string,
	sourceLabel: string,
	dictionaries: SourcePropertyDictionaries,
	support?: SourceSupportState
): Promise<string> {
	const templateUri = vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'metadata-source-properties.html');
	const bytes = await vscode.workspace.fs.readFile(templateUri);
	const template = new TextDecoder('utf-8').decode(bytes);
	// Общая вёрстка панелей свойств: одна и та же для объекта и конфигурации.
	const baseCssUri = webview.asWebviewUri(
		vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'metadata-object.css')
	);
	const cssUri = webview.asWebviewUri(
		vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'metadata-source-properties.css')
	);
	const jsUri = webview.asWebviewUri(
		vscode.Uri.joinPath(extensionUri, 'resources', 'webview', 'metadata-source-properties.js')
	);
	const initialJson = JSON.stringify(dto).replaceAll('<', String.raw`\u003c`);
	const dictionariesJson = JSON.stringify(
		dictionaries
	).replaceAll('<', String.raw`\u003c`);
	const supportJson = JSON.stringify(support ?? null).replaceAll('<', String.raw`\u003c`);
	const headerIcon = await metadataHeaderIcon(extensionUri, 'Configuration');
	return template
		.replaceAll('{{HEADER_ICON}}', () => headerIcon)
		.replaceAll('{{CSP_SOURCE}}', () => webview.cspSource)
		.replaceAll('{{NONCE}}', () => nonce)
		.replaceAll('{{BASE_CSS_URI}}', () => baseCssUri.toString())
		.replaceAll('{{CSS_URI}}', () => cssUri.toString())
		.replaceAll('{{UI_JS_URI}}', () => webviewUiScriptUri(webview, extensionUri))
		.replaceAll('{{JS_URI}}', () => jsUri.toString())
		.replaceAll('{{SOURCE_KIND}}', () => escapeHtml(sourceKind))
		.replaceAll('{{SOURCE_KIND_LABEL}}', () => sourceKindLabelValue === sourceLabel ? '' : escapeHtml(sourceKindLabelValue))
		.replaceAll('{{SOURCE_LABEL}}', () => escapeHtml(sourceLabel))
		.replaceAll('{{DRAFT_JSON}}', () => JSON.stringify(draft ?? null).replaceAll('<', String.raw`\u003c`))
		.replaceAll('{{INITIAL_JSON}}', () => initialJson)
		.replaceAll('{{DICTIONARIES_JSON}}', () => dictionariesJson)
		.replaceAll('{{SUPPORT_JSON}}', () => supportJson);
}
