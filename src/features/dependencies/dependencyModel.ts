/**
 * Дерево зависимостей проекта OneScript.
 *
 * Прямые зависимости берутся из `packagedef`, связи — из `opm-metadata.xml`
 * установленных пакетов: дочерний пакет стоит под тем, кто его затянул.
 * Версии и замечания приходят из отчётов depos и накладываются сверху.
 * @module dependencyModel
 */

import type { PackageDependency } from '../../shared/packagedef';
import type { InstalledPackage } from './installedPackages';
import type { DeposPackageDiagnosis, DeposPackageProblem, DeposVersionUpdate } from './deposReport';

/** Узел дерева зависимостей. */
export interface DependencyNode {
	name: string;
	/** Прямая зависимость `packagedef`. */
	direct: boolean;
	/** Зависимость для разработки. */
	dev: boolean;
	/** Минимум из `packagedef`. */
	required?: string;
	/** Версия установленного пакета. */
	installed?: string;
	check?: DeposVersionUpdate;
	/** Прямые зависимости, из-за которых пакет оказался в проекте. */
	via: string[];
	problems: DeposPackageProblem[];
	children: DependencyNode[];
}

/** Прямые зависимости, прочие установленные и замечания без пакета в дереве. */
export interface DependencyForest {
	packages: DependencyNode[];
	extra: DependencyNode[];
	notes: DependencyNode[];
}

/** Что уже спрашивали у depos. */
export interface DependencyInsightState {
	checked: boolean;
	diagnosed: boolean;
}

/**
 * Собирает дерево: прямые зависимости, пакеты под тем, кто их затянул,
 * остальные установленные и замечания depos о пакетах вне дерева.
 *
 * @param declared - Зависимости из `packagedef`
 * @param installed - Пакеты из `oscript_modules`
 * @param updates - Отчёт `depos check`; пустая карта, если проверки не было
 * @param problems - Отчёт `depos doctor`, если диагностика выполнялась
 */
export function buildDependencyForest(
	declared: readonly PackageDependency[],
	installed: readonly InstalledPackage[],
	updates: ReadonlyMap<string, DeposVersionUpdate>,
	problems: ReadonlyMap<string, DeposPackageDiagnosis> = new Map(),
): DependencyForest {
	const declaredByKey = new Map<string, PackageDependency>();
	for (const dependency of declared) {
		declaredByKey.set(dependency.name.toLowerCase(), dependency);
	}
	// Depos вычисляет и те объявления, где имя или версия заданы выражением.
	for (const [key, dependency] of updates) {
		declaredByKey.set(key, dependency);
	}
	const installedByKey = new Map<string, InstalledPackage>();
	for (const pkg of installed) {
		installedByKey.set(pkg.name.toLowerCase(), pkg);
	}
	const parents = parentIndex(installedByKey);
	const displayName = new Map<string, string>();
	for (const [key, dependency] of declaredByKey) {
		displayName.set(key, dependency.name);
	}
	for (const [key, pkg] of installedByKey) {
		if (!displayName.has(key)) {
			displayName.set(key, pkg.name);
		}
	}

	const placed = new Map<string, DependencyNode>();
	const packages: DependencyNode[] = [];
	const declaredOrder = [...declaredByKey.values()].sort((left, right) => {
		if (left.dev !== right.dev) {
			return left.dev ? 1 : -1;
		}
		return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
	});
	for (const dependency of declaredOrder) {
		const key = dependency.name.toLowerCase();
		const node = makeNode(key, true, dependency.dev, declaredByKey, installedByKey, updates, problems, []);
		placed.set(key, node);
		packages.push(node);
	}

	let progressed = true;
	while (progressed) {
		progressed = false;
		for (const [key] of installedByKey) {
			if (placed.has(key)) {
				continue;
			}
			const parentKey = chooseParent(key, parents, placed, declaredByKey);
			if (parentKey === undefined) {
				continue;
			}
			const parentPackage = installedByKey.get(parentKey);
			const edge = parentPackage?.dependencies.find((item) => item.name.toLowerCase() === key);
			const node = makeNode(
				key,
				false,
				edge?.dev ?? false,
				declaredByKey,
				installedByKey,
				updates,
				problems,
				reachingDirects(key, parents, declaredByKey, displayName),
			);
			placed.get(parentKey)?.children.push(node);
			placed.set(key, node);
			progressed = true;
		}
	}
	for (const node of placed.values()) {
		node.children.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }));
	}

	const extra: DependencyNode[] = [];
	for (const [key, pkg] of installedByKey) {
		if (placed.has(key)) {
			continue;
		}
		extra.push(makeNode(key, false, false, declaredByKey, installedByKey, updates, problems, reachingDirects(key, parents, declaredByKey, displayName), pkg.name));
	}
	extra.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }));

	const notes: DependencyNode[] = [];
	for (const [key, diagnosis] of problems) {
		if (placed.has(key) || extra.some((node) => node.name.toLowerCase() === key)) {
			continue;
		}
		notes.push({
			name: diagnosis.name,
			direct: false,
			dev: diagnosis.problems.every((item) => item.isDev),
			via: [],
			problems: [...diagnosis.problems],
			children: [],
		});
	}
	notes.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }));
	return { packages, extra, notes };
}

/**
 * Подпись версии для строки дерева.
 *
 * @param node - Узел
 */
export function dependencyVersionLabel(node: DependencyNode): string {
	const parts: string[] = [];
	if (node.direct && node.dev) {
		parts.push('для разработки');
	}
	if (node.check?.available !== undefined && node.required !== undefined) {
		parts.push(`${node.required} → ${node.check.available}`);
	} else if (node.installed !== undefined) {
		parts.push(node.installed);
	}
	if (node.check?.resolutionStatus === 'unresolved') {
		parts.push('не удалось подобрать версию');
	} else if (node.check?.resolutionStatus === 'notChecked') {
		parts.push('проверка пропущена');
	}
	const problem = node.problems.find((item) => item.severity === 'error')
		?? node.problems.find((item) => item.severity === 'warning');
	if (problem !== undefined) {
		parts.push(problem.text);
	}
	return parts.join(' · ');
}

const SEVERITY_LABELS = {
	error: 'Ошибка',
	warning: 'Предупреждение',
	recommendation: 'Рекомендация',
};

/**
 * Подсказка узла: версии, откуда пришёл пакет и замечания.
 *
 * @param node - Узел
 */
export function dependencyTooltip(node: DependencyNode): string {
	const lines = [node.name];
	if (node.direct && node.dev) {
		lines.push('для разработки');
	}
	if (node.required !== undefined) {
		lines.push(`в packagedef: ${node.required}`);
	}
	if (node.installed !== undefined) {
		lines.push(`установлено: ${node.installed}`);
	}
	if (node.check?.engineVersion !== undefined) {
		lines.push(`подбор для OneScript ${node.check.engineVersion}`);
	}
	if (node.check?.available !== undefined) {
		lines.push(`доступно: ${node.check.available}`);
	}
	if (node.via.length > 0) {
		lines.push(`пришёл через: ${node.via.join(', ')}`);
	}
	for (const problem of node.problems) {
		lines.push('');
		lines.push(`${SEVERITY_LABELS[problem.severity]}: ${problem.text}`);
		if (problem.detail !== undefined) {
			lines.push(problem.detail);
		}
	}
	return lines.join('\n');
}

/**
 * Краткая сводка для папки пакетов.
 *
 * @param nodes - Все узлы дерева
 * @param state - Были ли уже проверка и диагностика
 */
export function dependencySummary(nodes: readonly DependencyNode[], state: DependencyInsightState): string {
	if (nodes.length === 0) {
		return 'Нет зависимостей';
	}
	const parts: string[] = [];
	const problems = nodes.flatMap((node) => node.problems);
	const errors = problems.filter((item) => item.severity === 'error').length;
	const warnings = problems.filter((item) => item.severity === 'warning').length;
	const recommendations = problems.length - errors - warnings;
	if (errors > 0) {
		parts.push(countLabel(errors, 'ошибка', 'ошибки', 'ошибок'));
	}
	if (warnings > 0) {
		parts.push(countLabel(warnings, 'предупреждение', 'предупреждения', 'предупреждений'));
	}
	if (recommendations > 0) {
		parts.push(countLabel(recommendations, 'рекомендация', 'рекомендации', 'рекомендаций'));
	}
	const outdated = nodes.filter((node) => node.check?.available !== undefined).length;
	const unresolved = nodes.filter((node) => node.check?.resolutionStatus === 'unresolved').length;
	const skipped = nodes.filter((node) => node.check?.resolutionStatus === 'notChecked').length;
	if (outdated > 0) {
		parts.push(`можно обновить: ${outdated}`);
	}
	if (unresolved > 0) {
		parts.push(`не удалось подобрать версию: ${unresolved}`);
	}
	if (skipped > 0) {
		parts.push(`пропущено: ${skipped}`);
	}
	if (parts.length > 0) {
		return parts.join(' · ');
	}
	if (state.checked) {
		return 'Зависимости актуальны';
	}
	if (state.diagnosed) {
		return 'Проблем не найдено';
	}
	return countLabel(nodes.length, 'пакет', 'пакета', 'пакетов');
}

/** Узлы леса в порядке обхода. */
export function flattenDependencyNodes(forest: DependencyForest): DependencyNode[] {
	const nodes: DependencyNode[] = [];
	const walk = (list: readonly DependencyNode[]): void => {
		for (const node of list) {
			nodes.push(node);
			walk(node.children);
		}
	};
	walk(forest.packages);
	walk(forest.extra);
	walk(forest.notes);
	return nodes;
}

/** Пакет для ответа агенту. */
export interface DependencyReportPackage {
	name: string;
	dev: boolean;
	direct: boolean;
	required?: string;
	installed?: string;
	available?: string;
	resolutionStatus?: DeposVersionUpdate['resolutionStatus'];
	diagnostics?: DeposPackageProblem[];
	via: string[];
	problems: string[];
	hints: string[];
}

/**
 * Плоский список для ответа команды.
 *
 * @param forest - Дерево
 */
export function dependencyReport(forest: DependencyForest): DependencyReportPackage[] {
	return flattenDependencyNodes(forest).map((node) => ({
		name: node.name,
		dev: node.dev,
		direct: node.direct,
		...(node.required !== undefined ? { required: node.required } : {}),
		...(node.installed !== undefined ? { installed: node.installed } : {}),
		...(node.check?.available !== undefined ? { available: node.check.available } : {}),
		...(node.check?.resolutionStatus !== undefined ? { resolutionStatus: node.check.resolutionStatus } : {}),
		...(node.problems.length > 0 ? { diagnostics: node.problems } : {}),
		via: node.via,
		problems: node.problems.filter((item) => item.severity !== 'recommendation').map((item) => item.text),
		hints: node.problems.filter((item) => item.severity === 'recommendation').map((item) => item.text),
	}));
}

function makeNode(
	key: string,
	direct: boolean,
	dev: boolean,
	declaredByKey: ReadonlyMap<string, PackageDependency>,
	installedByKey: ReadonlyMap<string, InstalledPackage>,
	updates: ReadonlyMap<string, DeposVersionUpdate>,
	problems: ReadonlyMap<string, DeposPackageDiagnosis>,
	via: string[],
	fallbackName?: string,
): DependencyNode {
	const declared = declaredByKey.get(key);
	const installed = installedByKey.get(key);
	return {
		name: declared?.name ?? installed?.name ?? fallbackName ?? key,
		direct,
		dev,
		...(declared?.version !== undefined ? { required: declared.version } : {}),
		...(installed?.version !== undefined ? { installed: installed.version } : {}),
		check: updates.get(key),
		via,
		problems: problems.get(key)?.problems ?? [],
		children: [],
	};
}

function parentIndex(installedByKey: ReadonlyMap<string, InstalledPackage>): Map<string, string[]> {
	const parents = new Map<string, string[]>();
	for (const [parentKey, pkg] of installedByKey) {
		for (const dependency of pkg.dependencies) {
			const child = dependency.name.toLowerCase();
			const list = parents.get(child) ?? [];
			if (!list.includes(parentKey)) {
				list.push(parentKey);
			}
			parents.set(child, list);
		}
	}
	return parents;
}

function chooseParent(
	key: string,
	parents: ReadonlyMap<string, readonly string[]>,
	placed: ReadonlyMap<string, DependencyNode>,
	declaredByKey: ReadonlyMap<string, PackageDependency>,
): string | undefined {
	const options = (parents.get(key) ?? []).filter((parent) => placed.has(parent));
	return options.find((parent) => declaredByKey.has(parent)) ?? options[0];
}

function reachingDirects(
	key: string,
	parents: ReadonlyMap<string, readonly string[]>,
	declaredByKey: ReadonlyMap<string, PackageDependency>,
	displayName: ReadonlyMap<string, string>,
): string[] {
	const found: string[] = [];
	const seen = new Set<string>();
	const queue = [...(parents.get(key) ?? [])];
	while (queue.length > 0) {
		const parent = queue.shift();
		if (parent === undefined || seen.has(parent)) {
			continue;
		}
		seen.add(parent);
		if (declaredByKey.has(parent)) {
			found.push(displayName.get(parent) ?? parent);
			continue;
		}
		for (const higher of parents.get(parent) ?? []) {
			queue.push(higher);
		}
	}
	return found;
}

function countLabel(count: number, one: string, few: string, many: string): string {
	const mod10 = count % 10;
	const mod100 = count % 100;
	const word = mod10 === 1 && mod100 !== 11
		? one
		: mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
			? few
			: many;
	return `${count} ${word}`;
}
