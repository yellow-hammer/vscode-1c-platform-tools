import * as assert from 'node:assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import {
	cachedReleaseComponent,
	clearReleaseCache,
	ensureReleaseComponent,
	installReleaseAsset,
	type ReleaseComponentSpec,
} from '../../shared/githubReleaseLoader';
import { ComponentBusyError } from '../../shared/cacheDir';

async function waitFor(condition: () => boolean, limitMs = 5000): Promise<void> {
	const deadline = Date.now() + limitMs;
	while (!condition()) {
		if (Date.now() > deadline) {
			throw new Error('условие не выполнилось вовремя');
		}
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

suite('кэш внешнего компонента', () => {
	const spec: ReleaseComponentSpec = {
		repoSlug: 'yellow-hammer/проба',
		cacheSubdir: 'проба',
		stampName: '.проба.json',
		assetRegex: /^файл\.bin$/i,
		label: 'Проба',
		extract: false,
	};

	let baseDir = '';
	let sourceFile = '';

	/** Каталоги версий без номера процесса и случайной части, которые добавляет установка. */
	const versions = (): string[] =>
		fs
			.readdirSync(path.join(baseDir, spec.cacheSubdir))
			.filter((entry) => entry !== spec.stampName)
			.map((entry) => entry.replace(new RegExp(`-${process.pid}-[A-Za-z0-9]{6}$`), ''))
			.sort();

	setup(() => {
		baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'components-'));
		sourceFile = path.join(baseDir, 'файл.bin');
		fs.writeFileSync(sourceFile, 'содержимое', 'utf8');
	});

	teardown(() => {
		mock.restoreAll();
		fs.rmSync(baseDir, { recursive: true, force: true });
	});

	test('артефакт ложится в кэш и находится по штампу', async () => {
		const installed = await installReleaseAsset(baseDir, spec, {
			tag: 'v1.0.0',
			assetName: 'файл.bin',
			sourceFile,
		});
		assert.ok(fs.existsSync(installed.assetPath), 'артефакта нет в кэше');
		const cached = await cachedReleaseComponent(baseDir, spec);
		assert.strictEqual(cached?.tag, 'v1.0.0');
		assert.strictEqual(cached?.assetPath, installed.assetPath);
	});

	test('прежняя версия убирается, когда встала новая', async () => {
		await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });
		await installReleaseAsset(baseDir, spec, { tag: 'v1.1.0', assetName: 'файл.bin', sourceFile });
		assert.deepStrictEqual(versions(), ['v1.1.0']);
	});

	test('файлы кэша освобождаются до замены и до очистки', async () => {
		const versionsSeen: (string | undefined)[] = [];
		const holding: ReleaseComponentSpec = {
			...spec,
			beforeReplace: async () => {
				versionsSeen.push((await cachedReleaseComponent(baseDir, spec))?.tag);
			},
		};

		await installReleaseAsset(baseDir, holding, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });
		await installReleaseAsset(baseDir, holding, { tag: 'v1.1.0', assetName: 'файл.bin', sourceFile });
		await clearReleaseCache(baseDir, holding);

		assert.deepStrictEqual(versionsSeen, [undefined, 'v1.0.0', 'v1.1.0']);
		assert.ok(!fs.existsSync(path.join(baseDir, spec.cacheSubdir)));
	});

	test('запущенную версию очистка не трогает', async function () {
		if (process.platform !== 'win32') {
			this.skip();
		}
		const installed = await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });
		const held = fs.openSync(installed.assetPath, 'r');
		try {
			await assert.rejects(clearReleaseCache(baseDir, spec), ComponentBusyError);

			assert.deepStrictEqual(await cachedReleaseComponent(baseDir, spec), installed);
			assert.strictEqual(fs.readFileSync(installed.assetPath, 'utf8'), 'содержимое');
		} finally {
			fs.closeSync(held);
		}
	});

	test('та же версия, уже поставленная другим окном, не ставится заново', async () => {
		const first = await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });
		fs.writeFileSync(sourceFile, 'загружено вторым окном', 'utf8');

		const second = await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });

		assert.deepStrictEqual(second, first);
		assert.strictEqual(fs.readFileSync(first.assetPath, 'utf8'), 'содержимое');
	});

	test('загрузки живых окон остаются, завершившихся убираются', async () => {
		const cacheDir = path.join(baseDir, spec.cacheSubdir);
		const live = `_dl-${process.ppid}-live`;
		for (const entry of [live, '_dl-999999999-dead', '_dl']) {
			fs.mkdirSync(path.join(cacheDir, entry), { recursive: true });
			fs.writeFileSync(path.join(cacheDir, entry, 'файл.bin'), 'часть', 'utf8');
		}

		await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });

		assert.deepStrictEqual(versions(), [live, 'v1.0.0']);
	});

	test('каталог, который ставит другое живое окно, уборка не трогает', async () => {
		const cacheDir = path.join(baseDir, spec.cacheSubdir);
		const live = `v1.0.0-${process.ppid}-AbC123`;
		for (const entry of [live, 'v1.0.0-999999999-AbC123']) {
			fs.mkdirSync(path.join(cacheDir, entry), { recursive: true });
		}

		await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });

		assert.deepStrictEqual(versions(), ['v1.0.0', live].sort());
	});

	test('первое обращение к кэшу за сеанс убирает прежние версии', async () => {
		const cacheDir = path.join(baseDir, spec.cacheSubdir);
		const assetPath = path.join(cacheDir, 'v1.1.0', 'файл.bin');
		for (const file of [assetPath, path.join(cacheDir, 'v1.0.0', 'файл.bin'), path.join(cacheDir, '_dl-999999999-dead', 'файл.bin')]) {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, 'содержимое', 'utf8');
		}
		const stamp = { tag: 'v1.1.0', assetPath, assetName: 'файл.bin' };
		fs.writeFileSync(path.join(cacheDir, spec.stampName), JSON.stringify(stamp), 'utf8');

		const cached = await ensureReleaseComponent(baseDir, spec, '');

		assert.deepStrictEqual(cached, { tag: 'v1.1.0', assetPath });
		await waitFor(() => versions().length === 1);
		assert.deepStrictEqual(versions(), ['v1.1.0']);
	});

	const release = (assets: object[]): Response => Response.json({ tag_name: 'v1.1.0', prerelease: false, assets });
	const published = [{ name: 'файл.bin', browser_download_url: 'https://example.invalid/file' }];
	const content = 'новая версия';
	const size = Buffer.byteLength(content);
	const digest = `sha256:${createHash('sha256').update(content).digest('hex')}`;
	const proxyPage = () => Promise.resolve(new Response('<html>Доступ запрещён</html>'));
	for (const [name, assets, download] of [
		['файл не скачался', published, () => Promise.reject(new Error('нет связи'))],
		['сервер отказал', published, () => Promise.resolve(new Response('', { status: 403 }))],
		['сумма не сошлась', [{ ...published[0], digest }], proxyPage],
		['суммы нет, размер не сошёлся', [{ ...published[0], size, digest: null }], proxyPage],
		['файла в релизе ещё нет', [], () => Promise.reject(new Error('загрузки быть не должно'))],
	] as [string, object[], () => Promise<Response>][]) {
		test(`новая версия не загрузилась, ${name}: работает прежняя, без неё ошибка`, async () => {
			let requests = 0;
			mock.method(globalThis, 'fetch', (url: string) => {
				requests++;
				return url.startsWith('https://api.github.com/') ? Promise.resolve(release(assets)) : download();
			});
			await assert.rejects(ensureReleaseComponent(baseDir, spec, 'token'));
			const installed = await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });
			const stampPath = path.join(baseDir, spec.cacheSubdir, spec.stampName);
			fs.utimesSync(stampPath, 0, 0);

			assert.deepStrictEqual(await ensureReleaseComponent(baseDir, spec, 'token'), installed);
			assert.deepStrictEqual(versions(), ['v1.0.0']);
			const before = requests;
			assert.deepStrictEqual(await ensureReleaseComponent(baseDir, spec, 'token'), installed);
			assert.strictEqual(requests, before, 'повторное обращение снова пошло в сеть');
		});
	}

	test('после сбоя GitHub повторная проверка ждёт своего срока, ручное обновление доступно сразу', async () => {
		const installed = await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });
		const stamp = path.join(baseDir, spec.cacheSubdir, spec.stampName);
		fs.utimesSync(stamp, 0, 0);
		const request = mock.method(globalThis, 'fetch', async () => { throw new Error('нет сети'); });

		assert.deepStrictEqual(await ensureReleaseComponent(baseDir, spec, 'token'), installed);
		assert.deepStrictEqual(await ensureReleaseComponent(baseDir, spec, 'token'), installed);
		assert.strictEqual(request.mock.callCount(), 1);
		await assert.rejects(ensureReleaseComponent(baseDir, spec, 'token', true), /нет сети/);
		assert.strictEqual(request.mock.callCount(), 2);
		fs.utimesSync(stamp, 0, 0);
		assert.deepStrictEqual(await ensureReleaseComponent(baseDir, spec, 'token'), installed);
		assert.strictEqual(request.mock.callCount(), 3);
	});

	test('файл, совпавший с описанием релиза, встаёт в кэш, без суммы и размера тоже', async () => {
		for (const described of [{ size, digest }, { size, digest: null }, {}]) {
			mock.method(globalThis, 'fetch', async (url: string) =>
				url.startsWith('https://api.github.com/') ? release([{ ...published[0], ...described }]) : new Response(content));
			const installed = await ensureReleaseComponent(baseDir, spec, 'token');
			assert.strictEqual(fs.readFileSync(installed.assetPath, 'utf8'), content);
			await clearReleaseCache(baseDir, spec);
			mock.restoreAll();
		}
	});

	test('загрузка заново: при неудаче остаётся прежняя версия, при успехе та же версия заменяется', async () => {
		const installed = await installReleaseAsset(baseDir, spec, { tag: 'v1.1.0', assetName: 'файл.bin', sourceFile });
		let download = (): Promise<Response> => Promise.reject(new Error('нет связи'));
		let api = (): Promise<Response> => Promise.reject(new Error('нет сети'));
		mock.method(globalThis, 'fetch', (url: string) => (url.startsWith('https://api.github.com/') ? api() : download()));

		await assert.rejects(ensureReleaseComponent(baseDir, spec, 'token', true), /нет сети/);
		assert.deepStrictEqual(await cachedReleaseComponent(baseDir, spec), installed);
		const empty = path.join(baseDir, 'пусто');
		await assert.rejects(ensureReleaseComponent(empty, spec, 'token', true), /нет сети/);
		assert.strictEqual(await cachedReleaseComponent(empty, spec), undefined);
		api = () => Promise.resolve(release(published));
		await assert.rejects(ensureReleaseComponent(baseDir, spec, 'token', true), /нет связи/);
		assert.deepStrictEqual(await cachedReleaseComponent(baseDir, spec), installed);
		assert.strictEqual(fs.readFileSync(installed.assetPath, 'utf8'), 'содержимое');

		download = () => Promise.resolve(new Response('загружено заново'));
		const refreshed = await ensureReleaseComponent(baseDir, spec, 'token', true);
		assert.strictEqual(fs.readFileSync(refreshed.assetPath, 'utf8'), 'загружено заново');
		assert.deepStrictEqual(await cachedReleaseComponent(baseDir, spec), refreshed);
		assert.strictEqual(versions().length, 1);
	});

	test('запоздалый ответ о версии не возвращает путь, заменённый другим окном', async () => {
		const install = { tag: 'v1.1.0', assetName: 'файл.bin', sourceFile };
		const first = await installReleaseAsset(baseDir, spec, install);
		fs.utimesSync(path.join(baseDir, spec.cacheSubdir, spec.stampName), 0, 0);
		let next: string | undefined;
		mock.method(globalThis, 'fetch', async () => {
			next = (await installReleaseAsset(baseDir, spec, { ...install, refresh: true })).assetPath;
			return release(published);
		});

		const current = await ensureReleaseComponent(baseDir, spec, 'token');

		assert.ok(next && next !== first.assetPath && fs.existsSync(next));
		assert.strictEqual(current.assetPath, next);
		assert.deepStrictEqual(await cachedReleaseComponent(baseDir, spec), current);
	});

	test('сбой установки той же версии заново оставляет прежнюю', async () => {
		const installed = await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });

		await assert.rejects(
			installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile: path.join(baseDir, 'нет'), refresh: true })
		);

		assert.deepStrictEqual(await cachedReleaseComponent(baseDir, spec), installed);
		assert.deepStrictEqual(versions(), ['v1.0.0']);
	});

	test('запущенная версия не перезаписывается: та же версия без штампа ложится рядом, прежняя остаётся целой', async function () {
		if (process.platform !== 'win32') {
			this.skip();
		}
		const first = await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });
		fs.rmSync(path.join(baseDir, spec.cacheSubdir, spec.stampName));
		fs.writeFileSync(sourceFile, 'новое содержимое', 'utf8');
		const held = fs.openSync(first.assetPath, 'r');
		try {
			const second = await installReleaseAsset(baseDir, spec, { tag: 'v1.0.0', assetName: 'файл.bin', sourceFile });

			assert.notStrictEqual(second.assetPath, first.assetPath);
			assert.deepStrictEqual(await cachedReleaseComponent(baseDir, spec), second);
			assert.strictEqual(fs.readFileSync(first.assetPath, 'utf8'), 'содержимое');
			assert.strictEqual(fs.readFileSync(second.assetPath, 'utf8'), 'новое содержимое');
		} finally {
			fs.closeSync(held);
		}
	});
});
