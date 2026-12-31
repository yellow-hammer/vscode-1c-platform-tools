/** Содержимое основной формы для показа в редакторе расширения. */
import * as path from 'node:path';
import { sameOrUnder, type ProjectLayout } from '../../shared/projectLayout';
import { edtBaseProjectOf } from '../edt/edtSourceBridge';
import { edtProjectName } from '../edt/edtRunner';
import type { FormAttributeDto, FormContentDto, FormItemDto } from './formViewerPanel';

export interface FormDataOrigin {
	/** Есть в рабочей форме и её сохранённом снимке. */
	borrowed?: boolean;
	/** Видно только из основной конфигурации. */
	inherited?: boolean;
}

/** Путь к оригиналу определяем по рабочей форме, даже при чтении временного файла редактора. */
export function baseFormSource(layout: ProjectLayout, file: string) {
	const matches = [...layout.extensions, ...layout.testExtensions].filter((entry) => sameOrUnder(file, entry.dir));
	if (matches.length !== 1) { return; }
	const [extension] = matches;
	const edt = extension.format === 'edt';
	const configurations = [layout.configuration, ...layout.others]
		.flatMap((entry) => entry?.format === extension.format ? [entry.dir] : []);
	const dir = edt ? edtBaseProjectOf(extension.dir, { configurations, projectName: edtProjectName })
		: configurations.length === 1 ? configurations[0] : undefined;
	if (!dir) { return; }
	return {
		formXmlFsPath: path.join(dir, path.relative(extension.dir, file)),
		cfgPath: edt ? path.join(dir, 'src', 'Configuration', 'Configuration.mdo') : path.join(dir, 'Configuration.xml'),
	};
}

/** Сохраняем порядок основной формы. Свои записи расширения идут после неё. */
function entries<T extends FormDataOrigin & { name?: string }>(
	base: readonly T[] = [], local: readonly T[] = [], combine?: (source: T, current: T) => T
): T[] {
	const byName = new Map(local.map((entry) => [entry.name?.toLowerCase(), entry]));
	const result = base.map((source) => {
		const key = source.name?.toLowerCase();
		const current = byName.get(key);
		byName.delete(key);
		if (current) { return combine && current.borrowed ? combine(source, current) : current; }
		return combine ? combine(source, { ...source, inherited: true }) : { ...source, inherited: true };
	});
	return [...result, ...byName.values()];
}

function attributes(base: FormAttributeDto, current: FormAttributeDto): FormAttributeDto {
	return {
		...current,
		columns: entries(base.columns, current.inherited ? [] : current.columns),
	};
}

/** В файле расширения остаются собственные значения. Дополняем только данные представления. */
export function inheritedFormContent(local: FormContentDto, base: FormContentDto): FormContentDto {
	if (!local.adopted) { return local; }
	const originals = new Map<string, FormItemDto>();
	function index(items: FormItemDto[]) {
		for (const item of items) {
			if (item.id) { originals.set(item.id, item); }
			if (item.items) { index(item.items); }
		}
	}
	index(base.items ?? []);
	function complete(item: FormItemDto): FormItemDto {
		const source = item.borrowed && item.id ? originals.get(item.id) : undefined;
		const result = { ...item, items: item.items?.map(complete) };
		if (!source || item.type !== source.type || item.name !== source.name) { return result; }
		const properties = { ...item.properties };
		if (!item.dataPath && source.dataPath) {
			result.dataPath = source.dataPath;
			properties.DataPath = source.dataPath;
		}
		// В выгрузке ссылка унаследованной кнопки равна 0, в 1C:EDT она пропущена.
		if ((!properties.CommandName || properties.CommandName === '0') && source.properties?.CommandName) {
			properties.CommandName = source.properties.CommandName;
		}
		return { ...result, properties };
	}
	return {
		...local, items: local.items?.map(complete),
		attributes: entries(base.attributes, local.attributes, attributes)
			.sort((left, right) => Number(Boolean(right.main)) - Number(Boolean(left.main))
				|| (left.name ?? '').localeCompare(right.name ?? '', 'ru')),
		commands: entries(base.commands, local.commands),
		parameters: entries(base.parameters, local.parameters),
		requiredPaths: [...new Set([...(local.requiredPaths ?? []), ...(base.requiredPaths ?? [])])],
	};
}

export function canDeleteFormItem(item: FormItemDto): boolean {
	return !item.borrowed && (item.items ?? []).every(canDeleteFormItem);
}
