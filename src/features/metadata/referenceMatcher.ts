import type { FormContentDto, FormItemDto } from './formViewerPanel';

export interface ReferenceTarget {
	kind: string;
	owner: string;
	member?: string;
	memberKind?: string;
	section?: string;
}

const kinds: Record<string, string> = {
	Catalog: 'Справочник Справочники', Document: 'Документ Документы', Enum: 'Перечисление Перечисления',
	DocumentJournal: 'ЖурналДокументов ЖурналыДокументов', Constant: 'Константа Константы',
	Report: 'Отчет Отчеты', DataProcessor: 'Обработка Обработки', Task: 'Задача Задачи',
	BusinessProcess: 'БизнесПроцесс БизнесПроцессы', ExchangePlan: 'ПланОбмена ПланыОбмена',
	ChartOfAccounts: 'ПланСчетов ПланыСчетов', ChartOfCharacteristicTypes: 'ПланВидовХарактеристик ПланыВидовХарактеристик',
	ChartOfCalculationTypes: 'ПланВидовРасчета ПланыВидовРасчета', InformationRegister: 'РегистрСведений РегистрыСведений',
	AccumulationRegister: 'РегистрНакопления РегистрыНакопления', AccountingRegister: 'РегистрБухгалтерии РегистрыБухгалтерии',
	CalculationRegister: 'РегистрРасчета РегистрыРасчета', CommonModule: 'ОбщийМодуль ОбщиеМодули',
	CommonForm: 'ОбщаяФорма ОбщиеФормы', CommonPicture: 'ОбщаяКартинка ОбщиеКартинки БиблиотекаКартинок',
	CommonAttribute: 'ОбщийРеквизит ОбщиеРеквизиты', CommonTemplate: 'ОбщийМакет ОбщиеМакеты',
	CommonCommand: 'ОбщаяКоманда ОбщиеКоманды', Subsystem: 'Подсистема Подсистемы', Role: 'Роль Роли',
	DefinedType: 'ОпределяемыйТип ОпределяемыеТипы', SessionParameter: 'ПараметрСеанса ПараметрыСеанса',
	FunctionalOption: 'ФункциональнаяОпция ФункциональныеОпции', FilterCriterion: 'КритерийОтбора КритерииОтбора',
	Language: 'Язык Языки', ExternalDataSource: 'ВнешнийИсточникДанных ВнешниеИсточникиДанных',
};

const members: Record<string, string> = {
	attribute: 'Attribute Реквизит Реквизиты', tabularAttribute: 'Attribute Реквизит Реквизиты',
	tabularSection: 'TabularSection ТабличнаяЧасть ТабличныеЧасти', value: 'EnumValue ЗначениеПеречисления ЗначенияПеречисления',
	form: 'Form Форма Формы', command: 'Command Команда Команды', template: 'Template Макет Макеты',
	dimension: 'Dimension Измерение Измерения', resource: 'Resource Ресурс Ресурсы',
	column: 'Column Графа', operation: 'Operation Операция', operationParameter: 'Parameter Параметр',
	urlTemplate: 'URLTemplate ШаблонURL', httpMethod: 'Method Метод', channel: 'Channel Канал',
	accountingFlag: 'AccountingFlag ПризнакУчета', extDimensionAccountingFlag: 'ExtDimensionAccountingFlag ПризнакУчетаСубконто',
	recalculation: 'Recalculation Перерасчет', addressingAttribute: 'AddressingAttribute РеквизитАдресации',
	table: 'Table Таблица', cube: 'Cube Куб', function: 'Function Функция',
};

function same(a: string | undefined, b: string | undefined): boolean {
	return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

function ownerMatches(parts: string[], target: ReferenceTarget): boolean {
	const [kind, name] = parts;
	if (!same(name, target.owner)) {
		return false;
	}
	const aliases = kinds[target.kind]?.split(' ') ?? [];
	const base = kind.replace(/(Ref|Object|Manager|RecordSet|RecordManager|Selection|List|Ссылка|Объект|Менеджер|НаборЗаписей)$/iu, '');
	return [target.kind, target.kind + 's', ...aliases].some((alias) => same(alias, kind) || same(alias, base));
}

function memberIndex(parts: string[], target: ReferenceTarget, qualified: boolean): number {
	let index = 0;
	if (target.section) {
		if (qualified && members.tabularSection.split(' ').some((key) => same(key, parts[index]))) {
			index++;
		}
		if (!same(parts[index++], target.section)) {
			return -1;
		}
	}
	const kind = target.memberKind ?? '';
	if (qualified && (members[kind] ?? kind).split(' ').some((key) => same(key, parts[index]))) {
		index++;
	}
	return index === parts.length - 1 && same(parts[index], target.member) ? index : -1;
}

function qualifiedIndex(parts: string[], target: ReferenceTarget): number {
	if (/^(Метаданные|Metadata)$/iu.test(parts[0])) {
		const index = qualifiedIndex(parts.slice(1), target);
		return index < 0 ? -1 : index + 1;
	}
	if (!ownerMatches(parts, target)) {
		return -1;
	}
	if (!target.member) {
		return parts.length === 2 ? 1 : -1;
	}
	const index = memberIndex(parts.slice(2), target, true);
	return index < 0 ? -1 : index + 2;
}

export function kindLabel(kind: string): string {
	return kinds[kind]?.split(' ')[0] ?? ({
		HTTPService: 'HTTPСервис', WebService: 'WebСервис', SettingsStorage: 'ХранилищеНастроек',
		DocumentNumerator: 'НумераторДокументов', ScheduledJob: 'РегламентноеЗадание',
		ExternalReport: 'ВнешнийОтчет', ExternalDataProcessor: 'ВнешняяОбработка',
		EventSubscription: 'ПодпискаНаСобытие', CommandGroup: 'ГруппаКоманд', Style: 'Стиль',
		FunctionalOptionsParameter: 'ПараметрФункциональныхОпций', Sequence: 'Последовательность',
		Queue: 'Очередь', IntegrationService: 'СервисИнтеграции', XDTOPackage: 'ПакетXDTO',
		WSReference: 'WSСсылка', Interface: 'Интерфейс', StyleItem: 'ЭлементСтиля',
		Bot: 'Бот', WebSocketClient: 'КлиентWebSocket', Form: 'Форма', Template: 'Макет',
	} as Record<string, string>)[kind] ?? kind;
}

export function targetLabel(target: ReferenceTarget): string {
	const member = members[target.memberKind ?? '']?.split(' ')[1];
	return [kindLabel(target.kind), target.owner, target.section && 'ТабличнаяЧасть', target.section,
		target.member && member, target.member].filter(Boolean).join('.');
}

export interface ReferencePoint {
	key: string;
	names: string[];
	value: string;
	section: string;
	itemId?: string;
	fieldPath?: string;
	queryOffset?: number;
}

/** Учитываем только данные свойств модели md-sparrow, исключая имена объявлений и произвольный текст. */
export function propertyReferences(model: unknown, target: ReferenceTarget): ReferencePoint[] {
	const result: ReferencePoint[] = [];
	function visit(value: unknown, key: string, names: string[], section: string, itemId?: string, fieldPath = ''): void {
		if (Array.isArray(value)) {
			for (const item of value) {
				visit(item, key, names, section, itemId, fieldPath);
			}
		} else if (value && typeof value === 'object') {
			const record = value as Record<string, unknown>;
			const name = record.dataPath ?? record.name;
			const path = section && typeof name === 'string' ? [...names, name] : names;
			const id = typeof record.id === 'string' ? record.id : itemId;
			for (const [field, child] of Object.entries(record)) {
				if (/^(comment|synonym|title|tooltip|description|presentation|caption|text|hint|defaultValuePresentation|name|internalName|generatedTypes)$/i.test(field)) {
					continue;
				}
				visit(child, field, path, section || field, id, fieldPath ? fieldPath + '.' + field : field);
			}
		} else if (typeof value === 'string') {
			if (/^(query|queryText)$/i.test(key)) {
				for (const queryOffset of queryOffsets(value.replace(/\r\n/g, '\n'), target)) {
					result.push({ key, section, names, itemId, value: target.member ?? target.owner, queryOffset });
				}
				return;
			}
			if (!/(?:^types?$|^typeSets$|^typeIds$|Ref[s]?$|^mainTable$|^basedOn$|^owners?$|^inputByString$|Form$|Template$|Register[s]?$|Document[s]?$|Catalog[s]?$|^content$|^source$|^dataSource$|^object$|^picture$|^commandName$|^handler$|^defaultRole[s]?$|^definedType$)/i.test(key)) {
				return;
			}
			const path = value.replace(/^\w+:/, '');
			if (/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(path) && qualifiedIndex(path.split('.'), target) >= 0) {
				result.push({ key, names, value: path, section, itemId, fieldPath: fieldPath.replace(/\.(types|typeSets|typeIds)$/, '') });
			}
		}
	}
	visit(model, '', [], '');
	return result;
}

export function formReferences(form: FormContentDto, target: ReferenceTarget, own: boolean): ReferencePoint[] {
	const result = propertyReferences(form, target);
	const roots = new Set<string>();
	for (const attr of form.attributes ?? []) {
		const types = [...(attr.type?.types ?? []), ...(attr.type?.typeSets ?? [])];
		const sources = attr.mainTable ? [attr.mainTable] : types;
		const bound = sources.length ? sources.length === 1 && ownerMatches(sources[0].replace(/^\w+:/, '').split('.'), target)
			: own && attr.main;
		if (bound && attr.name && !attr.dynamicList?.customQuery) {
			roots.add(attr.name.toLowerCase());
		}
	}
	function visit(item: FormItemDto): void {
		for (const [key, value] of Object.entries({ ...item.properties, DataPath: item.dataPath ?? item.properties?.DataPath })) {
			if (!key.endsWith('DataPath') || !value) {
				continue;
			}
			const [root, ...parts] = value.split('.');
			if (roots.has(root.toLowerCase()) && (target.member ? memberIndex(parts, target, false) >= 0 : !parts.length)) {
				result.push({ key, names: item.name ? [item.name] : [], value, itemId: item.id, section: 'items' });
			}
		}
		item.items?.forEach(visit);
	}
	form.items?.forEach(visit);
	return result;
}

const chain = /[\p{L}_][\p{L}\p{N}_]*(?:[ \t]*\.[ \t]*[\p{L}_][\p{L}\p{N}_]*)+/gu;

function chainOffset(match: RegExpMatchArray, index: number): number {
	return (match.index ?? 0) + [...match[0].matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu)][index].index;
}

function mask(value: string): string {
	return value.replace(/[^\r\n]/g, ' ');
}

/** Псевдоним действует в пределах одного запроса. */
function queryOffsets(text: string, target: ReferenceTarget): number[] {
	const offsets: number[] = [];
	const clean = text.replace(/\/\/[^\r\n]*|"(?:[^"]|"")*"/g, mask).replace(/\|/g, ' ');
	for (const statement of clean.matchAll(/[^;]+/g)) {
		const sql = statement[0];
		if (!/(?:ВЫБРАТЬ|SELECT)\s/iu.test(sql)) {
			continue;
		}
		const aliases = new Map<string, string[]>();
		for (const source of sql.matchAll(/(?:ИЗ|СОЕДИНЕНИЕ|FROM|JOIN)\s+([\p{L}\p{N}_.]+)\s+(?:КАК|AS)\s+([\p{L}\p{N}_]+)/giu)) {
			const parts = source[1].split('.');
			const alias = source[2].toLowerCase();
			aliases.set(alias, aliases.has(alias) || !ownerMatches(parts, target) ? [] : parts);
		}
		for (const match of sql.matchAll(chain)) {
			const parts = match[0].split(/\s*\.\s*/);
			const source = aliases.get(parts[0].toLowerCase());
			let index = qualifiedIndex(parts, target);
			if (target.member && source?.length) {
				const member = memberIndex([...source.slice(2), ...parts.slice(1)], target, false);
				index = member < source.length - 2 ? -1 : member + 3 - source.length;
			}
			if (index >= 0) {
				offsets.push(statement.index + chainOffset(match, index));
			}
		}
	}
	return offsets;
}

/** Учитываем только присваивания с известным типом результата в текущей процедуре. */
function typedVariables(code: string, target: ReferenceTarget): Map<string, number> {
	const values = new Map<string, number>();
	for (const assignment of code.matchAll(/(?:^|;)[ \t]*([\p{L}_][\p{L}\p{N}_]*)\s*=\s*([^;\r\n]*)/gmu)) {
		const name = assignment[1].toLowerCase();
		const source = assignment[2].match(/^([\p{L}\p{N}_]+)\.([\p{L}\p{N}_]+)\.(?:СоздатьЭлемент|СоздатьГруппу|СоздатьДокумент|НайтиПоКоду|НайтиПоНаименованию|НайтиПоРеквизиту|НайтиПоНомеру|ПолучитьСсылку|ПустаяСсылка|СоздатьНаборЗаписей|СоздатьМенеджерЗаписи)\([^()]*\)\s*$/iu);
		if (!source || !ownerMatches(source.slice(1), target)) {
			values.set(name, Infinity);
		} else if (!values.has(name)) {
			values.set(name, assignment.index + assignment[0].length);
		}
	}
	return values;
}

/** Позиции обращений в коде и запросах, без комментариев и произвольных строк. */
export function bslOffsets(text: string, target: ReferenceTarget, objectModule: boolean, formObject = false): number[] {
	const offsets: number[] = [];
	const code = text.replace(/\/\/[^\r\n]*|"(?:[^"]|"")*"|'[^'\r\n]*'/g, (value: string, start: number) => {
		if (value.startsWith('"')) {
			const literal = value.slice(1, -1);
			const before = text.slice(Math.max(0, start - 100), start).trimEnd();
			if (/(?:\.Текст|\.Text)\s*=$|(?:Новый\s+Запрос|New\s+Query)\s*\($/iu.test(before)) {
				offsets.push(...queryOffsets(literal.replace(/""/g, '" '), target).map((pos) => pos + start + 1));
			} else if (/(?<![\p{L}\p{N}_])(?:Тип|Type|ПолучитьФорму|ОткрытьФорму|GetForm|OpenForm)\s*\($/iu.test(before)) {
				const index = qualifiedIndex(literal.split('.'), target);
				if (index >= 0 && /^[\p{L}\p{N}_.]+$/u.test(literal)) {
					offsets.push(start + 1 + literal.split('.').slice(0, index).join('.').length + 1);
				}
			}
		}
		return mask(value);
	});
	const scopes = target.member ? [...code.matchAll(/^[ \t]*(?:Процедура|Функция|КонецПроцедуры|КонецФункции|Procedure|Function|EndProcedure|EndFunction)(?![\p{L}\p{N}_])/gimu)]
		.map((match) => match.index) : [];
	scopes.push(code.length);
	let scope = 0;
	let variables: Map<string, number> | undefined;
	for (const match of code.matchAll(chain)) {
		while (match.index >= scopes[scope]) {
			scope++;
			variables = undefined;
		}
		const start = scopes[scope - 1] ?? 0;
		if (target.member && !variables) {
			variables = typedVariables(code.slice(start, scopes[scope]), target);
		}
		const parts = match[0].split(/\s*\.\s*/);
		let index = qualifiedIndex(parts, target);
		if (target.member && ((objectModule && /^(ЭтотОбъект|ThisObject)$/iu.test(parts[0]))
			|| (formObject && /^(Объект|Object)$/iu.test(parts[0]))
			|| (variables?.get(parts[0].toLowerCase()) ?? Infinity) < match.index - start)) {
			const member = memberIndex(parts.slice(1), target, false);
			index = member < 0 ? -1 : member + 1;
		}
		if (index >= 0) {
			offsets.push(chainOffset(match, index));
		}
	}
	return offsets.sort((a, b) => a - b);
}
