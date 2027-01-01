import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import type { StructuredCommandResult } from './commandExecutionTypes';
import { logger } from './logger';
import { envName } from './ovmPaths';
import { VRunnerManager } from './vrunnerManager';
import { projectRootKey, runWithProject } from './workspaceProjects';
import { untrustedWorkspaceBlocks, WORKSPACE_TRUST_REQUIRED } from './workspaceTrust';

const execAsync = promisify(exec);
const log = logger.scope('hooks');

const HOOKS_FILE = path.join('.1cpt', 'hooks.json');
const DEFAULT_TIMEOUT_MS = 30_000;

/** Объектная форма описания одного действия хука */
interface HookAction {
	command: string;
	continueOnError?: boolean;
	timeout?: number;
}

type HookStep = string | HookAction;

interface HookEntry {
	pre?: HookStep | HookStep[];
	post?: HookStep | HookStep[];
	onError?: HookStep | HookStep[];
}

interface HooksConfig {
	version?: number;
	hooks?: Record<string, HookEntry>;
}

/** Разобранный файл хуков и отметка файла, по которой он прочитан. */
interface CachedHooks {
	stamp: string;
	/** undefined: файл не разобрался */
	config: HooksConfig | undefined;
}

/** Кэш: ключ корня проекта → разобранный файл хуков */
const configCache = new Map<string, CachedHooks>();

async function loadConfig(workspaceRoot: string): Promise<HooksConfig | undefined> {
	const key = projectRootKey(workspaceRoot);
	const file = path.join(workspaceRoot, HOOKS_FILE);
	let stamp: string;
	try {
		const stat = await fs.stat(file);
		stamp = `${stat.mtimeMs}:${stat.size}`;
	} catch {
		configCache.delete(key);
		return undefined;
	}
	const cached = configCache.get(key);
	if (cached?.stamp === stamp) {
		return cached.config;
	}
	let config: HooksConfig | undefined;
	try {
		const text = await fs.readFile(file, 'utf-8');
		config = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as HooksConfig;
	} catch (error) {
		log.warn(`Хуки не выполняются, файл ${file} не прочитан: ${error instanceof Error ? error.message : String(error)}`);
		config = undefined;
	}
	configCache.set(key, { stamp, config });
	return config;
}

/**
 * Сбрасывает кэш хуков проекта.
 *
 * @param workspaceRoot - Корень проекта
 */
export function invalidateHooksCache(workspaceRoot: string): void {
	configCache.delete(projectRootKey(workspaceRoot));
}

function resolveEntry(config: HooksConfig, commandId: string): HookEntry | undefined {
	const hooks = config.hooks ?? {};
	return hooks[commandId] ?? hooks['*'];
}

function normalizeSteps(step: HookStep | HookStep[] | undefined): HookAction[] {
	if (!step) {
		return [];
	}
	const arr = Array.isArray(step) ? step : [step];
	return arr.map((s) =>
		typeof s === 'string' ? { command: s } : s
	);
}

interface HookStepResult {
	exitCode: number;
	output: string;
}

async function runStep(
	step: HookAction,
	env: NodeJS.ProcessEnv,
	cwd: string
): Promise<HookStepResult> {
	// Шаги приходят из .1cpt/hooks.json проекта: это команды оболочки из открытой папки
	if (untrustedWorkspaceBlocks(`хук: ${step.command}`)) {
		return { exitCode: 1, output: WORKSPACE_TRUST_REQUIRED };
	}
	const timeoutMs = (step.timeout ?? DEFAULT_TIMEOUT_MS / 1000) * 1000;
	try {
		const { stdout, stderr } = await execAsync(step.command, {
			cwd,
			env,
			timeout: timeoutMs,
			maxBuffer: 10 * 1024 * 1024,
			windowsHide: true,
		});
		const output = [stdout, stderr].filter(Boolean).join('\n');
		return { exitCode: 0, output };
	} catch (err: unknown) {
		const e = err as { code?: number | string; stdout?: string; stderr?: string };
		const output = [e.stdout, e.stderr].filter(Boolean).join('\n');
		return { exitCode: typeof e.code === 'number' ? e.code : 1, output };
	}
}

async function runPhase(
	steps: HookAction[],
	opts: HookContext,
	phaseName: keyof HookEntry,
	commandExitCode?: number
): Promise<HookStepResult | undefined> {
	if (steps.length === 0) {
		return;
	}
	const { cwd } = opts;
	const env = buildEnv(opts, phaseName, commandExitCode);
	for (const step of steps) {
		// Шаг могли добавить в редакторе и не заполнить: выполнять нечего
		if (step.command.trim() === '') {
			continue;
		}
		log.info(`[${phaseName}] ${step.command}`);
		const { exitCode, output } = await runStep(step, env, cwd);
		if (output) {
			for (const line of output.split('\n')) {
				if (line.trim()) {
					log.info(`[${phaseName}] ${line}`);
				}
			}
		}
		if (exitCode !== 0) {
			log.warn(`[${phaseName}] завершился с кодом ${exitCode}`);
			if (!step.continueOnError) {
				return { exitCode, output };
			}
		}
	}
}

function buildEnv(opts: HookContext, phase: keyof HookEntry, exitCode?: number): NodeJS.ProcessEnv {
	// Файлы окружения принадлежат проекту, даже если команда работает в подкаталоге.
	const env = runWithProject(opts.workspaceRoot, () => VRunnerManager.getInstance().launchEnv());
	const hook = {
		VRUNNER_COMMAND_ID: opts.commandId,
		VRUNNER_CWD: opts.cwd,
		VRUNNER_ARGS: opts.args.join(' '),
		VRUNNER_PHASE: phase,
		VRUNNER_EXIT_CODE: exitCode?.toString(),
	};
	for (const [name, value] of Object.entries(hook)) {
		env[envName(env, name)] = value;
	}
	return env;
}

interface HookContext {
	commandId: string;
	cwd: string;
	args: string[];
	workspaceRoot: string;
}

async function runPreHook(entry: HookEntry, opts: HookContext): Promise<HookStepResult | undefined> {
	const failure = await runPhase(normalizeSteps(entry.pre), opts, 'pre');
	if (failure) {
		await runPhase(normalizeSteps(entry.onError), opts, 'onError', failure.exitCode);
	}
	return failure;
}

/**
 * Цикл хуков для терминального режима (fire-and-forget запуск).
 *
 * - Нет хуков для команды → обычный запуск `runUntracked()` (уважает настройку
 *   execution.useTasks — может остаться сырым терминалом).
 * - Есть только pre → выполняем pre, затем обычный запуск (отслеживать незачем).
 * - Есть post/onError → выполняем pre, затем `runTracked()` с ожиданием exit code,
 *   затем post (exitCode === 0) или onError (exitCode !== 0).
 *
 * `trackCompletion` включает ожидание и без хуков: вызывающему нужно знать, что
 * команда закончилась (так возвращают базу держателю после монопольной команды).
 *
 * pre с ненулевым кодом (без continueOnError) блокирует запуск и запускает onError.
 */
export async function runHooksAroundTerminalTask(
	opts: HookContext & {
		runTracked: () => Promise<number>;
		runUntracked: () => void | Promise<void>;
		trackCompletion?: boolean;
	}
): Promise<void> {
	const config = await loadConfig(opts.workspaceRoot);
	const entry = config ? resolveEntry(config, opts.commandId) : undefined;

	if (!entry) {
		await runBody(opts);
		return;
	}
	if (await runPreHook(entry, opts)) {
		return;
	}

	const postSteps = normalizeSteps(entry.post);
	const onErrorSteps = normalizeSteps(entry.onError);
	if (postSteps.length === 0 && onErrorSteps.length === 0) {
		await runBody(opts);
		return;
	}

	const exitCode = await opts.runTracked();
	if (exitCode === 0) {
		await runPhase(postSteps, opts, 'post', exitCode);
	} else {
		await runPhase(onErrorSteps, opts, 'onError', exitCode);
	}
}

/**
 * Запуск команды без хуков: с ожиданием завершения или без.
 */
async function runBody(opts: {
	runTracked: () => Promise<number>;
	runUntracked: () => void | Promise<void>;
	trackCompletion?: boolean;
}): Promise<void> {
	if (opts.trackCompletion) {
		await opts.runTracked();
		return;
	}
	await opts.runUntracked();
}

interface RunWithHooksOptions extends HookContext {
	run: () => Promise<StructuredCommandResult>;
}

/**
 * Выполняет хуки и команду, результат которой ждёт вызывающий.
 *
 * @param opts - Команда и контекст запуска
 * @returns Промис, который разрешается результатом команды или ошибкой хука pre
 */
export async function runWithHooks(opts: RunWithHooksOptions): Promise<StructuredCommandResult> {
	const config = await loadConfig(opts.workspaceRoot);
	const entry = config ? resolveEntry(config, opts.commandId) : undefined;
	if (!entry) {
		return opts.run();
	}

	const failure = await runPreHook(entry, opts);
	if (failure) {
		return {
			success: false,
			exitCode: failure.exitCode,
			stdout: '',
			stderr: ['Команда не запущена из-за ошибки хука pre.', failure.output].filter(Boolean).join('\n'),
		};
	}

	let result: StructuredCommandResult;
	try {
		result = await opts.run();
	} catch (error) {
		await runPhase(normalizeSteps(entry.onError), opts, 'onError', 1);
		throw error;
	}
	const phase = result.success ? 'post' : 'onError';
	await runPhase(normalizeSteps(entry[phase]), opts, phase, result.exitCode);
	return result;
}

/**
 * Выполняет шаги хука без самой команды: проверка из редактора.
 *
 * @param workspaceRoot - Корень проекта
 * @param commandId - Идентификатор команды расширения
 * @param phase - Фаза: pre, post или onError
 * @returns Итог прогона и вывод шагов
 */
export async function runHookPhaseDry(
	workspaceRoot: string,
	commandId: string,
	phase: 'pre' | 'post' | 'onError'
): Promise<{ success: boolean; output: string }> {
	const config = await loadConfig(workspaceRoot);
	const entry = config ? resolveEntry(config, commandId) : undefined;
	const steps = normalizeSteps(entry?.[phase]);
	if (steps.length === 0) {
		return { success: true, output: 'шагов нет' };
	}

	const lines: string[] = [];
	// Команда не запускалась, поэтому код её завершения подставляем сами
	const commandExitCode = { pre: undefined, post: 0, onError: 1 }[phase];
	const env = buildEnv({ commandId, workspaceRoot, cwd: workspaceRoot, args: [] }, phase, commandExitCode);
	for (const step of steps) {
		if (step.command.trim() === '') {
			continue;
		}
		lines.push(`> ${step.command}`);
		const { exitCode, output } = await runStep(step, env, workspaceRoot);
		if (output.trim() !== '') {
			lines.push(output.trim());
		}
		if (exitCode !== 0) {
			lines.push(`шаг завершился с кодом ${exitCode}`);
			if (step.continueOnError !== true) {
				return { success: false, output: lines.join('\n') };
			}
		}
	}
	return { success: true, output: lines.join('\n') };
}
