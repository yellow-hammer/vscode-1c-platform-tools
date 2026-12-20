import type { SettingsSchema } from '../../shared/envProfiles';
import { environmentLabel } from '../../shared/environments';
import {
	formatMissingProfileFile,
	launchLine,
	profileFileMissing,
	profileLinks,
	serviceFileClauses,
	type ProfileLink,
} from './profileLinks';

const REPORT_FRAMEWORKS = ['vanessa', 'xunit', 'yaxunit', 'syntax-check'] as const;

/** Источник настроек для вывода перед прогоном. */
export interface LaunchPrefaceSource {
	launchSummary(): {
		profile: { label: string };
		environment: { id?: string; files: string[]; variables: Record<string, string> };
	};
	readActiveSettings(): Promise<{ settings: Record<string, unknown>; schema: SettingsSchema }>;
	getActiveEnvFile(): string;
}

/**
 * Действующие настройки прогона. Путь к файлу профиля нужен только при ошибке.
 *
 * @param source - Активный профиль и окружение проекта
 * @param root - Корень проекта
 * @param ids - Фреймворки этого запуска
 * @returns Текст без завершающего перевода строки
 */
export async function formatLaunchPreface(
	source: LaunchPrefaceSource,
	root: string,
	ids: readonly string[],
): Promise<string> {
	const watched = ids.filter((id) => (REPORT_FRAMEWORKS as readonly string[]).includes(id));
	const { profile, environment } = source.launchSummary();
	const file = watched.length ? source.getActiveEnvFile() : undefined;
	let links: ProfileLink[] = [];
	const lines: string[] = [];
	if (file && await profileFileMissing(root, file)) {
		lines.push(launchLine('Профиль запуска', `${profile.label} (${formatMissingProfileFile(file)})`));
	} else if (file) {
		lines.push(launchLine('Профиль запуска', profile.label));
		const { settings, schema } = await source.readActiveSettings();
		links = await profileLinks(root, settings, schema);
	}
	if (environment.files.length > 0) {
		const names = Object.keys(environment.variables);
		const label = environmentLabel(environment.id, environment.files);
		lines.push(launchLine('Окружение', `${label} (${environment.files.join(', ')})`));
		if (names.length > 0) {
			lines.push(launchLine('Переменные', names.join(', ')));
		}
	}
	lines.push(...serviceFileClauses(links, watched));
	return lines.join('\n');
}
