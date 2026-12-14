/**
 * Мост между проектом 1С:EDT и командами vanessa-runner.
 *
 * Раннер работает с выгрузкой конфигуратора, а проект EDT переводит в неё сама
 * EDT. Поэтому команда над исходниками EDT идёт в три шага: `1cedtcli export`
 * проекта в промежуточный каталог, сама команда раннера над этим каталогом и,
 * если команда писала исходники, `1cedtcli import` результата обратно в проект.
 * Версия раннера при этом не важна: он видит только выгрузку конфигуратора.
 *
 * @module edtSourceBridge
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import {
	isTestPath,
	sameOrUnder,
	type ExternalKind,
	type ExternalRoot,
	type ProjectLayout,
	type SourceFormat,
} from '../../shared/projectLayout';
import type { VRunnerIntent } from '../../shared/vrunnerCli/intents';

/** Насколько глубоко искать файлы описаний: внешняя обработка EDT лежит в src/ExternalDataProcessors/<Имя>. */
const FORMAT_PROBE_DEPTH = 4;

/** Промежуточный каталог выгрузок проектов EDT внутри каталога сборки. */
export const EDT_STAGING_DIR = 'edt-export';

/** Промежуточный каталог того, что импортируется в проекты EDT: выгрузка проекта с подменёнными объектами. */
export const EDT_IMPORT_DIR = 'edt-import';

/** Имя промежуточного каталога для исходников, лежащих прямо в рабочей области: у неё самой имени нет. */
const WORKSPACE_STAGING_NAME = 'workspace';

/** Интенты, читающие исходники: проект выгружается перед командой. */
const READ_SOURCE_INTENTS: ReadonlySet<VRunnerIntent['kind']> = new Set([
	'infobase.init',
	'cf.loadFromSrc',
	'cf.build',
	'cfe.loadFromSrc',
	'cfe.buildCfe',
]);

/** Интенты, пишущие исходники: результат импортируется в проект после команды. */
const WRITE_SOURCE_INTENTS: ReadonlySet<VRunnerIntent['kind']> = new Set([
	'cf.dumpIbToSrc',
	'cfe.dumpIbToSrc',
	'cf.decompileFile',
	'cfe.decompileCfeFile',
]);

/** Каталоги внешних объектов в проекте EDT. */
const EXTERNAL_DIRECTORIES = ['ExternalDataProcessors', 'ExternalReports'] as const;

/** Проект внешнего объекта EDT. */
export interface EdtExternalProject {
	/** Имя объекта: так же назван проект и его каталог. */
	name: string;
	/** Каталог проекта относительно рабочей области. */
	projectDir: string;
}

/** Выгрузка проекта EDT в формат конфигуратора перед командой. */
export interface EdtProjectExport {
	/** Каталог проекта относительно рабочей области. */
	projectDir: string;
	/** Каталог выгрузки относительно рабочей области. */
	target: string;
	/** Имя внешнего объекта: его выгрузка перекладывается в раскладку раннера. */
	externalName?: string;
	/** Каталог базового проекта относительно рабочей области: он подключается первым. */
	baseProjectDir?: string;
}

/**
 * Объекты выгрузки конфигуратора из каталога, где лежат и проекты EDT: раннер
 * получает промежуточный каталог целиком, поэтому они копируются туда как есть.
 */
export interface EdtDesignerCopy {
	/** Каталог исходников команды относительно рабочей области. */
	designerSource: string;
	/** Промежуточный каталог относительно рабочей области. */
	target: string;
}

/** Очистка промежуточного каталога перед командой: прошлый результат иначе ушёл бы в проект. */
export interface EdtStagingClear {
	/** Каталог относительно рабочей области. */
	clear: string;
}

/** Шаг перед командой раннера. */
export type EdtExportStep = EdtProjectExport | EdtDesignerCopy | EdtStagingClear;

/** Импорт результата команды обратно в проект EDT. */
export interface EdtImportStep {
	/** Каталог с выгрузкой относительно рабочей области. */
	source: string;
	/** Каталог проекта относительно рабочей области; у внешних объектов каталог, где заводятся новые проекты. */
	projectDir: string;
	/** Расширение импортируется с именем базового проекта. */
	needsBase: boolean;
	/**
	 * Каталог с выгрузками внешних объектов, по каталогу на объект.
	 * Объект возвращается в свой проект, а объект без проекта получает новый.
	 * Импорт идёт без базового проекта: с ним EDT требует базовый проект,
	 * импортированный в ту же рабочую область из выгрузки, а без него кладёт те же
	 * файлы. Базовый проект вписывается в манифест после импорта.
	 */
	external: boolean;
	/** Имя внешнего объекта, который обновляется в выбранном проекте. */
	externalObject?: { name: string; kind: ExternalKind };
	/** Каталог базового проекта относительно рабочей области. */
	baseProjectDir?: string;
}

/** Строка манифеста проекта EDT с именем базового проекта. */
const BASE_PROJECT_LINE = 'Base-Project: ';

/** Манифест проекта EDT относительно его каталога. */
const PROJECT_MANIFEST = path.join('DT-INF', 'PROJECT.PMF');

/**
 * Имя базового проекта из манифеста `DT-INF/PROJECT.PMF`.
 *
 * @returns Имя либо undefined, когда базового проекта в манифесте нет
 */
export function baseProjectOfManifest(manifest: string): string | undefined {
	const line = manifest.split(/\r?\n/).find((candidate) => candidate.startsWith(BASE_PROJECT_LINE));
	const name = line?.slice(BASE_PROJECT_LINE.length).trim();
	return name ? name : undefined;
}

/** Где искать базовый проект. */
export interface EdtBaseLookup {
	/** Абсолютные каталоги проектов конфигураций EDT рабочей области. */
	configurations: readonly string[];
	/** Имя проекта по его каталогу: под ним проект знает рабочая область EDT. */
	projectName: (projectDir: string) => string;
	/** Абсолютный каталог проекта активной конфигурации: базовый, когда другого не нашлось. */
	active?: string;
}

/**
 * Базовый проект расширения или проекта внешних объектов EDT.
 *
 * Указанную в манифесте базу нельзя подменять активной конфигурацией.
 * Без Base-Project ищем по имени проекта, затем берём активную конфигурацию.
 *
 * @param projectDir - Абсолютный каталог проекта
 * @returns Абсолютный каталог базового проекта либо undefined
 */
export function edtBaseProjectOf(projectDir: string, lookup: EdtBaseLookup): string | undefined {
	if (lookup.configurations.some((dir) => samePath(dir, projectDir))) {
		return undefined;
	}
	const named = baseProjectOfManifest(readText(path.join(projectDir, PROJECT_MANIFEST)));
	if (named !== undefined) {
		const bases = lookup.configurations.filter((dir) => lookup.projectName(dir) === named);
		return bases.length === 1 ? bases[0] : undefined;
	}
	const project = lookup.projectName(projectDir);
	const matches = lookup.configurations.filter((dir) =>
		project.startsWith(`${lookup.projectName(dir)}.`) || path.basename(projectDir).startsWith(`${path.basename(dir)}.`)
	);
	return matches.length > 1 ? undefined : matches[0] ?? lookup.active;
}

function readText(file: string): string {
	try {
		return fs.readFileSync(file, 'utf8');
	} catch {
		return '';
	}
}

/**
 * Манифест проекта внешнего объекта с базовым проектом.
 *
 * EDT пишет базовый проект первой строкой; манифест без него получает её сверху,
 * манифест с ним остаётся как есть.
 *
 * @param manifest - Содержимое `DT-INF/PROJECT.PMF`
 * @param baseProject - Имя базового проекта
 */
export function withBaseProject(manifest: string, baseProject: string): string {
	if (manifest.split(/\r?\n/).some((line) => line.startsWith(BASE_PROJECT_LINE))) {
		return manifest;
	}
	const eol = manifest.includes('\r\n') ? '\r\n' : '\n';
	return `${BASE_PROJECT_LINE}${baseProject}${eol}${manifest}`;
}

/** Команда над проектом EDT: что выгрузить, с чем запустить раннер и что импортировать. */
export interface EdtBridgePlan {
	intent: VRunnerIntent;
	exports: EdtExportStep[];
	imports: EdtImportStep[];
}

/** Что известно о рабочей области при планировании. */
export interface EdtBridgeLayout {
	/** Каталог сборки относительно рабочей области. */
	buildDir: string;
	/** Проекты внешних объектов в каталоге исходников команды; нужны сборке обработок. */
	externalProjects?: EdtExternalProject[];
}

/**
 * Путь исходников, с которыми идёт команда.
 *
 * @param intent - Что собирались запустить
 * @returns Путь или пустая строка, если команда работает не с исходниками
 */
export function intentSourcePath(intent: VRunnerIntent): string {
	if (intent.kind === 'epf.decompile' && intent.externalTarget) {
		return intent.externalTarget.directory;
	}
	if ('src' in intent && typeof intent.src === 'string') {
		return intent.src;
	}
	return 'out' in intent && typeof intent.out === 'string' ? intent.out : '';
}

/**
 * Формат исходников в каталоге по файлам описаний.
 *
 * Тестовые обработки живут отдельно от конфигурации и в свой формат не обязаны
 * с ней совпадать: раннер раскладывает их выгрузкой конфигуратора и при
 * конфигурации в EDT.
 *
 * @param directory - Абсолютный путь к каталогу исходников
 * @returns Формат или undefined, если каталога нет или описаний в нём не нашлось
 */
export function sourceFormatOfDirectory(directory: string): SourceFormat | undefined {
	if (!fs.existsSync(directory)) {
		return undefined;
	}
	const queue: { dir: string; depth: number }[] = [{ dir: directory, depth: 0 }];
	let sawXml = false;
	while (queue.length > 0) {
		const { dir, depth } = queue.shift()!;
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (entry.isFile() && entry.name.endsWith('.mdo')) {
				return 'edt';
			}
			if (entry.isFile() && entry.name.endsWith('.xml')) {
				sawXml = true;
			}
			if (entry.isDirectory() && depth < FORMAT_PROBE_DEPTH) {
				queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
			}
		}
	}
	return sawXml ? 'designer' : undefined;
}

/** Один ли это каталог: пути приходят относительными и с разными разделителями. */
export function samePath(left: string, right: string | undefined): boolean {
	if (!left || !right) {
		return false;
	}
	return normalizePath(left) === normalizePath(right);
}

function normalizePath(value: string): string {
	return value.split('\\').join('/').replace(/[/]+$/, '').toLowerCase();
}

/** Путь в записи раннера: прямые разделители, без хвостового. */
function runnerPath(...parts: string[]): string {
	return path.posix.join(...parts.map((part) => part.split('\\').join('/'))).replace(/[/]+$/, '');
}

/**
 * Промежуточный каталог для исходников команды: по имени их каталога.
 *
 * Внешние объекты EDT лежат прямо в рабочей области, у которой имени нет; они
 * получают своё, чтобы не ложиться вперемешку с выгрузками проектов.
 *
 * @param buildDir - Каталог сборки относительно рабочей области
 * @param sourceDir - Каталог исходников относительно рабочей области
 */
export function edtStagingTarget(buildDir: string, sourceDir: string): string {
	// Пути раннера приходят и с обратными слэшами, а на Linux это не разделитель
	const name = path.posix.basename(sourceDir.replace(/\\/g, '/'));
	return runnerPath(buildDir, EDT_STAGING_DIR, name && name !== '.' ? name : WORKSPACE_STAGING_NAME);
}

/**
 * Проект EDT, в котором лежит внешний объект с таким именем.
 *
 * @param layout - Раскладка рабочей области
 * @param name - Имя объекта
 * @param kind - Вид объекта
 * @returns Проект объекта, если он найден
 * @throws {Error} Если объект найден в нескольких проектах
 */
export function edtProjectOfExternal(layout: ProjectLayout, name: string, kind?: ExternalKind): ExternalRoot | undefined {
	const matches = [...layout.processors, ...layout.reports, ...layout.testProcessors].filter(
		(root) => root.format === 'edt' && root.name.toLowerCase() === name.toLowerCase() && (kind === undefined || root.kind === kind)
	);
	if (matches.length > 1) {
		throw new Error(`Объект «${name}» найден в нескольких проектах EDT. Разберите его отдельно.`);
	}
	return matches[0];
}

/**
 * Внешние объекты выгрузки конфигуратора внутри каталога исходников команды.
 *
 * Каталог под каталогом тестов собирает тестовые объекты, остальные каталоги
 * объекты решения: у рабочей области как каталога тестовые объекты остаются в своём.
 *
 * @param layout - Раскладка рабочей области
 * @param workspaceRoot - Корень рабочей области
 * @param directory - Каталог относительно рабочей области либо абсолютный
 */
export function designerExternalsUnder(layout: ProjectLayout, workspaceRoot: string, directory: string): ExternalRoot[] {
	const absolute = path.resolve(workspaceRoot, directory);
	const candidates = isTestPath(workspaceRoot, absolute)
		? layout.testProcessors
		: [...layout.processors, ...layout.reports];
	return candidates.filter((root) => root.format === 'designer' && sameOrUnder(root.dir, absolute));
}

/**
 * Проекты внешних объектов EDT, которых касается путь команды.
 *
 * Путь бывает каталогом объекта внутри проекта (`<проект>/src/ExternalDataProcessors/<Имя>`),
 * самим проектом или каталогом с несколькими проектами.
 *
 * @param workspaceRoot - Корень рабочей области
 * @param sourceDir - Путь из команды относительно рабочей области
 */
export function edtExternalProjectsOf(workspaceRoot: string, sourceDir: string): EdtExternalProject[] {
	const absolute = path.resolve(workspaceRoot, sourceDir);
	const relative = (dir: string) => runnerPath(path.relative(workspaceRoot, dir));
	const own = externalProjectOf(absolute);
	if (own) {
		return own.names.map((name) => ({ name, projectDir: relative(own.projectDir) }));
	}
	const found: EdtExternalProject[] = [];
	let entries: fs.Dirent[] = [];
	try {
		entries = fs.readdirSync(absolute, { withFileTypes: true });
	} catch {
		return found;
	}
	for (const entry of entries) {
		if (!entry.isDirectory()) {
			continue;
		}
		const project = externalProjectOf(path.join(absolute, entry.name));
		if (project) {
			found.push(...project.names.map((name) => ({ name, projectDir: relative(project.projectDir) })));
		}
	}
	return found;
}

/** Проект внешнего объекта, которому принадлежит каталог: сам проект или каталог объекта в нём. */
function externalProjectOf(directory: string): { names: string[]; projectDir: string } | undefined {
	for (const candidate of [directory, path.resolve(directory, '..', '..', '..')]) {
		if (!fs.existsSync(path.join(candidate, '.project'))) {
			continue;
		}
		const names: string[] = [];
		for (const kind of EXTERNAL_DIRECTORIES) {
			const objects = path.join(candidate, 'src', kind);
			try {
				names.push(
					...fs.readdirSync(objects, { withFileTypes: true })
						.filter((entry) => entry.isDirectory() && fs.existsSync(path.join(objects, entry.name, `${entry.name}.mdo`)))
						.map((entry) => entry.name)
				);
			} catch {
				continue;
			}
		}
		if (names.length === 0) {
			continue;
		}
		// Каталог самого объекта: остальные объекты проекта команде не нужны
		const object = path.basename(directory);
		return candidate === directory || !names.includes(object)
			? { names, projectDir: candidate }
			: { names: [object], projectDir: candidate };
	}
	return undefined;
}

/**
 * План команды над проектом EDT.
 *
 * @param intent - Что собирались запустить
 * @param source - Формат и каталог исходников, с которыми работает команда
 * @param layout - Каталог сборки и найденные проекты внешних объектов
 * @returns План либо undefined, когда команда идёт к раннеру как есть
 */
export function planEdtBridge(
	intent: VRunnerIntent,
	source: { format?: SourceFormat; dir?: string } | undefined,
	layout: EdtBridgeLayout
): EdtBridgePlan | undefined {
	if (source?.format !== 'edt') {
		return undefined;
	}
	// Инкремент vanessa-runner 3 считается по файлам проекта. Выгрузка в XML
	// подменила бы каталог, и в базу ушёл бы весь проект.
	if (intent.kind === 'cf.loadFromSrc' && intent.increment) {
		return undefined;
	}
	const sourceDir = source.dir ?? intentSourcePath(intent);
	if (!sourceDir) {
		return undefined;
	}
	const target = edtStagingTarget(layout.buildDir, sourceDir);

	if (READ_SOURCE_INTENTS.has(intent.kind) && 'src' in intent && typeof intent.src === 'string') {
		return {
			intent: { ...intent, src: target },
			exports: [{ projectDir: runnerPath(sourceDir), target }],
			imports: [],
		};
	}
	if (WRITE_SOURCE_INTENTS.has(intent.kind) && 'out' in intent) {
		return {
			intent: { ...intent, out: target },
			exports: [{ clear: target }],
			imports: [{ source: target, projectDir: runnerPath(sourceDir), needsBase: intent.kind.startsWith('cfe.'), external: false }],
		};
	}
	if (intent.kind === 'epf.build') {
		const projects = (layout.externalProjects ?? []).filter((project) =>
			intent.externalObject === undefined || project.name === intent.externalObject
		);
		if (projects.length === 0) {
			return undefined;
		}
		// Рядом с проектами EDT бывают объекты выгрузки конфигуратора: раннер собирает промежуточный каталог целиком
		return {
			intent: { ...intent, src: target },
			exports: [
				...(intent.externalObject ? [{ clear: target }] : [{ designerSource: runnerPath(sourceDir), target }]),
				...projects.map((project) => ({
					projectDir: project.projectDir,
					target: runnerPath(target, project.name),
					externalName: project.name,
				})),
			],
			imports: [],
		};
	}
	if (intent.kind === 'epf.decompile') {
		const output = intent.externalTarget ? intent.out : target;
		return {
			intent: { ...intent, out: output },
			exports: [{ clear: output }],
			imports: [{
				source: output, projectDir: runnerPath(sourceDir), needsBase: false, external: true,
				...(intent.externalTarget ? {
					externalObject: { name: intent.externalTarget.name, kind: intent.externalTarget.kind },
				} : {}),
			}],
		};
	}
	return undefined;
}
