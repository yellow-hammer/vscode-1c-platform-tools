// Просмотр управляемой формы: дерево элементов, схематичное превью, данные формы и свойства.
// Модель приходит из md-sparrow через window.__FORM_DATA__.

(function () {
	'use strict';

	const vscode = acquireVsCodeApi();
	let data = window.__FORM_DATA__ || {};
	const previewOnly = Boolean(data.previewOnly);
	const layout = document.getElementById('layout');
	const panes = { tree: true, data: true, preview: true, maximized: false, detached: false };
	const byId = (id) => document.getElementById(id);
	let previewPending = false;
	const paneToggles = [
		{ button: byId('toggleTree'), key: 'tree', label: 'элементы' },
		{ button: byId('toggleData'), key: 'data', label: 'данные формы' },
		{ button: byId('togglePreview'), key: 'preview', label: 'предпросмотр' },
	];

	function visiblePanes() {
		if (previewOnly || (panes.maximized && !panes.detached)) {
			return { tree: false, data: false, preview: true };
		}
		// Вынесенный просмотр не должен оставлять пустой редактор. При возврате сохраним раскладку.
		const fallback = panes.detached && !panes.tree && !panes.data;
		return { tree: fallback || panes.tree, data: fallback || panes.data, preview: !panes.detached && panes.preview };
	}

	const showPreview = (mode) => vscode.postMessage({ type: 'preview', mode });
	const maximizePreview = byId('maximizePreview');
	maximizePreview.hidden = previewOnly;
	maximizePreview.addEventListener('click', () => {
		const visible = visiblePanes();
		panes.maximized = visible.tree || visible.data;
		if (!panes.tree && !panes.data) {
			// Обе верхние панели могли свернуть по отдельности.
			panes.tree = panes.data = true;
		}
		arrange();
	});
	byId('besidePreview').hidden = previewOnly;
	byId('besidePreview').addEventListener('click', () => showPreview('beside'));
	byId('windowPreview').hidden = previewOnly;
	byId('returnPreview').hidden = !previewOnly;
	byId('windowPreview').addEventListener('click', () => showPreview('window'));
	byId('returnPreview').addEventListener('click', () => showPreview('inline'));

	function arrange() {
		const visible = visiblePanes();
		const full = !visible.tree && !visible.data;
		layout.classList.toggle('only-preview', full);
		layout.classList.toggle('preview-window', previewOnly);
		for (const { button, key, label } of paneToggles) {
			layout.classList.toggle('no-' + key, !visible[key]);
			const last = !visible.preview && visible[key] && !(visible.tree && visible.data);
			button.ariaExpanded = String(visible[key]);
			button.ariaDisabled = String(last);
			button.ariaLabel = button.title = last ? 'Сначала откройте вторую панель или верните предпросмотр'
				: (visible[key] ? 'Свернуть ' : 'Показать ') + label;
		}
		maximizePreview.ariaPressed = String(full);
		maximizePreview.ariaLabel = maximizePreview.title = full ? 'Восстановить панели' : 'Развернуть предпросмотр';
		if (visible.preview && previewPending) { renderPreview(); }
	}

	for (const { button, key } of paneToggles) {
		button.addEventListener('click', () => {
			if (button.ariaDisabled === 'true') { return; }
			if (key === 'preview') {
				panes.preview = !visiblePanes().preview;
				if (!panes.tree && !panes.data) { panes.tree = panes.data = true; }
				if (panes.detached) { showPreview('inline'); }
			} else {
				const visible = visiblePanes();
				panes.tree = visible.tree;
				panes.data = visible.data;
				panes[key] = !visible[key];
				if (!panes.detached) { panes.preview = visible.preview; }
			}
			panes.maximized = false;
			arrange();
		});
	}
	arrange();

	const supportBadge = byId('locked').textContent;
	function updateSupport() {
		byId('tabSource').hidden = Boolean(data.readonlyReason);
		const badge = byId('locked');
		badge.textContent = data.readonlySource === 'baseForm' ? 'Только чтение' : supportBadge;
		if (previewOnly && data.readonlyReason) {
			// В отдельном окне роль заголовка выполняет панель предпросмотра.
			document.querySelector('.pane-preview .pane-title > span').after(badge);
		}
		webviewUi.supportNotice(byId('readonlyNotice'), data.readonlyReason, badge);
	}
	updateSupport();
	let content = data.content || {};
	let selection = { kind: 'form' };
	let dataSelection;
	let busy = false;
	let stale = false;
	let dragged;
	let placementItem;
	let showServiceItems = false;
	let dropMarker;
	let menu;
	let menuSequence = 0;
	let pendingMenu;
	const editable = () => !data.readonlyReason && !busy && !stale;
	// Умолчания раскладки: в файле лежит только изменённое, поэтому пустое свойство берём отсюда.
	let layoutDefaults = data.layoutDefaults || {};
	// Без заголовка платформа подписывает поле синонимом реквизита, а не именем элемента.
	let dataPathTitles = data.dataPathTitles || {};
	// Типы реквизитов объекта: в модели формы их нет, они приходят из структуры объекта-владельца.
	let dataPathTypes = data.dataPathTypes || {};
	// Кнопку без заголовка платформа подписывает синонимом команды, на которую та ссылается.
	let commandTitles = data.commandTitles || {};
	// Кнопки этих команд платформа держит у правого края панели: своего выравнивания у них нет.
	const commandsAtRight = new Set(data.commandsAtRight || []);
	// Чем платформа наполнит командную панель самой формы: в файле формы этого набора нет.
	let autoCommandBar = data.autoCommandBar || [];
	// То же для панели таблицы: набор идёт по виду её данных, а не по главному реквизиту формы.
	let tableCommandBar = data.tableCommandBar || {};
	let tableKinds = data.tableKinds || {};
	// Набор бывает пустым и у снятого вида: пометку ставим только там, где он не снят вовсе.
	let autoCommandBarKnown = Boolean(data.autoCommandBarKnown);
	// Панели самой формы: набор платформы достаётся им, а не панелям таблиц внутри формы.
	const formOwnBars = new Set();
	// Панели и группы кнопок, которым тот же набор достаётся записанным источником команд.
	const formSourceBars = new Set();
	// Панели таблиц: у каждой свой вид данных, по нему и берётся набор.
	const tableBarKinds = new Map();
	// Панель таблицы -> имя самой таблицы: по нему из набора вычитаются записанные кнопками команды.
	const tableBarNames = new Map();

	const tablesByName = new Map();
	// Стандартные команды таблицы, которые форма положила своими кнопками: таблица -> имена команд.
	const tablePlacedCommands = new Map();
	const commandTables = new Map();
	// Служебные части таблиц, которые платформа держит в командной панели: панель -> её части.
	const barAdditions = new Map();
	const placedAdditions = new Set();

	/**
	 * Расширенную подсказку и контекстное меню платформа отдельными элементами
	 * не рисует: в дереве и на превью их нет.
	 */
	const SERVICE_TYPES = new Set(['ExtendedTooltip', 'ContextMenu']);

	/** Служебная часть таблицы -> свойство таблицы, которым платформа задаёт её положение. */
	const ADDITION_LOCATIONS = {
		SearchStringAddition: 'SearchStringLocation',
		ViewStatusAddition: 'ViewStatusLocation',
		SearchControlAddition: 'SearchControlLocation',
	};

	/** Служебные части, у которых в модели есть значение «в командной панели»: там же их «авто». */
	const IN_COMMAND_BAR_ADDITIONS = new Set(['SearchStringAddition', 'SearchControlAddition']);

	/** Часть, которую платформа при «авто» заводит только динамическому списку. */
	const DYNAMIC_LIST_ADDITIONS = new Set(['SearchControlAddition']);

	const TYPE_LABELS = {
		UsualGroup: 'Группа',
		ColumnGroup: 'Группа колонок',
		Pages: 'Страницы',
		Page: 'Страница',
		InputField: 'Поле ввода',
		LabelField: 'Поле надписи',
		LableField: 'Поле надписи',
		LabelDecoration: 'Надпись',
		LableDecoration: 'Надпись',
		PictureDecoration: 'Картинка',
		CheckBoxField: 'Поле флажка',
		RadioButtonField: 'Поле переключателя',
		PictureField: 'Поле картинки',
		RepresentableDocumentField: 'Поле отображаемого документа',
		Table: 'Таблица',
		Button: 'Кнопка',
		ButtonGroup: 'Группа кнопок',
		CommandBar: 'Командная панель',
		AutoCommandBar: 'Командная панель',
		RowActionsPanel: 'Панель действий строки',
		SelectedItemsActionsPanel: 'Панель действий множественного выделения',
		ContextMenu: 'Контекстное меню',
		Popup: 'Подменю',
		ExtendedTooltip: 'Расширенная подсказка',
		SearchStringAddition: 'Строка поиска',
		SearchControlAddition: 'Управление поиском',
		ViewStatusAddition: 'Состояние просмотра',
		SpreadSheetDocumentField: 'Поле табличного документа',
		SpreadsheetDocumentField: 'Поле табличного документа',
		HTMLDocumentField: 'Поле HTML',
		FormattedDocumentField: 'Поле форматированного документа',
		CalendarField: 'Поле календаря',
		PeriodField: 'Поле периода',
		ProgressBarField: 'Индикатор',
		TrackBarField: 'Полоса регулирования',
		ChartField: 'Поле диаграммы',
		GanttChartField: 'Диаграмма Ганта',
		DendrogramField: 'Дендрограмма',
		GeographicalSchemaField: 'Географическая схема',
		GraphicalSchemaField: 'Графическая схема',
		PlannerField: 'Поле планировщика',
		PDFDocumentField: 'Поле документа PDF',
	};

	/**
	 * Кнопки поля ввода: свойство элемента -> вид кнопки.
	 *
	 * Для автоматических кнопок учитываем тип реквизита формы или её владельца.
	 */
	const FIELD_BUTTONS = [
		['ChoiceButton', 'choice'],
		['ChoiceListButton', 'list'],
		['DropListButton', 'list'],
		['CreateButton', 'create'],
		['OpenButton', 'open'],
		['ClearButton', 'clear'],
		['SpinButton', 'spin'],
	];

	/** Кнопка выбора у поля даты выглядит календарём, поэтому у неё свой значок. */
	const FIELD_BUTTON_GLYPHS = {
		choice: '…',
		list: '▾',
		create: '+',
		open: '→',
		clear: '×',
		spin: '⇕',
	};

	const FIELD_BUTTON_TITLES = {
		choice: 'Кнопка выбора',
		calendar: 'Кнопка календаря',
		list: 'Кнопка выбора из списка',
		create: 'Кнопка создания',
		open: 'Кнопка открытия',
		clear: 'Кнопка очистки',
		spin: 'Кнопка регулирования',
	};

	/**
	 * Виды, которые платформа держит по размеру содержимого.
	 *
	 * Надпись и картинка занимают место текста и рисунка, кнопка - заголовка, поэтому свободное
	 * место строки достаётся им только с растяжением, записанным в файле.
	 */
	const CONTENT_SIZED_TYPES = new Set(['Button', 'LabelDecoration', 'PictureDecoration']);

	/**
	 * Виды, которые держат другие элементы.
	 *
	 * Свободное место строки платформа контейнеру со значением «авто» не отдаёт: группа занимает
	 * ровно то место, что нужно её содержимому, сосед идёт сразу за ней, а остаток строки остаётся
	 * в конце. Место контейнеру достаётся только с растяжением, записанным в файле.
	 */
	const CONTAINER_TYPES = new Set([
		'UsualGroup', 'Pages', 'Page', 'ColumnGroup',
		'CommandBar', 'AutoCommandBar', 'ButtonGroup', 'Popup', 'ContextMenu',
	]);

	/**
	 * Ключ хранения положения границ панелей.
	 *
	 * Номер в ключе меняем вместе со способом счёта долей: положение прошлых сеансов посчитано
	 * по-старому и перекосило бы раскладку.
	 */
	const SPLIT_STORAGE_KEY = 'form-viewer.split.2.';

	/** Явное положение заголовка поля. */
	const TITLE_SIDES = {
		None: 'none',
		Left: 'left',
		Right: 'right',
		Top: 'top',
		Bottom: 'bottom',
	};

	const state = {
		selected: null,
		collapsed: new Set(),
		expandedAttributes: new Set(),
		dataTab: 'attributes',
		commandGroup: 'form',
		commandSearch: {},
		openSections: new Map(),
		structureTab: 'elements',
		/** Открытая закладка каждой группы страниц: ключ группы -> ключ страницы. */
		activePage: new Map(),
	};

	/** Плоский список элементов с ключами пути: ключ переживает перерисовку. */
	function withKeys(items, prefix) {
		return (items || []).map((item, index) => {
			const key = item.id === undefined ? prefix + '/' + index : 'id:' + item.id;
			return { item: item, key: key, children: withKeys(item.items, key) };
		});
	}

	let tree = withKeys(content.items, '');
	let sharedTitles = collectSharedTitles(tree);

	/**
	 * Типы реквизитов по пути к данным.
	 *
	 * Реквизиты самой формы лежат в её содержимом, а типы за путём `Объект.<Реквизит>` приходят
	 * из структуры объекта-владельца: в модели формы их нет.
	 */
	function attributeTypes() {
		const out = new Map();
		for (const path of Object.keys(dataPathTypes)) {
			out.set(path, dataPathTypes[path]);
		}
		for (const attribute of content.attributes || []) {
			if (!attribute.name) {
				continue;
			}
			out.set(attribute.name, (attribute.type || {}).types || []);
			// У отдельной формы документа нет описания стандартных реквизитов владельца.
			const datePath = attribute.name + '.Date';
			if (!out.has(datePath) && attribute.type?.types?.some((type) => type.startsWith('cfg:DocumentObject.'))) {
				out.set(datePath, ['xs:dateTime']);
			}
			for (const column of attribute.columns || []) {
				if (column.name) {
					out.set(attribute.name + '.' + column.name, (column.type || {}).types || []);
				}
			}
		}
		return out;
	}

	let dataTypes = attributeTypes();

	function typeLabel(type) {
		return own(data.itemKindLabels, type) || own(TYPE_LABELS, type) || type || 'Элемент';
	}

	/** Значение свойства с учётом умолчания вида элемента. */
	function effective(item, property, value) {
		if (value !== undefined && value !== null && value !== '') {
			return value;
		}
		const defaults = own(layoutDefaults, item.type);
		return own(defaults, property);
	}

	/** Свойство, записанное в файле: у него нет отдельного поля в модели формы. */
	function written(item, property) {
		return own(item.properties, property);
	}

	/** Свойство самой формы: оно записано в корне файла, а не у элемента, и умолчание у него своё. */
	function formProperty(property) {
		const value = content.properties ? content.properties[property] : undefined;
		if (value !== undefined && value !== null && value !== '') {
			return value;
		}
		const defaults = layoutDefaults.Form;
		return defaults ? defaults[property] : undefined;
	}

	/**
	 * Где стоит автоматическая командная панель формы.
	 *
	 * Положение задано свойством самой формы, а не панели. «Авто» платформа рисует сверху, «нет»
	 * панели не показывает совсем. Обычной командной панели это не касается: она стоит там, где
	 * записана в составе формы.
	 */
	function formCommandBarPlace() {
		const value = formProperty('CommandBarLocation');
		if (value === 'None') {
			return '';
		}
		return value === 'Bottom' ? 'bottom' : 'top';
	}

	function isVisible(item) {
		return item.visible ?? (written(item, 'Visible') !== 'false');
	}

	function buttonAppearance(item) {
		const command = own(content.commandAppearance, written(item, 'CommandName'));
		const mode = item.representation || written(item, 'Representation');
		return {
			mode: mode && mode !== 'Auto' ? mode : command?.representation || 'Auto',
			picture: item.structuredProperties?.Picture || command?.picture,
		};
	}

	function hasPreviewContent(node) {
		const item = node.item;
		if (item.type === 'Popup' && !written(item, 'CommandSource')) {
			return visibleNodes(node.children).length > 0;
		}
		if (item.type === 'Button' && written(item, 'Type') === 'CommandBarHyperlink') {
			const { mode, picture } = buttonAppearance(item);
			// Прозрачная заглушка команды для клавиатурного сочетания в отдельной форме.
			return !(mode === 'Picture' && picture?.variant === 'common' && picture.reference === 'ОдинПиксель'
				&& !own(data.pictureUris, picture.reference));
		}
		return true;
	}

	function visibleNodes(nodes) {
		return nodes.filter((node) => !SERVICE_TYPES.has(node.item.type) && isVisible(node.item) && hasPreviewContent(node));
	}

	function findNode(nodes, key) {
		for (const node of nodes) {
			if (node.key === key) {
				return node;
			}
			const found = findNode(node.children, key);
			if (found) {
				return found;
			}
		}
		return null;
	}

	/** Узлы от корня до элемента. Идентификаторы остаются прежними при перестановке. */
	function nodeChain(key, nodes = tree) {
		for (const node of nodes) {
			if (node.key === key) {
				return [node];
			}
			const tail = nodeChain(key, node.children);
			if (tail.length) {
				return [node, ...tail];
			}
		}
		return [];
	}

	function own(dictionary, key) {
		return dictionary && Object.hasOwn(dictionary, key) ? dictionary[key] : undefined;
	}

	function element(tag, className, text) {
		const el = document.createElement(tag);
		if (className) {
			el.className = className;
		}
		if (text !== undefined && text !== null && text !== '') {
			el.textContent = String(text);
		}
		return el;
	}

	function expandTreePath(key) {
		let expanded = false;
		for (const ancestor of nodeChain(key).slice(0, -1)) {
			if (state.collapsed.delete(ancestor.key)) {
				expanded = true;
			}
		}
		return expanded;
	}

	function scrollToSelectedItem() {
		const pane = document.getElementById('elementsTree');
		if (!pane.hidden) {
			pane.querySelector('.tree-row.is-selected[data-drop-item]')?.scrollIntoView({
				block: 'nearest', inline: 'nearest', container: 'nearest',
			});
		}
	}

	function selectPreviewItem(event, node) {
		event.stopPropagation();
		if (node.item.id === undefined) {
			return;
		}
		if (!previewOnly && state.structureTab !== 'elements') {
			byId('structureTabs').querySelector('[data-tab="elements"]').click();
		}
		if (!previewOnly && expandTreePath(node.key)) {
			renderTree();
		}
		selectTarget({ kind: 'item', id: node.item.id }, { keepDataSelection: true });
		scrollToSelectedItem();
	}

	function selectTarget(target, { showPalette = false, keepDataSelection = false, remote = false, reveal = false, focusKey, focusRange } = {}) {
		selection = target;
		state.selected = target?.kind === 'item' ? 'id:' + target.id : null;
		if (target?.kind === 'item' || target?.kind === 'form') {
			placementItem = state.selected;
		}
		revealPage(state.selected);
		document.getElementById('formRoot').classList.toggle('is-selected', target?.kind === 'form');
		for (const row of document.querySelectorAll('.tree-row[data-drop-item]')) {
			row.classList.toggle('is-selected', state.selected === 'id:' + row.dataset.dropItem);
		}
		if (!keepDataSelection) {
			dataSelection = target?.name !== undefined ? target : undefined;
			for (const row of document.querySelectorAll('#dataBody .data-row[data-data-name]')) {
				row.classList.toggle('is-selected', row.dataset.dataKind === dataSelection?.kind && row.dataset.dataName === dataSelection?.name);
			}
		}
		updatePreviewSelection();
		// Вкладки одной ширины могут иметь разную высоту.
		applyZoom(preview, preview.querySelector('.pv-form'));
		if (reveal && visiblePanes().preview) {
			selectedPreviewItem?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		}
		if (!previewOnly) { updateActions(); }
		if (!remote) {
			vscode.postMessage({ type: showPalette ? 'showProperties' : 'select', selection, ...(focusKey && { focusKey }), ...(focusRange && { focusRange }), version: data.version });
		}
	}

	function run(message) {
		if (!editable()) {
			return;
		}
		busy = true;
		if (!previewOnly) { updateActions(); }
		vscode.postMessage({ ...message, version: data.version });
	}

	/** Выделенный элемент должен быть виден: закладки по пути к нему открываются на его странице. */
	function revealPage(key) {
		const chain = nodeChain(key);
		if (chain.some(({ item }) => !isVisible(item))) {
			return;
		}
		for (let i = 0; i + 1 < chain.length; i += 1) {
			if (chain[i].item.type === 'Pages' && chain[i + 1].item.type === 'Page') {
				state.activePage.set(chain[i].key, chain[i + 1].key);
			}
		}
	}

	/** Значки элементов: рисуем сами, цвет наследуется от темы. */
	const ICON_SHAPES = {
		copy: '<path fill-rule="evenodd" d="M4 13h30v30H4zm4 4v22h22V17zM13 4h30v30h-6V8H13z"/>',
		close: '<path d="M9 13l4-4 11 11L35 9l4 4-11 11 11 11-4 4-11-11-11 11-4-4 11-11z"/>',
		attach: '<path fill="none" stroke="currentColor" stroke-width="4" d="M36 21 19 38C9 48-3 34 8 23L24 7c9-9 22 3 13 12L21 35c-5 5-12-2-7-7l15-15"/>',
		remove: '<path d="M7 21h34v6H7z"/>',
		group: '<path d="M3 9h15l5 5h22v25H3zM6 12v24h36V17H22l-5-5z"/>',
		field: '<path d="M3 12h42v24H3zm3 3v18h36V15zM12 18h9v3h-3v6h3v3h-9v-3h3v-6h-3z"/>',
		label: '<path d="M6 14h36v4H6zm0 10h26v4H6zm0 10h32v4H6z"/>',
		picture: '<path fill-rule="evenodd" d="M4 6h40v36H4zm4 4v28h32V10z"/><circle cx="16" cy="18" r="4"/><path d="m9 35 9-10 5 5 8-11 8 16z"/>',
		button: '<path d="M4 16h40v16H4zm4 4v8h32v-8z"/>',
		table: '<path d="M4 10h40v28H4zm4 4v6h12v-6zm16 0v6h16v-6zM8 24v10h12V24zm16 0v10h16V24z"/>',
		bar: '<path d="M4 14h40v8H4zm0 14h24v6H4z"/>',
		page: '<path d="M10 6h18l10 10v26H10zm16 3v9h9z"/>',
		checkbox: '<path d="M8 8h32v32H8zm5 5v22h22V13zm4 11 4-4 4 4 7-7 4 4-11 11z"/>',
		radio: '<path d="M24 8a16 16 0 1 0 0 32 16 16 0 0 0 0-32zm0 4a12 12 0 1 1 0 24 12 12 0 0 1 0-24zm0 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z"/>',
		search: '<path d="M20 6a14 14 0 1 0 8.5 25.1l9.7 9.7 3-3-9.7-9.7A14 14 0 0 0 20 6zm0 4a10 10 0 1 1 0 20 10 10 0 0 1 0-20z"/>',
		tooltip: '<path d="M6 8h36v24H24l-8 8v-8H6z"/>',
		type: '<path d="M6 12h36v6H6zm6 12h24v6H12zm6 12h12v6H18z"/>',
		calendar: '<path d="M12 4h5v5h14V4h5v5h6v35H6V9h6zm-2 14v22h28V18z"/>',
	};

	const ICON_BY_TYPE = {
		UsualGroup: 'group',
		ColumnGroup: 'group',
		ButtonGroup: 'bar',
		Popup: 'bar',
		CommandBar: 'bar',
		AutoCommandBar: 'bar',
		ContextMenu: 'bar',
		Pages: 'page',
		Page: 'page',
		Button: 'button',
		Table: 'table',
		SpreadSheetDocumentField: 'table',
		SpreadsheetDocumentField: 'table',
		LabelDecoration: 'label',
		LabelField: 'label',
		PictureDecoration: 'picture',
		CheckBoxField: 'checkbox',
		RadioButtonField: 'radio',
		SearchStringAddition: 'search',
		SearchControlAddition: 'search',
		ViewStatusAddition: 'search',
		ExtendedTooltip: 'tooltip',
	};

	function icon(shapeKey) {
		const box = element('span', 'item-icon');
		const shape = own(ICON_SHAPES, shapeKey) || ICON_SHAPES.field;
		box.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true">' + shape + '</svg>';
		return box;
	}

	function itemIcon(type) {
		const shape = own(ICON_BY_TYPE, type) || 'field';
		const mark = icon(shape);
		mark.dataset.shape = shape;
		return mark;
	}

	// Дерево элементов

	function treeNodes(nodes) {
		// В дереве можно вернуть видимость даже скрытой группе или странице.
		const shown = showServiceItems ? nodes : nodes.filter(({ item }) => !SERVICE_TYPES.has(item.type));
		// В 1C:EDT панель записана после содержимого. В дереве она всегда первая.
		const bar = shown.findIndex(node => node.item.type === 'AutoCommandBar');
		return bar > 0 ? [shown[bar], ...shown.slice(0, bar), ...shown.slice(bar + 1)] : shown;
	}

	function renderTree() {
		const host = document.getElementById('formElementItems');
		host.textContent = '';
		document.getElementById('formRoot').classList.toggle('is-selected', selection?.kind === 'form');
		const nodes = treeNodes(tree);
		if (nodes.length === 0) {
			host.append(element('div', 'empty-note', 'Элементов нет'));
			return;
		}
		host.append(treeLevel(nodes));
	}

	function treeLevel(nodes) {
		const box = document.createElement('div');
		for (const node of nodes) {
			const children = treeNodes(node.children);
			const row = element('div', 'tree-row' + (state.selected === node.key ? ' is-selected' : ''));
			const twisty = element('span', 'tree-twisty', children.length > 0 ? (state.collapsed.has(node.key) ? '▸' : '▾') : '');
			if (children.length > 0) {
				twisty.addEventListener('click', (event) => {
					event.stopPropagation();
					if (state.collapsed.has(node.key)) {
						state.collapsed.delete(node.key);
					} else {
						state.collapsed.add(node.key);
					}
					renderTree();
				});
			}
			row.append(twisty);
			row.append(itemIcon(node.item.type));
			const documentName = creationDocument(node.item);
			const kind = documentName ? typeLabel(node.item.type) + ' · ' + documentName : typeLabel(node.item.type);
			const name = node.item.name || kind;
			const nameLabel = element('span', 'tree-name', name);
			nameLabel.title = node.item.borrowed ? name + ' (основная конфигурация)' : name;
			if (node.item.borrowed) { row.classList.add('is-borrowed'); }
			const kindLabel = element('span', 'tree-type', kind);
			kindLabel.title = kind;
			row.append(nameLabel, kindLabel);
			if (node.item.id !== undefined) {
				treeTarget(row, { kind: 'item', id: node.item.id });
				itemDragTarget(row, node.item);
			}
			box.append(row);
			if (children.length > 0) {
				const childBox = treeLevel(children);
				childBox.className = 'tree-children' + (state.collapsed.has(node.key) ? ' is-collapsed' : '');
				box.append(childBox);
			}
		}
		return box;
	}

	// Превью

	const previewItems = new Map();
	const previewPagesByGroup = new Map();
	let selectedPreviewItem;

	function updatePreviewSelection() {
		for (const [key, entries] of previewPagesByGroup) {
			const chosen = state.activePage.get(key);
			const active = entries.find((entry) => entry.key === chosen) || entries[0];
			for (const entry of entries) {
				const current = entry === active;
				entry.tab.classList.toggle('is-active', current);
				entry.panel.toggleAttribute('inert', !current);
			}
		}
		selectedPreviewItem?.classList.remove('pv-selected');
		selectedPreviewItem = previewItems.get(state.selected);
		selectedPreviewItem?.classList.add('pv-selected');
	}

	function renderPreview() {
		stopGlide();
		selectedPreviewItem = undefined;
		previewItems.clear();
		previewPagesByGroup.clear();
		// В скрытой панели нельзя измерить ширину подписей. Отложим отрисовку до показа.
		previewPending = !visiblePanes().preview;
		if (previewPending) { return; }
		const host = document.getElementById('preview');
		const { scrollLeft, scrollTop } = host;
		host.textContent = '';
		const nodes = visibleNodes(tree);
		if (nodes.length === 0) {
			host.append(element('div', 'empty-note', 'Форма пуста'));
			applyZoom(host, null);
			return;
		}
		// Сама форма - такой же контейнер: у неё есть и группировка, и выравнивание дочерних элементов.
		const layout = groupLayout(formProperty('Group') || content.group);
		const root = element('div', 'pv-group ' + layout + alignClass(formProperty('ChildrenAlign')));
		markTitlesSide(root, formProperty('ChildrenAlign'));
		applyGroupLayout(root, formProperty);
		root.style.border = 'none';
		const place = formCommandBarPlace();
		const auto = (node) => node.item.type === 'AutoCommandBar';
		const bars = place === '' ? [] : nodes.filter(auto);
		formOwnBars.clear();
		formSourceBars.clear();
		tableBarKinds.clear();
		tableBarNames.clear();
		tablesByName.clear();
		tablePlacedCommands.clear();
		barAdditions.clear();
		placedAdditions.clear();
		collectTableCommands(nodes);
		commandTables.clear();
		barAdditions.clear();
		for (const bar of bars) {
			formOwnBars.add(bar.item);
		}
		collectCommandSources(nodes, bars.some((bar) => autoFilled(bar.item)));
		const body = nodes.filter((node) => !auto(node));
		assignBarAdditions(body, bars.map((bar) => bar.item));
		const boxes = body.map((node) => previewNode(node));
		if (layout.indexOf('is-horizontal') === 0) {
			stretchRow(body, boxes);
		} else {
			stretchColumn(body, boxes);
		}
		for (const box of boxes) {
			root.append(box);
		}
		// Содержимое формы занимает её целиком, поэтому свободная высота доходит до самого элемента.
		if (boxes.some((box) => box.classList.contains('is-stretched-down'))) {
			root.style.flex = '1 1 auto';
		}
		// Панель формы лежит над содержимым или под ним, а не внутри него, поэтому идёт соседом.
		const form = element('div', 'pv-form');
		applyPreviewAppearance(form, content);
		for (const bar of place === 'top' ? bars : []) {
			form.append(previewNode(bar));
		}
		form.append(root);
		for (const bar of place === 'bottom' ? bars : []) {
			form.append(previewNode(bar));
		}
		const viewport = element('div', 'pv-viewport');
		viewport.append(form);
		host.append(viewport);
		updatePreviewSelection();
		layoutPreview(host, form, root, { scrollLeft, scrollTop });
	}

	function layoutPreview(host, form, root, { scrollLeft, scrollTop } = host) {
		const viewport = form.parentElement;
		viewport.style.width = '';
		viewport.style.height = '';
		viewport.style.margin = '';
		form.style.transform = '';
		form.style.width = '';
		form.style.minWidth = '';
		form.style.minHeight = '';
		fitColumnHeaders(host);
		stackTightLabels(host);
		foldTightGroups(host);
		alignGroupTitles(host);
		alignLabelColumns(host);
		// Вложенные неразрывные строки могут быть шире окна. Панели формы
		// растягиваются до того же края, если у них нет собственной ширины.
		if (root.scrollWidth > form.clientWidth) {
			form.style.minWidth = root.scrollWidth + 'px';
			// После расширения полотна условные группы могут снова поместиться в одну строку.
			if (host.querySelector('.pv-group.is-folded')) {
				foldTightGroups(host);
				alignGroupTitles(host);
				alignLabelColumns(host);
			}
		}
		form.style.width = form.offsetWidth + 'px';
		applyZoom(host, form);
		for (const row of host.querySelectorAll('.pv-table-grid > :has(> [data-pin])')) {
			for (const side of ['left', 'right']) {
				const cells = Array.from(row.children).filter((cell) => cell.dataset.pin === side);
				let offset = 0;
				for (const cell of side === 'left' ? cells : cells.reverse()) {
					cell.style[side] = offset + 'px';
					offset += cell.offsetWidth;
				}
			}
		}
		// Восстанавливаем позицию после измерения и масштабирования нового полотна.
		host.scrollLeft = scrollLeft;
		host.scrollTop = scrollTop;
	}

	// В узкой строке с несколькими полями переносим автоматические подписи над полями.
	function stackTightLabels(host) {
		const selector = '.pv-group.is-horizontal.is-nowrap:not(.is-if-possible)';
		for (const field of host.querySelectorAll('.is-auto-stacked')) {
			field.classList.remove('is-auto-stacked', 'is-title-top');
			field.classList.add('is-title-left');
		}
		for (const group of host.querySelectorAll('.is-stacked-row')) {
			group.classList.remove('is-stacked-row');
			group.style.removeProperty('--pv-fields');
		}
		for (const row of host.querySelectorAll(selector)) {
			if (row.classList.contains('is-stacked-row')) {
				continue;
			}
			const children = Array.from(row.children);
			const nested = children.filter((child) => child.matches(selector) && !child.style.width
				&& Array.from(child.children).every((part) => part.matches('.pv-field, .pv-decoration')));
			const parts = children.flatMap((child) => nested.includes(child) ? Array.from(child.children) : [child]);
			const fields = parts.filter((child) => child.matches('.pv-field.is-auto-title.is-title-left'));
			if (fields.length < 2) {
				continue;
			}
			const column = row.closest('[data-column-width]');
			const available = column ? Number(column.dataset.columnWidth) : row.clientWidth;
			// Для обычного ввода резервируем 10em, у фиксированных полей сохраняем их ширину.
			const inputs = fields.filter((field) => field.matches('.is-stretched:not(.pv-checkbox)'));
			const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
			const preferred = parts.reduce((sum, part) => {
				if (!inputs.includes(part)) {
					return sum + part.offsetWidth;
				}
				return sum + part.firstElementChild.offsetWidth + 10 * parseFloat(getComputedStyle(part).fontSize);
			}, gap * (parts.length - 1));
			if (row.scrollWidth <= available + 1 && (inputs.length < 2 || preferred <= available)) {
				continue;
			}
			for (const group of [row, ...nested]) {
				group.classList.add('is-stacked-row');
				group.style.setProperty('--pv-fields', String(group.querySelectorAll(':scope > .pv-field.is-stretched').length));
			}
			for (const field of fields) {
				field.classList.remove('is-title-left');
				field.classList.add('is-title-top', 'is-auto-stacked');
			}

		}
	}

	/**
	 * Раскладывает служебные части таблиц по обслуживающим их командным панелям.
	 *
	 * Строку поиска платформа рисует не отдельной строкой, а внутри той панели, которая обслуживает
	 * таблицу: собственной панели таблицы, а если та не показана - панели, которую платформа
	 * наполняет сама. На форме списка это записанная панель с источником команд, а не пустая
	 * автоматическая панель формы, и лежать она может выше самой таблицы, поэтому раскладка идёт
	 * до отрисовки.
	 */
	function assignBarAdditions(body, formBars) {
		const filled = formBars.filter((bar) => autoFilled(bar));
		const tables = [];
		const walk = (nodes, inTable) => {
			for (const node of visibleNodes(nodes)) {
				if (node.item.type === 'Table') {
					tables.push(node);
					walk(node.children, true);
					continue;
				}
				if (!inTable && isCommandBar(node.item.type) && autoFilled(node.item)) {
					filled.push(node.item);
				}
				walk(node.children, inTable);
			}
		};
		walk(body, false);
		for (const table of tables) {
			const location = effective(table.item, 'CommandBarLocation', written(table.item, 'CommandBarLocation'));
			const children = visibleNodes(table.children);
			const own = location === 'None' ? undefined : children.find((child) => isCommandBar(child.item.type));
			const linked = table.item.name && filled.find((bar) => tableBarNames.get(bar) === table.item.name);
			const serving = own?.item || linked || (isDynamicListPath(table.item.dataPath) ? filled.find(ownsFormSet) : undefined);
			const additions = children.filter((child) => isBar(child.item.type)
					&& !isCommandBar(child.item.type)
					&& additionPlace(table.item, child.item.type) === 'bar');
			if (serving && additions.length) {
				additions.forEach((addition) => placedAdditions.add(addition.item));
				barAdditions.set(serving, (barAdditions.get(serving) || []).concat(additions));
			}
		}
	}

	/**
	 * Группы «горизонтальная, если возможно», которым не хватило ширины, становятся вертикальными.
	 *
	 * Платформа не переносит лишние элементы на следующую строку: она кладёт группу целиком в
	 * столбик. Ширину знает только браузер, поэтому меряем уже уложенную строку.
	 */
	function foldTightGroups(host) {
		// Вкладка редактора может ещё не быть видна. После показа сработает ResizeObserver.
		if (!host.clientWidth) {
			return;
		}
		const groups = host.querySelectorAll('.pv-group.is-if-possible');
		for (const group of groups) {
			group.classList.remove('is-folded');
			group.classList.add('is-horizontal');
			group.classList.remove('is-vertical');
		}
		// Ширина строки включает общую колонку подписей. После переноса состав колонки меняется.
		alignLabelColumns(host);
		// Мерить надо от внешних групп к вложенным: свёрнутая внешняя меняет ширину вложенным.
		for (const group of groups) {
			// Пробный перенос не даёт длинной строке раздвинуть родительскую колонку.
			const rows = Array.from(group.children).filter((child) => child.offsetHeight);
			// Разная высота и вертикальное выравнивание не означают перенос строки.
			const wrapped = rows.some((child, i) => i > 0 && child.offsetLeft < rows[i - 1].offsetLeft + rows[i - 1].offsetWidth - 1);
			if (wrapped || group.scrollWidth > group.clientWidth + 1) {
				group.classList.remove('is-horizontal');
				group.classList.add('is-vertical', 'is-folded');
			}
		}
		// Свернувшаяся группа стала многострочной, и её заголовок уходит наверх.
		for (const framed of host.querySelectorAll('.pv-groupbox')) {
			placeGroupTitle(framed);
		}
	}

	/**
	 * Общая колонка заголовков групп.
	 *
	 * Заголовок, вставший слева в строку, платформа держит колонкой на всех таких соседей: содержимое
	 * групп начинается от одной границы, хотя заголовки разной длины. Ширину задаёт самый длинный
	 * заголовок, а стоят они в колонке слева, в отличие от подписей полей.
	 *
	 * Сторону заголовка решает `foldTightGroups`, поэтому ширины сперва снимаем: свернувшаяся группа
	 * уводит заголовок наверх и из колонки выходит.
	 */
	function alignGroupTitles(host) {
		for (const title of host.querySelectorAll('.pv-group-title')) {
			title.style.width = '';
		}
		const families = new Map();
		for (const framed of host.querySelectorAll('.pv-groupbox.is-title-left')) {
			const family = framed.parentElement;
			if (family) {
				families.set(family, (families.get(family) || []).concat(framed.firstElementChild));
			}
		}
		for (const titles of families.values()) {
			if (titles.length < 2) {
				continue;
			}
			let width = 0;
			for (const title of titles) {
				width = Math.max(width, title.offsetWidth);
			}
			for (const title of titles) {
				title.style.width = Math.ceil(width) + 'px';
			}
		}
	}

	/**
	 * Общая колонка подписей у соседних элементов.
	 *
	 * Поля соседей начинаются от общей границы, а подпись встаёт к тому краю колонки, который назван
	 * в выравнивании дочерних элементов. Ширину колонки задаёт самая длинная подпись, поэтому меряем
	 * их по месту: знаки шрифта формы разной ширины, а колонка должна вместить самую длинную подпись
	 * целиком.
	 */
	function alignLabelColumns(host) {
		for (const label of host.querySelectorAll('.pv-label.is-aligned')) {
			label.style.width = '';
			label.parentElement.style.removeProperty('--column-width');
			label.classList.remove('is-aligned', 'is-titles-right');
		}
		const inner = new Set();
		const through = throughAlignColumns(host, inner);
		for (const group of host.querySelectorAll('.pv-group.is-vertical')) {
			if (inner.has(group) || through.has(group) || group.classList.contains('is-align-none')) {
				continue;
			}
			applyLabelColumn(columnLabels(group, [], inner), titlesSide(group));
		}
	}

	/** Сторона подписи в общей колонке: её задаёт группа, у которой эта колонка собралась. */
	function titlesSide(group) {
		return group.dataset.titles === 'right' ? 'right' : 'left';
	}

	/**
	 * Сквозное выравнивание: группы-соседи со значением «использовать» держат одну общую колонку.
	 *
	 * Общую границу задаёт самая длинная подпись среди таких групп. Соседи со значениями «не
	 * использовать» и «авто» и группа без записанного свойства в общую колонку не идут: каждая из них
	 * считает свою.
	 */
	function throughAlignColumns(host, inner) {
		const families = new Map();
		for (const group of host.querySelectorAll('.pv-group.is-vertical[data-through="use"]')) {
			// Группа с рамкой лежит в обёртке с заголовком, и соседи у неё общие с этой обёрткой.
			const slot = group.parentElement && group.parentElement.classList.contains('pv-groupbox')
					? group.parentElement
					: group;
			const family = slot.parentElement;
			if (!family || group.classList.contains('is-align-none')) {
				continue;
			}
			families.set(family, (families.get(family) || []).concat(group));
		}
		const done = new Set();
		for (const groups of families.values()) {
			const labels = [];
			for (const group of groups) {
				done.add(group);
				columnLabels(group, labels, inner);
			}
			// Колонка у соседей общая, поэтому и сторона подписи в ней одна: её задаёт первый сосед.
			applyLabelColumn(labels, titlesSide(groups[0]));
		}
		return done;
	}

	/** Подписи одной колонки: ширину задаёт самая длинная, а сторону - выравнивание группы. */
	function applyLabelColumn(labels, side) {
		if (labels.length < 2) {
			return;
		}
		let width = 0;
		let controlWidth = 0;
		for (const label of labels) {
			width = Math.max(width, label.offsetWidth);
			if (label.parentElement.parentElement.classList.contains('is-vertical')) {
				const fixed = parseFloat(label.nextElementSibling?.style.width);
				if (fixed) { controlWidth = Math.max(controlWidth, fixed); }
			}
		}
		for (const label of labels) {
			label.classList.add('is-aligned');
			label.classList.toggle('is-titles-right', side === 'right');
			label.style.width = Math.ceil(width) + 'px';
			// Если за первым полем стоит, например, код, оставляем его у края общей колонки.
			if (controlWidth && label.parentElement.classList.contains('is-auto-width')) {
				label.parentElement.style.setProperty('--column-width', (Math.ceil(width) + controlWidth) + 'px');
			}
		}
	}

	/**
	 * Подписи одной колонки.
	 *
	 * Строку вертикальной группы начинает либо само поле, либо первый элемент вложенной
	 * горизонтальной группы. Группа без рамки и отступа стоит на том же месте, что и соседи, поэтому
	 * её подписи идут в колонку внешней группы; отделённая рамкой или отступом заводит свою.
	 */
	function columnLabels(group, labels, inner) {
		for (const row of group.children) {
			if (row.classList.contains('is-vertical') && plainGroup(row) && !row.style.width) {
				inner.add(row);
				// Группа без общей колонки своих подписей во внешнюю колонку не отдаёт.
				if (!row.classList.contains('is-align-none')) {
					columnLabels(row, labels, inner);
				}
				continue;
			}
			const label = leadingLabel(row);
			if (label) {
				labels.push(label);
			}
		}
		return labels;
	}

	/** Подпись, с которой начинается строка: у поля своя, у горизонтальной группы - первого элемента. */
	function leadingLabel(row) {
		if (row.classList.contains('pv-field')) {
			const label = row.firstElementChild;
			return row.classList.contains('is-title-left') && !row.classList.contains('pv-checkbox') ? label : null;
		}
		if (row.classList.contains('is-horizontal') && plainGroup(row)) {
			for (const child of row.children) {
				if (!child.classList.contains('pv-group-title')) {
					return leadingLabel(child);
				}
			}
		}
		return null;
	}

	/** Группа, элементы которой платформа не сдвигает относительно соседей. */
	function plainGroup(box) {
		return box.classList.contains('pv-group')
				&& !box.classList.contains('is-framed')
				&& !box.classList.contains('is-margined');
	}

	/** Ширина в знаках: платформа отмеряет её средним знаком шрифта формы. */
	function widthPx(width) {
		return Math.max(40, Number(width) * 8) + 'px';
	}

	function fieldWidth(item) {
		return item.width || (item.type === 'InputField' && own(data.dataPathWidths, item.dataPath));
	}

	/** Растяжение по горизонтали; пусто у видов, где такого свойства нет: флажок, переключатель. */
	function stretchValue(item) {
		return effective(item, 'HorizontalStretch', item.horizontalStretch);
	}

	/**
	 * Элемент может занять свободное место строки.
	 *
	 * Для растягиваемого многострочного поля заданная ширина служит верхней границей. Надпись, картинку и кнопку
	 * платформа держит по размеру содержимого, поэтому им место достаётся только с растяжением,
	 * записанным в файле. Незаписанное свойство решает умолчание вида: у таблицы оно уже растянутое,
	 * у группы «авто» зависит от растяжения видимых дочерних элементов.
	 */
	function canStretch(node) {
		const item = node.item;
		if (item.horizontalStretch === 'true') {
			return true;
		}
		if (item.type === 'InputField' && autoChoiceKind(item.dataPath) === 'calendar') {
			return false;
		}
		if (fieldWidth(item) && !isMultiline(item)) {
			return false;
		}
		if (item.horizontalStretch === 'false' || CONTENT_SIZED_TYPES.has(item.type)) {
			return false;
		}
		const value = stretchValue(item);
		if (item.type === 'UsualGroup' && value === 'auto') {
			return visibleNodes(node.children).some(canStretch);
		}
		if (value === undefined || value === 'false') {
			return false;
		}
		return value === 'true' || !CONTAINER_TYPES.has(item.type);
	}

	/**
	 * Свободное место строки достаётся растянутым элементам, и они делят его поровну.
	 *
	 * Доставшуюся долю растянутое поле занимает целиком: два одинаковых растянутых поля делят строку
	 * ровно пополам, и рамка каждого идёт во всю его половину. Элемент с фиксированной шириной и
	 * элемент со снятым растяжением в дележе не участвуют: их ширину задаёт файл, и стоят они подряд
	 * от левого края, а незанятое место остаётся в конце строки.
	 */
	function stretchRow(children, boxes) {
		for (let i = 0; i < children.length; i += 1) {
			if (canStretch(children[i])) {
				boxes[i].classList.add('is-stretched');
				if (children[i].item.type === 'InputField' && stretchValue(children[i].item) === 'auto') {
					boxes[i].classList.add('is-auto-width');
				}
			}
			// В строке высоту делить не с кем: растянутый элемент занимает её целиком.
			if (canStretchDown(children[i])) {
				boxes[i].classList.add('is-stretched-down');
			}
		}
	}

	/**
	 * Элемент может занять свободную высоту.
	 *
	 * Высота в строках не отменяет растяжение. Со значением «авто» высоту набирает не сам элемент, а
	 * его содержимое: контейнер тянется вслед за вложенным элементом, который тянется, а поле
	 * остаётся в одну строку. У таблицы и поля табличного документа умолчание вида уже растянутое,
	 * поэтому свободную высоту формы платформа отдаёт им и без записанного свойства.
	 */
	function canStretchDown(node) {
		const item = node.item;
		if (item.verticalStretch === 'true') {
			return true;
		}
		if (item.verticalStretch === 'false' || CONTENT_SIZED_TYPES.has(item.type)) {
			return false;
		}
		if (item.type === 'Table' || item.type === 'SpreadSheetDocumentField' || isMultiline(item)) {
			return true;
		}
		if (item.height && !CONTAINER_TYPES.has(item.type)) {
			return false;
		}
		const value = effective(item, 'VerticalStretch', item.verticalStretch);
		if (value === undefined || value === 'false') {
			return false;
		}
		if (value === 'true') {
			return true;
		}
		return CONTAINER_TYPES.has(item.type) && visibleNodes(node.children).some(canStretchDown);
	}

	/**
	 * Свободная высота столбца достаётся растянутым элементам, и они делят её поровну.
	 *
	 * Таблица занимает всё, что осталось от полей, и отжимает нижнюю строку формы к низу. Без
	 * растянутого элемента высота остаётся внизу: столбик полей стоит сверху.
	 */
	function stretchColumn(children, boxes) {
		for (let i = 0; i < children.length; i += 1) {
			if (canStretchDown(children[i])) {
				boxes[i].classList.add('is-stretched-down');
			}
		}
	}

	const horizontalPositions = { Left: 'flex-start', Center: 'center', Right: 'flex-end' };
	const verticalPositions = { Top: 'flex-start', Center: 'center', Bottom: 'flex-end' };

	// Оси меняются после измерения групп «горизонтально, если возможно».
	function positionInGroup(box, item) {
		const x = setting(item, 'GroupHorizontalAlign');
		const y = setting(item, 'GroupVerticalAlign');
		if (own(horizontalPositions, x)) {
			box.dataset.groupX = x;
		}
		if (item.horizontalStretch === 'true') {
			box.classList.add('is-stretched');
		}
		if (own(verticalPositions, y)) {
			box.dataset.groupY = y;
		}
		if (item.enabled === false || setting(item, 'Enabled') === 'false') {
			box.classList.add('is-disabled');
		}
		applyToolTip(box, item);
	}

	function applyToolTip(box, item) {
		const hint = written(item, 'ToolTip');
		const mode = setting(item, 'ToolTipRepresentation');
		if (hint && mode !== 'None') {
			box.title = hint;
			const control = box.querySelector(':scope > .pv-control');
			if (control && mode === 'Button') {
				control.append(element('span', 'pv-tip-button', '?'));
			} else if (control && ['ShowTop', 'ShowBottom', 'ShowLeft', 'ShowRight'].includes(mode)) {
				const note = element('span', 'pv-tip', hint);
				const holder = element('div', 'pv-tip-holder');
				holder.classList.toggle('is-column', mode === 'ShowTop' || mode === 'ShowBottom');
				control.replaceWith(holder);
				holder.append(control);
				if (mode === 'ShowTop' || mode === 'ShowLeft') {
					holder.prepend(note);
				} else {
					holder.append(note);
				}
			}
		}
	}

	function applyDimensions(box, item) {
		const target = box.classList.contains('pv-field') ? box.querySelector(':scope > .pv-control') || box : box;
		for (const axis of ['Width', 'Height']) {
			const size = (n) => axis === 'Width' ? widthPx(n) : n * 1.8 + 'em';
			const min = Number(written(item, 'Min' + axis));
			const max = Number(written(item, 'Max' + axis));
			if (min > 0) {
				target.style['min' + axis] = size(min);
			}
			if (max > 0 && setting(item, 'AutoMax' + axis) === 'false') {
				target.style['max' + axis] = size(max);
			}
		}
		const height = Number(item.height || written(item, 'Height'));
		if (height > 0 && item.type !== 'Table' && !isMultiline(item)) {
			target.style.minHeight = height * 1.8 + 'em';
		}
	}

	function alignContent(box, item) {
		const x = written(item, 'HAlign') || setting(item, 'HorizontalAlign');
		const y = setting(item, 'VerticalAlign');
		if (own(horizontalPositions, x)) {
			box.style.textAlign = x.toLowerCase();
		}
		if (own(verticalPositions, y)) {
			box.style.display = 'flex';
			box.style.flexDirection = 'column';
			box.style.justifyContent = verticalPositions[y];
		}
	}

	function previewNode(node) {
		const item = node.item;
		const type = item.type;
		let box;
		if (type === 'Pages') {
			box = previewPages(node);
		} else if (type === 'UsualGroup' || type === 'Page' || type === 'ColumnGroup') {
			box = previewGroup(node);
		} else if (type === 'LabelField' || type === 'LableField') {
			box = previewLabelField(node);
		} else if (isCommandBar(type) || isTableActionPanel(type) || type === 'ButtonGroup') {
			box = previewCommandBar(node);
		} else if (type === 'Popup') {
			// Подменю платформа рисует одной кнопкой, а его содержимое раскрывает только нажатием.
			box = previewButton(item, true);
		} else if (type === 'Table') {
			box = previewTable(node);
		} else if (type === 'SearchStringAddition' || type === 'SearchControlAddition' || type === 'ViewStatusAddition') {
			box = previewAddition(node);
		} else if (type === 'Button') {
			box = previewButton(item);
			if (effective(item, 'DefaultButton', written(item, 'DefaultButton')) === 'true') {
				box.classList.add('is-default');
			}
		} else if (type === 'LabelDecoration' || type === 'LableDecoration' || type === 'PictureDecoration') {
			box = element('div', 'pv-decoration', type === 'PictureDecoration' ? '' : item.title || '');
			if (type === 'PictureDecoration') {
				placePicture(box, item);
			}
			box.title = item.title || item.name || '';
			if (effective(item, 'Hyperlink', written(item, 'Hyperlink')) === 'true') {
				box.classList.add('is-hyperlink');
			}
		} else if (type === 'CheckBoxField') {
			box = element('div', 'pv-field pv-checkbox');
			const kind = setting(item, 'CheckBoxType');
			const toggle = element('span', kind === 'Switcher' ? 'pv-switch' : kind === 'Tumbler' ? 'pv-tumbler' : 'pv-check');
			if (kind === 'Tumbler') {
				toggle.append(element('span', '', 'Да'), element('span', '', 'Нет'));
				toggle.classList.toggle('is-equal', setting(item, 'EqualItemsWidth') === 'true');
			}
			applyPreviewAppearance(toggle, item);
			if (!appendFieldLabel(box, item, toggle, choiceLabel(item))) {
				box.append(toggle);
			}
		} else if (type === 'RadioButtonField') {
			const tumbler = setting(item, 'RadioButtonType') === 'Tumbler';
			box = element('div', 'pv-radio' + (tumbler ? ' pv-tumbler' : ''));
			const option = element('span', '', (tumbler ? '' : '◉ ') + choiceLabel(item));
			if (Number(written(item, 'ItemWidth')) > 0) {
				option.style.width = widthPx(written(item, 'ItemWidth'));
			}
			const height = Number(written(item, 'ItemHeight')) || Number(written(item, 'ItemTitleHeight'));
			if (height > 0) {
				option.style.minHeight = height + 'lh';
			}
			box.append(option);
		} else if (type) {
			box = previewField(node);
		} else {
			box = element('div', 'pv-unknown', item.name);
		}
		if (!box.classList.contains('pv-field')) {
			applyPreviewAppearance(box, item);
		}
		// Ширину поля берёт на себя его управляющая часть: заголовок платформа считает отдельно.
		if (item.width && item.horizontalStretch === 'true' && type === 'UsualGroup') {
			// Ширина задаёт исходный размер в строке, свободное место распределяет flex-grow.
			box.style.width = widthPx(item.width);
		} else if (item.width && item.horizontalStretch !== 'true' && !box.classList.contains('pv-field')) {
			box.classList.add('is-fixed-width');
			box.style.width = widthPx(item.width);
			if (Number(item.width) > 1 && CONTAINER_TYPES.has(item.type)) {
				box.dataset.columnWidth = String(parseFloat(box.style.width));
			}
		}
		// В Конфигураторе непривязанное поле оставляет место в группе.
		if (type === 'InputField' && !item.dataPath && !written(item, 'DataPath')) {
			box.classList.add('is-unbound');
		}
		applyDimensions(box, item);
		positionInGroup(box, item);
		if (box.classList.contains('pv-decoration') || box.classList.contains('pv-labelfield')) {
			alignContent(box, item);
		}
		previewItems.set(node.key, box);
		applyPreviewState(box, item);
		itemDragTarget(box, item);
		box.addEventListener('click', (event) => selectPreviewItem(event, node));
		return box;
	}

	function visibleByDefault(item) {
		return (item.visible ?? (item.attached || effective(item, 'Visible') !== 'false')) && item.userVisible !== false;
	}

	function applyPreviewState(box, item) {
		box.classList.toggle('pv-hidden', !visibleByDefault(item));
		box.classList.toggle('pv-disabled', !(item.enabled ?? (item.attached || effective(item, 'Enabled') !== 'false')));
	}

	/** Явные RGB и параметры шрифта, доступные в схематичном превью. */
	const formStyleColors = {
		ToolTipBackColor: '#fff6d5',
		FormBackColor: '#ffffff',
		ReportHeaderBackColor: '#dce6f1',
		ActivityColor: '#00875a',
		ImportantColor: '#ffdf00',
	};

	function previewColor(value) {
		if (value?.variant === 'rgb' && /^#[a-f\d]{6}$/i.test(value.color)) {
			return value.color;
		}
		if (value?.variant === 'style') {
			return own(formStyleColors, value.reference);
		}
		if (value?.variant === 'web' && /^[a-z]+$/i.test(value.reference) && CSS.supports('color', value.reference)) {
			return value.reference;
		}
	}

	function applyPreviewAppearance(box, item, prefix = '') {
		const properties = item.structuredProperties;
		if (!properties) {
			return;
		}
		for (const [property, css] of [['TextColor', 'color'], ['BackColor', 'backgroundColor'], ['BorderColor', 'borderColor']]) {
			const color = previewColor(own(properties, prefix + property));
			if (color && !(box.classList.contains('is-shapeless') && css !== 'color')) {
				box.style[css] = color;
				if (css === 'backgroundColor') {
					box.classList.add('has-form-background');
				}
				// На явном фоне группы цвет темы может сделать прозрачные кнопки нечитаемыми.
				if (css === 'backgroundColor' && !box.style.color && color.startsWith('#') && (box.classList.contains('pv-group') || box.classList.contains('pv-button'))) {
					const [r, g, b] = color.slice(1).match(/../g).map((hex) => {
						const value = parseInt(hex, 16) / 255;
						return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
					});
					box.style.color = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? 'black' : 'white';
				}
			}
		}
		const font = own(properties, prefix + 'Font');
		if (!font) {
			return;
		}
		if (font.faceName) {
			box.style.fontFamily = JSON.stringify(font.faceName);
		}
		if (Number.isFinite(font.height) && font.height > 0) {
			const scale = Number.isFinite(font.scale) && font.scale > 0 ? font.scale / 100 : 1;
			box.style.fontSize = font.height * scale + 'pt';
		}
		if (font.bold !== undefined) {
			box.style.fontWeight = font.bold ? 'bold' : 'normal';
		}
		if (font.italic !== undefined) {
			box.style.fontStyle = font.italic ? 'italic' : 'normal';
		}
		if (font.underline !== undefined || font.strikeout !== undefined) {
			box.style.textDecorationLine = [font.underline && 'underline', font.strikeout && 'line-through'].filter(Boolean).join(' ') || 'none';
		}
	}

	// У отдельной формы нет метаданных владельца. Используем подпись других полей
	// с тем же путём только при отсутствии разночтений, в том числе на других страницах.
	function collectSharedTitles(nodes, titles = new Map()) {
		for (const { item, children } of nodes) {
			const path = item.dataPath;
			const title = item.title?.trim();
			if (path && title && item.type?.endsWith('Field')) {
				titles.set(path, titles.has(path) && titles.get(path) !== title ? '' : title);
			}
			collectSharedTitles(children, titles);
		}
		return titles;
	}

	function fieldLabel(item) {
		if (item.title) {
			return item.title;
		}
		const synonym = own(dataPathTitles, item.dataPath) || sharedTitles.get(item.dataPath);
		if (synonym) {
			return synonym;
		}
		const parts = String(item.dataPath || '').split('.');
		const tail = parts.at(-1);
		// В имени колонки часто повторяется имя таблицы. Сохраняем аббревиатуры.
		const name = parts.length > 1 && /[А-Яа-яЁё]/.test(tail) ? tail : item.name || tail;
		return name.replace(/([а-яё])([А-ЯЁ])(?=[а-яё])/g, (_, end, start) => end + ' ' + start.toLowerCase())
			.replace(/([а-яё])([А-ЯЁ])/g, '$1 $2');
	}

	function creationDocument(item) {
		const field = item.nestedProperties?.Parameter?.[0];
		return field?.kind === 'document' ? field.value : undefined;
	}

	/**
	 * Подпись кнопки: заголовок, иначе синоним команды.
	 * Имя команды записано ссылкой, поэтому ищем и по ней целиком, и по хвосту `Command.<Имя>`.
	 */
	function buttonLabel(item) {
		if (item.title) {
			return item.title;
		}
		const documentName = creationDocument(item);
		if (documentName) { return own(data.documentTitles, documentName) || documentName; }
		const command = item.properties?.CommandName;
		if (command) {
			if (command.endsWith('.StandardCommand.CreateByParameter')) {
				return commandTitles['Form.StandardCommand.Create'] || 'Создать';
			}
			const tail = command.slice(command.indexOf('Command.'));
			const synonym = own(commandTitles, command) || own(commandTitles, tableCommandKey(command)) || own(commandTitles, tail);
			if (synonym) {
				return synonym;
			}
		}
		return item.name;
	}

	const standardPictures = { Find: 'search', Close: 'close', Attach: 'attach', CloneListItem: 'copy', MarkToDelete: 'remove' };

	function previewPicture(item, picture = item.structuredProperties?.Picture) {
		const reference = picture?.reference || '';
		const uri = picture?.variant === 'common' && own(data.pictureUris, reference);
		const fallback = () => icon(own(standardPictures, reference) || (/копиров|copy/i.test(reference) ? 'copy' : 'picture'));
		if (!uri) {
			return fallback();
		}
		const image = element('img', 'pv-picture');
		image.alt = '';
		image.addEventListener('error', () => image.replaceWith(fallback()), { once: true });
		image.src = uri;
		return image;
	}

	function placePicture(box, item) {
		const empty = written(item, 'NonselectedPictureText');
		if (empty && !item.structuredProperties?.Picture?.reference) {
			box.textContent = empty;
			return;
		}
		const image = previewPicture(item);
		const mode = setting(item, 'PictureSize');
		const scale = Number(written(item, 'ImageScale'));
		box.classList.add('pv-image-box');
		if (mode === 'Tile' && image.tagName === 'IMG') {
			box.style.backgroundImage = 'url(' + JSON.stringify(image.src) + ')';
			box.style.backgroundRepeat = 'repeat';
			return;
		}
		if (mode === 'Stretch' || mode === 'Proportionally') {
			image.style.width = image.style.height = '100%';
			image.style.objectFit = mode === 'Stretch' ? 'fill' : 'contain';
		} else if (mode === 'ByFontSize') {
			image.style.width = image.style.height = '1em';
		} else {
			if (image.tagName === 'IMG') {
				image.style.width = image.style.height = 'auto';
			}
			if (scale > 0 && !mode?.endsWith('IgnoreScale')) {
				image.style.zoom = scale / 100;
			}
		}
		box.append(image);
	}

	function previewButton(item, popup = false) {
		const title = buttonLabel(item) || item.name || '';
		const type = written(item, 'Type');
		const link = type === 'Hyperlink' || type === 'CommandBarHyperlink';
		const button = element('button', link ? 'pv-link' : 'pv-button');
		button.type = 'button';
		button.title = title;
		button.setAttribute('aria-label', title);
		if (!link && setting(item, 'Shape') === 'Oval') {
			button.style.borderRadius = '999px';
		}
		if (setting(item, 'Check') === 'true') {
			button.classList.add('is-checked');
		}
		const lines = Number(written(item, 'TitleHeight'));
		if (lines > 1) {
			button.style.whiteSpace = 'normal';
			button.style.minHeight = lines + 'lh';
		}
		const shape = written(item, 'ShapeRepresentation');
		if (!link && (shape === 'None' || shape === 'WhenActive')) {
			button.classList.add(shape === 'None' ? 'is-shapeless' : 'is-hover-shape');
		}
		const appearance = buttonAppearance(item);
		const command = written(item, 'CommandName');
		const auto = standardButton(command);
		const mode = appearance.mode === 'Auto' ? auto?.representation || 'Auto' : appearance.mode;
		const picture = appearance.picture;
		// В отдельной форме режим команды может отсутствовать в модели.
		const onlyPicture = mode === 'Picture' || (mode === 'Auto' && picture && !item.title);
		if (onlyPicture) {
			button.classList.add('is-picture');
		} else {
			button.textContent = title;
		}
		if (!picture && (mode === 'Picture' || mode === 'PictureAndText')) {
			button.textContent = title;
			previewCommandIcon(button, command, own(data.buttonPictures, item.id), mode === 'PictureAndText');
		} else if (onlyPicture || (picture && mode !== 'Text')) {
			const image = previewPicture(item, picture);
			if (written(item, 'Type') === 'CommandBarHyperlink') {
				if (onlyPicture) {
					image.addEventListener('load', () => {
						if (image.naturalWidth === 1 && image.naturalHeight === 1) {
							button.hidden = true;
						}
					});
				}
			}
			if (written(item, 'PictureLocation') === 'Right') {
				button.append(image);
			} else {
				button.prepend(image);
			}
		}
		if (popup || auto?.submenu) {
			button.append(' ▾');
		}
		return button;
	}

	/**
	 * Ключ подписи стандартной команды таблицы.
	 *
	 * Записана она через сам элемент - `Form.Item.<Таблица>.StandardCommand.<Имя>`, - а подпись у
	 * такой команды одна на все таблицы, поэтому имя таблицы из ключа выпадает. Команда, записанная
	 * иначе, ключа не получает.
	 */
	function tableCommandKey(command) {
		const at = String(command).indexOf('.StandardCommand.');
		if (at < 0 || !String(command).startsWith('Form.Item.')) {
			return '';
		}
		return 'Form.Item' + String(command).slice(at);
	}

	function collectTableCommands(nodes) {
		for (const node of nodes) {
			const command = String((node.item.properties && node.item.properties.CommandName) || '');
			const at = command.indexOf('.StandardCommand.');
			if (at >= 0 && command.startsWith('Form.Item.')) {
				const table = command.slice('Form.Item.'.length, at);
				if (!tablePlacedCommands.has(table)) {
					tablePlacedCommands.set(table, new Set());
				}
				tablePlacedCommands.get(table).add(command.slice(at + '.StandardCommand.'.length));
			}
			collectTableCommands(node.children || []);
		}
	}

	/**
	 * Панели и группы кнопок с записанным источником команд: чей набор в них ложится.
	 *
	 * Источник `Form` берёт набор самой формы, `Item.<Таблица>` - набор этой таблицы. Панель формы
	 * своим автозаполнением занята тем же набором, и когда она его уже показывает, источник его не
	 * повторяет: платформа кладёт набор один раз. Прочие источники, вроде общих команд конфигурации,
	 * остаются без набора: он не снят.
	 *
	 * @param formBarFilled Панель самой формы уже наполняется платформой.
	 */
	function collectCommandSources(nodes, formBarFilled) {
		const tables = (list) => {
			for (const node of list) {
				if (node.item.type === 'Table' && node.item.name) {
					tablesByName.set(node.item.name, node);
					commandTables.set(node.item.name, node.item);
				}
				tables(visibleNodes(node.children));
			}
		};
		tables(nodes);
		const walk = (list) => {
			for (const node of list) {
				const source = String(written(node.item, 'CommandSource') || '');
				if (source === 'Form' && !formBarFilled) {
					formSourceBars.add(node.item);
				} else if (source.indexOf('Item.') === 0) {
					const table = source.slice('Item.'.length);
					const kind = tableKind(tablesByName.get(table));
					if (kind) {
						tableBarKinds.set(node.item, kind);
						tableBarNames.set(node.item, table);
					}
				}
				walk(visibleNodes(node.children));
			}
		};
		walk(nodes);
	}

	// Текст рядом с переключателем и флажком платформа берёт из списка выбора, а не из заголовка.
	function choiceLabel(item) {
		return item.choicePresentation || item.title || fieldLabel(item);
	}

	/**
	 * Кнопка выбора, которую платформа даёт полю по типу реквизита формы.
	 *
	 * У даты это календарь, у перечисления список, у ссылки на справочник ещё и открытие.
	 */
	function autoChoiceKind(dataPath) {
		const types = dataTypes.get(dataPath);
		if (!types || types.length === 0) {
			return '';
		}
		if (types.some((type) => type.indexOf('xs:date') === 0)) {
			return 'calendar';
		}
		if (types.some((type) => type.indexOf('EnumRef.') >= 0)) {
			return 'list';
		}
		if (types.length === 1 && types[0].startsWith('cfg:CatalogRef.')) {
			return 'catalog';
		}
		if (types.some((type) => type.indexOf('Ref.') > 0)) {
			return 'choice';
		}
		return '';
	}

	/** Виды кнопок, которые платформа нарисует справа от поля. */
	function fieldButtons(item) {
		const auto = autoChoiceKind(item.dataPath);
		const kinds = [];
		const add = (kind) => {
			if (kind && kinds.indexOf(kind) < 0) {
				kinds.push(kind);
			}
		};
		for (const pair of FIELD_BUTTONS) {
			if (pair[0] === 'ChoiceButton' && setting(item, 'ChoiceButtonRepresentation') === 'ShowInDropList') {
				continue;
			}
			const value = effective(item, pair[0], written(item, pair[0]));
			const automatic = value === 'auto' || (value === undefined && item.type === 'InputField');
			if (value === 'true') {
				add(pair[1] === 'choice' && auto === 'calendar' ? 'calendar' : pair[1]);
			} else if (automatic && auto === 'catalog') {
				if (pair[0] === 'DropListButton' || pair[0] === 'OpenButton') {
					add(pair[1]);
				}
			} else if (automatic && pair[0] === 'ChoiceButton') {
				add(auto);
			}
		}
		return kinds;
	}

	function fieldButton(kind) {
		const box = element('span', 'pv-field-button');
		box.title = FIELD_BUTTON_TITLES[kind] || '';
		if (kind === 'calendar') {
			box.append(icon('calendar'));
		} else {
			box.textContent = FIELD_BUTTON_GLYPHS[kind] || '';
		}
		return box;
	}

	function isMultiline(item) {
		return item.type === 'InputField' && written(item, 'MultiLine') === 'true';
	}

	function titleSide(item) {
		const location = item.titleLocation || written(item, 'TitleLocation');
		if ((isMultiline(item) || item.type === 'SpreadSheetDocumentField') && (!location || location === 'Auto')) {
			return 'top';
		}
		return TITLE_SIDES[effective(item, 'TitleLocation', location)] || 'left';
	}

	/**
	 * Заголовок поля; отдаёт признак того, что заголовок есть.
	 *
	 * Стороны платформа отрабатывает все: слева и сверху заголовок идёт перед полем, справа и снизу
	 * после него. Двоеточие она ставит только там, где заголовок стоит перед полем.
	 *
	 * Строку с заголовком слева отмечаем: такие подписи платформа выстраивает в общую колонку,
	 * а заголовок сверху, справа или снизу стоит по-своему и в колонку не идёт.
	 */
	function appendFieldLabel(row, item, control, text = fieldLabel(item)) {
		const side = titleSide(item);
		if (side === 'none') {
			return false;
		}
		const label = element('span', 'pv-label' + (side === 'right' || side === 'bottom' ? ' is-bare' : ''),
			text);
		if (item.type === 'LabelField') {
			applyPreviewAppearance(label, item);
		}
		applyPreviewAppearance(label, item, 'Title');
		if (Number(written(item, 'TitleHeight')) > 0) {
			label.style.minHeight = written(item, 'TitleHeight') + 'lh';
			label.style.whiteSpace = 'normal';
		}
		row.classList.add('is-title-' + side);
		const location = item.titleLocation || written(item, 'TitleLocation');
		if (!location || location === 'Auto') {
			row.classList.add('is-auto-title');
		}
		if ((side === 'right' || side === 'bottom') && control) {
			row.append(control);
			row.append(label);
			return true;
		}
		row.append(label);
		if (control) {
			row.append(control);
		}
		return true;
	}

	function previewCalendar(input, item) {
		const across = Math.max(1, Math.min(12, Number(setting(item, 'WidthInMonths')) || 1));
		const down = Math.max(1, Math.min(12, Number(setting(item, 'HeightInMonths')) || 1));
		input.classList.add('pv-calendar');
		input.style.gridTemplateColumns = 'repeat(' + across + ', minmax(13em, 1fr))';
		const today = new Date();
		const format = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric' });
		for (let index = 0; index < across * down; index += 1) {
			const date = new Date(today.getFullYear(), today.getMonth() + index, 1);
			const month = element('div', 'pv-month');
			month.append(element('strong', '', format.format(date)));
			for (const day of ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']) {
				month.append(element('span', '', day));
			}
			const count = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
			for (let day = 1; day <= count; day += 1) {
				const cell = element('span', '', String(day));
				if (day === 1) {
					cell.style.gridColumnStart = String(date.getDay() || 7);
				}
				month.append(cell);
			}
			input.append(month);
		}
		if (setting(item, 'ShowMonthsPanel') === 'true') {
			input.append(element('div', 'pv-months-panel', Array.from({ length: 12 }, (_, i) =>
				new Date(today.getFullYear(), i, 1).toLocaleString('ru', { month: 'short' })).join(' ')));
		}
	}

	function previewSheet(input, item) {
		input.classList.add('pv-sheet');
		input.classList.toggle('has-grid', setting(item, 'ShowGrid') === 'true');
		input.classList.toggle('is-large', setting(item, 'ViewScalingMode') === 'Large');
		const sheet = own(content.sheetPreviews, item.dataPath);
		const headers = setting(item, 'ShowHeaders') === 'true';
		const names = setting(item, 'ShowRowAndColumnNames') !== 'false';
		if (sheet) {
			const paper = element('div', 'pv-sheet-paper');
			paper.innerHTML = sheet;
			for (const part of paper.querySelectorAll('[data-sheet-style]')) {
				part.style.cssText = part.dataset.sheetStyle;
				part.removeAttribute('data-sheet-style');
			}
			if (headers) {
				for (const table of paper.querySelectorAll('table')) {
					const columns = table.querySelector('colgroup');
					const gutter = element('col');
					gutter.style.width = '36px';
					columns.prepend(gutter);
					table.style.width = (parseFloat(table.style.width) + 36) + 'px';
					if (table === paper.firstElementChild) {
						const head = table.createTHead().insertRow();
						for (let i = 0; i < columns.children.length; i++) {
							head.append(element('th', '', names && i ? String(i) : ''));
						}
					}
					for (const row of table.tBodies[0].rows) {
						row.prepend(element('th', '', names ? String(Number(row.dataset.row) + 1) : ''));
					}
				}
			}
			input.append(paper);
			return;
		}
		if (headers) {
			input.classList.add('has-headers');
			const top = element('div', 'pv-sheet-top');
			const side = element('div', 'pv-sheet-side');
			for (let index = 1; index <= 40; index += 1) {
				top.append(element('span', '', names ? String(index) : ''));
				side.append(element('span', '', names ? String(index) : ''));
			}
			input.append(top, side);
		}
	}
	// Явная настройка поля имеет приоритет над проверкой заполнения источника.
	function markIncomplete(target, item) {
		const mode = effective(item, 'AutoMarkIncomplete', written(item, 'AutoMarkIncomplete'));
		const [owner, attribute] = String(item.dataPath || '').split('.');
		const description = attribute === 'Description' && content.attributes?.some(entry =>
			entry.name === owner && entry.type?.types?.some(type => type.startsWith('cfg:CatalogObject.')));
		if (mode === 'false' || (mode !== 'true' && !description && !content.requiredPaths?.includes(item.dataPath))) {
			return;
		}
		const mark = element('span', 'pv-incomplete');
		mark.setAttribute('role', 'img');
		mark.setAttribute('aria-label', 'Отметка незаполненного поля');
		target.append(mark);
	}

	function previewField(node) {
		const row = element('div', 'pv-field');
		const control = element('div', 'pv-control');
		const item = node.item;
		if (item.type === 'InputField') {
			if (setting(item, 'AutoMaxWidth') !== 'false' && !item.width) {
				row.classList.add('is-auto-max-width');
			}
			if (item.horizontalStretch !== 'true' && autoChoiceKind(item.dataPath) === 'calendar' && !item.width) {
				row.classList.add('is-date-width');
				if (item.dataPath?.endsWith('.Date') && dataTypes.get(item.dataPath.slice(0, -5))
					?.some((type) => type.startsWith('cfg:DocumentObject.'))) {
					row.classList.add('is-document-date');
				}
			}
		}
		const input = element('div', 'pv-input', '');
		alignContent(input, item);
		if (item.readOnly === true || setting(item, 'ReadOnly') === 'true') {
			input.classList.add('is-readonly');
		}
		if (item.type === 'InputField' && written(item, 'InputHint')) {
			input.append(element('span', 'pv-hint', written(item, 'InputHint')));
		}
		if (item.type === 'PictureField') {
			placePicture(input, item);
		}
		if (item.type === 'CalendarField') {
			previewCalendar(input, item);
		}
		if (item.type === 'SpreadSheetDocumentField') {
			row.classList.add('is-sheet');
			previewSheet(input, item);
		}
		if (item.type === 'ProgressBarField' || item.type === 'TrackBarField') {
			input.classList.add(item.type === 'ProgressBarField' ? 'pv-progress' : 'pv-track');
			input.classList.toggle('is-upright', setting(item, 'Orientation') === 'Vertical');
			if (item.type === 'ProgressBarField' && setting(item, 'ShowPercent') === 'true') {
				input.textContent = '0%';
			}
		}
		if (isMultiline(node.item)) {
			row.classList.add('is-multiline');
			if (stretchValue(item) === 'auto' && item.width) {
				row.classList.add('is-auto-width');
			}
			input.style.whiteSpace = setting(item, 'Wrap') === 'false' ? 'pre' : 'pre-wrap';
			input.style.overflow = 'auto';
			if (Number(node.item.height) > 0) {
				input.style.minHeight = Number(node.item.height) + 'lh';
			}
		}
		applyPreviewAppearance(input, node.item);
		control.append(input);
		for (const kind of fieldButtons(node.item)) {
			const button = fieldButton(kind);
			if (kind === 'choice' && item.structuredProperties?.ChoiceButtonPicture) {
				button.replaceChildren(previewPicture(item, item.structuredProperties.ChoiceButtonPicture));
			}
			control.append(button);
		}
		if (node.item.type === 'InputField') { markIncomplete(input, node.item); }
		const width = fieldWidth(node.item);
		if (node.item.horizontalStretch === 'true') {
			if (width) {
				control.style.setProperty('--pv-field-width', widthPx(width));
			}
		} else if (width && !canStretch(node)) {
			control.style.flex = 'none';
			control.style.width = widthPx(width);
		} else if (isMultiline(node.item) && width) {
			row.style.setProperty('--pv-multiline-width', widthPx(width));
		}
		if (!appendFieldLabel(row, node.item, control)) {
			row.append(control);
		}
		return row;
	}

	/**
	 * Поле надписи платформа рисует текстом, а не полем ввода.
	 *
	 * Значение подставляется при работе формы, поэтому в превью от надписи остаётся только
	 * заголовок; надпись без заголовка места не занимает.
	 */
	function previewLabelField(node) {
		const row = element('div', 'pv-field pv-labelfield');
		row.classList.toggle('is-hyperlink', setting(node.item, 'Hiperlink') === 'true' || setting(node.item, 'Hyperlink') === 'true');
		if (!appendFieldLabel(row, node.item)) {
			row.classList.add('is-empty');
		}
		return row;
	}

	/** Значение свойства с учётом умолчаний платформы. */
	function setting(item, name) {
		return effective(item, name, written(item, name));
	}

	// Для отдельной формы подтверждаем табличную часть путями её колонок.
	function tableKind(node) {
		const path = node?.item.dataPath;
		if (!path) {
			return undefined;
		}
		if (own(tableKinds, path)) {
			return own(tableKinds, path);
		}
		if (isDynamicListPath(path)) {
			return 'DynamicList';
		}
		const [owner, section, extra] = path.split('.');
		const attribute = content.attributes?.find((entry) => entry.name === owner);
		const belongs = (child) => child.item.dataPath?.startsWith(path + '.')
				|| (child.item.type === 'ColumnGroup' && child.children.some(belongs));
		if (section && !extra && attribute?.type?.types?.some((type) => /^cfg:\w+Object\./.test(type))
				&& node.children.some(belongs)) {
			return 'ObjectTablePart';
		}
	}

	function previewAddition(node) {
		const item = node.item;
		const box = element('div', 'pv-addition');
		const table = tablesByName.get(item.additionSource);
		if (item.type === 'ViewStatusAddition') {
			box.classList.add('pv-status');
			const align = setting(item, 'HorizontalLocation');
			box.style.justifyContent = align === 'Right' ? 'flex-end' : align === 'Center' ? 'center' : 'flex-start';
			// В конструкторе нет фактических отборов. Показываем образцы по доступным полям.
			const fields = table ? visibleNodes(table.children).filter((child) => !isBar(child.item.type) && child.item.dataPath) : [];
			box.title = 'Пример отображения отбора';
			for (const [index, field] of fields.entries()) {
				const tag = element('span', 'pv-status-tag');
				const label = element('span', '', columnTitle(field.item) || fieldLabel(field.item));
				applyPreviewAppearance(label, item, 'Title');
				const clear = element('span', 'pv-status-clear', '×');
				const color = previewColor(item.structuredProperties?.ButtonColor);
				if (color) {
					clear.style.backgroundColor = color;
				}
				tag.append(label, element('span', '', ': Значение' + (index + 1)), clear);
				box.append(tag);
			}
			if (!fields.length) {
				box.append(element('span', 'pv-addition-text', item.title || typeLabel(item.type)));
			}
		} else if (item.type === 'SearchStringAddition') {
			box.classList.add('pv-search');
			box.append(element('span', 'pv-addition-text', item.title || 'Поиск (Ctrl+F)'), element('span', 'pv-search-clear', '×'));
		} else {
			box.classList.add('pv-search-control');
			box.append(icon('search'), element('span', '', '▾'));
		}
		for (const [property, css] of [['MinWidth', 'minWidth'], ['MaxWidth', 'maxWidth']]) {
			const value = Number(written(item, property));
			if (value > 0 && (property !== 'MaxWidth' || written(item, 'AutoMaxWidth') !== 'true')) {
				box.style[css] = widthPx(value);
			}
		}
		if (item.horizontalStretch === 'true' && !item.width) {
			box.classList.add('is-wide');
		}
		return box;
	}

	/** Как платформа выделяет группу: рамкой с заголовком, фоном, линией или отступом. */
	function groupDecoration(representation) {
		if (representation === 'GroupBox') {
			return ' is-framed';
		}
		if (representation === 'StrongSeparation' || representation === 'NormalSeparation'
				|| representation === 'WeakSeparation') {
			return ' is-separated';
		}
		if (representation === 'Line') {
			return ' is-lined';
		}
		if (representation === 'Margin') {
			return ' is-margined';
		}
		return '';
	}

	/**
	 * Как платформа укладывает группу по свойству `Group`.
	 *
	 * Значения расходятся тем, что происходит, когда элементы в строку не влезают:
	 * «всегда горизонтальная» держит строку и раздвигает форму, «горизонтальная» переносит лишнее
	 * на следующую строку, а «по возможности горизонтальная» бросает строку целиком и становится
	 * вертикальной. Влезают элементы или нет, видно только по месту, поэтому такую группу помечаем,
	 * а разбирается с ней `foldTightGroups` после укладки.
	 */
	function groupLayout(group) {
		const value = String(group || '').trim();
		group = value.charAt(0).toUpperCase() + value.slice(1);
		if (group === 'AlwaysHorizontal') {
			return 'is-horizontal is-nowrap';
		}
		if (group === 'Horizontal') {
			return 'is-horizontal';
		}
		if (group === 'HorizontalIfPossible') {
			return 'is-horizontal is-nowrap is-if-possible';
		}
		return 'is-vertical';
	}

	/**
	 * Выравнивание дочерних элементов группы по свойству `ChildrenAlign`.
	 *
	 * Со значением «нет» платформа общую колонку подписей не заводит: поле идёт сразу за своей
	 * подписью. Значения, начинающиеся с `ItemsRight`, прижимают сами поля к правому краю группы.
	 */
	function childrenAlign(item) {
		return alignClass(effective(item, 'ChildrenAlign', written(item, 'ChildrenAlign')));
	}

	function alignClass(value) {
		if (value === 'None') {
			return ' is-align-none';
		}
		return /ItemsRight|DataRight/.test(value) ? ' is-items-right' : '';
	}

	/**
	 * Сторона, к которой платформа прижимает заголовок в общей колонке.
	 *
	 * Имя значения называет обе стороны сразу: `ItemsLeftTitlesLeft` это «элементы слева, заголовки
	 * слева», то есть заголовок встаёт по левому краю колонки. К правому краю его прижимают только
	 * значения с «заголовки справа»; со значением «авто» платформа ставит заголовки слева.
	 */
	function markTitlesSide(box, value) {
		if (String(value || '').includes('TitlesRight')) {
			box.dataset.titles = 'right';
		}
	}

	const groupSpacing = { None: 0, Half: 5, Single: 10, OneAndHalf: 15, Double: 20 };

	function applyGroupLayout(box, value) {
		const x = own(horizontalPositions, value('HorizontalAlign'));
		const y = own(verticalPositions, value('VerticalAlign'));
		if (x) {
			box.style.setProperty('--pv-group-x', x);
			box.classList.add('has-x');
		}
		if (y) {
			box.style.setProperty('--pv-group-y', y);
			box.classList.add('has-y');
		}
		for (const [property, axis] of [['HorizontalSpacing', 'columnGap'], ['VerticalSpacing', 'rowGap']]) {
			const gap = own(groupSpacing, value(property));
			if (gap !== undefined) {
				box.style[axis] = gap + 'px';
			}
		}
		const ratio = own({ Equal: 1, LeftWide: 2, LeftWidest: 3, LeftNarrow: 0.5, LeftNarrowest: 1 / 3 }, value('ChildItemsWidth'));
		if (ratio) {
			box.style.setProperty('--pv-first-weight', ratio);
			box.classList.add('has-proportions');
		}
	}

	// Пустые служебные группы не занимают места в строке. Передаём растяжение
	// через неоформленные обёртки, только если они не делят ширину с соседями.
	function inheritGroupStretch(group, children, boxes, transparent) {
		const occupied = boxes.filter((box) => !box.classList.contains('is-empty-group'));
		if (occupied.length !== 1) {
			return;
		}
		const child = occupied[0];
		const item = children[boxes.indexOf(child)].item;
		const fill = child.dataset.stretchContent && !child.dataset.groupX && !group.classList.contains('has-x');
		if (fill && item.width) {
			child.classList.add('is-fill-slot');
		}
		if (transparent && (item.horizontalStretch === 'true' || fill)) {
			group.dataset.stretchContent = 'true';
		}
	}

	function previewGroup(node) {
		// Палитра берёт текущее значение из properties. Поле group бывает заполнено старым значением.
		const group = effective(node.item, 'Group', written(node.item, 'Group') || node.item.group);
		const layout = groupLayout(group || (node.item.type === 'UsualGroup' ? 'HorizontalIfPossible' : 'Vertical'));
		const horizontal = layout.indexOf('is-horizontal') === 0;
		const representation = effective(node.item, 'Representation', node.item.representation);
		const decoration = groupDecoration(representation);
		const box = element('div', 'pv-group ' + layout + decoration + childrenAlign(node.item));
		applyGroupLayout(box, (name) => setting(node.item, name));
		markTitlesSide(box, effective(node.item, 'ChildrenAlign', written(node.item, 'ChildrenAlign')));
		if (effective(node.item, 'ThroughAlign', written(node.item, 'ThroughAlign')) === 'Use') {
			box.dataset.through = 'use';
		}
		const children = visibleNodes(node.children);
		const boxes = children.map((child) => previewNode(child));
		if (node.item.type === 'UsualGroup' && boxes.every((child) => child.classList.contains('is-empty-group'))) {
			box.classList.add('is-empty-group');
		}
		inheritGroupStretch(box, children, boxes, node.item.type === 'UsualGroup' && representation === 'None');
		if (horizontal) {
			stretchRow(children, boxes);
		} else {
			stretchColumn(children, boxes);
		}
		for (const child of boxes) {
			box.append(child);
		}
		const showTitle = effective(node.item, 'ShowTitle', node.item.showTitle || written(node.item, 'ShowTitle'));
		const collapsible = setting(node.item, 'Behavior') === 'Collapsible';
		const collapsed = collapsible && setting(node.item, 'Collapsed') === 'true';
		if (node.item.type !== 'UsualGroup' || (!collapsible && (!node.item.title || showTitle === 'false'))) {
			return box;
		}
		const framed = element('div', 'pv-groupbox');
		if (box.classList.contains('is-empty-group')) {
			framed.classList.add('is-empty-group');
		}
		if (effective(node.item, 'United', written(node.item, 'United')) === 'false') {
			framed.dataset.titleLeft = 'true';
		}
		const caption = collapsed && written(node.item, 'CollapsedRepresentationTitle');
		const title = element('div', 'pv-group-title', caption || node.item.title || node.item.name);
		if (collapsible) {
			title.prepend(collapsed ? '▸ ' : '▾ ');
			title.classList.toggle('is-hyperlink', setting(node.item, 'ControlRepresentation') !== 'Picture');
			framed.classList.toggle('is-collapsed', collapsed);
			if (collapsed) {
				applyPreviewAppearance(title, node.item, 'HiddenStateTitle');
			}
		}
		if (setting(node.item, 'ShowLeftMargin') === 'false') {
			framed.classList.add('no-left-margin');
		}
		applyPreviewAppearance(title, node.item, 'Title');
		framed.append(title);
		framed.append(box);
		placeGroupTitle(framed);
		return framed;
	}

	/**
	 * Сторона заголовка группы с рамкой.
	 *
	 * Слева в ту же строку платформа ставит его только у группы со снятым объединением, содержимое
	 * которой лежит в одну строку. В остальных случаях заголовок стоит сверху, а слева от содержимого
	 * идёт вертикальная линия. Уложилось содержимое в строку или свернулось в столбик, видно только
	 * по месту, поэтому сторону пересчитывает `foldTightGroups` после укладки.
	 */
	function placeGroupTitle(framed) {
		const content = framed.lastElementChild;
		const left = framed.dataset.titleLeft === 'true' && content.classList.contains('is-horizontal');
		framed.classList.toggle('is-title-left', left);
		framed.classList.toggle('is-title-top', !left);
	}

	/**
	 * Все доступные страницы занимают одну ячейку сетки. Ширину задаёт
	 * самая широкая страница, высоту содержимого определяет открытая.
	 *
	 * При PagesRepresentation=None закладок нет, выбор страницы остаётся доступен из дерева.
	 */
	function previewPages(node) {
		const representation = effective(node.item, 'PagesRepresentation', written(node.item, 'PagesRepresentation'));
		const children = visibleNodes(node.children);
		const pages = children.filter((child) => child.item.type === 'Page');
		if (pages.length === 0) {
			return previewGroup(node);
		}
		const box = element('div', 'pv-pages is-' + tabsSide(representation));
		if (pages.some((page) => visibleNodes(page.children).some(canStretch))) {
			box.classList.add('has-flexible-page');
		}
		const strip = element('div', 'pv-tabs');
		const body = element('div', 'pv-pages-body');
		const panels = element('div', 'pv-page-stack');
		const entries = [];
		previewPagesByGroup.set(node.key, entries);
		for (const page of pages) {
			const caption = fieldLabel(page.item);
			const show = effective(page.item, 'ShowTitle', page.item.showTitle || written(page.item, 'ShowTitle'));
			const tab = element('button', 'pv-tab', show === 'false' ? '' : caption);
			tab.title = written(page.item, 'ToolTip') || caption;
			tab.setAttribute('aria-label', caption);
			if (page.item.structuredProperties?.Picture?.reference) {
				tab.prepend(previewPicture(page.item));
			}
			itemDragTarget(tab, page.item);
			applyPreviewAppearance(tab, page.item, 'Title');
			applyPreviewState(tab, page.item);
			tab.type = 'button';
			tab.addEventListener('click', (event) => {
				state.activePage.set(node.key, page.key);
				selectPreviewItem(event, page);
			});
			strip.append(tab);
			const panel = previewNode(page);
			if (setting(page.item, 'ScrollOnCompress') === 'true') {
				panel.style.overflow = 'auto';
				panel.style.minWidth = '0';
			}
			entries.push({ key: page.key, tab, panel });
			panels.append(panel);
		}
		if (representation !== 'None') {
			box.append(strip);
		} else {
			box.classList.add('is-tabless');
		}
		panels.classList.toggle('is-stretched-down', pages.some(canStretchDown));
		for (const child of children) {
			if (child === pages[0]) {
				body.append(panels);
			} else if (child.item.type !== 'Page') {
				const box = previewNode(child);
				box.classList.toggle('is-stretched-down', canStretchDown(child));
				body.append(box);
			}
		}
		box.append(body);
		return box;
	}

	/** Сторона, с которой платформа рисует закладки страниц. */
	function tabsSide(representation) {
		if (representation === 'TabsOnBottom') {
			return 'bottom';
		}
		if (representation === 'TabsOnLeftHorizontal') {
			return 'left';
		}
		if (representation === 'TabsOnRightHorizontal') {
			return 'right';
		}
		return 'top';
	}


	// У кнопки с размещением «Авто» вид зависит от источника команды, даже при
	// переносе на чужую панель. У кнопки документа и списка один ключ Post.
	const additionalCommands = new Set([
		'Reread', 'SetDeletionMark', 'Delete', 'Change', 'ShowInList', 'UndoPosting', 'ChangeHistory',
		'Refresh', 'CancelSearch', 'FindByCurrentValue', 'Find', 'OutputList', 'ListSettings', 'SetDateInterval',
		'SaveDynamicListSettings', 'LoadDynamicListSettings', 'DynamicListStandardSettings', 'ShowMultipleSelection',
		'GetURL', 'CustomizeForm', 'LevelDown', 'LevelUp', 'MoveItem', 'HierarchicalList', 'List', 'Tree',
		'CopyToClipboard', 'SearchEverywhere', 'ShowRowRearrangement', 'SortListAsc', 'SortListDesc', 'SelectAll',
		'NewWindow', 'SaveReportSettings', 'LoadReportSettings', 'StandardSettings', 'ChangeSettingsStructure',
		'CompactViewMode', 'ClearChartAppearance', 'ChangeVariant', 'SaveVariant', 'LoadVariant',
		'SaveValues', 'RestoreValues', 'OpenFromMainServer', 'OpenFromStandaloneServer',
	]);

	function standardButton(key) {
		const match = /^Form\.(?:Item\.([^.]+)\.)?StandardCommand\.(\w+)$/.exec(key);
		if (!match) { return; }
		const [, table, command] = match;
		const source = commandTables.get(table);
		if (table && !source) { return; }
		const list = source ? tableKinds[source.dataPath] === 'DynamicList'
			: content.attributes?.some(attribute => attribute.main && attribute.type?.types?.includes('cfg:DynamicList'));
		if (command === 'Create' && list && own(data.standard, key + 'ByParameter')) {
			return { representation: 'PictureAndText', submenu: true };
		}
		if (command === 'Copy') {
			return list ? { representation: 'Picture' } : { more: true };
		}
		if (command === 'Help' || command === 'MoveUp' || command === 'MoveDown') {
			return { representation: 'Picture' };
		}
		return { more: additionalCommands.has(command) || (list && command === 'Post') || (table && command === 'EndEdit') };
	}

	/** Пункты «Еще» выбирают записанные кнопки в дереве, как и кнопки на самой панели. */
	function previewCommandBar(node) {
		const box = element('div', 'pv-commandbar' + commandBarAlign(node.item));
		if (node.item.horizontalStretch === 'false' || written(node.item, 'HorizontalStretch') === 'false') {
			box.classList.add('is-content-width');
		}
		const right = [];
		const children = visibleNodes(node.children);
		// Набранные платформой команды стоят перед записанными кнопками, кроме помеченных стороной.
		const filled = autoFilled(node.item) ? standardCommandButtons(node.item) : null;
		if (filled) {
			for (const button of filled.before) {
				box.append(button);
			}
			right.push(...filled.right);
			if (filled.before.length + filled.after.length + filled.right.length === 0
					&& !children.length && !knowsStandardCommands(node.item)) {
				box.append(standardCommandsNote());
			}
		}
		const leading = [];
		const inSubmenu = [];
		let needsMenu = false;
		for (const child of children) {
			const location = effective(child.item, 'LocationInCommandBar', written(child.item, 'LocationInCommandBar'));
			if (node.item.type !== 'ButtonGroup') {
				const auto = (!location || location === 'Auto') && standardButton(child.item.properties?.CommandName);
				const menuOnly = setting(child.item, 'OnlyInAllActions') === 'true' || location === 'InAdditionalSubmenu' || auto?.more;
				if (menuOnly || location === 'InCommandBarAndInAdditionalSubmenu') { needsMenu = true; }
				if (auto || menuOnly || location === 'InCommandBarAndInAdditionalSubmenu') { inSubmenu.push(child); }
				if (menuOnly) { continue; }
			}
			const area = written(child.item, 'PlacementArea');
			if (area === 'mainCmdsLeft') {
				leading.push(previewNode(child));
				continue;
			}
			if (area === 'mainCmdsRight' || atRightOfCommandBar(child.item)) {
				right.push(previewNode(child));
				continue;
			}
			box.append(previewNode(child));
		}
		if (leading.length) {
			box.prepend(...leading);
		}
		for (const button of filled ? filled.after : []) {
			box.append(button);
		}
		// Строка поиска таблицы стоит в панели, у правого края: своей строкой платформа её не рисует.
		const additions = barAdditions.get(node.item) || [];
		if (additions.length) {
			const tail = element('div', 'pv-commandbar-additions');
			for (const addition of additions) {
				tail.append(previewNode(addition));
			}
			box.append(tail);
		}
		if (hasMoreMenu(node.item, needsMenu, node.children)) {
			const more = element(inSubmenu.length ? 'button' : 'span', 'pv-commandbar-more', 'Еще ▾');
			if (inSubmenu.length) {
				more.type = 'button';
				more.setAttribute('aria-haspopup', 'menu');
				more.classList.toggle('pv-selected', inSubmenu.some(child => state.selected === child.key));
				more.addEventListener('click', event => {
					event.stopPropagation();
					showMenu(event, inSubmenu.map(child => [
						buttonLabel(child.item), () => selectPreviewItem(event, child), undefined, child.item,
					]), more);
				});
			}
			box.append(more);
		}
		if (right.length) {
			const tail = element('div', 'pv-commandbar-right');
			for (const button of right) {
				tail.append(button);
			}
			box.append(tail);
		}
		// Панель без кнопок платформа не рисует: наполнять её нечем, и места она не занимает.
		if (box.childElementCount === 0) {
			box.classList.add('is-empty');
		}
		return box;
	}

	function documentListButtons() {
		const create = element('button', 'pv-button is-standard', 'Создать');
		const copy = element('button', 'pv-button is-standard is-picture pv-create-copy');
		copy.append(icon('page'));
		const history = element('button', 'pv-button is-standard is-picture pv-movements');
		history.append(element('span', '', 'Дт'), element('span', '', 'Кт'));
		for (const [button, label] of [[copy, 'Создать из копии'], [history, 'История движения документов']]) {
			button.title = label;
			button.setAttribute('aria-label', label);
		}
		return [create, copy, history];
	}

	/**
	 * Кнопки, которыми платформа наполняет панель самой формы.
	 *
	 * Набор приходит из md-sparrow по виду главного реквизита формы, а у панели таблицы - по виду
	 * её данных; из него уже вычтены команды, которые форма положила своими кнопками. Группа кнопок
	 * берёт набор того источника команд, который у неё записан.
	 *
	 * Команды панели таблицы записаны через сам элемент и подписаны своим словарём, поэтому имя
	 * команды приводится к ключу той панели, в которую кнопка встаёт.
	 *
	 * Кнопки расходятся на три части: перед записанными кнопками панели, после них и у правого
	 * края. Сторону задаёт сам набор, а правый край - список стандартных команд правой части.
	 */
	function standardCommandButtons(item) {
		const before = [];
		const after = [];
		const right = [];
		const prefix = ownsFormSet(item) ? 'Form.StandardCommand.' : 'Form.Item.StandardCommand.';
		const main = content.attributes?.find((attribute) => attribute.main);
		let documentList = ownsFormSet(item) && main?.type?.types?.includes('cfg:DynamicList')
				&& (main.mainTable || main.dynamicList?.mainTable)?.startsWith('Document.');
		for (const button of standardCommandSet(item)) {
			const name = button.command ? prefix + button.command : '';
			const label = button.label || commandTitles[name] || button.command || '';
			if (documentList && !label && button.representation === 'Picture' && !button.submenu) {
				before.push(...documentListButtons());
				documentList = false;
				continue;
			}
			// Значка у команды нет, и назвать её нечем: на месте подписи встаёт нейтральная точка.
			const box = label
					? element('button', 'pv-button is-standard', button.submenu ? label + ' ▾' : label)
					: element('button', 'pv-button is-standard is-picture', '•');
			box.title = label
					? 'Кнопку ставит платформа: в файле формы её нет'
					: 'Кнопку со значком ставит платформа: команду по ней не назвать';
			if (button.representation === 'Picture' && ['MoveUp', 'MoveDown'].includes(button.command)) {
				box.classList.add('is-picture', 'pv-move');
				box.textContent = button.command === 'MoveUp' ? '⬆' : '⬇';
				box.title = label;
				box.setAttribute('aria-label', label);
			} else if (name && (button.representation === 'Picture' || button.representation === 'PictureAndText')) {
				previewCommandIcon(box, name, button.picture, button.representation === 'PictureAndText');
			}
			if (button.defaultButton) {
				box.classList.add('is-default');
			}
			if (name && commandsAtRight.has(name)) {
				right.push(box);
			} else {
				(button.afterOwnButtons ? after : before).push(box);
			}
		}
		return { before, after, right };
	}

	/** Набор самой формы достаётся её панели и группе кнопок с источником команд «Форма». */
	function ownsFormSet(item) {
		return formOwnBars.has(item) || formSourceBars.has(item);
	}

	/** В общем наборе платформы часть кнопок без имён. Уточняем их по доступным командам источника. */
	function standardCommandSet(item) {
		const form = ownsFormSet(item);
		const table = tableBarNames.get(item);
		const source = form ? content : commandTables.get(table);
		const kind = form ? tableKinds[content.attributes?.find(attribute => attribute.main)?.name] : tableBarKinds.get(item);
		const set = form ? autoCommandBar : tableCommandBar[kind] || [];
		const prefix = form ? 'Form.StandardCommand.' : 'Form.Item.' + table + '.StandardCommand.';
		// В форме выбора одна панель может содержать кнопки вручную, а другая
		// заполняться от того же источника. Учитываем только кнопки этой панели.
		const placedCommands = new Set();
		const collect = children => {
			for (const child of children || []) {
				const key = child.properties?.CommandName;
				if (key) { placedCommands.add(key); }
				if (child.items) { collect(child.items); }
			}
		};
		collect(item.items);
		const list = kind === 'DynamicList';
		const rows = !form && ['ObjectTablePart', 'ValueTree', 'ValueTable'].includes(kind);
		const placed = rows ? tablePlacedCommands.get(table) : undefined;
		function available(command) {
			if (placedCommands.has(prefix + command) || placed?.has(command) || source?.excludedCommands?.includes(command)) {
				return false;
			}
			const move = command === 'MoveUp' || command === 'MoveDown';
			if (!rows || !source || (!move && command !== 'Add')) {
				return true;
			}
			return source.readOnly !== true && setting(source, 'ReadOnly') !== 'true'
				&& setting(source, move ? 'ChangeRowOrder' : 'ChangeRowSet') !== 'false';
		}
		if (!list && !rows) {
			return set.filter(button => !button.command || available(button.command));
		}
		const primary = list ? ['Choose', 'Create', 'CreateFolder', 'Copy'] : ['Add', 'MoveUp', 'MoveDown'];
		const buttons = primary.filter(command => available(command) && own(data.standard, prefix + command))
			.map(command => ({ command, defaultButton: command === 'Choose', ...standardButton(prefix + command) }));
		if (buttons.length || list) {
			return buttons.concat(set.filter(button => button.command
				? !primary.includes(button.command) && available(button.command)
				: button.label));
		}
		const anonymous = set.filter(entry => !entry.command && !entry.label && entry.representation === 'Picture');
		const moves = kind === 'ObjectTablePart' && anonymous.length === 2 ? ['MoveUp', 'MoveDown'] : [];
		return set.map((entry) => {
			const move = moves[anonymous.indexOf(entry)];
			return move ? { ...entry, command: move } : entry;
		}).filter(entry => !entry.command || available(entry.command));
	}

	/**
	 * Набор этой панели снят, пусть даже он пуст.
	 *
	 * Пустым набор бывает и у снятого вида: у обработки без справочной информации в нём не остаётся
	 * ни одной кнопки. Пометка «Стандартные команды» нужна только там, где набора нет вовсе.
	 */
	function knowsStandardCommands(item) {
		if (ownsFormSet(item)) {
			return autoCommandBarKnown;
		}
		const kind = tableBarKinds.get(item);
		return Boolean(kind && (tableCommandBar[kind] || kind === 'ValueTree' || kind === 'ValueTable'));
	}

	/**
	 * Кнопка стоит у правого края панели.
	 *
	 * Своего выравнивания у такой кнопки нет, а умолчание у панели левое: правый край ей задаёт
	 * то, что команда стандартная. Набор таких команд приходит от md-sparrow.
	 */
	function atRightOfCommandBar(item) {
		const command = item.properties && item.properties.CommandName;
		return Boolean(command) && commandsAtRight.has(command);
	}

	/**
	 * Куда панель складывает кнопки: свойство `HorizontalAlign` у автоматической панели и
	 * `HorizontalLocation` у обычной.
	 */
	function commandBarAlign(item) {
		const property = item.type === 'CommandBar' ? 'HorizontalLocation' : 'HorizontalAlign';
		const value = effective(item, property, written(item, property));
		if (value === 'Right') {
			return ' is-align-right';
		}
		return value === 'Center' ? ' is-align-center' : '';
	}

	/**
	 * Пометка о том, что панель наполняет платформа.
	 *
	 * Ставится там, где набор команд неизвестен: у панели таблицы, у группы кнопок с источником
	 * команд и у формы, вид главного реквизита которой не снят. Иначе пустая строка с одним «Еще»
	 * выглядит ошибкой.
	 */
	function standardCommandsNote() {
		const note = element('span', 'pv-commandbar-auto', 'Стандартные команды');
		note.title = 'Состав команд платформа набирает сама по виду формы';
		return note;
	}

	/**
	 * Панель наполняет платформа сама.
	 *
	 * У автоматической панели это её свойство автозаполнения. У обычной панели и у группы кнопок
	 * тем же занят источник команд: с записанным источником платформа кладёт туда его стандартные
	 * команды рядом с кнопками, которые записаны в файле.
	 */
	function autoFilled(item) {
		if (item.type === 'AutoCommandBar') {
			return effective(item, 'Autofill', written(item, 'Autofill')) !== 'false';
		}
		if (item.type !== 'CommandBar' && item.type !== 'ButtonGroup') {
			return false;
		}
		return Boolean(written(item, 'CommandSource'));
	}

	/**
	 * «Еще» есть у панели, которую наполняет платформа: часть набранных команд уходит в подменю.
	 *
	 * Обычная панель с источником команд показывает его так же, как автоматическая. Наполнить
	 * панель платформа может и через лежащую в ней группу кнопок с источником команд: «Еще» тогда
	 * всё равно её, а не группы. Кнопки с записанным расположением в подменю заводят «Еще» и без
	 * наполнения: иначе до них было бы не добраться. Группа кнопок своего «Еще» не заводит: она
	 * лежит внутри панели.
	 */
	function hasMoreMenu(item, needsMenu, children) {
		if (item.type === 'ButtonGroup') {
			return false;
		}
		if (autoFilled(item) || needsMenu) {
			return true;
		}
		return visibleNodes(children).some((child) => autoFilled(child.item));
	}

	/**
	 * Командную панель таблицы платформа ставит по свойству `CommandBarLocation`.
	 *
	 * С положением «нет» панели не видно совсем: её команды остаются в контекстном меню, а команды
	 * таблицы обычно вынесены отдельной командной панелью формы. Служебные части таблицы платформа
	 * держит в той панели, которая эту таблицу обслуживает: в её собственной, а если та не
	 * показана - в панели самой формы.
	 */
	function previewTable(node) {
		const box = element('div', 'pv-table');
		const enabled = (name) => effective(node.item, name, written(node.item, name)) !== 'false';
		box.classList.toggle('no-vertical-lines', !enabled('VerticalLines'));
		box.classList.toggle('no-horizontal-lines', !enabled('HorizontalLines'));
		box.classList.toggle('is-striped',
				effective(node.item, 'UseAlternationRowColor', written(node.item, 'UseAlternationRowColor')) === 'true');
		const location = effective(node.item, 'CommandBarLocation', written(node.item, 'CommandBarLocation'));
		const children = visibleNodes(node.children);
		const bars = children.filter(({ item }) => {
			if (isCommandBar(item.type)) {
				return location !== 'None';
			}
			if (isTableActionPanel(item.type)) {
				return true;
			}
			if (!own(ADDITION_LOCATIONS, item.type) || placedAdditions.has(item)) {
				return false;
			}
			const place = additionPlace(node.item, item.type);
			return place === 'top' || place === 'bottom'
					|| (place === 'bar' && setting(node.item, ADDITION_LOCATIONS[item.type]) !== 'CommandBar');
		});
		const atBottom = (child) => (isCommandBar(child.item.type)
				? location === 'Bottom'
				: additionPlace(node.item, child.item.type) === 'bottom');
			// Набор панели таблицы идёт по виду её данных: панель узнаёт его по своей таблице.
		const kind = tableKind(node);
		for (const bar of bars) {
			if (kind && isCommandBar(bar.item.type)) {
				tableBarKinds.set(bar.item, kind);
				tableBarNames.set(bar.item, String(node.item.name || ''));
			}
		}
		// При нижнем расположении панель замыкает блок после дополнений.
		bars.sort((a, b) => Number(isCommandBar(b.item.type)) - Number(isCommandBar(a.item.type)));
		for (const bar of bars.filter((child) => !atBottom(child))) {
			box.append(previewNode(bar));
		}
		const columns = children.filter((child) => !isBar(child.item.type));
		const grid = element('div', 'pv-table-grid');
		const value = (name) => setting(node.item, name);
		const border = previewColor(node.item.structuredProperties?.BorderColor);
		if (border) {
			grid.style.borderColor = border;
		}
		const scroll = (mode) => mode === 'DontUse' ? 'hidden' : mode === 'UseAlways' ? 'scroll' : 'auto';
		grid.style.overflowX = scroll(value('HorizontalScrollBar'));
		grid.style.overflowY = scroll(value('VerticalScrollBar'));
		grid.classList.toggle('is-striped', value('UseAlternationRowColor') === 'true');
		grid.classList.toggle('no-vertical-lines', value('VerticalLines') === 'false');
		grid.classList.toggle('no-horizontal-lines', value('HorizontalLines') === 'false');
		const rows = Number(value('HeightInTableRows'));
		const height = Number(node.item.height);
		const rowHeight = value('HeightControlVariant') === 'UseHeightInTableRows' || (!height && rows > 0);
		const count = rowHeight ? rows || height : height;
		if (count > 0 && value('HeightControlVariant') !== 'UseContentHeight') {
			grid.style.minHeight = count * (rowHeight ? 1.8 : 2.4) + 'em';
		}
		if (value('Header') !== 'false') {
			const head = element('div', 'pv-table-head');
			applyPreviewAppearance(head, node.item, 'Title');
			head.style.minHeight = Math.max(1, Number(value('HeaderHeight')) || 1) * 2.25 + 'em';
			for (const column of columns) {
				head.append(tableColumnHead(column));
			}
			grid.append(head);
		}
		const body = element('div', 'pv-table-body');
		markIncomplete(body, node.item);
		for (const column of columns) {
			const cell = tableColumnBody(column);
			if (value('Header') === 'false') {
				previewItems.set(column.key, cell);
			}
			body.append(cell);
		}
		grid.append(body);
		if (value('Footer') === 'true') {
			const footer = element('div', 'pv-table-footer');
			footer.style.minHeight = Math.max(1, Number(value('FooterHeight')) || 1) * 2.25 + 'em';
			for (const column of columns) {
				footer.append(tableColumnBody(column, true));
			}
			grid.append(footer);
		}
		const fixed = (name) => {
			const count = Number(written(node.item, name));
			return count >= 0 && count < 4294967295 ? count : undefined;
		};
		const left = fixed('FixedLeft');
		const right = fixed('FixedRight');
		columns.forEach(({ item }, index) => {
			const side = setting(item, 'FixingInTable');
			const pinLeft = left === undefined ? side === 'Left' : index < left;
			const pinRight = right === undefined ? side === 'Right' : index >= columns.length - right;
			if (pinLeft || pinRight) {
				for (const row of grid.children) {
					const cell = row.children[index];
					if (cell) {
						cell.dataset.pin = pinLeft ? 'left' : 'right';
					}
				}
			}
		});
		const limit = Number(value('MaxRowsCount'));
		if (limit > 0 && value('AutoMaxRowsCount') === 'false') {
			body.style.maxHeight = limit * 1.8 + 'em';
		}
		box.append(grid);
		for (const bar of bars.filter(atBottom).reverse()) {
			box.append(previewNode(bar));
		}
		return box;
	}

	/**
	 * Где платформа рисует служебную часть таблицы: в командной панели, сверху, снизу или нигде.
	 *
	 * Положение задано свойством таблицы. Строка поиска и управление поиском умеют стоять в
	 * командной панели, и «авто» платформа решает именно так. Строку поиска она заводит любой
	 * таблице, а управление поиском - только динамическому списку: у табличной части его на снимке
	 * нет. Состояние просмотра при «авто» находится над таблицей.
	 */
	function additionPlace(table, type) {
		const property = ADDITION_LOCATIONS[type];
		if (!property) {
			return 'top';
		}
		const value = effective(table, property, written(table, property));
		if (value === 'None') {
			return '';
		}
		if (value === 'CommandBar') {
			return 'bar';
		}
		if (value === undefined || value === 'Auto') {
			if (!IN_COMMAND_BAR_ADDITIONS.has(type)) {
				return 'top';
			}
			return DYNAMIC_LIST_ADDITIONS.has(type) && !isDynamicListPath(table.dataPath) ? '' : 'bar';
		}
		if (value === 'FormCaption' || value === 'PullFromTop') {
			return '';
		}
		return value === 'Bottom' ? 'bottom' : 'top';
	}

	/**
	 * Данные таблицы - сам динамический список: поиск и отборы платформа заводит ему сама.
	 *
	 * Путь внутрь списка сюда не годится: по нему идут таблицы настроек списка, а не он сам.
	 */
	function isDynamicListPath(dataPath) {
		const types = dataTypes.get(String(dataPath || '')) || [];
		return types.some((type) => type.indexOf('DynamicList') >= 0);
	}

	/**
	 * Шапка колонки таблицы.
	 *
	 * Группу колонок платформа раскладывает по её свойству группировки: вертикальная держит колонки
	 * ярусами внутри одной колонки таблицы, горизонтальная разводит их соседними колонками под общим
	 * заголовком, «в ячейке» ставит их рядом в одной ячейке.
	 */
	function tableColumnHead(node, parentTitle = '') {
		const item = node.item;
		const columns = columnGroupChildren(node);
		if (columns.length === 0) {
			return tableHeadCell(node, columnTitle(item, parentTitle));
		}
		if (columnGrouping(item) === 'InCell') {
			return tableHeadCell(node, inCellTitle(columns), 'is-incell-head');
		}
		const box = columnGroupBox(item);
		if (columnGrouping(item) !== 'Horizontal') {
			for (const column of columns) {
				box.append(tableColumnHead(column));
			}
			return box;
		}
		const title = setting(item, 'ShowInHeader') === 'true' ? columnTitle(item) : '';
		if (title) {
			box.append(tableHeadCell(node, title, 'pv-column-title'));
		}
		const row = element('div', 'pv-table-colgroup-row');
		for (const column of columns) {
			row.append(tableColumnHead(column, title));
		}
		box.append(row);
		return box;
	}

	/** Пустая ячейка строки: повторяет укладку шапки, чтобы колонки стояли в общих границах. */
	function tableColumnBody(node, footer = false) {
		const columns = columnGroupChildren(node);
		// Группа «в ячейке» занимает одну ячейку той же ширины, что и в шапке.
		if (columns.length === 0 || columnGrouping(node.item) === 'InCell') {
			const cell = columnWidth(node.item, element('div', 'pv-table-cell', ' '));
			if (footer) {
				applyPreviewAppearance(cell, node.item, 'Footer');
				applyColumnContent(cell, node.item, 'Footer', written(node.item, 'FooterText') || '');
			} else {
				applyPreviewAppearance(cell, node.item);
			}
			itemDragTarget(cell, node.item);
			cell.addEventListener('click', (event) => selectPreviewItem(event, node));
			return cell;
		}
		const box = columnGroupBox(node.item);
		const host = columnGrouping(node.item) === 'Horizontal' ? element('div', 'pv-table-colgroup-row') : box;
		for (const column of columns) {
			host.append(tableColumnBody(column, footer));
		}
		if (host !== box) {
			box.append(host);
		}
		return box;
	}

	/**
	 * Заголовок колонки, собранной группировкой «в ячейке».
	 *
	 * Собственный заголовок группы платформа в шапку не выносит: она перечисляет через запятую
	 * заголовки колонок, которые свела в одну ячейку.
	 */
	function inCellTitle(columns) {
		const titles = [];
		for (const column of columns) {
			const title = columnGroupChildren(column).length > 0
					? inCellTitle(columnGroupChildren(column))
					: columnTitle(column.item);
			if (title) {
				titles.push(title);
			}
		}
		return titles.join(', ');
	}

	/**
	 * Подпись колонки таблицы.
	 *
	 * Со снятым расположением заголовка платформа шапку колонки не подписывает: служебная колонка
	 * отступа стоит с пустой шапкой, хотя заголовок у элемента записан.
	 */
	function columnTitle(item, parentTitle = '') {
		if (titleSide(item) === 'none') {
			return '';
		}
		let title = fieldLabel(item);
		if (item.title || own(dataPathTitles, item.dataPath) || sharedTitles.has(item.dataPath)) {
			return title;
		}
		title = title.replace(/([а-яё])([0-9]+)$/i, '$1 $2');
		if (item.dataPath?.endsWith('.LineNumber')) {
			return 'N';
		}
		// В автоматически полученной подписи не повторяем имя группы над колонкой.
		if (parentTitle && title.startsWith(parentTitle + ' ')) {
			const short = title.slice(parentTitle.length + 1);
			return short.charAt(0).toUpperCase() + short.slice(1);
		}
		return title;
	}

	function isPreviewColumn(node) {
		return !isBar(node.item.type) && visibleByDefault(node.item);
	}

	function columnGroupChildren(node) {
		if (node.item.type !== 'ColumnGroup') {
			return [];
		}
		return visibleNodes(node.children).filter(isPreviewColumn);
	}

	function columnGroupBox(item) {
		const box = element('div', 'pv-table-colgroup' + (columnGrouping(item) === 'InCell' ? ' is-incell' : ''));
		itemDragTarget(box, item);
		return box;
	}

	function columnGrouping(item) {
		return effective(item, 'Group', written(item, 'Group') || item.group);
	}

	// При автоматическом максимуме колонка может стать шире ради заголовка.
	// Одинаковый размер нужен шапке, строкам и подвалу, включая вложенные колонки.
	function fitColumnHeaders(host) {
		for (const grid of host.querySelectorAll('.pv-table-grid')) {
			const widths = new Map();
			for (const cell of grid.querySelectorAll('.pv-table-head [data-auto-column][data-drop-item]')) {
				if (cell.scrollWidth > cell.clientWidth) {
					widths.set(cell.dataset.dropItem, cell.scrollWidth + cell.offsetWidth - cell.clientWidth + 1);
				}
			}
			for (const cell of grid.querySelectorAll('[data-auto-column][data-drop-item]')) {
				const width = widths.get(cell.dataset.dropItem);
				if (width) {
					cell.style.minWidth = width + 'px';
				}
			}
		}
	}

	/**
	 * Ширина колонки в знаках.
	 *
	 * Колонку с записанной шириной платформа держит ровно такой, а не делит на неё ширину таблицы:
	 * колонки шире таблицы уводят её в горизонтальную прокрутку.
	 */
	function columnWidth(item, cell) {
		if (item.type === 'CheckBoxField' && !item.width && item.horizontalStretch !== 'true') {
			cell.style.flex = '0 0 2.5em';
			cell.style.boxSizing = 'border-box';
			cell.style.textAlign = 'center';
		} else if (item.width && item.horizontalStretch !== 'true') {
			// Ширина в знаках описывает данные. К ним добавляется постоянная часть
			// ячейки. Размеры подобраны по колонкам шириной 4 и 30 в Конфигураторе.
			const px = Math.round(Number(item.width) * 7.5 + 28) + 'px';
			cell.classList.toggle('pv-narrow-column', Number(item.width) <= 4);
			if (item.horizontalStretch !== 'false' && setting(item, 'AutoMaxWidth') !== 'false') {
				cell.dataset.autoColumn = 'true';
			}
			cell.style.flex = 'none';
			cell.style.width = px;
			cell.style.minWidth = px;
		}
		return cell;
	}

	function applyColumnContent(cell, item, section, text) {
		const visible = setting(item, 'ShowIn' + section) !== 'false';
		cell.textContent = visible ? text : '';
		cell.title = cell.textContent;
		const align = setting(item, section + 'HorizontalAlign');
		if (own(horizontalPositions, align)) {
			cell.style.textAlign = align.toLowerCase();
		}
		const picture = item.structuredProperties?.[section + 'Picture'];
		if (visible && picture?.reference) {
			cell.prepend(previewPicture(item, picture));
		}
	}

	function tableHeadCell(node, text, extra) {
		const cell = columnWidth(node.item, element('div', 'pv-table-cell' + (extra ? ' ' + extra : ''), text));
		applyColumnContent(cell, node.item, 'Header', text);
		if (setting(node.item, 'AutoCellHeight') === 'true') {
			cell.style.whiteSpace = 'normal';
			cell.style.overflowWrap = 'anywhere';
		}
		itemDragTarget(cell, node.item);
		applyPreviewAppearance(cell, node.item, 'Title');
		cell.addEventListener('click', (event) => selectPreviewItem(event, node));
		previewItems.set(node.key, cell);
		return cell;
	}

	function isCommandBar(type) {
		return type === 'CommandBar' || type === 'AutoCommandBar';
	}

	function isTableActionPanel(type) {
		return type === 'RowActionsPanel' || type === 'SelectedItemsActionsPanel';
	}

	function isBar(type) {
		return isCommandBar(type) || isTableActionPanel(type) || type === 'SearchStringAddition'
				|| type === 'SearchControlAddition' || type === 'ViewStatusAddition' || type === 'ContextMenu';
	}

	// Данные формы

	// Команда различается по действию даже у двух кнопок с одинаковым заголовком.
	const { commandIcon } = window.commandPictures;

	function previewCommandIcon(button, key, picture, withText = false) {
		const title = button.textContent;
		let mark;
		if (picture?.startsWith('data:image/')) {
			mark = element('img', 'command-picture');
			mark.alt = '';
			mark.addEventListener('error', () => {
				button.classList.remove('is-picture');
				button.textContent = title;
			}, { once: true });
			mark.src = picture;
		} else {
			if (!picture && !key?.includes('.StandardCommand.')) { return; }
			mark = picture ? window.commandPictures.picture(picture) : standardIcon(key);
			if (!mark.childNodes.length) { return; }
		}
		if (withText) {
			button.prepend(mark);
			return;
		}
		button.title = title;
		button.setAttribute('aria-label', title);
		button.classList.add('is-picture');
		button.replaceChildren(mark);
	}

	const categoryMarks = new Map([
		['Создать', 'SectionCreate'], ['Отчёты', 'SectionReports'], ['Сервис', 'SectionTools'],
		['Важное', 'SectionImportant'], ['Обычное', 'SectionOrdinary'], ['См. также', 'SectionSeeAlso'],
	]);

	function standardIcon(key) {
		// В отчёте завершение редактирования без значка, у строк таблицы это дискета.
		if (key === 'Form.StandardCommand.EndEdit') { return document.createDocumentFragment(); }
		return commandIcon(key.split('.').at(-1));
	}

	function commandPicture(source, fallback) {
		if (!source) { return fallback(); }
		if (!source.startsWith('data:image/')) {
			const mark = window.commandPictures.picture(source);
			return mark.childNodes.length ? mark : fallback();
		}
		const image = element('img', 'command-picture');
		image.alt = '';
		image.addEventListener('error', () => image.replaceWith(fallback()), { once: true });
		image.src = source;
		return image;
	}

	function commandSectionIcon(global, title) {
		if (!global) { return icon(title === 'Форма' ? 'page' : 'table'); }
		if (title === 'Главное') { return commandIcon('SectionMain'); }
		return commandPicture(own(data.sectionPictures, title), () => icon('group'));
	}

	function renderCommandGroups(host, list) {
		const groups = element('div', 'command-groups');
		groups.setAttribute('role', 'group');
		groups.setAttribute('aria-label', 'Команды');
		for (const [key, title] of [['form', 'Формы'], ['standard', 'Стандартные'], ['globalCommands', 'Глобальные']]) {
			const button = element('button', 'pane-tab', title);
			button.type = 'button';
			button.dataset.group = key;
			button.setAttribute('aria-pressed', String(state.commandGroup === key));
			button.addEventListener('click', () => {
				state.commandGroup = key;
				dataSelection = undefined;
				if (key === 'globalCommands' && !state.loadingCommands) {
					state.loadingCommands = true;
					state.commandError = '';
					vscode.postMessage({ type: 'globalCommands' });
				}
				renderData();
				updateActions();
				host.scrollTop = 0;
				host.querySelector('[data-group="' + key + '"]').focus();
			});
			groups.append(button);
		}
		host.append(groups);
		if (state.commandGroup === 'form') { return; }
		const global = state.commandGroup === 'globalCommands';
		const entries = data[state.commandGroup] || {};
		if (global && (state.commandError || state.loadingCommands)) {
			host.append(element('div', 'empty-note', state.commandError || 'Чтение команд…'));
			return;
		}
		const sections = new Map();
		function section(title) {
			if (!sections.has(title)) { sections.set(title, []); }
			return sections.get(title);
		}
		const included = new Set();
		if (global) {
			for (const [title, names] of Object.entries(data.globalGroups || {})) {
				for (const key of names) {
					if (Object.hasOwn(entries, key)) {
						section(title).push(key);
						included.add(key);
					}
				}
			}
		}
		for (const key of Object.keys(entries)) {
			if (included.has(key)) { continue; }
			const parts = key.split('.');
			section(global ? 'Командный интерфейс' : parts[1] === 'Item' ? parts[2] : 'Форма').push(key);
		}
		const filter = element('input', 'command-filter');
		filter.type = 'search';
		filter.placeholder = 'Поиск команды';
		filter.setAttribute('aria-label', filter.placeholder);
		filter.value = state.commandSearch[state.commandGroup] || '';
		groups.append(filter);
		const empty = element('div', 'empty-note');
		const nodes = [];
		for (const [sectionId, keys] of sections) {
			const title = (global && own(data.sectionTitles, sectionId)) || sectionId;
			const group = element('details', 'command-section');
			const id = state.commandGroup + ':' + sectionId;
			group.open = state.openSections.get(id) ?? (!global && nodes.length === 0);
			const heading = element('summary', 'command-heading');
			heading.append(commandSectionIcon(global, sectionId),
				element('span', 'data-name', title), element('span', 'data-note', String(keys.length)));
			group.append(heading);
			group.addEventListener('toggle', () => {
				if (!filter.value.trim() && group.isConnected) { state.openSections.set(id, group.open); }
				if (!group.open && group.querySelector('.is-selected')) { clearSelection(); }
			});
			const categories = new Map();
			for (const key of keys) {
				const category = global && (own(data.commandCategories, sectionId + ':' + key) || own(data.commandCategories, key));
				if (category && !categories.has(category)) {
					const sub = element('details', 'command-section command-category');
					const subId = id + ':' + category;
					const summary = element('summary', 'command-heading');
					const mark = categoryMarks.get(category);
					summary.append(mark ? commandIcon(mark) : icon('group'),
						element('span', 'data-name', category), element('span', 'data-note'));
					sub.append(summary);
					sub.addEventListener('toggle', () => {
						if (!filter.value.trim() && sub.isConnected) { state.openSections.set(subId, sub.open); }
						if (!sub.open && sub.querySelector('.is-selected')) { clearSelection(); }
					});
					group.append(sub);
					categories.set(category, { group: sub, id: subId, heading: summary, title: title + ' ' + category });
				}
				const row = element('div', 'data-row command-reference');
				if (!global) { row.append(standardIcon(key)); }
				row.append(element('span', 'data-name', entries[key]));
				if (global && !key.startsWith('CommonCommand.')) {
					const [kind, owner] = key.split('.');
					const hint = key.includes('.StandardCommand.') ? own(data.kindLabels, kind) : owner;
					if (hint) { row.append(element('span', 'data-note', hint)); }
				}
				row.title = key;
				row.dataset.dataName = key;
				row.dataset.dataKind = 'commandReference';
				row.classList.toggle('is-selected', dataSelection?.name === key);
				rowAction(row, () => {
					dataSelection = { kind: 'commandReference', name: key };
					list.querySelector('.is-selected')?.classList.remove('is-selected');
					row.classList.add('is-selected');
					updateActions();
				});
				if (data.containerKinds && !data.readonlyReason) {
					makeDraggable(row, { kind: 'command', name: key });
					const place = () => placeData('commands', key);
					row.addEventListener('dblclick', place);
					row.addEventListener('contextmenu', (event) => showMenu(event, [['Разместить на форме', place]]));
				}
				(categories.get(category)?.group || group).append(row);
			}
			for (const sub of categories.values()) {
				nodes.push({ ...sub, rows: [...sub.group.querySelectorAll('.command-reference')] });
			}
			nodes.push({ group, id, heading, title, rows: [...group.querySelectorAll('.command-reference')], categories });
			list.append(group);
		}
		function clearSelection() {
			dataSelection = undefined;
			list.querySelector('.is-selected')?.classList.remove('is-selected');
			updateActions();
		}
		function search() {
			const query = filter.value.trim().toLowerCase();
			state.commandSearch[state.commandGroup] = filter.value;
			let total = 0;
			for (const { group, id, heading, title, rows, categories } of nodes) {
				let count = 0;
				for (const row of rows) {
					if (!categories?.size || row.parentElement === group) {
						row.hidden = query && !(title + ' ' + row.title + ' ' + row.textContent).toLowerCase().includes(query);
					}
					if (row.hidden && row.classList.contains('is-selected')) { clearSelection(); }
					if (!row.hidden) { count++; }
				}
				heading.lastElementChild.textContent = String(count);
				group.hidden = count === 0;
				group.open = query ? count > 0 : (state.openSections.get(id) ?? (!global && group === nodes[0].group));
				if (categories) { total += count; }
			}
			empty.hidden = total > 0;
			empty.textContent = query ? 'Команды не найдены' : 'Нет доступных команд';
		}
		filter.addEventListener('input', search);
		list.append(empty);
		host.append(list);
		search();
	}

	function renderData() {
		const tabs = document.getElementById('dataTabs');
		webviewUi.overflowTabs(tabs.parentElement, tabs.querySelector('.is-active'));
		const host = document.getElementById('dataBody');
		host.textContent = '';
		const list = element('div', 'data-list');
		if (state.dataTab === 'attributes') {
			const attributes = content.attributes || [];
			if (attributes.length === 0) {
				host.append(element('div', 'empty-note', 'Реквизитов нет'));
				return;
			}
			list.append(dataHead('Реквизит', 'Тип'));
			function appendNode(node, depth) {
				const expanded = state.expandedAttributes.has(node.path);
				const row = dataRow(node.attribute ? node.name : node.title || node.name, node.type, node.main ? 'основной' : '');
				row.classList.toggle('is-main', Boolean(node.main));
				dataTarget(row, node.attribute ? 'attributes' : 'binding', node.path);
				const toggle = element(node.children.length ? 'button' : 'span', 'attribute-toggle');
				toggle.style.marginInlineStart = depth * 14 + 'px';
				row.prepend(toggle);
				list.append(row);
				if (!node.children.length) { return; }
				toggle.type = 'button';
				toggle.textContent = expanded ? '▾' : '▸';
				toggle.setAttribute('aria-expanded', String(expanded));
				toggle.setAttribute('aria-label', (expanded ? 'Свернуть ' : 'Развернуть ') + node.path);
				toggle.addEventListener('click', () => {
					if (expanded) { state.expandedAttributes.delete(node.path); } else { state.expandedAttributes.add(node.path); }
					renderData();
					[...host.querySelectorAll('[data-data-name]')].find((r) => r.dataset.dataName === node.path)?.firstElementChild.focus();
				});
				if (expanded) { node.children.forEach((child) => appendNode(child, depth + 1)); }
			}
			for (const root of data.attributeTree || []) { appendNode(root, 0); }
		} else if (state.dataTab === 'commands') {
			renderCommandGroups(host, list);
			if (state.commandGroup !== 'form') { return; }
			const commands = content.commands || [];
			if (commands.length === 0) {
				host.append(element('div', 'empty-note', 'Команд нет'));
				return;
			}
			list.append(dataHead('Команда', 'Действие'));
			for (const command of commands) {
				const row = element('div', 'data-row');
				row.append(commandPicture(own(data.commandPictures, command.name), () => commandIcon('Command')));
				row.append(element('span', 'data-name', command.name));
				row.title = command.title || '';
				dataTarget(row, 'commands', command.name);
				const action = element('span', 'data-note');
				if (command.action) {
					action.append(command.inherited ? command.action : handlerLink(command.action));
				}
				row.append(action);
				list.append(row);
			}
		} else if (state.dataTab === 'parameters') {
			const parameters = content.parameters || [];
			if (parameters.length === 0) {
				host.append(element('div', 'empty-note', 'Параметров нет'));
				return;
			}
			list.append(dataHead('Параметр', 'Тип'));
			for (const parameter of parameters) {
				const row = dataRow(parameter.name, parameter.type, parameter.key ? 'ключевой' : '');
				dataTarget(row, 'parameters', parameter.name);
				list.append(row);
			}
		} else {
			const events = data.events || [];
			if (events.length === 0) {
				host.append(element('div', 'empty-note', 'Событий нет'));
				return;
			}
			list.append(dataHead('Событие', 'Обработчик'));
			for (const event of events) {
				const row = element('div', 'data-row');
				const name = element('span', 'data-name', event.label);
				name.title = event.name;
				row.append(name);
				const handler = element('span', 'data-note event-actions');
				if (event.handler) {
					handler.append(handlerLink(event.handler));
				}
				if (!data.readonlyReason) {
					const action = !event.handler && event.canCreate ? 'create' : 'assign';
					const command = element('button', 'row-event-action', action === 'create' ? 'Создать' : '…');
					command.type = 'button';
					command.disabled = !editable();
					command.title = action === 'create' ? 'Создать обработчик' : 'Назначить обработчик';
					command.setAttribute('aria-label', `${command.title} «${event.label}»`);
					command.addEventListener('click', () =>
						run({ type: 'editEvent', selection: { kind: 'form' }, eventKey: event.key, action }));
					handler.append(command);
				}
				row.append(handler);
				list.append(row);
			}
		}
		host.append(list);
	}

	function dataHead(nameTitle, noteTitle) {
		const head = element('div', 'data-head');
		head.append(element('span', 'data-name', nameTitle));
		head.append(element('span', 'data-note', noteTitle));
		return head;
	}

	function dataRow(name, type, extra) {
		const row = element('div', 'data-row');
		const info = metadataTypes.describe(type, (value) => own(data.typeLabels, value) || value.replace(/^[a-z0-9]+:/i, ''));
		const mark = state.dataTab === 'attributes'
				? document.getElementById('attributeIcon').content.cloneNode(true)
				: metadataTypes.icon(info.kind);
		row.append(mark, element('span', 'data-name', name));
		const noteText = [info.title, extra].filter(Boolean).join(', ');
		row.append(element('span', 'data-note', [info.text || (type ? 'Произвольный' : ''), extra].filter(Boolean).join(', ')));
		row.title = [name, noteText].filter(Boolean).join(' · ');
		return row;
	}

	function handlerLink(handler) {
		const button = element('button', 'link-button', handler || '');
		button.type = 'button';
		button.title = handler;
		button.addEventListener('click', () => {
			vscode.postMessage({ type: 'openHandler', handler: handler });
		});
		return button;
	}

	function removable(item) {
		return structural(item) && !containsBorrowed(item);
	}

	function containsBorrowed(item) {
		return item.borrowed || item.items?.some(containsBorrowed);
	}

	function dataEntry(kind, name) {
		const [root, column] = name.split('.');
		const entry = content[kind === 'binding' ? 'attributes' : kind]?.find((value) => value.name === root);
		return column && kind === 'attributes' ? entry?.columns?.find((value) => value.name === column) : entry;
	}

	function removableData(entry) {
		return entry && !entry.inherited && !entry.borrowed;
	}

	function structural(item) {
		return item && !(item.attached ?? ['AutoCommandBar', 'ContextMenu', 'ExtendedTooltip', 'SearchStringAddition',
			'ViewStatusAddition', 'SearchControlAddition'].includes(item.type));
	}

	function container(item) {
		return (data.containerKinds || ['UsualGroup', 'Page', 'Pages', 'Table', 'ColumnGroup']).includes(item?.type);
	}

	function selectedItemOrder() {
		if (selection?.kind !== 'item') {
			return {};
		}
		const chain = nodeChain(state.selected);
		const node = chain.at(-1);
		if (!node || !structural(node.item)) {
			return { item: node?.item };
		}
		const siblings = treeNodes(chain.at(-2)?.children ?? tree).filter((entry) => entry.item.id && structural(entry.item));
		const index = siblings.indexOf(node);
		return {
			item: node.item,
			previous: siblings[index - 1]?.item.id,
			next: index >= 0 ? siblings[index + 1]?.item.id : undefined,
		};
	}

	function rowAction(row, action) {
		row.tabIndex = 0;
		row.addEventListener('click', (event) => {
			if (!event.target.closest('button')) {
				action();
			}
		});
		row.addEventListener('keydown', (event) => {
			if (event.target === row && (event.key === 'Enter' || event.key === ' ')) {
				event.preventDefault();
				action();
			}
		});
	}

	function showProperties(target) {
		selectTarget(target, { showPalette: true });
	}

	function treeTarget(row, target) {
		row.addEventListener('dblclick', () => showProperties(target));
		rowAction(row, () => {
			selectTarget(target, { reveal: true });
			const key = target.kind === 'item' ? target.id : undefined;
			const host = document.getElementById('elementsTree');
			const updated = key === undefined ? host.querySelector('.tree-row') :
					[...host.querySelectorAll('[data-drop-item]')].find((candidate) => candidate.dataset.dropItem === key);
			updated?.focus({ preventScroll: true });
		});
		row.addEventListener('contextmenu', (event) => {
			const item = target.kind === 'item' ? findNode(tree, 'id:' + target.id)?.item : undefined;
			const remove = removable(item) ? [['Удалить', () => run({ type: 'delete', selection: target })]] : [];
			const add = target.kind === 'form' || structural(item) || container(item)
					? [['Добавить', () => run({ type: 'addItem', target })]] : [];
			event.preventDefault();
			selectTarget(target);
			pendingMenu = { event, target, actions: editable() ? [...add, ...remove] : [] };
			vscode.postMessage({ type: 'contextEvents', version: data.version, selection: target, seq: ++menuSequence });
		});
		row.addEventListener('keydown', (event) => {
			if (event.key === 'Delete' && target.kind === 'item' && removable(findNode(tree, 'id:' + target.id)?.item)) {
				event.preventDefault();
				run({ type: 'delete', selection: target });
			}
		});
	}

	function dataTarget(row, kind, name) {
		if (!name) {
			return;
		}
		const target = { kind, name };
		const entry = dataEntry(kind, name);
		if (entry?.inherited || entry?.borrowed) {
			row.classList.add(entry.inherited ? 'is-inherited' : 'is-borrowed');
			row.title = [row.title, entry.inherited ? 'Основная конфигурация' : 'Заимствовано в расширение'].filter(Boolean).join(' · ');
		}
		row.dataset.dataName = name;
		row.dataset.dataKind = kind;
		if (kind !== 'binding') {
			row.addEventListener('dblclick', (event) => {
				if (!event.target.closest('button')) { showProperties(target); }
			});
		}
		if (dataSelection?.kind === kind && dataSelection.name === name) {
			row.classList.add('is-selected');
		}
		rowAction(row, () => {
			selectTarget(target);
			[...document.querySelectorAll('[data-data-name]')]
				.find((candidate) => candidate.dataset.dataName === name)?.focus({ preventScroll: true });
		});
		if (entry?.inherited) {
			row.addEventListener('contextmenu', (event) => {
				selectTarget(target);
				const actions = kind === 'binding' ? [] : [['Свойства', () => showProperties(target)]];
				if (editable() && kind === 'attributes' && !name.includes('.')) {
					actions.unshift(['Добавить в расширение', () => run({ type: 'borrowAttribute', name })]);
				}
				showMenu(event, actions);
			});
			return;
		}
		if (kind === 'attributes' || kind === 'binding') {
			makeDraggable(row, { kind: 'attribute', path: name });
		} else if (kind === 'commands' && data.containerKinds) {
			makeDraggable(row, { kind: 'command', name });
		}
		row.addEventListener('contextmenu', (event) => {
			selectTarget(target);
			const place = kind === 'attributes' || kind === 'binding' || (kind === 'commands' && data.containerKinds)
					? [['Разместить на форме', () => placeData(kind, name)]] : [];
			const remove = kind === 'binding' || !removableData(entry) ? [] : [['Удалить', () => run({ type: 'delete', selection: target })]];
			const properties = kind === 'binding' ? [] : [['Свойства', () => showProperties(target)]];
			showMenu(event, [...(editable() ? [...place, ...remove] : []), ...properties]);
		});
		row.addEventListener('keydown', (event) => {
			if (event.key === 'Delete' && kind !== 'binding' && removableData(entry) && event.target === row) {
				event.preventDefault();
				run({ type: 'delete', selection: target });
			}
		});
	}

	function showMenu(event, actions, anchor) {
		if (actions.length === 0) {
			return;
		}
		event.preventDefault();
		menu?.remove();
		menu = element('div', 'form-menu');
		menu.setAttribute('role', 'menu');
		function populate(container, entries) {
			for (const [label, action, children, item] of entries) {
				const button = element('button', '', label);
				button.type = 'button';
				button.setAttribute('role', 'menuitem');
				if (item) {
					const key = item.properties?.CommandName;
					const mark = element('span', 'menu-icon');
					if (key?.includes('.StandardCommand.')) {
						mark.append(standardIcon(key.endsWith('.CreateByParameter') ? 'Form.StandardCommand.Create' : key));
					}
					button.prepend(mark);
				}
				container.append(button);
				if (children) {
					button.setAttribute('aria-haspopup', 'menu');
					button.setAttribute('aria-expanded', 'false');
					const child = element('div', 'form-menu event-submenu');
					child.hidden = true;
					child.setAttribute('role', 'menu');
					child.setAttribute('aria-label', label);
					container.append(child);
					populate(child, children);
					const expand = (focus) => {
						child.hidden = false;
						const bounds = button.getBoundingClientRect();
						child.style.left = Math.max(0, bounds.right + child.offsetWidth > innerWidth ? bounds.left - child.offsetWidth : bounds.right) + 'px';
						child.style.top = Math.max(0, Math.min(bounds.top, innerHeight - child.offsetHeight)) + 'px';
						button.setAttribute('aria-expanded', 'true');
						if (focus) { child.querySelector('button:not(:disabled)')?.focus(); }
					};
					button.addEventListener('mouseenter', () => expand(false));
					button.addEventListener('click', () => expand(true));
					button.addEventListener('keydown', (key) => {
						if (key.key === 'ArrowRight') { key.preventDefault(); expand(true); }
					});
					child.addEventListener('keydown', (key) => {
						if (key.key === 'ArrowLeft' || key.key === 'Escape') {
							key.stopPropagation();
							child.hidden = true;
							button.setAttribute('aria-expanded', 'false');
							button.focus();
						}
					});
				} else {
					button.disabled = !action;
					button.addEventListener('click', () => { menu?.remove(); action(); });
				}
			}
		}
		populate(menu, actions);
		if (anchor) { menu.classList.add('pv-commandbar-menu'); }
		document.body.append(menu);
		const rect = anchor?.getBoundingClientRect();
		const x = rect ? rect.right - menu.offsetWidth : event.clientX;
		const y = rect ? (rect.bottom + menu.offsetHeight <= window.innerHeight ? rect.bottom : rect.top - menu.offsetHeight) : event.clientY;
		menu.style.left = Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth)) + 'px';
		menu.style.top = Math.max(0, Math.min(y, window.innerHeight - menu.offsetHeight)) + 'px';
		menu.firstElementChild?.focus();
		menu.addEventListener('keydown', (key) => {
			if (anchor && (key.key === 'ArrowDown' || key.key === 'ArrowUp')) {
				key.preventDefault();
				const down = key.key === 'ArrowDown';
				const next = down ? key.target.nextElementSibling : key.target.previousElementSibling;
				(next || (down ? menu.firstElementChild : menu.lastElementChild))?.focus();
			}
			if (key.key === 'Escape') {
				menu.remove();
				(anchor || document.querySelector('.tree-row.is-selected, .data-row.is-selected'))?.focus({ preventScroll: true });
			}
		});
	}
	document.addEventListener('pointerdown', (event) => {
		pendingMenu = undefined;
		if (menu && !menu.contains(event.target)) {
			menu.remove();
		}
	});

	function itemDragTarget(row, item) {
		if (item.id === undefined) {
			return;
		}
		row.dataset.dropItem = item.id;
		if (structural(item)) {
			makeDraggable(row, { kind: 'item', id: item.id });
		}
	}

	// Быстрый жест может попасть на панель уже первым движением, до начала
	// системного перетаскивания. В этом случае Chromium не всегда посылает drop.
	let commandPointer;
	function cancelCommandPointer() {
		if (commandPointer) {
			commandPointer = undefined;
			clearDrop();
		}
	}
	window.addEventListener('pointerup', cancelCommandPointer);
	window.addEventListener('pointercancel', cancelCommandPointer);
	window.addEventListener('blur', cancelCommandPointer);
	window.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') { cancelCommandPointer(); }
	});

	function makeDraggable(row, value) {
		row.draggable = !data.readonlyReason;
		if (value.kind === 'command') {
			row.addEventListener('pointerdown', (event) => {
				if (editable() && event.button === 0 && event.pointerType === 'mouse') {
					commandPointer = { value, id: event.pointerId, version: data.version };
				}
			});
		}
		row.addEventListener('dragstart', (event) => {
			// На превью родительская группа тоже перетаскивается.
			event.stopPropagation();
			if (!editable() || (commandPointer?.value === value && commandPointer.over)) {
				event.preventDefault();
				return;
			}
			cancelCommandPointer();
			dragged = value;
			document.getElementById('preview').classList.add('is-dragging');
			if (panes.detached || previewOnly) {
				vscode.postMessage({ type: 'drag', value, version: data.version });
			}
			event.dataTransfer.setData('application/x-1c-form', value.kind);
			event.dataTransfer.effectAllowed = value.kind === 'item' ? 'move' : 'copy';
		});
		row.addEventListener('dragend', () => {
			dragged = undefined;
			document.getElementById('preview').classList.remove('is-dragging');
			if (panes.detached || previewOnly) {
				vscode.postMessage({ type: 'drag', version: data.version });
			}
			clearDrop();
		});
	}

	function clearDrop() {
		dropMarker?.classList.remove('form-drop-before', 'form-drop-after', 'form-drop-inside', 'form-drop-horizontal');
		dropMarker = undefined;
	}

	function dropLocation(event, value) {
		if (!editable() || !value) {
			return;
		}
		const row = event.target.closest('[data-drop-item]');
		if (!row) {
			return { position: 'inside' };
		}
		const target = row.dataset.dropItem;
		const chain = nodeChain('id:' + target);
		const item = chain.at(-1)?.item;
		if (!item || value.kind === 'item' && chain.some((node) => node.item.id === value.id)) {
			return;
		}
		if (!structural(item)) {
			return container(item) ? { row, target, position: 'inside' } : undefined;
		}

		// «Горизонтальная, если возможно» в узком окне уже могла сложиться в столбец.
		const layout = getComputedStyle(row.parentElement);
		const horizontal = layout.display === 'flex' && layout.flexDirection === 'row';
		const rect = row.getBoundingClientRect();
		const offset = horizontal ? event.clientX - rect.left : event.clientY - rect.top;
		const size = horizontal ? rect.width : rect.height;
		const edge = container(item) ? Math.min(5, size / 4) : size / 2;
		const position = offset < edge ? 'before' : offset >= size - edge ? 'after' : 'inside';
		return { row, target, position, horizontal };
	}

	function setUpDrop(host) {
		// Иначе браузер начнёт тянуть таблицу за её служебную панель.
		host.addEventListener('mousedown', (event) => {
			const row = event.target.closest('[data-drop-item]');
			if (row && !row.draggable && row.closest('[draggable="true"]')) {
				event.preventDefault();
			}
		});
		function showDrop(event, value) {
			const location = dropLocation(event, value);
			clearDrop();
			if (!location) { return; }
			if (event.dataTransfer) {
				event.preventDefault();
				event.dataTransfer.dropEffect = value.kind === 'item' ? 'move' : 'copy';
			}
			dropMarker = location.row || host;
			dropMarker.classList.add('form-drop-' + location.position);
			if (location.horizontal) {
				dropMarker.classList.add('form-drop-horizontal');
			}
		}
		host.addEventListener('dragover', (event) => showDrop(event, dragged));
		host.addEventListener('dragleave', (event) => {
			if (!host.contains(event.relatedTarget)) {
				clearDrop();
			}
		});
		function finishDrop(event, value) {
			const location = dropLocation(event, value);
			clearDrop();
			if (!location) {
				return;
			}
			event.preventDefault();
			const { target, position } = location;
			dragged = undefined;
			if (value.kind === 'item') {
				run({ type: 'moveItem', id: value.id, target, position });
			} else if (value.kind === 'command') {
				run({ type: 'placeCommand', name: value.name, target, position });
			} else {
				run({ type: 'placeAttribute', path: value.path, target, position });
			}
		}
		host.addEventListener('drop', (event) => finishDrop(event, dragged));
		host.addEventListener('pointermove', (event) => {
			if (commandPointer && commandPointer.id === event.pointerId && event.buttons === 1) {
				commandPointer.over = true;
				showDrop(event, commandPointer.value);
			}
		});
		host.addEventListener('pointerleave', () => {
			if (commandPointer) { clearDrop(); }
		});
		host.addEventListener('pointerup', (event) => {
			if (commandPointer?.over && commandPointer.id === event.pointerId
					&& event.button === 0 && commandPointer.version === data.version) {
				finishDrop(event, commandPointer.value);
			}
		});
	}

	function placeData(kind, name) {
		const item = placementItem && findNode(tree, placementItem)?.item;
		const target = structural(item) || container(item) ? item?.id : undefined;
		run(kind === 'commands' || kind === 'commandReference' ? { type: 'placeCommand', name, target }
				: { type: 'placeAttribute', path: name, target });
	}

	function renderCommandInterface() {
		const host = document.getElementById('formCommandInterface');
		const available = Array.isArray(content.commandInterface);
		const shown = available && state.structureTab === 'interface';
		const tabs = document.getElementById('structureTabs');
		const interfaceTab = tabs.querySelector('[data-tab="interface"]');
		const active = shown ? interfaceTab : tabs.querySelector('[data-tab="elements"]');
		const wasAvailable = !interfaceTab.disabled;
		if (wasAvailable !== available || active.ariaSelected !== 'true') {
			interfaceTab.disabled = !available;
			interfaceTab.hidden = !available;
			webviewUi.overflowTabs(tabs.parentElement, active);
		}
		document.getElementById('elementsTree').hidden = shown;
		document.getElementById('elementActions').hidden = shown;
		host.hidden = !shown;
		if (!shown) {
			return;
		}
		host.textContent = '';
		const send = (edit) => run({ type: 'editCommandInterface', edit });
		const button = (label, title, context, action, enabled = true) => {
			const control = element('button', '', label);
			control.type = 'button';
			control.title = title;
			control.setAttribute('aria-label', `${title}. ${context}`);
			control.disabled = !editable() || !enabled;
			control.addEventListener('click', action);
			return control;
		};
		for (const [panel, heading] of [['navigation', 'Панель навигации'], ['bar', 'Командная панель']]) {
			const section = element('section', '');
			const actions = element('div', 'form-actions');
			actions.append(button('Добавить', 'Добавить команду', heading, () => send({ panel, action: 'add' })));
			section.append(element('h3', '', heading), actions);
			const groups = new Map();
			for (const entry of content.commandInterface.filter((item) => item.panel === panel)) {
				if (!groups.has(entry.group)) {
					groups.set(entry.group, []);
				}
				groups.get(entry.group).push(entry);
			}
			if (!groups.size) {
				section.append(element('div', 'empty-note', 'Настроек команд нет'));
			}
			for (const [group, entries] of groups) {
				const label = data.interfaceGroupLabels?.[group] || group.replace(/^CommandGroup\./, '') || 'Группа по умолчанию';
				section.append(element('h4', '', label));
				entries.sort((a, b) => a.index - b.index || a.position - b.position).forEach((entry, index) => {
					const row = element('div', 'form-command-row');
					const name = data.interfaceCommands?.[entry.command] || entry.command.split('.').at(-1) || 'Команда';
					const title = element('div', 'data-name', name);
					title.title = entry.parameter ? `${entry.command} (${entry.parameter})` : entry.command;
					if (entry.parameter) { title.append(element('small', 'interface-path', entry.parameter)); }
					const controls = element('div', 'form-actions');
					const update = (action, options) => send({ panel, action, command: entry.command, position: entry.position, ...options });
					const visibilityLabel = element('label', '', 'Видимость ');
					const visibility = element('select', '');
					visibility.disabled = !editable();
					for (const [value, text] of [['', 'По умолчанию'], ['true', 'Показать'], ['false', 'Скрыть']]) {
						const option = element('option', '', text);
						option.value = value;
						visibility.append(option);
					}
					visibility.value = entry.visible == null ? '' : String(entry.visible);
					visibility.addEventListener('change', () => visibility.value === ''
							? update('resetVisibility') : update('visibility', { visible: visibility.value === 'true' }));
					if (entry.kind === 'Added') {
						controls.append(button('Изменить', 'Изменить', name, () => update('edit')));
					}
					visibilityLabel.append(visibility);
					controls.append(visibilityLabel, button('↑', 'Выше', name, () => update('up'), index > 0),
						button('↓', 'Ниже', name, () => update('down'), index < entries.length - 1),
						button('Удалить', 'Удалить', name, () => update('remove')));
					row.append(title, controls);
					section.append(row);
				});
			}
			host.append(section);
		}
	}

	function updateActions() {
		renderCommandInterface();
		const { item, previous, next } = selectedItemOrder();
		const chosenData = dataSelection?.kind === state.dataTab;
		const table = chosenData && state.dataTab === 'attributes' && (content.attributes || []).find((entry) => entry.name === dataSelection.name);
		const isTable = table?.type?.types?.some((value) => value === 'v8:ValueTable' || value === 'v8:ValueTree');
		const dataTab = ['attributes', 'parameters'].includes(state.dataTab) ||
				(state.dataTab === 'commands' && state.commandGroup === 'form');
		const binding = state.dataTab === 'attributes' && (chosenData || dataSelection?.kind === 'binding');
		const entry = dataSelection && (chosenData || binding) && dataEntry(dataSelection.kind, dataSelection.name);
		const actions = {
			addItem: [true, !item || structural(item) || container(item)],
			editItem: [true, Boolean(item) || selection?.kind === 'form'],
			deleteItem: [true, removable(item)],
			moveItemUp: [true, Boolean(previous)],
			moveItemDown: [true, Boolean(next)],
			addData: [dataTab, true],
			borrowAttribute: [state.dataTab === 'attributes' && content.adopted, Boolean(table?.inherited)],
			addColumn: [Boolean(isTable), !table?.inherited],
			editData: [dataTab, chosenData],
			deleteData: [dataTab, chosenData && removableData(entry)],
			placeAttribute: [state.dataTab === 'attributes' || (state.dataTab === 'commands' && data.containerKinds),
				!entry?.inherited && (binding || (chosenData || dataSelection?.kind === 'commandReference') && state.dataTab === 'commands')],
			discardForm: [true, data.canDiscard],
			saveForm: [true, data.dirty],
		};
		for (const button of document.querySelectorAll('#dataBody .row-event-action')) {
			button.disabled = !editable();
		}
		for (const [id, [shown, enabled]] of Object.entries(actions)) {
			const button = document.getElementById(id);
			const inspect = id === 'editItem' || id === 'editData';
			const add = id === 'addItem' || id === 'addData';
			const lockedAdd = Boolean(add && data.readonlyReason);
			button.hidden = !shown || Boolean(data.readonlyReason && !inspect && !add);
			button.disabled = !lockedAdd && !(inspect ? enabled && !busy && !stale : editable() && enabled);
			if (add) {
				button.setAttribute('aria-disabled', String(lockedAdd || button.disabled));
				if (lockedAdd) { button.setAttribute('aria-describedby', 'readonlyNotice'); }
				else { button.removeAttribute('aria-describedby'); }
			}
			if (id.endsWith('Data')) {
				const noun = { attributes: 'реквизит', commands: 'команду', parameters: 'параметр' }[state.dataTab];
				const genitive = { attributes: 'реквизита', commands: 'команды', parameters: 'параметра' }[state.dataTab];
				if (noun) {
					button.setAttribute('aria-label', id === 'editData' ? 'Свойства ' + genitive : (add ? 'Добавить ' : 'Удалить ') + noun);
				}
			}
			if (button.classList.contains('form-tool-icon')) {
				button.title = lockedAdd ? data.readonlyReason : button.getAttribute('aria-label');
			}
		}
	}

	document.getElementById('editItem').addEventListener('click', () => showProperties(selection));
	document.getElementById('editData').addEventListener('click', () => showProperties(dataSelection));
	document.getElementById('addItem').addEventListener('click', () =>
		run({ type: 'addItem', target: selection }));
	document.getElementById('deleteItem').addEventListener('click', () => run({ type: 'delete', selection }));
	for (const [id, neighbor, position] of [['moveItemUp', 'previous', 'before'], ['moveItemDown', 'next', 'after']]) {
		document.getElementById(id).addEventListener('click', () => {
			const target = selectedItemOrder()[neighbor];
			if (target) {
				run({ type: 'moveItem', id: selection.id, target, position });
			}
		});
	}
	document.getElementById('addData').addEventListener('click', () => run({ type: 'addData', tab: state.dataTab }));
	document.getElementById('borrowAttribute').addEventListener('click', () =>
		run({ type: 'borrowAttribute', name: dataSelection?.name }));
	document.getElementById('addColumn').addEventListener('click', () =>
		run({ type: 'addData', tab: 'attributes', parent: dataSelection?.name }));
	document.getElementById('deleteData').addEventListener('click', () => run({ type: 'delete', selection: dataSelection }));
	document.getElementById('placeAttribute').addEventListener('click', () => placeData(dataSelection.kind, dataSelection.name));
	document.getElementById('serviceItems').addEventListener('click', (event) => {
		showServiceItems = !showServiceItems;
		event.currentTarget.setAttribute('aria-pressed', String(showServiceItems));
		renderTree();
	});
	document.getElementById('discardForm').addEventListener('click', () => run({ type: 'discard' }));
	document.getElementById('saveForm').addEventListener('click', () => vscode.postMessage({ type: 'save' }));
	document.getElementById('tabModule').addEventListener('click', () => vscode.postMessage({ type: 'openModule' }));
	byId('tabSource').addEventListener('click', () => vscode.postMessage({ type: 'openSource' }));

	for (const tab of document.querySelectorAll('#dataTabs .pane-tab')) {
		tab.addEventListener('click', () => {
			state.dataTab = tab.dataset.tab;
			dataSelection = undefined;
			for (const other of document.querySelectorAll('#dataTabs .pane-tab')) {
				other.classList.toggle('is-active', other === tab);
			}
			if (selection && selection.kind !== 'item' && selection.kind !== 'form') {
				selectTarget(undefined);
			}
			renderData();
			updateActions();
		});
	}
	for (const tab of document.querySelectorAll('#structureTabs .pane-tab')) {
		tab.addEventListener('click', () => {
			state.structureTab = tab.dataset.tab;
			for (const other of document.querySelectorAll('#structureTabs .pane-tab')) {
				other.classList.toggle('is-active', other === tab);
			}
			renderCommandInterface();
			if (state.structureTab === 'elements') {
				scrollToSelectedItem();
			}
		});
	}

	window.addEventListener('message', (event) => {
		const message = event.data;
		if (message?.type === 'previewLayout') {
			panes.detached = message.detached;
			if (panes.detached && !panes.maximized) { panes.preview = true; }
			arrange();
			return;
		}
		if (message?.type === 'drag') {
			dragged = message.version === data.version && editable() ? message.value : undefined;
			clearDrop();
			return;
		}
		if (message?.type === 'selection') {
			if (message.version !== data.version) { return; }
			if (message.selection?.kind === 'item' && !previewOnly) {
				if (state.structureTab !== 'elements') { byId('structureTabs').querySelector('[data-tab="elements"]').click(); }
				if (expandTreePath('id:' + message.selection.id)) { renderTree(); }
			}
			selectTarget(message.selection, { remote: true, keepDataSelection: true, reveal: previewOnly });
			if (!previewOnly) { scrollToSelectedItem(); }
			return;
		}
		if (message?.type === 'contextEvents') {
			if (!pendingMenu || message.seq !== menuSequence) { return; }
			const { event, target, actions } = pendingMenu;
			pendingMenu = undefined;
			const events = message.choices.map((entry) => [
					entry.handler || '<' + entry.nativeName + '>',
					entry.handler ? () => vscode.postMessage({ type: 'openHandler', handler: entry.handler })
						: entry.canCreate ? () => run({ type: 'editEvent', selection: target, eventKey: entry.key, action: 'create' }) : undefined,
			]);
			if (events.length) { actions.push(['События', undefined, events]); }
			showMenu(event, [...actions, ['Свойства', () => showProperties(target)]]);
			return;
		}
		if (message?.type === 'saveRequested') {
			vscode.postMessage({ type: 'save' });
			return;
		}
		if (message?.type === 'revealReference' && !previewOnly) {
			revealReference(message.point);
			return;
		}
		if (message?.type === 'revealData') {
			const parts = message.name.split('.');
			while (parts.length > 1) {
				parts.pop();
				state.expandedAttributes.add(parts.join('.'));
			}
			document.querySelector('#dataTabs [data-tab="attributes"]').click();
			const row = [...document.querySelectorAll('#dataBody [data-data-name]')]
				.find((entry) => entry.dataset.dataName === message.name);
			if (row) {
				const target = { kind: row.dataset.dataKind, name: message.name };
				if (message.keepDraft) {
					dataSelection = target;
					row.classList.add('is-selected');
					updateActions();
				} else {
					selectTarget(target);
				}
				row.focus();
				row.scrollIntoView({ block: 'nearest' });
			}
			return;
		}
		if (message?.type === 'operationDone') {
			busy = false;
			if (previewOnly) { return; }
			updateActions();
			scrollToSelectedItem();
			return;
		}
		const error = document.getElementById('formError');
		if (message?.type === 'formError') {
			error.textContent = message.message;
			error.classList.remove('hidden');
			stale = true;
			updateActions();
			return;
		}
		if (message?.type === 'globalCommands') {
			state.loadingCommands = false;
			state.commandError = message.error;
			data.globalCommands = message.globalCommands;
			data.globalGroups = message.globalGroups;
			data.sectionPictures = message.sectionPictures;
			data.sectionTitles = message.sectionTitles;
			data.commandCategories = message.commandCategories;
			if (message.globalCommands) { Object.assign(commandTitles, message.globalCommands); }
			if (state.dataTab === 'commands' && state.commandGroup === 'globalCommands') {
				const focused = document.activeElement?.dataset.group === 'globalCommands';
				renderData();
				updateActions();
				if (focused) { document.querySelector('[data-group="globalCommands"]')?.focus(); }
			}
			return;
		}
		if (message?.type !== 'content' || !message.model) {
			return;
		}
		cancelCommandPointer();
		data = message.model;
		layoutDefaults = data.layoutDefaults || {};
		updateSupport();
		content = data.content || {};
		error.classList.add('hidden');
		stale = false;
		dataPathTitles = data.dataPathTitles || {};
		dataPathTypes = data.dataPathTypes || {};
		commandTitles = data.commandTitles || {};
		autoCommandBar = data.autoCommandBar || [];
		tableCommandBar = data.tableCommandBar || {};
		tableKinds = data.tableKinds || {};
		autoCommandBarKnown = Boolean(data.autoCommandBarKnown);
		document.querySelector('.form-title').textContent = data.formTitle || data.title;
		tree = withKeys(content.items, '');
		sharedTitles = collectSharedTitles(tree);
		selection = message.selection;
		if (selection?.kind !== 'item') {
			dataSelection = selection?.name !== undefined ? selection : undefined;
		}
		state.selected = selection?.kind === 'item' ? 'id:' + selection.id : null;
		if (state.selected) {
			placementItem = state.selected;
		}
		expandTreePath(state.selected);
		revealPage(state.selected);
		dataTypes = attributeTypes();
		renderPreview();
		if (previewOnly) { return; }
		const scroll = ['formElementItems', 'dataBody', 'formCommandInterface'].map(byId)
			.map((host) => [host, host.scrollTop, host.scrollLeft]);
		renderTree();
		renderData();
		if (dataSelection && !document.querySelector('#dataBody .data-row.is-selected')) {
			dataSelection = undefined;
		}
		updateActions();
		for (const [host, top, left] of scroll) {
			host.scrollTop = top;
			host.scrollLeft = left;
		}
	});

	const formRoot = document.getElementById('formRoot');
	const formTarget = { kind: 'form' };
	treeTarget(formRoot, formTarget);
	formRoot.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			showProperties(formTarget);
		}
	});
	setUpDrop(document.getElementById('elementsTree'));
	setUpDrop(document.getElementById('preview'));
	if (!previewOnly) { updateActions(); }
	function revealReference(point) {
		const focusKey = ({ types: 'type', typeSets: 'type', mainTable: 'dynamicList.mainTable',
			queryText: 'dynamicList.queryText' })[point.key] || point.key;
		if (point.section === 'items' && point.itemId !== undefined) {
			if (!visiblePanes().tree) { panes.tree = true; panes.maximized = false; arrange(); }
			if (state.structureTab !== 'elements') { byId('structureTabs').querySelector('[data-tab="elements"]').click(); }
			const key = 'id:' + point.itemId;
			if (!nodeChain(key).length) { return; }
			if (expandTreePath(key)) { renderTree(); }
			selectTarget({ kind: 'item', id: point.itemId }, { showPalette: true, focusKey, reveal: true });
			scrollToSelectedItem();
			return;
		}
		if (['attributes', 'parameters', 'commands'].includes(point.section)) {
			if (!visiblePanes().data) { panes.data = true; panes.maximized = false; arrange(); }
			const name = point.names.join('.');
			for (let i = 1; i < point.names.length; i++) {
				state.expandedAttributes.add(point.names.slice(0, i).join('.'));
			}
			byId('dataTabs').querySelector('[data-tab="' + point.section + '"]').click();
			const row = [...document.querySelectorAll('#dataBody [data-data-name]')].find(item => item.dataset.dataName === name);
			if (row) {
				const focusRange = point.queryOffset === undefined ? undefined : { start: point.queryOffset, length: point.value.length };
				selectTarget({ kind: row.dataset.dataKind, name }, { showPalette: true, focusKey, focusRange });
				row.scrollIntoView({ block: 'center' });
			}
			return;
		}
		selectTarget({ kind: 'form' }, { showPalette: true, focusKey });
	}

	vscode.postMessage({ type: 'ready' });

	if (!previewOnly) { setUpSplitters(); }

	const zoomSlider = document.getElementById('previewZoom');
	const zoomReset = document.getElementById('zoomReset');
	const zoomFit = document.getElementById('zoomFit');
	const styleKey = 'form-viewer.designerStyle';
	const styleToggle = document.getElementById('designerStyle');
	const preview = document.getElementById('preview');
	const savedZoom = readPreference('form-viewer.zoom');
	let zoomPercent = Number.isFinite(savedZoom) ? savedZoom : 100;
	let glide = 0;
	setUpBoard(preview);

	// Размеры полотна задают прокрутку. Сама форма сохраняет исходную раскладку.
	function applyZoom(host, form) {
		let scale = 1;
		let minimum = 1;
		if (form && form.offsetWidth) {
			const viewport = form.parentElement;
			form.style.minHeight = '';
			const width = Math.max(form.offsetWidth, form.scrollWidth);
			let height = Math.max(1, form.offsetHeight, form.scrollHeight);
			const style = getComputedStyle(host);
			const paddingX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
			const paddingY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
			const availableHeight = host.offsetHeight - paddingY;
			minimum = Math.max(1, Math.min(100, Math.floor(100 * availableHeight / height)));
			if (width * minimum / 100 > host.offsetWidth - paddingX) {
				// Измеряем доступную высоту с горизонтальной полосой прокрутки.
				viewport.style.width = Math.ceil(width) + 'px';
				minimum = Math.max(1, Math.min(100, Math.floor(100 * (host.clientHeight - paddingY) / height)));
			}
			if (zoomPercent) {
				scale = Math.max(minimum, zoomPercent) / 100;
			} else {
				// Явная подгонка по ширине доступна и для очень широких форм.
				scale = Math.min(1, Math.max(1, host.offsetWidth - paddingX) / width);
				if (height * scale > availableHeight) {
					viewport.style.height = Math.ceil(height * scale) + 'px';
					scale = Math.min(scale, Math.max(1, host.clientWidth - paddingX) / width);
				}
			}
			form.dataset.scale = String(scale);
			form.style.transform = 'scale(' + scale + ')';
			viewport.style.width = Math.ceil(width * scale) + 'px';
			// Панели и обычные поля сохраняют высоту, остаток делят растягиваемые элементы.
			if (form.querySelector('.pv-table.is-stretched-down, .pv-field:is(.is-multiline, .is-sheet).is-stretched-down')) {
				form.style.minHeight = Math.max(0, Math.floor((host.clientHeight - paddingY) / scale)) + 'px';
				height = Math.max(height, form.offsetHeight, form.scrollHeight);
			}
			const scaledHeight = Math.ceil(height * scale);
			viewport.style.height = scaledHeight + 'px';
			// Центрируем только при наличии свободного места, сохраняя доступ к верхнему краю.
			const gap = Math.max(0, availableHeight - scaledHeight);
			const top = Math.min(gap, Math.max(0, (host.offsetHeight - scaledHeight) / 2 - parseFloat(style.paddingTop)));
			viewport.style.margin = zoomPercent ? '' : top + 'px auto 0';
		}
		const actual = Math.round(scale * 100);
		zoomSlider.min = String(minimum);
		zoomSlider.value = String(actual);
		const label = actual + '%';
		zoomReset.textContent = label;
		zoomSlider.setAttribute('aria-valuetext', zoomPercent ? label : 'По ширине, ' + label);
		zoomFit.setAttribute('aria-pressed', String(!zoomPercent));
	}

	function changeZoom(value, pointer) {
		stopGlide();
		zoomPercent = value;
		const form = preview.querySelector('.pv-form');
		if (form) {
			const rect = form.getBoundingClientRect();
			const oldScale = Number(form.dataset.scale);
			const x = (pointer?.clientX ?? rect.left + preview.scrollLeft) - rect.left;
			const y = (pointer?.clientY ?? rect.top + preview.scrollTop) - rect.top;
			const left = preview.scrollLeft;
			const top = preview.scrollTop;
			applyZoom(preview, form);
			const delta = Number(form.dataset.scale) / oldScale - 1;
			if (pointer) {
				// При выходе из режима «По ширине» исчезают поля вокруг формы.
				const next = form.getBoundingClientRect();
				preview.scrollLeft += rect.left - next.left + x * delta;
				preview.scrollTop += rect.top - next.top + y * delta;
			} else {
				preview.scrollLeft = value ? left + x * delta : 0;
				preview.scrollTop = top + y * delta;
			}
		} else {
			applyZoom(preview, null);
		}
		writePreference('form-viewer.zoom', value);
	}
	zoomSlider.addEventListener('input', () => changeZoom(Number(zoomSlider.value)));
	zoomReset.addEventListener('click', () => changeZoom(100));
	zoomFit.addEventListener('click', () => changeZoom(0));
	preview.addEventListener('wheel', (event) => {
		stopGlide();
		if (!event.ctrlKey || !event.deltaY) {
			return;
		}
		event.preventDefault();
		const step = event.deltaY < 0 ? 5 : -5;
		const current = Math.round(Number(preview.querySelector('.pv-form')?.dataset.scale || 1) * 100);
		const next = Math.min(Number(zoomSlider.max), Math.max(Number(zoomSlider.min), current + step));
		if (step > 0 ? next > current : next < current) {
			changeZoom(next, event);
		}
	}, { passive: false });

	function stopGlide() {
		if (glide) {
			cancelAnimationFrame(glide);
			glide = 0;
		}
	}

	function startGlide(host, vx, vy) {
		let last = performance.now();
		let x = host.scrollLeft;
		let y = host.scrollTop;
		function frame(now) {
			const elapsed = Math.max(0, now - last);
			last = now;
			const decay = Math.exp(-elapsed / 180);
			x += vx * 180 * (1 - decay);
			y += vy * 180 * (1 - decay);
			host.scrollLeft = x;
			host.scrollTop = y;
			vx *= decay;
			vy *= decay;
			glide = Math.hypot(vx, vy) > 0.04 ? requestAnimationFrame(frame) : 0;
		}
		glide = requestAnimationFrame(frame);
	}

	function setUpBoard(host) {
		let press;
		let moved = false;
		window.addEventListener('keydown', (event) => {
			if (event.key === 'Control') {
				host.classList.add('is-board');
			}
		});
		window.addEventListener('keyup', (event) => {
			if (event.key === 'Control' && !press?.middle) {
				host.classList.remove('is-board');
				finish(event);
			}
		});
		host.addEventListener('pointerdown', (event) => {
			stopGlide();
			moved = false;
			const middle = event.button === 1;
			if (!event.isPrimary || (!middle && !(event.ctrlKey && event.button === 0))) {
				return;
			}
			const rect = host.getBoundingClientRect();
			if (event.clientX >= rect.left + host.clientWidth || event.clientY >= rect.top + host.clientHeight) {
				return;
			}
			if (middle) {
				// Отключаем штатную автопрокрутку Chromium при нажатии колёсика.
				event.preventDefault();
				host.setPointerCapture(event.pointerId);
			}
			host.classList.add('is-board');
			press = {
				middle,
				id: event.pointerId, x: event.clientX, y: event.clientY, left: host.scrollLeft, top: host.scrollTop,
				time: event.timeStamp, dx: 0, dy: 0, vx: 0, vy: 0,
			};
		}, true);
		host.addEventListener('dragstart', (event) => {
			if (press || event.ctrlKey) {
				event.preventDefault();
				event.stopPropagation();
			}
		}, true);
		window.addEventListener('pointermove', (event) => {
			if (!press || press.id !== event.pointerId) {
				return;
			}
			if (!(event.buttons & (press.middle ? 4 : 1))) {
				finish(event);
				return;
			}
			const dx = event.clientX - press.x;
			const dy = event.clientY - press.y;
			if (!moved) {
				if (Math.hypot(dx, dy) < 5) {
					return;
				}
				moved = true;
				host.setPointerCapture(press.id);
				host.classList.add('is-panning');
			}
			const dt = Math.max(12, event.timeStamp - press.time);
			const velocity = (distance) => Math.max(-3, Math.min(3, distance / dt));
			press.vx = velocity(press.dx - dx);
			press.vy = velocity(press.dy - dy);
			press.dx = dx;
			press.dy = dy;
			press.time = event.timeStamp;
			host.scrollLeft = press.left - dx;
			host.scrollTop = press.top - dy;
		});
		function finish(event) {
			if (event.type === 'blur') {
				stopGlide();
				host.classList.remove('is-board');
			}
			if (press && (event.type === 'blur' || event.type === 'keyup' || event.pointerId === press.id)) {
				if (moved && (event.type === 'pointerup' || event.type === 'keyup') && event.timeStamp - press.time < 90) {
					startGlide(host, press.vx, press.vy);
				}
				if (host.hasPointerCapture(press.id)) {
					host.releasePointerCapture(press.id);
				}
				if (press.middle && !event.ctrlKey) {
					host.classList.remove('is-board');
				}
				press = undefined;
				host.classList.remove('is-panning');
			}
		}
		window.addEventListener('pointerup', finish, true);
		window.addEventListener('pointercancel', finish, true);
		window.addEventListener('blur', finish);
		host.addEventListener('lostpointercapture', finish);
		// Chromium отправляет click после pointerup даже после перетаскивания.
		host.addEventListener('click', (event) => {
			if (moved && event.detail > 0) {
				event.preventDefault();
				event.stopImmediatePropagation();
			}
		}, true);
	}

	styleToggle.checked = readPreference(styleKey) !== false;
	preview.classList.toggle('is-designer', styleToggle.checked);
	styleToggle.addEventListener('change', () => {
		preview.classList.toggle('is-designer', styleToggle.checked);
		writePreference(styleKey, styleToggle.checked);
		// В другом шрифте меняется ширина подписей и направление тесных групп.
		renderPreview();
	});
	watchPreviewWidth();

	renderPreview();
	if (!previewOnly) {
		renderTree();
		renderData();
	}

	/**
	 * Пересчёт укладки и минимального масштаба при изменении размеров панели.
	 *
	 * От ширины зависит, влезает ли группа «горизонтальная, если возможно» в строку, а ширину меняют
	 * и границы панелей, и само окно. Внешние размеры панели не зависят от появления полос прокрутки.
	 */
	function watchPreviewWidth() {
		const host = document.getElementById('preview');
		if (!host || typeof ResizeObserver !== 'function') {
			return;
		}
		let known = '';
		new ResizeObserver(() => {
			const size = host.offsetWidth + ':' + host.offsetHeight;
			if (size === known) {
				return;
			}
			known = size;
			const form = host.querySelector('.pv-form');
			const root = form?.querySelector(':scope > .pv-group');
			if (root) {
				layoutPreview(host, form, root);
			}
		}).observe(host);
	}

	/**
	 * Границы панелей тянутся мышью.
	 *
	 * Положение держим долями, а не пикселями: окно меняет размер, а раскладка должна оставаться
	 * такой же по виду. Запоминаем на форму, чтобы у списка и у элемента были свои пропорции.
	 */
	function setUpSplitters() {
		const layout = document.getElementById('layout');
		if (!layout) {
			return;
		}
		const key = SPLIT_STORAGE_KEY + (document.title || '');
		const saved = readPreference(key);
		if (saved.x) {
			layout.style.setProperty('--split-x', saved.x);
		}
		if (saved.y) {
			layout.style.setProperty('--split-y', saved.y);
		}
		drag(document.getElementById('splitV'), 'x');
		drag(document.getElementById('splitH'), 'y');

		function drag(handle, axis) {
			if (!handle) {
				return;
			}
			const vertical = axis === 'x';
			function position() {
				const box = layout.getBoundingClientRect();
				const bar = handle.getBoundingClientRect();
				return vertical ? (bar.left - box.left) / (box.width - bar.width)
						: (bar.top - box.top) / (box.height - bar.height);
			}
			function setPosition(raw) {
				const share = Math.min(0.85, Math.max(0.15, raw));
				// Вторая доля остаётся 1fr, поэтому храним отношение первой ко второй.
				layout.style.setProperty('--split-' + axis, (share / (1 - share)).toFixed(4) + 'fr');
				handle.setAttribute('aria-valuenow', String(Math.round(position() * 100)));
			}
			function remember() {
				writePreference(key, {
					x: layout.style.getPropertyValue('--split-x'),
					y: layout.style.getPropertyValue('--split-y'),
				});
			}
			if (typeof ResizeObserver === 'function') {
				new ResizeObserver(() => {
					handle.setAttribute('aria-valuenow', String(Math.round(position() * 100)));
				}).observe(layout);
			}
			handle.addEventListener('keydown', (event) => {
				const delta = vertical ? { ArrowLeft: -0.05, ArrowRight: 0.05 } : { ArrowUp: -0.05, ArrowDown: 0.05 };
				if (!delta[event.key]) { return; }
				event.preventDefault();
				setPosition(position() + delta[event.key]);
				remember();
			});
			handle.addEventListener('pointerdown', (event) => {
				event.preventDefault();
				handle.setPointerCapture(event.pointerId);
				handle.classList.add('is-dragging');
				const grabbed = handle.getBoundingClientRect();
				// Место захвата внутри разделителя: без него граница прыгает под курсор при нажатии.
				const grab = axis === 'x' ? event.clientX - grabbed.left : event.clientY - grabbed.top;
				const thickness = axis === 'x' ? grabbed.width : grabbed.height;
				const move = (moveEvent) => {
					const box = layout.getBoundingClientRect();
					// Разделитель занимает своё место в раскладке, поэтому доли делят остаток.
					const whole = (axis === 'x' ? box.width : box.height) - thickness;
					const pointer = axis === 'x' ? moveEvent.clientX - box.left : moveEvent.clientY - box.top;
					setPosition((pointer - grab) / whole);
				};
				const up = () => {
					handle.classList.remove('is-dragging');
					window.removeEventListener('pointermove', move);
					window.removeEventListener('pointerup', up);
					window.removeEventListener('pointercancel', up);
					remember();
				};
				window.addEventListener('pointermove', move);
				window.addEventListener('pointerup', up);
				window.addEventListener('pointercancel', up);
			});
		}
	}

	/** При недоступном хранилище используем настройки по умолчанию. */
	function readPreference(key) {
		try {
			return JSON.parse(localStorage.getItem(key) || '{}');
		} catch (error) {
			return {};
		}
	}

	function writePreference(key, value) {
		try {
			localStorage.setItem(key, JSON.stringify(value));
		} catch (error) {
			// Хранилище может быть недоступно: настройка просто не запомнится.
		}
	}
})();
