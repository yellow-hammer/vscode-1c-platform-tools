(function () {
	'use strict';

	/** @type {HTMLElement | null} */
	const initialEl = document.getElementById('metadata-object-initial');
	const raw = initialEl ? initialEl.textContent : '{}';
	/** @type {{tabs?: Array<{id:string,title:string,count?:number,render:string,data?:unknown}>, warnings?: string[], internalName?: string, objectKind?: string, objectKindLabel?: string, objectType?: string, synonym?: string, comment?: string, objectXmlPath?: string}} */
	let model = {};
	try {
		model = JSON.parse(raw || '{}');
	} catch {
		model = {};
	}

	/** @type {HTMLElement | null} */
	const tabsRoot = document.getElementById('tabs');
	/** @type {HTMLElement | null} */
	const contentRoot = document.getElementById('content');
	/** @type {HTMLElement | null} */
	const warningsRoot = document.getElementById('warnings');
	/** @type {HTMLElement | null} */
	/** @type {HTMLElement | null} */
	/** @type {HTMLButtonElement | null} */

	const tabs = Array.isArray(model.tabs) ? model.tabs : [];
	let activeTabId =
		model.initialTabId && tabs.some((tab) => tab.id === model.initialTabId)
			? model.initialTabId
			: tabs[0]
				? tabs[0].id
				: '';

	const vscodeApi = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
	const editable = model.editable && typeof model.editable === 'object' ? model.editable : null;
	const pendingInheritanceResets = new Set();
	let editedProps = editable ? deepClone(editable.props) : null;
	let editedStructure =
		model.structureLists && structureEditable(model.structureLists)
			? structureEditsFromLists(model.structureLists)
			: null;
	let editFilter = '';

	/** Синоним из имени по правилу 1С: «ВалютаБанка» → «Валюта банка», «БИКБанка» → «БИК банка». */
	function synonymFromName(name) {
		const text = String(name || '').trim();
		if (!text) {
			return '';
		}
		const words = [];
		let current = '';
		const isUpper = (ch) => ch !== ch.toLowerCase() && ch === ch.toUpperCase();
		const isLower = (ch) => ch !== ch.toUpperCase() && ch === ch.toLowerCase();
		const isDigit = (ch) => ch >= '0' && ch <= '9';
		for (let i = 0; i < text.length; i++) {
			const ch = text[i];
			if (ch === '_') {
				if (current) {
					words.push(current);
					current = '';
				}
				continue;
			}
			if (current) {
				const prev = current[current.length - 1];
				const next = i + 1 < text.length ? text[i + 1] : '';
				const boundary =
					(isUpper(ch) && isLower(prev)) ||
					(isDigit(ch) !== isDigit(prev)) ||
					(isUpper(ch) && isUpper(prev) && next && isLower(next));
				if (boundary) {
					words.push(current);
					current = '';
				}
			}
			current += ch;
		}
		if (current) {
			words.push(current);
		}
		return words
			.map((word, idx) => {
				if (idx === 0) {
					return word;
				}
				const isAbbrev = word.length > 1 && word === word.toUpperCase() && !isDigit(word[0]);
				return isAbbrev ? word : word.toLowerCase();
			})
			.join(' ');
	}

	/** Правится хотя бы один список состава. */
	function structureEditable(lists) {
		const items = lists && Array.isArray(lists.lists) ? lists.lists : [];
		return items.some((list) => list.editable);
	}

	function structRowFrom(r) {
		const item = typeof r === 'object' && r !== null ? r : {};
		return {
			originalName: typeof item.name === 'string' ? item.name : '',
			name: typeof item.name === 'string' ? item.name : '',
			synonym: typeof item.synonym === 'string' ? item.synonym : '',
			baselineSynonym: typeof item.synonym === 'string' ? item.synonym : '',
			comment: typeof item.comment === 'string' ? item.comment : '',
			deleted: false,
		};
	}

	/** Имена строк в порядке чтения: по ним запись узнаёт, какие строки переставлены. */
	function readOrderOf(rows) {
		return rows.map((row) => row.originalName);
	}

	function structureEditsFromLists(lists) {
		const items = Array.isArray(lists.lists) ? lists.lists : [];
		const tabularSections = (Array.isArray(lists.tabularSections) ? lists.tabularSections : []).map(function (t) {
			const row = structRowFrom(t);
			row.attributes = (Array.isArray(t.attributes) ? t.attributes : []).map(structRowFrom);
			row.readOrder = readOrderOf(row.attributes);
			return row;
		});
		return {
			lists: items
				.filter((list) => list.editable)
				.map(function (list) {
					const rows = (Array.isArray(list.rows) ? list.rows : []).map(structRowFrom);
					return {
						kind: list.key,
						title: list.title,
						addLabel: list.addLabel,
						rows,
						readOrder: readOrderOf(rows),
					};
				}),
			tabularSections,
			tabularSectionsReadOrder: readOrderOf(tabularSections),
		};
	}

	function eachStructRow(fn) {
		if (!editedStructure) {
			return;
		}
		for (const list of editedStructure.lists) {
			for (const row of list.rows) {
				fn(row);
			}
		}
		for (const ts of editedStructure.tabularSections) {
			fn(ts);
			for (const row of ts.attributes) {
				fn(row);
			}
		}
	}

	function structRowDirty(row) {
		return row.deleted || !row.originalName || row.name !== row.originalName || row.synonym !== row.baselineSynonym;
	}

	function structOrderKey(structure) {
		if (!structure) {
			return '';
		}
		const attr = structure.lists
			.map((list) => list.kind + ':' + list.rows.map((row) => row.originalName || '+').join(','))
			.join('|');
		const ts = structure.tabularSections
			.map((t) => (t.originalName || '+') + ':' + t.attributes.map((row) => row.originalName || '+').join(','))
			.join('|');
		return attr + '#' + ts;
	}

	let structBaselineOrderKey = structOrderKey(editedStructure);

	function isStructDirty() {
		let dirty = false;
		eachStructRow(function (row) {
			if (structRowDirty(row)) {
				dirty = true;
			}
		});
		return dirty || structOrderKey(editedStructure) !== structBaselineOrderKey;
	}

	const STRUCT_NAME_RE = /^[A-Za-zА-ЯЁа-яё_][A-Za-zА-ЯЁа-яё0-9_]*$/;

	function structNameValid(name) {
		return STRUCT_NAME_RE.test(String(name || '').trim());
	}

	/** Первая ошибка имён структуры или пустая строка. */
	function structValidationError() {
		if (!editedStructure) {
			return '';
		}
		const topSeen = new Set();
		const listRows = editedStructure.lists.flatMap((list) => list.rows);
		for (const row of [...listRows, ...editedStructure.tabularSections]) {
			if (row.deleted) {
				continue;
			}
			if (!structNameValid(row.name)) {
				return 'Исправьте некорректные имена';
			}
			const key = row.name.trim().toLowerCase();
			if (topSeen.has(key)) {
				return `Дублируется имя «${row.name.trim()}»`;
			}
			topSeen.add(key);
		}
		for (const ts of editedStructure.tabularSections) {
			if (ts.deleted) {
				continue;
			}
			const nestedSeen = new Set();
			for (const row of ts.attributes) {
				if (row.deleted) {
					continue;
				}
				if (!structNameValid(row.name)) {
					return 'Исправьте некорректные имена';
				}
				const key = row.name.trim().toLowerCase();
				if (nestedSeen.has(key)) {
					return `Дублируется имя «${row.name.trim()}» в ТЧ «${ts.name}»`;
				}
				nestedSeen.add(key);
			}
		}
		return '';
	}

	function structRowOut(row) {
		const out = {
			originalName: row.originalName || undefined,
			name: String(row.name || '').trim(),
			deleted: Boolean(row.deleted),
		};
		if (row.synonym !== row.baselineSynonym) {
			out.synonym = row.synonym;
		}
		return out;
	}

	/**
	 * Порядок списка, если строки в нём переставлены: прежние строки идут не так, как
	 * при чтении, или новая строка стоит не в конце.
	 */
	function structOrderOut(rows, readOrder) {
		// У новой табличной части прочитанного порядка нет: её реквизиты добавляются подряд
		if (!readOrder) {
			return undefined;
		}
		const existing = rows.filter((row) => row.originalName).map((row) => row.originalName);
		const lastExisting = rows.map((row) => Boolean(row.originalName)).lastIndexOf(true);
		const moved =
			existing.join('\n') !== readOrder.join('\n') ||
			rows.some((row, index) => !row.originalName && index < lastExisting);
		if (!moved) {
			return undefined;
		}
		return {
			read: readOrder,
			rows: rows
				.filter((row) => !row.deleted)
				.map((row) => ({ originalName: row.originalName || undefined, name: String(row.name || '').trim() })),
		};
	}

	/**
	 * Правки состава: только правленые строки и порядок переставленных списков.
	 * Запись кладёт их поверх того, что сейчас в файле.
	 */
	function serializeStructureEdits() {
		if (!editedStructure || !isStructDirty()) {
			return null;
		}
		const lists = [];
		for (const list of editedStructure.lists) {
			const rows = list.rows.filter(structRowDirty).map(structRowOut);
			const order = structOrderOut(list.rows, list.readOrder);
			if (rows.length > 0 || order) {
				lists.push({ kind: list.kind, rows, order });
			}
		}
		const tabularSections = [];
		for (const ts of editedStructure.tabularSections) {
			const attributes = ts.attributes.filter(structRowDirty).map(structRowOut);
			const order = ts.deleted ? undefined : structOrderOut(ts.attributes, ts.readOrder);
			if (structRowDirty(ts) || attributes.length > 0 || order) {
				const out = structRowOut(ts);
				out.attributes = attributes;
				out.order = order;
				tabularSections.push(out);
			}
		}
		const tabularSectionsOrder = structOrderOut(
			editedStructure.tabularSections,
			editedStructure.tabularSectionsReadOrder
		);
		return { lists, tabularSections, tabularSectionsOrder };
	}
	let saving = false;
	let saveError = '';
	let savedFlash = false;
	/** Файл объекта изменился после чтения: правки в панели сделаны по прежней версии. */
	let externalStale = false;
	/** Полоса над вкладками: 'changed' ждёт выбора, 'failed' показывает, почему объект не перечитан. */
	let externalNotice = '';
	let externalError = '';
	let reloading = false;
	let fileChildPending = false;

	function deepClone(value) {
		return JSON.parse(JSON.stringify(value ?? null));
	}

	function getPath(source, path) {
		let current = source;
		for (const part of String(path).split('.')) {
			if (typeof current !== 'object' || current === null) {
				return undefined;
			}
			current = current[part];
		}
		return current;
	}

	function setPath(target, path, value) {
		const parts = String(path).split('.');
		let current = target;
		for (const part of parts.slice(0, -1)) {
			if (typeof current[part] !== 'object' || current[part] === null) {
				return;
			}
			current = current[part];
		}
		current[parts[parts.length - 1]] = value;
		if (target === editedProps) {
			pendingInheritanceResets.delete(path);
		}
	}

	function editableFields() {
		const out = [];
		if (!editable || !Array.isArray(editable.tabs)) {
			return out;
		}
		for (const tab of editable.tabs) {
			for (const group of tab.groups || []) {
				for (const field of group.fields || []) {
					if (!field.readonly && field.control !== 'staticList' && field.path) {
						out.push(field);
					}
				}
			}
		}
		return out;
	}

	function normalizeForCompare(value) {
		// Составное значение сравнивается по содержимому: editedProps - копия
		// editable.props, у копии другие ссылки, и сравнение по ссылке считало бы
		// поле изменённым сразу после открытия. Так вело себя поле «Тип».
		if (value !== null && typeof value === 'object') {
			return JSON.stringify(value);
		}
		return value === undefined || value === '' ? null : value;
	}

	/** Изменённое участие в подсистемах: путь XML подсистемы → членство. */
	const editedSubsystems = new Map();

	/** Изменённый состав: «секция ссылка» → членство. */
	const editedContent = new Map();

	/** Изменённая видимость команд подсистемы: команда → флажок. */
	const editedCommandVisibility = new Map();

	/** Изменённое размещение команд: команда → группа. */
	const editedCommandPlacement = new Map();

	/** Изменённый порядок команд: копия списка после первой перестановки. */
	let editedCommandOrder = null;

	/** Изменённый порядок подсистем и групп командного интерфейса. */
	let editedSubsystemsOrder = null;
	let editedGroupsOrder = null;

	/** Стрелки порядка тем же видом, что в списках состава. */
	function moveButtons(index, total, move) {
		const actions = document.createElement('span');
		actions.className = 'struct-actions-inline';
		for (const spec of [
			['↑', -1, 'Вверх'],
			['↓', 1, 'Вниз'],
		]) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'struct-btn';
			btn.textContent = spec[0];
			btn.title = spec[2];
			const target = index + spec[1];
			btn.disabled = target < 0 || target >= total;
			btn.addEventListener('click', function () {
				move(index, target);
			});
			actions.appendChild(btn);
		}
		return actions;
	}

	function orderListDirty(edited, base) {
		if (!edited) {
			return false;
		}
		return edited.some((value, index) => (base || [])[index] !== value);
	}

	function commandPlacementGroup(entry) {
		return editedCommandPlacement.has(entry.command)
			? editedCommandPlacement.get(entry.command)
			: entry.group;
	}

	function setCommandPlacement(entry, group) {
		if (group === entry.group) {
			editedCommandPlacement.delete(entry.command);
		} else {
			editedCommandPlacement.set(entry.command, group);
		}
	}

	function commandOrderDirty() {
		if (!editedCommandOrder || !model.commandInterface) {
			return false;
		}
		const base = model.commandInterface.order;
		return editedCommandOrder.some((entry, index) => base[index] && base[index].command !== entry.command);
	}

	function commandVisibilityBaseline(command) {
		const model_ = model.commandInterface;
		const entry = model_ && model_.visibility.find((item) => item.command === command);
		return entry ? entry.common : false;
	}

	function commandVisibilityChecked(command) {
		return editedCommandVisibility.has(command)
			? editedCommandVisibility.get(command)
			: commandVisibilityBaseline(command);
	}

	function toggleCommandVisibility(command, common) {
		if (common === commandVisibilityBaseline(command)) {
			editedCommandVisibility.delete(command);
		} else {
			editedCommandVisibility.set(command, common);
		}
	}

	/** Подписи платформы приходят от md-sparrow: своих копий вкладки не держат. */
	function platformLabels() {
		return model.labels || {};
	}

	function rightLabel(name) {
		return (platformLabels().rights || {})[name] || name;
	}

	function objectKindLabel(kind) {
		return (platformLabels().objectKinds || {})[kind];
	}

	/** Изменённые права роли: «объект право» → выдано. */
	const editedRoleRights = new Map();

	/** Изменённые флаги прав по умолчанию роли. */
	const editedRoleFlags = new Map();

	function roleFlagBaseline(name) {
		return Boolean(model.roleRights && model.roleRights[name]);
	}

	function roleFlagChecked(name) {
		return editedRoleFlags.has(name) ? editedRoleFlags.get(name) : roleFlagBaseline(name);
	}

	function toggleRoleFlag(name, value) {
		if (value === roleFlagBaseline(name)) {
			editedRoleFlags.delete(name);
		} else {
			editedRoleFlags.set(name, value);
		}
	}

	function contentEditKey(sectionKey, ref) {
		return sectionKey + ' ' + ref;
	}

	function contentBaselineChecked(section, ref) {
		return Array.isArray(section.refs) && section.refs.includes(ref);
	}

	function contentBaselineMode(section, ref) {
		if (!section.modes) {
			return '';
		}
		return section.modes.byRef[ref] || section.modes.defaultValue;
	}

	function setContentEdit(section, ref, member, mode) {
		const key = contentEditKey(section.key, ref);
		const sameMember = member === contentBaselineChecked(section, ref);
		const sameMode = !section.modes || mode === contentBaselineMode(section, ref);
		if (sameMember && sameMode) {
			editedContent.delete(key);
		} else {
			editedContent.set(key, { member, mode });
		}
	}

	function contentEdit(section, ref) {
		const key = contentEditKey(section.key, ref);
		if (editedContent.has(key)) {
			return editedContent.get(key);
		}
		return { member: contentBaselineChecked(section, ref), mode: contentBaselineMode(section, ref) };
	}

	function contentChecked(section, ref) {
		return contentEdit(section, ref).member;
	}

	/** Флажок вернулся к исходному: правка не считается. */
	function toggleSubsystem(node, member) {
		if (member === node.member) {
			editedSubsystems.delete(node.xmlPath);
		} else {
			editedSubsystems.set(node.xmlPath, member);
		}
	}

	function subsystemChecked(node) {
		return editedSubsystems.has(node.xmlPath) ? editedSubsystems.get(node.xmlPath) : node.member;
	}

	function isDirty() {
		if (!editable || !editedProps) {
			return false;
		}
		if (
			pendingInheritanceResets.size > 0 ||
			dataEditors.isDirty() ||
			editedSubsystems.size > 0 ||
			editedContent.size > 0 ||
			editedCommandVisibility.size > 0 ||
			editedCommandPlacement.size > 0 ||
			commandOrderDirty() ||
			orderListDirty(editedSubsystemsOrder, model.commandInterface && model.commandInterface.subsystemsOrder) ||
			orderListDirty(editedGroupsOrder, model.commandInterface && model.commandInterface.groupsOrder) ||
			editedRoleRights.size > 0 ||
			editedRoleFlags.size > 0 ||
			editedObjectRights.size > 0
		) {
			return true;
		}
		if (editableFields().some(fieldEdited)) {
			return true;
		}
		return isStructDirty();
	}

	function fieldEdited(field) {
		return normalizeForCompare(getPath(editedProps, field.path)) !== normalizeForCompare(getPath(editable.props, field.path));
	}

	function returnsToInherited(field) {
		return field.inheritance && (pendingInheritanceResets.has(field.path) ||
			(fieldEdited(field) && normalizeForCompare(getPath(editedProps, field.path)) ===
				normalizeForCompare(field.inheritance.value)));
	}

	/**
	 * Правленые поля: запись кладёт их поверх того, что сейчас в файле, остальные
	 * свойства остаются как в файле.
	 */
	function editedFieldValues() {
		const out = {};
		for (const field of editableFields()) {
			if (!fieldEdited(field) || returnsToInherited(field)) {
				continue;
			}
			putPath(out, field.path, getPath(editedProps, field.path));
		}
		return out;
	}

	/** Кладёт значение по пути, создавая недостающие объекты по дороге. */
	function putPath(target, path, value) {
		const parts = String(path).split('.');
		let current = target;
		for (let i = 0; i < parts.length; i++) {
			const part = parts[i];
			if (part === '__proto__' || part === 'constructor' || part === 'prototype') {
				return;
			}
			if (i === parts.length - 1) {
				current[part] = value;
				return;
			}
			if (typeof current[part] !== 'object' || current[part] === null) {
				current[part] = {};
			}
			current = current[part];
		}
	}

	function fieldEnabled(field) {
		if (!Array.isArray(field.enabledWhen)) {
			return true;
		}
		return field.enabledWhen.every((cond) => getPath(editedProps, cond.path) === cond.equals);
	}
	const genericValueLabels = {
		Use: 'Использовать',
		DontUse: 'Не использовать',
		Auto: 'Авто',
		Managed: 'Управляемый',
		Directly: 'Непосредственно',
		Begin: 'С начала',
		BothWays: 'Оба способа',
		String: 'Строка',
		Number: 'Число',
		Variable: 'Переменная',
		Fixed: 'Фиксированная',
		Items: 'Элементы',
		Folders: 'Группы',
		FoldersAndItems: 'Группы и элементы',
		ToItems: 'К элементам',
		ToFolders: 'К группам',
		ToFoldersAndItems: 'К группам и элементам',
		AsDescription: 'Как наименование',
		AsCode: 'Как код',
		WholeCatalog: 'Во всем справочнике',
		Adopted: 'Заимствованный',
		HierarchyFoldersAndItems: 'Иерархия групп и элементов',
	};

	/** Плашка запрета: овсянка, суть и что делать дальше. */
	function readonlyNotice(lead, next) {
		const item = document.createElement('div');
		item.className = 'warning-item warning-item-readonly';
		const text = document.createElement('div');
		text.className = 'warning-text';
		const head = document.createElement('strong');
		head.textContent = lead;
		text.appendChild(head);
		if (next) {
			const hint = document.createElement('span');
			hint.className = 'warning-next';
			hint.textContent = next;
			text.appendChild(hint);
		}
		item.appendChild(text);
		return item;
	}

	/** Бейджи происхождения: заимствование и поддержка поставщика. */
	function renderOriginBadges() {
		const host = document.getElementById('originBadges');
		if (!host) {
			return;
		}
		host.textContent = '';
		const origin = model.origin;
		if (!origin) {
			return;
		}
		function badge(text, cls, hint) {
			const el = document.createElement('span');
			el.className = 'origin-badge ' + cls;
			el.textContent = text;
			if (hint) {
				el.title = hint;
			}
			host.appendChild(el);
		}
		if (origin.adopted) {
			badge('Заимствованный', 'origin-badge-adopted', 'Объект заимствован из расширяемой конфигурации');
		}
		if (origin.support === 'locked') {
			const vendor = origin.vendor ? 'Поставщик: ' + origin.vendor : '';
			badge('На поддержке: изменение запрещено', 'origin-badge-locked', vendor);
		} else if (origin.support === 'editable') {
			const parts = [];
			if (origin.vendor) {
				parts.push('Поставщик: ' + origin.vendor);
			}
			if (origin.version) {
				parts.push('Версия поставки: ' + origin.version);
			}
			badge('На поддержке: изменение разрешено', 'origin-badge-support', parts.join(' • '));
		}
	}

	/** Полоса «только просмотр»: причина, по которой правка недоступна. */
	function renderReadonlyNotice() {
		const host = document.getElementById('warnings');
		if (!host || !editable || editable.readonly !== true) {
			return;
		}
		const origin = model.origin;
		// Причина приходит одной строкой: первое предложение - суть, остальное - что делать
		const text = (origin && origin.readonlyReason) || 'Объект открыт только на просмотр.';
		const split = text.indexOf('. ');
		const lead = split > 0 ? text.slice(0, split + 1) : text;
		const next = split > 0 ? text.slice(split + 2) : '';
		host.classList.remove('hidden');
		host.appendChild(readonlyNotice(lead, next));
	}

	function renderWarnings() {
		if (!warningsRoot) {
			return;
		}
		const warnings = Array.isArray(model.warnings) ? model.warnings : [];
		if (warnings.length === 0) {
			warningsRoot.classList.add('hidden');
			warningsRoot.innerHTML = '';
			return;
		}
		warningsRoot.classList.remove('hidden');
		warningsRoot.innerHTML = warnings
			.map((warning) => `<div class="warning-item">${escapeHtml(String(warning))}</div>`)
			.join('');
	}

	const parentTabs = new Map([
		['characteristics', 'edit_data'],
		['additionalIndexes', 'edit_data'],
		['predefined', 'edit_other'],
		['commandInterface', 'edit_main'],
	]);

	function renderTabs() {
		if (!tabsRoot) {
			return;
		}
		const subtabs = document.getElementById('subtabs');
		const parents = new Map([...parentTabs].filter(([, parent]) => tabs.some((tab) => tab.id === parent)));
		const section = parents.get(activeTabId) || activeTabId;
		const children = tabs.filter((tab) => parents.get(tab.id) === section);
		const scrollTop = tabsRoot.scrollTop;
		tabsRoot.innerHTML = '';
		subtabs.replaceChildren();
		subtabs.classList.toggle('hidden', !children.length);
		function addButton(root, tab, selected, title = tab.title) {
			const button = document.createElement('button');
			button.type = 'button';
			button.className = 'tab' + (selected ? ' active' : '');
			if (selected) {
				button.setAttribute('aria-current', 'page');
			}
			const countText = typeof tab.count === 'number' ? ` (${tab.count})` : '';
			button.textContent = title + countText;
			button.addEventListener('click', function () {
				activeTabId = tab.id;
				renderTabs();
				renderContent();
				contentRoot.scrollTop = 0;
				root.querySelector('.active')?.focus({ preventScroll: true });
			});
			root.appendChild(button);
		}
		for (const tab of tabs) {
			if (!parents.has(tab.id)) {
				addButton(tabsRoot, tab, tab.id === section);
			}
			if (children.length && tab.id === section) {
				addButton(subtabs, tab, tab.id === activeTabId, section === 'edit_data' ? 'Свойства и состав' : 'Свойства');
			}
		}
		for (const child of children) {
			addButton(subtabs, child, child.id === activeTabId);
		}
		tabsRoot.scrollTop = scrollTop;
	}

	function renderContent() {
		if (!contentRoot) {
			return;
		}
		document.body.classList.remove('split-view');
		if (splitObserver) {
			splitObserver.disconnect();
			splitObserver = null;
		}
		const tab = tabs.find((item) => item.id === activeTabId);
		if (!tab) {
			contentRoot.innerHTML = '<div class="empty">Нет данных.</div>';
			return;
		}
		switch (tab.render) {
			case 'overview':
				renderOverview();
				return;
			case 'edit':
				renderEditTab(tab.id);
				return;
			case 'named':
				renderNamed(tab);
				return;
			case 'tabular':
				renderTabular(tab);
				return;
			case 'list':
				renderList(tab.data);
				return;
			case 'kv':
				renderKv(tab.data);
				return;
			case 'json':
				renderJson(tab.data);
				return;
			case 'subsystemContent':
				renderSubsystemContent(tab.data);
				return;
			case 'subsystems':
				renderSubsystemsTab();
				return;
			case 'refContent':
				renderRefContentTab();
				return;
			case 'commandInterface':
				renderCommandInterfaceTab();
				return;
			case 'roleRights':
				renderRoleRightsTab();
				return;
			case 'composition':
				contentRoot.textContent = '';
				dataEditors.renderComposition(contentRoot, tab.id, tab.data);
				return;
			case 'additionalIndexes':
				dataEditors.renderAdditionalIndexes(tab.data || []);
				return;
			case 'characteristics':
				dataEditors.renderCharacteristics();
				return;
			case 'predefined':
				dataEditors.renderPredefinedTab();
				return;
			case 'objectRights':
				renderObjectRightsTab(tab.data || {});
				return;
			default:
				contentRoot.innerHTML = '<div class="empty">Нет данных.</div>';
		}
	}

	/** Доля нижнего списка по высоте после перетаскивания разделителя; null - по содержимому. */
	let splitBottomShare = null;
	/** Держит aria-valuenow разделителя в соответствии с высотой частей. */
	let splitObserver = null;

	function applySplitShare(bottom) {
		bottom.classList.toggle('sized', splitBottomShare !== null);
		bottom.style.flexBasis = splitBottomShare === null ? '' : (splitBottomShare * 100).toFixed(2) + '%';
	}

	/** Дерево с флажками сверху, отмеченное снизу: вкладка на высоту окна, у каждой части своя прокрутка. */
	function renderSplitPanes() {
		document.body.classList.add('split-view');
		const split = document.createElement('div');
		split.className = 'split';
		const top = document.createElement('div');
		top.className = 'split-pane split-top';
		const sash = document.createElement('div');
		sash.className = 'split-sash';
		sash.tabIndex = 0;
		sash.setAttribute('role', 'separator');
		sash.setAttribute('aria-orientation', 'horizontal');
		const bottom = document.createElement('div');
		bottom.className = 'split-pane split-bottom';
		split.append(top, sash, bottom);
		applySplitShare(bottom);
		const setShare = function (share) {
			splitBottomShare = Math.min(0.9, Math.max(0.1, share));
			applySplitShare(bottom);
		};
		// Значение разделителя - доля дерева по высоте в процентах
		splitObserver = new ResizeObserver(function () {
			const topHeight = top.getBoundingClientRect().height;
			const total = topHeight + bottom.getBoundingClientRect().height;
			if (total > 0) {
				sash.setAttribute('aria-valuenow', String(Math.round((topHeight / total) * 100)));
			}
		});
		splitObserver.observe(top);
		splitObserver.observe(bottom);
		sash.addEventListener('keydown', function (event) {
			const step = event.key === 'ArrowUp' ? 0.05 : event.key === 'ArrowDown' ? -0.05 : 0;
			if (step === 0) {
				return;
			}
			event.preventDefault();
			setShare(bottom.getBoundingClientRect().height / split.getBoundingClientRect().height + step);
		});
		sash.addEventListener('pointerdown', function (event) {
			if (event.button !== 0) {
				return;
			}
			event.preventDefault();
			const startY = event.clientY;
			const startHeight = bottom.getBoundingClientRect().height;
			const total = split.getBoundingClientRect().height;
			sash.setPointerCapture(event.pointerId);
			sash.classList.add('dragging');
			const move = function (moveEvent) {
				setShare((startHeight + startY - moveEvent.clientY) / total);
			};
			const stop = function () {
				sash.classList.remove('dragging');
				sash.removeEventListener('pointermove', move);
				sash.removeEventListener('pointerup', stop);
				sash.removeEventListener('pointercancel', stop);
			};
			sash.addEventListener('pointermove', move);
			sash.addEventListener('pointerup', stop);
			sash.addEventListener('pointercancel', stop);
		});
		sash.addEventListener('dblclick', function () {
			splitBottomShare = null;
			applySplitShare(bottom);
		});
		return { split, top, bottom };
	}

	/** Раскрывает свёрнутых предков узла дерева, прокручивает к нему, подсвечивает строку и ставит фокус на флажок. */
	function revealTreeNode(node) {
		for (let box = node.parentElement; box; box = box.parentElement) {
			if (box.classList.contains('subsys-children') && box.classList.contains('collapsed')) {
				box.classList.remove('collapsed');
				const twist = box.parentElement && box.parentElement.querySelector(':scope > .subsys-row > .subsys-twist');
				if (twist) {
					twist.textContent = '▾';
				}
			}
		}
		const row = node.querySelector(':scope > .subsys-row') || node;
		row.scrollIntoView({ block: 'center' });
		row.classList.remove('revealed');
		// Чтение размера перезапускает анимацию на той же строке
		void row.offsetWidth;
		row.classList.add('revealed');
		const box = row.querySelector('input[type="checkbox"]');
		if (box && !box.disabled) {
			box.focus({ preventScroll: true });
		}
	}

	/** Строка нижнего списка: имя с путём, щелчок или Enter и пробел показывают узел в дереве. */
	function splitListItem(pathParts, onReveal) {
		const item = document.createElement('div');
		item.className = 'struct-item';
		const name = document.createElement('span');
		name.className = 'struct-item-name';
		if (pathParts.length > 1) {
			const parents = document.createElement('span');
			parents.className = 'split-item-path';
			parents.textContent = pathParts.slice(0, -1).join(' / ') + ' / ';
			name.appendChild(parents);
		}
		name.appendChild(document.createTextNode(pathParts[pathParts.length - 1]));
		item.appendChild(name);
		if (onReveal) {
			item.classList.add('split-item-link');
			item.tabIndex = 0;
			item.setAttribute('role', 'button');
			item.addEventListener('click', onReveal);
			item.addEventListener('keydown', function (event) {
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					onReveal();
				}
			});
		}
		return item;
	}

	function splitListEmpty() {
		const empty = document.createElement('div');
		empty.className = 'edit-ref-empty';
		empty.textContent = '(пусто)';
		return empty;
	}

	/** Дерево подсистем с флажками участия, как в конфигураторе; ниже подсистемы, куда объект входит. */
	function renderSubsystemsTab() {
		if (!contentRoot) {
			return;
		}
		const modelSubsystems = model.subsystems;
		if (!modelSubsystems || !Array.isArray(modelSubsystems.nodes) || modelSubsystems.nodes.length === 0) {
			contentRoot.innerHTML = '<div class="empty">Подсистем нет.</div>';
			return;
		}
		const readonly = !editable || editable.readonly === true;
		contentRoot.textContent = '';
		const filter = document.createElement('input');
		filter.type = 'text';
		filter.className = 'list-filter';
		filter.placeholder = 'Фильтр по списку...';
		contentRoot.appendChild(filter);
		const panes = renderSplitPanes();
		contentRoot.appendChild(panes.split);
		const tree = document.createElement('div');
		tree.className = 'subsys-tree';
		panes.top.appendChild(tree);
		const selectedTitle = document.createElement('div');
		selectedTitle.className = 'split-title';
		const selectedList = document.createElement('div');
		selectedList.className = 'struct-list';
		panes.bottom.append(selectedTitle, selectedList);
		const elementByNode = new Map();

		/** Отмеченные подсистемы в порядке дерева, каждая с путём от корня. */
		function checkedNodes(nodes, parents, out) {
			for (const node of nodes) {
				const pathParts = parents.concat(String(node.name));
				if (subsystemChecked(node)) {
					out.push({ node, pathParts });
				}
				if (Array.isArray(node.children)) {
					checkedNodes(node.children, pathParts, out);
				}
			}
			return out;
		}

		function renderSelected() {
			const checked = checkedNodes(modelSubsystems.nodes, [], []);
			selectedTitle.textContent = 'Входит в подсистемы (' + checked.length + ')';
			selectedList.textContent = '';
			if (checked.length === 0) {
				selectedList.appendChild(splitListEmpty());
				return;
			}
			for (const entry of checked) {
				selectedList.appendChild(
					splitListItem(entry.pathParts, function () {
						reveal(elementByNode.get(entry.node));
					})
				);
			}
		}

		function reveal(element) {
			if (!element) {
				return;
			}
			if (element.closest('.subsys-node.hidden')) {
				filter.value = '';
				applyFilter();
			}
			revealTreeNode(element);
		}

		/** Строит узел; возвращает корневой элемент и признак совпадения с фильтром. */
		function buildNode(node) {
			const wrap = document.createElement('div');
			wrap.className = 'subsys-node';
			const row = document.createElement('div');
			row.className = 'subsys-row';
			const twist = document.createElement('span');
			twist.className = 'subsys-twist';
			const hasChildren = Array.isArray(node.children) && node.children.length > 0;
			twist.textContent = hasChildren ? '▾' : '';
			row.appendChild(twist);
			const label = document.createElement('label');
			label.className = 'subsys-label';
			const box = document.createElement('input');
			box.type = 'checkbox';
			box.checked = subsystemChecked(node);
			box.disabled = readonly;
			box.addEventListener('change', function () {
				toggleSubsystem(node, box.checked);
				renderSelected();
				renderSaveBar();
			});
			label.appendChild(box);
			label.appendChild(document.createTextNode(' ' + node.name));
			row.appendChild(label);
			wrap.appendChild(row);
			elementByNode.set(node, wrap);
			let childrenBox = null;
			if (hasChildren) {
				childrenBox = document.createElement('div');
				childrenBox.className = 'subsys-children';
				for (const child of node.children) {
					childrenBox.appendChild(buildNode(child).element);
				}
				wrap.appendChild(childrenBox);
				twist.classList.add('clickable');
				twist.addEventListener('click', function () {
					const collapsed = childrenBox.classList.toggle('collapsed');
					twist.textContent = collapsed ? '▸' : '▾';
				});
			}
			wrap.dataset.name = String(node.name || '').toLowerCase();
			return { element: wrap, childrenBox };
		}

		for (const node of modelSubsystems.nodes) {
			tree.appendChild(buildNode(node).element);
		}
		renderSelected();

		filter.addEventListener('input', applyFilter);

		function applyFilter() {
			const needle = String(filter.value || '').trim().toLowerCase();
			// Совпадение показывает узел и всех его предков; пустой фильтр - всё
			function apply(el) {
				let visible = !needle || el.dataset.name.includes(needle);
				const childrenBox = el.querySelector(':scope > .subsys-children');
				if (childrenBox) {
					for (const child of childrenBox.querySelectorAll(':scope > .subsys-node')) {
						if (apply(child)) {
							visible = true;
						}
					}
					if (needle) {
						childrenBox.classList.remove('collapsed');
						el.querySelector(':scope > .subsys-row > .subsys-twist').textContent = '▾';
					}
				}
				el.classList.toggle('hidden', !visible);
				return visible;
			}
			for (const root of tree.querySelectorAll(':scope > .subsys-node')) {
				apply(root);
			}
		}
	}

	/** Командный интерфейс подсистемы: флажки общей видимости, размещение списком. */
	function renderCommandInterfaceTab() {
		if (!contentRoot) {
			return;
		}
		const model_ = model.commandInterface;
		if (!model_ || !Object.values(model_).some((entries) => entries.length > 0)) {
			contentRoot.innerHTML = '<div class="empty">Настроек командного интерфейса нет.</div>';
			return;
		}
		const readonly = !editable || editable.readonly === true;
		contentRoot.textContent = '';

		const commandGroups = platformLabels().commandGroups || {};
		function commandGroupCaption(group) {
			return commandGroups[group] || group;
		}

		function commandCaption(command) {
			const parts = String(command).split('.');
			if (parts.length === 4 && parts[2] === 'StandardCommand') {
				const action = (platformLabels().objectStandardCommands || {})[parts[3]] || parts[3];
				return roleObjectCaption(parts[0] + '.' + parts[1]) + ': ' + action;
			}
			if (parts.length === 2) {
				return roleObjectCaption(command);
			}
			return command;
		}

		if (model_.visibility.length > 0) {
			const title = document.createElement('div');
			title.className = 'section-title';
			title.textContent = 'Видимость команд';
			contentRoot.appendChild(title);
			const tree = document.createElement('div');
			tree.className = 'subsys-tree';
			contentRoot.appendChild(tree);
			for (const entry of model_.visibility) {
				const row = document.createElement('div');
				row.className = 'subsys-row ci-visibility';
				const pad = document.createElement('span');
				pad.className = 'subsys-twist';
				row.appendChild(pad);
				const label = document.createElement('label');
				label.className = 'subsys-label';
				label.title = entry.command;
				const box = document.createElement('input');
				box.type = 'checkbox';
				box.checked = commandVisibilityChecked(entry.command);
				box.disabled = readonly;
				box.addEventListener('change', function () {
					toggleCommandVisibility(entry.command, box.checked);
					renderSaveBar();
				});
				label.appendChild(box);
				label.appendChild(document.createTextNode(' ' + commandCaption(entry.command)));
				row.appendChild(label);
				tree.appendChild(row);
			}
		}
		// Размещение: группа панели меняется селектом и пишется своей операцией
		if (model_.placement.length > 0) {
			const heading = document.createElement('div');
			heading.className = 'section-title section-title-spaced';
			heading.textContent = 'Размещение';
			contentRoot.appendChild(heading);
			const list = document.createElement('div');
			list.className = 'struct-list';
			contentRoot.appendChild(list);
			for (const entry of model_.placement) {
				const item = document.createElement('div');
				item.className = 'struct-item ci-command';
				const name = document.createElement('span');
				name.className = 'struct-item-name';
				name.title = entry.command;
				name.textContent = commandCaption(entry.command);
				item.appendChild(name);
				const select = document.createElement('select');
				select.className = 'ci-group-select';
				select.disabled = readonly;
				const groups = Object.keys(commandGroups);
				if (!groups.includes(entry.group)) {
					groups.unshift(entry.group);
				}
				for (const group of groups) {
					const option = document.createElement('option');
					option.value = group;
					option.textContent = commandGroupCaption(group);
					select.appendChild(option);
				}
				select.value = commandPlacementGroup(entry);
				select.addEventListener('change', (function (placementEntry, el) {
					return function () {
						setCommandPlacement(placementEntry, el.value);
						renderSaveBar();
					};
				})(entry, select));
				item.appendChild(select);
				list.appendChild(item);
			}
		}

		// Порядок команд: строки переставляются стрелками, блок пишется целиком
		const orderEntries = editedCommandOrder || model_.order;
		if (orderEntries.length > 0) {
			const heading = document.createElement('div');
			heading.className = 'section-title section-title-spaced';
			heading.textContent = 'Порядок команд';
			contentRoot.appendChild(heading);
			const list = document.createElement('div');
			list.className = 'struct-list';
			contentRoot.appendChild(list);
			orderEntries.forEach(function (entry, index) {
				const item = document.createElement('div');
				item.className = 'struct-item ci-command';
				const name = document.createElement('span');
				name.className = 'struct-item-name';
				name.title = entry.command;
				name.textContent = commandCaption(entry.command);
				item.appendChild(name);
				const group = document.createElement('span');
				group.className = 'struct-item-syn ref-selected-mode';
				group.textContent = commandGroupCaption(entry.group);
				item.appendChild(group);
				if (!readonly) {
					item.appendChild(
						moveButtons(index, orderEntries.length, function (from, to) {
							if (!editedCommandOrder) {
								editedCommandOrder = model_.order.map((row) => ({ command: row.command, group: row.group }));
							}
							const swap = editedCommandOrder[from];
							editedCommandOrder[from] = editedCommandOrder[to];
							editedCommandOrder[to] = swap;
							renderCommandInterfaceTab();
							renderSaveBar();
						})
					);
				}
				list.appendChild(item);
			});
		}
		reorderableSection(
			'Порядок подсистем',
			editedSubsystemsOrder || model_.subsystemsOrder,
			function (ref) {
				const parts = String(ref).split('.');
				return parts[parts.length - 1] || ref;
			},
			function (next) {
				editedSubsystemsOrder = next;
			}
		);
		reorderableSection(
			'Порядок групп',
			editedGroupsOrder || model_.groupsOrder,
			commandGroupCaption,
			function (next) {
				editedGroupsOrder = next;
			}
		);

		/** Список строк со стрелками: порядок правится, содержимое не меняется. */
		function reorderableSection(title, values, captionOf, apply) {
			if (values.length === 0) {
				return;
			}
			const heading = document.createElement('div');
			heading.className = 'section-title section-title-spaced';
			heading.textContent = title;
			contentRoot.appendChild(heading);
			const list = document.createElement('div');
			list.className = 'struct-list';
			contentRoot.appendChild(list);
			values.forEach(function (value, index) {
				const item = document.createElement('div');
				item.className = 'struct-item';
				const name = document.createElement('span');
				name.className = 'struct-item-name';
				name.title = value;
				name.textContent = captionOf(value);
				item.appendChild(name);
				if (!readonly) {
					item.appendChild(
						moveButtons(index, values.length, function (from, to) {
							const next = values.slice();
							const swap = next[from];
							next[from] = next[to];
							next[to] = swap;
							apply(next);
							renderCommandInterfaceTab();
							renderSaveBar();
						})
					);
				}
				list.appendChild(item);
			});
		}
	}

	/** Служебные сегменты пути права: в подписи остаются только имена. */
	const RIGHT_PATH_TOKENS = new Set([
		'Attribute',
		'StandardAttribute',
		'TabularSection',
		'StandardTabularSection',
		'Dimension',
		'Resource',
		'Command',
		'Form',
		'Template',
		'EnumValue',
		'AddressingAttribute',
		'AccountingFlag',
		'ExtDimensionAccountingFlag',
		'Recalculation',
		'Operation',
		'Field',
		'Table',
		'Cube',
		'DimensionTable',
		'URLTemplate',
	]);

	/** «Catalog.Номенклатура.Attribute.Артикул» → «Справочник: Номенклатура.Артикул». */
	function roleObjectCaption(name) {
		const parts = String(name).split('.');
		if (parts.length < 2) {
			return objectKindLabel(parts[0]) || name;
		}
		const label = objectKindLabel(parts[0]);
		const names = parts.slice(1).filter((part) => !RIGHT_PATH_TOKENS.has(part));
		return (label ? label + ': ' : parts[0] + '.') + names.join('.');
	}

	/** Колонки кросс-таблицы прав: имя в файле и короткая подпись шапки. */
	const RIGHT_COLUMNS = [
		['Read', 'Чтение'],
		['Insert', 'Добавление'],
		['Update', 'Изменение'],
		['Delete', 'Удаление'],
		['Posting', 'Проведение'],
		['UndoPosting', 'Отмена проведения'],
		['View', 'Просмотр'],
		['Edit', 'Редактирование'],
		['Use', 'Использование'],
		['InteractiveInsert', 'Инт. добавление'],
		['InteractiveDelete', 'Инт. удаление'],
		['InteractiveSetDeletionMark', 'Пометка удаления'],
		['InteractiveClearDeletionMark', 'Снятие пометки'],
		['InteractiveDeleteMarked', 'Удаление помеченных'],
		['InputByString', 'Ввод по строке'],
		['TotalsControl', 'Управление итогами'],
	];

	/** Строк в таблице за раз: дальше просят уточнить фильтр. */
	const RIGHTS_ROW_CAP = 1000;

	/** Состояние фильтров вкладки прав: живёт, пока открыта панель. */
	const rightsFilter = { query: '', showAll: false, tag: '' };

	let attributeRequest = 0;
	window.addEventListener('message', function (event) {
		const msg = event.data;
		const role = model.roleRights;
		if (msg?.type !== 'roleAttributes' || !role || msg.request !== role.attributeRequest) {
			return;
		}
		role.attributes = msg.names || [];
		role.attributeError = msg.error;
		if (activeTabId === 'roleRights' && rightsFilter.showAll) {
			const filter = contentRoot.querySelector('.list-filter:focus');
			renderContent();
			if (filter) {
				const input = contentRoot.querySelector('.list-filter');
				input.focus({ preventScroll: true });
				input.setSelectionRange(filter.selectionStart, filter.selectionEnd);
			}
		}
	});

	/** Права роли: кросс-таблица, строки - объекты конфигурации, колонки - права. */
	function renderRoleRightsTab() {
		if (!contentRoot) {
			return;
		}
		const model_ = model.roleRights;
		const labels = platformLabels();
		if (!model_ || !labels.rightsByKind || !labels.requiresByKind) {
			contentRoot.innerHTML = '<div class="empty">Не удалось прочитать права роли.</div>';
			return;
		}
		const state = window.metadataObjectRights.role(model_.objects, labels, editedRoleRights, roleFlagChecked);
		const readonly = !editable || editable.readonly === true;
		contentRoot.textContent = '';

		const flags = document.createElement('div');
		flags.className = 'struct-list';
		const flagRows = [
			['setForNewObjects', 'Устанавливать права для новых объектов'],
			['setForAttributesByDefault', 'Устанавливать права для реквизитов и табличных частей по умолчанию'],
			['independentRightsOfChildObjects', 'Независимые права подчиненных объектов'],
		];
		for (const pair of flagRows) {
			const item = document.createElement('div');
			item.className = 'struct-item';
			const label = document.createElement('label');
			label.className = 'rights-toggle struct-item-name';
			const box = document.createElement('input');
			box.type = 'checkbox';
			box.checked = roleFlagChecked(pair[0]);
			box.disabled = readonly;
			box.addEventListener('change', function () {
				toggleRoleFlag(pair[0], box.checked);
				if (pair[0] === 'setForNewObjects' || pair[0] === 'setForAttributesByDefault') {
					state.refreshDependencies();
					renderTable();
				}
				renderSaveBar();
			});
			label.appendChild(box);
			label.appendChild(document.createTextNode(' ' + pair[1]));
			item.appendChild(label);
			flags.appendChild(item);
		}
		contentRoot.appendChild(flags);

		const rows = [];
		const known = new Set();
		function addRow(name, implicit = false) {
			const key = name.toLowerCase();
			if (known.has(key)) {
				return;
			}
			known.add(key);
			const row = state.row(name);
			row.implicit = implicit;
			row.caption = roleObjectCaption(name);
			rows.push(row);
		}

		const allObjects = model_.allObjects || {};
		const tags = Object.keys(allObjects).sort(function (a, b) {
			return roleObjectCaption(a + '.x').localeCompare(roleObjectCaption(b + '.x'), 'ru');
		});
		for (const tag of tags) {
			for (const name of allObjects[tag]) {
				addRow(tag + '.' + name);
			}
		}
		for (const object of model_.objects) {
			addRow(object.name);
		}
		for (const name of model_.attributes || []) {
			addRow(name, true);
		}

		const controls = document.createElement('div');
		controls.className = 'rights-controls';
		const filter = document.createElement('input');
		filter.type = 'text';
		filter.className = 'list-filter';
		filter.placeholder = 'Фильтр по списку...';
		filter.value = rightsFilter.query;
		controls.appendChild(filter);
		const toggle = document.createElement('label');
		toggle.className = 'rights-toggle';
		const toggleBox = document.createElement('input');
		toggleBox.type = 'checkbox';
		toggleBox.checked = rightsFilter.showAll;
		toggle.appendChild(toggleBox);
		toggle.appendChild(document.createTextNode(' Все объекты'));
		controls.appendChild(toggle);
		const tagSelect = document.createElement('select');
		const anyOption = document.createElement('option');
		anyOption.value = '';
		anyOption.textContent = 'Все виды';
		tagSelect.appendChild(anyOption);
		for (const tag of tags) {
			const option = document.createElement('option');
			option.value = tag;
			option.textContent = roleObjectCaption(tag + '.x').replace(/: .*$/, '');
			tagSelect.appendChild(option);
		}
		tagSelect.value = rightsFilter.tag;
		controls.appendChild(tagSelect);
		contentRoot.appendChild(controls);

		const box = document.createElement('div');
		box.className = 'rights-table-box';
		contentRoot.appendChild(box);
		const note = document.createElement('div');
		note.className = 'empty';
		contentRoot.appendChild(note);

		function renderTable() {
			if (rightsFilter.showAll && !model_.attributeRequest && vscodeApi) {
				model_.attributeRequest = ++attributeRequest;
				vscodeApi.postMessage({ type: 'loadRoleAttributes', request: model_.attributeRequest });
			}
			const needle = rightsFilter.query.trim().toLowerCase();
			const visible = [];
			for (const row of rows) {
				if (!rightsFilter.showAll && (row.implicit
					? !row.rights.some((right) => editedRoleRights.has(row.name + ' ' + right))
					: !state.hasRights(row))) {
					continue;
				}
				if (rightsFilter.tag && row.tag !== rightsFilter.tag) {
					continue;
				}
				if (needle && !row.caption.toLowerCase().includes(needle) && !row.name.toLowerCase().includes(needle)) {
					continue;
				}
				visible.push(row);
				if (visible.length >= RIGHTS_ROW_CAP) {
					break;
				}
			}
			box.textContent = '';
			note.textContent = rightsFilter.showAll && model_.attributeRequest
				? model_.attributeError || (model_.attributes ? '' : 'Загрузка реквизитов…')
				: '';
			if (visible.length === 0) {
				if (note.textContent) {
					return;
				}
				note.textContent = rightsFilter.showAll
					? 'Ничего не найдено: уточните фильтр.'
					: 'Выданных прав нет. Флажок «Все объекты» показывает всю конфигурацию.';
				return;
			}
			if (!note.textContent && visible.length >= RIGHTS_ROW_CAP) {
				note.textContent = 'Показаны первые ' + RIGHTS_ROW_CAP + ' строк: уточните фильтр.';
			}
			const table = document.createElement('table');
			table.className = 'rights-table';
			const thead = document.createElement('thead');
			const head = document.createElement('tr');
			const objectTh = document.createElement('th');
			objectTh.className = 'rights-object-col';
			objectTh.textContent = 'Объект';
			head.appendChild(objectTh);
			for (const column of RIGHT_COLUMNS) {
				const th = document.createElement('th');
				th.textContent = column[1];
				th.title = rightLabel(column[0]);
				head.appendChild(th);
			}
			thead.appendChild(head);
			table.appendChild(thead);
			const tbody = document.createElement('tbody');
			for (const row of visible) {
				const tr = document.createElement('tr');
				const nameTd = document.createElement('td');
				nameTd.className = 'rights-object-col';
				nameTd.title = row.name;
				nameTd.textContent = row.caption;
				tr.appendChild(nameTd);
				for (const [right] of RIGHT_COLUMNS) {
					const td = document.createElement('td');
					tr.appendChild(td);
					if (!row.rights.includes(right)) {
						continue;
					}
					const input = document.createElement('input');
					input.type = 'checkbox';
					input.checked = state.checked(row, right);
					input.disabled = readonly;
					input.setAttribute('aria-label', row.caption + ', ' + rightLabel(right));
					input.addEventListener('change', function () {
						state.toggle(row, right, input.checked);
						renderTable();
						renderSaveBar();
					});
					td.appendChild(input);
				}
				tbody.appendChild(tr);
			}
			table.appendChild(tbody);
			box.appendChild(table);
			// Права вне колонок (редкие) остаются видны подсказкой
			const extras = [];
			for (const row of visible) {
				for (const name of row.values.keys()) {
					if (state.checked(row, name) && !RIGHT_COLUMNS.some(([right]) => right === name)) {
						extras.push(row.caption + ': ' + rightLabel(name));
					}
				}
			}
			if (extras.length > 0 && !note.textContent) {
				note.textContent = 'Вне таблицы: ' + extras.slice(0, 6).join('; ') + (extras.length > 6 ? '…' : '');
			}
		}

		filter.addEventListener('input', function () {
			rightsFilter.query = filter.value || '';
			renderTable();
		});
		toggleBox.addEventListener('change', function () {
			rightsFilter.showAll = toggleBox.checked;
			renderTable();
		});
		tagSelect.addEventListener('change', function () {
			rightsFilter.tag = tagSelect.value;
			renderTable();
		});
		renderTable();
	}

	/** Права ролей на объект: приходят от расширения, когда вкладку открыли. */
	const objectRightsState = { model: null, loading: false, error: '' };

	/** Состояние фильтров вкладки прав ролей: живёт, пока открыта панель. */
	const objectRightsView = { query: '', onlyGranted: true, selected: '' };

	/** Изменённые права ролей на объект: «роль право» → выдано. */
	const editedObjectRights = new Map();

	function requestObjectRights() {
		if (!vscodeApi || objectRightsState.loading) {
			return;
		}
		objectRightsState.loading = true;
		objectRightsState.error = '';
		vscodeApi.postMessage({ type: 'loadObjectRights' });
	}

	window.addEventListener('message', function (event) {
		const msg = event.data;
		if (!msg || msg.type !== 'objectRights') {
			return;
		}
		objectRightsState.loading = false;
		objectRightsState.model = msg.model || null;
		objectRightsState.error = msg.model ? '' : String(msg.error || 'Не удалось прочитать права ролей.');
		const tab = tabs.find((item) => item.id === activeTabId);
		if (tab && tab.render === 'objectRights') {
			renderContent();
		}
	});

	function objectRightKey(role, right) {
		return role + ' ' + right;
	}

	function objectRightBaseline(role, right) {
		return role.granted.includes(right);
	}

	function objectRightChecked(role, right) {
		const key = objectRightKey(role.name, right);
		return editedObjectRights.has(key) ? editedObjectRights.get(key) : objectRightBaseline(role, right);
	}

	/** Право тянет за собой те, без которых не действует, а снятое снимает зависящие. */
	function toggleObjectRight(role, right, value) {
		const { requires } = objectRightsState.model;
		for (const name of window.metadataObjectRights.linked(requires, right, value)) {
			const key = objectRightKey(role.name, name);
			if (value === objectRightBaseline(role, name)) {
				editedObjectRights.delete(key);
			} else {
				editedObjectRights.set(key, value);
			}
		}
	}

	function roleCaption(role) {
		return role.synonym || role.name;
	}

	/** Роль с правами или ограничениями на объект либо с неотправленной правкой: снятый флажок не прячет строку. */
	function roleHasRights(role) {
		if (role.granted.length > 0 || Object.keys(role.restrictions || {}).length > 0) {
			return true;
		}
		const prefix = role.name + ' ';
		return [...editedObjectRights.keys()].some((key) => key.startsWith(prefix));
	}

	/**
	 * Путь подчинённого из пар «вид.имя» одними именами: «TabularSection.Состав.Attribute.Количество» → «Состав.Количество».
	 * Стандартные реквизиты и стандартные табличные части названы подписями:
	 * «StandardTabularSection.ExtDimensionTypes.StandardAttribute.TurnoversOnly» → «Виды субконто.Только обороты».
	 */
	function childCaption(name, captions) {
		const parts = String(name).split('.');
		const out = [];
		let section = null;
		for (let i = 0; i + 1 < parts.length; i += 2) {
			const kind = parts[i];
			const item = parts[i + 1];
			if (kind === 'StandardAttribute') {
				const labels = i === 0 ? captions.standardAttributes : section && section.standardAttributes;
				out.push((labels && labels[item]) || item);
				continue;
			}
			if (i === 0 && (kind === 'TabularSection' || kind === 'StandardTabularSection')) {
				const sections = kind === 'TabularSection' ? captions.tabularSections : captions.standardTabularSections;
				section = (sections && sections[item]) || null;
			}
			out.push(kind === 'StandardTabularSection' && section && section.caption ? section.caption : item);
		}
		return out.length > 0 ? out.join('.') : String(name);
	}

	/** Права ролей на объект: строки - роли, колонки - права вида, внизу ограничения выбранной роли. */
	function renderObjectRightsTab(captions) {
		if (!contentRoot) {
			return;
		}
		const model_ = objectRightsState.model;
		if (!model_) {
			if (!objectRightsState.loading && !objectRightsState.error) {
				requestObjectRights();
			}
			contentRoot.innerHTML = objectRightsState.error
				? '<div class="empty">Права ролей не прочитаны: ' + escapeHtml(objectRightsState.error) + '</div>'
				: '<div class="empty">Читаем права ролей…</div>';
			return;
		}
		const rights = Array.isArray(model_.rights) ? model_.rights : [];
		const roles = (Array.isArray(model_.roles) ? model_.roles : []).slice().sort(function (a, b) {
			return roleCaption(a).localeCompare(roleCaption(b), 'ru');
		});
		// Права пишутся в файлы ролей: правку закрывает поддержка роли, а не объекта
		const canEdit = Boolean(editable) && model_.editable === true;
		contentRoot.textContent = '';

		const controls = document.createElement('div');
		controls.className = 'rights-controls';
		const filter = document.createElement('input');
		filter.type = 'text';
		filter.className = 'list-filter';
		filter.placeholder = 'Поиск роли';
		filter.value = objectRightsView.query;
		controls.appendChild(filter);
		const toggle = document.createElement('label');
		toggle.className = 'rights-toggle';
		const toggleBox = document.createElement('input');
		toggleBox.type = 'checkbox';
		toggleBox.checked = objectRightsView.onlyGranted;
		toggle.appendChild(toggleBox);
		toggle.appendChild(document.createTextNode(' Только роли с правами'));
		controls.appendChild(toggle);
		const counter = document.createElement('span');
		counter.className = 'object-rights-counter';
		controls.appendChild(counter);
		const legend = document.createElement('span');
		legend.className = 'object-rights-legend';
		legend.textContent = 'Устанавливает права для новых объектов';
		controls.appendChild(legend);
		contentRoot.appendChild(controls);

		const locked = roles.filter((role) => role.readonlyReason).length;
		const readonlyNote = canEdit && locked > 0
			? 'Роли на поддержке без возможности изменения открыты только на просмотр: ' + locked + ' из ' + roles.length + '.'
			: '';
		if (readonlyNote) {
			const note = document.createElement('div');
			note.className = 'empty';
			note.textContent = readonlyNote;
			contentRoot.appendChild(note);
		}

		const box = document.createElement('div');
		box.className = 'rights-table-box object-rights-box';
		contentRoot.appendChild(box);
		const detail = document.createElement('div');
		detail.className = 'object-rights-detail';
		contentRoot.appendChild(detail);

		function renderDetail() {
			detail.textContent = '';
			const role = roles.find((item) => item.name === objectRightsView.selected);
			if (!role) {
				detail.appendChild(emptyNote('Выберите роль, чтобы увидеть ограничения доступа к данным и права подчинённых.'));
				return;
			}
			const title = document.createElement('div');
			title.className = 'object-rights-detail-title';
			title.textContent = roleCaption(role) + (role.synonym ? ' (' + role.name + ')' : '');
			detail.appendChild(title);
			const restricted = Object.keys(role.restrictions || {});
			if (restricted.length > 0) {
				detail.appendChild(sectionTitle('Ограничения доступа к данным'));
				for (const right of restricted) {
					// Ограничение остаётся записанным и у снятого права
					const granted = objectRightChecked(role, right);
					for (const restriction of role.restrictions[right]) {
						const item = document.createElement('div');
						item.className = 'object-rights-restriction';
						const head = document.createElement('div');
						head.className = 'object-rights-restriction-head';
						const fields = Array.isArray(restriction.fields) && restriction.fields.length > 0
							? restriction.fields.join(', ')
							: 'Другие поля';
						head.textContent = rightLabel(right) + ': ' + fields;
						if (!granted) {
							const off = document.createElement('span');
							off.className = 'object-rights-restriction-off';
							off.textContent = 'право не выдано';
							head.appendChild(off);
						}
						item.appendChild(head);
						const text = document.createElement('pre');
						text.className = 'object-rights-condition';
						text.textContent = restriction.condition || '';
						item.appendChild(text);
						detail.appendChild(item);
					}
				}
			}
			const children = Array.isArray(role.children) ? role.children : [];
			if (children.length > 0) {
				detail.appendChild(sectionTitle('Права подчинённых'));
				for (const child of children) {
					const line = document.createElement('div');
					line.className = 'object-rights-child';
					const parts = Object.keys(child.rights || {}).map(function (right) {
						return rightLabel(right) + ': ' + (child.rights[right] ? 'да' : 'нет');
					});
					line.textContent = childCaption(child.name, captions) + ' - ' + parts.join(', ');
					detail.appendChild(line);
				}
			}
			if (restricted.length === 0 && children.length === 0) {
				detail.appendChild(emptyNote('Ограничений доступа и прав подчинённых у роли нет.'));
			}
		}

		function emptyNote(text) {
			const note = document.createElement('div');
			note.className = 'empty';
			note.textContent = text;
			return note;
		}

		function sectionTitle(text) {
			const heading = document.createElement('div');
			heading.className = 'object-rights-section';
			heading.textContent = text;
			return heading;
		}

		function renderMatrix() {
			const needle = objectRightsView.query.trim().toLowerCase();
			const visible = roles.filter(function (role) {
				if (objectRightsView.onlyGranted && !roleHasRights(role)) {
					return false;
				}
				return !needle
					|| roleCaption(role).toLowerCase().includes(needle)
					|| role.name.toLowerCase().includes(needle);
			});
			counter.textContent = 'Ролей: ' + visible.length + ' из ' + roles.length;
			legend.hidden = !visible.some((role) => role.setForNewObjects);
			box.textContent = '';
			if (visible.length === 0) {
				let text = 'Ничего не найдено.';
				if (roles.length === 0) {
					text = 'В конфигурации нет ролей.';
				} else if (!needle && objectRightsView.onlyGranted) {
					text = 'Ролей с правами на объект нет. Снимите флажок, чтобы выдать права другой роли.';
				}
				box.appendChild(emptyNote(text));
				return;
			}
			const table = document.createElement('table');
			table.className = 'rights-table object-rights-table';
			const head = document.createElement('tr');
			const roleTh = document.createElement('th');
			roleTh.className = 'rights-object-col';
			roleTh.textContent = 'Роль';
			head.appendChild(roleTh);
			for (const right of rights) {
				const th = document.createElement('th');
				const label = document.createElement('div');
				label.className = 'object-rights-head';
				label.textContent = rightLabel(right);
				th.title = rightLabel(right);
				th.appendChild(label);
				head.appendChild(th);
			}
			const thead = document.createElement('thead');
			thead.appendChild(head);
			table.appendChild(thead);
			const tbody = document.createElement('tbody');
			for (const role of visible) {
				const tr = document.createElement('tr');
				tr.className = (role.setForNewObjects ? 'object-rights-new' : '')
					+ (role.name === objectRightsView.selected ? ' is-selected' : '');
				const nameTd = document.createElement('td');
				nameTd.className = 'rights-object-col';
				nameTd.textContent = roleCaption(role);
				nameTd.title = role.readonlyReason ? role.name + '\n' + role.readonlyReason : role.name;
				tr.appendChild(nameTd);
				const rowEditable = canEdit && !role.readonlyReason;
				let rowChanged = false;
				for (const right of rights) {
					const td = document.createElement('td');
					if (editedObjectRights.has(objectRightKey(role.name, right))) {
						td.className = 'object-rights-changed';
						rowChanged = true;
					}
					const input = document.createElement('input');
					input.type = 'checkbox';
					input.checked = objectRightChecked(role, right);
					input.disabled = !rowEditable;
					input.title = rightLabel(right);
					input.addEventListener('change', function () {
						toggleObjectRight(role, right, input.checked);
						renderMatrix();
						renderDetail();
						renderSaveBar();
					});
					td.appendChild(input);
					if (role.restrictions && role.restrictions[right]) {
						const mark = document.createElement('span');
						mark.className = 'object-rights-rls';
						mark.textContent = '•';
						mark.title = input.checked
							? 'Есть ограничение доступа к данным'
							: 'Есть ограничение доступа к данным, право не выдано';
						td.appendChild(mark);
					}
					tr.appendChild(td);
				}
				if (rowChanged) {
					nameTd.classList.add('object-rights-role-changed');
				}
				tr.addEventListener('click', function (event) {
					if (event.target instanceof HTMLInputElement) {
						return;
					}
					objectRightsView.selected = role.name;
					for (const other of tbody.querySelectorAll('tr.is-selected')) {
						other.classList.remove('is-selected');
					}
					tr.classList.add('is-selected');
					renderDetail();
				});
				tbody.appendChild(tr);
			}
			table.appendChild(tbody);
			box.appendChild(table);
		}

		filter.addEventListener('input', function () {
			objectRightsView.query = filter.value || '';
			renderMatrix();
		});
		toggleBox.addEventListener('change', function () {
			objectRightsView.onlyGranted = toggleBox.checked;
			renderMatrix();
		});
		renderMatrix();
		renderDetail();
	}

	/** Состав объекта деревом с флажками: секции, группы по видам, реквизиты отдельным списком. */
	function renderRefContentTab() {
		if (!contentRoot) {
			return;
		}
		const refContent = model.refContent;
		const sections = refContent && Array.isArray(refContent.sections) ? refContent.sections : [];
		if (sections.length === 0) {
			contentRoot.innerHTML = '<div class="empty">Нет данных.</div>';
			return;
		}
		const readonly = !editable || editable.readonly === true;
		contentRoot.textContent = '';
		const filter = document.createElement('input');
		filter.type = 'text';
		filter.className = 'list-filter';
		filter.placeholder = 'Фильтр по списку...';
		contentRoot.appendChild(filter);
		const panes = renderSplitPanes();
		contentRoot.appendChild(panes.split);

		const labelByTag = new Map();
		for (const section of sections) {
			for (const group of section.groups) {
				labelByTag.set(group.tag, group.label);
			}
		}

		/** Служебные сегменты пути выгрузки: в подписи остаются только имена. */
		const PATH_TOKENS = new Set([
			'Attribute',
			'TabularSection',
			'Dimension',
			'Resource',
			'Command',
			'Form',
			'Template',
			'Column',
			'AccountingFlag',
			'ExtDimensionAccountingFlag',
			'AddressingAttribute',
			'EnumValue',
			'Recalculation',
			'StandardAttribute',
			'Operation',
			'URLTemplate',
		]);

		const KIND_LABEL_BY_TAG = new Map([
			['Subsystem', 'Подсистема'],
			['CommonModule', 'Общий модуль'],
			['CommonForm', 'Общая форма'],
			['CommonCommand', 'Общая команда'],
			['CommonAttribute', 'Общий реквизит'],
			['SessionParameter', 'Параметр сеанса'],
			['Role', 'Роль'],
			['Constant', 'Константа'],
			['Catalog', 'Справочник'],
			['Document', 'Документ'],
			['Enum', 'Перечисление'],
			['Report', 'Отчёт'],
			['DataProcessor', 'Обработка'],
			['ChartOfCharacteristicTypes', 'План видов характеристик'],
			['ChartOfAccounts', 'План счетов'],
			['ChartOfCalculationTypes', 'План видов расчёта'],
			['InformationRegister', 'Регистр сведений'],
			['AccumulationRegister', 'Регистр накопления'],
			['AccountingRegister', 'Регистр бухгалтерии'],
			['CalculationRegister', 'Регистр расчёта'],
			['ExchangePlan', 'План обмена'],
			['BusinessProcess', 'Бизнес-процесс'],
			['Task', 'Задача'],
			['FilterCriterion', 'Критерий отбора'],
			['DocumentJournal', 'Журнал документов'],
			['Sequence', 'Последовательность'],
			['DocumentNumerator', 'Нумератор документов'],
			['FunctionalOption', 'Функциональная опция'],
			['FunctionalOptionsParameter', 'Параметр функциональных опций'],
			['SettingsStorage', 'Хранилище настроек'],
			['WebService', 'Web-сервис'],
			['HTTPService', 'HTTP-сервис'],
			['IntegrationService', 'Сервис интеграции'],
			['CommonTemplate', 'Общий макет'],
			['CommonPicture', 'Общая картинка'],
			['CommandGroup', 'Группа команд'],
			['XDTOPackage', 'XDTO-пакет'],
			['WSReference', 'WS-ссылка'],
			['Style', 'Стиль'],
			['StyleItem', 'Элемент стиля'],
			['Language', 'Язык'],
			['Interface', 'Интерфейс'],
			['Bot', 'Бот'],
			['WebSocketClient', 'WebSocket-клиент'],
			['DefinedType', 'Определяемый тип'],
			['EventSubscription', 'Подписка на событие'],
			['ScheduledJob', 'Регламентное задание'],
			['ExternalDataSource', 'Внешний источник данных'],
			['ExternalReport', 'Внешний отчёт'],
			['ExternalDataProcessor', 'Внешняя обработка'],
		]);

		/** «Document._Демо.TabularSection.Счета.Attribute.Счет» → «Документ: _Демо.Счета.Счет». */
		function refCaption(ref) {
			const parts = String(ref).split('.');
			if (parts.length < 2) {
				return ref;
			}
			const label = labelByTag.get(parts[0]) || KIND_LABEL_BY_TAG.get(parts[0]);
			const names = parts.slice(1).filter((part) => !PATH_TOKENS.has(part));
			return (label ? label + ': ' : parts[0] + '.') + names.join('.');
		}

		const rerenderSelected = [];

		function renderSection(section) {
			if (sections.length > 1) {
				const heading = document.createElement('div');
				heading.className = 'section-title section-title-spaced';
				heading.textContent = section.title;
				panes.top.appendChild(heading);
			}
			const tree = document.createElement('div');
			tree.className = 'subsys-tree';
			panes.top.appendChild(tree);
			const selectedTitle = document.createElement('div');
			selectedTitle.className = 'split-title';
			const selectedList = document.createElement('div');
			selectedList.className = 'struct-list';
			panes.bottom.append(selectedTitle, selectedList);
			const rowByRef = new Map();

			function currentRefs() {
				const refs = new Set(Array.isArray(section.refs) ? section.refs : []);
				for (const [key, edit] of editedContent.entries()) {
					const space = key.indexOf(' ');
					if (key.slice(0, space) !== section.key) {
						continue;
					}
					const ref = key.slice(space + 1);
					if (edit.member) {
						refs.add(ref);
					} else {
						refs.delete(ref);
					}
				}
				return [...refs].sort((a, b) => a.localeCompare(b, 'ru'));
			}

			function renderSelected() {
				const refs = currentRefs();
				const caption = sections.length > 1 ? section.title : 'Входит в состав';
				selectedTitle.textContent = caption + ' (' + refs.length + ')';
				selectedList.textContent = '';
				if (refs.length === 0) {
					selectedList.appendChild(splitListEmpty());
					return;
				}
				for (const ref of refs) {
					const row = rowByRef.get(ref);
					const item = splitListItem([refCaption(ref)], row ? () => reveal(row) : null);
					if (section.modes) {
						const edit = contentEdit(section, ref);
						const option = section.modes.options.find((candidate) => candidate.value === edit.mode);
						const mode = document.createElement('span');
						mode.className = 'struct-item-syn ref-selected-mode';
						mode.textContent = option ? option.label : edit.mode;
						item.appendChild(mode);
					}
					selectedList.appendChild(item);
				}
			}
			rerenderSelected.push(renderSelected);

			function refRow(ref, name) {
				const current = contentEdit(section, ref);
				const row = createMembershipRow({
					name,
					member: current.member,
					mode: current.mode,
					modeOptions: section.modes?.options,
					readonly,
					onChange(member, mode) {
						setContentEdit(section, ref, member, mode);
						renderSelected();
						renderSaveBar();
					},
				});
				rowByRef.set(ref, row);
				return row;
			}

			function groupBlock(title, rows, expanded) {
				const wrap = document.createElement('div');
				wrap.className = 'subsys-node';
				wrap.dataset.name = '';
				const head = document.createElement('div');
				head.className = 'subsys-row';
				const twist = document.createElement('span');
				twist.className = 'subsys-twist clickable';
				head.appendChild(twist);
				const caption = document.createElement('span');
				caption.className = 'subsys-group-title';
				caption.textContent = title;
				head.appendChild(caption);
				wrap.appendChild(head);
				const childrenBox = document.createElement('div');
				childrenBox.className = 'subsys-children';
				for (const row of rows) {
					childrenBox.appendChild(row);
				}
				wrap.appendChild(childrenBox);
				const setState = (collapsed) => {
					childrenBox.classList.toggle('collapsed', collapsed);
					twist.textContent = collapsed ? '▸' : '▾';
				};
				setState(!expanded);
				const toggle = () => setState(!childrenBox.classList.contains('collapsed'));
				twist.addEventListener('click', toggle);
				caption.addEventListener('click', toggle);
				return wrap;
			}

			for (const group of section.groups) {
				const rows = group.names.map((name) => refRow(group.tag + '.' + name, name));
				// Раскрыта группа, где уже есть отмеченные: остальное свёрнуто, иначе список неподъёмный
				const expanded =
					section.groups.length === 1 ||
					group.names.some((name) => contentChecked(section, group.tag + '.' + name));
				tree.appendChild(groupBlock(group.label, rows, expanded));
			}
			if (Array.isArray(section.extras) && section.extras.length > 0) {
				const rows = section.extras.map((ref) => refRow(ref, refCaption(ref)));
				tree.appendChild(groupBlock('Отдельные реквизиты', rows, true));
			}
			renderSelected();
			return tree;
		}

		const trees = sections.map((section) => renderSection(section));

		function reveal(row) {
			if (row.closest('.subsys-node.hidden')) {
				filter.value = '';
				applyFilter();
			}
			revealTreeNode(row);
		}

		filter.addEventListener('input', applyFilter);

		function applyFilter() {
			const needle = String(filter.value || '').trim().toLowerCase();
			for (const tree of trees) {
				for (const groupEl of tree.querySelectorAll(':scope > .subsys-node')) {
					const childrenBox = groupEl.querySelector(':scope > .subsys-children');
					let any = false;
					for (const row of childrenBox.querySelectorAll(':scope > .subsys-node')) {
						const visible = !needle || row.dataset.name.includes(needle);
						row.classList.toggle('hidden', !visible);
						if (visible) {
							any = true;
						}
					}
					groupEl.classList.toggle('hidden', Boolean(needle) && !any);
					if (needle && any) {
						childrenBox.classList.remove('collapsed');
						const twist = groupEl.querySelector(':scope > .subsys-row > .subsys-twist');
						twist.textContent = '▾';
					}
				}
			}
		}
	}

	function renderOverview() {
		if (!contentRoot) {
			return;
		}
		const mainFields = [
			{ label: 'Вид', value: model.objectKindLabel || model.objectKind || model.objectType || '' },
			{ label: 'Имя', value: model.internalName || '' },
			{ label: 'Синоним', value: model.synonym || '' },
			{ label: 'Комментарий', value: model.comment || '' },
		];
		const locationFields = [{ label: 'XML файл', value: model.objectXmlPath || '' }];
		contentRoot.innerHTML = `
			<div class="section-title">Основные</div>
			<div class="overview-grid">${mainFields
			.map(
				(field) => `<div class="field">
						<div class="field-label">${escapeHtml(field.label)}</div>
						<div class="field-value">${escapeHtml(toDisplayText(field.value))}</div>
					</div>`
			)
			.join('')}</div>
			<div class="section-title section-title-spaced">Расположение</div>
			<div class="overview-grid">${locationFields
				.map(
					(field) => `<div class="field">
						<div class="field-label">${escapeHtml(field.label)}</div>
						<div class="field-value">${escapeHtml(toDisplayText(field.value))}</div>
					</div>`
				)
				.join('')}</div>`;
	}

	/** Вид объекта приглушённым текстом после имени: имя всегда читается первым. */
	function refItemHintHtml(option) {
		if (!option || !option.hint) {
			return '';
		}
		return ` <span class="edit-ref-item-hint">${escapeHtml(option.hint)}</span>`;
	}

	/** Подбор группируем по виду объекта, если он задан. */
	// Уточнение вида (общая форма, значение из файла) идёт заголовком группы: иначе одинаковые
	// имена из разных мест выглядят одним и тем же вариантом.
	function selectOptionsHtml(options, current) {
		const optionHtml = (option) =>
			`<option value="${escapeHtml(option.value)}"${option.value === current ? ' selected' : ''}>${escapeHtml(
				option.label
			)}</option>`;
		const flat = options.filter((option) => !option.hint);
		const groups = [];
		for (const option of options) {
			if (!option.hint) {
				continue;
			}
			let group = groups.find((item) => item.hint === option.hint);
			if (!group) {
				group = { hint: option.hint, options: [] };
				groups.push(group);
			}
			group.options.push(option);
		}
		return [
			...flat.map(optionHtml),
			...groups.map(
				(group) => `<optgroup label="${escapeHtml(group.hint)}">${group.options.map(optionHtml).join('')}</optgroup>`
			),
		].join('');
	}

	function refAddOptionsHtml(options) {
		const flat = options.filter((option) => !option.hint);
		const groups = [];
		for (const option of options) {
			if (!option.hint) {
				continue;
			}
			let group = groups.find((item) => item.hint === option.hint);
			if (!group) {
				group = { hint: option.hint, options: [] };
				groups.push(group);
			}
			group.options.push(option);
		}
		const optionHtml = (option) => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`;
		return [
			...flat.map(optionHtml),
			...groups.map(
				(group) => `<optgroup label="${escapeHtml(group.hint)}">${group.options.map(optionHtml).join('')}</optgroup>`
			),
		].join('');
	}

	// Примитивные типы: значение — как в XML, подпись — как в конфигураторе.
	const PRIMITIVE_TYPES = [
		{ value: 'xs:string', label: 'Строка' },
		{ value: 'xs:decimal', label: 'Число' },
		{ value: 'xs:dateTime', label: 'Дата' },
		{ value: 'xs:boolean', label: 'Булево' },
		{ value: 'v8:ValueStorage', label: 'Хранилище значения' },
		{ value: 'v8:UUID', label: 'Уникальный идентификатор' },
	];

	const TYPE_DEFAULT_QUALIFIERS = {
		'xs:string': { stringQualifiers: { length: '10', allowedLength: 'VARIABLE' } },
		'xs:decimal': { numberQualifiers: { digits: '10', fractionDigits: '0', allowedSign: 'ANY' } },
		'xs:dateTime': { dateQualifiers: { dateFractions: 'DATE' } },
	};

	function primitiveTypeOf(value) {
		if (!value || !Array.isArray(value.types) || value.types.length !== 1) {
			return '';
		}
		const type = value.types[0];
		return PRIMITIVE_TYPES.some((option) => option.value === type) ? type : '';
	}

	/** Типы значения списком: пусто - платформа такого не примет, о чём и говорим. */
	function typesOf(value) {
		return value && Array.isArray(value.types) ? value.types.filter((item) => typeof item === 'string') : [];
	}

	/** Подпись типа: примитивы по-русски, ссылочные без служебного префикса. */
	function typeLabel(type) {
		const primitive = PRIMITIVE_TYPES.find((option) => option.value === type);
		return primitive ? primitive.label : String(type).replace(/^cfg:/, '');
	}

	function subscriptionSourceLabel(type) {
		const match = /^cfg:(\w+?)(Object|ValueManager|Manager|RecordSet)?(?:\.(.+))?$/.exec(type);
		const kind = match && (objectKindLabel(match[1]) || memberKindLabels[match[1]]);
		if (!kind) {
			return typeLabel(type);
		}
		const qualifiers = { Object: 'объект', Manager: 'менеджер', ValueManager: 'менеджер значения', RecordSet: 'набор записей' };
		const label = match[2] ? `${kind} (${qualifiers[match[2]]})` : kind;
		return match[3] ? `${label}: ${match[3]}` : label;
	}

	function typeQualifierRows(field, value, type, disabled) {
		const row = (label, html) =>
			`<div class="type-row"><span class="type-label">${escapeHtml(label)}</span>${html}</div>`;
		const num = (qualifier, key, current) =>
			`<input class="edit-input type-input" type="text" inputmode="numeric" value="${escapeHtml(
				current == null ? '' : String(current)
			)}" data-type-path="${escapeHtml(field.path)}" data-type-qualifier="${qualifier}" data-type-key="${key}"${disabled} />`;
		const select = (qualifier, key, current, options) =>
			`<select class="edit-input type-input" data-type-path="${escapeHtml(
				field.path
			)}" data-type-qualifier="${qualifier}" data-type-key="${key}"${disabled}>${options
				.map(
					(option) =>
						`<option value="${option.value}"${option.value === current ? ' selected' : ''}>${escapeHtml(
							option.label
						)}</option>`
				)
				.join('')}</select>`;
		if (type === 'xs:string') {
			const q = (value && value.stringQualifiers) || {};
			return (
				row('Длина', num('stringQualifiers', 'length', q.length)) +
				row(
					'Допустимая длина',
					select('stringQualifiers', 'allowedLength', q.allowedLength || 'VARIABLE', [
						{ value: 'VARIABLE', label: 'Переменная' },
						{ value: 'FIXED', label: 'Фиксированная' },
					])
				)
			);
		}
		if (type === 'xs:decimal') {
			const q = (value && value.numberQualifiers) || {};
			return (
				row('Длина', num('numberQualifiers', 'digits', q.digits)) +
				row('Точность', num('numberQualifiers', 'fractionDigits', q.fractionDigits)) +
				row(
					'Неотрицательное',
					select('numberQualifiers', 'allowedSign', q.allowedSign || 'ANY', [
						{ value: 'ANY', label: 'Нет' },
						{ value: 'NONNEGATIVE', label: 'Да' },
					])
				)
			);
		}
		if (type === 'xs:dateTime') {
			const q = (value && value.dateQualifiers) || {};
			return row(
				'Состав даты',
				select('dateQualifiers', 'dateFractions', q.dateFractions || 'DATE', [
					{ value: 'DATE', label: 'Дата' },
					{ value: 'TIME', label: 'Время' },
					{ value: 'DATE_TIME', label: 'Дата и время' },
				])
			);
		}
		return '';
	}

	function typeControlHtml(field, value, disabled) {
		const types = typesOf(value);
		const single = primitiveTypeOf(value);
		// Один примитив меняется списком на месте: так короче, чем плашка с добавлением
		if (single && types.length === 1) {
			const options = PRIMITIVE_TYPES.map(
				(option) =>
					`<option value="${option.value}"${option.value === single ? ' selected' : ''}>${escapeHtml(option.label)}</option>`
			).join('');
			return `<div class="type-control">
				<select class="edit-input" data-type-path="${escapeHtml(field.path)}" data-type-primary="1"${disabled}>${options}</select>
				${typeQualifierRows(field, value, single, disabled)}
				${typeAddRowHtml(field, types, disabled)}
			</div>`;
		}
		const source = field.path === 'eventSubscription.source';
		const shown = source && Array.isArray(value?.typeSets) ? types.concat(value.typeSets) : types;
		const chips = shown.length === 0
			? '<span class="edit-static-empty">(не задан)</span>'
			: shown
					.map(function (type, index) {
						const remove = disabled || index >= types.length
							? ''
							: `<button type="button" class="edit-chip-remove" data-type-remove-path="${escapeHtml(
									field.path
								)}" data-type-remove-index="${index}" title="Убрать тип">✕</button>`;
						const label = source ? subscriptionSourceLabel(type) : typeLabel(type);
						return `<span class="edit-chip" title="${escapeHtml(type)}">${escapeHtml(label)}${remove}</span>`;
					})
					.join('');
		const qualifiers = types
			.filter((type) => TYPE_DEFAULT_QUALIFIERS[type])
			.map((type) => typeQualifierRows(field, value, type, disabled))
			.join('');
		return `<div class="type-control">
				<div class="edit-chips">${chips}</div>
				${qualifiers}
				${typeAddRowHtml(field, types, disabled)}
			</div>`;
	}

	/**
	 * Список добавления типа: кандидаты приходят от md-sparrow вместе со спекой,
	 * поэтому без них строка не рисуется - выбирать было бы не из чего.
	 */
	function typeAddRowHtml(field, types, disabled) {
		if (disabled || !Array.isArray(field.options) || field.options.length === 0) {
			return '';
		}
		const chosen = new Set(types);
		const options = field.options.filter((option) => !chosen.has(option.value));
		if (options.length === 0) {
			return '';
		}
		return `<div class="struct-add-row"><select class="edit-input" data-type-add-select="${escapeHtml(
			field.path
		)}"><option value="">+ Тип…</option>${refAddOptionsHtml(options)}</select></div>`;
	}

	function editControlHtml(field, index) {
		const value = field.path ? getPath(editedProps, field.path) : undefined;
		const disabled = field.readonly || !fieldEnabled(field) ? ' disabled' : '';
		const id = `editField_${index}`;
		switch (field.control) {
			case 'check': {
				const checked = value === true ? ' checked' : '';
				return `<input id="${id}" class="edit-check" type="checkbox" data-path="${escapeHtml(field.path)}" data-control="check"${checked}${disabled} />`;
			}
			case 'number':
				return `<input id="${id}" class="edit-input" type="number" min="0" data-path="${escapeHtml(field.path)}" data-control="number" value="${escapeHtml(value === null || value === undefined ? '' : String(value))}"${disabled} />`;
			case 'textarea':
				return `<textarea id="${id}" class="edit-input edit-textarea" data-path="${escapeHtml(field.path)}" data-control="textarea" rows="3"${disabled}>${escapeHtml(typeof value === 'string' ? value : '')}</textarea>`;
			case 'select': {
				const current = value === null || value === undefined ? '' : String(value);
				const options = Array.isArray(field.options) ? field.options.slice() : [];
				if (current && !options.some((option) => option.value === current)) {
					options.push({ value: current, label: current });
				}
				if (!current && !options.some((option) => option.value === '')) {
					options.unshift({ value: '', label: '(по умолчанию)' });
				}
				const optionsHtml = selectOptionsHtml(options, current);
				return `<select id="${id}" class="edit-input" data-path="${escapeHtml(field.path)}" data-control="select"${disabled}>${optionsHtml}</select>`;
			}
			case 'scheduleLink':
				return '<button type="button" class="edit-module-link" data-job-schedule>Открыть</button>';
			case 'moduleLink':
				return `<button type="button" class="edit-module-link" data-module-kind="${escapeHtml(field.path)}">Открыть</button>`;
			case 'type':
				return typeControlHtml(field, value, disabled);
			case 'refList': {
				const selected = Array.isArray(value) ? value : [];
				const options = Array.isArray(field.options) ? field.options : [];
				const optionByValue = {};
				for (const option of options) {
					optionByValue[option.value] = option;
				}
				const rows = selected
					.map(
						(item, itemIdx) => `<div class="edit-ref-item">
							<span class="edit-ref-item-label" title="${escapeHtml(toDisplayText(item))}">${escapeHtml(
								(optionByValue[item] && optionByValue[item].label) || toDisplayText(item)
							)}${refItemHintHtml(optionByValue[item])}</span>
							<span class="edit-ref-item-actions">
								<button type="button" class="edit-ref-move" data-ref-move-path="${escapeHtml(field.path)}" data-ref-move-index="${itemIdx}" data-ref-move-dir="-1" title="Вверх"${itemIdx === 0 ? ' disabled' : disabled}>↑</button>
								<button type="button" class="edit-ref-move" data-ref-move-path="${escapeHtml(field.path)}" data-ref-move-index="${itemIdx}" data-ref-move-dir="1" title="Вниз"${itemIdx === selected.length - 1 ? ' disabled' : disabled}>↓</button>
								<button type="button" class="edit-ref-remove" data-ref-path="${escapeHtml(field.path)}" data-ref-index="${itemIdx}" title="Убрать"${disabled}>×</button>
							</span>
						</div>`
					)
					.join('');
				const available = options.filter((option) => !selected.includes(option.value));
				const addControl = available.length > 0
					? `<select class="edit-ref-add-select" data-ref-add-select="${escapeHtml(field.path)}"${disabled}>
							<option value="" selected>+ Добавить…</option>
							${refAddOptionsHtml(available)}
						</select>`
					: '';
				return `<div class="edit-ref-list">
						<div class="edit-ref-items">${rows || '<div class="edit-ref-empty">(пусто)</div>'}</div>
						${addControl}
					</div>`;
			}
			case 'staticList': {
				const items = Array.isArray(field.items) && field.items.length > 0
					? field.items
					: (Array.isArray(value) ? value : []);
				if (field.itemsKind === 'objectForms' || field.itemsKind === 'objectTemplates') {
					return fileChildrenHtml(field, items);
				}
				if (items.length === 0) {
					return '<div class="edit-static-empty">(пусто)</div>';
				}
				return `<div class="edit-chips">${items
					.map((item) => `<span class="edit-chip">${escapeHtml(toDisplayText(item))}</span>`)
					.join('')}</div>`;
			}
			default: {
				const text = field.options?.find((option) => option.value === value)?.label ?? (typeof value === 'string' ? value : '');
				const linked = field.methodLink && text.trim();
				const input = `<input id="${id}" class="edit-input" type="text" data-path="${escapeHtml(field.path)}" data-control="text" value="${escapeHtml(text)}"${disabled}${linked ? ' hidden' : ''} />`;
				if (!field.methodLink) {
					return input;
				}
				const edit = disabled ? '' : '<button type="button" class="struct-btn" data-edit-method title="Изменить метод" aria-label="Изменить метод">…</button>';
				return `<span class="edit-method"${linked ? '' : ' hidden'}>
					<button type="button" class="edit-module-link struct-item-name" data-open-method="${id}">${linked ? escapeHtml(toDisplayText(text)) : ''}</button>${edit}
				</span>${input}`;
			}
		}
	}

	function fileChildrenHtml(field, items) {
		const kind = field.itemsKind === 'objectForms' ? 'form' : 'template';
		const readonly = field.readonly || editable?.readonly;
		const action = (name, value) =>
			`data-child-kind="${kind}" data-child-action="${name}" data-child-name="${value}"`;
		const rows = items.map(function (item) {
			const name = escapeHtml(toDisplayText(item));
			const controls = readonly ? '' : `<span class="struct-actions-inline">
				<button type="button" class="struct-btn" ${action('rename', name)}
					title="Переименовать" aria-label="Переименовать ${name}">✎</button>
				${structDeleteButton(false, action('delete', name))}
			</span>`;
			return `<div class="struct-item">
				<button type="button" class="edit-module-link struct-item-name" ${action('open', name)}>${name}</button>
				<span class="struct-item-syn"></span>
				${controls}
			</div>`;
		}).join('');
		const addButton = readonly ? '' : `<div class="struct-add-row">${structAddButton(
			kind === 'form' ? '+ Форма…' : '+ СКД…',
			action('add', '')
		)}</div>`;
		return `<div class="struct-list">${rows || '<div class="edit-ref-empty">(пусто)</div>'}${addButton}</div>`;
	}

	function updateFileChildButtons(dirty = isDirty()) {
		for (const button of contentRoot?.querySelectorAll('[data-child-action]:not([data-child-action="open"])') ?? []) {
			button.disabled = dirty || saving || reloading || fileChildPending || externalStale;
			const title = button.getAttribute('aria-label') || button.textContent;
			button.title = dirty ? 'Сначала сохраните или отмените правки' : title;
		}
	}

	if (contentRoot) {
		contentRoot.addEventListener('click', function (event) {
			const inherit = event.target.closest?.('[data-inherit-field]');
			if (inherit) {
				const spec = editable?.tabs.find((tab) => tab.id === activeTabId);
				const field = spec && fieldByPath(spec, inherit.dataset.inheritField);
				if (field?.inheritance && !field.readonly && !editable.readonly) {
					const undo = returnsToInherited(field);
					putPath(editedProps, field.path, deepClone(undo
						? getPath(editable.props, field.path) : field.inheritance.value));
					if (undo) {
						pendingInheritanceResets.delete(field.path);
					} else {
						pendingInheritanceResets.add(field.path);
					}
					renderEditTab(activeTabId);
					renderSaveBar();
				}
				return;
			}
			const child = event.target.closest?.('[data-child-action]');
			if (child && vscodeApi) {
				const { childAction: action, childKind, childName: name } = child.dataset;
				if (action !== 'open') {
					if (isDirty() || externalStale || saving || reloading || fileChildPending) {
						return;
					}
					fileChildPending = true;
					renderSaveBar();
				}
				vscodeApi.postMessage({ type: 'objectFileChild', childKind, action, name });
				return;
			}
			const command = event.target.closest ? event.target.closest('[data-command-open]') : null;
			if (command) {
				vscodeApi.postMessage({ type: 'openObjectCommand', name: command.dataset.commandOpen });
				return;
			}
		});
	}

	function renderEditTab(tabId) {
		if (!contentRoot || !editable || !editedProps) {
			return;
		}
		const spec = (editable.tabs || []).find((tab) => tab.id === tabId);
		if (!spec) {
			contentRoot.innerHTML = '<div class="empty">Нет данных.</div>';
			return;
		}
		let fieldIndex = 0;
		const groupsHtml = (spec.groups || [])
			.map((group) => {
				const rows = (group.fields || [])
					.map((field) => {
						const control = editControlHtml(field, fieldIndex);
						fieldIndex += 1;
						const changed = fieldChanged(field.path) ? ' edit-row-changed' : '';
						const state = field.state
							? `<span class="edit-state${field.state.changed ? ' edit-state-changed' : ''}" title="${escapeHtml(field.state.hint)}">${escapeHtml(field.state.label)}</span>`
							: '';
						const reset = field.inheritance && !editable.readonly && !field.readonly && fieldEnabled(field)
							? `<button type="button" class="ghost-btn" data-inherit-field="${escapeHtml(field.path)}"
								title="${returnsToInherited(field) ? 'Отменить возврат' : 'Вернуть унаследованное значение'}"
								aria-label="${returnsToInherited(field) ? 'Отменить возврат' : 'Вернуть унаследованное значение'}">↩</button>`
							: '';
						return `<div class="edit-row${changed}">
							<label class="edit-label" title="${escapeHtml(field.path)}">${escapeHtml(field.label)}${state}</label>
							<div class="edit-control">${control}${reset}</div>
						</div>`;
					})
					.join('');
				return `<div class="edit-group">
						<div class="section-title">${escapeHtml(group.title)}</div>
						<div class="edit-fields">${rows}</div>
					</div>`;
			})
			.join('');
		// Поиск нужен там, где свойств много: на «Данных». На вкладке с тремя полями он лишний.
		const filterHtml = tabId !== 'edit_data' ? '' : `<div class="edit-filter-row">
				<span class="edit-filter-wrap">
					<input id="editFilterInput" class="edit-input edit-filter" type="text" placeholder="Поиск свойства..." value="${escapeHtml(editFilter)}" />
					<button id="editFilterClear" class="edit-filter-clear${editFilter ? '' : ' hidden'}" type="button" title="Очистить">×</button>
				</span>
			</div>`;
		const tabLists = structListsForTab(tabId);
		const withTabularSections = tabId === 'edit_data' && structSupportsTabularSections();
		if (tabLists.length > 0 || withTabularSections) {
			// Раскладка конфигуратора: слева состав, справа свойства этой же вкладки.
			const tsHtml = withTabularSections
				? `<div class="section-title section-title-spaced">Табличные части</div>${structEditTsHtml()}`
				: '';
			contentRoot.innerHTML = `${filterHtml}<div class="edit-data-layout">
					<div class="edit-data-structure">
						${structListsHtml(tabId)}
						${tsHtml}
					</div>
					${groupsHtml ? `<div class="edit-data-props">${groupsHtml}</div>` : ''}
				</div>`;
			bindEditInputs(spec);
			bindStructEditInputs(spec);
			bindEditFilter();
			dataEditors.renderDataSections(tabId);
			return;
		}
		contentRoot.innerHTML = `${filterHtml}<div class="edit-columns">${groupsHtml}</div>`;
		bindEditInputs(spec);
		bindEditFilter();
		dataEditors.renderDataSections(tabId);
		updateFileChildButtons();
	}

	function bindEditFilter() {
		const input = /** @type {HTMLInputElement | null} */ (document.getElementById('editFilterInput'));
		if (!input) {
			return;
		}
		const clearBtn = document.getElementById('editFilterClear');
		const sync = function () {
			editFilter = input.value;
			if (clearBtn) {
				clearBtn.classList.toggle('hidden', editFilter.length === 0);
			}
			applyEditFilter();
		};
		input.addEventListener('input', sync);
		if (clearBtn) {
			clearBtn.addEventListener('click', function () {
				input.value = '';
				sync();
				input.focus();
			});
		}
		applyEditFilter();
	}

	function applyEditFilter() {
		if (!contentRoot) {
			return;
		}
		const query = editFilter.trim().toLowerCase();
		for (const group of contentRoot.querySelectorAll('.edit-group')) {
			let visibleRows = 0;
			for (const row of group.querySelectorAll('.edit-row')) {
				const label = row.querySelector('.edit-label');
				const text = label && label.textContent ? label.textContent.toLowerCase() : '';
				const show = query.length === 0 || text.includes(query);
				row.classList.toggle('hidden', !show);
				if (show) {
					visibleRows++;
				}
			}
			group.classList.toggle('hidden', visibleRows === 0);
		}
	}

	function fieldByPath(spec, path) {
		for (const group of spec.groups || []) {
			for (const field of group.fields || []) {
				if (field.path === path) {
					return field;
				}
			}
		}
		return null;
	}

	/** Свойство отличается от того, что лежит в файле: панель помечает такие строки до сохранения. */
	function fieldChanged(path) {
		if (!editable || !editedProps || !path) {
			return false;
		}
		const before = getPath(editable.props, path);
		const after = getPath(editedProps, path);
		const norm = (value) => (value === null || value === undefined ? '' : JSON.stringify(value));
		return pendingInheritanceResets.has(path) || norm(before) !== norm(after);
	}

	function markRowChanged(input, path) {
		const row = input.closest ? input.closest('.edit-row') : null;
		if (row) {
			row.classList.toggle('edit-row-changed', fieldChanged(path));
		}
	}

	function bindEditInputs(spec) {
		if (!contentRoot) {
			return;
		}
		const inputs = contentRoot.querySelectorAll('[data-path]');
		for (const input of inputs) {
			const path = input.getAttribute('data-path');
			const control = input.getAttribute('data-control');
			if (!path || !control) {
				continue;
			}
			const handler = function () {
				if (!editedProps) {
					return;
				}
				if (control === 'check') {
					setPath(editedProps, path, Boolean(input.checked));
				} else if (control === 'select') {
					setPath(editedProps, path, input.value === '' ? null : input.value);
				} else {
					const field = fieldByPath(spec, path);
					const value = field?.options?.find((option) => option.label === input.value)?.value ?? input.value;
					setPath(editedProps, path, value);
				}
				if (control === 'check' || control === 'select') {
					// Возможна смена доступности зависимых полей.
					renderEditTab(spec.id);
				}
				markRowChanged(input, path);
				renderSaveBar();
			};
			input.addEventListener(control === 'check' || control === 'select' ? 'change' : 'input', handler);
		}
		for (const button of contentRoot.querySelectorAll('[data-open-method]')) {
			const input = document.getElementById(button.dataset.openMethod);
			const group = button.parentElement;
			button.addEventListener('click', () => {
				vscodeApi?.postMessage({ type: 'openMethod', name: input.value.trim() });
			});
			group.querySelector('[data-edit-method]')?.addEventListener('click', () => {
				group.hidden = true;
				input.hidden = false;
				input.focus();
				input.select();
			});
			input.addEventListener('blur', () => {
				const name = input.value.trim();
				if (name) {
					button.textContent = toDisplayText(name);
					group.hidden = false;
					input.hidden = true;
				}
			});
		}
		bindRefListButtons(spec);
		bindTypeInputs(spec);
		bindTypeListControls(spec);
	}

	function bindTypeInputs(spec) {
		if (!contentRoot) {
			return;
		}
		for (const input of contentRoot.querySelectorAll('[data-type-path]')) {
			const path = input.getAttribute('data-type-path');
			const isPrimary = input.hasAttribute('data-type-primary');
			input.addEventListener('change', function () {
				if (!editedProps) {
					return;
				}
				const current = getPath(editedProps, path) || {};
				if (isPrimary) {
					// Смена типа: квалификаторы заводим такие же, как платформа для нового типа.
					const next = Object.assign({ types: [input.value] }, TYPE_DEFAULT_QUALIFIERS[input.value] || {});
					setPath(editedProps, path, next);
					renderEditTab(spec.id);
					renderSaveBar();
					return;
				}
				const qualifier = input.getAttribute('data-type-qualifier');
				const key = input.getAttribute('data-type-key');
				const next = Object.assign({}, current);
				next[qualifier] = Object.assign({}, next[qualifier] || {}, { [key]: input.value });
				setPath(editedProps, path, next);
				renderSaveBar();
			});
		}
	}

	/** Добавление и удаление типов: значение всегда остаётся списком, как в XML. */
	function bindTypeListControls(spec) {
		if (!contentRoot || !editedProps) {
			return;
		}
		for (const btn of contentRoot.querySelectorAll('[data-type-remove-path]')) {
			btn.addEventListener('click', function () {
				const path = btn.getAttribute('data-type-remove-path');
				const index = Number(btn.getAttribute('data-type-remove-index'));
				const current = getPath(editedProps, path) || {};
				const types = Array.isArray(current.types) ? current.types.slice() : [];
				if (Number.isNaN(index) || types.length <= 1) {
					// Последний тип не убираем: реквизит без типа платформа не примет
					return;
				}
				types.splice(index, 1);
				setPath(editedProps, path, Object.assign({}, current, { types: types }));
				renderEditTab(spec.id);
				renderSaveBar();
			});
		}
		for (const select of contentRoot.querySelectorAll('[data-type-add-select]')) {
			select.addEventListener('change', function () {
				const path = select.getAttribute('data-type-add-select');
				if (!select.value) {
					return;
				}
				const current = getPath(editedProps, path) || {};
				const types = Array.isArray(current.types) ? current.types.slice() : [];
				if (types.indexOf(select.value) < 0) {
					types.push(select.value);
				}
				// Квалификаторы нового примитива заводим такими же, как платформа
				const next = Object.assign({}, current, { types: types }, TYPE_DEFAULT_QUALIFIERS[select.value] || {});
				setPath(editedProps, path, next);
				renderEditTab(spec.id);
				renderSaveBar();
			});
		}
	}

	function bindRefListButtons(spec) {
		if (!contentRoot || !editedProps) {
			return;
		}
		for (const btn of contentRoot.querySelectorAll('[data-ref-index]')) {
			btn.addEventListener('click', function () {
				const path = btn.getAttribute('data-ref-path');
				const index = Number(btn.getAttribute('data-ref-index'));
				const list = getPath(editedProps, path);
				if (!Array.isArray(list) || Number.isNaN(index)) {
					return;
				}
				list.splice(index, 1);
				renderEditTab(spec.id);
				renderSaveBar();
			});
		}
		for (const select of contentRoot.querySelectorAll('[data-ref-add-select]')) {
			select.addEventListener('change', function () {
				const path = select.getAttribute('data-ref-add-select');
				if (!select.value) {
					return;
				}
				const list = getPath(editedProps, path);
				if (!Array.isArray(list) || list.includes(select.value)) {
					select.value = '';
					return;
				}
				list.push(select.value);
				renderEditTab(spec.id);
				renderSaveBar();
			});
		}
		for (const btn of contentRoot.querySelectorAll('[data-ref-move-path]')) {
			btn.addEventListener('click', function () {
				const path = btn.getAttribute('data-ref-move-path');
				const index = Number(btn.getAttribute('data-ref-move-index'));
				const dir = Number(btn.getAttribute('data-ref-move-dir'));
				const list = getPath(editedProps, path);
				const target = index + dir;
				if (!Array.isArray(list) || Number.isNaN(index) || target < 0 || target >= list.length) {
					return;
				}
				const moved = list.splice(index, 1)[0];
				list.splice(target, 0, moved);
				renderEditTab(spec.id);
				renderSaveBar();
			});
		}
		contentRoot.querySelector('[data-job-schedule]')?.addEventListener('click', () => {
			vscodeApi?.postMessage({ type: 'openJobSchedule' });
		});
		for (const btn of contentRoot.querySelectorAll('[data-module-kind]')) {
			btn.addEventListener('click', function () {
				if (vscodeApi) {
					vscodeApi.postMessage({ type: 'openModule', module: btn.getAttribute('data-module-kind') });
				}
			});
		}
	}

	function renderSaveBar() {
		renderExternalChange();
		const bar = document.getElementById('saveBar');
		const status = document.getElementById('saveStatus');
		const saveBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('saveBtn'));
		const resetBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('resetBtn'));
		if (!bar || !status || !saveBtn || !resetBtn) {
			return;
		}
		const dirty = isDirty();
		updateFileChildButtons(dirty);
		const structError = structValidationError() || dataEditors.validationError();
		// Пока объект изменён вне панели, полоса остаётся и без правок: «Отменить» перечитывает объект
		const visible = Boolean(editable) && (dirty || saving || Boolean(saveError) || savedFlash || externalStale);
		bar.classList.toggle('hidden', !visible);
		if (!visible) {
			return;
		}
		saveBtn.disabled = fileChildPending || saving || reloading || !dirty || Boolean(structError);
		resetBtn.disabled = fileChildPending || saving || reloading || (!dirty && !externalStale);
		status.classList.toggle('save-status-error', Boolean(saveError) || Boolean(structError));
		if (saving) {
			status.textContent = 'Сохранение…';
		} else if (dirty && structError) {
			status.textContent = structError;
		} else if (saveError) {
			status.textContent = saveError;
		} else if (dirty) {
			status.textContent = 'Есть несохранённые изменения';
		} else if (externalStale) {
			status.textContent = 'Объект изменён вне панели';
		} else if (savedFlash) {
			status.textContent = 'Сохранено';
		} else {
			status.textContent = '';
		}
	}

	/** Просит расширение перечитать объект: ответом придёт новая модель или причина неудачи. */
	function requestReload() {
		if (!vscodeApi || reloading || saving) {
			return;
		}
		reloading = true;
		vscodeApi.postMessage({ type: 'reload' });
	}

	function renderExternalChange() {
		// Пока объект перечитывается, правки некуда класть: новая модель их заменит
		if (contentRoot) {
			contentRoot.toggleAttribute('inert', reloading || saving || fileChildPending);
		}
		const bar = document.getElementById('externalChange');
		const text = document.getElementById('externalChangeText');
		const reloadBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('externalReloadBtn'));
		const keepBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('externalKeepBtn'));
		if (!bar || !text || !reloadBtn || !keepBtn) {
			return;
		}
		bar.classList.toggle('hidden', !externalNotice);
		if (externalNotice === 'failed') {
			text.textContent = 'Не удалось перечитать объект. ' + externalError;
			keepBtn.textContent = 'Скрыть';
		} else {
			text.textContent =
				'Объект изменён вне панели, а в панели есть несохранённые правки. Перечитать объект и потерять их?';
			keepBtn.textContent = 'Оставить правки';
		}
		reloadBtn.disabled = reloading || saving;
		keepBtn.disabled = reloading;
	}

	function initExternalChange() {
		const reloadBtn = document.getElementById('externalReloadBtn');
		const keepBtn = document.getElementById('externalKeepBtn');
		if (!editable || !vscodeApi || !reloadBtn || !keepBtn) {
			return;
		}
		reloadBtn.addEventListener('click', function () {
			requestReload();
			renderSaveBar();
		});
		keepBtn.addEventListener('click', function () {
			externalNotice = '';
			renderSaveBar();
		});
		window.addEventListener('message', function (event) {
			const msg = event.data;
			if (msg && msg.type === 'objectFileChildDone') {
				fileChildPending = false;
				renderSaveBar();
				return;
			}
			if (msg && msg.type === 'externalChange') {
				externalStale = true;
				// Без правок объект перечитывается сразу, с правками решает пользователь
				if (saving || isDirty()) {
					externalNotice = 'changed';
				} else {
					requestReload();
				}
				renderSaveBar();
				return;
			}
			if (msg && msg.type === 'reloadFailed') {
				reloading = false;
				// Дальше объект перечитывается только кнопкой
				externalStale = false;
				externalNotice = 'failed';
				externalError = String(msg.error || '');
				renderSaveBar();
			}
		});
	}

	function currentTabIsEdit() {
		const tab = tabs.find((item) => item.id === activeTabId);
		return Boolean(tab && tab.render === 'edit');
	}

	function initSaveBar() {
		const saveBtn = document.getElementById('saveBtn');
		const resetBtn = document.getElementById('resetBtn');
		if (!editable || !vscodeApi || !saveBtn || !resetBtn) {
			return;
		}
		// Ctrl+S приходит командой из расширения: внутри webview его перехватывает VS Code
		window.addEventListener('message', function (event) {
			if (!event.data || event.data.type !== 'saveRequested') {
				return;
			}
			if (!saveBtn.disabled) {
				saveBtn.click();
			}
		});
		saveBtn.addEventListener('click', function () {
			if (fileChildPending || saving || reloading || !isDirty() || structValidationError() || dataEditors.validationError()) {
				return;
			}
			saving = true;
			saveError = '';
			savedFlash = false;
			renderSaveBar();
			const inheritanceResets = editableFields().filter(returnsToInherited).map((field) => ({
				path: field.path, generation: field.inheritance.generation,
			}));
			vscodeApi.postMessage({
				type: 'save',
				payload: editedFieldValues(),
				...(inheritanceResets.length ? { inheritanceResets } : {}),
				...dataEditors.edits(),
				structure: serializeStructureEdits(),
				subsystems: [...editedSubsystems.entries()].map(([xmlPath, member]) => ({ xmlPath, member })),
				commandVisibility: [...editedCommandVisibility.entries()].map(([command, common]) => ({ command, common })),
				content: [...editedContent.entries()].map(([key, edit]) => {
					const space = key.indexOf(' ');
					return { key: key.slice(0, space), ref: key.slice(space + 1), member: edit.member, mode: edit.mode };
				}),
				roleRights: [...editedRoleRights.entries()].map(([key, value]) => {
					const space = key.indexOf(' ');
					return { object: key.slice(0, space), right: key.slice(space + 1), value };
				}),
				roleRightsFlags: Object.fromEntries(editedRoleFlags),
				objectRights: [...editedObjectRights.entries()].map(([key, value]) => {
					const space = key.indexOf(' ');
					return { role: key.slice(0, space), right: key.slice(space + 1), value };
				}),
				commandPlacement:
					editedCommandPlacement.size > 0 && model.commandInterface
						? model.commandInterface.placement.map((entry) => ({
								command: entry.command,
								group: commandPlacementGroup(entry),
								place: entry.place || 'Auto',
							}))
						: [],
				commandOrder: commandOrderDirty() ? editedCommandOrder : [],
				subsystemsOrder: orderListDirty(
					editedSubsystemsOrder,
					model.commandInterface && model.commandInterface.subsystemsOrder
				)
					? editedSubsystemsOrder
					: [],
				groupsOrder: orderListDirty(
					editedGroupsOrder,
					model.commandInterface && model.commandInterface.groupsOrder
				)
					? editedGroupsOrder
					: [],
			});
		});
		resetBtn.addEventListener('click', function () {
			if (fileChildPending || saving || !editable) {
				return;
			}
			// Прочитанное устарело: отмена правок возвращает к тому, что сейчас в файле
			if (externalStale) {
				requestReload();
				renderSaveBar();
				return;
			}
			editedProps = deepClone(editable.props);
			pendingInheritanceResets.clear();
			editedStructure = model.structureLists ? structureEditsFromLists(model.structureLists) : null;
			structBaselineOrderKey = structOrderKey(editedStructure);
			dataEditors.reset();
			editedSubsystems.clear();
			editedContent.clear();
			editedCommandVisibility.clear();
			editedCommandPlacement.clear();
			editedCommandOrder = null;
			editedSubsystemsOrder = null;
			editedGroupsOrder = null;
			editedRoleRights.clear();
			editedRoleFlags.clear();
			editedObjectRights.clear();
			saveError = '';
			savedFlash = false;
			renderContent();
			renderSaveBar();
		});
		window.addEventListener('message', function (event) {
			const msg = event.data;
			if (msg && msg.type === 'modelUpdated') {
				pendingInheritanceResets.clear();
				dataEditors.reload();
				model.commonAttributes = msg.commonAttributes;
				model.standardAttributes = msg.standardAttributes;
				externalStale = false;
				externalNotice = '';
				reloading = false;
				if (msg.structureLists && typeof msg.structureLists === 'object') {
					model.structureLists = msg.structureLists;
				}
				if (msg.subsystems && typeof msg.subsystems === 'object') {
					model.subsystems = msg.subsystems;
				}
				if (msg.refContent && typeof msg.refContent === 'object') {
					model.refContent = msg.refContent;
				}
				if (msg.commandInterface && typeof msg.commandInterface === 'object') {
					model.commandInterface = msg.commandInterface;
				}
				if (msg.roleRights && typeof msg.roleRights === 'object') {
					model.roleRights = msg.roleRights;
				}
				if (msg.origin && typeof msg.origin === 'object') {
					model.origin = msg.origin;
					renderOriginBadges();
				}
				editedSubsystems.clear();
				editedContent.clear();
				editedCommandVisibility.clear();
				editedCommandPlacement.clear();
				editedCommandOrder = null;
				editedSubsystemsOrder = null;
				editedGroupsOrder = null;
				editedRoleRights.clear();
				editedRoleFlags.clear();
				// Файлы ролей могли измениться: права перечитываются при следующем показе вкладки
				editedObjectRights.clear();
				objectRightsState.model = null;
				objectRightsState.error = '';
				editedStructure = model.structureLists ? structureEditsFromLists(model.structureLists) : null;
				structBaselineOrderKey = structOrderKey(editedStructure);
				if (Array.isArray(msg.tabs)) {
					tabs.length = 0;
					for (const tab of msg.tabs) {
						tabs.push(tab);
					}
					if (!tabs.some((tab) => tab.id === activeTabId)) {
						activeTabId = tabs[0] ? tabs[0].id : '';
					}
				}
				if (editable && msg.props && typeof msg.props === 'object') {
					editable.props = msg.props;
					if (Array.isArray(msg.editableTabs)) {
						editable.tabs = msg.editableTabs;
					}
					editedProps = deepClone(editable.props);
				}
				renderTabs();
				renderContent();
				renderSaveBar();
				return;
			}
			if (!msg || msg.type !== 'saved') {
				return;
			}
			saving = false;
			if (msg.ok) {
				if (msg.props && typeof msg.props === 'object') {
					editable.props = msg.props;
					editedProps = deepClone(editable.props);
				}
				saveError = '';
				savedFlash = true;
				setTimeout(function () {
					savedFlash = false;
					renderSaveBar();
				}, 4000);
				if (currentTabIsEdit()) {
					renderContent();
				}
			} else {
				saveError = String(msg.error || 'Не удалось сохранить изменения.');
				// Данные устарели: после неудачной записи выбор показывается снова
				if (externalStale) {
					externalNotice = 'changed';
				}
			}
			renderSaveBar();
		});
	}

	function structRowByPath(spath) {
		if (!editedStructure) {
			return null;
		}
		const parts = String(spath).split('.');
		if (parts[0] === 'l') {
			// l.<индекс списка>.<индекс строки>: списки состава идут в порядке модели.
			const list = editedStructure.lists[Number(parts[1])];
			return (list && list.rows[Number(parts[2])]) || null;
		}
		const ts = editedStructure.tabularSections[Number(parts[1])] || null;
		if (!ts) {
			return null;
		}
		if (parts[2] === 'a') {
			return ts.attributes[Number(parts[3])] || null;
		}
		return ts;
	}

	function createMembershipRow({ name, member, mode, modeOptions, modeLabel = 'Режим', readonly, onChange }) {
		const row = document.createElement('div');
		row.className = 'subsys-node';
		row.dataset.name = String(name).toLowerCase();
		const inner = document.createElement('div');
		inner.className = 'subsys-row';
		const pad = document.createElement('span');
		pad.className = 'subsys-twist';
		const label = document.createElement('label');
		label.className = 'subsys-label';
		const box = document.createElement('input');
		box.type = 'checkbox';
		box.checked = member;
		box.disabled = readonly;
		label.append(box, ' ' + name);
		inner.append(pad, label);
		let modeSelect;
		if (modeOptions) {
			modeSelect = document.createElement('select');
			modeSelect.className = 'subsys-mode';
			modeSelect.setAttribute('aria-label', name + ', ' + modeLabel.toLowerCase());
			modeSelect.title = modeLabel;
			for (const option of modeOptions) {
				const item = document.createElement('option');
				item.value = option.value;
				item.textContent = option.label;
				modeSelect.append(item);
			}
			modeSelect.value = mode;
			modeSelect.disabled = readonly || !member;
			modeSelect.addEventListener('change', () => onChange(true, modeSelect.value));
			inner.append(modeSelect);
		}
		box.addEventListener('change', function () {
			if (modeSelect) {
				modeSelect.disabled = readonly || !box.checked;
			}
			onChange(box.checked, modeSelect?.value ?? '');
		});
		row.append(inner);
		return row;
	}

	function structInputHtml(value, label, attributes, classes = '') {
		return '<input class="edit-input struct-input' + classes + '" value="' + escapeHtml(value) +
			'" aria-label="' + escapeHtml(label) + '" placeholder="' + escapeHtml(label) + '" ' + attributes + '>';
	}

	function structAddButton(label, attributes) {
		return '<button type="button" class="struct-add-btn" ' + attributes + '>' + escapeHtml(label) + '</button>';
	}

	function structDeleteButton(deleted, attributes, blocked = '') {
		const label = deleted ? 'Вернуть' : 'Удалить';
		return '<button type="button" class="struct-btn' + (deleted ? '' : ' struct-btn-danger') + '" ' +
			attributes + ' title="' + escapeHtml(blocked || label) + '" aria-label="' + label + '"' +
			(blocked ? ' disabled' : '') + '>' + (deleted ? '↩' : '×') + '</button>';
	}

	function structEditRowHtml(row, spath, options) {
		const deleted = row.deleted;
		const invalid = !deleted && !structNameValid(row.name) ? ' struct-input-invalid' : '';
		const dis = deleted ? ' disabled' : '';
		// У команды объекта модуль открывается прямо из списка: принцип тот же, что у форм
		const moduleButton = options && options.commandModule && !deleted && row.originalName
			? `<button type="button" class="struct-btn" data-command-open="${escapeHtml(row.originalName)}" title="Открыть модуль команды">⌘</button>`
			: '';
		return `<div class="struct-item${deleted ? ' struct-item-deleted' : ''}"${row.comment ? ` title="${escapeHtml(row.comment)}"` : ''}>
			${structInputHtml(row.name, 'Имя', `data-spath="${spath}" data-sfield="name" spellcheck="false"${dis}`, ' struct-input-name' + invalid)}
			${structInputHtml(row.synonym, 'Синоним', `data-spath="${spath}" data-sfield="synonym"${dis}`)}
			<span class="struct-actions-inline">${moduleButton}
				<button type="button" class="struct-btn" data-smove="${spath}" data-smove-dir="-1" title="Вверх"${dis}>↑</button>
				<button type="button" class="struct-btn" data-smove="${spath}" data-smove-dir="1" title="Вниз"${dis}>↓</button>
				${structDeleteButton(deleted, `data-sdel="${spath}"`)}
			</span>
		</div>`;
	}

	function structLists() {
		const lists = model.structureLists && model.structureLists.lists;
		return Array.isArray(lists) ? lists : [];
	}

	/** Списки состава этой вкладки: состав объекта на «Данных», команды - на «Командах». */
	function structListsForTab(tabId) {
		return structLists().filter((list) => (list.tab || 'edit_data') === tabId);
	}

	/** Номер списка в правках структуры: правки хранятся по всем редактируемым спискам подряд. */
	function structEditIndex(list) {
		if (!editedStructure) {
			return -1;
		}
		return editedStructure.lists.findIndex((item) => item.kind === list.key);
	}

	/** Списки состава сверху вниз: правится тот, что описан как редактируемый. */
	function structListsHtml(tabId) {
		return structListsForTab(tabId)
			.map(function (list, idx) {
				const title = `<div class="section-title${idx > 0 ? ' section-title-spaced' : ''}">${escapeHtml(
					list.title
				)}</div>`;
				if (!list.editable) {
					return title + structReadonlyListHtml(list);
				}
				return title + structEditListHtml(structEditIndex(list));
			})
			.join('');
	}

	function structReadonlyListHtml(list) {
		const rows = (list.rows || [])
			.map(function (row) {
				const synonym = row.synonym && row.synonym !== row.name
					? `<span class="struct-item-syn">${escapeHtml(row.synonym)}</span>`
					: '';
				return `<div class="struct-item"><span class="struct-item-name">${escapeHtml(row.name)}</span>${synonym}</div>`;
			})
			.join('');
		return `<div class="struct-list">${rows || '<div class="edit-ref-empty">(пусто)</div>'}</div>`;
	}

	function structSupportsTabularSections() {
		return !model.structureLists || model.structureLists.supportsTabularSections !== false;
	}

	function structEditListHtml(listIdx) {
		if (!editedStructure || !editedStructure.lists[listIdx]) {
			return '<div class="edit-ref-empty">(нет данных)</div>';
		}
		const list = editedStructure.lists[listIdx];
		const commandModule = editedStructure.lists[listIdx] && editedStructure.lists[listIdx].kind === 'commands';
		const rows = list.rows
			.map((row, idx) => structEditRowHtml(row, `l.${listIdx}.${idx}`, { commandModule }))
			.join('');
		return `<div class="struct-list">${rows || '<div class="edit-ref-empty">(пусто)</div>'}</div>
			<div class="struct-add-row">${structAddButton(list.addLabel || '+ Строка…', `data-sadd="l.${listIdx}"`)}</div>`;
	}

	function structEditTsHtml() {
		if (!editedStructure) {
			return '<div class="edit-ref-empty">(нет данных)</div>';
		}
		const blocks = editedStructure.tabularSections
			.map((ts, idx) => {
				const nested = ts.attributes.map((row, j) => structEditRowHtml(row, `t.${idx}.a.${j}`)).join('');
				const body = ts.deleted
					? ''
					: `<div class="struct-ts-body">
						<div class="struct-list">${nested || '<div class="edit-ref-empty">(пусто)</div>'}</div>
						<div class="struct-add-row"><button type="button" class="struct-add-btn" data-sadd="t.${idx}">+ Реквизит…</button></div>
					</div>`;
				return `<div class="struct-ts-block">${structEditRowHtml(ts, `t.${idx}`)}${body}</div>`;
			})
			.join('');
		return `${blocks || '<div class="struct-list"><div class="edit-ref-empty">(пусто)</div></div>'}
			<div class="struct-add-row"><button type="button" class="struct-add-btn" data-sadd="t">+ Табличная часть…</button></div>`;
	}

	function bindStructEditInputs(spec) {
		if (!contentRoot || !editedStructure) {
			return;
		}
		for (const input of contentRoot.querySelectorAll('[data-spath]')) {
			input.addEventListener('input', function () {
				const spath = input.getAttribute('data-spath');
				const row = structRowByPath(spath);
				const field = input.getAttribute('data-sfield');
				if (!row || !field) {
					return;
				}
				if (field === 'name') {
					// Синоним следует за именем, пока пользователь не задал его вручную.
					const followsName = row.synonym === '' || row.synonym === synonymFromName(row.name);
					row.name = input.value;
					input.classList.toggle('struct-input-invalid', !row.deleted && !structNameValid(input.value));
					if (followsName) {
						row.synonym = synonymFromName(input.value);
						const synInput = contentRoot.querySelector(
							`[data-spath="${CSS.escape(spath)}"][data-sfield="synonym"]`
						);
						if (synInput) {
							synInput.value = row.synonym;
						}
					}
				} else {
					row[field] = input.value;
				}
				renderSaveBar();
			});
		}
		for (const btn of contentRoot.querySelectorAll('[data-sdel]')) {
			btn.addEventListener('click', function () {
				const spath = btn.getAttribute('data-sdel');
				const row = structRowByPath(spath);
				if (!row) {
					return;
				}
				if (!row.originalName && !row.deleted) {
					// Новая строка: удаляем совсем.
					const parts = spath.split('.');
					if (parts[0] === 'l') {
						const list = editedStructure.lists[Number(parts[1])];
						if (list) {
							list.rows.splice(Number(parts[2]), 1);
						}
					} else if (parts[2] === 'a') {
						editedStructure.tabularSections[Number(parts[1])].attributes.splice(Number(parts[3]), 1);
					} else {
						editedStructure.tabularSections.splice(Number(parts[1]), 1);
					}
				} else {
					row.deleted = !row.deleted;
				}
				renderEditTab(spec.id);
				renderSaveBar();
			});
		}
		for (const btn of contentRoot.querySelectorAll('[data-smove]')) {
			btn.addEventListener('click', function () {
				const spath = btn.getAttribute('data-smove');
				const dir = Number(btn.getAttribute('data-smove-dir'));
				const parts = String(spath).split('.');
				let list = null;
				let index = -1;
				if (parts[0] === 'l') {
					const structList = editedStructure.lists[Number(parts[1])];
					list = structList ? structList.rows : null;
					index = Number(parts[2]);
				} else if (parts[2] === 'a') {
					list = editedStructure.tabularSections[Number(parts[1])]
						? editedStructure.tabularSections[Number(parts[1])].attributes
						: null;
					index = Number(parts[3]);
				} else {
					list = editedStructure.tabularSections;
					index = Number(parts[1]);
				}
				const target = index + dir;
				if (!list || Number.isNaN(index) || target < 0 || target >= list.length) {
					return;
				}
				const moved = list.splice(index, 1)[0];
				list.splice(target, 0, moved);
				renderEditTab(spec.id);
				renderSaveBar();
			});
		}
		for (const btn of contentRoot.querySelectorAll('[data-sadd]')) {
			btn.addEventListener('click', function () {
				const target = btn.getAttribute('data-sadd');
				const emptyRow = { originalName: '', name: '', synonym: '', baselineSynonym: '', comment: '', deleted: false };
				let newSpath = '';
				if (target.startsWith('l.')) {
					const listIdx = Number(target.split('.')[1]);
					const list = editedStructure.lists[listIdx];
					if (list) {
						list.rows.push({ ...emptyRow });
						newSpath = `l.${listIdx}.${list.rows.length - 1}`;
					}
				} else if (target === 't') {
					editedStructure.tabularSections.push({ ...emptyRow, attributes: [] });
					newSpath = `t.${editedStructure.tabularSections.length - 1}`;
				} else {
					const idx = Number(target.split('.')[1]);
					if (editedStructure.tabularSections[idx]) {
						editedStructure.tabularSections[idx].attributes.push({ ...emptyRow });
						newSpath = `t.${idx}.a.${editedStructure.tabularSections[idx].attributes.length - 1}`;
					}
				}
				renderEditTab(spec.id);
				if (newSpath) {
					const added = contentRoot.querySelector(
						`[data-spath="${CSS.escape(newSpath)}"][data-sfield="name"]`
					);
					if (added) {
						added.focus();
					}
				}
				renderSaveBar();
			});
		}
	}

	function readonlyStructRowHtml(item) {
		const name = toDisplayText(item.name);
		const synonymRaw = typeof item.synonym === 'string' ? item.synonym.trim() : '';
		const synonym = synonymRaw && synonymRaw !== item.name ? synonymRaw : '';
		const comment = typeof item.comment === 'string' ? item.comment.trim() : '';
		return `<div class="struct-item"${comment ? ` title="${escapeHtml(comment)}"` : ''}>
			<span class="struct-item-name">${escapeHtml(name)}</span>
			<span class="struct-item-syn">${escapeHtml(synonym)}</span>
		</div>`;
	}

	function renderNamed(tab) {
		if (!contentRoot) {
			return;
		}
		const items = Array.isArray(tab.data) ? tab.data.map((x) => asObject(x)).filter((x) => x.name) : [];
		const rows = items.map((item) => readonlyStructRowHtml(item)).join('');
		contentRoot.innerHTML = `<div class="struct-list">${rows || '<div class="edit-ref-empty">(пусто)</div>'}</div>`;
	}

	function renderTabular(tab) {
		if (!contentRoot) {
			return;
		}
		const items = Array.isArray(tab.data) ? tab.data.map((x) => asObject(x)).filter((x) => x.name) : [];
		const blocks = items
			.map((item) => {
				const attrs = Array.isArray(item.attributes) ? item.attributes.map((x) => asObject(x)).filter((x) => x.name) : [];
				const nested = attrs.map((attr) => readonlyStructRowHtml(attr)).join('');
				return `<div class="struct-ts-block">${readonlyStructRowHtml(item)}
					<div class="struct-ts-body"><div class="struct-list">${nested || '<div class="edit-ref-empty">(пусто)</div>'}</div></div>
				</div>`;
			})
			.join('');
		contentRoot.innerHTML = blocks || '<div class="empty">Нет данных.</div>';
	}

	function renderSubsystemContent(data) {
		if (!contentRoot) {
			return;
		}
		const source = asObject(data);
		const summary = Array.isArray(source.summary) ? source.summary.map((x) => asObject(x)) : [];
		const items = Array.isArray(source.items) ? source.items.map((item) => toDisplayText(item)).filter(Boolean) : [];
		const summaryHtml =
			summary.length > 0
				? `<div class="summary-list">${summary
						.map((item) => `<div class="summary-item">
							<div class="summary-key">${escapeHtml(toDisplayText(item.type))}</div>
							<div class="summary-value">${escapeHtml(toDisplayText(item.count))}</div>
						</div>`)
						.join('')}</div>`
				: '<div class="empty">Нет данных для сводки.</div>';
		const itemsHtml =
			items.length > 0
				? `<div id="subsystemContentList" class="list">${items
						.map(
							(item, index) => `<div class="list-item">
								<div class="list-index">${index + 1}.</div>
								<div class="list-text">${escapeHtml(item)}</div>
							</div>`
						)
						.join('')}</div>`
				: '<div class="empty">Нет элементов состава.</div>';

		contentRoot.innerHTML = `
			<div class="section-title">Сводка по типам</div>
			${summaryHtml}
			<div class="section-title section-title-spaced">Полный состав</div>
			<div class="list-tools">
				<input id="subsystemContentFilter" class="list-filter" type="text" placeholder="Фильтр по составу..." />
			</div>
			${itemsHtml}`;

		const filterInput = /** @type {HTMLInputElement | null} */ (document.getElementById('subsystemContentFilter'));
		const listRoot = document.getElementById('subsystemContentList');
		if (!filterInput || !listRoot) {
			return;
		}
		filterInput.addEventListener('input', function () {
			const query = filterInput.value.trim().toLowerCase();
			const rows = listRoot.querySelectorAll('.list-item');
			for (const row of rows) {
				const text = row.textContent ? row.textContent.toLowerCase() : '';
				row.classList.toggle('hidden', query.length > 0 && !text.includes(query));
			}
		});
	}

	function renderList(data) {
		if (!contentRoot) {
			return;
		}
		const items = Array.isArray(data) ? data.map((item) => toDisplayText(item)).filter(Boolean) : [];
		if (items.length === 0) {
			contentRoot.innerHTML = '<div class="empty">Нет данных.</div>';
			return;
		}
		contentRoot.innerHTML = `
			<div class="list-tools">
				<input id="listFilterInput" class="list-filter" type="text" placeholder="Фильтр по списку..." />
			</div>
			<div id="listRoot" class="list">${items
			.map(
				(item, index) => `<div class="list-item">
					<div class="list-index">${index + 1}.</div>
					<div class="list-text">${escapeHtml(item)}</div>
				</div>`
			)
			.join('')}</div>`;
		const filterInput = /** @type {HTMLInputElement | null} */ (document.getElementById('listFilterInput'));
		const listRoot = document.getElementById('listRoot');
		if (!filterInput || !listRoot) {
			return;
		}
		filterInput.addEventListener('input', function () {
			const query = filterInput.value.trim().toLowerCase();
			const rows = listRoot.querySelectorAll('.list-item');
			for (const row of rows) {
				const text = row.textContent ? row.textContent.toLowerCase() : '';
				row.classList.toggle('hidden', query.length > 0 && !text.includes(query));
			}
		});
	}

	function renderKv(data) {
		if (!contentRoot) {
			return;
		}
		const source = asObject(data);
		const entries = Object.entries(source);
		if (entries.length === 0) {
			contentRoot.innerHTML = '<div class="empty">Нет данных.</div>';
			return;
		}
		contentRoot.innerHTML = `<div class="kv-list">${entries
			.map(
				([key, value]) => `<div class="kv-row">
						<div class="kv-key">${escapeHtml(key)}</div>
						<div class="kv-value">${escapeHtml(toDisplayText(value))}</div>
					</div>`
			)
			.join('')}</div>`;
	}

	function renderJson(data) {
		if (!contentRoot) {
			return;
		}
		const formatted = JSON.stringify(data ?? {}, null, 2);
		contentRoot.innerHTML = `<pre class="code">${escapeHtml(formatted)}</pre>`;
	}

	function toDisplayText(value) {
		if (value === null || value === undefined || value === '') {
			return '(пусто)';
		}
		if (typeof value === 'string') {
			const metadataRef = humanizeMetadataReference(value.trim());
			if (metadataRef) {
				return metadataRef;
			}
			return genericValueLabels[value.trim()] || value;
		}
		if (typeof value === 'boolean') {
			return value ? 'Да' : 'Нет';
		}
		if (typeof value === 'number') {
			return String(value);
		}
		if (Array.isArray(value)) {
			return value.map((item) => toDisplayText(item)).join(', ');
		}
		try {
			return JSON.stringify(value);
		} catch {
			return String(value);
		}
	}

	// Подчинённые объекты: в ссылке четыре части, читать её целиком незачем.
	const memberKindLabels = {
		StandardAttribute: 'Стандартный реквизит',
		Attribute: 'Реквизит',
		AddressingAttribute: 'Реквизит адресации',
		TabularSection: 'Табличная часть',
		Form: 'Форма',
		Template: 'Макет',
		Command: 'Команда',
		EnumValue: 'Значение',
		Recalculation: 'Перерасчёт',
	};

	function humanizeMetadataReference(value, fullPath = false) {
		const parts = value.split('.');
		if (fullPath && parts.length % 2 === 0 && objectKindLabel(parts[0])) {
			const labels = [objectKindLabel(parts[0]) + ' ' + parts[1]];
			for (let i = 2; i < parts.length; i += 2) {
				labels.push([memberKindLabels[parts[i]], parts[i + 1]].filter(Boolean).join(' '));
			}
			return labels.join(' / ');
		}
		if (parts.length === 4 && memberKindLabels[parts[2]]) {
			return `${memberKindLabels[parts[2]]}: ${parts[3]}`;
		}
		const match = /^([A-Za-z][A-Za-z0-9]*)\.(.+)$/.exec(value);
		if (!match) {
			return '';
		}
		const label = objectKindLabel(match[1]);
		if (!label || !match[2]) {
			return '';
		}
		return `${label}: ${match[2]}`;
	}

	function asObject(value) {
		return typeof value === 'object' && value !== null ? value : {};
	}

	function escapeHtml(value) {
		return String(value)
			.replaceAll('&', '&amp;')
			.replaceAll('<', '&lt;')
			.replaceAll('>', '&gt;')
			.replaceAll('"', '&quot;')
			.replaceAll("'", '&#39;');
	}

	const dataEditors = window.createMetadataObjectDataEditors({
		vscodeApi,
		contentRoot,
		model,
		editable,
		activeTab: () => activeTabId,
		renderContent,
		renderSaveBar,
		deepClone,
		escapeHtml,
		selectOptionsHtml,
		humanizeMetadataReference,
		structInputHtml,
		structAddButton,
		structDeleteButton,
		createMembershipRow,
	});

	renderOriginBadges();
	renderWarnings();
	renderReadonlyNotice();
	renderTabs();
	renderContent();
	initSaveBar();
	initExternalChange();
	renderSaveBar();
})();
