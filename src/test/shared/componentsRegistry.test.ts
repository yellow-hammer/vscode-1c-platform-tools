import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { ZipFile } from 'yazl';
import { adapterRid } from '../../features/debug/onecDebugAdapterBootstrap';
import { COMPONENTS, describeComponentState, readComponentStates, updateComponents } from '../../shared/componentsRegistry';
import { fixturePath } from '../fixtures/helpers/fixturePath';

const EXTENSION_ROOT = path.resolve(__dirname, '../../..');

/** Объявленные в package.json настройки расширения. */
function declaredSettings(): Set<string> {
	const pkg = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, 'package.json'), 'utf8')) as {
		contributes: { configuration: { properties: Record<string, unknown> } | { properties: Record<string, unknown> }[] };
	};
	const sections = Array.isArray(pkg.contributes.configuration)
		? pkg.contributes.configuration
		: [pkg.contributes.configuration];
	const keys = new Set<string>();
	for (const section of sections) {
		for (const key of Object.keys(section.properties)) {
			keys.add(key.replace(/^1c-platform-tools\./, ''));
		}
	}
	return keys;
}

suite('реестр внешних компонентов', () => {
	test('идентификаторы и названия не повторяются', () => {
		assert.strictEqual(new Set(COMPONENTS.map((c) => c.id)).size, COMPONENTS.length, 'повтор id');
		assert.strictEqual(new Set(COMPONENTS.map((c) => c.title)).size, COMPONENTS.length, 'повтор названия');
	});

	test('название говорит, что это за компонент', () => {
		for (const component of COMPONENTS) {
			assert.ok(component.title.length > 4, `слишком короткое название: ${component.title}`);
			assert.match(component.title, /\(|\s/, `название без пояснения: ${component.title}`);
		}
	});

	test('названные настройки объявлены в package.json', () => {
		const declared = declaredSettings();
		for (const component of COMPONENTS) {
			assert.ok(declared.has(component.pathSetting), `нет настройки ${component.pathSetting} (${component.id})`);
			assert.ok(declared.has(component.autoloadSetting), `нет настройки ${component.autoloadSetting} (${component.id})`);
		}
	});

	test('подпись состояния показывает версию и особые настройки', () => {
		const spec = COMPONENTS[0];
		assert.strictEqual(
			describeComponentState({ spec, version: 'v1.2.3', overridden: false, autoloadOff: false }),
			'v1.2.3'
		);
		assert.strictEqual(
			describeComponentState({ spec, version: undefined, overridden: false, autoloadOff: false }),
			'не загружен'
		);
		assert.strictEqual(
			describeComponentState({ spec, version: 'v1.2.3', overridden: true, autoloadOff: true }),
			`v1.2.3 · свой путь: ${spec.pathSetting} · автозагрузка выключена`
		);
	});
});

suite('загрузка внешних компонентов заново', () => {
	const JRE_FIXTURE = fixturePath('portableJre');
	let base: string;
	let context: vscode.ExtensionContext;

	async function writeZip(file: string, add: (zip: ZipFile) => void): Promise<void> {
		const zip = new ZipFile();
		add(zip);
		zip.end();
		await new Promise<void>((resolve, reject) => {
			zip.outputStream.pipe(fs.createWriteStream(file)).on('close', resolve).on('error', reject);
		});
	}

	/** Кладёт компонент в кэш так, будто его только что проверили. */
	function stamp(subdir: string, name: string, assetName: string, assetPath: string): void {
		fs.writeFileSync(
			path.join(base, subdir, name),
			JSON.stringify({ tag: 'v1.0.0', assetName, assetPath })
		);
	}

	function putJre(version: number): string {
		const root = path.join(base, `jre-temurin-${version}`);
		const dir = path.join(root, `${process.pid}-old`);
		fs.cpSync(JRE_FIXTURE, dir, { recursive: true });
		const java = path.join(dir, 'jdk-21.0.0+1-jre', 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
		fs.writeFileSync(path.join(root, '.java-path'), java);
		return java;
	}

	setup(async () => {
		base = fs.mkdtempSync(path.join(os.tmpdir(), 'components-update-'));
		context = { globalStorageUri: vscode.Uri.file(base) } as vscode.ExtensionContext;
		for (const subdir of ['onec-debug-adapter', 'md-sparrow', 'ovm', 'allure']) {
			fs.mkdirSync(path.join(base, subdir, 'v1.0.0'), { recursive: true });
		}
		const adapter = path.join(base, 'onec-debug-adapter', 'v1.0.0');
		fs.writeFileSync(path.join(adapter, 'OnecDebugAdapter.dll'), '');
		const rid = adapterRid();
		stamp('onec-debug-adapter', '.dap-info.json', `onec-debug-adapter-${rid ? `${rid}-` : ''}v1.0.0.zip`, adapter);
		const jar = path.join(base, 'md-sparrow', 'v1.0.0', 'md-sparrow-1.0.0-all.jar');
		await writeZip(jar, (zip) =>
			zip.addBuffer(Buffer.from('Manifest-Version: 1.0\r\nX-Required-Java-Version: 25\r\n\r\n'), 'META-INF/MANIFEST.MF'));
		stamp('md-sparrow', '.jar-info.json', path.basename(jar), jar);
		const ovm = path.join(base, 'ovm', 'v1.0.0', 'ovm.exe');
		fs.writeFileSync(ovm, '');
		stamp('ovm', '.ovm.json', 'ovm.exe', ovm);
		const allure = path.join(base, 'allure', 'v1.0.0');
		fs.mkdirSync(path.join(allure, 'bin'));
		fs.writeFileSync(path.join(allure, 'bin', process.platform === 'win32' ? 'allure.bat' : 'allure'), '');
		stamp('allure', '.allure.json', 'allure-1.0.0.zip', allure);
		putJre(25);
	});

	teardown(() => {
		mock.restoreAll();
		fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 });
	});

	for (const component of COMPONENTS) {
		test(`без сети остаётся в работе: ${component.id}`, async () => {
			mock.method(globalThis, 'fetch', () => Promise.reject(new Error('нет сети')));
			const before = await component.cachePath(context);
			assert.ok(before, 'компонент не найден в кэше');

			await assert.rejects(component.download(context, true), /нет сети/);

			assert.strictEqual(await component.cachePath(context), before);
			assert.ok(fs.existsSync(before));
		});
	}

	for (const [id, file] of [
		['adapter', adapterRid() ? `onec-debug-adapter-${adapterRid()}-v1.0.0.zip` : 'onec-debug-adapter-v1.0.0.zip'],
		['metadataTree', 'md-sparrow-1.0.0-all.jar'],
		['allure', 'allure-1.0.0.zip'],
	]) {
		test(`архив без нужных файлов не вытесняет рабочую копию: ${id}`, async () => {
			const component = COMPONENTS.find((item) => item.id === id);
			assert.ok(component);
			const before = await component.cachePath(context);
			assert.ok(before);
			const archive = path.join(base, file);
			await writeZip(archive, (zip) => zip.addBuffer(Buffer.from('test'), 'readme.txt'));
			const data = new Uint8Array(fs.readFileSync(archive));
			mock.method(globalThis, 'fetch', async (url: string) => url.startsWith('https://api.github.com/')
				? Response.json({ tag_name: 'v1.0.0', assets: [{ name: file, size: data.length, browser_download_url: 'https://example.invalid/file' }] })
				: new Response(data));

			await assert.rejects(component.download(context, true));

			assert.strictEqual(await component.cachePath(context), before);
			assert.ok(fs.existsSync(before));
		});
	}

	async function jreArchive(): Promise<Uint8Array<ArrayBuffer>> {
		const archive = path.join(base, 'архив');
		if (process.platform === 'win32') {
			await writeZip(archive, (zip) =>
				zip.addFile(path.join(JRE_FIXTURE, 'jdk-21.0.0+1-jre/bin/java.exe'), 'jdk-25.0.0+1-jre/bin/java.exe'));
		} else {
			execFileSync('tar', ['-czf', archive, '-C', JRE_FIXTURE, '.']);
		}
		return new Uint8Array(fs.readFileSync(archive));
	}

	test('обновление дерева и Java с пустым кэшем загружает JAR только один раз', async () => {
		const name = 'md-sparrow-1.0.0-all.jar';
		const jar = new Uint8Array(fs.readFileSync(path.join(base, 'md-sparrow', 'v1.0.0', name)));
		const jre = await jreArchive();
		const empty = { globalStorageUri: vscode.Uri.file(path.join(base, 'пусто')) } as vscode.ExtensionContext;
		const selected = (await readComponentStates(empty)).filter(({ spec }) => spec.id === 'jre' || spec.id === 'metadataTree');
		let downloads = 0;
		mock.method(globalThis, 'fetch', async (url: string) => {
			if (url.startsWith('https://api.github.com/')) {
				return Response.json({ tag_name: 'v1.0.0', assets: [{ name, browser_download_url: 'https://example.invalid/file' }] });
			}
			if (url === 'https://example.invalid/file') {
				downloads++;
				return new Response(jar);
			}
			return new Response(jre);
		});

		const { updated, failed } = await updateComponents(empty, selected, { report() {} });

		assert.deepStrictEqual(failed, []);
		assert.strictEqual(updated.length, 2);
		assert.strictEqual(downloads, 1);
		for (const spec of updated) {
			assert.ok(await spec.cachePath(empty));
		}
	});

	test('при отказе загрузки JAR без кэша Java не повторяет запрос, а OVM обновляется', async () => {
		const empty = { globalStorageUri: vscode.Uri.file(path.join(base, 'пусто')) } as vscode.ExtensionContext;
		const selected = (await readComponentStates(empty)).filter(({ spec }) => ['jre', 'metadataTree', 'ovm'].includes(spec.id));
		let requests = 0;
		mock.method(globalThis, 'fetch', async (url: string) => {
			if (url.includes('/md-sparrow/')) {
				requests++;
				throw new Error('нет сети');
			}
			if (url.includes('/ovm/')) {
				return Response.json({ tag_name: 'v1.0.0', assets: [{ name: 'ovm.exe', browser_download_url: 'https://example.invalid/file' }] });
			}
			return new Response('ovm');
		});

		const { updated, failed } = await updateComponents(empty, selected, { report() {} });

		assert.strictEqual(requests, 1);
		assert.deepStrictEqual(updated.map((spec) => spec.id), ['ovm']);
		assert.ok(await updated[0].cachePath(empty));
		assert.deepStrictEqual(new Set(failed.map(({ state }) => state.spec.id)), new Set(['jre', 'metadataTree']));
	});

	test('новая JRE сменяет прежнюю и убирает JRE других версий Java', async () => {
		const jre = COMPONENTS.find((component) => component.id === 'jre');
		assert.ok(jre);
		putJre(21);
		const before = await jre.cachePath(context);
		const archive = await jreArchive();
		mock.method(globalThis, 'fetch', async () => new Response(archive));

		await jre.download(context, true);

		const after = await jre.cachePath(context);
		assert.ok(after && after !== before);
		assert.ok(before && !fs.existsSync(before));
		assert.ok(!fs.existsSync(path.join(base, 'jre-temurin-21', '.java-path')));
	});
});
