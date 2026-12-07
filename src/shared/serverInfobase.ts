/**
 * Серверная информационная база для автономного сервера.
 *
 * Параметры СУБД берутся из профиля запуска: `dbms-type`, `dbms-server`,
 * `dbms-base`, `dbms-user`, `dbms-pwd`.
 */

import type { DbmsDatabase } from './ibsrvPublication';

/** Адрес из строки подключения `/S`. */
export interface ServerIbAddress {
	/** Хост кластера, вместе с портом, если он указан. */
	host: string;
	/** Имя информационной базы. */
	name: string;
}

/** Поля СУБД из профиля запуска. */
export interface ServerDbmsSettings {
	type?: string;
	server?: string;
	base?: string;
	user?: string;
	password?: string;
}

/** Результат разбора параметров СУБД. */
export type ServerDbmsResult =
	| { ok: true; database: DbmsDatabase }
	| { ok: false; message: string };

/** Имена СУБД для ibsrv. Ключ без учёта регистра, включая сокращения vanessa-runner. */
const DBMS_TYPES: Readonly<Record<string, string>> = {
	mssqlserver: 'MSSQLServer',
	mssql: 'MSSQLServer',
	postgresql: 'PostgreSQL',
	ibmdb2: 'IBMDB2',
	db2: 'IBMDB2',
	oracledatabase: 'OracleDatabase',
	oracle: 'OracleDatabase',
};

/**
 * Разбирает `/S<сервер>\<база>`.
 *
 * @param connection - Строка подключения профиля
 * @returns Адрес или undefined, если это не серверная база
 */
export function parseServerIbConnection(connection: string): ServerIbAddress | undefined {
	const trimmed = connection.trim();
	if (!/^\/S/i.test(trimmed)) {
		return undefined;
	}
	let body = trimmed.slice(2).trim();
	if (body.length >= 2 && body.startsWith('"') && body.endsWith('"')) {
		body = body.slice(1, -1).replaceAll('""', '"');
	}
	const splitAt = body.lastIndexOf('\\');
	if (splitAt <= 0 || splitAt === body.length - 1) {
		return undefined;
	}
	return { host: body.slice(0, splitAt), name: body.slice(splitAt + 1) };
}

/**
 * Ключ серверной базы: хост и имя без учёта регистра.
 *
 * @param address - Разобранный адрес
 * @returns Ключ для сравнения
 */
export function serverInfobaseKey(address: ServerIbAddress): string {
	return `${address.host.trim().toLowerCase()}\0${address.name.trim().toLowerCase()}`;
}

/**
 * Секция `database` конфига ibsrv из полей профиля.
 *
 * @param settings - Поля СУБД профиля
 * @returns База или сообщение, что заполнить
 */
export function serverDbmsFromProfile(settings: ServerDbmsSettings): ServerDbmsResult {
	const type = settings.type?.trim() ?? '';
	const server = settings.server?.trim() ?? '';
	const base = settings.base?.trim() ?? '';
	const user = settings.user?.trim() ?? '';
	if (!type || !server || !base || !user) {
		return { ok: false, message: 'Для серверной базы заполните в профиле параметры СУБД.' };
	}
	const dbms = DBMS_TYPES[type.toLowerCase()];
	if (!dbms) {
		return { ok: false, message: 'В профиле указан неизвестный тип СУБД.' };
	}
	const database: DbmsDatabase = { kind: 'dbms', dbms, server, name: base, user };
	if (settings.password) {
		database.password = settings.password;
	}
	return { ok: true, database };
}
