import * as vscode from 'vscode';
import { registerTestingFeature, type TestExplorer } from '../features/testing/registerTestingFeature';

/**
 * Результат регистрации потока тестирования
 */
export interface TestingFlow {
	testingController: TestExplorer['controller'];
	testingFeatureDisposables: vscode.Disposable[];
	/** Пересобрать дерево тестов (например, после создания проекта из палитры) */
	rebuildTesting: () => void;
}

/**
 * Регистрирует интеграцию с панелью тестирования VS Code
 *
 * @param isProjectRef - Мутируемая ссылка «открыт проект 1С»
 * @param context - Контекст компонентов расширения
 * @returns Disposable'ы фичи и коллбэк пересборки дерева
 */
export function registerTestingFlow(isProjectRef: { current: boolean }, context: vscode.ExtensionContext): TestingFlow {
	const { controller, disposables, rebuild } = registerTestingFeature({ isProjectRef, context });
	return { testingController: controller, testingFeatureDisposables: disposables, rebuildTesting: rebuild };
}
