/** События управляемых форм и сигнатуры их процедур в модуле. */

import { declaredMethodName } from '../../shared/bslDeclaration';

export interface FormEventContext {
	type?: string;
	formKind?: 'object' | 'report';
	dynamicList?: boolean;
	compatibilityMode?: string;
	extendedMultipleValues?: boolean;
}

export interface FormEventBinding {
	name?: string;
	handler?: string;
	callType?: string;
}

interface FormEventSpec {
	nativeName: string;
	label: string;
	parameters?: string;
	server?: boolean;
	/** Серверный обработчик объявляется без контекста формы. */
	noContext?: boolean;
}

export interface FormEventChoice {
	name: string;
	nativeName: string;
	key: string;
	label: string;
	description?: string;
	handler?: string;
	callType?: string;
	canCreate: boolean;
}

const ELEMENT = 'Элемент';
const STANDARD = 'СтандартнаяОбработка';
const ELEMENT_STANDARD = `${ELEMENT}, ${STANDARD}`;
const ELEMENT_CHOICE = `${ELEMENT}, ВыбранноеЗначение, ${STANDARD}`;
const ITEM_URL = `${ELEMENT}, НавигационнаяСсылкаФорматированнойСтроки, ${STANDARD}`;
const TABLE_DRAG = `${ELEMENT}, ПараметрыПеретаскивания, ${STANDARD}, Строка, Поле`;
const SHEET_DRAG = `${ELEMENT}, ПараметрыПеретаскивания, ${STANDARD}, Область`;

// Сигнатуры сопоставлены с процедурами в исходниках ssl31 и ssl31-edt. ПередЗакрытием
// и ПриЗакрытии используют сигнатуры платформы от 8.3.8, см. https://its.1c.ru/db/content/metod8dev/src/developers/platform/metod/script/i8105907.htm.
const FORM_EVENTS: Record<string, FormEventSpec> = {
	OnCreateAtServer: { nativeName: 'ПриСозданииНаСервере', label: 'При создании на сервере', parameters: 'Отказ, СтандартнаяОбработка', server: true },
	OnOpen: { nativeName: 'ПриОткрытии', label: 'При открытии', parameters: 'Отказ' },
	OnReopen: { nativeName: 'ПриПовторномОткрытии', label: 'При повторном открытии', parameters: '' },
	BeforeClose: { nativeName: 'ПередЗакрытием', label: 'Перед закрытием', parameters: 'Отказ, ЗавершениеРаботы, ТекстПредупреждения, СтандартнаяОбработка' },
	OnClose: { nativeName: 'ПриЗакрытии', label: 'При закрытии', parameters: 'ЗавершениеРаботы' },
	ChoiceProcessing: { nativeName: 'ОбработкаВыбора', label: 'Обработка выбора', parameters: 'ВыбранноеЗначение, ИсточникВыбора' },
	NotificationProcessing: { nativeName: 'ОбработкаОповещения', label: 'Обработка оповещения', parameters: 'ИмяСобытия, Параметр, Источник' },
	ExternalEvent: { nativeName: 'ВнешнееСобытие', label: 'Внешнее событие', parameters: 'Источник, Событие, Данные' },
	NavigationProcessing: { nativeName: 'ОбработкаПерехода', label: 'Обработка навигации', parameters: 'ОбъектПерехода, СтандартнаяОбработка' },
	BeforeLoadDataFromSettingsAtServer: { nativeName: 'ПередЗагрузкойДанныхИзНастроекНаСервере', label: 'Перед загрузкой данных из настроек на сервере', parameters: 'Настройки', server: true },
	OnLoadDataFromSettingsAtServer: { nativeName: 'ПриЗагрузкеДанныхИзНастроекНаСервере', label: 'При загрузке данных из настроек на сервере', parameters: 'Настройки', server: true },
	OnSaveDataInSettingsAtServer: { nativeName: 'ПриСохраненииДанныхВНастройкахНаСервере', label: 'При сохранении данных в настройках на сервере', parameters: 'Настройки', server: true },
	OnMainServerAvailabilityChange: { nativeName: 'ПриИзмененииДоступностиОсновногоСервера', label: 'При изменении доступности основного сервера', parameters: STANDARD },
	URLGetProcessing: { nativeName: 'ОбработкаПолученияНавигационнойСсылки', label: 'Обработка получения навигационной ссылки', parameters: 'Ключ, Представление, НавигационнаяСсылка, СтандартнаяОбработка' },
	URLProcessing: { nativeName: 'ОбработкаНавигационнойСсылки', label: 'Обработка навигационной ссылки', parameters: 'НавигационнаяСсылкаФорматированнойСтроки, СтандартнаяОбработка' },
};

const OBJECT_EVENTS: Record<string, FormEventSpec> = {
	BeforeWrite: { nativeName: 'ПередЗаписью', label: 'Перед записью', parameters: 'Отказ, ПараметрыЗаписи' },
	BeforeWriteAtServer: { nativeName: 'ПередЗаписьюНаСервере', label: 'Перед записью на сервере', parameters: 'Отказ, ТекущийОбъект, ПараметрыЗаписи', server: true },
	OnWriteAtServer: { nativeName: 'ПриЗаписиНаСервере', label: 'При записи на сервере', parameters: 'Отказ, ТекущийОбъект, ПараметрыЗаписи', server: true },
	AfterWriteAtServer: { nativeName: 'ПослеЗаписиНаСервере', label: 'После записи на сервере', parameters: 'ТекущийОбъект, ПараметрыЗаписи', server: true },
	AfterWrite: { nativeName: 'ПослеЗаписи', label: 'После записи', parameters: 'ПараметрыЗаписи' },
	OnReadAtServer: { nativeName: 'ПриЧтенииНаСервере', label: 'При чтении на сервере', parameters: 'ТекущийОбъект', server: true },
	FillCheckProcessingAtServer: { nativeName: 'ОбработкаПроверкиЗаполненияНаСервере', label: 'Обработка проверки заполнения на сервере', parameters: 'Отказ, ПроверяемыеРеквизиты', server: true },
};

const REPORT_EVENTS: Record<string, FormEventSpec> = {
	BeforeLoadUserSettingsAtServer: { nativeName: 'ПередЗагрузкойПользовательскихНастроекНаСервере', label: 'Перед загрузкой пользовательских настроек на сервере', parameters: 'НовыеПользовательскиеНастройкиКД', server: true },
	OnLoadUserSettingsAtServer: { nativeName: 'ПриЗагрузкеПользовательскихНастроекНаСервере', label: 'При загрузке пользовательских настроек на сервере', parameters: 'Настройки', server: true },
	OnSaveUserSettingsAtServer: { nativeName: 'ПриСохраненииПользовательскихНастроекНаСервере', label: 'При сохранении пользовательских настроек на сервере', parameters: 'ПользовательскиеНастройкиКД', server: true },
	BeforeLoadVariantAtServer: { nativeName: 'ПередЗагрузкойВариантаНаСервере', label: 'Перед загрузкой варианта на сервере', parameters: 'НовыеНастройкиКД', server: true },
	OnLoadVariantAtServer: { nativeName: 'ПриЗагрузкеВариантаНаСервере', label: 'При загрузке варианта на сервере', parameters: 'НовыеНастройкиКД', server: true },
	OnSaveVariantAtServer: { nativeName: 'ПриСохраненииВариантаНаСервере', label: 'При сохранении варианта на сервере', parameters: 'НастройкиКД', server: true },
	OnUpdateUserSettingSetAtServer: { nativeName: 'ПриОбновленииСоставаПользовательскихНастроекНаСервере', label: 'При обновлении состава пользовательских настроек на сервере', parameters: STANDARD, server: true },
};

const CHANGE = { OnChange: { nativeName: 'ПриИзменении', label: 'При изменении', parameters: ELEMENT } };
const FIELD_CLICK = { Click: { nativeName: 'Нажатие', label: 'Нажатие', parameters: ELEMENT_STANDARD } };
const DECORATION_CLICK = { Click: { nativeName: 'Нажатие', label: 'Нажатие', parameters: ELEMENT } };
const URL = { URLProcessing: { nativeName: 'ОбработкаНавигационнойСсылки', label: 'Обработка навигационной ссылки', parameters: ITEM_URL } };

const TABLE_EVENTS: Record<string, FormEventSpec> = {
	...CHANGE,
	AfterDeleteRow: { nativeName: 'ПослеУдаления', label: 'После удаления строки', parameters: ELEMENT },
	BeforeAddRow: { nativeName: 'ПередНачаломДобавления', label: 'Перед началом добавления', parameters: 'Элемент, Отказ, Копирование, Родитель, Группа, Параметр' },
	BeforeDeleteRow: { nativeName: 'ПередУдалением', label: 'Перед удалением строки', parameters: 'Элемент, Отказ' },
	BeforeRowChange: { nativeName: 'ПередНачаломИзменения', label: 'Перед изменением строки', parameters: 'Элемент, Отказ' },
	BeforeCollapse: { nativeName: 'ПередСворачиванием', label: 'Перед сворачиванием', parameters: 'Элемент, Строка, Отказ' },
	BeforeExpand: { nativeName: 'ПередРазворачиванием', label: 'Перед разворачиванием', parameters: 'Элемент, Строка, Отказ' },
	BeforeEditEnd: { nativeName: 'ПередОкончаниемРедактирования', label: 'Перед окончанием редактирования', parameters: 'Элемент, НоваяСтрока, ОтменаРедактирования, Отказ' },
	OnStartEdit: { nativeName: 'ПриНачалеРедактирования', label: 'При начале редактирования', parameters: 'Элемент, НоваяСтрока, Копирование' },
	OnEditEnd: { nativeName: 'ПриОкончанииРедактирования', label: 'При окончании редактирования', parameters: 'Элемент, НоваяСтрока, ОтменаРедактирования' },
	OnActivateCell: { nativeName: 'ПриАктивизацииЯчейки', label: 'При активизации ячейки', parameters: ELEMENT },
	OnActivateField: { nativeName: 'ПриАктивизацииПоля', label: 'При активизации поля', parameters: ELEMENT },
	OnActivateRow: { nativeName: 'ПриАктивизацииСтроки', label: 'При активизации строки', parameters: ELEMENT },
	Selection: { nativeName: 'Выбор', label: 'Выбор', parameters: 'Элемент, ВыбраннаяСтрока, Поле, СтандартнаяОбработка' },
	ChoiceProcessing: { nativeName: 'ОбработкаВыбора', label: 'Обработка выбора', parameters: ELEMENT_CHOICE },
	ValueChoice: { nativeName: 'ВыборЗначения', label: 'Выбор значения', parameters: 'Элемент, Значение, СтандартнаяОбработка' },
	NewWriteProcessing: { nativeName: 'ОбработкаЗаписиНового', label: 'Обработка записи нового', parameters: 'НовыйОбъект, Источник, СтандартнаяОбработка' },
	DragStart: { nativeName: 'НачалоПеретаскивания', label: 'Начало перетаскивания', parameters: 'Элемент, ПараметрыПеретаскивания, Выполнение' },
	DragEnd: { nativeName: 'ОкончаниеПеретаскивания', label: 'Окончание перетаскивания', parameters: 'Элемент, ПараметрыПеретаскивания, СтандартнаяОбработка' },
	DragCheck: { nativeName: 'ПроверкаПеретаскивания', label: 'Проверка перетаскивания', parameters: TABLE_DRAG },
	Drag: { nativeName: 'Перетаскивание', label: 'Перетаскивание', parameters: TABLE_DRAG },
};

const LIST_TABLE_EVENTS: Record<string, FormEventSpec> = {
	OnGetDataAtServer: { nativeName: 'ПриПолученииДанныхНаСервере', label: 'При получении данных на сервере', parameters: 'ИмяЭлемента, Настройки, Строки', server: true, noContext: true },
};

const INPUT_EVENTS: Record<string, FormEventSpec> = {
	...CHANGE,
	StartChoice: { nativeName: 'НачалоВыбора', label: 'Начало выбора' },
	StartListChoice: { nativeName: 'НачалоВыбораИзСписка', label: 'Начало выбора из списка', parameters: ELEMENT_STANDARD },
	Clearing: { nativeName: 'Очистка', label: 'Очистка', parameters: ELEMENT_STANDARD },
	Tuning: { nativeName: 'Регулирование', label: 'Регулирование', parameters: 'Элемент, Направление, СтандартнаяОбработка' },
	Opening: { nativeName: 'Открытие', label: 'Открытие', parameters: ELEMENT_STANDARD },
	Creating: { nativeName: 'Создание', label: 'Создание', parameters: ELEMENT_STANDARD },
	ChoiceProcessing: { nativeName: 'ОбработкаВыбора', label: 'Обработка выбора', parameters: ELEMENT_CHOICE },
	EditTextChange: { nativeName: 'ИзменениеТекстаРедактирования', label: 'Изменение текста редактирования', parameters: 'Элемент, Текст, СтандартнаяОбработка' },
	AutoComplete: { nativeName: 'АвтоПодбор', label: 'Автоподбор текста' },
	TextEditEnd: { nativeName: 'ОкончаниеВводаТекста', label: 'Окончание ввода текста' },
	CommandGenerateProcessing: { nativeName: 'ОбработкаФормированияКоманд', label: 'Обработка формирования команд', parameters: 'Элемент, ПараметрыКоманд, Команды' },
	MultipleValuesAdd: { nativeName: 'ДобавлениеМножественныхЗначений', label: 'Добавление множественных значений', parameters: 'Элемент, Значения, СтандартнаяОбработка' },
	MultipleValuesDelete: { nativeName: 'УдалениеМножественныхЗначений', label: 'Удаление множественных значений', parameters: 'Элемент, Идентификаторы, СтандартнаяОбработка' },
	MultipleValueOpening: { nativeName: 'ОткрытиеМножественногоЗначения', label: 'Открытие множественного значения', parameters: 'Элемент, Идентификатор, СтандартнаяОбработка' },
	MultipleValueURLProcessing: { nativeName: 'ОбработкаНавигационнойСсылкиМножественногоЗначения', label: 'Обработка навигационной ссылки множественного значения', parameters: 'Элемент, Идентификатор, НавигационнаяСсылкаФорматированнойСтроки, СтандартнаяОбработка' },
};

const SHEET_EVENTS: Record<string, FormEventSpec> = {
	...CHANGE,
	AdditionalDetailProcessing: { nativeName: 'ОбработкаДополнительнойРасшифровки', label: 'Обработка дополнительной расшифровки', parameters: 'Элемент, Расшифровка, СтандартнаяОбработка' },
	DetailProcessing: { nativeName: 'ОбработкаРасшифровки', label: 'Обработка расшифровки', parameters: 'Элемент, Расшифровка, СтандартнаяОбработка' },
	BeforeWrite: { nativeName: 'ПередЗаписью', label: 'Перед записью', parameters: 'Элемент, Копирование, Отказ' },
	Drag: { nativeName: 'Перетаскивание', label: 'Перетаскивание', parameters: SHEET_DRAG },
	DragCheck: { nativeName: 'ПроверкаПеретаскивания', label: 'Проверка перетаскивания', parameters: SHEET_DRAG },
	OnActivate: { nativeName: 'ПриАктивизации', label: 'При активизации', parameters: ELEMENT },
	OnChangeAreaContent: { nativeName: 'ПриИзмененииСодержимогоОбласти', label: 'При изменении содержимого области', parameters: 'Элемент, Область' },
	Selection: { nativeName: 'Выбор', label: 'Выбор', parameters: 'Элемент, Область, СтандартнаяОбработка' },
};

const EVENTS_BY_ITEM: Record<string, Record<string, FormEventSpec>> = {
	InputField: INPUT_EVENTS,
	Table: TABLE_EVENTS,
	CheckBoxField: CHANGE,
	RadioButtonField: CHANGE,
	LabelField: { ...CHANGE, ...FIELD_CLICK, ...URL },
	PictureField: { ...CHANGE, ...FIELD_CLICK },
	PictureDecoration: DECORATION_CLICK,
	LabelDecoration: { ...DECORATION_CLICK, ...URL },
	ExtendedTooltip: URL,
	CalendarField: {
		...CHANGE,
		OnPeriodOutput: { nativeName: 'ПриВыводеПериода', label: 'При выводе периода', parameters: 'Элемент, ОформлениеПериода' },
		Selection: { nativeName: 'Выбор', label: 'Выбор', parameters: 'Элемент, ВыбраннаяДата' },
	},
	Pages: { OnCurrentPageChange: { nativeName: 'ПриСменеСтраницы', label: 'При смене страницы', parameters: 'Элемент, ТекущаяСтраница' } },
	GraphicalSchemaField: { Selection: { nativeName: 'Выбор', label: 'Выбор', parameters: ELEMENT } },
	HTMLDocumentField: {
		DocumentComplete: { nativeName: 'ДокументСформирован', label: 'Документ сформирован', parameters: ELEMENT },
		OnClick: { nativeName: 'ПриНажатии', label: 'При нажатии', parameters: 'Элемент, ДанныеСобытия, СтандартнаяОбработка' },
	},
	SpreadSheetDocumentField: SHEET_EVENTS,
	SpreadsheetDocumentField: SHEET_EVENTS,
	FormattedDocumentField: CHANGE,
	TextDocumentField: CHANGE,
	TrackBarField: CHANGE,
};

const EVENT_LABELS = Object.fromEntries(
	[FORM_EVENTS, OBJECT_EVENTS, REPORT_EVENTS, LIST_TABLE_EVENTS, ...Object.values(EVENTS_BY_ITEM)]
		.flatMap((events) => Object.entries(events).map(([name, spec]) => [name, spec.label]))
);

const CALL_TYPE_LABELS: Record<string, string> = {
	Before: 'Перед',
	After: 'После',
	Override: 'Вместо',
	ChangeAndValidate: 'Изменение и контроль',
};

function inputEvents(context: FormEventContext): Record<string, FormEventSpec> {
	const mode = context.compatibilityMode;
	const version = /^(?:version_?)?(\d+)[._](\d+)[._](\d+)$/i.exec(mode ?? '');
	const atLeast = (release: number) => mode === 'DONT_USE' || mode === 'DontUse' || (version?.[1] === '8'
		&& (Number(version[2]) > 3 || (version[2] === '3' && Number(version[3]) >= release)));
	// Расширенный выбор появился в 8.3.23, а параметры получения данных доступны с 8.3.6.
	const choiceAddition = context.extendedMultipleValues && (mode === undefined || atLeast(23)) ? ', ВыборДобавлением' : '';
	return {
		...INPUT_EVENTS,
		StartChoice: { ...INPUT_EVENTS.StartChoice, parameters: `Элемент, ДанныеВыбора${choiceAddition}, ${STANDARD}` },
		...(atLeast(6) ? {
			AutoComplete: { ...INPUT_EVENTS.AutoComplete, parameters: `Элемент, Текст, ДанныеВыбора, ПараметрыПолученияДанных, Ожидание, ${STANDARD}` },
			TextEditEnd: { ...INPUT_EVENTS.TextEditEnd, parameters: `Элемент, Текст, ДанныеВыбора, ПараметрыПолученияДанных, ${STANDARD}` },
		} : {}),
		ChoiceProcessing: { ...INPUT_EVENTS.ChoiceProcessing, parameters: `Элемент, ВыбранноеЗначение${choiceAddition}, ${STANDARD}` },
	};
}

function availableFormEvents(context: FormEventContext): Record<string, FormEventSpec> {
	const { type, formKind, dynamicList } = context;
	if (type === undefined || type === 'Form') {
		return formKind === 'object' ? { ...FORM_EVENTS, ...OBJECT_EVENTS }
			: formKind === 'report' ? { ...FORM_EVENTS, ...REPORT_EVENTS } : FORM_EVENTS;
	}
	if (type === 'Table' && dynamicList) {
		return { ...TABLE_EVENTS, ...LIST_TABLE_EVENTS };
	}
	if (type === 'InputField') {
		return inputEvents(context);
	}
	return Object.hasOwn(EVENTS_BY_ITEM, type) ? EVENTS_BY_ITEM[type] : {};
}

export function formEventLabel(event: string): string {
	return Object.hasOwn(EVENT_LABELS, event) ? EVENT_LABELS[event] : event;
}

export function formEventChoices(events: readonly FormEventBinding[] = [], context: FormEventContext = {}): FormEventChoice[] {
	const available = availableFormEvents(context);
	const entries = new Map<string, FormEventChoice>(
		Object.entries(available).map(([name, spec]) => [
			name, { name, nativeName: spec.nativeName, key: name, label: spec.label, canCreate: spec.parameters !== undefined },
		])
	);
	const recorded = new Set<string>();
	for (const event of events) {
		if (!event.name) {
			continue;
		}
		if (!recorded.has(event.name)) {
			if (event.callType) {
				entries.delete(event.name);
			}
			recorded.add(event.name);
		}
		const key = event.callType ? `${event.name}.${event.callType}` : event.name;
		const suffix = event.callType && Object.hasOwn(CALL_TYPE_LABELS, event.callType) ? CALL_TYPE_LABELS[event.callType] : undefined;
		const spec = Object.hasOwn(available, event.name) ? available[event.name] : undefined;
		const label = spec?.label ?? formEventLabel(event.name);
		entries.set(key, {
			name: event.name,
			nativeName: spec?.nativeName ?? event.name,
			key,
			label: suffix ? `${label} (${suffix.toLowerCase()})` : label,
			description: event.handler,
			handler: event.handler,
			callType: event.callType,
			canCreate: !event.callType && spec?.parameters !== undefined,
		});
	}
	return [...entries.values()];
}

export function formHandlerStub(handler: string, context?: FormEventContext & { event: string }): string | undefined {
	if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(handler) || declaredMethodName(`Процедура ${handler}(`) !== handler) {
		return undefined;
	}
	const known = context && availableFormEvents(context);
	const spec: Partial<FormEventSpec> | undefined = context === undefined ? { parameters: 'Команда' }
		: known && Object.hasOwn(known, context.event) ? known[context.event] : undefined;
	if (spec?.parameters === undefined) {
		return undefined;
	}
	const serverDirective = spec.noContext ? '&НаСервереБезКонтекста' : '&НаСервере';
	return [spec.server ? serverDirective : '&НаКлиенте', `Процедура ${handler}(${spec.parameters})`, '\t', 'КонецПроцедуры'].join('\n');
}

/** Процедуры модуля формы, которые можно назначить обработчиками. */
export function formHandlerProcedures(moduleText: string): { name: string; line: number }[] {
	const procedures = new Map<string, { name: string; line: number }>();
	moduleText.split(/\r?\n/).forEach((text, line) => {
		if (/^\s*(?:(?:Асинх|Async)\s+)?(?:Процедура|Procedure)\s+/iu.test(text)) {
			const name = declaredMethodName(text);
			if (name && !procedures.has(name.toLowerCase())) {
				procedures.set(name.toLowerCase(), { name, line });
			}
		}
	});
	return [...procedures.values()];
}
