/**
 * Тестовые расширения из релизов GitHub: версии, в которых есть файл расширения.
 *
 * @module extensionReleases
 */

/** Тестовое расширение, которое берётся из релизов репозитория. */
export interface ReleasedExtension {
	/** Название в выборе версии и сообщениях. */
	readonly label: string;
	readonly owner: string;
	readonly repo: string;
	/** Имя расширения внутри файла: под ним его ищут в исходниках и в базе. */
	readonly extensionName: string;
	/** Файл расширения в релизе. */
	readonly asset: RegExp;
	/** Файлы в корне репозитория на теге релиза. */
	readonly licenseFiles: readonly string[];
}

/** YAxUnit: рядом с `YAxUnit-25.12.cfe` в релизе лежит `Smoke-*.cfe`, он не нужен. */
export const YAXUNIT: ReleasedExtension = {
	label: 'YAxUnit',
	owner: 'bia-technologies',
	repo: 'yaxunit',
	extensionName: 'YAXUNIT',
	licenseFiles: ['LICENSE', 'COPYRIGHT'],
	asset: /^yaxunit[-_.\d]*\.cfe$/i,
};

/** Сервер MCP в клиенте 1С: под именем client_mcp его ищет Vanessa Automation. */
export const VANESSA_MCP: ReleasedExtension = {
	label: 'MCP Vanessa Automation',
	owner: '1c-neurofish',
	repo: 'onec-client-mcp-devkit',
	extensionName: 'client_mcp',
	licenseFiles: ['LICENSE'],
	asset: /^client_mcp\.cfe$/i,
};

/** Сколько последних релизов показывать в выборе версии. */
export const RELEASES_PER_PAGE = 30;

/** Релиз с файлом расширения. */
export interface ExtensionRelease {
	readonly tag: string;
	readonly prerelease: boolean;
	readonly assetName: string;
	readonly assetUrl: string;
	readonly size?: number;
	readonly digest?: string;
}

/** Адрес списка релизов в GitHub API. */
export function releasesUrl(extension: ReleasedExtension): string {
	return `https://api.github.com/repos/${extension.owner}/${extension.repo}/releases?per_page=${RELEASES_PER_PAGE}`;
}

/**
 * Релизы из ответа GitHub, в которых есть файл расширения, в том же порядке: новые первыми.
 * Черновики и релизы без файла пропускаются.
 *
 * @param response - Ответ `GET /repos/{owner}/{repo}/releases`
 * @param extension - Расширение
 */
export function parseExtensionReleases(response: unknown, extension: ReleasedExtension): ExtensionRelease[] {
	if (!Array.isArray(response)) {
		return [];
	}
	const releases: ExtensionRelease[] = [];
	for (const item of response as Array<Record<string, unknown>>) {
		if (item === null || typeof item !== 'object' || item.draft === true || typeof item.tag_name !== 'string') {
			continue;
		}
		const assets = Array.isArray(item.assets) ? (item.assets as Array<Record<string, unknown>>) : [];
		const asset = assets.find(
			(entry) =>
				typeof entry?.name === 'string' &&
				typeof entry.browser_download_url === 'string' &&
				extension.asset.test(entry.name)
		);
		if (asset) {
			releases.push({
				tag: item.tag_name,
				prerelease: item.prerelease === true,
				assetName: asset.name as string,
				assetUrl: asset.browser_download_url as string,
				size: typeof asset.size === 'number' && asset.size > 0 ? asset.size : undefined,
				digest: typeof asset.digest === 'string' ? asset.digest : undefined,
			});
		}
	}
	return releases;
}

/** Последний стабильный релиз, а без стабильных самый новый. */
export function latestExtensionRelease(releases: readonly ExtensionRelease[]): ExtensionRelease | undefined {
	return releases.find((release) => !release.prerelease) ?? releases[0];
}
