import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { externalDirectory, type ProjectLayout, type SourceFormat } from '../../shared/projectLayout';

export interface UpdateSource {
	dir: string;
	name: string;
	kind: 'cf' | 'cfe' | 'processor' | 'report';
	format: SourceFormat;
	increment?: boolean;
}

/** На рабочую базу не ставим тестовые расширения. */
export function updateSources(layout: ProjectLayout): UpdateSource[] {
	return [
		...(layout.configuration ? [{ ...layout.configuration, kind: 'cf' as const }] : []),
		...layout.extensions.map(extension => ({ ...extension, kind: 'cfe' as const })),
		...[...layout.processors, ...layout.reports].map(item => ({ ...item, dir: externalDirectory(item) })),
	];
}

function digest(value: string | Buffer): string {
	return createHash('sha256').update(value).digest('hex');
}

type Files = Map<string, string>;

/** Снимок до запуска и текущие файлы могут различаться уже к завершению команды. */
export class SourceChanges {
	readonly changed = new Set<string>();
	private readonly current: Files = new Map();
	private loaded: Files = new Map();

	private constructor(readonly source: UpdateSource, private readonly file: string, readonly output: string) {}

	/** При первом открытии состояние базы неизвестно. Учитываем изменения с этого момента. */
	static async open(source: UpdateSource, storage: string, database: string, output: string, initial = true): Promise<SourceChanges> {
		const file = path.join(storage, digest(JSON.stringify([database, source.dir])) + '.json');
		const changes = new SourceChanges({ ...source, increment: false }, file, output);
		try {
			changes.loaded = new Map(JSON.parse(await fs.readFile(file, 'utf8')));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { throw error; }
			await changes.scan();
			if (initial) {
				await changes.store(new Map(changes.current));
			}
			return changes;
		}
		await changes.scan();
		for (const name of changes.loaded.keys()) {
			if (!changes.current.has(name)) { changes.changed.add(name); }
		}
		return changes;
	}

	/** В частности, ConfigDumpInfo.xml обновляет сама платформа во время загрузки. */
	relative(file: string): string | undefined {
		const name = path.relative(this.source.dir, file);
		if (!name || name === '..' || name.startsWith('..' + path.sep) || path.isAbsolute(name)
			|| file === this.output || file.startsWith(this.output + path.sep)
			|| /(^|[\\/])(\.git|\.vscode|\.metadata|node_modules|oscript_modules|ConfigDumpInfo\.xml|lastUploadedCommit\.txt)([\\/]|$)/i.test(name)) {
			return undefined;
		}
		if (this.source.format === 'designer' && /\.(1cd|cfl|cf|cfe|dt|epf|erf|log|tmp)$/i.test(name)) {
			return undefined;
		}
		if (this.source.format === 'edt' && (this.source.kind === 'cf' || this.source.kind === 'cfe')
			&& !/^(src|DT-INF|\.project|\.settings)([\\/]|$)/.test(name)) {
			return undefined;
		}
		return name;
	}

	/** Не открываем тысячи файлов одновременно и не заходим в каталоги сборки. */
	private async scan(root = this.source.dir): Promise<void> {
		const folders = [root];
		while (folders.length) {
			const entries = await Promise.all(folders.splice(-16).map(dir => fs.readdir(dir, { withFileTypes: true })));
			const files: string[] = [];
			for (const entry of entries.flat()) {
				const file = path.join(entry.parentPath, entry.name);
				if (!this.relative(file)) { continue; }
				if (entry.isDirectory()) { folders.push(file); }
				if (entry.isFile()) { files.push(file); }
			}
			for (let i = 0; i < files.length; i += 16) {
				await Promise.all(files.slice(i, i + 16).map(file => this.refresh(file)));
			}
		}
	}

	/** Обновляет только изменённый файл или удалённый каталог. */
	async refresh(file: string): Promise<void> {
		const name = this.relative(file);
		if (!name) { return; }
		try {
			this.current.set(name, digest(await fs.readFile(file)));
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === 'EISDIR') { return this.scan(file); }
			if (code !== 'ENOENT' && code !== 'ENOTDIR') { throw error; }
			if (!this.current.delete(name)) {
				for (const child of this.current.keys()) {
					if (child.startsWith(name + path.sep)) {
						this.current.delete(child);
						this.compare(child);
					}
				}
			}
		}
		this.compare(name);
	}

	private compare(name: string): void {
		if (this.current.get(name) === this.loaded.get(name)) {
			this.changed.delete(name);
		} else {
			this.changed.add(name);
		}
	}

	private async store(snapshot: Files): Promise<void> {
		await fs.mkdir(path.dirname(this.file), { recursive: true });
		await fs.writeFile(this.file + '.tmp', JSON.stringify([...snapshot]));
		await fs.rename(this.file + '.tmp', this.file);
		this.loaded = snapshot;
		this.changed.clear();
		for (const name of this.current.keys()) { this.compare(name); }
		for (const name of snapshot.keys()) {
			if (!this.current.has(name)) { this.changed.add(name); }
		}
	}

	/** Вызывать возвращённую функцию только после успешной загрузки этого компонента. */
	capture(): () => Promise<void> {
		// vrunner 3 может записать индекс до отказа платформы. Повторяем такой компонент целиком.
		this.source.increment = false;
		const snapshot = new Map(this.current);
		return async () => {
			await this.store(snapshot);
			this.source.increment = true;
		};
	}
}
