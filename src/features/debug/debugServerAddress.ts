export const TEST_DEBUG_ADDRESS_REQUIRED =
	'Для отладки тестов запустите конфигурацию 1С с адресом и портом внешнего сервера отладки.';

interface DebugServerConfiguration {
	request?: string;
	connectionString?: unknown;
	debugServerHost?: unknown;
	debugServerPort?: unknown;
}

/**
 * Адрес из конфигурации для attach или запуска клиента серверной ИБ.
 * При запуске файловой ИБ адаптер сам выбирает порт и не использует debugServerPort.
 */
export function configuredDebugServerUrl(configuration: DebugServerConfiguration): string | undefined {
	const { request, connectionString, debugServerHost, debugServerPort } = configuration;
	const launchesServerClient = request === 'launch'
		&& typeof connectionString === 'string'
		&& /^\/s/i.test(connectionString.trimStart());
	if (request !== 'attach' && !launchesServerClient) {
		return undefined;
	}
	const host = typeof debugServerHost === 'string' ? debugServerHost.trim() : '';
	if (!host || typeof debugServerPort !== 'number'
		|| !Number.isInteger(debugServerPort) || debugServerPort < 1 || debugServerPort > 65535) {
		return undefined;
	}
	return `http://${host}:${debugServerPort}`;
}
