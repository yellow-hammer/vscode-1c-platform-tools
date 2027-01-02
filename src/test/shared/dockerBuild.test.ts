import * as assert from 'node:assert';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { readTemplate } from '../../features/serviceFiles/templates';
import { dockerfile, dockerVersions, ensureDockerfile, localDockerImage } from '../../shared/dockerBuild';
import { dockerBuildArgs } from '../../utils/commandUtils';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('Локальная сборка Docker', () => {
	const root = fixturePath('workspaceProjects', 'docker');
	const source = async (name: string) => (await fs.readFile(path.join(root, name), 'utf8')).replaceAll('\r\n', '\n');
	let template: string;
	let platform: string;
	let edt: string;

	suiteSetup(async () => {
		template = await readTemplate(path.resolve(__dirname, '../../..'), 'Dockerfile.template');
		platform = JSON.parse(await source('autumn-properties.qa.json')).vrunner.v8version;
		edt = JSON.parse(await source('settings.json'))['1c-platform-tools.edt.version'];
	});

	test('разные проекты с одинаковым именем не заменяют образы друг друга', () => {
		const tag = localDockerImage('first/project');
		assert.strictEqual(localDockerImage('first/./project'), tag);
		assert.notStrictEqual(localDockerImage('second/project'), tag);
	});

	test('Dockerfile и аргументы совпадают со сборкой по профилю, настройкам и packagedef', async () => {
		const versions = await dockerVersions(root, platform, edt);
		assert.strictEqual(dockerfile(template, versions), await source('Dockerfile'));
		assert.deepStrictEqual(dockerBuildArgs('1cpt-local:project', versions), (await source('build.args')).trim().split(' '));
	});

	test('проект без EDT и версии vrunner передаёт только платформу и движок', async () => {
		const versions = await dockerVersions(fixturePath('depos', 'project'), platform, '');
		assert.deepStrictEqual(Object.keys(versions), ['PLATFORM_VERSION', 'ONESCRIPT_VERSION']);
		const file = dockerfile(template, versions);
		assert.ok(!file.includes('EDT_VERSION') && !file.includes('--from=edt') && !file.includes('{{'));
	});

	test('без версии движка или с многострочным тегом не начинаем сборку', async () => {
		await assert.rejects(dockerVersions(fixturePath('settingsLayers'), platform, ''), /ВерсияСреды/);
		await assert.rejects(dockerVersions(root, platform + '\n' + platform, edt), /PLATFORM_VERSION/);
		await assert.rejects(dockerVersions(root, platform, edt + '\n' + edt), /EDT_VERSION/);
	});

	test('для исходников EDT без edt.version используется тег latest', async () => {
		const cwd = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-edt-'));
		try {
			await fs.copyFile(path.join(root, 'packagedef'), path.join(cwd, 'packagedef'));
			await fs.cp(fixturePath('projectLayout', 'edt-workspace', 'учёт'), path.join(cwd, 'учёт'), { recursive: true });
			assert.strictEqual((await dockerVersions(cwd, platform, '')).EDT_VERSION, 'latest');
		} finally {
			await fs.rm(cwd, { recursive: true, force: true });
		}
	});

	test('повторная сборка обновляет шаблон и сохраняет пользовательский Dockerfile', async () => {
		const cwd = await fs.mkdtemp(path.join(os.tmpdir(), '1cpt-build-'));
		try {
			const file = path.join(cwd, 'Dockerfile');
			const first = await dockerVersions(fixturePath('depos', 'project'), platform, '');
			const next = await dockerVersions(root, platform, edt);
			await ensureDockerfile(cwd, template, first);
			assert.strictEqual(await fs.readFile(file, 'utf8'), dockerfile(template, first));
			await ensureDockerfile(cwd, template, next);
			assert.strictEqual(await fs.readFile(file, 'utf8'), await source('Dockerfile'));
			const custom = await source('Dockerfile.custom');
			await fs.writeFile(file, custom);
			await ensureDockerfile(cwd, template, first);
			assert.strictEqual(await fs.readFile(file, 'utf8'), custom);
		} finally {
			await fs.rm(cwd, { recursive: true, force: true });
		}
	});
});
