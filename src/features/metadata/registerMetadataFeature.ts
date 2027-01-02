import { CONVENTIONAL_PATHS, projectPaths } from '../../shared/projectPaths';
import { directoryKey, invalidateProjectLayout, resolveProjectLayout, sameOrUnder } from '../../shared/projectLayout';
import {
	currentRoot,
	onDidChangeCurrentProject,
	onDidChangeProjects,
	projectByRoot,
	projectDisplayName,
	projectOf,
	runWithProject,
} from '../../shared/workspaceProjects';
import { showWorkspaceRequired } from '../../shared/configurationWriteTarget';
import { onDidChangeProjectLayout } from '../../shared/projectLayoutWatch';
import { logger } from '../../shared/logger';
import * as fs from 'node:fs';
import { connectEdtExtension, createEdtProject, unregisterEdtExtension, validateEdtProject } from '../edt/edtCommands';
import { createOneScriptTask } from '../../commands/oscriptTasksCommands';
import { OneScriptGroupTreeItem, OneScriptMemberTreeItem, OneScriptTaskTreeItem, OneScriptTasksGroupTreeItem } from './oneScriptPackageTree';
import { deleteOneScriptMember, deleteOneScriptTask } from '../../shared/oneScriptMembers';
import { createOneScriptPackageMember } from './oneScriptPackageCreate';
import { newEdtExtensionDir, NO_PLACE_FOR_EDT_EXTENSION } from '../extensions/extensionRoots';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { addBspRegistration, registerBspForAgent } from './bspRegistration';
import {
	ensureMdSparrowRuntime,
	type MdSparrowRuntime,
} from './mdSparrowBootstrap';
import { parseMdBoilerplateKindFromCommandArgs } from './metadataBoilerplateNames';
import {
	childKindAddedMessage,
	childKindHasFiles,
	childKindHasType,
	childKindIsMutatable,
	childKindSupportsDuplicate,
	childKindNeedsTabularSection,
	childKindOfSection,
	childKindTitle,
	childMutationOp,
	childSupportElementKey,
	type ChildMutationMode,
	type MutatableChildKind,
} from './metadataChildMutations';
import { askChildName, askDcsTemplate, confirmChildDelete, validateMetadataName } from './metadataChildDialogs';
import { runMdSparrowMutation } from './mdSparrowMutationQueue';
import { isMetadataFileDirty, metadataFileVersion } from './metadataFileChanges';
import { stopMdSparrowResidents } from './mdSparrowRunner';
import type { MetadataFilterViewProvider } from './metadataFilterView';
import { MetadataSearchViewProvider } from './metadataSearchView';
import { referenceTarget } from './metadataReferences';
import {
	mdObjectKindLabels,
	readRefTypes,
	openMetadataObjectPropertiesEditor,
	runMdSparrowJson,
} from './metadataObjectPropertiesPanel';
import { childFieldsPatch, typeList } from '../properties/childNodePropertiesSpec';
import { pickChildTypes } from '../properties/childNodeTypePicker';
import { childNodeDtoList } from '../properties/childNodePropertiesSpec';
import { editModuleQuery } from './moduleQuery';
import { openFormViewer, openObjectFormViewer, registerFormEditor } from './formViewerPanel';
import {
	commandModuleFileOf,
	configurationModuleFile,
	edtProjectDirOf,
	formContentFileOf,
	formDescriptorFileOf,
	formModuleFileOf,
	formModuleNextTo,
	formatOfFile,
	moduleFileOf,
	templateContentFileOf,
	templateDescriptorFileOf,
} from '../../shared/objectPaths';
import { ensureBslModuleFile, openBslMethod } from './bslModuleFile';
import type { PropertyPaletteViewProvider } from '../properties/propertyPaletteView';
import { registerMetadataPaletteSource } from '../properties/metadataPaletteSource';
import {
	loadSourcePropertyDictionaries,
	openMetadataSourcePropertiesPanel,
	type SourcePropertiesDto,
	type SourcePropertyDictionaries,
	type SourceSupportState,
} from './metadataSourcePropertiesPanel';
import { mdSparrowSchemaFlagFromConfigurationXml } from './mdSparrowSchemaVersion';
import { pickDumpFormat, pickEdtPlatform } from './dumpFormatPick';
import { externalArtifactTarget } from './externalArtifactTarget';
import { sourceFormatPicks } from './sourceFormatPick';
import {
	runMdSparrowParamsMutation,
	runMdSparrowParamsRead,
	type MdSparrowParams,
	supportEnabled,
} from './mdSparrowParams';
import { registerDcsAgentCommands } from './dcsAgentCommands';
import { dcsTemplateMutationParams, metadataObjectTypeHasMainDcs, resolveDcsOwnerTarget } from './dcsTargets';
import { openMetadataTemplate } from './metadataTemplateEditor';
import { mdSparrowFileReader } from './mdSparrowFileInfo';
import { loadProjectMetadataTree } from './metadataTreeService';
import { isAdopted } from './objectBelonging';
import { openErCanvasPanel } from './er/erCanvasPanel';
import type { ErScope } from './er/erTypes';
import {
	canBorrowMetadataObject,
	defaultMetadataLeafOpenCommand,
	isMetadataCommonForm,
	MetadataErrorTreeItem,
	MetadataNoticeTreeItem,
	MetadataLeafTreeItem,
	MetadataMdSubgroupTreeItem,
	MetadataObjectNodeTreeItem,
	MetadataObjectSectionTreeItem,
	MetadataSourceTreeItem,
	metadataCommandConfiguration,
	metadataCommandRoot,
	objectModuleFilePath,
	objectModuleKindsForType,
	type MetadataTreeDataProvider,
	metadataObjectTypeOrder,
	type ObjectModuleKind,
} from './metadataTreeView';
import { notifyQuiet } from '../../shared/notify';
import { isGithubRateLimit, offerGithubTokenOnRateLimit } from '../../shared/githubToken';
import { isAgentOptions, uiOnlyHandler } from '../../shared/agentGate';
import type { CommandExecutionOptions } from '../../shared/commandExecutionTypes';
import { describeComponentState, readComponentStates, updateComponents } from '../../shared/componentsRegistry';
import { CfDumpFinding, DumpValidationDiagnostics } from './dumpValidationDiagnostics';
import { metadataCompileTarget, metadataVersionTarget, sourceDirectoryOf, type MetadataCompileKind } from './metadataCompileTarget';
import { setSourceVersions } from './sourceVersions';
import { ArtifactCommands } from '../../commands/artifactCommands';
import { pickProjectDirectory } from '../../commands/baseCommand';

export interface RegisterMetadataFeatureParams {
	context: vscode.ExtensionContext;
	metadataTreeProvider: MetadataTreeDataProvider;
	metadataTreeView: vscode.TreeView<vscode.TreeItem>;
	metadataSearchProvider: MetadataSearchViewProvider;
	metadataFilterProvider: MetadataFilterViewProvider;
	propertyPaletteProvider: PropertyPaletteViewProvider;
}

/** Подчинённые объекты в ответе о строении: вид и файл содержимого приходят вместе с именем. */
interface ObjectChildrenDto {
	forms?: { name?: string; formType?: string; contentFile?: string }[];
	templates?: { name?: string; templateType?: string; contentFile?: string; binaryContent?: boolean }[];
}

/** Правила поддержки: слова и порядок окна правила поддержки конфигуратора. */
const SUPPORT_RULE_PICKS: ReadonlyArray<{ readonly label: string; readonly mode: string }> = [
	{ label: 'Объект поставщика не редактируется', mode: '0' },
	{ label: 'Объект поставщика редактируется с сохранением поддержки', mode: '1' },
	{ label: 'Объект поставщика снят с поддержки', mode: '2' },
];

/** Область правила: у конфигуратора это флажок «Установить для подчинённых объектов». */
const SUPPORT_SCOPE_PICKS: ReadonlyArray<{ readonly label: string; readonly children: boolean }> = [
	{ label: 'Без подчинённых объектов', children: false },
	{ label: 'С подчинёнными объектами', children: true },
];

/** Спрашивает правило поддержки и область; пусто, когда выбор прерван. */
async function askSupportRule(
	subject: string
): Promise<{ mode: string; label: string; children: boolean } | undefined> {
	const picked = await vscode.window.showQuickPick([...SUPPORT_RULE_PICKS], {
		placeHolder: `Правило поддержки: ${subject}`,
	});
	if (!picked) {
		return undefined;
	}
	const scope = await vscode.window.showQuickPick([...SUPPORT_SCOPE_PICKS], {
		placeHolder: 'Установить правило для подчинённых объектов?',
	});
	if (!scope) {
		return undefined;
	}
	return { mode: picked.mode, label: picked.label, children: scope.children };
}

const METADATA_TREE_VIEW_ID = '1c-platform-tools-metadata-tree';

type CommandHandler = Parameters<typeof vscode.commands.registerCommand>[1];

/**
 * Команда над узлом дерева выполняется в проекте дерева, над файлом в проекте файла, выбор проекта не меняется.
 * Без узла в аргументах команда выполняется в текущем проекте либо в корне вызова.
 *
 * @param treeRoot - Корень проекта, который показывает дерево
 */
function registerTreeCommand(id: string, handler: CommandHandler, treeRoot: () => string | undefined): vscode.Disposable {
	return vscode.commands.registerCommand(id, (...args: unknown[]) =>
		runWithProject(metadataCommandRoot(args, treeRoot(), projectOf), () => handler(...args))
	);
}

/**
 * Регистрирует команды и runtime-обработчики фичи «1С: Метаданные».
 */
export function registerMetadataFeature(
	params: RegisterMetadataFeatureParams
): vscode.Disposable[] {
	const {
		context,
		metadataTreeProvider,
		metadataTreeView,
		metadataSearchProvider,
		metadataFilterProvider,
		propertyPaletteProvider,
	} = params;

	const registerMetadataCommand = (id: string, handler: CommandHandler): vscode.Disposable =>
		registerTreeCommand(id, handler, () => metadataTreeProvider.projectRoot);

	const MD_SPARROW_CLI_ERR_PREVIEW = 500;
	const artifactCommands = new ArtifactCommands();

	const metadataSourceAction = (action: 'load' | 'dump' | 'decompile') => async (item?: vscode.TreeItem) => {
		const target = metadataCompileTarget(item);
		if (!target || (action !== 'decompile' && target.kind !== 'configuration' && target.kind !== 'extension')) {
			void vscode.window.showInformationMessage(action === 'decompile'
				? 'Выберите конфигурацию, расширение, обработку или отчёт.'
				: 'Выберите конфигурацию или расширение.');
			return;
		}
		const refresh = () => {
			invalidateProjectLayout(currentRoot());
			return metadataTreeProvider.refresh();
		};
		try {
			if (action === 'decompile') {
				await artifactCommands.decompileMetadata(target, refresh);
			} else {
				await artifactCommands.exchangeMetadata(target, action, refresh);
			}
		} catch (error) {
			void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
		}
	};

	// Палитра показывает свойства выделенного в дереве: объект, конфигурацию, внешний отчёт.
	const paletteSource = registerMetadataPaletteSource({
		context,
		metadataTreeProvider,
		metadataTreeView,
		propertyPaletteProvider,
	});

	/**
	 * Показывает в дереве объект, которому принадлежит файл: сам XML, модуль, форму или макет.
	 * Дерево читается один раз за сеанс, поэтому пустое сперва обновляем.
	 */
	async function revealMetadataObjectInTree(uri: vscode.Uri | undefined, fields?: string[]): Promise<void> {
		if (!uri || uri.scheme !== 'file') {
			void vscode.window.showInformationMessage('Нет открытого файла, для которого искать объект метаданных.');
			return;
		}
		if (!metadataTreeProvider.getCachedTree()) {
			await metadataTreeProvider.refresh();
		}
		const location = await metadataTreeProvider.locateFile(uri.fsPath, projectOf(uri));
		if (location && 'otherProject' in location) {
			const project = projectByRoot(location.otherProject);
			void vscode.window.showInformationMessage(
				`Файл относится к проекту ${project ? projectDisplayName(project) : location.otherProject}, а дерево метаданных показывает текущий проект.`
			);
			return;
		}
		if (!location) {
			void vscode.window.showInformationMessage(
				`Объект метаданных для файла не найден: ${path.basename(uri.fsPath)}`
			);
			return;
		}
		const leaf = location.node;
		if (metadataTreeProvider.isHiddenByFilter(leaf)) {
			const reset = 'Сбросить отбор';
			const answer = await vscode.window.showWarningMessage(
				'Объект скрыт поиском или отбором в дереве.',
				reset
			);
			if (answer !== reset) {
				return;
			}
			metadataSearchProvider.clear();
			metadataFilterProvider.clear();
			metadataFilterProvider.gitFilter.fire(false);
		}
		await vscode.commands.executeCommand('1c-platform-tools-metadata-tree.focus');
		let target = leaf;
		if (fields?.length && leaf instanceof MetadataLeafTreeItem) {
			const sections = (await metadataTreeProvider.getChildren(leaf)).filter((item) =>
				item instanceof MetadataObjectSectionTreeItem &&
				['attributes', 'tabularSections', 'dimensions', 'resources'].includes(item.sectionKind));
			const children = (await Promise.all(sections.map((section) => metadataTreeProvider.getChildren(section)))).flat();
			const matches = children.filter((item) => item instanceof MetadataObjectNodeTreeItem && item.name === fields[0]);
			if (matches.length === 1) {
				target = matches[0];
				if (fields.length > 1 && target instanceof MetadataObjectNodeTreeItem && target.nodeKind === 'tabularSection') {
					const columns = await metadataTreeProvider.getChildren(target);
					target = columns.find((item) => item instanceof MetadataObjectNodeTreeItem && item.name === fields[1]) ?? target;
				}
			}
		}
		await metadataTreeView.reveal(target, { select: true, focus: true, expand: false });
	}


	/** Находки проверки выгрузки живут в своей коллекции: их снимает и ставит только проверка. */
	const dumpValidation = new DumpValidationDiagnostics();

	/** Конфигурация для команды дерева: по узлу или выделению, из палитры команд основная. */
	function resolveCfPathsFromMetadataTree(commandArgs: readonly unknown[] = []): { cfgPath: string; cfRoot: string } | undefined {
		const fromTree = metadataCommandConfiguration(commandArgs, metadataTreeView.selection[0]);
		if (fromTree) {
			return fromTree;
		}
		const cfgPath = metadataTreeProvider.configurationXml;
		const cfRoot = metadataTreeProvider.resolveCfRoot();
		if (cfgPath && cfRoot) {
			return { cfgPath, cfRoot };
		}
		return undefined;
	}

	const metadataObjectTypeToXmlTag: Record<string, string> = {
		Catalog: 'Catalog',
		Constant: 'Constant',
		Enum: 'Enum',
		Document: 'Document',
		Report: 'Report',
		DataProcessor: 'DataProcessor',
		Task: 'Task',
		ChartOfAccounts: 'ChartOfAccounts',
		ChartOfCharacteristicTypes: 'ChartOfCharacteristicTypes',
		ChartOfCalculationTypes: 'ChartOfCalculationTypes',
		CommonModule: 'CommonModule',
		Subsystem: 'Subsystem',
		SessionParameter: 'SessionParameter',
		ExchangePlan: 'ExchangePlan',
		CommonAttribute: 'CommonAttribute',
		CommonPicture: 'CommonPicture',
		DocumentNumerator: 'DocumentNumerator',
		ExternalDataSource: 'ExternalDataSource',
		Role: 'Role',
		Queue: 'Queue',
	};

	function resolveSelectedMetadataLeaf(item?: MetadataLeafTreeItem): MetadataLeafTreeItem | undefined {
		if (item instanceof MetadataLeafTreeItem) {
			return item;
		}
		if (metadataTreeView.selection.length === 0) {
			return undefined;
		}
		const selected = metadataTreeView.selection[0];
		if (selected instanceof MetadataLeafTreeItem) {
			return selected;
		}
		return undefined;
	}

	function resolveSelectedMetadataSource(item?: MetadataSourceTreeItem): MetadataSourceTreeItem | undefined {
		if (item instanceof MetadataSourceTreeItem) {
			return item;
		}
		if (metadataTreeView.selection.length === 0) {
			return undefined;
		}
		const selected = metadataTreeView.selection[0];
		if (selected instanceof MetadataSourceTreeItem) {
			return selected;
		}
		return undefined;
	}

	/** Каталоги расширений выгрузки конфигуратора из раскладки. */
	async function listExtensionRoots(): Promise<string[]> {
		const root = currentRoot();
		if (!root) {
			return [];
		}
		const layout = await resolveProjectLayout(root);
		return [...layout.extensions, ...layout.testExtensions]
			.filter((extension) => extension.format === 'designer')
			.map((extension) => extension.dir);
	}

	async function openTextFile(pathToOpen: string): Promise<void> {
		const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(pathToOpen));
		await vscode.window.showTextDocument(doc, { preview: false });
	}

	/**
	 * Версия формата основной конфигурации.
	 *
	 * Нужна там, где у объекта своего Configuration.xml нет: у внешних отчётов и
	 * обработок. Без неё чтение формы и свойств останавливалось на «не удалось
	 * определить схему XSD».
	 */
	async function mainSchemaFlag(): Promise<string | undefined> {
		const workspaceRoot = currentRoot();
		const cached = metadataTreeProvider.cachedTreeOf(workspaceRoot)?.mainSchemaVersionFlag;
		if (cached !== undefined) {
			return cached;
		}
		if (!workspaceRoot) {
			return undefined;
		}
		return (await loadProjectMetadataTree(context, workspaceRoot)).mainSchemaVersionFlag;
	}

	async function openFormViewerForXml(
		formXml: string,
		moduleFsPath: string,
		title: string,
		owner: { metadataRootAbs?: string; configurationXmlAbs?: string; resourceUri: vscode.Uri }
	): Promise<void> {
		await openFormViewer({
			formXmlFsPath: formXml,
			moduleFsPath,
			title,
			cwd: owner.metadataRootAbs ?? path.dirname(owner.resourceUri.fsPath),
			cfgPath: owner.configurationXmlAbs,
			schemaFlag: owner.configurationXmlAbs ? undefined : await mainSchemaFlag(),
			propertyPalette: propertyPaletteProvider,
		});
	}

	/** Общая форма: тот же просмотрщик, что у формы справочника. */
	async function openCommonFormFromLeaf(node: MetadataLeafTreeItem): Promise<void> {
		if (!node.resourceUri) {
			void vscode.window.showErrorMessage('Не удалось открыть форму.');
			return;
		}
		const formXml = formContentFileOf(node.resourceUri.fsPath);
		if (!fs.existsSync(formXml)) {
			void vscode.window.showErrorMessage(`Не найден файл формы: ${formXml}`);
			return;
		}
		await openFormViewerForXml(formXml, formModuleNextTo(formXml), node.name, {
			metadataRootAbs: node.metadataRootAbs,
			configurationXmlAbs: node.configurationXmlAbs,
			resourceUri: node.resourceUri,
		});
	}

	/** Владелец нового макета СКД: объект с разделом «Макеты» или конфигурация. */
	interface DcsTemplateOwner {
		/** XML объекта или Configuration.xml (.mdo у 1C:EDT), куда пишется состав макетов. */
		ownerXml: string;
		/** Имя владельца; у общего макета пусто, заголовок берётся из имени макета. */
		ownerName: string;
		/** Описание нового макета, по нему ищется файл содержимого. */
		templateDescriptorOf(name: string): string;
		/** Имя макета для поиска содержимого; у общего макета не нужно, описание само о макете. */
		templateNameFor(name: string): string | undefined;
		/** Об основной схеме спрашивают только владельцев со свойством MainDataCompositionSchema. */
		askMakeMain: boolean;
		support?: string;
		configurationXmlAbs?: string;
		metadataRootAbs?: string;
	}

	/** Владелец макета по узлу дерева; undefined, если узел не про макеты. */
	function dcsTemplateOwnerOf(selected: vscode.TreeItem | undefined): DcsTemplateOwner | undefined {
		if (
			selected instanceof MetadataObjectSectionTreeItem
			&& selected.sectionKind === 'templates'
			&& selected.owner.resourceUri
		) {
			const ownerXml = selected.owner.resourceUri.fsPath;
			return {
				ownerXml,
				ownerName: selected.owner.name,
				templateDescriptorOf: () => ownerXml,
				templateNameFor: (name) => name,
				askMakeMain: metadataObjectTypeHasMainDcs(selected.owner.objectType),
				support: selected.owner.support,
				configurationXmlAbs: selected.owner.configurationXmlAbs,
				metadataRootAbs: selected.owner.metadataRootAbs,
			};
		}
		if (
			selected instanceof MetadataMdSubgroupTreeItem
			&& selected.subgroupId === 'common_commontemplate'
			&& selected.configurationXmlAbs
		) {
			const configurationXml = selected.configurationXmlAbs;
			const descriptorOf = (name: string): string =>
				formatOfFile(configurationXml) === 'edt'
					? // Configuration.mdo лежит в src/Configuration, общие макеты в src/CommonTemplates
						path.join(path.dirname(path.dirname(configurationXml)), 'CommonTemplates', name, `${name}.mdo`)
					: path.join(path.dirname(configurationXml), 'CommonTemplates', `${name}.xml`);
			return {
				ownerXml: configurationXml,
				ownerName: '',
				templateDescriptorOf: descriptorOf,
				templateNameFor: () => undefined,
				askMakeMain: false,
				configurationXmlAbs: configurationXml,
				metadataRootAbs: selected.metadataRootAbs,
			};
		}
		return undefined;
	}

	/**
	 * Создаёт макет СКД в общей очереди правок метаданных.
	 *
	 * @returns Промис, который разрешается текстом отказа; undefined, если правка выполнена
	 */
	async function createDcsTemplate(
		ownerXml: string,
		name: string,
		makeMain?: boolean
	): Promise<string | undefined> {
		let runtime: MdSparrowRuntime;
		try {
			runtime = await ensureMdSparrowRuntime(context);
		} catch (error) {
			return `Компонент md-sparrow недоступен. ${error instanceof Error ? error.message : String(error)}`;
		}
		const resolved = await resolveDcsOwnerTarget(ownerXml, undefined, mdSparrowFileReader(runtime).metadata);
		if ('error' in resolved) {
			return resolved.error;
		}
		const owner = resolved.target;
		const res = await runMdSparrowMutation(() =>
			runMdSparrowParamsMutation(runtime, dcsTemplateMutationParams('cf-dcs-template-add', owner, name, makeMain), { cwd: owner.cwd })
		);
		if (res.exitCode === 0) {
			return undefined;
		}
		return res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`;
	}

	/** Формат макета берётся из описания владельца или его конфигурации. */
	async function templateSchemaFlag(versionFile: string): Promise<string | undefined> {
		const runtime = await ensureMdSparrowRuntime(context);
		const resolved = await resolveDcsOwnerTarget(versionFile, undefined, mdSparrowFileReader(runtime).metadata);
		if ('error' in resolved) {
			void vscode.window.showErrorMessage(resolved.error);
			return undefined;
		}
		return resolved.target.schemaVersion;
	}

	/** Открывает содержимое макета в редакторе его вида. */
	async function openTemplate(requireDcs: boolean, item?: vscode.TreeItem): Promise<void> {
		const selected = item ?? metadataTreeView.selection[0];
		let objectFile: string | undefined;
		let templateName: string | undefined;
		let title = '';
		let cwd: string | undefined;
		let configurationXmlAbs: string | undefined;
		if (selected instanceof MetadataObjectNodeTreeItem && selected.nodeKind === 'template' && selected.owner.resourceUri) {
			objectFile = selected.owner.resourceUri.fsPath;
			templateName = selected.name;
			title = `${selected.owner.name}.${selected.name}`;
			cwd = selected.owner.metadataRootAbs ?? path.dirname(objectFile);
			configurationXmlAbs = selected.owner.configurationXmlAbs;
		} else if (
			selected instanceof MetadataLeafTreeItem
			&& selected.objectType === 'CommonTemplate'
			&& selected.resourceUri
		) {
			objectFile = selected.resourceUri.fsPath;
			title = selected.name;
			cwd = selected.metadataRootAbs ?? path.dirname(objectFile);
			configurationXmlAbs = selected.configurationXmlAbs;
		}
		if (!objectFile || !cwd) {
			void vscode.window.showInformationMessage('Выберите макет в дереве.');
			return;
		}
		await openMetadataTemplate(context, {
			objectXml: objectFile,
			propertyPalette: propertyPaletteProvider,
			name: templateName,
			title,
			cwd,
			schema: () => templateSchemaFlag(configurationXmlAbs ?? objectFile),
			requireDcs,
		});
	}

	/** Создаёт макет со схемой компоновки и открывает его редактор. */
	async function addDcsTemplateFromTree(item?: vscode.TreeItem): Promise<void> {
		const owner = dcsTemplateOwnerOf(item ?? metadataTreeView.selection[0]);
		if (!owner) {
			void vscode.window.showInformationMessage('Выберите раздел «Макеты» объекта или группу общих макетов.');
			return;
		}
		if (refuseLockedBySupport(owner.support)) {
			return;
		}
		const picked = await askDcsTemplate(owner.askMakeMain);
		if (!picked) {
			return;
		}
		const { name, makeMain } = picked;
		const refusal = await createDcsTemplate(owner.ownerXml, name, makeMain);
		if (refusal !== undefined) {
			void vscode.window.showErrorMessage(`Не удалось создать макет. ${refusal}`.trim().slice(0, 400));
			return;
		}
		notifyQuiet(`Макет «${name}» создан`);
		void vscode.commands.executeCommand('1c-platform-tools.metadata.refresh');
		await openMetadataTemplate(context, {
			objectXml: owner.templateDescriptorOf(name),
			name: owner.templateNameFor(name),
			title: owner.ownerName ? `${owner.ownerName}.${name}` : name,
			cwd: owner.metadataRootAbs ?? path.dirname(owner.ownerXml),
			schema: () => templateSchemaFlag(owner.configurationXmlAbs ?? owner.ownerXml),
			requireDcs: true,
		});
	}

	async function openObjectPropertiesTab(node: MetadataLeafTreeItem, initialTabId?: string): Promise<void> {
		if (!node.resourceUri) {
			void vscode.window.showInformationMessage('У объекта нет файла в выгрузке.');
			return;
		}
		const schemaFlagFallback = node.configurationXmlAbs ? undefined : await mainSchemaFlag();
		if (!node.configurationXmlAbs && schemaFlagFallback === undefined) {
			void vscode.window.showWarningMessage('Не удалось определить схему для чтения свойств.');
			return;
		}
		const source = metadataTreeProvider.getCachedTree()?.sources.find((entry) => entry.id === node.sourceId);
		await openMetadataObjectPropertiesEditor(context, {
			objectXmlFsPath: node.resourceUri.fsPath,
			cfgPath: node.configurationXmlAbs,
			mainCfgPath: metadataTreeProvider.configurationXml,
			schemaFlag: schemaFlagFallback,
			cwd: node.metadataRootAbs ?? path.dirname(node.resourceUri.fsPath),
			objectType: node.objectType,
			metadataTypeOrder: metadataObjectTypeOrder(source),
			initialTabId,
			propertyPalette: propertyPaletteProvider,
			enqueueMutation: runMdSparrowMutation,
		});
	}

	/** Скрытый алиас: то же, что клик по объекту — команда из меню, не отдельный путь. */
	async function openMetadataLeaf(item?: MetadataLeafTreeItem): Promise<void> {
		const node = resolveSelectedMetadataLeaf(item);
		if (!node) {
			void vscode.window.showInformationMessage('Выберите объект в дереве метаданных.');
			return;
		}
		const command = defaultMetadataLeafOpenCommand(node);
		if (!command) {
			void vscode.window.showInformationMessage('Для этого объекта нечего открывать.');
			return;
		}
		await vscode.commands.executeCommand(command, node);
	}

	/**
	 * Открывает модуль объекта метаданных заданного вида. Если файла модуля ещё
	 * нет — создаёт пустой и открывает его.
	 */
	async function openObjectModuleOfKind(
		item: MetadataLeafTreeItem | undefined,
		kind: ObjectModuleKind
	): Promise<void> {
		const node = resolveSelectedMetadataLeaf(item);
		if (!(node instanceof MetadataLeafTreeItem) || !node.resourceUri) {
			void vscode.window.showInformationMessage('Выберите объект метаданных в дереве.');
			return;
		}
		if (!objectModuleKindsForType(node.objectType).includes(kind)) {
			void vscode.window.showInformationMessage(`У объекта «${node.name}» нет такого модуля.`);
			return;
		}
		await openOrCreateModuleFile(objectModuleFilePath(node.resourceUri.fsPath, kind));
	}

	async function openOrCreateModuleFile(modulePath: string): Promise<void> {
		try {
			const state = await ensureBslModuleFile(modulePath);
			if (state === 'binary') {
				void vscode.window.showInformationMessage(
					`Модуль защищён паролем и хранится двоичным: ${path.basename(modulePath, '.bsl')}.bin`
				);
				return;
			}
			await openTextFile(modulePath);
			if (state === 'created') {
				notifyQuiet(`Создан пустой модуль: ${path.basename(modulePath)}`);
			}
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			void vscode.window.showErrorMessage(`Не удалось открыть модуль: ${msg}`);
		}
	}

	async function openChildModuleFromTree(
		item: MetadataLeafTreeItem | MetadataObjectNodeTreeItem | undefined,
		kind: 'form' | 'command'
	): Promise<void> {
		const node = item ?? metadataTreeView.selection[0];
		if (node instanceof MetadataObjectNodeTreeItem && node.nodeKind === kind && node.owner.resourceUri) {
			const moduleFile = kind === 'form' ? formModuleFileOf : commandModuleFileOf;
			await openOrCreateModuleFile(moduleFile(node.owner.resourceUri.fsPath, node.name));
			return;
		}
		if (node instanceof MetadataLeafTreeItem) {
			await openObjectModuleOfKind(node, kind);
			return;
		}
		void vscode.window.showInformationMessage(kind === 'form'
			? 'Выберите форму в дереве метаданных.'
			: 'Выберите команду в дереве метаданных.');
	}

	/** Состав подчинённых объектов от md-sparrow: у формы и макета оттуда вид и файл содержимого. */
	async function readObjectStructure(
		objectXml: string,
		cwd: string,
		configurationXmlAbs?: string
	): Promise<ObjectChildrenDto | undefined> {
		const runtime = await ensureMdSparrowRuntime(context);
		if (!runtime) {
			return undefined;
		}
		const schema = configurationXmlAbs
			? await mdSparrowSchemaFlagFromConfigurationXml(configurationXmlAbs)
			: await mainSchemaFlag();
		const result = await runMdSparrowParamsRead(
			runtime,
			{ op: 'cf-md-object-structure-get', objectXml, schemaVersion: schema },
			{ cwd }
		);
		if (result.exitCode !== 0) {
			return undefined;
		}
		try {
			return JSON.parse(result.stdout.trim()) as ObjectChildrenDto;
		} catch {
			return undefined;
		}
	}

	async function resolveFirstXmlInDir(dir: string): Promise<string | undefined> {
		try {
			const entries = await fs.promises.readdir(dir, { withFileTypes: true });
			const files = entries
				.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.xml'))
				.map((entry) => entry.name)
				.sort((a, b) => a.localeCompare(b, 'ru'))
				.map((name) => path.join(dir, name));
			if (files.length > 0) {
				return files[0];
			}
			const dirs = entries
				.filter((entry) => entry.isDirectory())
				.map((entry) => entry.name)
				.sort((a, b) => a.localeCompare(b, 'ru'));
			for (const subdir of dirs) {
				const nested = await resolveFirstXmlInDir(path.join(dir, subdir));
				if (nested) {
					return nested;
				}
			}
			return undefined;
		} catch {
			return undefined;
		}
	}

	async function resolveModulePathForSource(
		source: MetadataSourceTreeItem,
		moduleFileName: string
	): Promise<string | undefined> {
		if (!source.metadataRootAbs) {
			return undefined;
		}
		const format = source.configurationXmlAbs ? formatOfFile(source.configurationXmlAbs) : 'designer';
		const exact = configurationModuleFile(source.metadataRootAbs, format, moduleFileName);
		try {
			await fs.promises.access(exact);
			return exact;
		} catch {
			return undefined;
		}
	}

	async function listExternalArtifactXmlFromSource(
		source: MetadataSourceTreeItem
	): Promise<Array<{ name: string; xmlPath: string; objectType: 'ExternalReport' | 'ExternalDataProcessor' }>> {
		if (!source.metadataRootAbs) {
			return [];
		}
		let entries: fs.Dirent[];
		try {
			entries = await fs.promises.readdir(source.metadataRootAbs, { withFileTypes: true });
		} catch {
			return [];
		}
		const dirs = entries
			.filter((e) => e.isDirectory())
			.map((e) => e.name)
			.sort((a, b) => a.localeCompare(b, 'ru'));
		const objectType: 'ExternalReport' | 'ExternalDataProcessor' =
			source.sourceKind === 'externalErf' ? 'ExternalReport' : 'ExternalDataProcessor';
		const out: Array<{ name: string; xmlPath: string; objectType: 'ExternalReport' | 'ExternalDataProcessor' }> = [];
		for (const dirName of dirs) {
			const dirPath = path.join(source.metadataRootAbs, dirName);
			let files: fs.Dirent[];
			try {
				files = await fs.promises.readdir(dirPath, { withFileTypes: true });
			} catch {
				continue;
			}
			const xml = files
				.filter((f) => f.isFile() && f.name.toLowerCase().endsWith('.xml'))
				.map((f) => f.name)
				.sort((a, b) => a.localeCompare(b, 'ru'))[0];
			if (!xml) {
				continue;
			}
			out.push({
				name: path.basename(xml, '.xml'),
				xmlPath: path.join(dirPath, xml),
				objectType,
			});
		}
		return out;
	}

	async function loadSourcePropertiesDto(
		cfgPath: string,
		cfRoot: string
	): Promise<{
		schema: string;
		version: string;
		dto: SourcePropertiesDto;
		dictionaries: SourcePropertyDictionaries;
		support: SourceSupportState | undefined;
	}> {
		const schema = await mdSparrowSchemaFlagFromConfigurationXml(cfgPath);
		const runtime = await ensureMdSparrowRuntime(context);
		const version = await metadataFileVersion(cfgPath);
		const getRes = await runMdSparrowParamsRead(
			runtime,
			{ op: 'cf-configuration-properties-get', configurationXml: cfgPath, schemaVersion: schema },
			{ cwd: cfRoot }
		);
		if (getRes.exitCode !== 0) {
			const errText = (getRes.stderr.trim() || getRes.stdout.trim() || `код ${getRes.exitCode}`).slice(
				0,
				MD_SPARROW_CLI_ERR_PREVIEW
			);
			throw new Error(errText);
		}
		let dto: SourcePropertiesDto;
		try {
			dto = JSON.parse(getRes.stdout.trim()) as SourcePropertiesDto;
		} catch {
			throw new Error('Не удалось разобрать свойства Configuration.xml.');
		}
		return {
			schema,
			dto,
			version,
			dictionaries: await loadSourcePropertyDictionaries(cfgPath, schema, (params) =>
				runMdSparrowParamsRead(runtime, params, { cwd: cfRoot })),
			support: await loadSourceSupportState(cfgPath, cfRoot),
		};
	}

	/** Поддержка выгрузки: поставщик и состояние правил; без правил - пусто. */
	async function loadSourceSupportState(
		cfgPath: string,
		cfRoot: string
	): Promise<SourceSupportState | undefined> {
		if (!supportEnabled(cfRoot)) {
			return undefined;
		}
		try {
			const runtime = await ensureMdSparrowRuntime(context);
			const res = await runMdSparrowParamsRead(
				runtime,
				{ op: 'cf-support-get', configurationXml: cfgPath },
				{ cwd: cfRoot }
			);
			if (res.exitCode !== 0) {
				return undefined;
			}
			const state = JSON.parse(res.stdout.trim()) as SourceSupportState;
			return state.configurationState ? state : undefined;
		} catch {
			return undefined;
		}
	}

	async function saveSourcePropertiesDto(
		cfgPath: string,
		cfRoot: string,
		schema: string,
		dto: SourcePropertiesDto,
		expectedSha256: string
	): Promise<boolean> {
		try {
			if (isMetadataFileDirty(cfgPath)) {
				throw new Error('Сначала сохраните или отмените правки в файле конфигурации.');
			}
			if (await metadataFileVersion(cfgPath) !== expectedSha256) {
				throw new Error('Конфигурация изменилась. Скопируйте нужные правки и откройте свойства заново.');
			}
			const runtime = await ensureMdSparrowRuntime(context);
			const setRes = await runMdSparrowParamsMutation(
				runtime,
				{
					op: 'cf-configuration-properties-set',
					objectXml: cfgPath,
					expectedSha256,
					configurationXml: cfgPath,
					schemaVersion: schema,
					payloadJson: JSON.stringify(dto),
				},
				{ cwd: cfRoot }
			);
			if (setRes.exitCode !== 0) {
				const errText = (setRes.stderr.trim() || setRes.stdout.trim() || `код ${setRes.exitCode}`).slice(
					0,
					MD_SPARROW_CLI_ERR_PREVIEW
				);
				void vscode.window.showErrorMessage(errText);
				return false;
			}
			return true;
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			void vscode.window.showErrorMessage(msg.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
			return false;
		}
	}

	/**
	 * Свойства внешнего отчёта или обработки: та же вкладка, что у объекта
	 * конфигурации. Отдельная форма показывала только имя, синоним и комментарий
	 * и выглядела совсем иначе.
	 */
	async function openExternalArtifactPropertiesEditor(
		objectXmlPath: string,
		objectType: 'ExternalReport' | 'ExternalDataProcessor'
	): Promise<void> {
		const cwd = currentRoot() ?? path.dirname(objectXmlPath);
		const schemaFlag = await mainSchemaFlag();
		if (schemaFlag === undefined) {
			void vscode.window.showWarningMessage('Не удалось определить схему для чтения свойств.');
			return;
		}
		await openMetadataObjectPropertiesEditor(context, {
			objectXmlFsPath: objectXmlPath,
			schemaFlag,
			cwd,
			objectType,
			propertyPalette: propertyPaletteProvider,
			enqueueMutation: runMdSparrowMutation,
		});
	}

	async function addExternalArtifact(sourceKind: 'externalErf' | 'externalEpf'): Promise<void> {
		const workspaceRoot = currentRoot();
		if (!workspaceRoot) {
			void vscode.window.showInformationMessage('Откройте папку проекта.');
			return;
		}
		const isReport = sourceKind === 'externalErf';
		const paths = await projectPaths(workspaceRoot);
		const rootRelative = isReport
			? paths.reportsContainer ?? CONVENTIONAL_PATHS.erf
			: paths.processorsContainer ?? CONVENTIONAL_PATHS.epf;
		const layout = await resolveProjectLayout(workspaceRoot);
		const configuration = layout.configuration;
		let format: 'designer' | 'edt';
		if (configuration?.format === 'edt' || configuration?.format === 'designer') {
			format = configuration.format;
		} else {
			const picked = await vscode.window.showQuickPick(
				sourceFormatPicks(isReport ? 'report' : 'processor'),
				{ title: isReport ? 'Формат внешнего отчёта' : 'Формат внешней обработки' }
			);
			if (!picked) {
				return;
			}
			format = picked.format;
		}
		const target = externalArtifactTarget(workspaceRoot, rootRelative, format, configuration);
		if (target.configurationMdo !== undefined && !fs.existsSync(target.configurationMdo)) {
			void vscode.window.showErrorMessage('Не найдена конфигурация.');
			return;
		}
		let runtimeVersion: string | undefined;
		if (format === 'edt' && target.configurationMdo === undefined) {
			const platform = await pickEdtPlatform(context);
			if (!platform) {
				return;
			}
			runtimeVersion = platform.platform;
		}
		try {
			await fs.promises.mkdir(target.artifactsRoot, { recursive: true });
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			void vscode.window.showErrorMessage(msg.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
			return;
		}
		let existingNames: string[] = [];
		try {
			const entries = await fs.promises.readdir(target.artifactsRoot, { withFileTypes: true });
			existingNames = entries.filter((e) => e.isDirectory()).map((e) => e.name);
		} catch {
			existingNames = [];
		}
		const prefix = isReport ? 'ВнешнийОтчет' : 'ВнешняяОбработка';
		let nextIndex = 1;
		for (;;) {
			const candidate = `${prefix}${nextIndex}`;
			if (!existingNames.includes(candidate)) {
				const kind = isReport ? 'REPORT' : 'DATA_PROCESSOR';
				const shared = {
					op: 'external-artifact-add' as const,
					artifactsRoot: target.artifactsRoot,
					name: candidate,
					kind,
				};
				let params: MdSparrowParams;
				if (format === 'designer') {
					const schema = await pickSchemaFlagInitEmptyCf(
						metadataTreeProvider.configurationXml
							?? path.join(workspaceRoot, CONVENTIONAL_PATHS.cf, 'Configuration.xml')
					);
					if (schema === undefined) {
						return;
					}
					params = { ...shared, schemaVersion: schema };
				} else if (target.configurationMdo !== undefined) {
					params = { ...shared, mainConfigurationXml: target.configurationMdo };
				} else {
					params = { ...shared, format: 'edt', runtimeVersion };
				}
				const runtime = await ensureMdSparrowRuntime(context);
				const res = await runMdSparrowParamsMutation(runtime, params, { cwd: workspaceRoot });
				if (res.exitCode !== 0) {
					const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
						0,
						MD_SPARROW_CLI_ERR_PREVIEW
					);
					void vscode.window.showErrorMessage(errText);
					return;
				}
				// Иначе дерево читает прежнюю раскладку без нового каталога и кэш отвечает старым составом
				invalidateProjectLayout(workspaceRoot);
				await metadataTreeProvider.refresh();
				notifyQuiet(
					isReport
						? `Внешний отчёт «${candidate}» добавлен.`
						: `Внешняя обработка «${candidate}» добавлена.`
				);
				return;
			}
			nextIndex += 1;
		}
	}

	function parseExternalArtifactSourceKindFromArgs(
		args: readonly unknown[]
	): 'externalErf' | 'externalEpf' | undefined {
		for (const arg of args) {
			if (
				typeof arg === 'object' &&
				arg !== null &&
				'sourceKind' in arg &&
				((arg as { sourceKind?: unknown }).sourceKind === 'externalErf' ||
					(arg as { sourceKind?: unknown }).sourceKind === 'externalEpf')
			) {
				return (arg as { sourceKind: 'externalErf' | 'externalEpf' }).sourceKind;
			}
			if (Array.isArray(arg)) {
				const nested = parseExternalArtifactSourceKindFromArgs(arg);
				if (nested) {
					return nested;
				}
			}
		}
		return undefined;
	}

	type MutatableChildNode = MetadataObjectNodeTreeItem & {
		nodeKind: MutatableChildKind;
		owner: MetadataLeafTreeItem & { resourceUri: vscode.Uri };
	};

	/** Свой файл описания формы или макета; у EDT их свойства записаны в описании владельца. */
	function childDescriptorXmlPath(node: MetadataObjectNodeTreeItem): string | undefined {
		const owner = node.owner;
		if (!owner.resourceUri) {
			return undefined;
		}
		if (node.nodeKind === 'form') {
			return formDescriptorFileOf(owner.resourceUri.fsPath, node.name);
		}
		if (node.nodeKind === 'template') {
			return templateDescriptorFileOf(owner.resourceUri.fsPath, node.name);
		}
		return undefined;
	}

	/**
	 * Субъект правила поддержки у формы и макета: у выгрузки их описание, у
	 * проекта EDT их каталог, по которому md-sparrow находит запись в описании владельца.
	 */
	function childSupportSubjectPath(node: MetadataObjectNodeTreeItem): string | undefined {
		const owner = node.owner;
		if (!owner.resourceUri) {
			return undefined;
		}
		if (formatOfFile(owner.resourceUri.fsPath) !== 'edt') {
			return childDescriptorXmlPath(node);
		}
		if (node.nodeKind === 'form') {
			return path.dirname(formContentFileOf(owner.resourceUri.fsPath, node.name));
		}
		if (node.nodeKind === 'template') {
			return path.dirname(templateContentFileOf(owner.resourceUri.fsPath, node.name));
		}
		return undefined;
	}

	/**
	 * Ставит правило поддержки самой конфигурации.
	 *
	 * Окно правила у конфигуратора одно на все субъекты, и корень конфигурации в нём такой же
	 * узел: у него своя запись в правилах, а «подчинённые» - вся выгрузка.
	 */
	async function setSupportRuleForConfiguration(source: MetadataSourceTreeItem): Promise<void> {
		if (!source.configurationXmlAbs) {
			void vscode.window.showInformationMessage('Выберите конфигурацию в дереве.');
			return;
		}
		if (source.supportEditingEnabled !== true) {
			void vscode.window.showInformationMessage(
				'Возможность изменения конфигурации не включена: включите её в конфигураторе'
					+ ' или 1С:EDT, либо снимите конфигурацию с поддержки.'
			);
			return;
		}
		const picked = await askSupportRule(typeof source.label === 'string' ? source.label : 'конфигурация');
		if (!picked) {
			return;
		}
		const runtime = await ensureMdSparrowRuntime(context);
		const res = await runMdSparrowParamsMutation(
			runtime,
			{
				op: 'cf-support-object-mode-set',
				objectXml: source.configurationXmlAbs,
				configurationXml: source.configurationXmlAbs,
				name: picked.mode,
				tag: picked.children ? 'children' : undefined,
				expectedGeneration: source.supportGeneration,
			},
			{ cwd: source.metadataRootAbs ?? path.dirname(source.configurationXmlAbs) }
		);
		if (res.exitCode !== 0) {
			void vscode.window.showErrorMessage(
				`Не удалось сменить правило поддержки. ${(res.stderr || res.stdout).trim()}`.slice(0, 400)
			);
			return;
		}
		notifyQuiet(`${picked.label}${picked.children ? ', включая подчинённые' : ''}`);
		void vscode.commands.executeCommand('1c-platform-tools.metadata.refresh');
	}

	/**
	 * Правка объекта поставщика без возможности изменения: команда остаётся в
	 * меню, но объясняет отказ, а не выполняется молча.
	 *
	 * @returns true, если правку выполнять нельзя
	 */
	function refuseLockedBySupport(support: string | undefined, subject = 'Объект'): boolean {
		if (support !== 'locked') {
			return false;
		}
		void vscode.window.showInformationMessage(
			`${subject} на поддержке поставщика без возможности изменения.`
				+ ' Смените режим поддержки или снимите конфигурацию с поддержки.'
		);
		return true;
	}

	function resolveChildNodeForMutation(
		item: MetadataObjectNodeTreeItem | undefined,
		unsupportedMessage: string
	): MutatableChildNode | undefined {
		const node = item ?? metadataTreeView.selection[0];
		if (!(node instanceof MetadataObjectNodeTreeItem)) {
			void vscode.window.showInformationMessage('Выберите узел метаданных.');
			return undefined;
		}
		if (!node.owner.resourceUri) {
			void vscode.window.showInformationMessage('У объекта нет файла в выгрузке.');
			return undefined;
		}
		if (refuseLockedBySupport(node.owner.support)) {
			return undefined;
		}
		// У элемента своё правило: объект открыт, а он может остаться закрытым
		if (refuseLockedBySupport(node.support, 'Элемент объекта')) {
			return undefined;
		}
		if (!childKindIsMutatable(node.nodeKind)) {
			void vscode.window.showInformationMessage(unsupportedMessage);
			return undefined;
		}
		return node as MutatableChildNode;
	}

	/**
	 * Строит аргументы CLI md-sparrow для мутаций дочерних узлов объекта.
	 *
	 * @param node Узел реквизита/табличной части/реквизита ТЧ.
	 * @param mode Режим мутации: rename, delete или duplicate.
	 * @param name Имя для операции (`new-name`/`name` в зависимости от режима).
	 * @returns Аргументы для вызова `runMdSparrow`.
	 */
	function buildChildNodeMutationParams(
		node: MutatableChildNode,
		mode: Exclude<ChildMutationMode, 'add'>,
		name: string
	): MdSparrowParams {
		const objectXml = node.owner.resourceUri.fsPath;
		const op = childMutationOp(node.nodeKind, mode);
		const inside = childKindNeedsTabularSection(node.nodeKind)
			? { tabularSection: node.tabularSectionName ?? '' }
			: {};
		if (mode === 'rename') {
			return { op, objectXml, ...inside, oldName: node.name, newName: name };
		}
		if (mode === 'delete') {
			return { op, objectXml, ...inside, name };
		}
		return { op, objectXml, ...inside, sourceName: node.name, newName: name };
	}

	/**
	 * Меняет тип узла состава: список типов отмечается галочками, поэтому одним
	 * окном задаётся и простой, и составной тип.
	 *
	 * Кандидаты приходят от md-sparrow: примитивы платформы и ссылочные типы
	 * конфигурации. Квалификаторы примитивов остаются как в файле - панель их
	 * не трогает, для них есть свойства объекта.
	 *
	 * @param node - Узел состава: реквизит, измерение, ресурс
	 */
	async function editChildNodeType(node: MutatableChildNode): Promise<void> {
		const objectXml = node.owner.resourceUri?.fsPath;
		if (!objectXml) {
			return;
		}
		const schema = node.owner.configurationXmlAbs
			? await mdSparrowSchemaFlagFromConfigurationXml(node.owner.configurationXmlAbs)
			: await mainSchemaFlag();
		if (schema === undefined) {
			void vscode.window.showWarningMessage('Не удалось определить схему для правки типа.');
			return;
		}
		const runtime = await ensureMdSparrowRuntime(context);
		const cwd = node.owner.metadataRootAbs ?? path.dirname(objectXml);
		const dto = await runMdSparrowJson<Record<string, unknown>>(
			runtime,
			{ op: 'cf-md-object-get', objectXml, schemaVersion: schema },
			cwd
		);
		if (!dto.ok) {
			void vscode.window.showErrorMessage(`Не удалось прочитать свойства объекта. ${dto.error}`.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
			return;
		}
		const target = findNodeInDto(dto.value, node);
		if (!target) {
			void vscode.window.showWarningMessage(`Узел «${node.name}» не найден в свойствах объекта.`);
			return;
		}
		const current = typeList(target.type);
		const referenceTypes = await readRefTypes(runtime, node.owner.configurationXmlAbs ?? '', schema, cwd);
		const next = await pickChildTypes(node.name, current, referenceTypes, mdObjectKindLabels());
		if (!next) {
			return;
		}
		if (next.length === current.length && next.every((type, index) => type === current[index])) {
			return;
		}
		target.type = childFieldsPatch(target, { types: JSON.stringify(next) }).type;
		const res = await runMdSparrowParamsMutation(
			runtime,
			{ op: 'cf-md-object-set', objectXml, schemaVersion: schema, payloadJson: JSON.stringify(dto.value) },
			{ cwd }
		);
		if (res.exitCode !== 0) {
			void vscode.window.showErrorMessage(
				`Не удалось записать тип. ${(res.stderr || res.stdout).trim()}`.slice(0, MD_SPARROW_CLI_ERR_PREVIEW)
			);
			return;
		}
		notifyQuiet(`Тип «${node.name}» записан`);
		void metadataTreeProvider.refresh();
	}

	/** Узел состава в свойствах объекта: реквизит табличной части лежит внутри своей части. */
	function findNodeInDto(
		dto: Record<string, unknown>,
		node: MutatableChildNode
	): Record<string, unknown> | undefined {
		const listName = childNodeDtoList(node.nodeKind);
		if (node.nodeKind === 'tabularAttribute' && node.tabularSectionName) {
			const sections = dto.tabularSections;
			const section = Array.isArray(sections)
				? (sections.find((item) => (item as { name?: string }).name === node.tabularSectionName) as
						| Record<string, unknown>
						| undefined)
				: undefined;
			const list = section?.attributes;
			return Array.isArray(list)
				? (list.find((item) => (item as { name?: string }).name === node.name) as Record<string, unknown> | undefined)
				: undefined;
		}
		const list = listName ? dto[listName] : undefined;
		return Array.isArray(list)
			? (list.find((item) => (item as { name?: string }).name === node.name) as Record<string, unknown> | undefined)
			: undefined;
	}

	/**
	 * Выполняет мутацию дочернего узла объекта через md-sparrow и обновляет дерево.
	 *
	 * @param node Узел, к которому относится операция.
	 * @param params Параметры мутации без версии схемы.
	 * @param successMessage Сообщение после успешного завершения.
	 * @returns Промис, который разрешается после выполнения операции.
	 */
	async function runChildNodeMutation(
		node: MutatableChildNode,
		params: MdSparrowParams,
		successMessage: string
	): Promise<void> {
		// У внешних отчётов и обработок Configuration.xml нет: версия берётся у основной
		const schema = node.owner.configurationXmlAbs
			? await mdSparrowSchemaFlagFromConfigurationXml(node.owner.configurationXmlAbs)
			: await mainSchemaFlag();
		if (schema === undefined) {
			void vscode.window.showWarningMessage('Не удалось определить схему для правки состава.');
			return;
		}
		const runtime = await ensureMdSparrowRuntime(context);
		const res = await runMdSparrowParamsMutation(
			runtime,
			{ ...params, schemaVersion: schema },
			{ cwd: node.owner.metadataRootAbs ?? path.dirname(node.owner.resourceUri.fsPath) }
		);
		if (res.exitCode !== 0) {
			const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
				0,
				MD_SPARROW_CLI_ERR_PREVIEW
			);
			void vscode.window.showErrorMessage(errText);
			return;
		}
		notifyQuiet(successMessage);
		await metadataTreeProvider.refresh();
	}

	/** Группа OneScript, с которой вызвано «Добавить объект». */
	function oneScriptGroupToAdd(args: readonly unknown[]): 'class' | 'module' | 'executable' | 'task' | undefined {
		for (const arg of args) {
			if (arg instanceof OneScriptTasksGroupTreeItem) {
				return 'task';
			}
			if (arg instanceof OneScriptGroupTreeItem && arg.kind !== 'controller') {
				return arg.kind;
			}
		}
		return undefined;
	}

	/** Задача OneScript: файл в каталоге задач, обновление дерева. */
	async function createTask(): Promise<void> {
		const root = currentRoot();
		if (!root) {
			return;
		}
		const file = await createOneScriptTask(root);
		if (!file) {
			return;
		}
		await metadataTreeProvider.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(file));
	}

	/** Класс или модуль пакета: файл, строка в packagedef, обновление дерева. */
	async function createOneScriptMember(kind: 'class' | 'module' | 'executable'): Promise<void> {
		const root = currentRoot();
		if (!root) {
			return;
		}
		const file = await createOneScriptPackageMember(root, kind);
		if (!file) {
			return;
		}
		await metadataTreeProvider.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(file));
	}

	/** Флаг `-v` для init-empty-cf: из существующего Configuration.xml или выбор, если файла нет. */
	async function pickSchemaFlagInitEmptyCf(configurationXmlPath: string): Promise<string | undefined> {
		try {
			await fs.promises.access(configurationXmlPath);
			return await mdSparrowSchemaFlagFromConfigurationXml(configurationXmlPath);
		} catch {
			return pickDumpFormat(context, 'Версия формата выгрузки');
		}
	}

	function resolveErWorkspaceRoot(): string | undefined {
		return currentRoot();
	}

	function erObjectKey(objectType: string, name: string): string {
		return `${objectType}.${name}`;
	}

	function buildErScope(params: {
		kind: ErScope['kind'];
		label: string;
		seeds: readonly string[];
		hops?: number;
	}): ErScope {
		return {
			kind: params.kind,
			label: params.label,
			seeds: params.seeds,
		hops: params.hops ?? (params.kind === 'selection' ? 0 : 1),
		objectTypes: [],
		relationKinds: null,
	};
	}

	const metadataDisposables: vscode.Disposable[] = [
		registerMetadataCommand(
			'1c-platform-tools.metadata.er.openForObject',
			async (item?: MetadataLeafTreeItem) => {
			const node = resolveSelectedMetadataLeaf(item);
			if (!(node instanceof MetadataLeafTreeItem)) {
				void vscode.window.showInformationMessage('Выберите объект метаданных.');
				return;
			}
			const workspaceRoot = resolveErWorkspaceRoot();
				if (!workspaceRoot) {
					void vscode.window.showInformationMessage('Откройте папку проекта.');
					return;
				}
				const seedKey = erObjectKey(node.objectType, node.name);
				try {
					await openErCanvasPanel({
						context,
						workspaceRoot,
						initialScope: buildErScope({
							kind: 'selection',
							label: `${node.objectType}.${node.name}`,
							seeds: [seedKey],
							hops: 1,
						}),
					});
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					void vscode.window.showErrorMessage(message.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
				}
			}
		),
		registerMetadataCommand('1c-platform-tools.metadata.er.openCanvas', async () => {
			const workspaceRoot = resolveErWorkspaceRoot();
			if (!workspaceRoot) {
				void vscode.window.showInformationMessage('Откройте папку проекта.');
				return;
			}
			try {
				await openErCanvasPanel({
					context,
					workspaceRoot,
					initialScope: buildErScope({
						kind: 'selection',
						label: '',
						seeds: [],
						hops: 0,
					}),
				});
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				void vscode.window.showErrorMessage(message.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
			}
		}),
		registerMetadataCommand('1c-platform-tools.metadata.refresh', () => metadataTreeProvider.refresh()),
		registerMetadataCommand('1c-platform-tools.metadata.createOneScriptClass', () =>
			createOneScriptMember('class')
		),
		registerMetadataCommand('1c-platform-tools.metadata.createOneScriptModule', () =>
			createOneScriptMember('module')
		),
		registerMetadataCommand('1c-platform-tools.metadata.createOneScriptProgram', () =>
			createOneScriptMember('executable')
		),
		registerMetadataCommand('1c-platform-tools.metadata.createOneScriptTask', () => createTask()),
		registerMetadataCommand('1c-platform-tools.metadata.deleteOneScriptMember', async (item?: unknown) => {
			const member = item instanceof OneScriptMemberTreeItem ? item : undefined;
			const task = item instanceof OneScriptTaskTreeItem ? item : undefined;
			const target = member ?? task;
			if (!target || typeof target.label !== 'string' || (member && !member.declared)) {
				return;
			}
			const answer = await vscode.window.showWarningMessage(`Удалить «${target.label}»?`, { modal: true }, 'Удалить');
			if (answer !== 'Удалить') {
				return;
			}
			const root = currentRoot();
			if (!root) {
				return;
			}
			try {
				if (member && member.kind !== 'controller') {
					const deleted = await deleteOneScriptMember(root, { kind: member.kind, name: target.label, file: member.file });
					if (!deleted) {
						return;
					}
				} else if (task?.resourceUri) {
					await deleteOneScriptTask(task.resourceUri.fsPath);
				}
			} catch (error) {
				logger.error(String(error));
				void vscode.window.showErrorMessage(`Не удалось удалить «${target.label}».`);
				return;
			}
			await metadataTreeProvider.refresh();
			if (task) {
				await vscode.commands.executeCommand('1c-platform-tools.tools.refresh', { silent: true });
			}
			notifyQuiet(`«${target.label}» удалён`);
		}),
		registerMetadataCommand('1c-platform-tools.metadata.runTask', (item?: unknown) => {
			if (!(item instanceof OneScriptTaskTreeItem) || typeof item.label !== 'string') {
				return;
			}
			return vscode.commands.executeCommand('1c-platform-tools.tasks.runOscript', item.label);
		}),
		registerMetadataCommand('1c-platform-tools.metadata.editModuleQuery', () => editModuleQuery(context)),
		registerMetadataCommand('1c-platform-tools.metadata.findReferences', async (item?: vscode.TreeItem) => {
			const target = item ?? metadataTreeView.selection[0];
			const root = currentRoot();
			if (root && (target instanceof MetadataLeafTreeItem || target instanceof MetadataObjectNodeTreeItem)) {
				const runtime = await ensureMdSparrowRuntime(context);
				if (!runtime) {
					return;
				}
				const schemas = new Map<string, string>();
				await metadataSearchProvider.findReferences(root, referenceTarget(target), {
					tree: metadataTreeProvider,
					palette: propertyPaletteProvider,
					read: async (leaf, params) => {
						const cfg = leaf.configurationXmlAbs;
						let schema = schemas.get(cfg ?? '');
						if (schema === undefined) {
							schema = cfg ? await mdSparrowSchemaFlagFromConfigurationXml(cfg) : await mainSchemaFlag();
							if (schema !== undefined) {
								schemas.set(cfg ?? '', schema);
							}
						}
						const result = await runMdSparrowJson<unknown>(runtime, { ...params, schemaVersion: schema }, leaf.metadataRootAbs ?? root);
						if (!result.ok) {
							throw new Error(result.error);
						}
						return result.value;
					},
				});
			}
		}),
		registerMetadataCommand('1c-platform-tools.metadata.revealInTree', async (uri?: vscode.Uri, fields?: string[]) => {
			await revealMetadataObjectInTree(uri ?? vscode.window.activeTextEditor?.document.uri, fields);
		}),
		registerMetadataCommand('1c-platform-tools.metadata.filters.reset', () => {
			metadataFilterProvider.clear();
			metadataFilterProvider.gitFilter.fire(false);
		}),
		registerMetadataCommand('1c-platform-tools.metadata.filters.collapseAll', () => {
			metadataFilterProvider.collapseAll();
		}),
		registerMetadataCommand(
			'1c-platform-tools.metadata.addObject',
			async (...commandArgs: unknown[]) => {
				const oneScript = oneScriptGroupToAdd(commandArgs);
				if (oneScript === 'class' || oneScript === 'module' || oneScript === 'executable') {
					await createOneScriptMember(oneScript);
					return;
				}
				if (oneScript === 'task') {
					await createTask();
					return;
				}
				const sourceKind = parseExternalArtifactSourceKindFromArgs(commandArgs);
				if (sourceKind) {
					await runMdSparrowMutation(async () => {
						await addExternalArtifact(sourceKind);
					});
					return;
				}
				await runMdSparrowMutation(async () => {
					const kind = parseMdBoilerplateKindFromCommandArgs(commandArgs);
					if (!kind) {
						void vscode.window.showInformationMessage('Выберите группу метаданных для добавления.');
						return;
					}
					const paths = resolveCfPathsFromMetadataTree(commandArgs);
					if (!paths) {
						void vscode.window.showInformationMessage('Нет открытой папки проекта или выгрузки CF.');
						return;
					}
					const { cfgPath, cfRoot } = paths;
					try {
						await fs.promises.access(cfgPath);
					} catch {
						void vscode.window.showInformationMessage('Не найден Configuration.xml в выгрузке.');
						return;
					}
					// Состав закрыт, пока корень конфигурации не открыт своим правилом
					const support = await loadSourceSupportState(cfgPath, cfRoot);
					if (support && (support.editingEnabled === false || support.rootState === 'locked')) {
						void vscode.window.showInformationMessage(
							support.editingEnabled === false
								? 'Возможность изменения конфигурации не включена: включите её в конфигураторе'
									+ ' или снимите конфигурацию с поддержки.'
								: 'Корень конфигурации не редактируется: смените его правило поддержки.'
						);
						return;
					}
					try {
						const schema = await mdSparrowSchemaFlagFromConfigurationXml(cfgPath);
						const runtime = await ensureMdSparrowRuntime(context);
						const res = await runMdSparrowParamsMutation(
							runtime,
							{
								op: 'add-md-object',
								configurationXml: cfgPath,
								schemaVersion: schema,
								type: kind,
								autoName: true,
								synonymEmpty: kind === 'CATALOG' ? true : undefined,
							},
							{ cwd: cfRoot }
						);
						if (res.exitCode !== 0) {
							const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
								0,
								MD_SPARROW_CLI_ERR_PREVIEW
							);
							void vscode.window.showErrorMessage(errText);
							return;
						}
						const name = res.stdout.trim();
						if (!name) {
							void vscode.window.showErrorMessage('md-sparrow не вернул имя созданного объекта.');
							return;
						}
						await metadataTreeProvider.refresh();
						notifyQuiet(`Объект метаданных «${name}» добавлен`);
					} catch (e) {
						const msg = e instanceof Error ? e.message : String(e);
						void vscode.window.showErrorMessage(msg.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
					}
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.renameObject',
			async (item?: MetadataLeafTreeItem) => {
				await runMdSparrowMutation(async () => {
					const node = resolveSelectedMetadataLeaf(item);
					if (!(node instanceof MetadataLeafTreeItem) || !node.resourceUri) {
						void vscode.window.showInformationMessage('Выберите объект в дереве метаданных.');
						return;
					}
					if (refuseLockedBySupport(node.support)) {
						return;
					}
					if (isAdopted(node.objectBelonging)) {
						void vscode.window.showInformationMessage('Имя заимствованного объекта должно совпадать с именем в основной конфигурации.');
						return;
					}
					if (node.objectType === 'ExternalReport' || node.objectType === 'ExternalDataProcessor') {
						const nextName = await vscode.window.showInputBox({
							title: 'Переименование внешнего файла',
							placeHolder: 'Новое имя',
							value: node.name,
							validateInput: (value) => validateMetadataName(value, node.name),
						});
						if (!nextName) {
							return;
						}
						const workspaceRoot = currentRoot();
						const cwd = workspaceRoot ?? path.dirname(node.resourceUri.fsPath);
						const schema = await mdSparrowSchemaFlagFromConfigurationXml(node.resourceUri.fsPath);
						const runtime = await ensureMdSparrowRuntime(context);
						const res = await runMdSparrowParamsMutation(
							runtime,
							{
								op: 'external-artifact-rename',
								objectXml: node.resourceUri.fsPath,
								newName: nextName.trim(),
								schemaVersion: schema,
							},
							{ cwd }
						);
						if (res.exitCode !== 0) {
							const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
								0,
								MD_SPARROW_CLI_ERR_PREVIEW
							);
							void vscode.window.showErrorMessage(errText);
							return;
						}
						await metadataTreeProvider.refresh();
						notifyQuiet(`Внешний файл переименован: ${node.name} -> ${nextName.trim()}`);
						return;
					}
					const tag = metadataObjectTypeToXmlTag[node.objectType];
					if (!tag) {
						void vscode.window.showInformationMessage('Переименование для этого типа пока недоступно.');
						return;
					}
					const nextName = await vscode.window.showInputBox({
						title: 'Переименование объекта',
						placeHolder: 'Новое имя объекта',
						value: node.name,
						validateInput: (value) => validateMetadataName(value, node.name),
					});
					if (!nextName) {
						return;
					}
					const cfgPath = node.configurationXmlAbs;
					const cfRoot = node.metadataRootAbs;
					if (!cfgPath || !cfRoot) {
						void vscode.window.showInformationMessage('Нет выгрузки CF или Configuration.xml.');
						return;
					}
					const runtime = await ensureMdSparrowRuntime(context);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{
							op: 'cf-md-object-rename',
							configurationXml: cfgPath,
							objectXml: node.resourceUri.fsPath,
							tag,
							oldName: node.name,
							newName: nextName.trim(),
						},
						{ cwd: cfRoot }
					);
					if (res.exitCode !== 0) {
						const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
							0,
							MD_SPARROW_CLI_ERR_PREVIEW
						);
						void vscode.window.showErrorMessage(errText);
						return;
					}
					await metadataTreeProvider.refresh();
					notifyQuiet(`Объект переименован: ${node.name} -> ${nextName.trim()}`);
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.deleteObject',
			async (item?: MetadataLeafTreeItem) => {
				await runMdSparrowMutation(async () => {
					const node = resolveSelectedMetadataLeaf(item);
					if (!(node instanceof MetadataLeafTreeItem) || !node.resourceUri) {
						void vscode.window.showInformationMessage('Выберите объект в дереве метаданных.');
						return;
					}
					if (refuseLockedBySupport(node.support)) {
						return;
					}
					if (node.objectType === 'ExternalReport' || node.objectType === 'ExternalDataProcessor') {
						const answer = await vscode.window.showWarningMessage(
							`Удалить внешний файл «${node.name}»?`,
							{ modal: true },
							'Удалить'
						);
						if (answer !== 'Удалить') {
							return;
						}
						const workspaceRoot = currentRoot();
						const cwd = workspaceRoot ?? path.dirname(node.resourceUri.fsPath);
						const runtime = await ensureMdSparrowRuntime(context);
						const res = await runMdSparrowParamsMutation(
							runtime,
							{ op: 'external-artifact-delete', objectXml: node.resourceUri.fsPath },
							{ cwd }
						);
						if (res.exitCode !== 0) {
							const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
								0,
								MD_SPARROW_CLI_ERR_PREVIEW
							);
							void vscode.window.showErrorMessage(errText);
							return;
						}
						await metadataTreeProvider.refresh();
						notifyQuiet(`Внешний файл «${node.name}» удалён`);
						return;
					}
					const tag = metadataObjectTypeToXmlTag[node.objectType];
					if (!tag) {
						void vscode.window.showWarningMessage('Удаление для этого типа пока недоступно.');
						return;
					}
					const answer = await vscode.window.showWarningMessage(
						`Удалить объект «${node.name}»?`,
						{ modal: true },
						'Удалить'
					);
					if (answer !== 'Удалить') {
						return;
					}
					const cfgPath = node.configurationXmlAbs;
					const cfRoot = node.metadataRootAbs;
					if (!cfgPath || !cfRoot) {
						void vscode.window.showInformationMessage('Нет выгрузки CF или Configuration.xml.');
						return;
					}
					const runtime = await ensureMdSparrowRuntime(context);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{
							op: 'cf-md-object-delete',
							configurationXml: cfgPath,
							objectXml: node.resourceUri.fsPath,
							tag,
							name: node.name,
						},
						{ cwd: cfRoot }
					);
					if (res.exitCode !== 0) {
						const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
							0,
							MD_SPARROW_CLI_ERR_PREVIEW
						);
						void vscode.window.showErrorMessage(errText);
						return;
					}
					await metadataTreeProvider.refresh();
					notifyQuiet(`Объект «${node.name}» удалён`);
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.duplicateObject',
			async (item?: MetadataLeafTreeItem) => {
				await runMdSparrowMutation(async () => {
					const node = resolveSelectedMetadataLeaf(item);
					if (!(node instanceof MetadataLeafTreeItem) || !node.resourceUri) {
						void vscode.window.showInformationMessage('Выберите объект в дереве метаданных.');
						return;
					}
					if (refuseLockedBySupport(node.support)) {
						return;
					}
					if (isAdopted(node.objectBelonging)) {
						void vscode.window.showInformationMessage('Имя заимствованного объекта должно совпадать с именем в основной конфигурации.');
						return;
					}
					if (node.objectType === 'ExternalReport' || node.objectType === 'ExternalDataProcessor') {
						const nextName = await vscode.window.showInputBox({
							title: 'Дублирование внешнего файла',
							placeHolder: 'Имя копии',
							value: `${node.name}Копия`,
							validateInput: validateMetadataName,
						});
						if (!nextName) {
							return;
						}
						const workspaceRoot = currentRoot();
						const cwd = workspaceRoot ?? path.dirname(node.resourceUri.fsPath);
						const schema = await mdSparrowSchemaFlagFromConfigurationXml(node.resourceUri.fsPath);
						const runtime = await ensureMdSparrowRuntime(context);
						const res = await runMdSparrowParamsMutation(
							runtime,
							{
								op: 'external-artifact-duplicate',
								objectXml: node.resourceUri.fsPath,
								newName: nextName.trim(),
								schemaVersion: schema,
							},
							{ cwd }
						);
						if (res.exitCode !== 0) {
							const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
								0,
								MD_SPARROW_CLI_ERR_PREVIEW
							);
							void vscode.window.showErrorMessage(errText);
							return;
						}
						await metadataTreeProvider.refresh();
						notifyQuiet(`Создана копия «${nextName.trim()}»`);
						return;
					}
					const tag = metadataObjectTypeToXmlTag[node.objectType];
					if (!tag) {
						void vscode.window.showInformationMessage('Дублирование для этого типа пока недоступно.');
						return;
					}
					const nextName = await vscode.window.showInputBox({
						title: 'Дублирование объекта',
						placeHolder: 'Имя копии',
						value: `${node.name}Копия`,
						validateInput: validateMetadataName,
					});
					if (!nextName) {
						return;
					}
					const cfgPath = node.configurationXmlAbs;
					const cfRoot = node.metadataRootAbs;
					if (!cfgPath || !cfRoot) {
						void vscode.window.showInformationMessage('Нет выгрузки CF или Configuration.xml.');
						return;
					}
					const runtime = await ensureMdSparrowRuntime(context);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{
							op: 'cf-md-object-duplicate',
							configurationXml: cfgPath,
							objectXml: node.resourceUri.fsPath,
							tag,
							sourceName: node.name,
							newName: nextName.trim(),
						},
						{ cwd: cfRoot }
					);
					if (res.exitCode !== 0) {
						const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
							0,
							MD_SPARROW_CLI_ERR_PREVIEW
						);
						void vscode.window.showErrorMessage(errText);
						return;
					}
					await metadataTreeProvider.refresh();
					notifyQuiet(`Создана копия «${nextName.trim()}»`);
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.addChildNode',
			async (item?: MetadataObjectNodeTreeItem | MetadataObjectSectionTreeItem | MetadataLeafTreeItem) => {
				await runMdSparrowMutation(async () => {
					const selected = item ?? metadataTreeView.selection[0];
					// Добавляют внутрь раздела; табличная часть - тоже раздел, для своих реквизитов
					let leaf: MetadataLeafTreeItem | undefined;
					let kind: MutatableChildKind | undefined;
					let tabularSection: string | undefined;
					if (selected instanceof MetadataObjectNodeTreeItem && selected.nodeKind === 'tabularSection') {
						leaf = selected.owner;
						kind = 'tabularAttribute';
						tabularSection = selected.name;
					} else if (selected instanceof MetadataObjectSectionTreeItem || selected instanceof MetadataLeafTreeItem) {
						leaf = selected instanceof MetadataLeafTreeItem ? selected : selected.owner;
						const section = selected instanceof MetadataLeafTreeItem ? selected.directSection : selected.sectionKind;
						kind = section && childKindOfSection(section);
						if (!kind) {
							void vscode.window.showWarningMessage('В этот раздел добавление не поддерживается.');
							return;
						}
					} else {
						void vscode.window.showInformationMessage('Выберите раздел объекта или табличную часть.');
						return;
					}
					if (!leaf.resourceUri) {
						void vscode.window.showInformationMessage('У объекта нет файла в выгрузке.');
						return;
					}
					if (refuseLockedBySupport(leaf.support)) {
						return;
					}
					const name = await askChildName(childKindTitle(kind));
					if (!name) {
						return;
					}
					// Состав правится по XML объекта: Configuration.xml нужен только для версии формата
					const schema = leaf.configurationXmlAbs
						? await mdSparrowSchemaFlagFromConfigurationXml(leaf.configurationXmlAbs)
						: await mainSchemaFlag();
					if (schema === undefined) {
						void vscode.window.showWarningMessage('Не удалось определить схему для правки состава.');
						return;
					}
					const runtime = await ensureMdSparrowRuntime(context);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{
							op: childMutationOp(kind, 'add'),
							objectXml: leaf.resourceUri.fsPath,
							...(tabularSection ? { tabularSection } : {}),
							name: name.trim(),
							schemaVersion: schema,
						},
						{ cwd: leaf.metadataRootAbs ?? path.dirname(leaf.resourceUri.fsPath) }
					);
					if (res.exitCode !== 0) {
						const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
							0,
							MD_SPARROW_CLI_ERR_PREVIEW
						);
						void vscode.window.showErrorMessage(errText);
						return;
					}
					await metadataTreeProvider.refresh();
					notifyQuiet(childKindAddedMessage(kind, name.trim()));
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.renameChildNode',
			async (item?: MetadataObjectNodeTreeItem) => {
				await runMdSparrowMutation(async () => {
					const node = resolveChildNodeForMutation(item, 'Этот узел нельзя переименовать.');
					if (!node) {
						return;
					}
					const newName = await askChildName('Переименование', node.name);
					if (!newName) {
						return;
					}
					const params = buildChildNodeMutationParams(node, 'rename', newName.trim());
					await runChildNodeMutation(node, params, `Переименовано: ${node.name} -> ${newName.trim()}`);
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.deleteChildNode',
			async (item?: MetadataObjectNodeTreeItem) => {
				await runMdSparrowMutation(async () => {
					const node = resolveChildNodeForMutation(item, 'Этот узел нельзя удалить.');
					if (!node) {
						return;
					}
					if (!(await confirmChildDelete(node.name, childKindHasFiles(node.nodeKind)))) {
						return;
					}
					const params = buildChildNodeMutationParams(node, 'delete', node.name);
					await runChildNodeMutation(node, params, `Удалено: «${node.name}»`);
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.setChildNodeType',
			async (item?: MetadataObjectNodeTreeItem) => {
				await runMdSparrowMutation(async () => {
					const node = resolveChildNodeForMutation(item, 'У этого узла типа нет.');
					if (!node) {
						return;
					}
					if (!childKindHasType(node.nodeKind)) {
						void vscode.window.showInformationMessage('У этого узла типа нет.');
						return;
					}
					await editChildNodeType(node);
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.duplicateChildNode',
			async (item?: MetadataObjectNodeTreeItem) => {
				await runMdSparrowMutation(async () => {
					const node = resolveChildNodeForMutation(item, 'Этот узел нельзя дублировать.');
					if (!node) {
						return;
					}
					if (!childKindSupportsDuplicate(node.nodeKind)) {
						void vscode.window.showInformationMessage('Этот узел нельзя дублировать.');
						return;
					}
					const newName = await vscode.window.showInputBox({
						title: 'Имя копии',
						value: `${node.name}Копия`,
						validateInput: validateMetadataName,
					});
					if (!newName) {
						return;
					}
					const params = buildChildNodeMutationParams(node, 'duplicate', newName.trim());
					await runChildNodeMutation(node, params, `Создана копия «${newName.trim()}»`);
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.filterBySubsystem',
			async (item?: MetadataLeafTreeItem) => {
				const node = resolveSelectedMetadataLeaf(item);
				if (!(node instanceof MetadataLeafTreeItem) || node.objectType !== 'Subsystem' || !node.resourceUri) {
					void vscode.window.showInformationMessage('Выберите подсистему в дереве метаданных.');
					return;
				}
				if (!(await metadataFilterProvider.select(node.resourceUri.fsPath))) {
					void vscode.window.showWarningMessage(`Не удалось прочитать подсистему: ${node.name}`);
				}
			}
		),
		registerMetadataCommand('1c-platform-tools.metadata.clearSubsystemFilter', async () => {
			metadataFilterProvider.clear();
		}),
		registerMetadataCommand(
			'1c-platform-tools.metadata.copyObjectName',
			async (item?: MetadataLeafTreeItem) => {
				const node = resolveSelectedMetadataLeaf(item);
				if (!(node instanceof MetadataLeafTreeItem)) {
					void vscode.window.showInformationMessage('Выберите объект в дереве метаданных.');
					return;
				}
				await vscode.env.clipboard.writeText(node.name);
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.copyObjectPath',
			async (item?: MetadataLeafTreeItem) => {
				const node = resolveSelectedMetadataLeaf(item);
				if (!(node instanceof MetadataLeafTreeItem) || !node.resourceUri) {
					void vscode.window.showInformationMessage('Выберите объект с файлом в дереве метаданных.');
					return;
				}
				await vscode.env.clipboard.writeText(node.resourceUri.fsPath);
			}
		),
		registerMetadataCommand('1c-platform-tools.metadata.copyError', async (item?: MetadataErrorTreeItem | MetadataNoticeTreeItem) => {
			if (item instanceof MetadataErrorTreeItem) {
				await vscode.env.clipboard.writeText(item.errorText);
			} else if (item instanceof MetadataNoticeTreeItem) {
				await vscode.env.clipboard.writeText(item.noticeText);
			}
		}),
		registerMetadataCommand('1c-platform-tools.metadata.showLog', () => logger.show()),
		registerMetadataCommand('1c-platform-tools.metadata.showReadErrors', () => logger.show()),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openExternalConnectionModule',
			async (item?: MetadataSourceTreeItem) => {
				const source = resolveSelectedMetadataSource(item);
				if (!source || (source.sourceKind !== 'main' && source.sourceKind !== 'extension')) {
					void vscode.window.showInformationMessage('Выберите конфигурацию или расширение.');
					return;
				}
				const modulePath = await resolveModulePathForSource(source, 'ExternalConnectionModule.bsl');
				if (!modulePath) {
					void vscode.window.showInformationMessage('Модуль внешнего соединения не найден.');
					return;
				}
				await openTextFile(modulePath);
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openApplicationModule',
			async (item?: MetadataSourceTreeItem) => {
				const source = resolveSelectedMetadataSource(item);
				if (!source || (source.sourceKind !== 'main' && source.sourceKind !== 'extension')) {
					void vscode.window.showInformationMessage('Выберите конфигурацию или расширение.');
					return;
				}
				const managed = await resolveModulePathForSource(source, 'ManagedApplicationModule.bsl');
				const ordinary = await resolveModulePathForSource(source, 'OrdinaryApplicationModule.bsl');
				if (!managed && !ordinary) {
					void vscode.window.showInformationMessage('Модуль приложения не найден.');
					return;
				}
				const modulePath = managed && ordinary
					? (await vscode.window.showQuickPick([
						{ label: 'Управляемое приложение', file: managed },
						{ label: 'Обычное приложение', file: ordinary },
					], { title: 'Открыть модуль приложения' }))?.file
					: managed ?? ordinary;
				if (modulePath) {
					await openTextFile(modulePath);
				}
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openSessionModule',
			async (item?: MetadataSourceTreeItem) => {
				const source = resolveSelectedMetadataSource(item);
				if (!source || (source.sourceKind !== 'main' && source.sourceKind !== 'extension')) {
					void vscode.window.showInformationMessage('Выберите конфигурацию или расширение.');
					return;
				}
				const modulePath = await resolveModulePathForSource(source, 'SessionModule.bsl');
				if (!modulePath) {
					void vscode.window.showInformationMessage('Модуль сеанса не найден.');
					return;
				}
				await openTextFile(modulePath);
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openObjectModule',
			(item?: MetadataLeafTreeItem) => openObjectModuleOfKind(item, 'object')
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openRecordSetModule',
			(item?: MetadataLeafTreeItem) => openObjectModuleOfKind(item, 'recordset')
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openManagerModule',
			(item?: MetadataLeafTreeItem) => openObjectModuleOfKind(item, 'manager')
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openValueManagerModule',
			(item?: MetadataLeafTreeItem) => openObjectModuleOfKind(item, 'valueManager')
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openModule',
			(item?: MetadataLeafTreeItem) => openObjectModuleOfKind(item, 'module')
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openServiceHandler',
			async (item?: MetadataObjectNodeTreeItem) => {
				const node = item ?? metadataTreeView.selection[0];
				if (!(node instanceof MetadataObjectNodeTreeItem) || !node.handler || !node.owner.resourceUri) {
					void vscode.window.showInformationMessage('Выберите метод или операцию с обработчиком.');
					return;
				}
				try {
					await openBslMethod(moduleFileOf(node.owner.resourceUri.fsPath, 'module'), node.handler);
				} catch (error) {
					logger.scope('metadata').error(String(error));
					void vscode.window.showErrorMessage(`Не удалось открыть модуль сервиса «${node.owner.name}».`);
				}
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openCommandModule',
			(item?: MetadataLeafTreeItem | MetadataObjectNodeTreeItem) => openChildModuleFromTree(item, 'command')
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openFormModule',
			(item?: MetadataLeafTreeItem | MetadataObjectNodeTreeItem) => openChildModuleFromTree(item, 'form')
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.open',
			(item?: MetadataLeafTreeItem) => openMetadataLeaf(item)
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openForm',
			async (item?: MetadataObjectNodeTreeItem | MetadataLeafTreeItem) => {
				const node = item ?? metadataTreeView.selection[0];
				if (node instanceof MetadataLeafTreeItem) {
					if (!isMetadataCommonForm(node.objectType)) {
						void vscode.window.showInformationMessage('Выберите форму в дереве метаданных.');
						return;
					}
					await openCommonFormFromLeaf(node);
					return;
				}
				if (!(node instanceof MetadataObjectNodeTreeItem) || node.nodeKind !== 'form') {
					void vscode.window.showInformationMessage('Выберите форму в дереве метаданных.');
					return;
				}
				const owner = node.owner;
				if (!owner.resourceUri) {
					void vscode.window.showInformationMessage('У формы нет объекта-владельца.');
					return;
				}
				const objectFile = owner.resourceUri.fsPath;
				const cwd = owner.metadataRootAbs ?? path.dirname(objectFile);
				// Вид формы и файл её содержимого знает md-sparrow: у обычной формы файл свой
				const structure = await readObjectStructure(objectFile, cwd, owner.configurationXmlAbs);
				const form = structure?.forms?.find((entry) => entry.name === node.name);
				await openObjectFormViewer({
					objectXml: objectFile,
					name: node.name,
					title: `${owner.name}.${node.name}`,
					cwd,
					cfgPath: owner.configurationXmlAbs,
					schemaFlag: owner.configurationXmlAbs ? undefined : await mainSchemaFlag(),
					propertyPalette: propertyPaletteProvider,
				}, form);
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openProperties',
			async (item?: vscode.TreeItem) => {
				const selected = item ?? metadataTreeView.selection[0];
				// У формы и макета свойства лежат в своём файле описания: их
				// показывает та же вкладка, что у объекта. Остальной состав - палитра
				if (selected instanceof MetadataObjectNodeTreeItem) {
					const descriptor = childDescriptorXmlPath(selected);
					if (descriptor && fs.existsSync(descriptor)) {
						const owner = selected.owner;
						const schemaFlagFallback = owner.configurationXmlAbs ? undefined : await mainSchemaFlag();
						await openMetadataObjectPropertiesEditor(context, {
							objectXmlFsPath: descriptor,
							cfgPath: owner.configurationXmlAbs,
							schemaFlag: schemaFlagFallback,
							cwd: owner.metadataRootAbs ?? path.dirname(descriptor),
							objectType: selected.nodeKind === 'form' ? 'Form' : 'Template',
							enqueueMutation: runMdSparrowMutation,
						});
						return;
					}
					if (selected !== metadataTreeView.selection[0]) {
						await metadataTreeView.reveal(selected, { select: true });
					}
					await paletteSource.showItem(selected);
					await vscode.commands.executeCommand('1c-platform-tools.properties.show');
					return;
				}
				const source = selected instanceof MetadataSourceTreeItem ? selected : undefined;
				if (source?.configurationXmlAbs && source.metadataRootAbs) {
					await runMdSparrowMutation(async () => {
						try {
							const { schema, dto, dictionaries, support, version } = await loadSourcePropertiesDto(
								source.configurationXmlAbs!,
								source.metadataRootAbs!
							);
							let savedVersion = version;
							await openMetadataSourcePropertiesPanel(
								context,
								{
									label: typeof source.label === 'string' ? source.label : source.sourceId,
									sourceKind: source.sourceKind,
									configurationXmlAbs: source.configurationXmlAbs!,
									dictionaries,
									support,
									readSupport: () => loadSourceSupportState(source.configurationXmlAbs!, source.metadataRootAbs!),
								},
								dto,
								async (nextDto) => {
									const saved = await runMdSparrowMutation(async () => {
										const file = source.configurationXmlAbs!;
										const ok = await saveSourcePropertiesDto(
											file, source.metadataRootAbs!, schema, nextDto, savedVersion
										);
										if (ok) { savedVersion = await metadataFileVersion(file); }
										return ok;
									});
									if (!saved) {
										return false;
									}
									notifyQuiet('Свойства сохранены');
									void metadataTreeProvider.refresh().catch((error: unknown) =>
										logger.scope('metadata').warn(String(error)));
									return true;
								},
								async (moduleKind) => {
									if (moduleKind === 'externalConnection') {
										await vscode.commands.executeCommand(
											'1c-platform-tools.metadata.openExternalConnectionModule',
											source
										);
										return;
									}
									if (moduleKind === 'application') {
										await vscode.commands.executeCommand(
											'1c-platform-tools.metadata.openApplicationModule',
											source
										);
										return;
									}
									await vscode.commands.executeCommand(
										'1c-platform-tools.metadata.openSessionModule',
										source
									);
								}
							);
						} catch (e) {
							const msg = e instanceof Error ? e.message : String(e);
							void vscode.window.showErrorMessage(msg.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
						}
					});
					return;
				}
				if (
					source?.sourceKind &&
					(source.sourceKind === 'externalErf' || source.sourceKind === 'externalEpf')
				) {
					const items = await listExternalArtifactXmlFromSource(source);
					if (items.length === 0) {
						void vscode.window.showInformationMessage('Внешние файлы не найдены.');
						return;
					}
					if (items.length === 1) {
						await openExternalArtifactPropertiesEditor(items[0].xmlPath, items[0].objectType);
						return;
					}
					const picked = await vscode.window.showQuickPick(
						items.map((x) => ({ label: x.name, description: x.xmlPath, item: x })),
						{ title: 'Выберите внешний файл' }
					);
					if (!picked) {
						return;
					}
					await openExternalArtifactPropertiesEditor(picked.item.xmlPath, picked.item.objectType);
					return;
				}
				if (!(selected instanceof MetadataLeafTreeItem) || !selected.resourceUri) {
					void vscode.window.showInformationMessage('Свойства для выбранного узла недоступны.');
					return;
				}
				if (selected.objectType === 'ExternalReport' || selected.objectType === 'ExternalDataProcessor') {
					await openExternalArtifactPropertiesEditor(
						selected.resourceUri.fsPath,
						selected.objectType as 'ExternalReport' | 'ExternalDataProcessor'
					);
					return;
				}
				await openObjectPropertiesTab(selected);
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openFormContentXml',
			async (item?: MetadataObjectNodeTreeItem | MetadataLeafTreeItem) => {
				const selected = item ?? metadataTreeView.selection[0];
				if (selected instanceof MetadataLeafTreeItem && isMetadataCommonForm(selected.objectType)) {
					if (!selected.resourceUri) {
						void vscode.window.showInformationMessage('У формы нет файла в выгрузке.');
						return;
					}
					await openTextFile(formContentFileOf(selected.resourceUri.fsPath));
					return;
				}
				if (!(selected instanceof MetadataObjectNodeTreeItem) || selected.nodeKind !== 'form') {
					void vscode.window.showInformationMessage('Выберите форму в дереве метаданных.');
					return;
				}
				const owner = selected.owner;
				if (!owner.resourceUri) {
					void vscode.window.showInformationMessage('У формы нет объекта-владельца.');
					return;
				}
				await openTextFile(formContentFileOf(owner.resourceUri.fsPath, selected.name));
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openSourceXml',
			async (item?: vscode.TreeItem) => {
				const selected = item ?? metadataTreeView.selection[0];
				const source = selected instanceof MetadataSourceTreeItem ? selected : undefined;
				if (source?.configurationXmlAbs) {
					await openTextFile(source.configurationXmlAbs);
					return;
				}
				if (source?.metadataRootAbs) {
					const firstXml = await resolveFirstXmlInDir(source.metadataRootAbs);
					if (firstXml) {
						await openTextFile(firstXml);
						return;
					}
				}
				if (selected instanceof MetadataObjectNodeTreeItem && selected.nodeKind === 'form') {
					const owner = selected.owner;
					if (!owner.resourceUri) {
						void vscode.window.showInformationMessage('У формы нет объекта-владельца.');
						return;
					}
					const descriptor = formDescriptorFileOf(owner.resourceUri.fsPath, selected.name);
					await openTextFile(descriptor ?? owner.resourceUri.fsPath);
					return;
				}
				if (selected instanceof MetadataLeafTreeItem && selected.resourceUri) {
					await openTextFile(selected.resourceUri.fsPath);
					return;
				}
				void vscode.window.showInformationMessage('XML для выбранного узла не найден.');
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.epf.addBspRegistration',
			async (item?: unknown) => {
				if (isAgentOptions(item)) {
					const result = await registerBspForAgent(currentRoot(), item as CommandExecutionOptions);
					if (result.success && result.artifact) {
						metadataTreeProvider.refreshExternalModule(result.artifact);
					}
					return result;
				}
				const node = resolveSelectedMetadataLeaf(item instanceof MetadataLeafTreeItem ? item : undefined);
				if (!node?.resourceUri) {
					void vscode.window.showInformationMessage('Выберите внешний отчёт или обработку.');
					return;
				}
				const modulePath = moduleFileOf(node.resourceUri.fsPath, 'object');
				if (await addBspRegistration(vscode.Uri.file(modulePath), node.objectType === 'ExternalReport', node.name)) {
					metadataTreeProvider.refreshExternalModule(modulePath);
				}
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.cfe.borrowObject',
			async (item?: MetadataLeafTreeItem | MetadataObjectNodeTreeItem) => {
				await runMdSparrowMutation(async () => {
					const selected = item ?? metadataTreeView.selection[0];
					const form = selected instanceof MetadataObjectNodeTreeItem && selected.nodeKind === 'form' ? selected : undefined;
					const node = form?.owner ?? (selected instanceof MetadataLeafTreeItem ? selected : undefined);
					if (!node?.resourceUri) {
						void vscode.window.showInformationMessage('Выберите объект конфигурации.');
						return;
					}
					if (!canBorrowMetadataObject(node)) {
						void vscode.window.showInformationMessage('Для заимствования выберите объект основной конфигурации.');
						return;
					}
					const root = currentRoot();
					if (!root) {
						return;
					}
					const tree = await loadProjectMetadataTree(context, root);
					const extensions = tree.sources.filter(
						(source) => source.kind === 'extension' && source.schemaSupported !== false
					);
					if (extensions.length === 0) {
						void vscode.window.showInformationMessage('В проекте нет расширений: создайте его командой «Создать новое расширение».');
						return;
					}
					const picked =
						extensions.length === 1
							? extensions[0]
							: (
									await vscode.window.showQuickPick(
										extensions.map((source) => ({ label: source.label, source })),
										{ placeHolder: 'В какое расширение добавить объект' }
									)
								)?.source;
					if (!picked) {
						return;
					}
					const extensionConfiguration = path.join(root, picked.configurationXmlRelativePath);
					const schema = node.configurationXmlAbs
						? await mdSparrowSchemaFlagFromConfigurationXml(node.configurationXmlAbs)
						: await mainSchemaFlag();
					if (schema === undefined) {
						return;
					}
					const runtime = await ensureMdSparrowRuntime(context);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{
							op: 'cfe-borrow-object',
							name: form?.name,
							objectXml: node.resourceUri.fsPath,
							configurationXml: extensionConfiguration,
							schemaVersion: schema,
						},
						{ cwd: node.metadataRootAbs ?? path.dirname(node.resourceUri.fsPath) }
					);
					if (res.exitCode !== 0) {
						void vscode.window.showErrorMessage(
							`Не удалось добавить объект в расширение. ${(res.stderr || res.stdout).trim()}`.slice(0, 400)
						);
						return;
					}
					const subject = form ? `Форма «${form.name}» добавлена` : `«${node.name}» добавлен`;
					notifyQuiet(`${subject} в расширение ${picked.label}`);
					void vscode.commands.executeCommand('1c-platform-tools.metadata.refresh');
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.openCommandInterface',
			async (item?: MetadataLeafTreeItem) => {
				const node = resolveSelectedMetadataLeaf(item instanceof MetadataLeafTreeItem ? item : undefined);
				if (!node) {
					void vscode.window.showInformationMessage('Выберите подсистему в дереве.');
					return;
				}
				await openObjectPropertiesTab(node, 'commandInterface');
			}
		),
		registerMetadataCommand('1c-platform-tools.metadata.openTemplate', (item?: vscode.TreeItem) => openTemplate(false, item)),
		registerMetadataCommand('1c-platform-tools.metadata.openDcs', (item?: vscode.TreeItem) => openTemplate(true, item)),
		registerMetadataCommand('1c-platform-tools.metadata.dcsTemplateAdd', async (item?: vscode.TreeItem) => {
			await addDcsTemplateFromTree(item);
		}),
		registerMetadataCommand(
			'1c-platform-tools.metadata.supportRemove',
			async (item?: MetadataSourceTreeItem) => {
				await runMdSparrowMutation(async () => {
					const source = item instanceof MetadataSourceTreeItem ? item : undefined;
					if (!source?.configurationXmlAbs) {
						void vscode.window.showInformationMessage('Выберите конфигурацию в дереве.');
						return;
					}
					const answer = await vscode.window.showWarningMessage(
						'Снять с поддержки все объекты конфигурации? Правила и файл поставки будут удалены,'
							+ ' обновление от поставщика станет недоступно.',
						'Снять с поддержки'
					);
					if (answer !== 'Снять с поддержки') {
						return;
					}
					const runtime = await ensureMdSparrowRuntime(context);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{
							op: 'cf-support-remove',
							configurationXml: source.configurationXmlAbs,
							expectedGeneration: source.supportGeneration,
						},
						{ cwd: source.metadataRootAbs ?? path.dirname(source.configurationXmlAbs) }
					);
					if (res.exitCode !== 0) {
						void vscode.window.showErrorMessage(
							`Не удалось снять с поддержки. ${(res.stderr || res.stdout).trim()}`.slice(0, 400)
						);
						return;
					}
					notifyQuiet('Конфигурация снята с поддержки');
					void vscode.commands.executeCommand('1c-platform-tools.metadata.refresh');
				});
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.supportSetObjectMode',
			async (item?: vscode.TreeItem) => {
				await runMdSparrowMutation(async () => {
					// Правило поддержки ставится любому субъекту: конфигурации, объекту,
					// его формам, макетам и элементам
					const selected = item ?? metadataTreeView.selection[0];
					const sourceNode = selected instanceof MetadataSourceTreeItem ? selected : undefined;
					if (sourceNode) {
						await setSupportRuleForConfiguration(sourceNode);
						return;
					}
					const childNode = selected instanceof MetadataObjectNodeTreeItem ? selected : undefined;
					const node =
						childNode?.owner
						?? resolveSelectedMetadataLeaf(selected instanceof MetadataLeafTreeItem ? selected : undefined);
					if (!node?.resourceUri || !node.configurationXmlAbs) {
						void vscode.window.showInformationMessage('Выберите объект конфигурации.');
						return;
					}
					// Своё правило поддержки есть у формы и макета: режим ставится их файлу
					const childDescriptor = childNode ? childSupportSubjectPath(childNode) : undefined;
					// У элемента объекта правило тоже своё, но файла у него нет: он адресуется ключом
					const elementKey =
						childNode && !childDescriptor
							? childSupportElementKey(childNode.nodeKind, childNode.name, childNode.tabularSectionName)
							: undefined;
					const subjectXml =
						childDescriptor && fs.existsSync(childDescriptor) ? childDescriptor : node.resourceUri.fsPath;
					const subjectName =
						childDescriptor || elementKey ? `${node.name}.${childNode?.name ?? ''}` : node.name;
					if (node.support !== 'locked' && node.support !== 'editable') {
						void vscode.window.showInformationMessage('Объект не на поддержке поставщика.');
						return;
					}
					if (!node.supportRulesOpen) {
						void vscode.window.showInformationMessage(
							'Возможность изменения конфигурации не включена: включите её в конфигураторе'
								+ ' или 1С:EDT, либо снимите конфигурацию с поддержки.'
						);
						return;
					}
					const picked = await askSupportRule(subjectName);
					if (!picked) {
						return;
					}
					// У формы, макета и элемента подчинённых нет: область к ним не применяется
					const includeChildren = picked.children && !childDescriptor && !elementKey;
					const runtime = await ensureMdSparrowRuntime(context);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{
							op: elementKey ? 'cf-support-element-mode-set' : 'cf-support-object-mode-set',
							objectXml: subjectXml,
							configurationXml: node.configurationXmlAbs,
							name: picked.mode,
							tag: elementKey ?? (includeChildren ? 'children' : undefined),
							expectedGeneration: node.supportGeneration,
						},
						{ cwd: node.metadataRootAbs ?? path.dirname(node.resourceUri.fsPath) }
					);
					if (res.exitCode !== 0) {
						void vscode.window.showErrorMessage(
							`Не удалось сменить режим поддержки. ${(res.stderr || res.stdout).trim()}`.slice(0, 400)
						);
						return;
					}
					notifyQuiet(`«${subjectName}»: ${picked.label.toLowerCase()}`);
					void vscode.commands.executeCommand('1c-platform-tools.metadata.refresh');
				});
			}
		),
		registerMetadataCommand('1c-platform-tools.metadata.connectEdtExtension', async (item?: vscode.TreeItem) => {
			const root = currentRoot();
			if (root && item instanceof MetadataSourceTreeItem && item.edtExtensionDir) {
				await connectEdtExtension(root, item.edtExtensionDir);
				metadataTreeProvider.syncEdtProjects();
			}
		}),
		registerMetadataCommand('1c-platform-tools.metadata.deleteExtension', async (item?: vscode.TreeItem) => {
			const selected = item instanceof MetadataSourceTreeItem ? item : metadataTreeView.selection[0];
			const source = selected instanceof MetadataSourceTreeItem ? selected : undefined;
			if (!source || source.sourceKind !== 'extension') {
				void vscode.window.showInformationMessage('Выберите расширение в дереве.');
				return;
			}
			const root = currentRoot();
			const dir = sourceDirectoryOf(source);
			const mainXml = metadataTreeProvider.configurationXml;
			let mainDir: string | undefined;
			if (mainXml) {
				mainDir = formatOfFile(mainXml) === 'edt' ? edtProjectDirOf(mainXml) : path.dirname(mainXml);
			}
			if (
				!root
				|| !dir
				|| !fs.existsSync(dir)
				|| !fs.statSync(dir).isDirectory()
				|| !sameOrUnder(dir, root)
				|| directoryKey(dir) === directoryKey(root)
				|| (mainDir !== undefined && directoryKey(dir) === directoryKey(mainDir))
			) {
				void vscode.window.showErrorMessage('Удалить это расширение нельзя.');
				return;
			}
			const name = typeof source.label === 'string' ? source.label : source.sourceId;
			const answer = await vscode.window.showWarningMessage(
				`Удалить расширение «${name}»?`,
				{ modal: true, detail: `Каталог ${path.relative(root, dir)} целиком переместится в корзину.` },
				'Удалить'
			);
			if (answer !== 'Удалить') {
				return;
			}
			const unsaved = vscode.workspace.textDocuments.find((document) =>
				document.isDirty && document.uri.scheme === 'file' && sameOrUnder(document.uri.fsPath, dir));
			if (unsaved) {
				void vscode.window.showWarningMessage(`Сначала сохраните или отмените правки в файле «${path.basename(unsaved.fileName)}».`);
				return;
			}
			try {
				if (source.edtExtensionDir) {
					const result = await unregisterEdtExtension(root, dir);
					if (result.exitCode !== 0) {
						void vscode.window.showErrorMessage(
							`Расширение «${name}» не удалено. ${result.error ?? 'Не удалось отключить проект от 1С:EDT.'}`
						);
						return;
					}
				}
				await vscode.workspace.fs.delete(vscode.Uri.file(dir), { recursive: true, useTrash: true });
			} catch (e) {
				logger.scope('metadata').error(`Не удалось удалить расширение ${dir}: ${e}`);
				void vscode.window.showErrorMessage(`Не удалось переместить «${name}» в корзину.`);
				return;
			}
			invalidateProjectLayout(root);
			await metadataTreeProvider.refresh();
			notifyQuiet(`Расширение «${name}» удалено`);
		}),
		registerMetadataCommand('1c-platform-tools.metadata.addExternalReport', () => {
			void runMdSparrowMutation(() => addExternalArtifact('externalErf'));
		}),
		registerMetadataCommand('1c-platform-tools.metadata.addExternalProcessor', () => {
			void runMdSparrowMutation(() => addExternalArtifact('externalEpf'));
		}),
		registerMetadataCommand('1c-platform-tools.metadata.initEmptyCfe', async () => {
			const project = await runMdSparrowMutation(async () => {
				const root = currentRoot();
				if (!root) {
					void vscode.window.showInformationMessage('Нет открытой папки проекта.');
					return;
				}
				const configurationXml = metadataTreeProvider.configurationXml;
				if (!configurationXml || !fs.existsSync(configurationXml)) {
					void vscode.window.showInformationMessage(
						'Не найдена выгрузка конфигурации: режимы совместимости расширения берутся из неё.'
					);
					return;
				}

				const name = await vscode.window.showInputBox({
					title: 'Новое расширение',
					prompt: 'Имя расширения',
					validateInput: validateMetadataName,
				});
				if (!name) {
					return;
				}
				const namePrefix = await vscode.window.showInputBox({
					title: 'Новое расширение',
					prompt: 'Префикс имён объектов; можно оставить пустым',
					value: '',
				});
				if (namePrefix === undefined) {
					return;
				}
				const purposeItem = await vscode.window.showQuickPick(
					[
						{ label: 'Дополнение', description: 'add-on', value: 'add-on' },
						{ label: 'Адаптация', description: 'customization', value: 'customization' },
						{ label: 'Исправление', description: 'patch', value: 'patch' },
					],
					{ title: 'Назначение расширения' }
				);
				if (!purposeItem) {
					return;
				}

				const edt = formatOfFile(configurationXml) === 'edt';
				const dir = edt
					? await newEdtExtensionDir(root, edtProjectDirOf(configurationXml), name.trim())
					: path.join((await projectPaths(root)).extensionsContainer ?? CONVENTIONAL_PATHS.cfe, name.trim());
				if (dir === undefined) {
					void vscode.window.showErrorMessage(NO_PLACE_FOR_EDT_EXTENSION);
					return;
				}
				const cfeRoot = path.join(root, dir);
				if (fs.existsSync(cfeRoot)) {
					void vscode.window.showErrorMessage(`Каталог расширения уже есть: ${cfeRoot}`);
					return;
				}
				try {
					const runtime = await ensureMdSparrowRuntime(context);
					const version = await mdSparrowSchemaFlagFromConfigurationXml(configurationXml);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{
							op: 'init-empty-cfe',
							targetCfeRoot: cfeRoot,
							schemaVersion: version,
							name: name.trim(),
							namePrefix: namePrefix.trim() === '' ? undefined : namePrefix.trim(),
							purpose: purposeItem.value,
							mainConfigurationXml: configurationXml,
						},
						{ cwd: root }
					);
					if (res.exitCode !== 0) {
						const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
							0,
							MD_SPARROW_CLI_ERR_PREVIEW
						);
						void vscode.window.showErrorMessage(errText);
						return;
					}
					// Иначе дерево читает прежнюю раскладку без нового каталога и кэш отвечает старым составом
					invalidateProjectLayout(root);
					await metadataTreeProvider.refresh();
					if (edt) {
						return { root, cfeRoot };
					}
					notifyQuiet(`Расширение ${name.trim()} создано`);
				} catch (e) {
					const msg = e instanceof Error ? e.message : String(e);
					void vscode.window.showErrorMessage(msg.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
				}
			});
			if (project) {
				await connectEdtExtension(project.root, project.cfeRoot, true);
				metadataTreeProvider.syncEdtProjects();
			}
		}),
		registerMetadataCommand('1c-platform-tools.metadata.createInfobase', async (item?: vscode.TreeItem) => {
			if (!(item instanceof MetadataSourceTreeItem) || item.sourceKind !== 'main') {
				void vscode.window.showInformationMessage('Выберите основную конфигурацию.');
				return;
			}
			await vscode.commands.executeCommand('1c-platform-tools.infobase.create');
		}),
		registerMetadataCommand('1c-platform-tools.metadata.setVersion', async (item?: vscode.TreeItem) => {
			const target = metadataVersionTarget(item);
			if (!target) {
				void vscode.window.showInformationMessage('Выберите конфигурацию, расширение, обработку или отчёт.');
				return;
			}
			const root = currentRoot();
			if (root) {
				await setSourceVersions(context, root, [target], 'Версия',
					typeof item?.description === 'string' ? item.description : undefined);
			}
		}),
		registerMetadataCommand('1c-platform-tools.metadata.load', metadataSourceAction('load')),
		registerMetadataCommand('1c-platform-tools.metadata.dump', metadataSourceAction('dump')),
		registerMetadataCommand('1c-platform-tools.metadata.decompile', metadataSourceAction('decompile')),
		registerMetadataCommand(
			'1c-platform-tools.metadata.compile',
			async (item?: vscode.TreeItem) => {
				const node = item;
				// Группа внешних файлов собирает всё содержимое разом
				if (
					node instanceof MetadataSourceTreeItem &&
					(node.sourceKind === 'externalErf' || node.sourceKind === 'externalEpf')
				) {
					const root = currentRoot();
					if (!root) {
						return;
					}
					const tree = await loadProjectMetadataTree(context, root);
					const source = tree.sources.find((candidate) => candidate.kind === node.sourceKind);
					const items = source?.groups.flatMap((group) => group.items) ?? [];
					if (items.length === 0) {
						void vscode.window.showInformationMessage('В группе нет внешних файлов.');
						return;
					}
					const kind = node.sourceKind === 'externalErf' ? 'report' : 'processor';
					for (const entry of items) {
						if (!entry.relativePath) {
							continue;
						}
						await compileMetadataTarget(
							artifactCommands,
							kind,
							vscode.Uri.file(path.dirname(path.join(root, entry.relativePath))),
							path.join(root, entry.relativePath)
						);
					}
					return;
				}
				const target = metadataCompileTarget(node);
				if (!target) {
					void vscode.window.showInformationMessage(
						'Выберите конфигурацию, расширение, обработку или отчёт.'
					);
					return;
				}
				await compileMetadataTarget(artifactCommands, target.kind, target.sourceUri, target.descriptor);
			}
		),
		registerMetadataCommand(
			'1c-platform-tools.metadata.validateDump',
			async (item?: MetadataSourceTreeItem) => {
				const source = resolveSelectedMetadataSource(item);
				// Проект EDT проверяет сама среда: у выгрузки конфигуратора схемы, у проекта модель
				const descriptor = source?.configurationXmlAbs ?? metadataTreeProvider.configurationXml;
				if (descriptor && formatOfFile(descriptor) === 'edt') {
					// Проверяется выбранный проект: у расширения он свой
					await validateEdtProject(edtProjectDirOf(descriptor));
					metadataTreeProvider.syncEdtProjects();
					return;
				}
				const roots: string[] = [];
				if (source?.metadataRootAbs) {
					roots.push(source.metadataRootAbs);
				} else {
					const cfRoot = metadataTreeProvider.resolveCfRoot();
					if (cfRoot && fs.existsSync(path.join(cfRoot, 'Configuration.xml'))) {
						roots.push(cfRoot);
					}
					roots.push(...(await listExtensionRoots()));
				}
				if (roots.length === 0) {
					void vscode.window.showInformationMessage('Не найдена выгрузка для проверки.');
					return;
				}

				try {
					const runtime = await ensureMdSparrowRuntime(context);
					let total = 0;
					for (const root of roots) {
						const res = await runMdSparrowParamsRead(runtime, {
							op: 'cf-validate-dump',
							cfRoot: root,
						});
						if (res.exitCode !== 0) {
							const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
								0,
								MD_SPARROW_CLI_ERR_PREVIEW
							);
							void vscode.window.showErrorMessage(errText);
							return;
						}
						const findings = JSON.parse(res.stdout.trim() || '[]') as CfDumpFinding[];
						total += dumpValidation.publish(root, findings);
					}
					if (total === 0) {
						notifyQuiet(
							roots.length === 1
								? 'Выгрузка цела: находок нет.'
								: `Выгрузки целы: находок нет (проверено: ${roots.length}).`
						);
						return;
					}
					notifyQuiet(`Проверка выгрузки: находок ${total}, см. панель «Проблемы»`);
					await vscode.commands.executeCommand('workbench.actions.view.problems');
				} catch (e) {
					const msg = e instanceof Error ? e.message : String(e);
					void vscode.window.showErrorMessage(msg.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
				}
			}
		),
		registerMetadataCommand('1c-platform-tools.metadata.initEmptyCf', async () => {
			const workspaceRoot = currentRoot();
			if (!workspaceRoot) {
				showWorkspaceRequired();
				return;
			}
			const format = await vscode.window.showQuickPick(
				sourceFormatPicks('configuration'),
				{ title: 'Формат конфигурации' }
			);
			if (!format) {
				return;
			}
			if (format.format === 'edt') {
				await runMdSparrowMutation(async () => {
					if (await createEdtProject(context)) {
						await metadataTreeProvider.refresh();
					}
				});
				return;
			}
			await runMdSparrowMutation(async () => {
				const main = metadataTreeProvider.configurationXml;
				// Есть выгрузка - её и пересоздаём; новую кладут, куда скажут: src проекта EDT выгрузкой не является
				let cfRoot: string;
				if (main && formatOfFile(main) === 'designer' && fs.existsSync(main)) {
					cfRoot = path.dirname(main);
				} else {
					const picked = await pickProjectDirectory(
						workspaceRoot,
						CONVENTIONAL_PATHS.cf,
						'Каталог новой выгрузки',
						'Куда положить выгрузку конфигурации'
					);
					if (!picked) {
						return;
					}
					cfRoot = path.resolve(workspaceRoot, picked);
				}
				const configurationXmlPath = path.join(cfRoot, 'Configuration.xml');
				let occupied = false;
				try {
					occupied = (await fs.promises.readdir(cfRoot)).length > 0;
				} catch (error) {
					if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
						logger.scope('metadata').error(`Не удалось прочитать каталог выгрузки ${cfRoot}: ${error}`);
						void vscode.window.showErrorMessage('Не удалось прочитать каталог выгрузки.');
						return;
					}
				}
				if (occupied) {
					const recreate = fs.existsSync(configurationXmlPath);
					const action = recreate ? 'Пересоздать' : 'Очистить';
					const answer = await vscode.window.showWarningMessage(
						recreate ? 'Пересоздать конфигурацию?' : 'Очистить каталог?',
						{ modal: true },
						action
					);
					if (answer !== action) {
						return;
					}
				}
				const schema = await pickSchemaFlagInitEmptyCf(configurationXmlPath);
				if (!schema) {
					return;
				}
				try {
					const runtime = await ensureMdSparrowRuntime(context);
					const res = await runMdSparrowParamsMutation(
						runtime,
						{ op: 'init-empty-cf', targetCfRoot: cfRoot, schemaVersion: schema },
						{ cwd: workspaceRoot }
					);
					if (res.exitCode !== 0) {
						const errText = (res.stderr.trim() || res.stdout.trim() || `код ${res.exitCode}`).slice(
							0,
							MD_SPARROW_CLI_ERR_PREVIEW
						);
						void vscode.window.showErrorMessage(errText);
						return;
					}
					await metadataTreeProvider.refresh();
					notifyQuiet('Пустая конфигурация создана');
				} catch (e) {
					const msg = e instanceof Error ? e.message : String(e);
					void vscode.window.showErrorMessage(msg.slice(0, MD_SPARROW_CLI_ERR_PREVIEW));
				}
			});
		}),
		registerMetadataCommand('1c-platform-tools.metadata.getProjectTree', async () => {
			const root = currentRoot();
			const cached = metadataTreeProvider.cachedTreeOf(root);
			if (cached) {
				return cached;
			}
			if (!root) {
				return undefined;
			}
			return loadProjectMetadataTree(context, root);
		}),
		registerMetadataCommand('1c-platform-tools.components.update', uiOnlyHandler(
			'Список компонентов выбирает человек галочками. Загрузка идёт при обычном использовании компонента.',
			async () => {
			const states = await readComponentStates(context);
			const picked = await vscode.window.showQuickPick(
				states.map((state) => ({
					label: state.spec.title,
					description: describeComponentState(state),
					state,
					picked: true,
				})),
				{
					title: 'Обновить внешние компоненты',
					canPickMany: true,
					placeHolder: 'Выбранное будет загружено заново сразу, даже если задан свой путь',
				}
			);
			if (!picked || picked.length === 0) {
				return;
			}

			const { updated, failed } = await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: 'Обновление внешних компонентов' },
				(progress) => updateComponents(context, picked.map((item) => item.state), progress)
			);

			if (updated.some((spec) => spec.id === 'metadataTree' || spec.id === 'jre')) {
				void metadataTreeProvider.refresh();
			}
			if (failed.length === 0) {
				notifyQuiet(`Обновлено компонентов: ${updated.length}`);
				return;
			}
			const limit = failed.find(({ reason }) => isGithubRateLimit(reason));
			if (limit) {
				await offerGithubTokenOnRateLimit(limit.reason);
				return;
			}
			let message = 'Не удалось обновить компоненты.';
			if (failed.length === 1) {
				message = `Не удалось обновить «${failed[0].state.spec.title}».`;
			} else if (updated.length > 0) {
				message = `Не удалось обновить ${failed.length} из ${picked.length} компонентов.`;
			}
			if (failed.every(({ state }) => state.version)) {
				message += failed.length === 1 ? ' Прежняя версия сохранена.' : ' Прежние версии сохранены.';
			}
			if (await vscode.window.showErrorMessage(message, 'Подробнее') === 'Подробнее') {
				logger.show();
			}
		})),
		vscode.workspace.onDidChangeConfiguration((e) => {
			const components = [
				'1c-platform-tools.components.path.metadataJar',
				'1c-platform-tools.components.autoload.metadataJar',
				'1c-platform-tools.components.path.java',
				'1c-platform-tools.components.autoload.java',
			];
			const componentsChanged = components.some((section) => e.affectsConfiguration(section));
			if (!componentsChanged && ![
				'1c-platform-tools.metadata',
				'1c-platform-tools.edt.workspace',
				'1c-platform-tools.path.out',
				'1c-platform-tools.path.onescriptTasks',
				'1c-platform-tools.test.path.onescriptTests',
			].some((section) => e.affectsConfiguration(section))) {
				return;
			}
			// Дерево перечитывается уже процессом новой сборки
			const restarted = componentsChanged ? stopMdSparrowResidents() : Promise.resolve();
			void restarted.then(() => metadataTreeProvider.refresh());
		}),
		// Дерево показывает состав текущего проекта
		onDidChangeCurrentProject(() => {
			metadataSearchProvider.closeReferences();
			const refreshing = metadataTreeProvider.refreshForCurrentProject();
			metadataFilterProvider.resetForProject();
			void vscode.window.withProgress({ location: { viewId: METADATA_TREE_VIEW_ID } }, () => refreshing);
		}),
		onDidChangeProjectLayout(() => void metadataTreeProvider.syncWithProjectLayout()),
		// Выделение подпроекта меняет раскладку родителя без события раскладки
		onDidChangeProjects(() => void metadataTreeProvider.syncWithProjectLayout()),
	];

	// Команды агента пишут в той же очереди правок, что дерево и вкладки СКД
	metadataDisposables.push(...registerDcsAgentCommands(context, runMdSparrowMutation));
	return [registerFormEditor(context, propertyPaletteProvider), ...metadataDisposables, ...paletteSource.disposables];
}

/** Собирает файл выбранного узла. */
async function compileMetadataTarget(
	artifactCommands: ArtifactCommands,
	kind: MetadataCompileKind,
	sourceUri: vscode.Uri,
	descriptor?: string
): Promise<void> {
	switch (kind) {
		case 'configuration':
			await artifactCommands.buildConfiguration(sourceUri);
			return;
		case 'extension':
			await artifactCommands.buildExtension(sourceUri);
			return;
		case 'processor':
			await artifactCommands.buildProcessor(sourceUri, descriptor);
			return;
		case 'report':
			await artifactCommands.buildReport(sourceUri, descriptor);
			return;
		default: {
			const _exhaustive: never = kind;
			return _exhaustive;
		}
	}
}
