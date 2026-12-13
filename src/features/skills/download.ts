import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { bindings } from './rules';
import { Catalog, readCatalog, Source, sources } from './catalog';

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
	const version = await latest(source);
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
		const response = await request(source, 'https://github.com/' + repo + '/archive/' + version + '.zip', {
			signal: controller.signal
		});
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
			await fs.appendFile(archive, value);
		}
		clearTimeout(timer);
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
