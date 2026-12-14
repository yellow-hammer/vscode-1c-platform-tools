import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { bindings } from './rules';
import { Catalog, readCatalog, Source, sources } from './catalog';

const standardsArchive = '1c-standards.zip';

/** Справочник собирается при выпуске dev-rules. В архиве исходников его нет. */
async function latestStandards(): Promise<{ tag: string; checksum: string }> {
	const response = await request('standards', 'https://api.github.com/repos/' + sources.standards.repo + '/releases/latest', {
		signal: AbortSignal.timeout(10000),
		headers: { Accept: 'application/vnd.github+json' }
	});
	const release = await response.json().catch(downloadFailed) as {
		tag_name: string; draft: boolean; prerelease: boolean; assets: { name: string; digest?: string }[];
	};
	const asset = Array.isArray(release?.assets) ? release.assets.find(item => item?.name === standardsArchive) : undefined;
	const tag = release?.tag_name;
	const digest = asset?.digest;
	if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag) || release.draft || release.prerelease
		|| typeof digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(digest)) {
		throw new Error('Навык «Стандарты разработки 1С» пока недоступен. Повторите установку позже.');
	}
	return { tag, checksum: digest.slice(7) };
}

function downloadFailed(cause: unknown): never {
	throw new Error('Не удалось получить данные с GitHub. Проверьте соединение и повторите попытку.', { cause });
}

async function request(source: Source, url: string, options: RequestInit): Promise<Response> {
	const response = await fetch(url, options).catch(downloadFailed);
	if (!response.ok || !response.body) {
		throw new Error('Не удалось загрузить «' + sources[source].title + '». Повторите попытку позже.', {
			cause: new Error('HTTP ' + response.status + ' ' + url)
		});
	}
	return response;
}

/** Публичный репозиторий. Никогда не передаём токен или содержимое проекта. */
async function latest(source: Source): Promise<string> {
	const branch = source === 'cc' ? 'port-agents' : 'main';
	const response = await request(source, 'https://api.github.com/repos/' + sources[source].repo + '/commits/' + branch, {
		signal: AbortSignal.timeout(10000),
		headers: { Accept: 'application/vnd.github.sha' }
	});
	const revision = (await response.text().catch(downloadFailed)).trim();
	if (!/^[a-f0-9]{40}$/.test(revision)) {
		throw new Error('Не удалось проверить обновления для «' + sources[source].title + '». Повторите попытку позже.');
	}
	return revision;
}

type Unzip = (archive: string, directory: string, include: (file: string) => boolean, maxBytes: number) => Promise<void>;

/** Получение архива по неизменяемой ревизии, с ограничениями размера и времени простоя. */
export async function loadSource(source: Source, extension: string, unzip: Unzip): Promise<Catalog> {
	if (source === '1cpt') {
		return readCatalog(extension, source);
	}
	const { repo, dir } = sources[source];
	const release = source === 'standards' ? await latestStandards() : undefined;
	const version = release?.tag ?? await latest(source);
	const hash = release ? createHash('sha256') : undefined;
	const url = 'https://github.com/' + repo + (release
		? '/releases/download/' + version + '/' + standardsArchive : '/archive/' + version + '.zip');
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-skills-'));
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const restart = (): void => {
		clearTimeout(timer);
		timer = setTimeout(() => controller.abort(), 15000);
	};
	try {
		restart();
		const response = await request(source, url, { signal: controller.signal });
		const archive = path.join(temp, 'archive.zip');
		const stream = response.body!.getReader();
		let size = 0;
		for (;;) {
			restart();
			const { done, value } = await stream.read().catch(downloadFailed);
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
		if (release && hash) {
			if (hash.digest('hex') !== release.checksum) {
				throw new Error('Не удалось подтвердить целостность стандартов 1С. Повторите загрузку.');
			}
			const prefix = 'skills/1c-standards/';
			await unzip(archive, temp, file => file === 'LICENSE' || file === prefix + 'SKILL.md'
				|| file.startsWith(prefix) && /^references\/(?:[\w-]+\/)*[\w-]+\.md$/.test(file.slice(prefix.length)), 64 * 1024 * 1024);
			return await readCatalog(temp, source);
		}
		const folder = repo.split('/')[1] + '-' + version;
		const prefix = folder + '/';
		const rules = Object.keys(bindings[source] ?? {}).map(id => prefix + 'rules/' + id + '.mdc');
		await unzip(archive, temp, file => file === prefix + 'LICENSE' || rules.includes(file)
			|| file.startsWith(prefix + dir + '/'), 64 * 1024 * 1024);
		return await readCatalog(path.join(temp, folder), source);
	} finally {
		clearTimeout(timer);
		await fs.rm(temp, { recursive: true, force: true });
	}
}
