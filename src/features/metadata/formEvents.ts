/** События управляемых форм и сигнатуры их процедур в модуле. */

import { declaredMethodName } from '../../shared/bslDeclaration';

export interface FormEventContext {
	type?: string;
	formKind?: 'object' | 'report';
	dynamicList?: boolean;
}

export interface FormEventBinding {
	name?: string;
	handler?: string;
	callType?: string;
}

interface FormEventSpec {
	label: string;
	parameters?: string;
	server?: boolean;
}

export interface FormEventChoice {
	name: string;
	key: string;
	label: string;
	description?: string;
	handler?: string;
	callType?: string;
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
	OnCreateAtServer: { label: 'При создании на сервере', parameters: 'Отказ, СтандартнаяОбработка', server: true },
	OnOpen: { label: 'При открытии', parameters: 'Отказ' },
	OnReopen: { label: 'При повторном открытии', parameters: '' },
	BeforeClose: { label: 'Перед закрытием', parameters: 'Отказ, ЗавершениеРаботы, ТекстПредупреждения, СтандартнаяОбработка' },
	OnClose: { label: 'При закрытии', parameters: 'ЗавершениеРаботы' },
	ChoiceProcessing: { label: 'Обработка выбора', parameters: 'ВыбранноеЗначение, ИсточникВыбора' },
	NotificationProcessing: { label: 'Обработка оповещения', parameters: 'ИмяСобытия, Параметр, Источник' },
	ExternalEvent: { label: 'Внешнее событие', parameters: 'Источник, Событие, Данные' },
	NavigationProcessing: { label: 'Обработка навигации', parameters: 'ОбъектПерехода, СтандартнаяОбработка' },
	BeforeLoadDataFromSettingsAtServer: { label: 'Перед загрузкой данных из настроек на сервере', parameters: 'Настройки', server: true },
	OnLoadDataFromSettingsAtServer: { label: 'При загрузке данных из настроек на сервере', parameters: 'Настройки', server: true },
	OnSaveDataInSettingsAtServer: { label: 'При сохранении данных в настройках на сервере', parameters: 'Настройки', server: true },
};

const OBJECT_EVENTS: Record<string, FormEventSpec> = {
	BeforeWrite: { label: 'Перед записью', parameters: 'Отказ, ПараметрыЗаписи' },
	BeforeWriteAtServer: { label: 'Перед записью на сервере', parameters: 'Отказ, ТекущийОбъект, ПараметрыЗаписи', server: true },
	OnWriteAtServer: { label: 'При записи на сервере', parameters: 'Отказ, ТекущийОбъект, ПараметрыЗаписи', server: true },
	AfterWriteAtServer: { label: 'После записи на сервере', parameters: 'ТекущийОбъект, ПараметрыЗаписи', server: true },
	AfterWrite: { label: 'После записи', parameters: 'ПараметрыЗаписи' },
	OnReadAtServer: { label: 'При чтении на сервере', parameters: 'ТекущийОбъект', server: true },
	FillCheckProcessingAtServer: { label: 'Обработка проверки заполнения на сервере', parameters: 'Отказ, ПроверяемыеРеквизиты', server: true },
};

const REPORT_EVENTS: Record<string, FormEventSpec> = {
	BeforeLoadUserSettingsAtServer: { label: 'Перед загрузкой пользовательских настроек на сервере', parameters: 'НовыеПользовательскиеНастройкиКД', server: true },
	OnLoadUserSettingsAtServer: { label: 'При загрузке пользовательских настроек на сервере', parameters: 'Настройки', server: true },
	OnSaveUserSettingsAtServer: { label: 'При сохранении пользовательских настроек на сервере', parameters: 'ПользовательскиеНастройкиКД', server: true },
	BeforeLoadVariantAtServer: { label: 'Перед загрузкой варианта на сервере', parameters: 'НовыеНастройкиКД', server: true },
	OnLoadVariantAtServer: { label: 'При загрузке варианта на сервере', parameters: 'НовыеНастройкиКД', server: true },
	OnSaveVariantAtServer: { label: 'При сохранении варианта на сервере', parameters: 'НастройкиКД', server: true },
	OnUpdateUserSettingSetAtServer: { label: 'При обновлении состава пользовательских настроек на сервере', parameters: STANDARD, server: true },
};

const CHANGE = { OnChange: { label: 'При изменении', parameters: ELEMENT } };
const FIELD_CLICK = { Click: { label: 'Нажатие', parameters: ELEMENT_STANDARD } };
const DECORATION_CLICK = { Click: { label: 'Нажатие', parameters: ELEMENT } };
const URL = { URLProcessing: { label: 'Обработка навигационной ссылки', parameters: ITEM_URL } };

const TABLE_EVENTS: Record<string, FormEventSpec> = {
	...CHANGE,
	AfterDeleteRow: { label: 'После удаления строки', parameters: ELEMENT },
	BeforeAddRow: { label: 'Перед началом добавления' },
	BeforeDeleteRow: { label: 'Перед удалением строки', parameters: 'Элемент, Отказ' },
	BeforeRowChange: { label: 'Перед изменением строки', parameters: 'Элемент, Отказ' },
	BeforeCollapse: { label: 'Перед сворачиванием', parameters: 'Элемент, Строка, Отказ' },
	BeforeExpand: { label: 'Перед разворачиванием', parameters: 'Элемент, Строка, Отказ' },
	BeforeEditEnd: { label: 'Перед окончанием редактирования', parameters: 'Элемент, НоваяСтрока, ОтменаРедактирования, Отказ' },
	OnStartEdit: { label: 'При начале редактирования', parameters: 'Элемент, НоваяСтрока, Копирование' },
	OnEditEnd: { label: 'При окончании редактирования', parameters: 'Элемент, НоваяСтрока, ОтменаРедактирования' },
	OnActivateCell: { label: 'При активизации ячейки', parameters: ELEMENT },
	OnActivateField: { label: 'При активизации поля', parameters: ELEMENT },
	OnActivateRow: { label: 'При активизации строки', parameters: ELEMENT },
	Selection: { label: 'Выбор', parameters: 'Элемент, ВыбраннаяСтрока, Поле, СтандартнаяОбработка' },
	ChoiceProcessing: { label: 'Обработка выбора', parameters: ELEMENT_CHOICE },
	ValueChoice: { label: 'Выбор значения', parameters: 'Элемент, Значение, СтандартнаяОбработка' },
	NewWriteProcessing: { label: 'Обработка записи нового', parameters: 'НовыйОбъект, Источник, СтандартнаяОбработка' },
	DragStart: { label: 'Начало перетаскивания', parameters: 'Элемент, ПараметрыПеретаскивания, Выполнение' },
	DragEnd: { label: 'Окончание перетаскивания', parameters: 'Элемент, ПараметрыПеретаскивания, СтандартнаяОбработка' },
	DragCheck: { label: 'Проверка перетаскивания', parameters: TABLE_DRAG },
	Drag: { label: 'Перетаскивание', parameters: TABLE_DRAG },
};

const LIST_TABLE_EVENTS: Record<string, FormEventSpec> = {
	OnGetDataAtServer: { label: 'При получении данных на сервере', parameters: 'ИмяЭлемента, Настройки, Строки', server: true },
};

const INPUT_EVENTS: Record<string, FormEventSpec> = {
	...CHANGE,
	ChoiceProcessing: { label: 'Обработка выбора', parameters: ELEMENT_CHOICE },
	// У этих событий набор параметров зависит от режима совместимости.
	AutoComplete: { label: 'Автоподбор текста' },
	StartChoice: { label: 'Начало выбора' },
	TextEditEnd: { label: 'Окончание ввода текста' },
	StartListChoice: { label: 'Начало выбора из списка', parameters: ELEMENT_STANDARD },
	Clearing: { label: 'Очистка', parameters: ELEMENT_STANDARD },
	Creating: { label: 'Создание', parameters: ELEMENT_STANDARD },
	Opening: { label: 'Открытие', parameters: ELEMENT_STANDARD },
	EditTextChange: { label: 'Изменение текста редактирования', parameters: 'Элемент, Текст, СтандартнаяОбработка' },
	Tuning: { label: 'Регулирование', parameters: 'Элемент, Направление, СтандартнаяОбработка' },
};

const SHEET_EVENTS: Record<string, FormEventSpec> = {
	...CHANGE,
	AdditionalDetailProcessing: { label: 'Обработка дополнительной расшифровки', parameters: 'Элемент, Расшифровка, СтандартнаяОбработка' },
	DetailProcessing: { label: 'Обработка расшифровки' },
	BeforeWrite: { label: 'Перед записью', parameters: 'Элемент, Копирование, Отказ' },
	Drag: { label: 'Перетаскивание', parameters: SHEET_DRAG },
	DragCheck: { label: 'Проверка перетаскивания', parameters: SHEET_DRAG },
	OnActivate: { label: 'При активизации', parameters: ELEMENT },
	OnChangeAreaContent: { label: 'При изменении содержимого области', parameters: 'Элемент, Область' },
	Selection: { label: 'Выбор', parameters: 'Элемент, Область, СтандартнаяОбработка' },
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
		OnPeriodOutput: { label: 'При выводе периода', parameters: 'Элемент, ОформлениеПериода' },
		Selection: { label: 'Выбор', parameters: 'Элемент, ВыбраннаяДата' },
	},
	Pages: { OnCurrentPageChange: { label: 'При смене страницы', parameters: 'Элемент, ТекущаяСтраница' } },
	GraphicalSchemaField: { Selection: { label: 'Выбор', parameters: ELEMENT } },
	HTMLDocumentField: {
		DocumentComplete: { label: 'Документ сформирован', parameters: ELEMENT },
		OnClick: { label: 'При нажатии', parameters: 'Элемент, ДанныеСобытия, СтандартнаяОбработка' },
	},
	SpreadSheetDocumentField: SHEET_EVENTS,
	SpreadsheetDocumentField: SHEET_EVENTS,
	FormattedDocumentField: CHANGE,
	TextDocumentField: CHANGE,
	TrackBarField: CHANGE,
};

// У поздних версий и расширений эти события могут уже быть записаны в форме.
const RECORDED_FORM_EVENTS: Record<string, FormEventSpec> = {
	OnMainServerAvailabilityChange: { label: 'При изменении доступности основного сервера', parameters: STANDARD },
	URLGetProcessing: { label: 'Обработка получения навигационной ссылки', parameters: 'Ключ, Представление, НавигационнаяСсылка, СтандартнаяОбработка' },
	URLProcessing: { label: 'Обработка навигационной ссылки', parameters: 'НавигационнаяСсылкаФорматированнойСтроки, СтандартнаяОбработка' },
};

const EVENT_LABELS = Object.fromEntries(
	[FORM_EVENTS, OBJECT_EVENTS, REPORT_EVENTS, RECORDED_FORM_EVENTS, LIST_TABLE_EVENTS, ...Object.values(EVENTS_BY_ITEM)]
		.flatMap((events) => Object.entries(events).map(([name, spec]) => [name, spec.label]))
);

const CALL_TYPE_LABELS: Record<string, string> = {
	Before: 'Перед',
	After: 'После',
	Override: 'Вместо',
	ChangeAndValidate: 'Изменение и контроль',
};

function availableFormEvents(context: FormEventContext): Record<string, FormEventSpec> {
	const { type, formKind, dynamicList } = context;
	if (type === undefined || type === 'Form') {
		return formKind === 'object' ? { ...FORM_EVENTS, ...OBJECT_EVENTS }
			: formKind === 'report' ? { ...FORM_EVENTS, ...REPORT_EVENTS } : FORM_EVENTS;
	}
	if (type === 'Table' && dynamicList) {
		return { ...TABLE_EVENTS, ...LIST_TABLE_EVENTS };
	}
	return Object.hasOwn(EVENTS_BY_ITEM, type) ? EVENTS_BY_ITEM[type] : {};
}

export function formEventLabel(event: string): string {
	return Object.hasOwn(EVENT_LABELS, event) ? EVENT_LABELS[event] : event;
}

export function formEventChoices(events: readonly FormEventBinding[] = [], context: FormEventContext = {}): FormEventChoice[] {
	const entries = new Map<string, FormEventChoice>(
		Object.entries(availableFormEvents(context)).map(([name, spec]) => [name, { name, key: name, label: spec.label }])
	);
	const recorded = new Set<string>();
	for (const event of events) {
		if (!event.name) {
			continue;
		}
		if (!recorded.has(event.name)) {
			entries.delete(event.name);
			recorded.add(event.name);
		}
		const key = event.callType ? `${event.name}.${event.callType}` : event.name;
		const suffix = event.callType && Object.hasOwn(CALL_TYPE_LABELS, event.callType) ? CALL_TYPE_LABELS[event.callType] : undefined;
		const label = formEventLabel(event.name);
		entries.set(key, {
			name: event.name,
			key,
			label: suffix ? `${label} (${suffix.toLowerCase()})` : label,
			description: event.handler,
			handler: event.handler,
			callType: event.callType,
		});
	}
	return [...entries.values()];
}

export function formHandlerStub(handler: string, context?: FormEventContext & { event: string }): string | undefined {
	if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(handler) || declaredMethodName(`Процедура ${handler}(`) !== handler) {
		return undefined;
	}
	const known = context && availableFormEvents(context);
	const spec = context === undefined ? { parameters: 'Команда', server: false }
		: known && Object.hasOwn(known, context.event) ? known[context.event]
			: (context.type === undefined || context.type === 'Form') && Object.hasOwn(RECORDED_FORM_EVENTS, context.event)
				? RECORDED_FORM_EVENTS[context.event] : undefined;
	if (spec?.parameters === undefined) {
		return undefined;
	}
	return [spec.server ? '&НаСервере' : '&НаКлиенте', `Процедура ${handler}(${spec.parameters})`, '\t', 'КонецПроцедуры'].join('\n');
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
