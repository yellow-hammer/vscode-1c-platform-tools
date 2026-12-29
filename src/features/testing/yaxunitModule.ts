import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { configurationScope } from '../../shared/activeConfiguration';
import { sameOrUnder, sourceEntry, type SourceRoot } from '../../shared/projectLayout';
import { ensureMdSparrowRuntime } from '../metadata/mdSparrowBootstrap';
import { runMdSparrowParamsRead } from '../metadata/mdSparrowParams';
import { mdSparrowSchemaFlagFromConfigurationXml } from '../metadata/mdSparrowSchemaVersion';
import { extractModuleName } from './adapters/yaxunitAdapter';
import { parseBslTestModule } from './parsers/bslTestParser';
import type { YaxunitModule } from './yaxunitPeer';

/** Один модуль из исходников проекта. Параметры исполнения берутся из его метаданных. */
export interface YaxunitSelection {
	file: string;
	owner: SourceRoot;
	moduleName: string;
	methods: string[];
	text: string;
}

function relativeModulePath(owner: SourceRoot, name: string): string {
	return owner.format === 'edt'
		? path.join('src', 'CommonModules', name, 'Module.bsl')
		: path.join('CommonModules', name, 'Ext', 'Module.bsl');
}

/**
 * @param root Проект вызова.
 * @param modulePath Путь к сохранённому Module.bsl.
 * @param methods Имена зарегистрированных процедур. Без отбора запускается модуль.
 * @returns Промис, который разрешается после проверки файла и методов до открытия 1С.
 */
export async function selectYaxunitModule(root: string, modulePath: string, methods?: string[]): Promise<YaxunitSelection> {
	if (typeof modulePath !== 'string' || !modulePath.trim()) {
		throw new Error('Укажите путь к тестовому модулю YAxUnit.');
	}
	const file = path.resolve(root, modulePath);
	const scope = await configurationScope(root);
	const roots = [...scope.extensions, ...scope.testExtensions];
	if (scope.configuration?.format === 'edt') {
		roots.push(scope.configuration);
	}
	const moduleName = extractModuleName(file);
	const owners = roots.filter(r => path.relative(path.join(r.dir, relativeModulePath(r, moduleName)), file) === '');
	if (owners.length !== 1 || !sameOrUnder(file, root) || !sameOrUnder(await fs.realpath(file), await fs.realpath(root))) {
		throw new Error('Укажите Module.bsl общего модуля YAxUnit из выбранного проекта.');
	}
	const owner = owners[0];
	if (vscode.workspace.textDocuments.some(doc => doc.isDirty && doc.uri.scheme === 'file' && !path.relative(doc.uri.fsPath, file))) {
		throw new Error('Сохраните изменения тестового модуля перед запуском.');
	}
	const text = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
	const tests = parseBslTestModule(text, 'yaxunit')?.cases;
	if (!tests?.length) {
		throw new Error('В модуле не найдены тесты YAxUnit.');
	}
	if (methods !== undefined && (!Array.isArray(methods) || !methods.length
		|| methods.some(name => !tests.some(test => (test.methodName ?? test.name) === name)))) {
		throw new Error('Укажите имена зарегистрированных методов YAxUnit из выбранного модуля.');
	}
	return { owner, moduleName, methods: [...new Set(methods)].map(name => moduleName + '.' + name), file, text };
}

interface ModuleProperties {
	commonModule?: {
		server?: boolean;
		clientManagedApplication?: boolean;
		clientOrdinaryApplication?: boolean;
	};
}

function bslJson(value: unknown): string {
	return 'ЮТОбщий.ЗначениеИзJSON("' + JSON.stringify(value).replaceAll('"', '""') + '")';
}

/**
 * YAxUnit 25.12 по WebSocket принимает только модуль и имена тестов. Перед регистрацией
 * задаём настройки на уровне модуля, чтобы набор или тест могли их переопределить.
 * Вставка в строку объявления сохраняет номера строк в стеке. Файл на диске не меняется.
 *
 * @param selection Модуль и полные имена выбранных методов.
 * @param config Содержимое файла настроек YAxUnit.
 * @returns Текст модуля для передачи по WebSocket.
 */
export function sessionModuleText(selection: YaxunitSelection, config: Record<string, unknown>): string {
	const { text, methods } = selection;
	const { settings, filter } = config;
	const statements: string[] = [];
	if (settings && typeof settings === 'object' && Object.keys(settings).length) {
		statements.push(`Для Каждого Параметр1Cpt Из ${bslJson(settings)} Цикл`,
			'ЮТТесты.НастройкаИсполнения(Параметр1Cpt.Ключ, Параметр1Cpt.Значение); КонецЦикла;');
	}
	if (filter && typeof filter === 'object') {
		const { tags, suites, contexts } = filter as Record<string, unknown>;
		if ([tags, suites, contexts].some(value => value !== undefined && value !== null)) {
			const params = { filter: { tags, suites, contexts, tests: methods } };
			statements.push(`ЮТФильтрацияСлужебный.УстановитьКонтекст(${bslJson(params)});`);
		}
	}
	if (!statements.length) {
		return text;
	}
	const entry = /^[ \t]*(?:(?:Асинх|Async)\s+)?(?:Процедура|Функция|Procedure|Function)\s+ИсполняемыеСценарии\s*\(\s*\)\s*(?:Экспорт|Export)(?=\s|\/\/|$)/gim;
	const matches = [...text.matchAll(entry)];
	if (matches.length !== 1) {
		throw new Error('Не удалось применить настройки YAxUnit. Проверьте объявление ИсполняемыеСценарии() Экспорт.');
	}
	const end = matches[0].index + matches[0][0].length;
	return text.slice(0, end) + ' ' + statements.join(' ') + text.slice(end);
}

/**
 * Готовит сохранённый модуль к повтору в сеансе YAxUnit.
 *
 * @param context Контекст компонентов расширения.
 * @param selection Сохранённый модуль из дерева или запроса агента.
 * @param config Настройки YAxUnit для текущего запуска.
 * @returns Промис, который разрешается после чтения контекста исполнения через md-sparrow.
 */
export async function moduleForYaxunit(
	context: vscode.ExtensionContext, selection: YaxunitSelection, config: Record<string, unknown>
): Promise<YaxunitModule> {
	const { owner, moduleName, methods } = selection;
	const text = sessionModuleText(selection, config);
	const objectXml = owner.format === 'edt'
		? path.join(owner.dir, 'src', 'CommonModules', moduleName, moduleName + '.mdo')
		: path.join(owner.dir, 'CommonModules', moduleName + '.xml');
	const runtime = await ensureMdSparrowRuntime(context);
	const schemaVersion = await mdSparrowSchemaFlagFromConfigurationXml(sourceEntry(owner));
	const result = await runMdSparrowParamsRead(runtime, { op: 'cf-md-object-get', objectXml, schemaVersion }, { cwd: owner.dir });
	if (result.exitCode !== 0) {
		throw new Error('Не удалось прочитать свойства общего модуля ' + moduleName + '. ' + result.stderr.slice(-500));
	}
	const properties = (JSON.parse(result.stdout) as ModuleProperties).commonModule;
	if (!properties?.server && !properties?.clientManagedApplication && !properties?.clientOrdinaryApplication) {
		throw new Error('Не удалось определить контекст исполнения модуля ' + moduleName + '.');
	}
	return {
		moduleName, module: text, methods,
		server: !!properties.server,
		client: !!properties.clientManagedApplication,
		ordinaryClient: !!properties.clientOrdinaryApplication,
	};
}
