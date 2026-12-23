/**
 * Реестр внешних компонентов расширения.
 *
 * Компоненты загружаются из релизов GitHub в кэш расширения. `ensure*` уважают
 * настройку своего пути и выключенную автозагрузку, `download` их игнорирует.
 *
 * @module componentsRegistry
 */

import * as vscode from 'vscode';
import {
	cachedOnecDebugAdapterPath,
	cachedOnecDebugAdapterTag,
	downloadOnecDebugAdapter,
} from '../features/debug/onecDebugAdapterBootstrap';
import {
	cachedMdSparrowPath,
	cachedMdSparrowTag,
	downloadMdSparrowJar,
	downloadPortableJre,
	portableJreJavaPath,
	portableJreVersion,
} from '../features/metadata/mdSparrowBootstrap';
import { cachedOvmPath, cachedOvmTag, downloadOvm } from './ovmComponent';
import { cachedAllurePath, cachedAllureTag, downloadAllure } from './allureComponent';
import { projectConfiguration } from './projectConfiguration';
import { currentRoot } from './workspaceProjects';

/** Описание одного загружаемого компонента. */
export interface ComponentSpec {
	/** Идентификатор для журнала и тестов. */
	id: 'adapter' | 'metadataTree' | 'jre' | 'ovm' | 'allure';
	/** Название в списке выбора: что это и для чего. */
	title: string;
	/** Настройка своего пути: с ней обычная работа идёт мимо загрузки. */
	pathSetting: string;
	/** Настройка автозагрузки. */
	autoloadSetting: string;
	/** Загруженная версия или undefined. */
	version: (context: vscode.ExtensionContext) => Promise<string | undefined>;
	/**
	 * Загружает компонент, не глядя на настройки пути и автозагрузки; с refresh заново.
	 * Загруженная версия остаётся, пока не встанет новая.
	 */
	download: (context: vscode.ExtensionContext, refresh?: boolean) => Promise<unknown>;
	/** Путь загруженного артефакта в кэше, без повторной загрузки. */
	cachePath: (context: vscode.ExtensionContext) => Promise<string | undefined>;
}

/**
 * Все загружаемые компоненты в порядке показа.
 *
 * Portable JRE идёт перед деревом метаданных: дерево запускается ею.
 */
export const COMPONENTS: ComponentSpec[] = [
	{
		id: 'adapter',
		title: 'Отладчик 1С (onec-debug-adapter)',
		pathSetting: 'components.path.adapter',
		autoloadSetting: 'components.autoload.adapter',
		version: cachedOnecDebugAdapterTag,
		download: downloadOnecDebugAdapter,
		cachePath: cachedOnecDebugAdapterPath,
	},
	{
		id: 'jre',
		title: 'Portable JRE (нужна дереву метаданных)',
		pathSetting: 'components.path.java',
		autoloadSetting: 'components.autoload.java',
		version: portableJreVersion,
		download: downloadPortableJre,
		cachePath: portableJreJavaPath,
	},
	{
		id: 'metadataTree',
		title: 'Дерево метаданных (md-sparrow)',
		pathSetting: 'components.path.metadataJar',
		autoloadSetting: 'components.autoload.metadataJar',
		version: cachedMdSparrowTag,
		download: downloadMdSparrowJar,
		cachePath: cachedMdSparrowPath,
	},
	{
		id: 'ovm',
		title: 'OVM (менеджер версий OneScript)',
		pathSetting: 'components.path.ovm',
		autoloadSetting: 'components.autoload.ovm',
		version: cachedOvmTag,
		download: downloadOvm,
		cachePath: cachedOvmPath,
	},
	{
		id: 'allure',
		title: 'Allure (отчёты о прогонах тестов)',
		pathSetting: 'components.path.allure',
		autoloadSetting: 'components.autoload.allure',
		version: cachedAllureTag,
		download: downloadAllure,
		cachePath: cachedAllurePath,
	},
];

/** Состояние компонента для списка выбора. */
export interface ComponentState {
	spec: ComponentSpec;
	/** Загруженная версия или undefined. */
	version: string | undefined;
	/** Задан свой путь: обычная работа идёт мимо загруженного. */
	overridden: boolean;
	/** Автозагрузка выключена. */
	autoloadOff: boolean;
}

/**
 * Собирает состояние всех компонентов.
 *
 * @param context - Контекст расширения
 * @param root - Корень проекта, для которого читаются настройки компонентов
 * @returns Состояния в порядке {@link COMPONENTS}
 */
export async function readComponentStates(
	context: vscode.ExtensionContext,
	root: string | undefined = currentRoot()
): Promise<ComponentState[]> {
	const config = projectConfiguration(root);
	return Promise.all(
		COMPONENTS.map(async (spec) => ({
			spec,
			version: await spec.version(context).catch(() => undefined),
			overridden: config.get<string>(spec.pathSetting, '').trim() !== '',
			autoloadOff: config.get<boolean>(spec.autoloadSetting, true) === false,
		}))
	);
}

/**
 * Строит подпись состояния для списка выбора.
 *
 * @param state - Состояние компонента
 * @returns Короткое описание: версия и особые настройки
 */
export function describeComponentState(state: ComponentState): string {
	const parts = [state.version ?? 'не загружен'];
	if (state.overridden) {
		parts.push(`свой путь: ${state.spec.pathSetting}`);
	}
	if (state.autoloadOff) {
		parts.push('автозагрузка выключена');
	}
	return parts.join(' · ');
}
