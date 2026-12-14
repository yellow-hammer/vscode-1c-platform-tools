import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { ruleIds } from './rules';
import { Catalog, destinations, readCatalog, Source, sources, standardsDocument, validVersion } from './catalog';

const standardsArchive = '1c-standards.zip';

/** В dev-rules материалы собираются при выпуске. В архиве исходного кода их нет. */
async function latestStandards(): Promise<string> {
	const repo = sources.standards.repo;
	const response = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', {
		signal: AbortSignal.timeout(10000),
		headers: { Accept: 'application/vnd.github+json' }
	});
	if (!response.ok) {
		throw new Error('Не удалось получить последний выпуск ' + repo + ' (HTTP ' + response.status + ')');
	}
	const release = await response.json() as {
		tag_name: string; draft: boolean; prerelease: boolean; assets: { name: string; digest?: string }[];
	};
	const asset = Array.isArray(release?.assets) ? release.assets.find(item => item?.name === standardsArchive) : undefined;
	const digest = asset?.digest;
	const version = typeof digest === 'string' && digest.startsWith('sha256:') ? release.tag_name + '@' + digest.slice(7) : '';
	if (!validVersion('standards', version) || typeof release.tag_name !== 'string' || release.draft || release.prerelease) {
		throw new Error('В последнем стабильном выпуске ' + repo + ' ожидается ' + standardsArchive + ' с SHA-256');
	}
	return version;
}

/** Публичный репозиторий. Никогда не передаём токен или содержимое проекта. */
export async function latest(source: Source, bundledVersion: string): Promise<string> {
	if (source === '1cpt') {
		return bundledVersion;
	}
	if (source === 'standards') {
		return latestStandards();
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
	const [tag, checksum] = version.split('@');
	const hash = source === 'standards' ? createHash('sha256') : undefined;
	const url = 'https://github.com/' + repo + (source === 'standards'
		? '/releases/download/' + tag + '/' + standardsArchive : '/archive/' + version + '.zip');
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-skills-'));
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const restart = (): void => {
		clearTimeout(timer);
		timer = setTimeout(() => controller.abort(), 15000);
	};
	try {
		restart();
		const response = await fetch(url, { signal: controller.signal });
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
			hash?.update(value);
			await fs.appendFile(archive, value);
		}
		clearTimeout(timer);
		if (hash) {
			if (hash.digest('hex') !== checksum) {
				throw new Error('SHA-256 архива стандартов 1С не совпадает с контрольной суммой выпуска');
			}
			const prefix = 'skills/1c-standards/';
			await unzip(archive, temp, file => file === 'LICENSE'
				|| file.startsWith(prefix) && standardsDocument(file.slice(prefix.length)), 64 * 1024 * 1024);
			return await readCatalog(temp, source, version);
		}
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
