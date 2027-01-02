/**
 * Адаптер CLI vanessa-runner 3.x.
 *
 * Правила синтаксиса 3.x:
 * - команды сгруппированы: `cf compile`, `test xunit`, `infobase init`, …;
 * - все опции идут СТРОГО ПЕРЕД позиционными аргументами;
 * - часть флагов называется иначе, чем в 2.x (`--updatedb` → `--update-db`).
 *
 * Использует нативные возможности 3.x там, где они лучше двухшаговых
 * потоков 2.x: разборка .cfe-файла выполняется одной командой
 * `cfe decompile --cfe-file`.
 *
 * Флаг `--ibcmd` адаптер не добавляет: это настройка проекта и задаётся
 * пользователем в файле настроек vanessa-runner (vrunner.ibcmd в
 * autumn-properties.json).
 */

import {
	VRunnerCliAdapter,
	VRunnerIntent,
	CommonArgs,
	EdtRunnerArgs,
	assertNever,
	lastPathSegment,
} from './intents';

/** Путь встроенных дымовых тестов vanessa-add (макрос раскрывает vrunner). */
const DEFAULT_XUNIT_TESTS_PATH = '$addRoot/tests/smoke';

/**
 * Команды без собственной опции `--settings`. Файл настроек vanessa-runner
 * читает до разбора команды, а корневая команда объявляет `--settings` своей
 * опцией, поэтому таким командам он передаётся перед группой.
 */
const COMMANDS_WITHOUT_SETTINGS = new Set(['infobase extensions list']);

/** Команды запуска 1С: только у них есть опция `--additional`. */
const LAUNCH_COMMANDS = new Set([
	'run enterprise', 'run designer', 'test vanessa', 'test xunit', 'test yaxunit', 'test vanessa-mcp start',
]);

/** Команды открытого сеанса Vanessa Automation: обращаются к его серверу MCP, базу не открывают. */
const SESSION_COMMANDS = new Set(['test vanessa-mcp run', 'test vanessa-mcp status', 'test vanessa-mcp stop']);

/** Опции подключения и платформы, которых нет у `validate edt`. */
const CONNECTION_OPTIONS = ['--ibconnection', '--db-user', '--db-pwd', '--v8version'];

/**
 * Сквозные опции, которых нет у команды. Перекрытия профиля планировщик
 * добавляет ко всем командам, а незнакомую опцию разбор 3.x не принимает.
 */
function unsupportedCommonOptions(command: string): string[] {
	const result = LAUNCH_COMMANDS.has(command) ? [] : ['--additional'];
	if (command === 'validate edt' || SESSION_COMMANDS.has(command)) {
		result.push(...CONNECTION_OPTIONS);
	} else if (command.startsWith('cluster ')) {
		// Базу кластера задают опции кластера, строки подключения у этих команд нет
		result.push('--ibconnection');
	}
	return result;
}

/** Убирает из опций перечисленные вместе со значениями. */
function withoutOptions(options: string[], names: string[]): string[] {
	const result: string[] = [];
	for (let index = 0; index < options.length; index++) {
		const token = options[index];
		if (names.includes(token)) {
			index++;
		} else if (!names.some((name) => token.startsWith(`${name}=`))) {
			result.push(token);
		}
	}
	return result;
}

/**
 * Опция со значением. Значение с ведущим дефисом разбор 3.x через пробел
 * принимает за следующую опцию, поэтому оно идёт через знак равенства.
 */
function valued(name: string, value: string): string[] {
	return value.startsWith('-') ? [`${name}=${value}`] : [name, value];
}

/**
 * Опции 1cedtcli для загрузки проекта EDT самим раннером.
 *
 * Формат задаётся явно: каталог проекта иначе можно принять за XML.
 */
function edtSourceOptions(edt: EdtRunnerArgs): string[] {
	const args = [
		'--src-format', 'edt',
		...(edt.cli ? valued('--edt-path', edt.cli) : []),
		...valued('--edt-workspace', edt.workspace),
		...valued('--edt-timeout', String(edt.timeoutSeconds)),
	];
	for (const vmarg of edt.vmargs) {
		args.push(...valued('--edt-vmargs', vmarg));
	}
	return args;
}

/** Сквозные опции: пары «опция, значение». */
function common(intent: { common?: CommonArgs }): string[] {
	const args = intent.common ?? [];
	const result: string[] = [];
	for (let index = 0; index < args.length; index += 2) {
		result.push(...(index + 1 < args.length ? valued(args[index], args[index + 1]) : [args[index]]));
	}
	return result;
}

/**
 * Переводит отбор сеансов из записи 2.x в опции 3.x.
 *
 * В 2.x отбор пишется одной строкой `appid=Designer|name=Иванов`, в 3.x
 * каждый ключ своей опцией: `--filter-app` и `--filter-name`, значения
 * внутри каждой перечисляются через `;`, условия объединяются по ИЛИ.
 * Режиму `EXCEPT` соответствует флаг `--filter-except`.
 *
 * @param filter - Строка отбора в записи 2.x
 * @param mode - Режим отбора 2.x (`EXCEPT`, `ONLY`, `OFF`)
 * @returns Опции 3.x
 */
function sessionFilterOptions(filter?: string, mode?: string): string[] {
	const normalizedMode = mode?.trim().toUpperCase();
	if (normalizedMode === 'OFF') {
		return [];
	}
	if (normalizedMode !== undefined && !['EXCEPT', 'ONLY'].includes(normalizedMode)) {
		throw new Error(
			`Режим отбора сеансов ${mode} в vanessa-runner 3.x не поддерживается: ` +
			'есть только EXCEPT (все сеансы, кроме подходящих) и ONLY (поведение по умолчанию).'
		);
	}

	const options: string[] = [];
	for (const part of (filter ?? '').split('|')) {
		const condition = part.trim();
		if (condition === '') {
			continue;
		}
		const separator = condition.indexOf('=');
		const key = separator < 0 ? '' : condition.slice(0, separator).trim().toLowerCase();
		const value = separator < 0 ? '' : condition.slice(separator + 1).trim();
		if (value === '') {
			continue;
		}
		if (key === 'appid') {
			options.push('--filter-app', value);
		} else if (key === 'name') {
			options.push('--filter-name', value);
		} else {
			throw new Error(
				`Отбор сеансов «${condition}» не разобран: в записи отбора допустимы ` +
				'appid=<приложения> и name=<пользователи>, значения через точку с запятой.'
			);
		}
	}

	if (normalizedMode === 'EXCEPT') {
		// Инверсию без условий отбора отвергает сам vanessa-runner, и текст у него
		// понятнее нашего: он называет опции, которых не хватает
		options.push('--filter-except');
	}
	return options;
}

/** Собирает команду: группа + опции + позиционные (опции всегда первыми). */
function cmd(group: string[], allOptions: string[], positionals: string[]): string[] {
	const command = group.join(' ');
	const options = withoutOptions(allOptions, unsupportedCommonOptions(command));
	if (COMMANDS_WITHOUT_SETTINGS.has(command)) {
		const index = options.findIndex((token) => token === '--settings' || token.startsWith('--settings='));
		if (index !== -1) {
			const settings = options.splice(index, options[index] === '--settings' ? 2 : 1);
			return [...settings, ...group, ...options, ...positionals];
		}
	}
	return [...group, ...options, ...positionals];
}

/** Адаптер синтаксиса vanessa-runner 3.x. */
export class V3CliAdapter implements VRunnerCliAdapter {
	public plan(intent: VRunnerIntent): string[][] {
		switch (intent.kind) {
			// ---- Информационная база ----
			case 'infobase.init': {
				const options = intent.src !== undefined ? ['--src', intent.src] : [];
				return [cmd(['infobase', 'init'], [...options, ...common(intent)], [])];
			}
			case 'infobase.updateDb':
				// Без --target 3.x обновляет ещё и все расширения, а в 2.x updatedb
				// трогает только основную конфигурацию: держим одинаковое поведение.
				return [cmd(['infobase', 'update'], ['--target', 'main', ...common(intent)], [])];
			case 'infobase.updateExtension':
				return [cmd(['infobase', 'update'], ['--target', intent.extensionName, ...common(intent)], [])];
			case 'infobase.dumpDt':
				return [cmd(['infobase', 'dump-dt'], common(intent), [intent.out])];
			case 'infobase.restoreDt':
				return [cmd(['infobase', 'restore-dt'], common(intent), [intent.file])];
			case 'infobase.listExtensions': {
				const options = intent.json ? ['--json'] : [];
				return [cmd(['infobase', 'extensions', 'list'], [...options, ...common(intent)], [])];
			}

			// ---- Конфигурация ----
			case 'cf.build':
				return [cmd(['cf', 'compile'], ['--src', intent.src, ...common(intent)], [intent.out])];
			case 'cf.decompileFile':
				return [cmd(['cf', 'decompile'], ['--cf-file', intent.file, ...common(intent)], [intent.out])];
			case 'cf.dumpIbToSrc':
				return [cmd(['cf', 'decompile'], [...(intent.sync ? ['--sync'] : []), ...common(intent)], [intent.out])];
			case 'cf.unloadIbToCf':
				return [cmd(['cf', 'unload'], common(intent), [intent.out])];
			case 'cf.makeDist':
				// cf make-dist OUT — путь к файлу поставки конфигурации (.cf) позиционно.
				return [cmd(['cf', 'make-dist'], common(intent), [intent.out])];
			case 'cf.loadFromSrc': {
				// cf load принимает и каталог исходников, и .cf-файл, и сам обновляет
				// конфигурацию БД, пока не сказано обратное.
				const options: string[] = [];
				if (intent.listFile !== undefined) {
					options.push('--list', intent.listFile);
				}
				if (intent.increment) {
					// Инкремент по индексу изменений (в 2.x — --git-increment)
					options.push('--increment');
				}
				if (intent.edt !== undefined) {
					options.push(...edtSourceOptions(intent.edt));
				}
				if (!intent.updateDb) {
					options.push('--no-update-db');
				}
				return [cmd(['cf', 'load'], [...options, ...common(intent)], [intent.src])];
			}
			case 'cf.loadFileToIb': {
				const options = intent.updateDb ? [] : ['--no-update-db'];
				return [cmd(['cf', 'load'], [...options, ...common(intent)], [intent.file])];
			}

			// ---- Расширения ----
			case 'cfe.buildCfe': {
				// cfe compile требует --extension-name; при отсутствии имени из
				// метаданных используется имя каталога исходников
				const name = intent.extensionName ?? lastPathSegment(intent.src);
				const options = ['--src', intent.src, '--extension-name', name];
				return [cmd(['cfe', 'compile'], [...options, ...common(intent)], [intent.out])];
			}
			case 'cfe.loadFromSrc': {
				const options = ['--extension-name', intent.extensionName];
				if (intent.increment) {
					options.push('--increment');
				}
				// В 3.x и cf load, и cfe load обновляют БД по умолчанию;
				// отключается флагом --no-update-db.
				if (!intent.updateDb) {
					options.push('--no-update-db');
				}
				return [cmd(['cfe', 'load'], [...options, ...common(intent)], [intent.src])];
			}
			case 'cfe.loadFromCfeFile':
				return [cmd(
					['cfe', 'load'],
					['--extension-name', intent.extensionName, ...(intent.active ? ['--active'] : []), ...common(intent)],
					[intent.file]
				)];
			case 'cfe.dumpIbToSrc': {
				const options = ['--extension-name', intent.extensionName, ...(intent.sync ? ['--sync'] : []), ...common(intent)];
				return [cmd(['cfe', 'decompile'], options, [intent.out])];
			}
			case 'cfe.unloadIbToCfe':
				return [cmd(['cfe', 'unload'], ['--extension-name', intent.extensionName, ...common(intent)], [intent.out])];
			case 'cfe.decompileCfeFile': {
				// Одна команда 3.x. Временную ИБ vanessa-runner создаёт, только когда
				// база не задана ни в вызове, ни в файле настроек; иначе файл грузится
				// в эту базу, поэтому профиль и перекрытия идут как у остальных команд.
				const options = ['--cfe-file', intent.file, '--extension-name', intent.extensionName, ...common(intent)];
				return [cmd(['cfe', 'decompile'], options, [intent.out])];
			}

			// ---- Внешние обработки ----
			case 'epf.build':
				// -R: в 2.x compileepf обходил каталог рекурсивно, в 3.x нужен флаг
				return [cmd(['epf', 'compile'], ['--out', intent.out, '-R', ...common(intent)], [intent.src])];
			case 'epf.decompile':
				return [cmd(['epf', 'decompile'], ['--out', intent.out, '-R', ...common(intent)], [intent.input])];

			// ---- Запуск ----
			case 'run.enterprise': {
				const options: string[] = [];
				if (intent.command !== undefined) {
					options.push(...valued('--command', intent.command));
				}
				if (intent.execute !== undefined) {
					options.push('--execute', intent.execute);
				}
				if (intent.noWait) {
					options.push('--no-wait');
				}
				return [cmd(['run', 'enterprise'], [...options, ...common(intent)], [])];
			}
			case 'run.designer': {
				const options: string[] = [];
				if (intent.additional !== undefined) {
					options.push(...valued('--additional', intent.additional));
				}
				if (intent.noWait) {
					options.push('--no-wait');
				}
				return [cmd(['run', 'designer'], [...options, ...common(intent)], [])];
			}

			// ---- Тесты и проверка ----
			case 'test.xunit': {
				// Путь к тестам в 3.x — позиционный и обязателен на практике:
				// без него команда завершается ошибкой чтения параметров.
				// Опции обязаны стоять до позиционного аргумента.
				const options: string[] = [];
				if (intent.reportsXunit !== undefined) {
					options.push('--reportsxunit', intent.reportsXunit);
				}
				if (intent.additional !== undefined) {
					options.push(...valued('--additional', intent.additional));
				}
				return [cmd(['test', 'xunit'], [...options, ...common(intent)], [intent.testsPath ?? DEFAULT_XUNIT_TESTS_PATH])];
			}
			case 'test.vanessa': {
				const options: string[] = [];
				if (intent.vanessaSettings !== undefined) {
					options.push('--vanessasettings', intent.vanessaSettings);
				}
				if (intent.bddrunnerPath) {
					options.push('--bddrunner-path', intent.bddrunnerPath);
				}
				if (intent.featurePath !== undefined) {
					options.push('--feature-path', intent.featurePath);
				}
				for (const scenario of intent.scenarios ?? []) {
					options.push('--scenario', scenario);
				}
				return [cmd(['test', 'vanessa'], [...options, ...common(intent)], [])];
			}
			case 'test.vanessaSessionStart': {
				const options: string[] = [];
				if (intent.vanessaPath !== undefined) {
					options.push(...valued('--vanessa-path', intent.vanessaPath));
				}
				if (intent.vanessaSettings !== undefined) {
					options.push(...valued('--vanessasettings', intent.vanessaSettings));
				}
				return [cmd(['test', 'vanessa-mcp', 'start'], [...options, ...common(intent)], [])];
			}
			case 'test.vanessaSessionRun': {
				const options = [...valued('--feature-path', intent.featurePath)];
				if (intent.scenario !== undefined) {
					options.push(...valued('--scenario', intent.scenario));
				}
				if (intent.noWait) {
					options.push('--no-wait');
				}
				return [cmd(['test', 'vanessa-mcp', 'run'], [...options, ...common(intent)], [])];
			}
			case 'test.vanessaSessionStatus': {
				const options = intent.runId !== undefined ? valued('--run-id', intent.runId) : [];
				return [cmd(['test', 'vanessa-mcp', 'status'], [...options, ...common(intent)], [])];
			}
			case 'test.vanessaSessionStop':
				return [cmd(['test', 'vanessa-mcp', 'stop'], common(intent), [])];
			case 'test.yaxunit': {
				// Штатная команда 3.x: секцию vrunner.test.yaxunit раннер читает сам.
				// Готовый конфиг он использует как есть, поэтому фильтр и отчёт
				// передаются только без него.
				const options: string[] = [];
				if (intent.configPath !== undefined) {
					options.push('--yaxunit-config', intent.configPath);
				}
				if (intent.filter?.extensions?.length) {
					options.push('--ext', intent.filter.extensions.join(','));
				}
				if (intent.filter?.modules?.length) {
					options.push('--modules', intent.filter.modules.join(','));
				}
				if (intent.filter?.tests?.length) {
					options.push('--tests', intent.filter.tests.join(','));
				}
				if (intent.report !== undefined) {
					// Пара опций из командной строки перекрывает пару из настроек,
					// а устаревшую --report перекрыл бы report-path из настроек
					options.push('--report-format', 'jUnit', '--report-path', intent.report);
				}
				if (intent.ordinaryApp !== undefined) {
					options.push('--ordinaryapp', intent.ordinaryApp);
				}
				if (intent.exitCodePath !== undefined) {
					options.push('--exitcode', intent.exitCodePath);
				}
				if (intent.additional !== undefined) {
					options.push(...valued('--additional', intent.additional));
				}
				if (intent.noWait) {
					options.push('--no-wait');
				}
				return [cmd(['test', 'yaxunit'], [...options, ...common(intent)], [])];
			}
			case 'validate.syntaxCheck':
				return [cmd(['validate', 'syntax-check'], common(intent), [])];
			case 'validate.edt': {
				const options = [
					...(intent.src !== undefined ? ['--src', intent.src] : []),
					...(intent.junitPath !== undefined ? ['--report-format', 'junit', '--report-path', intent.junitPath] : []),
				];
				return [cmd(['validate', 'edt'], [...options, ...common(intent)], [])];
			}

			// ---- Сеансы информационной базы ----
			case 'session.lock': {
				if (intent.lockStart !== undefined || intent.lockEnd !== undefined) {
					throw new Error('В vanessa-runner 3.x блокировка действует сразу. Параметры lockStart и lockEnd доступны только в 2.x.');
				}
				const options: string[] = [];
				if (intent.accessCode) {
					options.push(...valued('--uccode', intent.accessCode));
				}
				if (intent.deniedMessage) {
					options.push(...valued('--denied-message', intent.deniedMessage));
				}
				return [cmd(['cluster', 'session', 'lock'], [...options, ...common(intent)], [])];
			}
			case 'session.unlock': {
				const options: string[] = [];
				if (intent.accessCode) {
					options.push(...valued('--uccode', intent.accessCode));
				}
				return [cmd(['cluster', 'session', 'unlock'], [...options, ...common(intent)], [])];
			}
			case 'session.kill': {
				const options: string[] = [...sessionFilterOptions(intent.filter, intent.filterMode)];
				if (intent.withoutLock) {
					options.push('--no-lock');
				}
				if (intent.timeoutSeconds !== undefined) {
					options.push('--timeout', String(intent.timeoutSeconds));
				} else if (intent.retry !== undefined) {
					// --retry игнорируется при заданном --timeout, поэтому передаём только один
					options.push('--retry', String(intent.retry));
				}
				return [cmd(['cluster', 'session', 'kill'], [...options, ...common(intent)], [])];
			}
			case 'session.closed': {
				const options: string[] = [...sessionFilterOptions(intent.filter, intent.filterMode)];
				if (intent.timeoutSeconds !== undefined) {
					options.push('--timeout', String(intent.timeoutSeconds));
				}
				return [cmd(['cluster', 'session', 'closed'], [...options, ...common(intent)], [])];
			}
			case 'session.list': {
				const options: string[] = [...sessionFilterOptions(intent.filter, intent.filterMode)];
				if (intent.connections) {
					options.push('--connections');
				}
				return [cmd(['cluster', 'session', 'list'], [...options, ...common(intent)], [])];
			}

			// ---- Регламентные задания ----
			// scheduledjobs из 2.x здесь в группе cluster
			case 'jobs.lock':
				return [cmd(['cluster', 'jobs', 'lock'], [...common(intent)], [])];
			case 'jobs.unlock':
				return [cmd(['cluster', 'jobs', 'unlock'], [...common(intent)], [])];

			default:
				return assertNever(intent);
		}
	}
}
