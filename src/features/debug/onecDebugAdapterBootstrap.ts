/**
 * Загрузка onec-debug-adapter (DAP) с GitHub Releases в рантайме — тем же механизмом, что и md-sparrow
 * (см. {@link githubReleaseLoader}).
 *
 * Релиз адаптера содержит самостоятельные (self-contained) сборки под платформы: в них входит рантайм
 * .NET, поэтому запускается нативный исполняемый файл и системный .NET не нужен. Для платформ без такой
 * сборки есть универсальный архив, который запускается через `dotnet`.
 * @module onecDebugAdapterBootstrap
 */

import * as vscode from 'vscode';
import * as fssync from 'node:fs';
import * as path from 'node:path';
import { globSync } from 'glob';
import { logger } from '../../shared/logger';
import { projectConfiguration } from '../../shared/projectConfiguration';
import { currentRoot } from '../../shared/workspaceProjects';
import { isWorkspaceTrusted } from '../../shared/workspaceTrust';
import {
	type ReleaseComponentSpec,
	cachedReleaseComponent,
	cachedReleaseTag,
	checkReleaseUpdateInBackground,
	clearReleaseCache,
	ensureReleaseComponent,
	installBaseDir,
	resolveGithubToken,
} from '../../shared/githubReleaseLoader';

const log = logger.scope('dap');

/** Управляемая сборка адаптера: запускается через `dotnet`, есть в любом варианте поставки. */
export const ONEC_DEBUG_ADAPTER_DLL = 'OnecDebugAdapter.dll';

/**
 * Универсальный архив релиза: без рантайма внутри, нужен установленный .NET. В имени после названия
 * идёт сразу тег, этим он и отличается от архивов самостоятельных сборок.
 */
const PORTABLE_ASSET_REGEX = /^onec-debug-adapter-v\d[\w.+-]*\.zip$/i;

/**
 * Имя нативного исполняемого файла адаптера в самостоятельной сборке.
 */
export function adapterHostName(platform: NodeJS.Platform = process.platform): string {
	return platform === 'win32' ? 'OnecDebugAdapter.exe' : 'OnecDebugAdapter';
}

/**
 * RID .NET, под который в релизе есть самостоятельная сборка; undefined — для системы её не публикуют
 * и адаптер запускается через `dotnet`.
 *
 * Windows on ARM берёт сборку win-x64: она работает через встроенную эмуляцию x64.
 */
export function adapterRid(
	platform: NodeJS.Platform = process.platform,
	arch: string = process.arch
): string | undefined {
	if (platform === 'win32') {
		return arch === 'x64' || arch === 'arm64' ? 'win-x64' : undefined;
	}
	if (platform === 'darwin') {
		return arch === 'arm64' ? 'osx-arm64' : arch === 'x64' ? 'osx-x64' : undefined;
	}
	if (platform === 'linux') {
		return arch === 'x64' ? 'linux-x64' : undefined;
	}
	return undefined;
}

/**
 * @param rid Идентификатор самостоятельной сборки или undefined для остальных платформ
 * @returns Шаблон имени архива для этой платформы
 */
export function adapterAssetRegex(rid: string | undefined): RegExp {
	return rid ? new RegExp(`^onec-debug-adapter-${rid}-.*\\.zip$`, 'i') : PORTABLE_ASSET_REGEX;
}

function onecDebugAdapterSpec(): ReleaseComponentSpec {
	return {
		repoSlug: 'yellow-hammer/onec-debug-adapter',
		cacheSubdir: 'onec-debug-adapter',
		stampName: '.dap-info.json',
		assetRegex: adapterAssetRegex(adapterRid()),
		label: 'onec-debug-adapter',
		extract: true,
		isCacheValid: (assetPath) => adapterCacheMatchesPlatform(assetPath),
	};
}

/** Как запускать адаптер: готовая команда с аргументами. */
export interface OnecDebugAdapterRuntime {
	/** Исполняемый файл: нативный хост адаптера или `dotnet`. */
	command: string;
	/** Аргументы запуска: для `dotnet` — путь к OnecDebugAdapter.dll, иначе пусто. */
	args: string[];
	/** Тег релиза (если скачан с GitHub) */
	releaseTag?: string;
}

function findUnder(root: string, name: string): string | undefined {
	const hits = globSync(`**/${name}`, { cwd: root, absolute: true, nocase: process.platform === 'win32' });
	for (const hit of hits) {
		try {
			if (fssync.statSync(hit).isFile()) {
				return hit;
			}
		} catch {
			// файл исчез между поиском и проверкой: смотрим следующий
		}
	}
	return undefined;
}

/**
 * Проставляет право на выполнение: архивы, собранные не на этой системе, могут прийти без него.
 */
export function ensureExecutable(file: string, platform: NodeJS.Platform = process.platform): void {
	if (platform === 'win32') {
		return;
	}
	try {
		const mode = fssync.statSync(file).mode;
		fssync.chmodSync(file, mode | 0o111);
	} catch (e) {
		log.warn(`не удалось сделать файл адаптера исполняемым: ${e instanceof Error ? e.message : String(e)}`);
	}
}

/**
 * Есть ли рядом со сборкой рантайм .NET. Нативный хост лежит и в обычной сборке, но там он
 * собран под систему сборщика и требует установленного .NET, поэтому смотрим на состав:
 * includedFrameworks в runtimeconfig.json бывает только у самостоятельной сборки.
 */
/**
 * Распакованный релиз собран под эту ОС: чужие native-библиотеки рантайма .NET
 * (linux zip на Windows и наоборот) означают, что кэш нужно скачать заново.
 */
export function adapterCacheMatchesPlatform(
	root: string,
	platform: NodeJS.Platform = process.platform
): boolean {
	const dll = findUnder(root, ONEC_DEBUG_ADAPTER_DLL);
	if (!dll) {
		return false;
	}
	const dir = path.dirname(dll);
	const hasSo = fssync.existsSync(path.join(dir, 'libhostpolicy.so'));
	const hasDylib = fssync.existsSync(path.join(dir, 'libhostpolicy.dylib'));
	const hasDll = fssync.existsSync(path.join(dir, 'hostpolicy.dll'));
	if (platform === 'win32') {
		return !hasSo && !hasDylib;
	}
	if (platform === 'linux') {
		return !hasDll && !hasDylib;
	}
	if (platform === 'darwin') {
		return !hasDll && !hasSo;
	}
	return true;
}

function isSelfContained(dir: string): boolean {
	try {
		const raw = fssync.readFileSync(path.join(dir, 'OnecDebugAdapter.runtimeconfig.json'), 'utf8');
		const config = JSON.parse(raw) as { runtimeOptions?: { includedFrameworks?: unknown[] } };
		return (config.runtimeOptions?.includedFrameworks?.length ?? 0) > 0;
	} catch {
		return false;
	}
}

/**
 * Команда запуска адаптера из распакованного релиза: нативный хост самостоятельной сборки,
 * иначе `dotnet` с управляемой сборкой.
 *
 * @param root каталог распаковки релиза
 */
export function resolveAdapterRuntime(root: string): OnecDebugAdapterRuntime | undefined {
	const dll = findUnder(root, ONEC_DEBUG_ADAPTER_DLL);
	if (!dll) {
		return undefined;
	}
	const dir = path.dirname(dll);
	const host = path.join(dir, adapterHostName());
	if (isSelfContained(dir) && fssync.existsSync(host)) {
		ensureExecutable(host);
		return { command: host, args: [] };
	}
	return { command: 'dotnet', args: [dll] };
}

/**
 * Команда запуска для пути из настройки components.path.adapter: управляемая сборка идёт через `dotnet`,
 * остальное считается нативным хостом.
 */
export function runtimeFromFile(file: string): OnecDebugAdapterRuntime {
	if (file.toLowerCase().endsWith('.dll')) {
		return { command: 'dotnet', args: [file] };
	}
	ensureExecutable(file);
	return { command: file, args: [] };
}

/**
 * Гарантирует наличие onec-debug-adapter согласно настройкам проекта.
 *
 * @param context - Контекст расширения
 * @param root - Корень проекта, для которого читаются настройки компонентов
 * @throws Error если автозагрузка выключена и не задан components.path.adapter, либо адаптер не найден.
 */
export async function ensureOnecDebugAdapter(
	context: vscode.ExtensionContext,
	root: string | undefined = currentRoot()
): Promise<OnecDebugAdapterRuntime> {
	const cfg = projectConfiguration(root);
	const override = cfg.get<string>('components.path.adapter', '').trim();
	if (override) {
		if (override.includes('${')) {
			throw new Error(
				`components.path.adapter: укажите полный путь к ${adapterHostName()} или ${ONEC_DEBUG_ADAPTER_DLL}.`
			);
		}
		if (!fssync.existsSync(override)) {
			throw new Error(`components.path.adapter не найден: ${override}.`);
		}
		const runtime = runtimeFromFile(override);
		log.info(`адаптер готов: ${describeRuntime(runtime)} (локальный файл)`);
		return runtime;
	}
	const spec = onecDebugAdapterSpec();
	if (!cfg.get<boolean>('components.autoload.adapter', true)) {
		const cached = await cachedReleaseComponent(installBaseDir(context), spec);
		const cachedRuntime = cached ? resolveAdapterRuntime(cached.assetPath) : undefined;
		if (cachedRuntime) {
			log.info(`адаптер готов: ${describeRuntime(cachedRuntime)} (${cached?.tag}, автозагрузка выключена)`);
			return { ...cachedRuntime, releaseTag: cached?.tag };
		}
		throw new Error('Укажите components.path.adapter или включите components.autoload.adapter.');
	}

	const ensured = await ensureReleaseComponent(installBaseDir(context), spec, resolveGithubToken());
	const runtime = resolveAdapterRuntime(ensured.assetPath);
	if (!runtime) {
		throw new Error(
			`В релизе onec-debug-adapter ${ensured.tag} не найден ни ${adapterHostName()}, ни ${ONEC_DEBUG_ADAPTER_DLL}.`
		);
	}
	if (runtime.command === 'dotnet') {
		log.warn('в релизе нет сборки под эту систему, адаптер запускается через установленный .NET');
	}
	log.info(`адаптер готов: ${describeRuntime(runtime)} (${ensured.tag})`);
	return { ...runtime, releaseTag: ensured.tag };
}

/** Строка для лога: что именно будет запущено. */
export function describeRuntime(runtime: OnecDebugAdapterRuntime): string {
	return [runtime.command, ...runtime.args].join(' ');
}

/**
 * Фоновая проверка нового релиза адаптера: найденная версия загружается сразу.
 *
 * @param context - Контекст расширения
 * @param root - Корень проекта, для которого читаются настройки компонентов
 */
export function checkOnecDebugAdapterUpdateInBackground(
	context: vscode.ExtensionContext,
	root: string | undefined = currentRoot()
): void {
	// Компоненты не качаются в недоверенной папке: дальше их запускает dotnet
	if (!isWorkspaceTrusted()) {
		return;
	}
	const cfg = projectConfiguration(root);
	if (cfg.get<string>('components.path.adapter', '').trim()) {
		return;
	}
	if (!cfg.get<boolean>('components.autoload.adapter', true)) {
		return;
	}
	checkReleaseUpdateInBackground(installBaseDir(context), onecDebugAdapterSpec(), resolveGithubToken(), () => {
		// Без загрузки отметка о проверке остаётся снятой, и новая версия находится заново на каждом запуске
		void downloadOnecDebugAdapter(context).catch((error: unknown) => {
			log.warn(`не удалось загрузить новую версию адаптера: ${error instanceof Error ? error.message : String(error)}`);
		});
	});
}

/**
 * Загружает адаптер отладки, не глядя на `components.path.adapter` и автозагрузку.
 *
 * @param context - Контекст расширения
 * @returns Путь к загруженному каталогу релиза
 */
export async function downloadOnecDebugAdapter(context: vscode.ExtensionContext): Promise<string> {
	const ensured = await ensureReleaseComponent(installBaseDir(context), onecDebugAdapterSpec(), resolveGithubToken());
	return ensured.assetPath;
}

/** Тег релиза адаптера в кэше; undefined — не загружен. */
export async function cachedOnecDebugAdapterTag(context: vscode.ExtensionContext): Promise<string | undefined> {
	return cachedReleaseTag(installBaseDir(context), onecDebugAdapterSpec());
}

/** Путь адаптера в кэше; undefined — не загружен. */
export async function cachedOnecDebugAdapterPath(context: vscode.ExtensionContext): Promise<string | undefined> {
	return (await cachedReleaseComponent(installBaseDir(context), onecDebugAdapterSpec()))?.assetPath;
}

/** Сброс кэша адаптера — следующий запуск отладки скачает заново. */
export async function clearOnecDebugAdapterCache(context: vscode.ExtensionContext): Promise<void> {
	await clearReleaseCache(installBaseDir(context), onecDebugAdapterSpec());
}
