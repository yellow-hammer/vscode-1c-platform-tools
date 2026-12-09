/**
 * Ключи платформы, с которыми клиент тестов подключается к уже запущенной отладке.
 *
 * Тот же набор, что у клиента тестирования Vanessa Automation: HTTP-отладка
 * и присоединение к серверу, который поднял запуск отладки.
 */

const DEBUG_PLATFORM_KEYS = '/DEBUG -http -attach';

/**
 * Дополнительные параметры запуска платформы для подключения к серверу отладки.
 *
 * @param url - Адрес сервера отладки, например http://localhost:1550
 */
export function platformDebuggerArguments(url: string): string {
	return `${DEBUG_PLATFORM_KEYS} /DEBUGGERURL "${url}"`;
}

/**
 * Дописывает ключи отладки к уже заданным параметрам запуска.
 *
 * @param existing - Параметры из профиля, если они есть
 * @param url - Адрес сервера отладки
 */
export function withDebuggerArguments(existing: string | undefined, url: string): string {
	const debug = platformDebuggerArguments(url);
	const base = existing?.trim();
	return base ? `${base} ${debug}` : debug;
}
