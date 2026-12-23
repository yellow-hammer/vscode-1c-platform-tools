/**
 * Единый загрузчик внешних компонентов из GitHub Releases (md-sparrow JAR, onec-debug-adapter и др.).
 * Кэширует артефакт в globalStorage, отслеживает выход новых релизов и качает свежий.
 * @module githubReleaseLoader
 */

import { createHash } from 'node:crypto';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import * as fssync from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import * as vscode from 'vscode';
import { ComponentBusyError, processAlive, removeUnlessBusy } from './cacheDir';
import { extractZip } from './zipExtract';
import { logger } from './logger';
import { githubSessionSettled, githubTokenFromSession, githubTokenFromStore } from './githubToken';

const log = logger.scope('releases');

const execFileAsync = promisify(execFile);
const NO_INDENTATION = 0;
/** Не опрашивать GitHub чаще, чем раз в это время (8 минут). */
const UPDATE_CHECK_THROTTLE_MS = 8 * 60 * 1000;
/** Префикс каталога загрузки в кэше компонента; за ним номер процесса, который качает. */
const DOWNLOAD_PREFIX = '_dl-';
/** Каталоги версий, которые этот процесс сейчас заполняет. */
const installing = new Set<string>();
/** Кэши компонентов, которые этот процесс уже убирал. */
const tidied = new Set<string>();
/** Сколько ждать ответа GitHub API: дольше ждать нечего, дальше работаем на кэше. */
const API_TIMEOUT_MS = 15 * 1000;
/** Подсказка на машине, которой GitHub недоступен. */
export const OFFLINE_HINT =
	'Компонент не загружен, а GitHub недоступен. Скачайте его на машине с интернетом и укажите путь настройкой в разделе «Внешние компоненты».';

/** Дополняет сообщение об ошибке подсказкой отдельным предложением. */
function withHint(error: unknown, hint: string): string {
	return `${(error instanceof Error ? error.message : String(error)).replace(/[.\s]+$/, '')}. ${hint}`;
}

/**
 * Ошибка загрузки заново, после которой прежняя версия цела.
 *
 * @param error - Причина неудачи
 * @returns Ошибка с сообщением для пользователя
 */
export function keptVersionError(error: unknown): Error {
	return new Error(withHint(error, 'Загруженная версия осталась в работе.'));
}

export interface GithubAsset {
	name: string;
	browser_download_url: string;
	/** Размер файла в байтах. */
	size?: number;
	/** Контрольная сумма вида `sha256:<hex>`; у старых релизов её нет. */
	digest?: string | null;
}

export interface GithubRelease {
	tag_name: string;
	prerelease: boolean;
	assets: GithubAsset[];
}

/** Описание компонента, загружаемого из GitHub Releases. */
export interface ReleaseComponentSpec {
	/** Репозиторий в форме `owner/repo`. */
	repoSlug: string;
	/** Подкаталог кэша в globalStorage (например `md-sparrow`, `onec-debug-adapter`). */
	cacheSubdir: string;
	/** Имя файла-штампа с информацией о загрузке. */
	stampName: string;
	/** Регулярное выражение для имени файла в релизе. */
	assetRegex: RegExp;
	/** Человекочитаемое имя для статус-бара/логов. */
	label: string;
	/** Распаковать архив (true) или сохранить файл как есть (false). */
	extract: boolean;
	/** Проверка содержимого распакованного кэша, например нативных библиотек адаптера. */
	isCacheValid?: (assetPath: string) => boolean;
	/** Освобождает файлы кэша перед заменой и удалением: на Windows живой процесс держит их открытыми. */
	beforeReplace?: () => Promise<void>;
}

/** Результат загрузки: путь к файлу (extract=false) или к каталогу распаковки (extract=true). */
export interface EnsuredComponent {
	tag: string;
	assetPath: string;
}

interface StampInfo extends EnsuredComponent {
	/** Имя скачанного asset'а релиза — чтобы не оставлять в кэше сборку чужой платформы. */
	assetName: string;
	/** Время последней проверки обновления (ms) — троттлинг фоновых опросов GitHub. */
	lastCheckMs?: number;
}

/**
 * Как часто спрашиваем GitHub о новой версии компонента: между проверками отдаём кэш.
 * Столько же ждёт vsc-language-1c-bsl, на который мы ориентируемся.
 */
const UPDATE_CHECK_TTL_MS = 8 * 60 * 1000;

/**
 * Пора ли спрашивать GitHub о новой версии.
 *
 * @param lastCheckMs время последней проверки из штампа; пусто — не проверяли ни разу
 */
export function updateCheckDue(lastCheckMs: number | undefined, nowMs: number = Date.now()): boolean {
	if (!lastCheckMs) {
		return true;
	}
	return nowMs - lastCheckMs >= UPDATE_CHECK_TTL_MS;
}

/**
 * Строго ли тег {@code candidate} новее {@code current} (теги стабильных релизов вида `v1.2.3`/`1.2.3`).
 * Сравнение посегментно по числам; нечисловые теги — по строковому неравенству (консервативно).
 */
export function isNewerTag(candidate: string, current: string): boolean {
	const parts = (t: string): number[] =>
		t
			.replace(/^[vV]/, '')
			.split(/[.\-+]/)
			.map((s) => Number.parseInt(s, 10))
			.filter((n) => !Number.isNaN(n));
	const a = parts(candidate);
	const b = parts(current);
	if (a.length === 0 && b.length === 0) {
		return candidate !== current;
	}
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		const x = a[i] ?? 0;
		const y = b[i] ?? 0;
		if (x !== y) {
			return x > y;
		}
	}
	return false;
}

export function githubHeaders(token: string): Record<string, string> {
	const h: Record<string, string> = {
		Accept: 'application/vnd.github+json',
		'X-GitHub-Api-Version': '2022-11-28',
		'User-Agent': 'vscode-1c-platform-tools',
	};
	if (token) {
		h.Authorization = `Bearer ${token}`;
	}
	return h;
}

/**
 * Базовый каталог установки внешних компонентов (общий для md-sparrow, DAP и др.).
 */
export function installBaseDir(context: vscode.ExtensionContext): string {
	return context.globalStorageUri.fsPath;
}

/**
 * Сначала используем сохранённый токен, затем переменную окружения и сессию редактора.
 * @returns Первый непустой токен или пустая строка для анонимного доступа
 */
export function resolveGithubToken(): string {
	const candidates = [
		githubTokenFromStore(),
		process.env.PLATFORM_TOOLS_GITHUB_TOKEN,
		githubTokenFromSession(),
	];
	for (const candidate of candidates) {
		const token = candidate?.trim();
		if (token) {
			return token;
		}
	}
	return '';
}

/**
 * Токен запроса к GitHub: без токена из хранилища и окружения сначала дожидается
 * сессии редактора, которая читается в фоне с активации.
 *
 * @param token - Токен, известный вызывающему
 * @returns Токен или пустая строка для анонимного запроса
 */
async function requestToken(token: string): Promise<string> {
	if (token !== '') {
		return token;
	}
	await githubSessionSettled();
	return resolveGithubToken();
}

export function parseRepoSlug(slug: string): { owner: string; repo: string } {
	const parts = slug.split('/').filter(Boolean);
	if (parts.length !== 2) {
		throw new Error(`Ожидается owner/repo, получено: ${slug}`);
	}
	return { owner: parts[0], repo: parts[1] };
}

function rethrowNetworkError(url: string, err: unknown): never {
	const msg = err instanceof Error ? err.message : String(err);
	throw new Error(`Сеть: запрос не выполнен (${url}): ${msg}. Проверьте сеть и прокси.`);
}

export async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
	let res: Response;
	try {
		// За закрытым наружу шлюзом запрос не отвергается, а молчит: без срока ожидания
		// проверка обновления держала бы команду, которой хватило бы кэша
		res = await fetch(url, { headers, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
	} catch (e) {
		rethrowNetworkError(url, e);
	}
	if (!res.ok) {
		const t = await res.text();
		throw new Error(`GitHub API ${res.status}: ${t.slice(0, 500)}`);
	}
	return res.json() as Promise<unknown>;
}

export async function fetchLatestStableRelease(
	owner: string,
	repo: string,
	headers: Record<string, string>
): Promise<GithubRelease> {
	return (await fetchJson(
		`https://api.github.com/repos/${owner}/${repo}/releases/latest`,
		headers
	)) as GithubRelease;
}

export async function streamDownload(url: string, dest: string, headers: Record<string, string>): Promise<void> {
	await fs.mkdir(path.dirname(dest), { recursive: true });
	let res: Response;
	try {
		res = await fetch(url, { headers, redirect: 'follow' });
	} catch (e) {
		rethrowNetworkError(url, e);
	}
	if (!res.ok || !res.body) {
		throw new Error(`Скачивание ${url}: HTTP ${res.status}`);
	}
	const nodeReadable = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
	await pipeline(nodeReadable, createWriteStream(dest));
}

export async function extractArchive(archivePath: string, outDir: string): Promise<void> {
	await fs.mkdir(outDir, { recursive: true });
	const lower = archivePath.toLowerCase();
	if (lower.endsWith('.zip')) {
		await extractZip(archivePath, outDir);
		return;
	}
	if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
		try {
			await execFileAsync('tar', ['-xzf', archivePath, '-C', outDir], { windowsHide: true });
		} catch (e) {
			throw new Error(`Не удалось распаковать архив (tar): ${e instanceof Error ? e.message : String(e)}`);
		}
		return;
	}
	throw new Error(`Неподдерживаемый архив: ${archivePath}`);
}

export function showStatus(message: string): vscode.Disposable {
	return vscode.window.setStatusBarMessage(`$(sync~spin) ${message}`);
}

function pickAsset(rel: GithubRelease, spec: ReleaseComponentSpec): GithubAsset {
	const asset = rel.assets?.find((item) => spec.assetRegex.test(item.name));
	if (!asset) {
		throw new Error(
			`В релизе ${rel.tag_name} (${spec.repoSlug}) нет артефакта ${spec.assetRegex}. Опубликуйте релиз с нужным asset'ом.`
		);
	}
	return asset;
}

/**
 * Сверяет скачанный файл с описанием релиза: контрольную сумму, а без неё размер.
 *
 * Прокси может ответить страницей с кодом 200, и по коду ответа её не отличить от файла.
 *
 * @param file - Скачанный файл
 * @param asset - Файл в описании релиза
 * @throws Error - содержимое другое
 */
async function verifyDownload(file: string, asset: GithubAsset): Promise<void> {
	const expected = /^sha256:([\da-f]{64})$/i.exec(asset.digest ?? '')?.[1];
	let matches: boolean;
	if (expected) {
		const hash = createHash('sha256');
		for await (const chunk of fssync.createReadStream(file)) {
			hash.update(chunk as Buffer);
		}
		matches = hash.digest('hex') === expected.toLowerCase();
	} else {
		matches = asset.size === undefined || (await fs.stat(file)).size === asset.size;
	}
	if (!matches) {
		throw new Error(
			`Файл ${asset.name} скачан не полностью или вместо него пришёл другой ответ. Проверьте сеть и прокси ` +
			'либо скачайте файл сами и укажите путь настройкой в разделе «Внешние компоненты».'
		);
	}
}

function stampPathOf(baseDir: string, spec: ReleaseComponentSpec): string {
	return path.join(baseDir, spec.cacheSubdir, spec.stampName);
}

async function readStamp(baseDir: string, spec: ReleaseComponentSpec): Promise<StampInfo | undefined> {
	try {
		const raw = await fs.readFile(stampPathOf(baseDir, spec), 'utf8');
		const stamp = JSON.parse(raw) as StampInfo;
		if (!stamp?.tag || !stamp.assetPath || !stamp.assetName) {
			return undefined;
		}
		return stamp;
	} catch {
		return undefined;
	}
}

async function writeStamp(baseDir: string, spec: ReleaseComponentSpec, info: StampInfo): Promise<void> {
	const stampPath = stampPathOf(baseDir, spec);
	await fs.mkdir(path.dirname(stampPath), { recursive: true });
	await fs.writeFile(stampPath, JSON.stringify(info, undefined, NO_INDENTATION), 'utf8');
}

/** Каталог кэша под один тег компонента. */
function tagDirOf(baseDir: string, spec: ReleaseComponentSpec, tag: string): string {
	return path.join(baseDir, spec.cacheSubdir, tag.replace(/[^\w.-]+/g, '_'));
}

/**
 * Каталог версии, в котором лежит артефакт из штампа.
 *
 * @param root каталог кэша компонента
 * @param stamp штамп
 */
function versionDirOf(root: string, stamp: StampInfo | undefined): string | undefined {
	if (!stamp) {
		return undefined;
	}
	const relative = path.relative(root, stamp.assetPath);
	if (relative === '' || path.isAbsolute(relative) || relative.startsWith('..')) {
		return undefined;
	}
	return path.join(root, relative.split(path.sep)[0]);
}

/** Каталог загрузки живого процесса. */
function downloadInProgress(entry: string): boolean {
	const owner = new RegExp(`^${DOWNLOAD_PREFIX}(\\d+)-`).exec(entry);
	return owner !== null && processAlive(Number(owner[1]));
}

/** Каталог версии назван номером другого живого процесса: он может ещё заполняться. */
function filledByOtherProcess(entry: string): boolean {
	const owner = /-(\d+)-[A-Za-z0-9]{6}$/.exec(entry);
	return owner !== null && Number(owner[1]) !== process.pid && processAlive(Number(owner[1]));
}

/**
 * Раз за сеанс убирает в фоне прежние версии и загрузки завершившихся окон.
 *
 * @param baseDir каталог globalStorage расширения
 * @param spec описание компонента
 */
function tidyReleaseCache(baseDir: string, spec: ReleaseComponentSpec): void {
	if (!tidied.has(path.join(baseDir, spec.cacheSubdir))) {
		void dropOtherVersions(baseDir, spec, undefined).catch(() => undefined);
	}
}

/**
 * Убирает каталоги прежних версий компонента, оставляя текущую. Занятые остаются до следующей уборки.
 *
 * @param baseDir каталог globalStorage расширения
 * @param spec описание компонента
 * @param keepDir каталог версии, которая осталась в работе
 */
async function dropOtherVersions(baseDir: string, spec: ReleaseComponentSpec, keepDir: string | undefined): Promise<void> {
	const root = path.join(baseDir, spec.cacheSubdir);
	tidied.add(root);
	let entries: string[];
	try {
		entries = await fs.readdir(root);
	} catch {
		return;
	}
	for (const entry of entries) {
		const full = path.join(root, entry);
		if (full === keepDir || entry === spec.stampName || installing.has(full) || downloadInProgress(entry) || filledByOtherProcess(entry)) {
			continue;
		}
		// Штамп перечитывается: другое окно могло переключить его на свою версию
		if (full === versionDirOf(root, await readStamp(baseDir, spec))) {
			continue;
		}
		if (!(await removeUnlessBusy(full).catch(() => false))) {
			log.debug(`${spec.label}: каталог оставлен: ${full}`);
		}
	}
}

/**
 * Кладёт скачанный артефакт в кэш компонента: распаковывает или копирует и пишет штамп.
 *
 * Отделена от загрузки, чтобы прежняя версия оставалась рабочей, пока новая не получена целиком.
 *
 * @param baseDir каталог globalStorage расширения
 * @param spec описание компонента
 * @param install тег релиза, имя артефакта и путь к скачанному файлу; refresh ставит заново и ту же версию
 * @returns тег и путь артефакта в кэше
 */
export async function installReleaseAsset(
	baseDir: string,
	spec: ReleaseComponentSpec,
	install: { tag: string; assetName: string; sourceFile: string; refresh?: boolean }
): Promise<EnsuredComponent> {
	// Ту же версию могло поставить другое окно, пока шла загрузка
	const stamp = await readStamp(baseDir, spec);
	if (!install.refresh && stamp?.tag === install.tag && stamp.assetName === install.assetName) {
		const cached = usableCachedComponent(stamp, spec);
		if (cached) {
			return cached;
		}
	}
	await spec.beforeReplace?.();
	const tagDir = tagDirOf(baseDir, spec, install.tag);
	await fs.mkdir(path.dirname(tagDir), { recursive: true });
	// Прежняя версия остаётся до переключения штампа. Каталог у каждой установки свой:
	// по номеру процесса другое окно видит, что он ещё заполняется
	const destDir = await fs.mkdtemp(`${tagDir}-${process.pid}-`);
	installing.add(destDir);
	try {
		let assetPath: string;
		try {
			if (spec.extract) {
				await extractArchive(install.sourceFile, destDir);
				assetPath = destDir;
			} else {
				assetPath = path.join(destDir, install.assetName);
				await fs.copyFile(install.sourceFile, assetPath);
			}
		} catch (error) {
			await fs.rm(destDir, { recursive: true, force: true }).catch(() => undefined);
			throw error;
		}

		await writeStamp(baseDir, spec, {
			tag: install.tag,
			assetPath,
			assetName: install.assetName,
			lastCheckMs: Date.now(),
		});
		await dropOtherVersions(baseDir, spec, destDir);
		return { tag: install.tag, assetPath };
	} finally {
		installing.delete(destDir);
	}
}

function usableCachedComponent(
	cached: StampInfo | undefined,
	spec: ReleaseComponentSpec
): EnsuredComponent | undefined {
	if (!cached || !fssync.existsSync(cached.assetPath)) {
		return undefined;
	}
	if (!spec.assetRegex.test(cached.assetName)) {
		log.info(
			`${spec.label}: кэш отброшен (артефакт ${cached.assetName} не подходит для этой системы)`
		);
		return undefined;
	}
	if (spec.isCacheValid && !spec.isCacheValid(cached.assetPath)) {
		log.info(`${spec.label}: кэш отброшен (содержимое не подходит для этой системы)`);
		return undefined;
	}
	return { tag: cached.tag, assetPath: cached.assetPath };
}

/**
 * Гарантирует наличие компонента из GitHub Releases: отдаёт кэш, иначе качает последний стабильный релиз.
 *
 * @param baseDir каталог globalStorage расширения
 * @param spec описание компонента
 * @param token GitHub-токен (может быть пустым)
 * @param refresh скачать заново, не глядя на кэш; прежняя версия остаётся, пока не встанет новая
 */
export async function ensureReleaseComponent(
	baseDir: string,
	spec: ReleaseComponentSpec,
	token: string,
	refresh = false
): Promise<EnsuredComponent> {
	const cached = await readStamp(baseDir, spec);
	const usable = usableCachedComponent(cached, spec);
	const inCache = refresh ? undefined : usable;
	if (inCache && !updateCheckDue(cached?.lastCheckMs)) {
		log.debug(`${spec.label} из кэша: ${inCache.assetPath} (${inCache.tag})`);
		tidyReleaseCache(baseDir, spec);
		return inCache;
	}

	const { owner, repo } = parseRepoSlug(spec.repoSlug);
	const headers = githubHeaders(await requestToken(token));
	let status = showStatus(`${spec.label}: проверка обновлений…`);
	try {
		let rel: GithubRelease;
		try {
			rel = await fetchLatestStableRelease(owner, repo, headers);
		} catch (e) {
			if (!inCache) {
				throw new Error(`${spec.label}: ${usable ? keptVersionError(e).message : withHint(e, OFFLINE_HINT)}`);
			}
			// Без сети работаем на том, что уже загружено.
			log.warn(`${spec.label}: не удалось проверить обновление: ${e instanceof Error ? e.message : String(e)}`);
			tidyReleaseCache(baseDir, spec);
			return inCache;
		}
		if (cached && inCache && !isNewerTag(rel.tag_name, inCache.tag)) {
			await writeStamp(baseDir, spec, { ...cached, lastCheckMs: Date.now() });
			log.debug(`${spec.label} актуален: ${inCache.tag}`);
			tidyReleaseCache(baseDir, spec);
			return inCache;
		}
		log.info(`Загрузка ${spec.label} ${rel.tag_name} с GitHub (${owner}/${repo})…`);
		status.dispose();
		status = showStatus(`${spec.label}: загрузка…`);
		try {
			const asset = pickAsset(rel, spec);
			// Качаем рядом с кэшем: прежняя версия остаётся рабочей, пока новая не легла целиком.
			// У каждой загрузки свой каталог: то же самое может качать другое окно
			const cacheRoot = path.join(baseDir, spec.cacheSubdir);
			await fs.mkdir(cacheRoot, { recursive: true });
			const downloadDir = await fs.mkdtemp(path.join(cacheRoot, `${DOWNLOAD_PREFIX}${process.pid}-`));
			const downloaded = path.join(downloadDir, asset.name);
			try {
				await streamDownload(asset.browser_download_url, downloaded, {
					...headers,
					Accept: 'application/octet-stream',
				});
				await verifyDownload(downloaded, asset);
				const installed = await installReleaseAsset(baseDir, spec, {
					tag: rel.tag_name,
					assetName: asset.name,
					sourceFile: downloaded,
					refresh,
				});
				log.info(`${spec.label}: ${installed.assetPath} (${installed.tag})`);
				return installed;
			} finally {
				await fs.rm(downloadDir, { recursive: true, force: true }).catch(() => undefined);
			}
		} catch (e) {
			if (refresh) {
				throw usable ? keptVersionError(e) : e;
			}
			// Новая версия не встала: работаем на загруженной. Кэш перечитывается: его могло обновить другое окно
			const current = (await readStamp(baseDir, spec)) ?? cached;
			const ready = usableCachedComponent(current, spec);
			if (!current || !ready) {
				throw e;
			}
			log.warn(`${spec.label}: не удалось обновить до ${rel.tag_name}, работаем на ${ready.tag}: ${e instanceof Error ? e.message : String(e)}`);
			// Следующая попытка в свой срок, а не при каждом обращении
			await writeStamp(baseDir, spec, { ...current, lastCheckMs: Date.now() }).catch(() => undefined);
			tidyReleaseCache(baseDir, spec);
			return ready;
		}
	} finally {
		status.dispose();
	}
}

/**
 * Сброс кэша компонента — следующий {@link ensureReleaseComponent} скачает заново.
 *
 * @throws ComponentBusyError - текущую версию держит запущенный процесс, кэш не тронут
 */
export async function clearReleaseCache(baseDir: string, spec: ReleaseComponentSpec): Promise<void> {
	await spec.beforeReplace?.();
	const root = path.join(baseDir, spec.cacheSubdir);
	const current = versionDirOf(root, await readStamp(baseDir, spec));
	if (current !== undefined && !(await removeUnlessBusy(current))) {
		throw new ComponentBusyError(spec.label);
	}
	await fs.rm(stampPathOf(baseDir, spec), { force: true });
	await dropOtherVersions(baseDir, spec, undefined);
	await fs.rmdir(root).catch(() => undefined);
}

/** Тег релиза в кэше компонента; undefined — кэш пуст или повреждён. */
export async function cachedReleaseTag(baseDir: string, spec: ReleaseComponentSpec): Promise<string | undefined> {
	return (await cachedReleaseComponent(baseDir, spec))?.tag;
}

/**
 * Тег и путь компонента из кэша, без загрузки.
 *
 * @param baseDir - Каталог globalStorage расширения
 * @param spec - Описание компонента
 * @returns Кэш или undefined, если его нет или он непригоден
 */
export async function cachedReleaseComponent(
	baseDir: string,
	spec: ReleaseComponentSpec
): Promise<EnsuredComponent | undefined> {
	return usableCachedComponent(await readStamp(baseDir, spec), spec);
}

/**
 * Фоновая проверка нового релиза (стабильного — endpoint `releases/latest`, без выбора prerelease).
 * Опрос троттлится ({@link UPDATE_CHECK_THROTTLE_MS}); обновление применяется только если тег СТРОГО новее
 * ({@link isNewerTag}) — снимает отметку о проверке и зовёт onUpdate, а загрузку делает следующий
 * {@link ensureReleaseComponent}. Загруженная версия остаётся в кэше до тех пор, пока новая не встанет
 * целиком: иначе пропавшая посреди обновления сеть оставляла бы расширение без компонента.
 * Молча завершается при недоступности сети/кэша.
 */
export function checkReleaseUpdateInBackground(
	baseDir: string,
	spec: ReleaseComponentSpec,
	token: string,
	onUpdate: () => void
): void {
	void (async () => {
		try {
			const cached = await readStamp(baseDir, spec);
			if (!cached) {
				return;
			}
			if (cached.lastCheckMs && Date.now() - cached.lastCheckMs < UPDATE_CHECK_THROTTLE_MS) {
				return;
			}
			const { owner, repo } = parseRepoSlug(spec.repoSlug);
			let latest: GithubRelease;
			try {
				latest = await fetchLatestStableRelease(owner, repo, githubHeaders(await requestToken(token)));
			} catch {
				return;
			}
			if (!isNewerTag(latest.tag_name, cached.tag)) {
				await writeStamp(baseDir, spec, { ...cached, lastCheckMs: Date.now() });
				return;
			}
			log.info(`${spec.label}: доступна новая версия ${latest.tag_name} (было ${cached.tag}), обновляем кэш.`);
			await writeStamp(baseDir, spec, { ...cached, lastCheckMs: undefined });
			onUpdate();
		} catch {
			/* фоновая проверка — ошибки не показываем */
		}
	})();
}
