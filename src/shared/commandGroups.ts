import type { CancellableProcessOptions } from './cancellableProcess';

/** Вывод процесса и отмена для шагов одного расширения. */
export type CommandGroupIO = Pick<CancellableProcessOptions, 'token' | 'onOutput'>;

type CommandGroupStage = (io: CommandGroupIO) => Promise<{ exitCode: number; error?: string }>;

/** Шаги одного объекта в пакетной операции. */
export interface CommandGroup {
	/** Индекс сразу после последнего шага этой группы. */
	end: number;
	prepare?: CommandGroupStage;
	finish?: CommandGroupStage;
	cleanup?: CommandGroupStage;
}

/**
 * Выполняет шаги по порядку. Ошибка прерывает шаги объекта, после чего
 * выполняется следующий объект. Код первой ошибки становится кодом задачи.
 *
 * @param groups - Группы в порядке выполнения
 * @param runStep - Запуск шага по индексу
 * @param options - Отмена, вывод и события завершения группы
 * @returns Промис, который разрешается итоговым кодом завершения
 */
export async function runCommandGroups(
	groups: readonly CommandGroup[],
	runStep: (index: number) => Promise<number>,
	options: CommandGroupIO & {
		onSuccess?: (groupIndex: number) => void;
	}
): Promise<number> {
	const cancelled = () => options.token?.isCancellationRequested;
	let batchExitCode = 0;
	let index = 0;
	for (const [groupIndex, group] of groups.entries()) {
		if (cancelled()) {
			return batchExitCode || 1;
		}
		let groupExitCode = 0;
		try {
			if (group.prepare) {
				groupExitCode = await runStage(group.prepare, options);
			}
			for (; index < group.end && groupExitCode === 0 && !cancelled(); index++) {
				groupExitCode = await runStep(index);
			}
			if (groupExitCode === 0 && !cancelled() && group.finish) {
				groupExitCode = await runStage(group.finish, options);
			}
		} finally {
			if (group.cleanup) {
				const cleanupExitCode = await runStage(group.cleanup, options);
				groupExitCode ||= cleanupExitCode;
			}
		}
		batchExitCode ||= groupExitCode;
		if (cancelled()) {
			return batchExitCode || 1;
		}
		if (groupExitCode === 0) {
			options.onSuccess?.(groupIndex);
		}
		index = group.end;
	}
	return batchExitCode;
}

async function runStage(stage: CommandGroupStage, io: CommandGroupIO): Promise<number> {
	try {
		const { exitCode, error } = await stage(io);
		if (error) {
			io.onOutput?.(`${error}\n`, 'stderr');
		}
		return exitCode;
	} catch (error) {
		io.onOutput?.(`${String(error)}\n`, 'stderr');
		return 1;
	}
}
