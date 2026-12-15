/**
 * Токен GitHub для загрузки внешних компонентов.
 *
 * Токен нужен только против лимита анонимных запросов GitHub: с общего внешнего
 * адреса лимит выбирается чужими запросами, и загрузка компонентов падает с 403.
 *
 * Хранится в SecretStorage: в settings.json он лежал бы открытым текстом,
 * уезжал бы в Settings Sync, а из `.vscode/settings.json` мог бы уйти в коммит.
 *
 * @module githubToken
 */

import * as vscode from 'vscode';
import { logger } from './logger';
import { notifyQuiet } from './notify';

const log = logger.scope('components');

/** Ключ секрета в SecretStorage. */
const SECRET_KEY = '1c-platform-tools.githubToken';

/** Хранилище секретов расширения, доступно после {@link initGithubToken}. */
let secretStorage: vscode.SecretStorage | undefined = undefined;

/** Прочитанный секрет: чтение SecretStorage асинхронное, а токен нужен синхронно. */
let storedToken = '';

/** Токен сессии GitHub в VS Code, если пользователь в неё вошёл. */
let sessionToken = '';

/** Учётная запись сессии: попадает в журнал, чтобы источник токена был виден. */
let sessionAccount = '';

/** Чтение сессии на активации; завершается и тогда, когда сессии нет. */
let sessionRead: Promise<void> = Promise.resolve();

/** Сколько запрос к GitHub ждёт сессию редактора, прежде чем уйти без неё. */
const SESSION_WAIT_MS = 10_000;

/**
 * Читает токен из сессии GitHub редактора.
 *
 * @param silent - true: только уже существующая сессия, без окон входа
 * @returns Токен доступа или пустая строка
 */
async function readGithubSession(silent: boolean): Promise<string> {
	try {
		// Права не нужны: релизы и так публичные, токен снимает лимит анонимных запросов
		const session = await vscode.authentication.getSession('github', [], silent ? { silent: true } : { createIfNone: true });
		sessionAccount = session?.account.label ?? '';
		return session?.accessToken ?? '';
	} catch (error) {
		log.warn(`Сессия GitHub недоступна: ${(error as Error).message}`);
		return '';
	}
}

/**
 * Читает сохранённый токен в память. Вызывается на активации, до первой загрузки компонентов.
 *
 * Сессию редактора читает в фоне: провайдер GitHub поднимается вместе с остальными
 * расширениями окна, это секунды. Запросы к GitHub ждут её через {@link githubSessionSettled}.
 *
 * @param secrets - Хранилище секретов расширения
 */
export async function initGithubToken(context: vscode.ExtensionContext): Promise<void> {
	secretStorage = context.secrets;
	try {
		storedToken = (await context.secrets.get(SECRET_KEY))?.trim() ?? '';
	} catch (error) {
		log.warn(`Не удалось прочитать токен GitHub: ${(error as Error).message}`);
		storedToken = '';
	}

	sessionRead = readGithubSession(true).then((token) => {
		sessionToken = token;
		log.info(`Токен GitHub: ${githubTokenSource()}`);
	});
	context.subscriptions.push(
		vscode.authentication.onDidChangeSessions(async (event) => {
			if (event.provider.id === 'github') {
				sessionToken = await readGithubSession(true);
			}
		})
	);
}

/**
 * Предлагает войти в GitHub стандартным окном редактора.
 *
 * @returns true, если сессия появилась
 */
export async function signInToGithub(): Promise<boolean> {
	sessionToken = await readGithubSession(false);
	if (sessionToken !== '') {
		notifyQuiet('Вход в GitHub выполнен');
	}
	return sessionToken !== '';
}

/**
 * Токен из SecretStorage или пустая строка.
 *
 * @returns Сохранённый вручную токен
 */
export function githubTokenFromStore(): string {
	return storedToken;
}

/**
 * Откуда берётся токен: для журнала, чтобы источник был виден без догадок.
 *
 * @returns Название источника
 */
export function githubTokenSource(): string {
	if (storedToken !== '') {
		return 'сохранённый командой';
	}
	if (process.env.PLATFORM_TOOLS_GITHUB_TOKEN?.trim()) {
		return 'переменная окружения';
	}
	if (sessionToken !== '') {
		return `сессия редактора (${sessionAccount || 'учётная запись без имени'})`;
	}
	return 'нет, запросы анонимные';
}

/**
 * Токен сессии GitHub редактора или пустая строка.
 *
 * @returns Токен сессии
 */
export function githubTokenFromSession(): string {
	return sessionToken;
}

/**
 * Дожидается чтения сессии на активации, но не дольше {@link SESSION_WAIT_MS}.
 *
 * @returns Промис, который разрешается, когда сессия прочитана или время вышло
 */
export function githubSessionSettled(): Promise<void> {
	let timer: NodeJS.Timeout | undefined;
	const timeout = new Promise<void>((resolve) => {
		timer = setTimeout(resolve, SESSION_WAIT_MS);
	});
	return Promise.race([sessionRead, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Спрашивает токен и сохраняет его. Пустой ввод стирает сохранённый.
 */
export async function askGithubToken(): Promise<void> {
	if (!secretStorage) {
		return;
	}
	const entered = await vscode.window.showInputBox({
		title: 'Токен GitHub',
		prompt: 'Нужен только против лимита анонимных запросов. Достаточно classic token без единого scope.',
		placeHolder: storedToken ? 'Токен сохранён, новый заменит его. Пустая строка сотрёт' : 'ghp_…',
		password: true,
		ignoreFocusOut: true,
	});
	if (entered === undefined) {
		return;
	}

	const token = entered.trim();
	if (token === '') {
		await forgetGithubToken();
		return;
	}

	await secretStorage.store(SECRET_KEY, token);
	storedToken = token;
	notifyQuiet('Токен GitHub сохранён');
}

/**
 * Стирает сохранённый токен.
 */
export async function forgetGithubToken(): Promise<void> {
	if (!secretStorage) {
		return;
	}
	await secretStorage.delete(SECRET_KEY);
	storedToken = '';

	const fromEnv = process.env.PLATFORM_TOOLS_GITHUB_TOKEN?.trim();
	notifyQuiet(fromEnv ? 'Токен GitHub забыт, остался токен из переменной окружения' : 'Токен GitHub забыт');
}

/**
 * Проверяет, что ошибка это лимит анонимных запросов GitHub.
 *
 * @param message - Текст ошибки загрузки компонента
 * @returns true, если помог бы токен
 */
export function isGithubRateLimit(message: string): boolean {
	return message.includes('403') && message.includes('rate limit');
}

/**
 * При лимите GitHub предлагает вход или ввод токена.
 *
 * Для мест со своим показом ошибки: они оставляют свой путь для прочих отказов
 * и получают кнопки там, где помогает токен.
 *
 * @param message - Текст ошибки загрузки компонента
 * @returns true, если это был лимит и предложение показано
 */
export async function offerGithubTokenOnRateLimit(message: string): Promise<boolean> {
	if (!isGithubRateLimit(message)) {
		return false;
	}

	// Вход в GitHub предлагаем первым: PAT создавать не нужно
	const buttons = sessionToken === ''
		? ['Войти в GitHub', 'Указать токен', 'Подробнее']
		: ['Указать токен', 'Подробнее'];
	const action = await vscode.window.showErrorMessage(
		'Лимит анонимных запросов GitHub исчерпан. С учётной записью или токеном лимит выше.',
		...buttons
	);
	if (action === 'Войти в GitHub') {
		await signInToGithub();
	} else if (action === 'Указать токен') {
		await askGithubToken();
	} else if (action === 'Подробнее') {
		logger.show();
	}
	return true;
}

/**
 * Показывает ошибку загрузки компонента, добавляя кнопки входа и токена при лимите.
 *
 * @param message - Текст ошибки для показа
 */
export async function showComponentError(message: string): Promise<void> {
	log.error(message);
	if (await offerGithubTokenOnRateLimit(message)) {
		return;
	}
	if (await vscode.window.showErrorMessage(message, 'Подробнее') === 'Подробнее') {
		logger.show();
	}
}
