/**
 * Дерево зависимостей OneScript и разбор отчётов depos.
 * Запуск: npm run test:node
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import {
	dependencyInsight,
	forgetDependencyInsight,
	forgetIfManifestChanged,
	rememberDependencyDoctor,
} from '../../features/dependencies/dependencyInsight';
import { parseDeposError, parseDeposReport } from '../../features/dependencies/deposReport';
import {
	buildDependencyForest,
	dependencyReport,
	dependencySummary,
	dependencyTooltip,
	dependencyVersionLabel,
	flattenDependencyNodes,
} from '../../features/dependencies/dependencyModel';
import { readInstalledPackages } from '../../features/dependencies/installedPackages';
import { parsePackagedef } from '../../shared/packagedef';

function repositoryRoot(): string {
	let dir = __dirname;
	while (!fs.existsSync(path.join(dir, 'package.json'))) {
		const parent = path.dirname(dir);
		if (parent === dir) {
			throw new Error('Не найден корень репозитория');
		}
		dir = parent;
	}
	return dir;
}

const ROOT = path.join(repositoryRoot(), 'src', 'test', 'fixtures', 'depos');
const PROJECT = path.join(ROOT, 'project');

function fixture(name: string): string {
	return fs.readFileSync(path.join(ROOT, name), 'utf8');
}

function manifest(project: string) {
	return parsePackagedef(fixture(`${project}/packagedef`)).dependencies;
}

describe('зависимости OneScript', () => {
	test('установленные пакеты читаются из opm-metadata, bin пропускается', () => {
		const packages = readInstalledPackages(PROJECT);
		assert.deepEqual(packages.map((item) => item.name), ['autumn', 'entity', 'logos', 'stray']);
		const autumn = packages.find((item) => item.name === 'autumn');
		assert.equal(autumn?.version, '5.0.0');
		assert.deepEqual(autumn?.dependencies.map((item) => item.name), ['entity', 'logos']);
		assert.equal(autumn?.dependencies.find((item) => item.name === 'logos')?.dev, true);
		const logos = packages.find((item) => item.name === 'logos');
		assert.equal(logos?.dependencies[0]?.name, 'strings');
		assert.equal(logos?.dependencies[0]?.version, '0.4.0');
	});

	test('каталог без opm-metadata в список не попадает', () => {
		assert.deepEqual(readInstalledPackages(path.join(ROOT, 'missing')), []);
	});

	test('дерево разделяет прямые, транзитивные и дополнительно установленные пакеты', () => {
		const forest = buildDependencyForest(manifest('project'), readInstalledPackages(PROJECT), new Map());
		assert.deepEqual(forest.packages.map((item) => item.name), ['autumn', 'oneunit']);
		const [autumn, oneunit] = forest.packages;
		assert.deepEqual(autumn.children.map((item) => item.name), ['entity', 'logos']);
		assert.deepEqual(autumn.children[0].via, ['autumn']);
		assert.equal(autumn.children[0].direct, false);
		assert.equal(autumn.children[1].dev, true);
		assert.equal(oneunit.dev, true);
		assert.equal(dependencyVersionLabel(oneunit), 'для разработки');
		assert.deepEqual(forest.extra.map((item) => item.name), ['stray']);
		assert.deepEqual(dependencyReport(forest).find((item) => item.name === 'entity')?.via, ['autumn']);
	});

	test('check предлагает поднять минимум даже при уже установленной новой версии', () => {
		const check = parseDeposReport('check', fixture('check.json'), 0);
		assert.ok(check?.command === 'check');
		assert.equal(check.engineVersion, '2.0.0');
		const forest = buildDependencyForest(manifest('ip'), readInstalledPackages(path.join(ROOT, 'ip')), check.updates);
		const errors = forest.packages[0];
		assert.equal(errors.installed, '0.3.0');
		assert.equal(dependencyVersionLabel(errors), '0.2.0 → 0.3.0');
		assert.match(dependencyTooltip(errors), /OneScript 2\.0\.0/);
		const packages = dependencyReport(forest);
		const oneunit = packages.find((item) => item.name === 'oneunit');
		assert.ok(oneunit);
		assert.deepEqual(oneunit.problems, []);
		assert.equal(oneunit.diagnostics, undefined);
		const updates = packages.filter((item) => item.available !== undefined);
		assert.deepEqual(updates.map((item) => item.name), ['errors']);
		assert.equal(updates[0].available, '0.3.0');
	});

	test('check дополняет дерево при вычисляемом имени зависимости', () => {
		const check = parseDeposReport('check', fixture('check-dynamic.json'), 0);
		assert.ok(check?.command === 'check');
		const forest = buildDependencyForest(manifest('dynamic'), [], check.updates);
		assert.equal(forest.packages[0].name, 'fs');
		assert.equal(forest.packages[0].check?.available, '1.2.0');
	});

	test('check различает пропущенную проверку и неразрешённую зависимость', () => {
		for (const [project, file, name, status, label] of [
			['1commands', 'check-unresolved.json', 'semver', 'unresolved', /не удалось подобрать версию/],
			['snapshot', 'check-snapshot.json', 'local-package', 'notChecked', /пропущен/],
		] as const) {
			const check = parseDeposReport('check', fixture(file), 0);
			assert.ok(check?.command === 'check');
			const forest = buildDependencyForest(manifest(project), [], check.updates);
			const node = forest.packages.find((item) => item.name === name);
			assert.ok(node);
			assert.match(dependencyVersionLabel(node), label);
			assert.equal(dependencyReport(forest).find((item) => item.name === name)?.resolutionStatus, status);
			assert.match(dependencySummary(flattenDependencyNodes(forest), { checked: true, diagnosed: false }), label);
		}
	});

	test('doctor --strict возвращает findings с кодом 1 и все замечания по одному пакету', () => {
		const body = fixture('doctor.json');
		const doctor = parseDeposReport('doctor', body, 1);
		assert.ok(doctor?.command === 'doctor');
		assert.deepEqual(doctor.summary, { errorCount: 1, warningCount: 1, recommendationCount: 1 });
		const forest = buildDependencyForest(manifest('ip'), [], new Map(), doctor.problems);
		const packages = dependencyReport(forest);
		assert.deepEqual(packages.filter((item) => item.problems.length > 0).map((item) => item.name), ['oneunit']);
		const oneunit = packages.find((item) => item.name === 'oneunit');
		assert.deepEqual(oneunit?.problems, ['не используется в коде', 'не установлен']);
		assert.deepEqual(oneunit?.diagnostics?.map((item) => item.severity), ['warning', 'error']);
		const asserts = packages.find((item) => item.name === 'asserts');
		assert.deepEqual(asserts?.hints, ['нет пометки о транзитивности']);
		assert.match(asserts?.diagnostics?.[0].detail ?? '', /errors → logos → asserts/);
		assert.equal(parseDeposReport('doctor', body, 2), undefined);
		assert.equal(parseDeposReport('doctor', fixture('doctor-empty.json'), 1), undefined);
	});

	test('после отката packagedef диагностика сохраняется, после правки сбрасывается', (t) => {
		const doctor = parseDeposReport('doctor', fixture('doctor.json'), 1);
		assert.ok(doctor?.command === 'doctor');
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depos-'));
		t.after(() => {
			forgetDependencyInsight(root);
			fs.rmSync(root, { recursive: true, force: true });
		});
		const file = path.join(root, 'packagedef');
		const original = path.join(ROOT, 'ip', 'packagedef');
		fs.copyFileSync(original, file);
		rememberDependencyDoctor(root, doctor.problems);
		fs.copyFileSync(original, file);
		forgetIfManifestChanged(root);
		assert.equal(dependencyInsight(root)?.problems, doctor.problems);
		fs.copyFileSync(path.join(PROJECT, 'packagedef'), file);
		forgetIfManifestChanged(root);
		assert.equal(dependencyInsight(root), undefined);
	});

	test('doctor сохраняет коды дубликата и использования dev-зависимости в рабочем коде', () => {
		const doctor = parseDeposReport('doctor', fixture('doctor-usage.json'), 0);
		assert.ok(doctor?.command === 'doctor');
		const duplicate = doctor.problems.get('duplicate')?.problems[0];
		assert.equal(duplicate?.code, 'dependency.duplicate_declaration');
		assert.match(duplicate?.detail ?? '', /Строка 4/);
		assert.equal(doctor.problems.get('dev_in_prod')?.problems[0].code, 'dependency.development_used_in_production');
	});

	test('doctor различает использование необъявленного пакета в коде и тестах', () => {
		const doctor = parseDeposReport('doctor', fixture('doctor-context.json'), 0);
		assert.ok(doctor?.command === 'doctor');
		const forest = buildDependencyForest([], [], new Map(), doctor.problems);
		assert.equal(forest.notes.length, 1);
		assert.match(dependencyTooltip(forest.notes[0]), /нет в зависимостях для разработки/);
		assert.deepEqual(dependencyReport(forest)[0].diagnostics?.map((item) => item.isDev), [false, true]);
	});

	test('повреждённый пакет не помечается как отсутствующий', () => {
		const doctor = parseDeposReport('doctor', fixture('doctor-corrupted.json'), 0);
		assert.ok(doctor?.command === 'doctor');
		const forest = buildDependencyForest(manifest('broken'), [], new Map(), doctor.problems);
		const damaged = forest.packages.find((item) => item.name === 'missing-metadata');
		assert.ok(damaged);
		assert.deepEqual(damaged.problems.map((item) => item.code), ['package.corrupted']);
		assert.equal(dependencyVersionLabel(damaged), 'повреждён');
	});

	test('upgrade возвращает записанные версии отдельно от неразрешённых зависимостей', () => {
		const report = parseDeposReport('upgrade', fixture('upgrade.json'), 0);
		assert.ok(report?.command === 'upgrade' && report.modified);
		assert.deepEqual(report.updates, [{ name: 'native-errors', dev: false, from: '0.1.0', to: '0.2.0' }]);
		assert.deepEqual(report.unresolvedDependencies, [{ packageName: 'autumn', isDev: false }]);
	});

	test('пустые отчёты всех команд допустимы', () => {
		const check = parseDeposReport('check', fixture('check-empty.json'), 0);
		const doctor = parseDeposReport('doctor', fixture('doctor-empty.json'), 0);
		const upgrade = parseDeposReport('upgrade', fixture('upgrade-empty.json'), 0);
		assert.ok(check?.command === 'check' && check.updates.size === 0);
		assert.ok(doctor?.command === 'doctor' && doctor.problems.size === 0);
		assert.ok(upgrade?.command === 'upgrade' && !upgrade.modified);
	});

	test('отсутствующий или оборванный отчёт upgrade не означает отсутствие изменений', () => {
		assert.equal(parseDeposReport('upgrade', undefined, 0), undefined);
		assert.equal(parseDeposReport('upgrade', fixture('upgrade.json').slice(0, -5), 0), undefined);
	});

	test('отчёт другой команды, версии схемы или статуса отклоняется', () => {
		const body = fixture('check.json');
		assert.equal(parseDeposReport('upgrade', body, 0), undefined);
		assert.equal(parseDeposReport('check', body.replace('"updateCount": 1', '"updateCount": 0'), 0), undefined);
		assert.equal(parseDeposReport('check', body.replace('"schemaVersion": 1', '"schemaVersion": 2'), 0), undefined);
		assert.equal(parseDeposReport('check', body.replace('"ok"', '"findings"'), 1), undefined);
		assert.equal(parseDeposReport('check', body.replace('"updateAvailable": true', '"updateAvailable": null'), 0), undefined);
	});

	test('структурированная ошибка stdout содержит причину, при сбое восстановления есть путь к копии', () => {
		const error = parseDeposError('check', fixture('check-error.json'));
		assert.equal(error?.code, 'depos.engine.version_invalid');
		assert.match(error?.message ?? '', /Некорректная версия OneScript/);
		const restore = parseDeposError('upgrade', fixture('restore-failed.json'));
		assert.match(restore?.message ?? '', /Состояние файла неизвестно.*packagedef_backup/);
	});
});
