/**
 * Интеграционный прогон перекрытий профиля запуска: реальный VRunnerManager
 * на временном каталоге с .git/HEAD, env.json и env.local.json.
 *
 * Проверяется сквозной путь, которым пользуются команды vrunner:
 * getActiveEnvOverrideArgs (флаги к каждой команде), эффективные значения и
 * подстановка ${gitBranch} — включая переключение ветки без перезагрузки окна.
 */

import * as assert from 'node:assert';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { LOCAL_OVERRIDES_FILE } from '../../shared/envProfiles';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { writeLocalRunner } from '../fixtures/helpers/vrunnerStub';

/** Профиль env.json — файл vanessa-runner 2.x. */
async function runAsV2(vrunner: VRunnerManager, root: string, run: () => Promise<void>): Promise<void> {
	writeLocalRunner(root, '2.6.0');
	await vrunner.runWithProjectRoot(root, async () => {
		await vrunner.getVRunnerVersion();
		await run();
	});
}

function writeJson(root: string, fileName: string, data: unknown): void {
	fs.writeFileSync(path.join(root, fileName), JSON.stringify(data, null, 2), 'utf8');
}

function writeHead(root: string, content: string): void {
	fs.mkdirSync(path.join(root, '.git'), { recursive: true });
	fs.writeFileSync(path.join(root, '.git', 'HEAD'), content, 'utf8');
}

suite('перекрытия профиля запуска (интеграция)', () => {
	const roots: string[] = [];
	const vrunner = VRunnerManager.getInstance();

	function makeProject(): string {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'envOverrides-test-'));
		roots.push(root);
		return root;
	}

	suiteSetup(async () => {
		// временные параметры из workspaceState тестового профиля не должны
		// влиять на ожидаемые флаги
		await vrunner.setActiveEnvOverrides(undefined);
	});

	suiteTeardown(() => {
		for (const root of roots) {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	test('${gitBranch} из профиля материализуется флагом с подставленной веткой', async () => {
		const root = makeProject();
		writeHead(root, 'ref: refs/heads/feature/RS-123\n');
		writeJson(root, 'env.json', { default: { '--ibconnection': '/F./build/${gitBranch}', '--v8version': '8.3.27' } });

		await runAsV2(vrunner, root, async () => {
			assert.strictEqual(vrunner.getGitBranchDirName(), 'feature-RS-123');
			// значение с переменной — флагом, значение без переменной — нет
			assert.deepStrictEqual(
				vrunner.getActiveEnvOverrideArgs(),
				['--ibconnection', '/F./build/feature-RS-123']
			);
			// чтение опций профиля тоже возвращает подставленное значение
			assert.strictEqual(vrunner.readActiveProfileSettingSync('ibconnection'), '/F./build/feature-RS-123');
			assert.strictEqual(await vrunner.getActiveIbConnectionValue(), '/F./build/feature-RS-123');
			assert.strictEqual(await vrunner.getActiveV8Version(), '8.3.27');
		});
	});

	test('переключение ветки подхватывается следующим вызовом, без перезагрузки', async () => {
		const root = makeProject();
		writeHead(root, 'ref: refs/heads/dev\n');
		writeJson(root, 'env.json', { default: { '--ibconnection': '/F./build/${gitBranch}' } });

		await runAsV2(vrunner, root, async () => {
			assert.deepStrictEqual(vrunner.getActiveEnvOverrideArgs(), ['--ibconnection', '/F./build/dev']);

			writeHead(root, 'ref: refs/heads/hotfix/x\n');
			assert.deepStrictEqual(vrunner.getActiveEnvOverrideArgs(), ['--ibconnection', '/F./build/hotfix-x']);

			// отсоединённый HEAD — первые 8 символов хэша
			writeHead(root, 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678\n');
			assert.deepStrictEqual(vrunner.getActiveEnvOverrideArgs(), ['--ibconnection', '/F./build/a1b2c3d4']);
		});
	});

	test('env.local.json перекрывает профиль и читается на лету', async () => {
		const root = makeProject();
		writeHead(root, 'ref: refs/heads/main\n');
		writeJson(root, 'env.json', { default: { '--ibconnection': '/F./build/${gitBranch}' } });
		writeJson(root, LOCAL_OVERRIDES_FILE, { '--ibconnection': '/F./build/local-${gitBranch}', '--db-user': 'admin' });

		await runAsV2(vrunner, root, async () => {
			assert.strictEqual(vrunner.hasLocalEnvOverrides(), true);
			// приоритет env.local.json над профилем, переменная работает и в нём
			assert.deepStrictEqual(
				vrunner.getActiveEnvOverrideArgs(),
				['--ibconnection', '/F./build/local-main', '--db-user', 'admin']
			);

			// правка файла (git-хук) действует сразу
			writeJson(root, LOCAL_OVERRIDES_FILE, { '--db-user': 'ci' });
			assert.deepStrictEqual(
				vrunner.getActiveEnvOverrideArgs(),
				['--ibconnection', '/F./build/main', '--db-user', 'ci']
			);

			// удаление файла возвращает чистый профиль
			fs.rmSync(path.join(root, LOCAL_OVERRIDES_FILE));
			assert.strictEqual(vrunner.hasLocalEnvOverrides(), false);
			assert.deepStrictEqual(vrunner.getActiveEnvOverrideArgs(), ['--ibconnection', '/F./build/main']);
		});
	});

	test('профиль без переменных не дублируется флагами', async () => {
		const root = makeProject();
		writeHead(root, 'ref: refs/heads/main\n');
		writeJson(root, 'env.json', { default: { '--ibconnection': '/F./build/ib', '--v8version': '8.3.27' } });

		await runAsV2(vrunner, root, async () => {
			assert.deepStrictEqual(vrunner.getActiveEnvOverrideArgs(), []);
			assert.strictEqual(vrunner.getEffectiveEnvOverrides(), undefined);
		});
	});

	test('env.local.json не появляется в списке профилей', async () => {
		const root = makeProject();
		writeJson(root, 'env.json', { default: {} });
		writeJson(root, 'env.dev.json', { default: {} });
		writeJson(root, LOCAL_OVERRIDES_FILE, { '--db-user': 'admin' });

		await runAsV2(vrunner, root, async () => {
			assert.deepStrictEqual(
				vrunner.discoverEnvProfiles().map((profile) => profile.fileName),
				['env.json', 'env.dev.json']
			);
		});
	});

	test('вне репозитория git значение остаётся сырым и команда не падает', async () => {
		const root = makeProject();
		writeJson(root, 'env.json', { default: { '--ibconnection': '/F./build/${gitBranch}' } });

		await runAsV2(vrunner, root, async () => {
			assert.strictEqual(vrunner.getGitBranchDirName(), undefined);
			assert.deepStrictEqual(
				vrunner.getActiveEnvOverrideArgs(),
				['--ibconnection', '/F./build/${gitBranch}']
			);
			assert.strictEqual(await vrunner.getActiveIbConnectionValue(), '/F./build/${gitBranch}');
		});
	});

	test('битый env.local.json не роняет команды и не даёт флагов', async () => {
		const root = makeProject();
		writeHead(root, 'ref: refs/heads/main\n');
		writeJson(root, 'env.json', { default: { '--ibconnection': '/F./build/ib' } });
		fs.writeFileSync(path.join(root, LOCAL_OVERRIDES_FILE), '{ не json', 'utf8');

		await runAsV2(vrunner, root, async () => {
			assert.strictEqual(vrunner.hasLocalEnvOverrides(), false);
			assert.deepStrictEqual(vrunner.getActiveEnvOverrideArgs(), []);
		});
	});
});

suite('строка подключения команды с явным файлом настроек', () => {
	const vrunner = VRunnerManager.getInstance();
	let root: string;

	setup(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'ibconnection-settings-'));
	});

	teardown(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	test('файл настроек вызова даёт свою базу, перекрытия активного профиля к нему не применяются', async () => {
		writeJson(root, 'env.json', { default: { '--ibconnection': '/F./build/ib' } });
		writeJson(root, 'env.dev.json', { default: { '--ibconnection': '/F./build/ib-dev' } });

		await runAsV2(vrunner, root, async () => {
			await vrunner.setActiveEnvOverrides({ ibConnection: '/F./build/временная' });
			try {
				assert.strictEqual(await vrunner.getIbConnectionValue(), '/F./build/временная');
				assert.strictEqual(await vrunner.getIbConnectionValue('env.dev.json'), '/F./build/ib-dev');
				assert.strictEqual(await vrunner.getIbConnectionValue('env.json'), '/F./build/ib');
				assert.strictEqual(await vrunner.getIbConnectionValue('env.нет.json'), '/F./build/ib');
			} finally {
				await vrunner.setActiveEnvOverrides(undefined);
			}
		});
	});

	for (const version of ['2.6.1', '3.1.0']) {
		test(`ссылка на файл vrunner ${version} учитывает профиль вызова и приоритет подключения`, async () => {
			const v3 = version.startsWith('3');
			const profile = v3 ? 'autumn-properties' : 'env';
			const source = fixturePath('launchProfiles', 'linked', v3 ? 'v3' : 'v2');
			const linked = path.join(root, 'tools', 'vrunner.json');
			const other = `${profile}.dev.json`;
			const qa = `${profile}.qa.json`;
			writeLocalRunner(root, version);
			fs.cpSync(fixturePath('launchProfiles', 'linked', 'HEAD'), path.join(root, '.git', 'HEAD'));
			fs.cpSync(source, root, { recursive: true });
			fs.copyFileSync(fixturePath('launchProfiles', `${profile}.bom.json`), path.join(root, other));

			await vrunner.runWithProjectRoot(root, async () => {
				const plan = async (file?: string, connection?: string) => {
					const [args] = await vrunner.planIntent({ kind: 'cf.loadFromSrc', src: 'src/cf', updateDb: false }, file, connection);
					const flags = args.filter((arg) => arg === '--ibconnection');
					assert.ok(flags.length <= 1, args.join(' '));
					if (flags.length) {
						const target = connection ?? await vrunner.getConfiguredIbConnection(file);
						assert.strictEqual(args[args.indexOf('--ibconnection') + 1], target);
					}
					return args;
				};
				assert.ok((await plan()).includes('/F./build/linked'));
				if (v3) {
					const [sessions] = await vrunner.planIntent({ kind: 'session.list' });
					assert.ok(!sessions.includes('--ibconnection'));
				}
				fs.copyFileSync(fixturePath('launchProfiles', 'environment', 'autumn-properties.json'), linked);
				assert.ok(!(await plan()).includes('--ibconnection'));
				fs.copyFileSync(path.join(source, 'tools', 'vrunner.qa.json'), linked);
				assert.ok((await plan()).includes('/F./qa-feature-ib'));
				fs.copyFileSync(fixturePath('launchProfiles', 'linked', LOCAL_OVERRIDES_FILE), path.join(root, LOCAL_OVERRIDES_FILE));
				assert.ok((await plan()).includes('/F./local'));
				await vrunner.setActiveEnvOverrides({ ibConnection: '/F./tmp' });
				try {
					const temporary = await plan();
					assert.ok(temporary.includes('/F./tmp') && temporary.includes('local-user') && temporary.includes('local-password'));
					assert.ok(!vrunner.consumePlanNotices().join('\n').includes('local-password'));
					const explicit = await plan(undefined, '/F./call');
					assert.ok(explicit.includes('/F./call') && !explicit.includes('--db-user') && !explicit.includes('--db-pwd'));
					const separate = await plan(other);
					assert.ok(separate.includes(other) && !separate.includes('--ibconnection') && !separate.includes('local-user'));
					fs.copyFileSync(path.join(source, 'tools', 'vrunner.json'), linked);
					assert.ok((await plan(qa)).includes('/F./qa-feature-ib'));
					assert.ok((await plan(qa, '/F./call')).includes('/F./call'));
				} finally {
					await vrunner.setActiveEnvOverrides(undefined);
				}
			});
		});
	}

	test('строка подключения не задана, пока её нет ни в профиле, ни в перекрытиях', async () => {
		writeJson(root, 'env.json', { default: { '--v8version': '8.3.27' } });

		await runAsV2(vrunner, root, async () => {
			assert.strictEqual(await vrunner.getConfiguredIbConnection(), undefined);
			assert.strictEqual(await vrunner.getIbConnectionValue(), '/F./build/ib');
			await vrunner.setActiveEnvOverrides({ ibConnection: '/F./build/временная' });
			try {
				assert.strictEqual(await vrunner.getConfiguredIbConnection(), '/F./build/временная');
				assert.strictEqual(await vrunner.getConfiguredIbConnection('env.json'), undefined);
			} finally {
				await vrunner.setActiveEnvOverrides(undefined);
			}
		});
	});
});
