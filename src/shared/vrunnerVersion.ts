import { XMLParser } from 'fast-xml-parser';

/**
 * Разобранная версия vanessa-runner (vrunner).
 *
 * Сравнение возможностей ведётся по тройке major.minor.patch; пометка
 * предрелиза (`prerelease`) сохраняется для отображения, но НЕ влияет на
 * гейтинг возможностей — см. {@link supportsFeature}.
 */
export interface VRunnerVersion {
	/** Мажорная версия. */
	major: number;
	/** Минорная версия. */
	minor: number;
	/** Патч-версия. */
	patch: number;
	/** Пометка предрелиза без ведущего дефиса, если есть. */
	prerelease?: string;
	/** Исходная строка версии (для логов и отображения). */
	raw: string;
}

/**
 * Возможности vrunner и минимальная версия (major.minor.patch) с каждой из них.
 *
 * Предрелиз минимальной версии возможность тоже поддерживает.
 */
export const VRUNNER_FEATURES = {
	/** CLI 3.x: команды по группам вместо плоских команд 2.x. */
	cli3: '3.0.0',
	/** Флаги запуска через автономный сервер: --ibsrv / --ibsrv-direct / --ibsrv-debug. */
	ibsrv: '3.0.0',
	/** Подключение к внешнему ibsrv: --ibsrv-attach / --ibsrv-port. */
	ibsrvAttach: '3.0.0',
	/** Отбор сценариев файла в test vanessa: --scenario. */
	vanessaScenario: '3.1.0',
	/** Открытый сеанс Vanessa Automation: test vanessa-mcp. */
	vanessaSession: '3.1.0',
	/** Синхронизация исходников в cf decompile и cfe decompile. */
	syncDump: '3.2.0',
} as const;

/** Идентификатор возможности vrunner для гейтинга по версии. */
export type VRunnerFeature = keyof typeof VRUNNER_FEATURES;

/**
 * Разбирает строку версии vrunner.
 *
 * Подходит для вывода `vrunner --version` (3.x) и `vrunner version` (2.x):
 * оба печатают строку версии major.minor.patch. Извлекает первую найденную
 * semver-подобную последовательность, поэтому терпим к лишнему тексту.
 *
 * @param output - Вывод команды версии vrunner
 * @returns Разобранная версия или undefined, если версию не удалось извлечь
 */
export function parseVRunnerVersion(output: string): VRunnerVersion | undefined {
	if (!output) {
		return undefined;
	}

	// major.minor[.patch][-prerelease]; patch необязателен (на всякий случай).
	const match = output.match(/(\d+)\.(\d+)(?:\.(\d+))?(?:[-_]([0-9A-Za-z.-]+))?/);
	if (!match) {
		return undefined;
	}

	const [raw, major, minor, patch, prerelease] = match;
	return {
		major: Number(major),
		minor: Number(minor),
		patch: patch ? Number(patch) : 0,
		prerelease: prerelease || undefined,
		raw: raw.trim(),
	};
}

/**
 * Извлекает версию vanessa-runner из содержимого opm-metadata.xml.
 *
 * Запасной источник версии, когда вызов `vrunner version` недоступен.
 *
 * @param xml - Содержимое файла opm-metadata.xml
 * @returns Разобранная версия или undefined
 */
export function parseVRunnerVersionFromOpmMetadata(xml: string): VRunnerVersion | undefined {
	if (!xml) {
		return undefined;
	}

	let parsed: Record<string, unknown>;
	try {
		const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false });
		parsed = parser.parse(xml) as Record<string, unknown>;
	} catch {
		return undefined;
	}

	const metadata = parsed['opm-metadata'] as Record<string, unknown> | undefined;
	const version = metadata?.['version'];
	if (typeof version !== 'string' && typeof version !== 'number') {
		return undefined;
	}

	return parseVRunnerVersion(String(version));
}

/**
 * Сравнивает версии по тройке major.minor.patch (предрелиз игнорируется).
 *
 * @returns -1 если a < b, 0 если равны, 1 если a > b
 */
export function compareVRunnerVersions(a: VRunnerVersion, b: VRunnerVersion): number {
	if (a.major !== b.major) {
		return a.major < b.major ? -1 : 1;
	}
	if (a.minor !== b.minor) {
		return a.minor < b.minor ? -1 : 1;
	}
	if (a.patch !== b.patch) {
		return a.patch < b.patch ? -1 : 1;
	}
	return 0;
}

/**
 * Сравнивает пометки предрелиза: сначала имя, затем числовой хвост.
 *
 * Хвост сравнивается числом: строкой 10 оказалось бы младше 7.
 */
function comparePrereleases(a: string, b: string): number {
	const split = (value: string): [string, number] => {
		const match = value.match(/^([A-Za-z.-]*)(\d*)$/);
		return match ? [match[1], match[2] ? Number(match[2]) : 0] : [value, 0];
	};
	const [aName, aNumber] = split(a);
	const [bName, bNumber] = split(b);
	if (aName !== bName) {
		return aName < bName ? -1 : 1;
	}
	if (aNumber !== bNumber) {
		return aNumber < bNumber ? -1 : 1;
	}
	return 0;
}

/**
 * Проверяет, что версия не ниже целевой (по major.minor.patch).
 *
 * Предрелиз целевой версии её удовлетворяет: возможность есть во всей ветке.
 *
 * Предрелиз, указанный в самой цели, участвует в сравнении: возможность есть
 * не с начала ветки, и в более ранних предрелизах её нет.
 *
 * @param version - Проверяемая версия
 * @param target - Целевая версия: major.minor.patch, при необходимости с предрелизом
 * @returns true, если version >= target
 */
export function isAtLeast(version: VRunnerVersion, target: string): boolean {
	const parsedTarget = parseVRunnerVersion(target);
	if (!parsedTarget) {
		return false;
	}

	const core = compareVRunnerVersions(version, parsedTarget);
	if (core !== 0) {
		return core > 0;
	}
	if (!parsedTarget.prerelease) {
		return true;
	}
	// Финальный релиз новее любого своего предрелиза
	if (!version.prerelease) {
		return true;
	}
	return comparePrereleases(version.prerelease, parsedTarget.prerelease) >= 0;
}

/**
 * Поддерживается ли возможность vrunner данной версией.
 *
 * @param version - Версия vrunner
 * @param feature - Идентификатор возможности (см. {@link VRUNNER_FEATURES})
 * @returns true, если возможность доступна
 */
export function supportsFeature(version: VRunnerVersion, feature: VRunnerFeature): boolean {
	return isAtLeast(version, VRUNNER_FEATURES[feature]);
}

/** Версия, пока vanessa-runner не прочитан. */
const ASSUMED_V3: VRunnerVersion = { major: 3, minor: 0, patch: 0, raw: '3.0.0' };

/** Прочитанная версия или 3.0.0. */
export function withAssumedV3(version: VRunnerVersion | null | undefined): VRunnerVersion {
	return version ?? ASSUMED_V3;
}

/** Не ниже 3.0.0. */
export function isV3Cli(version: VRunnerVersion | null | undefined): boolean {
	return isAtLeast(withAssumedV3(version), VRUNNER_FEATURES.cli3);
}
