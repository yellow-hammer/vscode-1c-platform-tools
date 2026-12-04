/**
 * Реестр служебных файлов проекта 1С.
 *
 * Единый источник: какие файлы расширение создаёт из шаблонов и куда. Используется
 * командами создания и деревом (отображение наличия файла).
 */

import {
	SettingsSchema,
	baseSettingsFileName,
	BASE_AUTUMN_FILE,
} from '../../shared/envProfiles';
import { OBJLIST_REL_PATH } from '../../shared/pathDefaults';

/** Описание служебного файла */
export interface ServiceFileSpec {
	/** Стабильный идентификатор */
	id: string;
	/** Путь относительно корня проекта (например '.gitignore', 'tools/VAParams.json') */
	relPath: string;
	/** Имя шаблона в resources/templates (может содержать подкаталог, например 'tools/x.json.template'). Отсутствует, если файл генерируется из кода */
	templateName?: string;
	/** Подпись для UI */
	label: string;
	/** Пояснение для UI */
	description: string;
	/** Входит в «рекомендованный набор» (создаётся скопом) */
	recommended: boolean;
}

/** Все известные служебные файлы */
export const SERVICE_FILES: ServiceFileSpec[] = [
	{
		id: 'gitignore',
		relPath: '.gitignore',
		templateName: 'gitignore.template',
		label: '.gitignore',
		description: 'исключения для проекта 1С',
		recommended: true,
	},
	{
		id: 'gitattributes',
		relPath: '.gitattributes',
		templateName: 'gitattributes.template',
		label: '.gitattributes',
		description: 'текст/бинарь для файлов 1С',
		recommended: true,
	},
	{
		id: 'objlist',
		relPath: OBJLIST_REL_PATH,
		label: 'objlist.txt',
		description: 'список путей для частичной загрузки конфигурации и расширений',
		recommended: false,
	},
	{
		id: 'launchProfile',
		relPath: BASE_AUTUMN_FILE,
		label: 'Осн. профиль запуска',
		description: 'настройки vanessa-runner: autumn-properties.json (3.x) или env.json (2.x)',
		recommended: true,
	},
	{
		id: 'environment',
		relPath: '.env',
		label: 'Осн. настройка окружения',
		description: 'переменные настроек окружения, файл .env',
		recommended: false,
	},
	{
		id: 'vrunner',
		relPath: 'tools/vrunner.json',
		label: 'Прогон тестов',
		description: 'tools/vrunner.json — настройки прогона тестов в CI (BDD, дымовые)',
		recommended: false,
	},
	{
		id: 'vrunnerInit',
		relPath: 'tools/vrunner.init.json',
		label: 'Инициализация данных',
		description: 'tools/vrunner.init.json — настройки шага инициализации данных в CI',
		recommended: false,
	},
	{
		id: 'vaParams',
		relPath: 'tools/VAParams.json',
		templateName: 'tools/VAParams.json.template',
		label: 'Прогон тестов',
		description: 'tools/VAParams.json — параметры Vanessa Automation для прогона тестов',
		recommended: false,
	},
	{
		id: 'vaParamsInit',
		relPath: 'tools/VAParams.init.json',
		templateName: 'tools/VAParams.init.json.template',
		label: 'Инициализация данных',
		description: 'tools/VAParams.init.json — параметры Vanessa Automation для инициализации данных',
		recommended: false,
	},
	{
		id: 'xunit',
		relPath: 'tools/xUnitParams.json',
		templateName: 'tools/xUnitParams.json.template',
		label: 'Прогон тестов',
		description: 'tools/xUnitParams.json — параметры дымовых тестов xUnit',
		recommended: false,
	},
	{
		id: 'yaxunit',
		relPath: 'tools/yaxunit.json',
		templateName: 'tools/yaxunit.json.template',
		label: 'Прогон тестов',
		description: 'tools/yaxunit.json — конфигурация YAxUnit',
		recommended: false,
	},
	{
		id: 'syntaxExcludes',
		relPath: 'tools/syntax-check-excludes.txt',
		templateName: 'tools/syntax-check-excludes.txt.template',
		label: 'Исключения',
		description: 'tools/syntax-check-excludes.txt — исключения синтаксического контроля',
		recommended: false,
	},
	{
		id: 'bsl',
		relPath: '.bsl-language-server.json',
		templateName: 'bsl-language-server.json.template',
		label: '.bsl-language-server.json',
		description: 'настройки BSL Language Server',
		recommended: true,
	},
	{
		id: 'hooks',
		relPath: '.1cpt/hooks.json',
		label: '1cpt: hooks',
		description: '.1cpt/hooks.json — хуки pre/post/onError на команды расширения',
		recommended: false,
	},
	{
		id: 'pipelines',
		relPath: '.1cpt/pipelines.json',
		label: '1cpt: pipelines',
		description: '.1cpt/pipelines.json — графы шагов: команды, оболочка, паузы',
		recommended: false,
	},
	// tools/README.md создаётся командой «Инициализировать структуру проекта»
	// (см. PROJECT_STRUCTURE), здесь не дублируется.
];

/**
 * Возвращает описание служебного файла по id
 *
 * @param id - Идентификатор файла
 * @returns Описание или undefined
 */
export function getServiceFileSpec(id: string): ServiceFileSpec | undefined {
	return SERVICE_FILES.find((spec) => spec.id === id);
}

/** Служебные файлы проекта OneScript. */
const ONESCRIPT_SERVICE_IDS = new Set(['gitignore', 'gitattributes', 'bsl', 'launchProfile', 'environment', 'hooks', 'pipelines']);

/** Базовый набор служебных файлов проекта OneScript. */
const ONESCRIPT_RECOMMENDED_IDS = new Set(['gitignore', 'gitattributes', 'bsl']);

/**
 * Список служебных файлов для вида проекта.
 *
 * @param oneScript - Проект OneScript
 */
export function serviceFilesFor(oneScript: boolean): ServiceFileSpec[] {
	if (!oneScript) {
		return SERVICE_FILES;
	}
	return SERVICE_FILES.filter((spec) => ONESCRIPT_SERVICE_IDS.has(spec.id)).map((spec) => ({
		...spec,
		recommended: ONESCRIPT_RECOMMENDED_IDS.has(spec.id),
	}));
}

/**
 * Спецификация «Профиля запуска» под схему установленного vanessa-runner.
 *
 * Пункт один; файл — по схеме (3.x / 2.x). В реестре по умолчанию 3.x.
 *
 * @param schema - Схема настроек по версии vrunner
 * @returns Спецификация с фактическим файлом
 */
export function resolveLaunchProfileSpec(schema: SettingsSchema, oneScript = false): ServiceFileSpec {
	if (oneScript) {
		return {
			id: 'launchProfile',
			relPath: BASE_AUTUMN_FILE,
			label: 'Осн. профиль запуска',
			description: 'autumn-properties.json — настройки приложения на Осени',
			recommended: false,
		};
	}
	const fileName = baseSettingsFileName(schema);
	return {
		id: 'launchProfile',
		relPath: fileName,
		label: 'Осн. профиль запуска',
		description: schema === 'v3' ? 'настройки vanessa-runner 3' : 'настройки vanessa-runner 2',
		recommended: true,
	};
}

/** Подпись файла в панели и в строке состояния. */
export function serviceFileLabel(relPath: string): string {
	const name = relPath.split('/').pop() ?? relPath;
	if (name === 'pipelines.json') {
		return '1cpt: пайплайны';
	}
	const role = parameterRole(name);
	if (role === 'run') {
		return 'Прогон тестов';
	}
	if (role === 'init') {
		return 'Инициализация данных';
	}
	if (name === 'syntax-check-excludes.txt' || name === 'syntax-check-exception-file.txt') {
		return 'Исключения';
	}
	const spec = SERVICE_FILES.find((item) => (item.relPath.split('/').pop() ?? item.relPath) === name);
	if (spec) {
		return spec.label;
	}
	const id = /^(?:vrunner|VAParams|xUnitParams|yaxunit)\.([A-Za-z0-9_.-]+)\.json$/i.exec(name)?.[1];
	return id ?? name.replace(/\.json$/i, '');
}

/** Общая роль файла параметров. Своё имя варианта сюда не попадает. */
function parameterRole(name: string): 'run' | 'init' | undefined {
	if (/^(?:vrunner|VAParams|xUnitParams|yaxunit)\.init\.json$/i.test(name)) {
		return 'init';
	}
	if (name.toLowerCase() === 'vrunner.json' || /^(?:VAParams|xUnitParams|yaxunit)(?:\.ci)?\.json$/i.test(name)) {
		return 'run';
	}
	return undefined;
}
