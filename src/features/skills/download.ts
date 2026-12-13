import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { ruleIds } from './rules';
import { Catalog, destinations, readCatalog, Source, sources, validVersion } from './catalog';

/** Публичный репозиторий. Никогда не передаём токен или содержимое проекта. */
export async function latest(source: Source, bundledVersion: string): Promise<string> {
	if (source === '1cpt') {
		return bundledVersion;
	}
	const branch = source === 'cc' ? 'port-agents' : 'main';
	const response = await fetch('https://api.github.com/repos/' + sources[source].repo + '/commits/' + branch, {
		signal: AbortSignal.timeout(10000),
		headers: { Accept: 'application/vnd.github.sha' }
	});
	const revision = (await response.text()).trim();
	if (!response.ok || !validVersion(source, revision)) {
		throw new Error('Не удалось получить версию ' + sources[source].title + ' с GitHub (HTTP ' + response.status + ')');
	}
	return revision;
}

type Unzip = (archive: string, directory: string, include: (file: string) => boolean, maxBytes: number) => Promise<void>;

/** Получение архива по неизменяемой ревизии, с ограничениями размера и времени простоя. */
export async function loadSource(source: Source, version: string, extension: string, unzip: Unzip): Promise<Catalog> {
	if (!validVersion(source, version)) {
		throw new Error('Проверьте версию каталога');
	}
	if (source === '1cpt') {
		return readCatalog(extension, source, version);
	}
	const { repo, dir } = sources[source];
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-skills-'));
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const restart = (): void => {
		clearTimeout(timer);
		timer = setTimeout(() => controller.abort(), 15000);
	};
	try {
		restart();
		const response = await fetch('https://github.com/' + repo + '/archive/' + version + '.zip', {
			signal: controller.signal
		});
		if (!response.ok || !response.body) {
			throw new Error('Загрузка ' + repo + ' с GitHub не удалась (HTTP ' + response.status + ')');
		}
		const archive = path.join(temp, 'archive.zip');
		const stream = response.body.getReader();
		let size = 0;
		for (;;) {
			restart();
			const { done, value } = await stream.read();
			if (done) {
				break;
			}
			size += value.byteLength;
			if (size > 96 * 1024 * 1024) {
				controller.abort();
				throw new Error('Архив навыков слишком большой');
			}
			await fs.appendFile(archive, value);
		}
		clearTimeout(timer);
		const folder = repo.split('/')[1] + '-' + version;
		const prefix = folder + '/';
		const rules = ruleIds(source).map(id => prefix + 'rules/' + id + '.mdc');
		await unzip(archive, temp, file => file === prefix + 'LICENSE' || rules.includes(file)
			|| file.startsWith(prefix + dir + '/')
			|| (source === 'cc' && file.startsWith(prefix + destinations.claude + '/')), 64 * 1024 * 1024);
		return await readCatalog(path.join(temp, folder), source, version);
	} finally {
		clearTimeout(timer);
		await fs.rm(temp, { recursive: true, force: true });
	}
}
