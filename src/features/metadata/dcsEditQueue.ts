import { directoryKey } from '../../shared/projectLayout';
import type { DcsPanelMessage } from './dcsPanelMessages';
import type { DcsInfoDto, DcsNodeDto, DcsSettingsDto } from './dcsEditorPanel';

type FlagEdit = { message: DcsPanelMessage; changes: Map<string, boolean>; count: number };
const closingWrites = new Map<string, Promise<void>>();

/** Повторное открытие ждёт записи только своей схемы. */
export function closingDcsEdits(file: string): Promise<void> | undefined {
	return closingWrites.get(directoryKey(file));
}

const sections = { 'dcs/set-selection': 'selection', 'dcs/set-filter': 'filter', 'dcs/set-order': 'order' } as const;

/** У одной правки md-sparrow адресуется целая группа, а не изменённая ячейка. */
function address(message: DcsPanelMessage): string {
	const { type, dataSet, dataPath, variant, payload } = message;
	const { path, index, section, parameter, dataPath: field, branch } = payload as Record<string, unknown>;
	if (type === 'dcs/set-user-field') {
		return JSON.stringify([type, variant, field, branch]);
	}
	return JSON.stringify([type, dataSet, dataPath, variant, path, index, section, parameter]);
}

/**
 * Все правки вкладки сразу попадают в общую очередь md-sparrow.
 * Для повторного открытия достаточно дождаться последней из них.
 */
export function createDcsEditQueue(
	enqueue: (job: () => Promise<void>) => Promise<void>,
	writeFlag: (edit: FlagEdit) => Promise<void>
) {
	let tail: FlagEdit | undefined;
	let last: Promise<void> | undefined;
	let cancelled = false;

	function schedule(job: () => Promise<void>, flag?: FlagEdit): Promise<void> {
		// Объединяем только соседние щелчки, пока запись ещё не началась.
		tail = flag;
		last = enqueue(async () => {
			if (tail === flag) { tail = undefined; }
			if (!cancelled) {
				await job();
			}
		});
		return last;
	}

	function receiveFlag(message: DcsPanelMessage): void {
		if (!message.flag) { return; }
		const { key, checked } = message.flag;
		if (tail && address(tail.message) === address(message)) {
			tail.changes.set(key, checked);
			tail.count++;
			return;
		}
		const edit: FlagEdit = { message, changes: new Map([[key, checked]]), count: 1 };
		void schedule(() => writeFlag(edit), edit);
	}

	// Удалённый макет и временную схему динамического списка после закрытия не меняем.
	function close(file?: string): void {
		if (!file) { cancelled = true; return; }
		const done = last;
		if (!done) { return; }
		const key = directoryKey(file);
		closingWrites.set(key, done);
		const clear = () => {
			if (closingWrites.get(key) === done) { closingWrites.delete(key); }
		};
		void done.then(clear, clear);
	}

	return { run: (job: () => Promise<void>) => schedule(job), receiveFlag, close };
}

function settingsNode(settings: DcsSettingsDto, path: unknown): DcsSettingsDto | DcsNodeDto | undefined {
	if (!Array.isArray(path)) { return undefined; }
	let node: DcsSettingsDto | DcsNodeDto = settings;
	for (const step of path) {
		if (!step || !Number.isInteger(step.index) || !['structure', 'columns', 'rows', 'points', 'series'].includes(step.list)) {
			return undefined;
		}
		const next: DcsNodeDto | undefined = (node as DcsNodeDto)[step.list as 'structure' | 'columns' | 'rows' | 'points' | 'series']?.[step.index];
		if (!next) { return undefined; }
		node = next;
	}
	return node;
}

interface Item { use?: boolean; items?: Item[] }

/** Собирает полезную нагрузку по последней подтверждённой модели, даже если исходная вкладка уже закрыта. */
export function dcsFlagPayload(
	{ message, changes }: FlagEdit, model: DcsInfoDto, settings?: DcsSettingsDto
): object | undefined {
	const { type, dataSet, dataPath } = message;
	const payload = message.payload as Record<string, unknown>;
	if (type === 'dcs/set-field') {
		const field = model.dataSets?.find((set) => set.name === dataSet)?.fields?.find((item) => item.dataPath === dataPath);
		if (!field) { return undefined; }
		const result: Record<string, Record<string, boolean>> = {};
		for (const [key, checked] of changes) {
			const [group, column] = key.split(':');
			if ((group !== 'useRestriction' && group !== 'attributeUseRestriction') ||
				!['field', 'condition', 'group', 'order'].includes(column)) { return undefined; }
			const current = field[group];
			result[group] ??= {
				field: !!current?.field, condition: !!current?.condition, group: !!current?.group, order: !!current?.order,
			};
			result[group][column] = checked;
		}
		return result;
	}
	if (type === 'dcs/set-parameter-value') {
		if (!changes.has('use')) { return undefined; }
		return { section: payload.section, parameter: payload.parameter, path: payload.path, use: changes.get('use') };
	}
	if (!settings) { return undefined; }
	if (type === 'dcs/set-user-field') {
		const { dataPath, branch } = payload;
		const field = settings.userFields?.find((item) => item.dataPath === dataPath && item.kind === 'case');
		if (typeof branch !== 'number' || !Number.isInteger(branch) || !field?.cases?.[branch] || !changes.has('use')) {
			return undefined;
		}
		return { dataPath, branch, use: changes.get('use') };
	}
	const node = settingsNode(settings, payload.path);
	if (type === 'dcs/set-appearance-item') {
		const index = payload.index;
		const item = typeof index === 'number' && node?.conditionalAppearance?.items?.[index];
		const checked = changes.get(JSON.stringify([index]));
		if (!item || checked === undefined) { return undefined; }
		return { path: payload.path, index, item: { ...item, use: checked ? undefined : false } };
	}
	if (!type || !Object.hasOwn(sections, type)) { return undefined; }
	const section = sections[type as keyof typeof sections];
	const items: Item[] | undefined = structuredClone(node?.[section]?.items);
	if (!items) { return undefined; }
	for (const [key, checked] of changes) {
		const position: unknown = JSON.parse(key);
		if (!Array.isArray(position) || !position.every(Number.isInteger)) { return undefined; }
		let item: Item | undefined = { items };
		for (const index of position) { item = item?.items?.[index]; }
		if (!item || !position.length) { return undefined; }
		if (checked) { delete item.use; } else { item.use = false; }
	}
	return { path: payload.path, items };
}
