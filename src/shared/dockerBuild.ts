/** Dockerfile и тег локальной сборки проекта. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { readPackageManifest } from './oneScriptLayout';
import { directoryKey, resolveProjectLayout } from './projectLayout';

/** Свой тег для каждого каталога, чтобы сборка не заменила образ из реестра. */
export function localDockerImage(root: string): string {
	const key = createHash('sha256').update(directoryKey(root)).digest('hex').slice(0, 12);
	return `1cpt-local:${key}`;
}

/** Версии для Dockerfile и аргументов сборки берём только из проекта. */
export async function dockerVersions(root: string, platform: string, edt: string): Promise<Record<string, string>> {
	const manifest = readPackageManifest(root);
	const engine = manifest?.engineVersion?.trim();
	if (!manifest || !engine) {
		throw new Error('Укажите версию OneScript в ВерсияСреды файла packagedef.');
	}
	const versions: Record<string, string> = { PLATFORM_VERSION: platform, ONESCRIPT_VERSION: engine };
	const runner = manifest.dependencies.find(dep => dep.name.toLowerCase() === 'vanessa-runner')?.version?.trim();
	if (runner) {
		versions.VRUNNER_VERSION = runner;
	}
	if (!edt) {
		const layout = await resolveProjectLayout(root);
		const roots = [layout.configuration, ...layout.extensions, ...layout.testExtensions, ...layout.others];
		if (layout.externals.length || roots.some(source => source?.format === 'edt')) {
			edt = 'latest';
		}
	}
	if (edt) {
		versions.EDT_VERSION = edt;
	}
	// Значения попадают в текст Dockerfile, в том числе из настроек рабочей области.
	for (const [key, version] of Object.entries(versions)) {
		if (!/^[\w][\w.-]{0,127}$/.test(version)) {
			throw new Error(`Проверьте версию для ${key}. Она должна быть допустимым тегом Docker.`);
		}
	}
	return versions;
}

/** Блоки EDT нужны только при сборке с 1cedtcli. */
export function dockerfile(template: string, versions: Record<string, string>): string {
	return template.replaceAll('\r\n', '\n')
		.replace(/{{#edt}}\n([\s\S]*?){{\/edt}}\n/g, versions.EDT_VERSION ? '$1' : '')
		.replace(/{{(\w+_VERSION)}}/g, (_, key: string) => versions[key] ?? '');
}

/** Обновляем только нетронутый шаблон. Своему Dockerfile проект передаёт версии через --build-arg. */
export async function ensureDockerfile(cwd: string, template: string, versions: Record<string, string>): Promise<void> {
	const file = path.join(cwd, 'Dockerfile');
	const generated = dockerfile(template, versions);
	if (existsSync(file)) {
		const current = (await fs.readFile(file, 'utf8')).replaceAll('\r\n', '\n');
		const defaults = Object.fromEntries([...current.matchAll(/^ARG (\w+_VERSION)=(.*)$/gm)].map(([, key, value]) => [key, value]));
		if (current === generated || current !== dockerfile(template, defaults)) {
			return;
		}
		await fs.writeFile(file, generated);
		return;
	}
	await fs.mkdir(cwd, { recursive: true });
	await fs.writeFile(file, generated, { flag: 'wx' });
}
