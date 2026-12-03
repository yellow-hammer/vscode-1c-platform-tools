/** Сигнатуры событий, для которых редактор может создать заготовку. */
interface FormEventSpec {
	label: string;
	parameters: string;
	server?: boolean;
}

const FORM_EVENTS: Record<string, FormEventSpec> = {
	OnCreateAtServer: { label: 'При создании на сервере', parameters: 'Отказ, СтандартнаяОбработка', server: true },
	OnOpen: { label: 'При открытии', parameters: 'Отказ' },
	OnClose: { label: 'При закрытии', parameters: 'ЗавершениеРаботы' },
};
const ITEM_EVENTS: Record<string, FormEventSpec> = {
	OnChange: { label: 'При изменении', parameters: 'Элемент' },
	OnActivateRow: { label: 'При активизации строки', parameters: 'Элемент' },
	Selection: { label: 'Выбор', parameters: 'Элемент, ВыбраннаяСтрока, Поле, СтандартнаяОбработка' },
};

export function availableFormEvents(type?: string): Record<string, FormEventSpec> {
	if (type === undefined) {
		return FORM_EVENTS;
	}
	if (type === 'Table') {
		return { OnActivateRow: ITEM_EVENTS.OnActivateRow, Selection: ITEM_EVENTS.Selection };
	}
	if (['InputField', 'CheckBoxField', 'RadioButtonField', 'PictureField'].includes(type)) {
		return { OnChange: ITEM_EVENTS.OnChange };
	}
	return {};
}

export function formEventLabel(event: string): string {
	return (Object.hasOwn(FORM_EVENTS, event) ? FORM_EVENTS[event] : undefined)?.label
		?? (Object.hasOwn(ITEM_EVENTS, event) ? ITEM_EVENTS[event] : undefined)?.label
		?? event;
}

export function formHandlerStub(handler: string, event?: string): string | undefined {
	const spec = event === undefined ? { parameters: 'Команда', server: false }
		: Object.hasOwn(FORM_EVENTS, event) ? FORM_EVENTS[event]
			: Object.hasOwn(ITEM_EVENTS, event) ? ITEM_EVENTS[event] : undefined;
	if (!spec) {
		return undefined;
	}
	return [spec.server ? '&НаСервере' : '&НаКлиенте', `Процедура ${handler}(${spec.parameters})`, '\t', 'КонецПроцедуры'].join('\n');
}
