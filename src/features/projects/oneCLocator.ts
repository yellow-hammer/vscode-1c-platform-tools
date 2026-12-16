/** Поиск проектов для списка «Все проекты». */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';

import { expandWithGlobPatterns, updateWithPathSeparator } from './projectsPathUtils';

/**
 * Простое сопоставление с glob-подобным шаблоном (matchBase: только по последнему сегменту пути).
 * Достаточно для проектных ignorePatterns (*node_modules*, .git и т.п.).
 */
function matchIgnorePattern(pathToMatch: string, pattern: string): boolean {
	const base = path.basename(pathToMatch);
	const escaped = pattern.replaceAll(/[\\^$.+()|[\]{}]/g, String.raw`\$&`);
	const re = new RegExp('^' + escaped.replaceAll('*', '.*').replaceAll('?', '.') + '$', 'i');
	return re.test(base) || re.test(pathToMatch);
}

const PACKAGEDEF = 'packagedef';
const CACHE_FILENAME = 'projects_cache_1c.json';

interface CacheShape {
	paths: string[];
	baseFolders: string[];
	ignorePatterns: string[];
	maxDepth: number;
}

export class OneCLocator {
	public projectList: string[] = [];
	private cache?: CacheShape;
	private baseFolders: string[] = [];
	private maxDepth = 0;
	private ignoredFolders: string[] = [];
	private useCachedProjects = true;
	private readonly cacheFilePath: string;

	constructor(context: vscode.ExtensionContext) {
		this.cacheFilePath = path.join(context.globalStoragePath, CACHE_FILENAME);
	}

	private getPathDepth(p: string): number {
		let depth = p.split(path.sep).length;
		if (p.endsWith(path.sep)) {
			depth--;
		}
		return depth;
	}

	private isMaxDepthReached(currentDepth: number, initialDepth: number): boolean {
		return this.maxDepth > 0 && currentDepth - initialDepth > this.maxDepth;
	}

	private isFolderIgnored(folderName: string): boolean {
		const matches = this.ignoredFolders.filter((f) => matchIgnorePattern(folderName, f));
		return matches.length > 0;
	}

	private refreshConfig(): void {
		const config = vscode.workspace.getConfiguration('1c-platform-tools');
		const folders = config.get<string[]>('projects.path.baseFolders');
		this.baseFolders = Array.isArray(folders) ? folders.filter((p): p is string => typeof p === 'string' && p.length > 0) : [];
		const patterns = config.get<string[]>('projects.ignorePatterns');
		this.ignoredFolders = Array.isArray(patterns) ? patterns.filter((p): p is string => typeof p === 'string') : [];
		this.maxDepth = config.get<number>('projects.maxDepthRecursion', 0);
		this.useCachedProjects = config.get<boolean>('projects.cacheBetweenSessions', true);
	}

	private readCache(): CacheShape | undefined {
		if (!fs.existsSync(this.cacheFilePath)) {
			return undefined;
		}
		try {
			const data = JSON.parse(fs.readFileSync(this.cacheFilePath, 'utf8')) as CacheShape;
			return Array.isArray(data.paths) && data.paths.every((p) => typeof p === 'string') ? data : undefined;
		} catch {
			return undefined;
		}
	}

	private updateCacheFile(): void {
		this.cache = {
			paths: this.projectList,
			baseFolders: this.baseFolders,
			ignorePatterns: this.ignoredFolders,
			maxDepth: this.maxDepth,
		};
		try {
			fs.mkdirSync(path.dirname(this.cacheFilePath), { recursive: true });
			fs.writeFileSync(this.cacheFilePath, JSON.stringify(this.cache, null, '\t'), 'utf8');
		} catch {
			// ignore
		}
	}

	private scanDir(dir: string, initialDepth: number, seen: Set<string>): void {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		const hasPackagedef = entries.some((e) => !e.isDirectory() && e.name === PACKAGEDEF);
		if (hasPackagedef) {
			const norm = path.normalize(dir);
			if (!seen.has(norm)) {
				seen.add(norm);
				this.projectList.push(norm);
			}
		}
		for (const e of entries) {
			if (!e.isDirectory()) {
				continue;
			}
			if (this.isFolderIgnored(e.name)) {
				continue;
			}
			const childPath = path.join(dir, e.name);
			if (this.isMaxDepthReached(this.getPathDepth(childPath), initialDepth)) {
				continue;
			}
			this.scanDir(childPath, initialDepth, seen);
		}
	}

	/**
	 * Находит проекты в папках поиска.
	 *
	 * @param forceRefresh - Заново обойти папки даже при совпадении настроек
	 * @returns Пути к каталогам с packagedef
	 */
	public async locateProjects(forceRefresh = false): Promise<string[]> {
		this.refreshConfig();
		this.baseFolders = updateWithPathSeparator(await expandWithGlobPatterns(this.baseFolders));
		if (this.baseFolders.length === 0) {
			this.projectList = [];
			return this.projectList;
		}

		if (this.useCachedProjects && !forceRefresh) {
			this.cache ??= this.readCache();
			if (
				this.cache &&
				this.cache.maxDepth === this.maxDepth &&
				isDeepStrictEqual(this.cache.baseFolders, this.baseFolders) &&
				isDeepStrictEqual(this.cache.ignorePatterns, this.ignoredFolders)
			) {
				this.projectList = this.cache.paths;
				return this.projectList;
			}
		}

		this.projectList = [];
		const seen = new Set<string>();

		for (const projectBasePath of this.baseFolders) {
			if (!fs.existsSync(projectBasePath)) {
				continue;
			}
			const stat = fs.statSync(projectBasePath);
			if (!stat.isDirectory()) {
				continue;
			}
			const initialDepth = this.getPathDepth(projectBasePath);
			this.scanDir(projectBasePath, initialDepth, seen);
		}

		this.projectList.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
		if (this.useCachedProjects) {
			this.updateCacheFile();
		}
		return this.projectList;
	}
}
