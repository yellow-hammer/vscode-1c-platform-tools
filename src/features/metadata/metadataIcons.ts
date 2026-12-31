import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

const METADATA_OBJECT_TYPE_ALIASES: Record<string, string> = {
	BusinessProcesses: 'BusinessProcess',
	Catalogs: 'Catalog',
	Documents: 'Document',
	DocumentJournals: 'DocumentJournal',
	Enums: 'Enum',
	Reports: 'Report',
	DataProcessors: 'DataProcessor',
	ChartsOfCharacteristicTypes: 'ChartOfCharacteristicTypes',
	ChartsOfAccounts: 'ChartOfAccounts',
	ChartsOfCalculationTypes: 'ChartOfCalculationTypes',
	InformationRegisters: 'InformationRegister',
	AccumulationRegisters: 'AccumulationRegister',
	AccountingRegisters: 'AccountingRegister',
	CalculationRegisters: 'CalculationRegister',
	Tasks: 'Task',
	ExternalDataSources: 'ExternalDataSource',
	ExchangePlans: 'ExchangePlan',
	FilterCriteria: 'FilterCriterion',
	SettingsStorages: 'SettingsStorage',
	WebServices: 'WebService',
	HTTPServices: 'HTTPService',
	IntegrationServices: 'IntegrationService',
	Queues: 'Queue',
};

/** Приводит тип узла к имени объекта в выгрузке. */
export function normalizeMetadataObjectType(objectType: string): string {
	return METADATA_OBJECT_TYPE_ALIASES[objectType] ?? objectType;
}

const METADATA_OBJECT_TYPE_ICON_BY_TYPE: Record<string, string> = {
	Subsystem: 'subsystem.svg',
	CommonModule: 'commonModule.svg',
	SessionParameter: 'sessionParameter.svg',
	Role: 'role.svg',
	CommonAttribute: 'attribute.svg',
	FilterCriterion: 'filterCriteria.svg',
	ExchangePlan: 'exchangePlan.svg',
	EventSubscription: 'eventSubscription.svg',
	ScheduledJob: 'scheduledJob.svg',
	Queue: 'queue.svg',
	FunctionalOption: 'functionalOption.svg',
	FunctionalOptionsParameter: 'functionalOptionsParameter.svg',
	DefinedType: 'enum.svg',
	CommonCommand: 'command.svg',
	CommandGroup: 'command.svg',
	CommonForm: 'form.svg',
	CommonTemplate: 'template.svg',
	CommonPicture: 'picture.svg',
	XDTOPackage: 'ws.svg',
	WebService: 'ws.svg',
	HTTPService: 'http.svg',
	WSReference: 'wsLink.svg',
	Interface: 'form.svg',
	WebSocketClient: 'wsLink.svg',
	IntegrationService: 'wsLink.svg',
	Bot: 'wsLink.svg',
	StyleItem: 'style.svg',
	Style: 'style.svg',
	Language: 'subsystem.svg',
	PaletteColor: 'style.svg',
	SettingsStorage: 'externalDataSource.svg',
	Constant: 'constant.svg',
	Catalog: 'catalog.svg',
	Document: 'document.svg',
	DocumentNumerator: 'documentNumerator.svg',
	Sequence: 'sequence.svg',
	DocumentJournal: 'documentJournal.svg',
	Enum: 'enum.svg',
	Report: 'report.svg',
	DataProcessor: 'dataProcessor.svg',
	ChartOfCharacteristicTypes: 'chartsOfCharacteristicType.svg',
	ChartOfAccounts: 'chartsOfAccount.svg',
	ChartOfCalculationTypes: 'chartsOfCalculationType.svg',
	InformationRegister: 'informationRegister.svg',
	AccumulationRegister: 'accumulationRegister.svg',
	AccountingRegister: 'accountingRegister.svg',
	CalculationRegister: 'calculationRegister.svg',
	BusinessProcess: 'businessProcess.svg',
	Task: 'task.svg',
	ExternalDataSource: 'externalDataSource.svg',
	ExternalReport: 'report.svg',
	ExternalDataProcessor: 'dataProcessor.svg',
};

const METADATA_NODE_ICONS = {
	attribute: 'attribute.svg',
	tabularSection: 'tabularSection.svg',
	tabularAttribute: 'attribute.svg',
	form: 'form.svg',
	command: 'command.svg',
	template: 'template.svg',
	operation: 'operation.svg',
	operationParameter: 'attribute.svg',
	urlTemplate: 'urlTemplate.svg',
	httpMethod: 'operation.svg',
	channel: 'wsLink.svg',
	value: 'attribute.svg',
	column: 'column.svg',
	accountingFlag: 'accountingFlag.svg',
	extDimensionAccountingFlag: 'extDimensionAccountingFlag.svg',
	dimension: 'dimension.svg',
	resource: 'resource.svg',
	recalculation: 'sequence.svg',
	addressingAttribute: 'attribute.svg',
	table: 'tabularSection.svg',
	cube: 'catalog.svg',
	function: 'command.svg',
};

export type MetadataNodeKind = keyof typeof METADATA_NODE_ICONS;

/** Одна пара тематических ресурсов для дерева и редакторов. */
export function metadataSvgIcon(
	extensionUri: vscode.Uri,
	fileName: string
): { light: vscode.Uri; dark: vscode.Uri } {
	const lightFsPath = path.join(extensionUri.fsPath, 'resources', 'metadata-tree-icons', fileName);
	const darkFsPath = path.join(
		extensionUri.fsPath,
		'resources',
		'metadata-tree-icons',
		'dark',
		fileName
	);
	const lightUri = vscode.Uri.file(lightFsPath);
	const darkUri = fs.existsSync(darkFsPath) ? vscode.Uri.file(darkFsPath) : lightUri;
	return { light: lightUri, dark: darkUri };
}

/** Возвращает значок вложенного узла дерева. */
export function metadataNodeKindIcon(nodeKind: MetadataNodeKind, extensionUri: vscode.Uri): { light: vscode.Uri; dark: vscode.Uri } {
	return metadataSvgIcon(extensionUri, METADATA_NODE_ICONS[nodeKind] ?? 'common.svg');
}

/** В WebView попадают только адреса из того же набора, что и в панели метаданных. */
export function metadataTreeIconUris(webview: vscode.Webview, extensionUri: vscode.Uri): Record<string, { light: string; dark: string }> {
	const files = { ...METADATA_OBJECT_TYPE_ICON_BY_TYPE, ...METADATA_NODE_ICONS };
	return Object.fromEntries(Object.entries(files).map(([kind, file]) => {
		const icon = metadataSvgIcon(extensionUri, file);
		return [kind, { light: webview.asWebviewUri(icon.light).toString(), dark: webview.asWebviewUri(icon.dark).toString() }];
	}));
}

/** Значок дерева и заголовка карточки для одного и того же вида метаданных. */
export function metadataObjectTypeIconFileName(objectType: string): string {
	const type = normalizeMetadataObjectType(objectType);
	return Object.hasOwn(METADATA_OBJECT_TYPE_ICON_BY_TYPE, type) ? METADATA_OBJECT_TYPE_ICON_BY_TYPE[type] : 'common.svg';
}

/** Вставляет только SVG из набора расширения. Цветом управляет тема WebView. */
export async function metadataHeaderIcon(extensionUri: vscode.Uri, objectType: string): Promise<string> {
	const file = objectType === 'Configuration' ? 'configuration.svg' : metadataObjectTypeIconFileName(objectType);
	const uri = vscode.Uri.joinPath(extensionUri, 'resources', 'metadata-tree-icons', file);
	return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}
