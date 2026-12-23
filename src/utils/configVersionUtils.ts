/**
 * Утилиты для работы с файлами версий конфигурации
 * 
 * Предоставляет функции для проверки и обработки файлов версий конфигурации,
 * используемых для инкрементальных операций выгрузки и загрузки.
 */

import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { formatOfFile } from '../shared/objectPaths';
import { hasProjectFile } from '../shared/projectLayout';

/** Регулярное выражение для извлечения версии из Configuration.xml (тег Configuration/Properties/Version) */
const CONFIGURATION_VERSION_REGEX = /<Version>([^<]*)<\/Version>/;
/** Регулярное выражение для извлечения имени конфигурации (Configuration/Properties/Name) */
const CONFIGURATION_NAME_REGEX = /<Name>([^<]*)<\/Name>/;
/** Регулярное выражение для извлечения вендора (Configuration/Properties/Vendor) */
const CONFIGURATION_VENDOR_REGEX = /<Vendor>([^<]*)<\/Vendor>/;
/** Регулярное выражение для извлечения режима совместимости (CompatibilityMode), например Version8_3_27 */
const COMPATIBILITY_MODE_REGEX = /<CompatibilityMode>Version(\d+)_(\d+)/;
/** Синоним конфигурации на русском из первого блока Synonym */
const SYNONYM_RU_REGEX = /<Synonym>[\s\S]*?<v8:lang>ru<\/v8:lang>\s*<v8:content>([^<]*)<\/v8:content>/;
/** Синоним на первом записанном языке: у конфигурации не на русском русской строки нет */
const SYNONYM_ANY_REGEX = /<Synonym>\s*<v8:item>\s*<v8:lang>[^<]*<\/v8:lang>\s*<v8:content>([^<]*)<\/v8:content>/;

/** Те же свойства в описании проекта EDT: имена со строчной буквы, режим совместимости номером версии. */
const EDT_VERSION_REGEX = /<version>([^<]*)<\/version>/;
const EDT_NAME_REGEX = /<name>([^<]*)<\/name>/;
const EDT_VENDOR_REGEX = /<vendor>([^<]*)<\/vendor>/;
const EDT_COMPATIBILITY_MODE_REGEX = /<compatibilityMode>(\d+)\.(\d+)/;
const EDT_SYNONYM_RU_REGEX = /<synonym>\s*<key>ru<\/key>\s*<value>([^<]*)<\/value>/;
const EDT_SYNONYM_ANY_REGEX = /<synonym>\s*<key>[^<]*<\/key>\s*<value>([^<]*)<\/value>/;

/** Значение первой группы либо пустая строка. */
function group(regex: RegExp, content: string): string {
	const match = regex.exec(content);
	return match ? (match[1] ?? '').trim() : '';
}

/** Текст элемента без экранирования XML. */
function unescapeXml(value: string): string {
	return value
		.replaceAll('&quot;', '"')
		.replaceAll('&apos;', "'")
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&amp;', '&');
}

import * as vscode from 'vscode';
import { logger } from '../shared/logger';

const log = logger.scope('commands');

/**
 * Читает версию конфигурации из файла Configuration.xml (свойство Configuration/Properties/Version).
 * @param configurationXmlPath - Полный путь к файлу Configuration.xml (обычно src/cf/Configuration.xml)
 * @returns Промис, который разрешается строкой версии или пустой строкой, если не найдена; при ошибке чтения — undefined
 */
export async function readConfigurationVersion(configurationXmlPath: string): Promise<string | undefined> {
	try {
		const content = await fs.readFile(configurationXmlPath, { encoding: 'utf-8' });
		const regex = formatOfFile(configurationXmlPath) === 'edt' ? EDT_VERSION_REGEX : CONFIGURATION_VERSION_REGEX;
		return unescapeXml(group(regex, content));
	} catch {
		return undefined;
	}
}

/**
 * Свойства конфигурации для подстановки в описание комплекта поставки (1cv8.mft, edf).
 * appVersion формируется из CompatibilityMode (первые две цифры версии, например 8.3).
 * synonym - подпись конфигурации: русская строка, иначе первая записанная, иначе имя.
 */
export interface ConfigurationDeliveryProperties {
	version: string;
	name: string;
	vendor: string;
	appVersion: string;
	synonym: string;
}

/**
 * Читает из Configuration.xml свойства для описания комплекта поставки (Version, Name, Vendor, AppVersion, Synonym).
 * AppVersion берётся из CompatibilityMode (первые две цифры, например Version8_3_27 → 8.3).
 * @param configurationXmlPath - Полный путь к Configuration.xml
 * @returns Промис с объектом { version, name, vendor, appVersion, synonym }; при ошибке чтения — undefined
 */
export async function readConfigurationDeliveryProperties(
	configurationXmlPath: string
): Promise<ConfigurationDeliveryProperties | undefined> {
	try {
		const content = await fs.readFile(configurationXmlPath, { encoding: 'utf-8' });
		const edt = formatOfFile(configurationXmlPath) === 'edt';
		const compatMatch = (edt ? EDT_COMPATIBILITY_MODE_REGEX : COMPATIBILITY_MODE_REGEX).exec(content);
		const appVersion =
			compatMatch?.[1] && compatMatch?.[2]
				? `${compatMatch[1]}.${compatMatch[2]}`
				: '8.3';
		const name = unescapeXml(group(edt ? EDT_NAME_REGEX : CONFIGURATION_NAME_REGEX, content)) || 'Конфигурация';
		return {
			version: unescapeXml(group(edt ? EDT_VERSION_REGEX : CONFIGURATION_VERSION_REGEX, content)),
			name,
			vendor: unescapeXml(group(edt ? EDT_VENDOR_REGEX : CONFIGURATION_VENDOR_REGEX, content)) || '1C',
			appVersion,
			synonym:
				unescapeXml(group(edt ? EDT_SYNONYM_RU_REGEX : SYNONYM_RU_REGEX, content)) ||
				unescapeXml(group(edt ? EDT_SYNONYM_ANY_REGEX : SYNONYM_ANY_REGEX, content)) ||
				name
		};
	} catch {
		return undefined;
	}
}

/**
 * Проверяет существование файла версии ConfigDumpInfo.xml
 * @param configDumpInfoPath - Полный путь к файлу ConfigDumpInfo.xml
 * @returns Промис, который разрешается true, если файл существует, иначе false
 */
export async function checkVersionFileExists(configDumpInfoPath: string): Promise<boolean> {
	try {
		await fs.access(configDumpInfoPath);
		return true;
	} catch {
		return false;
	}
}

/**
 * Обрабатывает ситуацию, когда файл версии отсутствует
 * Если каталог не пуст, предлагает пользователю очистить его или отменить операцию
 * @param srcFullPath - Полный путь к каталогу исходников
 * @param srcPath - Относительный путь к каталогу исходников
 * @returns Промис, который разрешается true, если операция может быть продолжена, иначе false
 */
export async function handleMissingVersionFile(srcFullPath: string, srcPath: string): Promise<boolean> {
	try {
		const entries = await fs.readdir(srcFullPath);
		const hasFiles = entries.some(entry => entry !== 'ConfigDumpInfo.xml');
		
		if (!hasFiles) {
			return true;
		}

		// Вместе с исходным кодом очистка удалила бы сам проект и историю git
		if (srcPath === '.' || entries.includes('.git') || hasProjectFile(srcFullPath)) {
			void vscode.window.showWarningMessage(
				'Файл ConfigDumpInfo.xml не найден, а очистить каталог нельзя: в нём лежит весь проект. Перенесите исходный код конфигурации в отдельный каталог, например src/cf.'
			);
			return false;
		}

		log.info(`Файл ConfigDumpInfo.xml не найден в каталоге ${srcPath}, запрос пользователя`);
		const action = await vscode.window.showWarningMessage(
			`Файл ConfigDumpInfo.xml не найден в каталоге ${srcPath}. Для инкрементальной выгрузки необходим файл версии. Выполните сначала полную выгрузку через "Выгрузить конфигурацию в src/cf".`,
			'Выполнить полную выгрузку (очистить каталог)',
			'Отмена'
		);

		if (action === 'Отмена' || action === undefined) {
			log.debug('Пользователь отменил операцию (ConfigDumpInfo.xml отсутствует)');
			return false;
		}

		if (action === 'Выполнить полную выгрузку (очистить каталог)') {
			log.info(`Очистка каталога ${srcFullPath} перед полной выгрузкой`);
			await clearDirectory(srcFullPath, entries);
			return true;
		}

		return false;
	} catch {
		return true;
	}
}

/**
 * Очищает каталог от всех файлов и подкаталогов
 * @param dirPath - Путь к каталогу
 * @param entries - Список записей в каталоге
 */
export async function clearDirectory(dirPath: string, entries: string[]): Promise<void> {
	for (const entry of entries) {
		const entryPath = path.join(dirPath, entry);
		const stat = await fs.stat(entryPath);
		if (stat.isDirectory()) {
			await fs.rm(entryPath, { recursive: true, force: true });
		} else {
			await fs.unlink(entryPath);
		}
	}
}
