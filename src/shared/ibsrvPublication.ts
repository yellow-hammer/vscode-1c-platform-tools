/**
 * Генерация конфигурации автономного сервера (ibsrv) и построение URL.
 *
 * Конфиг — единый YAML, описывающий сервер, базу и публикацию. Формат проверен
 * на платформе 8.5.1 (эталон — `ibcmd server config init`):
 *   - булевы значения пишутся как `yes`/`no`;
 *   - секция `http:` — это ПОСЛЕДОВАТЕЛЬНОСТЬ публикаций (каждая со своим `base`
 *     и подсекциями odata/web-services/http-services);
 *   - при наличии конфига сервис публикуется, только если это указано явно
 *     (поэтому в конфиг всегда включаются подсекции публикации).
 * Сервер запускается как `ibsrv --data=<dir> --config=<file>`.
 */

/** Публикуемый сервис: имя объекта метаданных и его корневой URL. */
export interface PublishedService {
	/** Имя объекта метаданных. */
	name: string;
	/** Корневой URL сервиса: по нему ibsrv публикует путь `/hs/<root>`. */
	root?: string;
}

/**
 * Выбор публикации для категории сервисов (Web- или HTTP-сервисы).
 *
 * `publishByDefault: true` — публикуются все сервисы категории; список `services`
 * при этом игнорируется. Иначе публикуются только перечисленные в `services`
 * (пустой список — не публикуется ничего).
 */
export interface ServiceSelection {
	/** Публиковать все сервисы категории, включая сервисы расширений. */
	publishByDefault: boolean;
	/** Конкретные сервисы (когда publishByDefault = false). */
	services: readonly PublishedService[];
}

/** Что публиковать автономным сервером. */
export interface PublicationOptions {
	/** Публиковать стандартный интерфейс OData. */
	odata: boolean;
	/** Публикация Web-сервисов (SOAP). */
	webServices: ServiceSelection;
	/** Публикация HTTP-сервисов. */
	httpServices: ServiceSelection;
}

/** Файловая база. */
export interface FileDatabase {
	kind: 'file';
	/** Абсолютный путь к каталогу файловой ИБ. */
	path: string;
}

/** База в СУБД. */
export interface DbmsDatabase {
	kind: 'dbms';
	/** Тип СУБД: MSSQLServer, PostgreSQL, IBMDB2, OracleDatabase. */
	dbms: string;
	/** Имя сервера СУБД. */
	server: string;
	/** Имя базы данных. */
	name: string;
	/** Пользователь СУБД. */
	user?: string;
	/** Пароль пользователя СУБД. */
	password?: string;
}

/** База, которую автономный сервер открывает сам. */
export type PublicationDatabase = FileDatabase | DbmsDatabase;

/** Параметры генерации конфигурации автономного сервера. */
export interface ServerConfigOptions {
	/** Сетевой интерфейс (localhost/any/IP). */
	host: string;
	/** HTTP-порт. */
	port: number;
	/** База, которую публикует сервер. */
	database: PublicationDatabase;
	/** Имя информационной базы автономного сервера. */
	infobaseName: string;
	/** Разрешить выдачу клиентских лицензий. */
	distributeLicenses: boolean;
	/** Базовый путь публикации (нормализуется). */
	base: string;
	/** Что публиковать. */
	publication: PublicationOptions;
}

/** Параметры сервера, прочитанные из существующего конфига публикации. */
export interface ParsedServerParams {
	/** Сетевой интерфейс (server.address). */
	host?: string;
	/** HTTP-порт (server.port). */
	port?: number;
	/** Каталог файловой базы (database.path). */
	dbPath?: string;
	/** Тип СУБД (database.dbms). */
	dbms?: string;
	/** Сервер СУБД (database.server). */
	dbServer?: string;
	/** Имя базы данных (database.name). */
	dbName?: string;
	/** Базовый путь публикации (http[].base). */
	base?: string;
	/** Выдача лицензий (infobase.distribute-licenses). */
	distributeLicenses?: boolean;
	/** Публикация стандартного интерфейса OData (http[].odata.publish). */
	odata?: boolean;
}

/**
 * Извлекает параметры сервера из YAML-конфига публикации.
 *
 * Используется, чтобы учитывать ручные правки файла (например, порт): конфиг —
 * источник истины для уже созданного файла. Парсер рассчитан на формат, который
 * генерирует {@link buildServerConfigYaml}.
 *
 * @param yaml - Содержимое конфигурационного файла
 * @returns Найденные параметры (отсутствующие — undefined)
 */
export function parseServerConfigParams(yaml: string): ParsedServerParams {
	const host = yaml.match(/^\s*address:\s*(\S+)\s*$/m)?.[1];
	const portStr = yaml.match(/^\s*port:\s*(\d+)\s*$/m)?.[1];
	const dbPath = yaml.match(/^database:[ \t]*\r?\n[ \t]+path:[ \t]*(.+?)[ \t]*\r?$/m)?.[1];
	const database = readYamlSection(yaml, 'database');
	const base = yaml.match(/^\s*-\s*base:\s*(\S+)\s*$/m)?.[1];
	const lic = yaml.match(/^\s*distribute-licenses:\s*(yes|no)\b/m)?.[1];
	const odata = yaml.match(/^\s*odata:\s*\r?\n\s*publish:\s*(yes|no|true|false)\b/m)?.[1];
	return {
		host: host || undefined,
		port: portStr ? Number(portStr) : undefined,
		dbPath: dbPath || undefined,
		dbms: database.dbms || undefined,
		dbServer: database.server || undefined,
		dbName: database.name || undefined,
		base: base || undefined,
		distributeLicenses: lic ? lic === 'yes' : undefined,
		odata: odata ? odata === 'yes' || odata === 'true' : undefined,
	};
}

/**
 * Плоские поля секции YAML.
 *
 * @param yaml - Текст YAML
 * @param section - Имя секции
 * @returns Поля секции; пустой объект, если секции нет
 */
function readYamlSection(yaml: string, section: string): Record<string, string> {
	const fields: Record<string, string> = {};
	let inside = false;
	for (const line of yaml.split(/\r?\n/)) {
		if (!inside) {
			if (line === `${section}:`) {
				inside = true;
			}
			continue;
		}
		if (line.length > 0 && !/^[ \t]/.test(line)) {
			break;
		}
		const match = /^[ \t]+([A-Za-z0-9-]+):[ \t]*(.*)$/.exec(line);
		if (!match) {
			continue;
		}
		fields[match[1]] = unquoteYamlScalar(match[2]);
	}
	return fields;
}

/**
 * Снимает двойные кавычки YAML-скаляра.
 *
 * @param raw - Текст после двоеточия
 * @returns Значение без обрамления
 */
function unquoteYamlScalar(raw: string): string {
	const value = raw.trim();
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		return value.slice(1, -1).replaceAll('\\"', '"').replaceAll('\\\\', '\\');
	}
	return value;
}

/**
 * Скаляр секции database, кроме пути файловой базы.
 *
 * @param value - Значение поля
 * @returns Текст поля
 */
function yamlScalar(value: string): string {
	if (value !== '' && !/[\n\r:#"'\\]/.test(value) && !/^\s|\s$/.test(value)) {
		return value;
	}
	return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\r', '\\r').replaceAll('\n', '\\n')}"`;
}

/**
 * Секция `database` конфига ibsrv.
 *
 * @param database - Файловая база или база в СУБД
 * @returns Строки YAML
 */
function databaseLines(database: PublicationDatabase): string[] {
	if (database.kind === 'file') {
		return ['database:', `  path: ${database.path}`];
	}
	const lines = [
		'database:',
		`  dbms: ${yamlScalar(database.dbms)}`,
		`  server: ${yamlScalar(database.server)}`,
		`  name: ${yamlScalar(database.name)}`,
	];
	if (database.user !== undefined) {
		lines.push(`  user: ${yamlScalar(database.user)}`);
	}
	if (database.password !== undefined) {
		lines.push(`  password: ${yamlScalar(database.password)}`);
	}
	return lines;
}

/** Адреса опубликованной информационной базы. */
export interface ServerUrls {
	/** Корень публикации, например http://localhost:8314/ib/ */
	root: string;
	/** OData $metadata. */
	odataMetadata: string;
}

/**
 * Приводит базовый путь публикации к каноничному виду без ведущих/замыкающих `/`.
 *
 * `'/'`, `''`, `'/ib/'`, `'ib'` → `''`, `''`, `'ib'`, `'ib'` соответственно.
 *
 * @param base - Базовый путь публикации из настроек
 * @returns Нормализованный сегмент (без слэшей) или пустая строка для корня
 */
export function normalizeHttpBase(base: string | undefined): string {
	if (!base) {
		return '';
	}
	return base.trim().replace(/^\/+/, '').replace(/\/+$/, '');
}

/**
 * Преобразует булево в литерал YAML, понятный ibsrv (`yes`/`no`).
 *
 * @param value - Значение
 * @returns 'yes' или 'no'
 */
function yamlBool(value: boolean): string {
	return value ? 'yes' : 'no';
}

/**
 * Формирует строки секции категории сервисов (web-services/http-services).
 *
 * `publish-by-default` касается сервисов основной конфигурации, сервисы
 * расширений публикует `publish-extensions-by-default`: у выбора «все сервисы»
 * значение у них одно. Перечисленным сервисам пишется корневой URL: без него
 * ibsrv не публикует путь `/hs/<root>`.
 *
 * @param key - Ключ секции YAML (`web-services` или `http-services`)
 * @param selection - Выбор публикации категории
 * @returns Строки YAML с отступом публикации (уровень внутри элемента http)
 */
function serviceSectionLines(key: string, selection: ServiceSelection): string[] {
	const lines = [
		`    ${key}:`,
		`      publish-by-default: ${yamlBool(selection.publishByDefault)}`,
		`      publish-extensions-by-default: ${yamlBool(selection.publishByDefault)}`,
	];
	if (!selection.publishByDefault && selection.services.length > 0) {
		lines.push('      service:');
		for (const service of selection.services) {
			lines.push(`        - name: ${service.name}`);
			if (service.root) {
				lines.push(`          root: ${service.root}`);
			}
			lines.push('          publish: yes');
		}
	}
	return lines;
}

/**
 * Строит полный YAML-конфиг автономного сервера для `ibsrv --config`.
 *
 * @param options - Параметры сервера и публикации
 * @returns Текст YAML-файла (с завершающим переводом строки)
 */
export function buildServerConfigYaml(options: ServerConfigOptions): string {
	const segment = normalizeHttpBase(options.base);
	const base = segment ? '/' + segment : '/';
	const lines = [
		'server:',
		`  address: ${options.host}`,
		`  port: ${options.port}`,
		...databaseLines(options.database),
		'infobase:',
		`  name: ${yamlScalar(options.infobaseName)}`,
		`  distribute-licenses: ${yamlBool(options.distributeLicenses)}`,
		'http:',
		`  - base: ${base}`,
		'    odata:',
		`      publish: ${yamlBool(options.publication.odata)}`,
		...serviceSectionLines('web-services', options.publication.webServices),
		...serviceSectionLines('http-services', options.publication.httpServices),
	];
	return lines.join('\n') + '\n';
}

/**
 * Строит адреса опубликованной ИБ.
 *
 * @param host - Хост (например, 'localhost')
 * @param port - HTTP-порт сервера
 * @param base - Базовый путь публикации (нормализуется)
 * @returns Набор URL (корень, OData $metadata)
 */
export function buildServerUrls(host: string, port: number, base: string | undefined): ServerUrls {
	const segment = normalizeHttpBase(base);
	const root = `http://${host}:${port}/${segment ? segment + '/' : ''}`;
	return {
		root,
		odataMetadata: `${root}odata/standard.odata/$metadata`,
	};
}

/**
 * Строит URL конкретного HTTP-сервиса по его корневому пути.
 *
 * @param urls - Базовые адреса (см. {@link buildServerUrls})
 * @param serviceRoot - Корневой URL HTTP-сервиса (свойство сервиса в метаданных)
 * @returns URL вида http://host:port/<base>/hs/<root>
 */
export function buildHttpServiceUrl(urls: ServerUrls, serviceRoot: string): string {
	return `${urls.root}hs/${serviceRoot.replace(/^\/+/, '')}`;
}
