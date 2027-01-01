(function () {
	'use strict';

	/** @type {HTMLElement | null} */
	const initialEl = document.getElementById('metadata-object-initial');
	const iconRoot = document.currentScript?.src
		? new URL('../metadata-tree-icons/', document.currentScript.src).href : '';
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
	if (vscodeApi) { window.installPicturePicker(vscodeApi); }
	const editable = model.editable && typeof model.editable === 'object' ? model.editable : null;
	const pendingInheritanceResets = new Set();
	let editedProps = editable ? deepClone(editable.props) : null;
	let editedStructure =
		model.structureLists && (structureEditable(model.structureLists) || model.structureLists.supportsTabularSections)
			? structureEditsFromLists(model.structureLists)
			: null;
	const sectionExpansion = new WeakMap();
	let editFilter = '';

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
			type: item.type,
			baselineType: item.type,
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
		return row.deleted || !row.originalName || row.name !== row.originalName || row.synonym !== row.baselineSynonym ||
			JSON.stringify(row.type) !== JSON.stringify(row.baselineType);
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
		if (JSON.stringify(row.type) !== JSON.stringify(row.baselineType)) {
			out.type = row.type;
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
			if (typeof current !== 'object' || current === null || !Object.hasOwn(current, part)) {
				return undefined;
			}
			current = current[part];
		}
		return current;
	}

	function setPath(target, path, value) {
		if (!target || typeof target !== 'object') { return; }
		const parts = String(path).split('.');
		const key = parts.pop();
		if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') { return; }
		let current = target;
		for (const part of parts) {
			if (part === '__proto__' || part === 'constructor' || part === 'prototype' || !Object.hasOwn(current, part)
					|| typeof current[part] !== 'object' || current[part] === null) {
				return;
			}
			current = current[part];
		}
		current[key] = value;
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
	const editedCommandRoles = new Map();
	const commonChoices = new Map();
	let choiceRequest = 0;
	let commandRoles = [];
	let compactRole = '';
	let filterRoles = [];
	let filterRequest = 0;
	let allowedCommands;
	let exceptionsOnly = false;
	const compactMatrix = matchMedia('(max-width: 480px)');
	compactMatrix.addEventListener('change', () => {
		if (contentRoot.querySelector('.ci-role-picker')) { renderCommandInterfaceTab(); }
	});
	function roleSetting(entry, role) {
		const key = entry.command + ' ' + role;
		return editedCommandRoles.has(key) ? String(editedCommandRoles.get(key).value ?? '')
			: String(entry.roles.find((row) => row.role === role)?.value ?? '');
	}
	window.addEventListener('message', ({ data }) => {
		if (data?.type === 'commandRolesFiltered' && data.request === filterRequest) {
			filterRoles = data.roles;
			allowedCommands = data.commands ? new Set(data.commands) : undefined;
			if (contentRoot.querySelector('.ci-role-picker')) {
				renderCommandInterfaceTab();
				contentRoot.querySelector('.ci-roles-filter')?.focus({ preventScroll: true });
			}
			return;
		}
		if (data?.type !== 'commandRolesPicked') { return; }
		if (Array.isArray(data.roles)) { commandRoles = data.roles; }
		if (contentRoot.querySelector('.ci-role-picker')) {
			renderCommandInterfaceTab();
			contentRoot.querySelector('.ci-role-picker')?.focus({ preventScroll: true });
		}
	});
	const collapsedCommandGroups = new Set();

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
		return editedCommandOrder.length !== base.length || editedCommandOrder.some((entry, i) =>
			base[i].command !== entry.command || base[i].group !== entry.group);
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
	let roleTemplates;
	let templateIndex = 0;
	function templatesChanged() {
		return roleTemplates && JSON.stringify(roleTemplates) !== JSON.stringify(model.roleRights.templates);
	}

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
			editedCommandVisibility.size > 0 || editedCommandRoles.size > 0 || commonChoices.size > 0 ||
			editedCommandPlacement.size > 0 ||
			commandOrderDirty() ||
			orderListDirty(editedSubsystemsOrder, model.commandInterface && model.commandInterface.subsystemsOrder) ||
			orderListDirty(editedGroupsOrder, model.commandInterface && model.commandInterface.groupsOrder) ||
			templatesChanged() || editedRoleRights.size > 0 ||
			editedRoleFlags.size > 0 ||
			editedObjectRights.size > 0 || editedRestrictions.size > 0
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
		return field.enabledWhen.every((cond) => cond.positive
			? Number(getPath(editedProps, cond.path)) > 0 : getPath(editedProps, cond.path) === cond.equals);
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

	function renderReadonlyNotice() {
		webviewUi.supportNotice(document.getElementById('readonlyNotice'),
			editable?.readonly ? model.origin?.readonlyReason || 'Объект открыт только на просмотр.' : '');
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
	function recordersUnavailable() {
		return model.objectType === 'InformationRegister' &&
			(editedProps?.register?.writeMode !== 'RECORDER_SUBORDINATE' || fieldChanged('register.writeMode'));
	}

	function renderTabs() {
		if (activeTabId === 'recorders' && recordersUnavailable()) { activeTabId = 'edit_main'; }
		if (!tabsRoot) {
			return;
		}
		const subtabs = document.getElementById('subtabs');
		const parents = new Map([...parentTabs].filter(([, parent]) => tabs.some((tab) => tab.id === parent)));
		const section = parents.get(activeTabId) || activeTabId;
		const children = tabs.filter((tab) => parents.get(tab.id) === section);
		const scrollTop = tabsRoot.scrollTop;
		const restoreFocus = tabsRoot.contains(document.activeElement);
		tabsRoot.innerHTML = '';
		subtabs.replaceChildren();
		subtabs.classList.toggle('hidden', !children.length);
		function addButton(root, tab, selected, title = tab.title) {
			const button = document.createElement('button');
			button.type = 'button';
			button.className = 'tab' + (selected ? ' active' : '');
			button.disabled = tab.id === 'recorders' && recordersUnavailable();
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
		if (restoreFocus) { tabsRoot.querySelector('.active')?.focus({ preventScroll: true }); }
	}

	function renderContent() {
		if (!contentRoot) {
			return;
		}
		document.getElementById('propertyFilter').replaceChildren();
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
			case 'roleTemplates':
				renderRoleTemplates();
				return;
			case 'roleRights':
				renderRoleRightsTab();
				return;
			case 'composition':
				contentRoot.textContent = '';
				dataEditors.renderComposition(contentRoot, tab.id, tab.data);
				if (tab.id === 'sequences') {
					const field = editableFields().find((item) => item.path === 'document.sequenceFilling');
					if (field) {
						const label = document.createElement('label');
						label.className = 'sequence-filling';
						label.textContent = field.label;
						label.insertAdjacentHTML('beforeend', editControlHtml(field, 'sequence'));
						label.querySelector('select').addEventListener('change', (event) => {
							setPath(editedProps, field.path, event.target.value || null);
							renderSaveBar();
						});
						contentRoot.prepend(label);
					}
				}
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

	// При смене ширины сохраняем обе настройки и те же узлы с флажками и фокусом.
	const splitShares = new Map();
	let splitObserver = null;

	function treeControls(filter) {
		const toolbar = document.createElement('div');
		toolbar.className = 'tree-controls';
		toolbar.append(filter);
		for (const expand of [true, false]) {
			const action = document.createElement('button');
			action.type = 'button';
			action.className = 'struct-btn';
			action.title = expand ? 'Развернуть всё' : 'Свернуть всё';
			action.setAttribute('aria-label', action.title);
			action.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none">' +
				'<path d="M2.5 10V1.5h9M5.5 4.5h9v10h-9zM7 9.5h6' + (expand ? 'M10 6.5v6' : '') + '"/></svg>';
			action.addEventListener('click', () => {
				for (const twist of toolbar.parentElement.querySelectorAll('.subsys-twist[aria-expanded]')) {
					if (twist.getAttribute('aria-expanded') !== String(expand)) { twist.click(); }
				}
				action.focus();
			});
			toolbar.append(action);
		}
		return toolbar;
	}

	function renderSplitPanes(filter) {
		document.body.classList.add('split-view');
		const split = document.createElement('div');
		split.className = 'split';
		const top = document.createElement('div');
		top.className = 'split-pane split-top';
		top.append(filter);
		const sash = document.createElement('div');
		sash.className = 'split-sash';
		sash.tabIndex = 0;
		sash.setAttribute('role', 'separator');
		sash.title = 'Перетащите границу или используйте стрелки. Двойной щелчок сбрасывает размер.';
		const bottom = document.createElement('div');
		bottom.className = 'split-pane split-bottom';
		split.append(top, sash, bottom);

		const columns = () => getComputedStyle(split).flexDirection === 'row';
		const size = (pane) => columns() ? pane.offsetWidth : pane.offsetHeight;
		const total = () => size(top) + size(bottom);
		const property = (axis) => '--selected-' + axis;
		for (const [axis, share] of splitShares) {
			split.style.setProperty(property(axis), share);
		}
		function setSize(pixels) {
			const axis = columns() ? 'width' : 'height';
			if (pixels === null) {
				splitShares.delete(axis);
				split.style.removeProperty(property(axis));
				return;
			}
			const share = Math.min(90, Math.max(10, 100 * pixels / size(split))).toFixed(2) + '%';
			splitShares.set(axis, share);
			split.style.setProperty(property(axis), share);
		}
		splitObserver = new ResizeObserver(() => {
			sash.setAttribute('aria-label', columns() ? 'Ширина дерева' : 'Высота дерева');
			sash.setAttribute('aria-orientation', columns() ? 'vertical' : 'horizontal');
			if (total()) { sash.setAttribute('aria-valuenow', String(Math.round(100 * size(top) / total()))); }
		});
		splitObserver.observe(top);
		splitObserver.observe(bottom);
		sash.addEventListener('keydown', (event) => {
			const arrows = columns() ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
			if (!arrows.includes(event.key)) { return; }
			event.preventDefault();
			setSize(size(bottom) + (event.key === arrows[0] ? 1 : -1) * total() * 0.05);
		});
		sash.addEventListener('pointerdown', (event) => {
			if (event.button !== 0) { return; }
			event.preventDefault();
			sash.focus({ preventScroll: true });
			const coord = columns() ? 'clientX' : 'clientY';
			const start = size(bottom) + event[coord];
			sash.setPointerCapture(event.pointerId);
			sash.classList.add('dragging');
			sash.onpointermove = (next) => setSize(start - next[coord]);
			sash.onlostpointercapture = () => {
				sash.classList.remove('dragging');
				sash.onpointermove = null;
			};
		});
		sash.addEventListener('dblclick', () => setSize(null));
		return { split, top, bottom };
	}

	function treeIcon(kind) {
		const pair = model.icons?.[kind];
		const icon = document.createElement('span');
		if (!pair || !iconRoot) { return icon; }
		icon.className = 'metadata-tree-icon';
		icon.setAttribute('aria-hidden', 'true');
		for (const theme of ['light', 'dark']) {
			const src = pair[theme];
			// Каталог берём у загруженного скрипта, из модели нужны только тема и имя файла.
			const file = typeof src === 'string' && /\/metadata-tree-icons\/(dark\/)?([\w-]+\.svg)$/.exec(src);
			if (!file) { continue; }
			const image = document.createElement('img');
			image.alt = '';
			image.className = theme;
			image.src = iconRoot + (file[1] ? 'dark/' : '') + encodeURIComponent(file[2]);
			icon.append(image);
		}
		return icon;
	}

	/** Раскрывает свёрнутых предков узла дерева, прокручивает к нему, подсвечивает строку и ставит фокус на флажок. */
	function revealTreeNode(node) {
		for (let box = node.parentElement; box; box = box.parentElement) {
			if (box.classList.contains('subsys-children') && box.classList.contains('collapsed')) {
				box.classList.remove('collapsed');
				const twist = box.parentElement && box.parentElement.querySelector(':scope > .subsys-row > .subsys-twist');
				if (twist) {
					twist.textContent = '▾';
					twist.setAttribute('aria-expanded', 'true');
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

	/** В списке выбранных щелчок, Enter или пробел показывают узел в дереве. */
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

	/** Дерево подсистем с флажками участия и список подсистем, куда объект входит. */
	/** Один сеанс поиска временно раскрывает подходящие ветки обоих деревьев. */
	function treeSearchExpansion() {
		const previous = new WeakMap();
		return function (group, children, needle, matched) {
			if (needle && !previous.has(children)) {
				previous.set(children, children.classList.contains('collapsed'));
			}
			if (needle ? !matched : !previous.has(children)) { return; }
			const collapsed = !needle && previous.get(children);
			children.classList.toggle('collapsed', collapsed);
			const twist = group.querySelector(':scope > .subsys-row > .subsys-twist');
			twist.textContent = collapsed ? '▸' : '▾';
			twist.setAttribute('aria-expanded', String(!collapsed));
			if (!needle) { previous.delete(children); }
		};
	}

	function renderSubsystemsTab() {
		const expandMatches = treeSearchExpansion();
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
		filter.placeholder = 'Фильтр по списку…';
		filter.setAttribute('aria-label', 'Фильтр подсистем');
		const panes = renderSplitPanes(treeControls(filter));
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
				const item = splitListItem(entry.pathParts, () => reveal(elementByNode.get(entry.node)));
				item.prepend(treeIcon('Subsystem'));
				item.title = entry.pathParts.join(' / ');
				selectedList.append(item);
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
			label.append(treeIcon('Subsystem'), node.name);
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
				webviewUi.activateByKey(twist);
				twist.setAttribute('role', 'button');
				twist.setAttribute('aria-label', node.name);
				twist.setAttribute('aria-expanded', 'true');
				twist.addEventListener('click', function () {
					const collapsed = childrenBox.classList.toggle('collapsed');
					twist.setAttribute('aria-expanded', String(!collapsed));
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
					expandMatches(el, childrenBox, needle, visible);
				}
				el.classList.toggle('hidden', !visible);
				return visible;
			}
			for (const root of tree.querySelectorAll(':scope > .subsys-node')) {
				apply(root);
			}
		}
	}

	function commandPlacements() {
		if (!editedCommandPlacement.size) { return []; }
		const result = new Map(model.commandInterface.placement.map((item) => [item.command, item]));
		for (const [command, group] of editedCommandPlacement) {
			result.set(command, { command, group, place: result.get(command)?.place || 'Auto' });
		}
		return [...result.values()];
	}

	function commandCaption({ command, presentation }) {
		const parts = command.split('.');
		if (parts.length === 4 && parts[2] === 'StandardCommand') {
			const action = platformLabels().objectStandardCommands?.[parts[3]] || parts[3];
			return (presentation || parts[1]) + (['Open', 'OpenList'].includes(parts[3]) ? '' : ': ' + action.toLocaleLowerCase('ru'));
		}
		return presentation || (parts.length === 2 ? parts[1] : roleObjectCaption(command));
	}

	function commandRoleControl(entry, role, readonly, updateExceptions) {
		const key = entry.command + ' ' + role;
		const initial = entry.roles.find((row) => row.role === role)?.value ?? '';
		const select = document.createElement('select');
		select.className = 'ci-group-select';
		select.setAttribute('aria-label', commandCaption(entry) + ', ' + role.slice(5));
		for (const [value, label] of [['', 'Авто'], ['true', 'Да'], ['false', 'Нет']]) {
			select.add(new Option(label, value));
		}
		select.value = roleSetting(entry, role);
		select.disabled = readonly;
		select.classList.toggle('is-changed', editedCommandRoles.has(key));
		select.onchange = () => {
			select.classList.toggle('is-changed', select.value !== initial);
			if (select.value === initial) {
				editedCommandRoles.delete(key);
			} else {
				editedCommandRoles.set(key, { command: entry.command, role, value: select.value ? select.value === 'true' : null });
			}
			renderSaveBar();
			updateExceptions();
		};
		return select;
	}

	function renderCommandInterfaceTab(focusCommand) {
		if (!contentRoot) { return; }
		const model_ = model.commandInterface;
		if (!model_ || !Object.values(model_).some((entries) => entries.length > 0)) {
			contentRoot.innerHTML = '<div class="empty">Настроек командного интерфейса нет.</div>';
			return;
		}
		const readonly = !editable || editable.readonly === true;
		const previous = contentRoot.querySelector('.ci-viewport');
		contentRoot.textContent = '';
		const commandGroups = platformLabels().commandGroups || {};
		const commandGroupCaption = (group) => commandGroups[group] || group;
		const groups = Object.keys(commandGroups).filter((group) => !group.startsWith('Form'));
		const groupOrder = editedGroupsOrder || model_.groupsOrder;
		const sorted = groupOrder.filter((group) => groups.includes(group));
		const orderedGroups = groups.map((group) => groupOrder.includes(group) ? sorted.shift() : group);
		const order = editedCommandOrder || model_.order;
		const positions = new Map(order.map((item, index) => [item.command, index]));
		const rows = new Map(orderedGroups.map((group) => [group, []]));
		const roles = new Set();
		for (const section of model.refContent?.sections || []) {
			for (const group of section.groups) {
				if (group.tag === 'Role') { group.names.forEach((name) => roles.add('Role.' + name)); }
			}
		}
		for (const entry of model_.visibility) {
			const group = entry.outside ? '' : commandPlacementGroup(entry);
			if (!rows.has(group)) { rows.set(group, []); }
			rows.get(group).push(entry);
			entry.roles.forEach(({ role }) => roles.add(role));
		}

		commandRoles = commandRoles.filter((role) => roles.has(role));
		const toolbar = document.createElement('div');
		toolbar.className = 'ci-toolbar';
		const title = document.createElement('strong');
		title.textContent = 'Команды (' + model_.visibility.filter((item) => !item.outside).length + ')';
		const picker = document.createElement('button');
		picker.type = 'button';
		picker.className = 'ci-role-picker';
		picker.textContent = commandRoles.length ? 'Роли (' + commandRoles.length + ')…' : 'Выбрать роли…';
		picker.disabled = !roles.size;
		picker.onclick = () => vscodeApi?.postMessage({
			type: 'pickCommandRoles', value: commandRoles, section: [...roles].sort((a, b) => a.localeCompare(b, 'ru')),
		});
		const byRole = document.createElement('button');
		byRole.type = 'button';
		byRole.className = 'ci-roles-filter';
		byRole.disabled = !roles.size;
		byRole.textContent = filterRoles.length ? 'Отбор по ролям (' + filterRoles.length + ')…' : 'Отбор по ролям…';
		byRole.title = filterRoles.map((role) => role.slice(5)).join(', ');
		byRole.onclick = () => vscodeApi?.postMessage({
			type: 'filterCommandRoles', request: ++filterRequest, value: filterRoles,
			section: [...roles].sort((a, b) => a.localeCompare(b, 'ru')),
		});
		toolbar.append(title, picker, byRole);
		if (filterRoles.length) {
			const clear = document.createElement('button');
			clear.type = 'button';
			clear.textContent = 'Сбросить отбор';
			clear.onclick = () => {
				filterRequest++;
				filterRoles = [];
				allowedCommands = undefined;
				renderCommandInterfaceTab();
				contentRoot.querySelector('.ci-roles-filter')?.focus();
			};
			toolbar.append(clear);
		}
		const compact = compactMatrix.matches;
		if (!commandRoles.includes(compactRole)) { compactRole = commandRoles[0]; }
		const shownRoles = compact && compactRole ? [compactRole] : commandRoles;
		if (compact && commandRoles.length) {
			const choose = document.createElement('select');
			choose.className = 'ci-group-select ci-switch';
			choose.setAttribute('aria-label', 'Показать роль');
			commandRoles.forEach((role) => choose.add(new Option(role.slice(5), role)));
			choose.value = compactRole;
			choose.onchange = () => {
				compactRole = choose.value;
				renderCommandInterfaceTab();
				contentRoot.querySelector('.ci-switch')?.focus();
			};
			toolbar.append(choose);
		}
		const filter = document.createElement('label');
		const toggle = document.createElement('input');
		const counter = document.createElement('span');
		toggle.type = 'checkbox';
		toggle.checked = exceptionsOnly;
		filter.append(toggle, counter);
		if (shownRoles.length) { toolbar.append(filter); }
		const displayed = [];
		function updateExceptions() {
			let count = 0;
			let total = 0;
			for (const { entry, row } of displayed) {
				const overrides = shownRoles.filter((role) => roleSetting(entry, role) !== '').length;
				const allowed = !allowedCommands || allowedCommands.has(entry.command);
				if (allowed) { count += overrides; }
				row.hidden = !allowed || Boolean(exceptionsOnly && shownRoles.length && !overrides);
				if (!row.hidden && !entry.outside) { total++; }
				if (row.hidden && row.contains(document.activeElement)) { toggle.focus(); }
			}
			title.textContent = 'Команды (' + total + ')';
			counter.textContent = 'Только исключения (' + count + ')';
			for (const section of table.querySelectorAll('details')) {
				const shown = section.querySelectorAll('.ci-command:not([hidden])').length;
				section.hidden = !shown;
				const caption = section.querySelector('summary span');
				caption.textContent = caption.dataset.caption + ' (' + shown + ')';
			}
		}
		toggle.onchange = () => {
			exceptionsOnly = toggle.checked;
			updateExceptions();
		};
		const viewport = document.createElement('div');
		viewport.className = 'ci-viewport';
		const table = document.createElement('div');
		table.className = 'ci-table';
		table.style.setProperty('--role-count', String(shownRoles.length));
		viewport.append(table);
		if (model_.visibility.length) { contentRoot.append(toolbar, viewport); }
		const header = document.createElement('div');
		header.className = 'ci-header';
		const heading = document.createElement('span');
		heading.textContent = 'Команда';
		const visibility = document.createElement('span');
		visibility.textContent = compact ? 'Всем' : 'Видимость';
		header.append(heading, visibility);
		for (const role of shownRoles) {
			const column = document.createElement('div');
			column.className = 'ci-role-heading';
			const name = document.createElement('span');
			name.title = role.slice(5);
			// Разрешаем перенос между словами, сохраняя исходное имя роли при копировании.
			for (const part of name.title.split(/(?<=[\p{Ll}\d])(?=\p{Lu})/u)) {
				if (name.childNodes.length) { name.append(document.createElement('wbr')); }
				name.append(part);
			}
			const hide = document.createElement('button');
			hide.type = 'button';
			hide.className = 'struct-btn';
			hide.textContent = '×';
			hide.title = 'Скрыть столбец';
			hide.setAttribute('aria-label', hide.title + ' ' + name.textContent);
			hide.onclick = () => {
				commandRoles = commandRoles.filter((item) => item !== role);
				renderCommandInterfaceTab();
				contentRoot.querySelector('.ci-role-picker')?.focus({ preventScroll: true });
			};
			column.append(name, hide);
			header.append(column);
		}
		table.append(header);
		if (!compact && shownRoles.length) {
			const widths = shownRoles.map(() => 'var(--role-width)');
			function setRoleWidth(index, width) {
				widths[index] = width || 'var(--role-width)';
				table.style.setProperty('--role-columns', widths.join(' '));
				table.style.minWidth = 'calc(var(--command-width) + var(--visibility-width) + ' + widths.join(' + ') + ')';
			}
			shownRoles.forEach((role, i) => resizeRightsColumn(table, header.children[i + 2], i + 2,
				(width) => setRoleWidth(i, width), 'role-' + role));
		}
		let target;
		for (const [group, entries] of rows) {
			if (!entries.length) { continue; }
			entries.sort((a, b) => (positions.get(a.command) ?? Infinity) - (positions.get(b.command) ?? Infinity)
				|| commandCaption(a).localeCompare(commandCaption(b), 'ru'));
			const section = document.createElement('details');
			section.open = group ? !collapsedCommandGroups.has(group) : collapsedCommandGroups.has('');
			const summary = document.createElement('summary');
			const caption = document.createElement('span');
			caption.dataset.caption = group ? commandGroupCaption(group) : 'Настройки вне состава';
			summary.append(caption);
			section.append(summary);
			section.ontoggle = () => {
				if (section.isConnected) {
					if (section.open === !!group) { collapsedCommandGroups.delete(group); } else { collapsedCommandGroups.add(group); }
				}
			};
			table.append(section);
			entries.forEach((entry, index) => {
				const command = entry.command;
				const row = document.createElement('div');
				row.className = 'ci-command';
				const label = document.createElement('label');
				label.title = roleObjectCaption(command.split('.').slice(0, 2).join('.'));
				const box = document.createElement('input');
				box.type = 'checkbox';
				box.checked = commandVisibilityChecked(command);
				box.disabled = readonly;
				box.setAttribute('aria-label', 'Видимость: ' + commandCaption(entry));
				box.onchange = () => {
					toggleCommandVisibility(command, box.checked);
					renderSaveBar();
				};
				box.id = 'ciVisible' + model_.visibility.indexOf(entry);
				label.htmlFor = box.id;
				label.append(treeIcon(command.split('.')[0]), commandCaption(entry));
				const name = document.createElement('div');
				name.className = 'ci-name';
				name.append(label);
				row.append(name, box);
				if (focusCommand === command) { target = box; }
				if (!readonly && group) {
					const actions = moveButtons(index, entries.length, (from, to) => {
						const next = entries.map((item) => ({ command: item.command, group }));
						[next[from], next[to]] = [next[to], next[from]];
						const members = new Set(entries.map((item) => item.command));
						editedCommandOrder = [...order.filter((item) => !members.has(item.command)), ...next];
						renderCommandInterfaceTab(command);
						renderSaveBar();
					});
					const placement = document.createElement('select');
					placement.className = 'ci-group-select';
					placement.setAttribute('aria-label', 'Размещение: ' + commandCaption(entry));
					for (const option of new Set([...groups, group, entry.group])) {
						placement.add(new Option(commandGroupCaption(option), option));
					}
					placement.value = group;
					placement.onchange = () => {
						setCommandPlacement(entry, placement.value);
						if (positions.has(command)) {
							editedCommandOrder = order.map((item) =>
								item.command === command ? { command, group: placement.value } : item);
						}
						collapsedCommandGroups.delete(placement.value);
						renderCommandInterfaceTab(command);
						renderSaveBar();
					};
					actions.prepend(placement);
					const menu = document.createElement('button');
					menu.className = 'struct-btn ci-menu';
					menu.type = 'button';
					menu.title = 'Переместить';
					menu.setAttribute('aria-label', 'Переместить ' + commandCaption(entry));
					menu.textContent = '…';
					actions.popover = 'auto';
					menu.popoverTargetElement = actions;
					actions.addEventListener('toggle', () => {
						if (!actions.matches(':popover-open')) { return; }
						const rect = menu.getBoundingClientRect();
						actions.style.left = Math.max(4, Math.min(rect.left, innerWidth - actions.offsetWidth - 8)) + 'px';
						actions.style.top = (rect.bottom + actions.offsetHeight < innerHeight ? rect.bottom : Math.max(0, rect.top - actions.offsetHeight)) + 'px';
						placement.focus();
					});
					name.append(menu, actions);
				}
				for (const role of shownRoles) { row.append(commandRoleControl(entry, role, readonly, updateExceptions)); }
				displayed.push({ row, entry });
				section.append(row);
			});
		}
		updateExceptions();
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

		if (previous) {
			viewport.scrollLeft = previous.scrollLeft;
			viewport.scrollTop = previous.scrollTop;
		}
		target?.focus();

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
	const rightsWidths = new Map();

	function resizeRightsColumn(table, header, index, applyWidth, id = index) {
		const key = activeTabId + ':' + id;
		const handle = document.createElement('span');
		handle.className = 'rights-divider';
		handle.tabIndex = 0;
		handle.setAttribute('role', 'separator');
		handle.setAttribute('aria-orientation', 'vertical');
		handle.setAttribute('aria-label', 'Ширина столбца ' + (header.title || header.textContent));
		handle.title = 'Перетащите границу или используйте стрелки. Двойной щелчок сбрасывает ширину.';
		header.append(handle);
		function setWidth(width) {
			const min = index ? 32 : 90;
			const px = Math.max(min, Math.min(Math.round(width), index ? 400 : Math.max(min, window.innerWidth - 100)));
			rightsWidths.set(key, px);
			if (applyWidth) {
				applyWidth(px + 'px');
				handle.setAttribute('aria-valuenow', String(px));
				return;
			}
			header.style.width = px + 'px';
			header.style.minWidth = header.style.width;
			if (!index) { table.style.setProperty('--rights-label', header.style.width); }
			table.classList.add('resized');
			handle.setAttribute('aria-valuenow', String(px));
		}
		if (rightsWidths.has(key)) { setWidth(rightsWidths.get(key)); }
		handle.addEventListener('keydown', (event) => {
			if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) { return; }
			event.preventDefault();
			setWidth(header.offsetWidth + (event.key === 'ArrowLeft' ? -10 : 10));
		});
		handle.addEventListener('pointerdown', (event) => {
			if (event.button !== 0) { return; }
			event.preventDefault();
			const start = event.clientX;
			const width = header.offsetWidth;
			handle.setPointerCapture(event.pointerId);
			handle.onpointermove = (next) => setWidth(width + next.clientX - start);
			handle.onlostpointercapture = () => { handle.onpointermove = null; };
		});
		handle.addEventListener('dblclick', () => {
			rightsWidths.delete(key);
			applyWidth?.('');
			header.style.width = header.style.minWidth = '';
			if (!index) { table.style.removeProperty('--rights-label'); }
			handle.removeAttribute('aria-valuenow');
			table.classList.toggle('resized', Boolean(table.querySelector('th[style*="width"]')));
		});
	}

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

	function renderRoleTemplates() {
		const readonly = !editable || editable.readonly;
		roleTemplates ??= deepClone(model.roleRights.templates);
		templateIndex = Math.max(0, Math.min(templateIndex, roleTemplates.length - 1));
		const item = roleTemplates[templateIndex];
		contentRoot.innerHTML = '<div class="template-tools"><select class="edit-input" aria-label="Шаблон ограничения"></select>' +
			(readonly ? '' : '<button type="button" class="ghost-btn">Добавить</button>' +
				(item ? structDeleteButton(false, 'data-remove-template') : '')) + '</div>' +
			(item ? '<label class="template-name">Имя<input class="edit-input"></label>' +
				'<textarea class="edit-input template-condition" aria-label="Текст ограничения" spellcheck="false"></textarea>'
				: '<div class="empty">Шаблонов нет.</div>');
		const select = contentRoot.querySelector('select');
		select.disabled = !item;
		for (const entry of roleTemplates) { select.add(new Option(entry.name)); }
		select.selectedIndex = templateIndex;
		select.addEventListener('change', () => {
			templateIndex = select.selectedIndex;
			renderRoleTemplates();
			contentRoot.querySelector('select').focus();
		});
		contentRoot.querySelector('.ghost-btn')?.addEventListener('click', () => {
			templateIndex = roleTemplates.push({ name: '', condition: '' }) - 1;
			renderRoleTemplates();
			contentRoot.querySelector('input').focus();
			renderSaveBar();
		});
		if (!item) { return; }
		const name = contentRoot.querySelector('input');
		const condition = contentRoot.querySelector('textarea');
		name.value = item.name;
		condition.value = item.condition;
		name.readOnly = condition.readOnly = readonly;
		name.addEventListener('input', () => {
			item.name = name.value;
			select.options[templateIndex].text = name.value;
			renderSaveBar();
		});
		condition.addEventListener('input', () => {
			item.condition = condition.value;
			renderSaveBar();
		});
		contentRoot.querySelector('[data-remove-template]')?.addEventListener('click', () => {
			webviewUi.confirmRemoval(item.name || 'Новый шаблон', () => {
				if (roleTemplates?.[templateIndex] !== item) { return; }
				roleTemplates.splice(templateIndex, 1);
				renderRoleTemplates();
				renderSaveBar();
			});
		});
	}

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
			Array.from(head.children).forEach((header, i) => resizeRightsColumn(table, header, i));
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
				note.textContent = 'Вне таблицы: ' + extras.join('; ');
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
	const editedRestrictions = new Map();

	function restrictionRows(role, right) {
		return (role.restrictions?.[right] || []).map(({ fields, condition }, index) => ({ index, fields, condition }));
	}

	function restrictionError() {
		for (const [key, rows] of editedRestrictions) {
			const seen = new Set();
			for (const row of rows) {
				if (!row.condition.trim()) { return key.split(' ')[0] + '. Заполните условие ограничения.'; }
				for (const name of row.fields.length ? row.fields : ['']) {
					const field = name.toLowerCase();
					if (seen.has(field)) { return 'Для поля «' + (name || 'Другие поля') + '» уже есть условие.'; }
					seen.add(field);
				}
			}
		}
		return '';
	}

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
			return a.name.localeCompare(b.name, 'ru');
		});
		// Права пишутся в файлы ролей: правку закрывает поддержка роли, а не объекта
		const canEdit = Boolean(editable) && !editable.readonly && model_.editable === true;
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
			detail.replaceChildren();
			const role = roles.find((item) => item.name === objectRightsView.selected);
			const rules = (right) => editedRestrictions.get(objectRightKey(role.name, right)) || restrictionRows(role, right);
			const restricted = role ? rights.filter((right) => rules(right).length) : [];
			const available = role && canEdit && !role.readonlyReason ? rights.filter((right) =>
				['Read', 'Insert', 'Update', 'Delete'].includes(right) && objectRightChecked(role, right)) : [];
			function change(right, rows, refresh) {
				const key = objectRightKey(role.name, right);
				if (JSON.stringify(rows) === JSON.stringify(restrictionRows(role, right))) { editedRestrictions.delete(key); }
				else { editedRestrictions.set(key, rows); }
				if (refresh) { renderMatrix(); renderDetail(); }
				renderSaveBar();
			}
			const children = model.objectType !== 'Subsystem' && Array.isArray(role?.children) ? role.children : [];
			detail.hidden = !role || (!available.length && !restricted.length && !children.length);
			if (detail.hidden) { return; }
			const title = document.createElement('div');
			title.className = 'object-rights-detail-title';
			title.textContent = role.name;
			detail.appendChild(title);
			if (available.length || restricted.length) {
				const actions = document.createElement('div');
				actions.className = 'rights-controls';
				actions.appendChild(sectionTitle('Ограничения доступа к данным'));
				if (available.length) {
					const add = document.createElement('select');
					add.className = 'edit-input';
					add.setAttribute('aria-label', 'Добавить ограничение');
					add.appendChild(new Option('+ Ограничение…', ''));
					for (const right of available) { add.appendChild(new Option(rightLabel(right), right)); }
					add.addEventListener('change', () => {
						const right = add.value;
						if (!right) { return; }
						change(right, [...rules(right), { fields: [], condition: '' }], true);
						detail.querySelector('textarea[data-new-condition]')?.focus();
					});
					actions.appendChild(add);
				}
				const templates = document.createElement('button');
				templates.type = 'button';
				templates.className = 'edit-module-link';
				templates.textContent = 'Шаблоны роли';
				templates.onclick = () => vscodeApi.postMessage({ type: 'openRoleTemplates', name: role.name });
				actions.appendChild(templates);
				detail.appendChild(actions);
				for (const right of restricted) {
					// Ограничение остаётся записанным и у снятого права
					const granted = objectRightChecked(role, right);
					const rows = rules(right);
					for (const restriction of rows) {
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
						const writable = canEdit && !role.readonlyReason && ['Read', 'Insert', 'Update', 'Delete'].includes(right);
						if (writable) {
							head.firstChild.textContent = rightLabel(right);
							const fieldsInput = document.createElement('input');
							fieldsInput.className = 'edit-input';
							fieldsInput.placeholder = 'Другие поля';
							fieldsInput.value = restriction.fields.join(', ');
							fieldsInput.setAttribute('aria-label', 'Поля через запятую');
							fieldsInput.oninput = () => {
								restriction.fields = fieldsInput.value.split(',').map((field) => field.trim()).filter(Boolean);
								change(right, rows);
							};
							head.appendChild(fieldsInput);
							const remove = document.createElement('button');
							remove.type = 'button';
							remove.className = 'struct-btn';
							remove.textContent = '×';
							remove.title = 'Удалить';
							remove.setAttribute('aria-label', 'Удалить ограничение');
							remove.onclick = () => webviewUi.confirmRemoval('Ограничение ' + rightLabel(right),
								() => change(right, rows.filter((other) => other !== restriction), true));
							head.appendChild(remove);
						}
						const text = document.createElement('textarea');
						text.className = 'object-rights-condition edit-input';
						text.rows = Math.min(8, Math.max(2, restriction.condition.split('\n').length));
						text.setAttribute('aria-label', 'Условие ' + rightLabel(right));
						text.readOnly = !writable;
						if (restriction.index === undefined) { text.dataset.newCondition = ''; }
						text.value = restriction.condition;
						text.oninput = () => { restriction.condition = text.value; change(right, rows); };
						item.appendChild(text);
						detail.appendChild(item);
					}
				}
			}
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
					|| (role.synonym || '').toLowerCase().includes(needle)
					|| role.name.toLowerCase().includes(needle);
			});
			if (!visible.some((role) => role.name === objectRightsView.selected)) {
				objectRightsView.selected = undefined;
				renderDetail();
			}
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
			Array.from(head.children).forEach((header, i) => resizeRightsColumn(table, header, i));
			thead.appendChild(head);
			table.appendChild(thead);
			const tbody = document.createElement('tbody');
			for (const role of visible) {
				const tr = document.createElement('tr');
				tr.className = (role.setForNewObjects ? 'object-rights-new' : '')
					+ (role.name === objectRightsView.selected ? ' is-selected' : '');
				const nameTd = document.createElement('td');
				nameTd.className = 'rights-object-col';
				nameTd.textContent = role.name;
				nameTd.title = [role.synonym || role.name, role.readonlyReason].filter(Boolean).join('\n');
				tr.appendChild(nameTd);
				const rowEditable = canEdit && !role.readonlyReason;
				let rowChanged = false;
				for (const right of rights) {
					const td = document.createElement('td');
					if (editedObjectRights.has(objectRightKey(role.name, right)) || editedRestrictions.has(objectRightKey(role.name, right))) {
						td.className = 'object-rights-changed';
						rowChanged = true;
					}
					const input = document.createElement('input');
					input.type = 'checkbox';
					input.checked = objectRightChecked(role, right);
					input.disabled = !rowEditable;
					input.title = rightLabel(right);
					input.setAttribute('aria-label', role.name + ', ' + rightLabel(right));
					input.addEventListener('change', function () {
						toggleObjectRight(role, right, input.checked);
						renderMatrix();
						renderDetail();
						renderSaveBar();
					});
					td.appendChild(input);
					if ((editedRestrictions.get(objectRightKey(role.name, right)) || role.restrictions?.[right])?.length) {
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
	let criterionFields;
	let criterionRequest = 0;
	let criterionError = '';
	window.addEventListener('message', ({ data: message }) => {
		if (message?.type !== 'criterionFields' || message.request !== criterionRequest) { return; }
		criterionFields = message.fields || {};
		criterionError = message.error || '';
		if (activeTabId === 'refContent') { renderRefContentTab(); }
	});

	// Исходные и уже выбранные ссылки остаются видимыми даже после смены типа.
	function criterionSection(section) {
		const wanted = new Set([...typesOf(editedProps.valueType), ...(editedProps.valueType?.typeSets || [])]);
		const groups = new Map();
		const available = new Set();
		for (const [ref, types] of Object.entries(criterionFields)) {
			if (!types.some((type) => wanted.has(type)) && !contentChecked(section, ref) && !section.refs.includes(ref)) { continue; }
			const [tag, ...parts] = ref.split('.');
			if (!groups.has(tag)) { groups.set(tag, { tag, label: objectKindLabel(tag) || tag, names: [] }); }
			groups.get(tag).names.push(parts.join('.'));
			available.add(ref);
		}
		return { ...section, groups: [...groups.values()], extras: section.refs.filter((ref) => !available.has(ref)) };
	}

	function renderRefContentTab() {
		if (!contentRoot) {
			return;
		}
		const refContent = model.refContent;
		let sections = refContent && Array.isArray(refContent.sections) ? refContent.sections : [];
		if (model.objectKind === 'filterCriterion' && editedProps?.valueType) {
			if (!criterionFields) {
				contentRoot.textContent = 'Чтение реквизитов…';
				vscodeApi?.postMessage({ type: 'loadCriterionFields', request: ++criterionRequest });
				return;
			}
			sections = sections.map(criterionSection);
		}
		if (sections.length === 0) {
			contentRoot.innerHTML = '<div class="empty">Нет данных.</div>';
			return;
		}
		const readonly = !editable || editable.readonly === true;
		contentRoot.textContent = '';
		const filter = document.createElement('input');
		filter.type = 'text';
		filter.className = 'list-filter';
		filter.placeholder = 'Фильтр по списку…';
		filter.setAttribute('aria-label', 'Фильтр объектов');
		const panes = renderSplitPanes(treeControls(filter));
		if (criterionError) {
			const warning = document.createElement('div');
			warning.textContent = criterionError;
			contentRoot.append(warning);
		}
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
				// Строки добавлены в порядке дерева. Ссылки без узла оставляем в конце.
				const ordered = [];
				for (const ref of rowByRef.keys()) {
					if (refs.delete(ref)) { ordered.push(ref); }
				}
				return [...ordered, ...refs];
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
					const label = refCaption(ref);
					const item = splitListItem([label], row ? () => reveal(row) : null);
					item.prepend(treeIcon(ref.split('.')[0]));
					item.title = label;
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
				row.dataset.reference = ref;
				row.dataset.referenceSection = section.key;
				rowByRef.set(ref, row);
				return row;
			}

			function groupBlock(title, rows, expanded, kind) {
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
				head.append(treeIcon(kind), caption);
				wrap.appendChild(head);
				const childrenBox = document.createElement('div');
				childrenBox.className = 'subsys-children';
				for (const row of rows) {
					childrenBox.appendChild(row);
				}
				wrap.appendChild(childrenBox);
				const setState = (collapsed) => {
					childrenBox.classList.toggle('collapsed', collapsed);
					twist.setAttribute('aria-expanded', String(!collapsed));
					twist.textContent = collapsed ? '▸' : '▾';
				};
				twist.setAttribute('role', 'button');
				twist.setAttribute('aria-label', title);
				webviewUi.activateByKey(twist);
				setState(!expanded);
				const toggle = () => setState(!childrenBox.classList.contains('collapsed'));
				head.addEventListener('click', toggle);
				return wrap;
			}

			for (const group of section.groups) {
				const rows = group.names.map((name) => refRow(group.tag + '.' + name,
					name.split('.').filter((_, index) => index % 2 === 0).join('.')));
				// Раскрыта группа, где уже есть отмеченные: остальное свёрнуто, иначе список неподъёмный
				const expanded =
					section.groups.length === 1 ||
					group.names.some((name) => contentChecked(section, group.tag + '.' + name));
				tree.appendChild(groupBlock(group.label, rows, expanded, group.tag));
			}
			if (Array.isArray(section.extras) && section.extras.length > 0) {
				const rows = section.extras.map((ref) => refRow(ref, refCaption(ref)));
				tree.appendChild(groupBlock('Отдельные реквизиты', rows, true, 'CommonAttribute'));
			}
			renderSelected();
			return tree;
		}

		const trees = sections.map((section) => renderSection(section));
		const expandMatches = treeSearchExpansion();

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
					expandMatches(groupEl, childrenBox, needle, any);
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

	const PRIMITIVE_TYPES = model.primitiveTypes;
	const TYPE_DEFAULT_QUALIFIERS = model.defaultQualifiers;

	/** Типы значения списком: пусто - платформа такого не примет, о чём и говорим. */
	function typesOf(value) {
		return value && Array.isArray(value.types) ? value.types.filter((item) => typeof item === 'string') : [];
	}

	/** Подпись типа: примитивы по-русски, ссылочные без служебного префикса. */
	function typeLabel(type) {
		const primitive = PRIMITIVE_TYPES.find((option) => option.value === type);
		if (primitive) { return primitive.label; }
		const reference = /^cfg:(\w+?)(?:Ref|Object)?\.(.+)$/.exec(type);
		if (!reference) { return String(type).replace(/^cfg:/, ''); }
		const kind = objectKindLabel(reference[1]);
		return kind ? kind + ': ' + reference[2] : reference[2];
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
			`<label class="type-row"><span class="type-label">${escapeHtml(label)}</span>${html}</label>`;
		const num = (qualifier, key, current) =>
			`<input class="edit-input type-input" type="text" inputmode="numeric" value="${escapeHtml(
				current == null ? '' : String(current)
			)}" data-type-path="${escapeHtml(field.path)}" data-type-qualifier="${escapeHtml(qualifier)}" data-type-key="${escapeHtml(key)}"${disabled} />`;
		const select = (qualifier, key, current, options) =>
			`<select class="edit-input type-input" data-type-path="${escapeHtml(
				field.path
			)}" data-type-qualifier="${escapeHtml(qualifier)}" data-type-key="${escapeHtml(key)}"${disabled}>${options
				.map(
					(option) =>
						`<option value="${escapeHtml(option.value)}"${option.value === current ? ' selected' : ''}>${escapeHtml(
							option.label
						)}</option>`
				)
				.join('')}</select>`;
		const spec = model.qualifierGroups.find((item) => item.type === type);
		if (!spec || spec.group === 'binaryDataQualifiers') { return ''; }
		const current = value?.[spec.group] || {};
		const defaults = TYPE_DEFAULT_QUALIFIERS[type]?.[spec.group] || {};
		const fields = spec.fields.map(({ key, label, options }) => {
			const shown = current[key] ?? defaults[key];
			return row(label, options ? select(spec.group, key, shown, options) : num(spec.group, key, shown));
		}).join('');
		if (spec.group !== 'stringQualifiers') { return fields; }
		const unlimited = String(current.length ?? defaults.length) === '0';
		return fields + '<label class="type-unlimited"><input type="checkbox" data-unlimited' +
			(unlimited ? ' checked' : '') + disabled + '>Неограниченная длина</label>';
	}

	function typeControlHtml(field, value, disabled, fieldId) {
		const id = fieldId ? ` id="${fieldId}"` : '';
		const types = typesOf(value);
		const source = field.path === 'eventSubscription.source';
		const shown = Array.isArray(value?.typeSets) ? types.concat(value.typeSets) : types;
		const caption = shown.map(source ? subscriptionSourceLabel : typeLabel).join(', ') || 'Выбрать…';
		const qualifiers = types.map((type) => typeQualifierRows(field, value, type, disabled)).join('');
		return `<div class="type-control">
			<button type="button"${id} class="edit-input type-picker" data-pick-type="${escapeHtml(field.path)}"
				title="${escapeHtml(caption)}" aria-label="${escapeHtml(field.label || 'Тип')}: ${escapeHtml(caption)}"${disabled}>
				<span>${escapeHtml(caption)}</span><span aria-hidden="true">…</span>
			</button>${qualifiers}
		</div>`;
	}

	let formRequest = 0;
	let pendingForm;
	function formReferenceHtml(input, disabled) {
		return '<span class="edit-method" data-form-reference>' + input +
			'<button type="button" class="struct-btn" data-pick-form title="Выбрать" aria-label="Выбрать форму"' + disabled + '>…</button>' +
			'<button type="button" class="struct-btn" data-open-form title="Открыть" aria-label="Открыть форму">↗</button></span>';
	}

	window.addEventListener('message', ({ data }) => {
		if (data?.type !== 'choiceFormSelected' || !pendingForm || pendingForm.id !== data.id) { return; }
		const { input, original } = pendingForm;
		pendingForm = null;
		if (input.isConnected && !input.disabled && input.value === original) {
			input.value = data.value;
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.focus();
		}
	});

	contentRoot?.addEventListener('click', (event) => {
		const button = event.target.closest('[data-form-reference] button');
		if (!button) { return; }
		const input = button.parentElement.querySelector('input');
		if (button.hasAttribute('data-open-form')) {
			if (input.value.trim()) { vscodeApi.postMessage({ type: 'openChoiceForm', name: input.value.trim() }); }
			else { input.focus(); }
		} else if (!input.disabled) {
			pendingForm = { input, original: input.value, id: ++formRequest };
			vscodeApi.postMessage({ type: 'pickChoiceForm', id: formRequest, types: typesOf(editedProps?.commonAttribute?.type) });
		}
	});

	function editControlHtml(field, index) {
		const value = field.path ? getPath(editedProps, field.path) : undefined;
		const disabled = editable?.readonly || field.readonly || !fieldEnabled(field) ? ' disabled' : '';
		const id = `editField_${index}`;
		switch (field.control) {
			case 'check': {
				const checked = value === true ? ' checked' : '';
				return `<input id="${id}" class="edit-check" type="checkbox" data-path="${escapeHtml(field.path)}" data-control="check"${checked}${disabled} />`;
			}
			case 'number':
				return `<input id="${id}" class="edit-input" type="number" min="0" data-path="${escapeHtml(field.path)}" data-control="number" value="${escapeHtml(value === null || value === undefined ? '' : String(value))}"${disabled} />`;
			case 'picture': {
				const caption = value?.replace(/^CommonPicture\./, '') || 'Выбрать…';
				return `<div class="type-control"><button type="button" id="${id}" class="edit-input type-picker"
					data-pick-type="picture" title="${escapeHtml(caption)}" aria-label="Картинка: ${escapeHtml(caption)}"${disabled}>
					<span class="picture-caption"><img hidden alt="" width="20" height="20">${escapeHtml(caption)}</span><span aria-hidden="true">…</span>
				</button></div>`;
			}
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
				return '<button type="button" class="edit-module-link" id="' + id + '" data-job-schedule>Открыть</button>';
			case 'moduleLink':
				return `<button type="button" id="${id}" class="edit-module-link" data-module-kind="${escapeHtml(field.path)}">Открыть</button>`;
			case 'type':
				return typeControlHtml(field, value, disabled, id);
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
				if (field.secret) {
					return `<span class="edit-method"><input id="${id}" class="edit-input" type="password" autocomplete="new-password" data-path="${escapeHtml(field.path)}" data-control="text" value="${escapeHtml(text)}"${disabled} />
						<button type="button" class="ghost-btn" data-reveal-secret="${id}">Показать</button></span>`;
				}
				const linked = field.methodLink && text.trim();
				const input = `<input id="${id}" class="edit-input" type="text" data-path="${escapeHtml(field.path)}" data-control="text" value="${escapeHtml(text)}"${disabled}${linked ? ' hidden' : ''} />`;
				if (field.path.endsWith('.choiceForm')) { return formReferenceHtml(input, disabled); }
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
			const controls = readonly ? '' : `<span class="struct-actions-inline" role="group" aria-label="${name}">
				<button type="button" class="struct-btn" ${action('rename', name)}
					title="Переименовать" aria-label="Переименовать">✎</button>
				${structDeleteButton(false, action('delete', name))}
			</span>`;
			return `<div class="struct-item">
				<button type="button" class="edit-module-link struct-item-name" ${action('open', name)}>${name}</button>
				${controls}
			</div>`;
		}).join('');
		const addButton = readonly ? '' : `<div class="struct-add-row">${structAddButton(
			kind === 'form' ? '+ Форма…' : '+ СКД…',
			action('add', '')
		)}</div>`;
		return `<div class="struct-list file-children">${rows || '<div class="edit-ref-empty">(пусто)</div>'}${addButton}</div>`;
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
			const reveal = event.target.closest?.('[data-reveal-secret]');
			if (reveal) {
				const input = document.getElementById(reveal.dataset.revealSecret);
				input.type = input.type === 'password' ? 'text' : 'password';
				reveal.textContent = input.type === 'password' ? 'Показать' : 'Скрыть';
				return;
			}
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

	// Выбор групп живёт в открытой вкладке редактора, вне сохраняемой модели.
	const collapsedGroups = new Set();

	let reverseSources;
	let loadingSources = false;
	function renderBasedOnSources() {
		const root = contentRoot.querySelector('[data-based-on-sources]');
		if (!root) { return; }
		root.textContent = '';
		if (!reverseSources) {
			const load = document.createElement('button');
			load.className = 'edit-module-link';
			load.type = 'button';
			load.textContent = loadingSources ? 'Поиск…' : 'Показать связанные объекты';
			load.disabled = loadingSources;
			load.onclick = () => {
				loadingSources = true;
				renderBasedOnSources();
				vscodeApi?.postMessage({ type: 'loadBasedOn' });
			};
			root.append(load);
			return;
		}
		if (!reverseSources.length) { root.textContent = 'Нет связанных объектов'; }
		for (const key of reverseSources) {
			const button = document.createElement('button');
			button.type = 'button';
			button.className = 'edit-module-link';
			button.textContent = roleObjectCaption(key);
			button.onclick = () => vscodeApi?.postMessage({ type: 'openBasedOn', name: key });
			const row = document.createElement('div');
			row.append(button);
			root.append(row);
		}
	}
	window.addEventListener('message', ({ data }) => {
		if (data?.type !== 'basedOnSources') { return; }
		loadingSources = false;
		reverseSources = data.sources;
		renderBasedOnSources();
		const root = contentRoot.querySelector('[data-based-on-sources]');
		if (!reverseSources && root) { root.prepend('Не удалось получить связи. '); }
	});

	function changeCommonChoice(row, result) {
		if (result.value === row.value) { commonChoices.delete(row.key); }
		else { commonChoices.set(row.key, result); }
		renderSaveBar();
	}
	window.addEventListener('message', ({ data }) => {
		if (data?.type !== 'commonChoice' || data.request !== choiceRequest) { return; }
		const row = editable?.choices?.groups.flatMap((group) => group.rows).find((field) => field.key === data.name);
		if (!row) { return; }
		changeCommonChoice(row, data.result);
		const button = document.getElementById('choice-' + row.key);
		if (button) { button.textContent = data.result.summary; button.focus(); }
	});
	function renderCommonChoices() {
		for (const section of editable.choices.groups) {
			const group = document.createElement('details');
			group.className = 'edit-group';
			group.dataset.group = 'common-' + section.title;
			group.open = !collapsedGroups.has(group.dataset.group);
			const heading = document.createElement('summary');
			heading.className = 'section-title';
			heading.textContent = section.title;
			const fields = document.createElement('div');
			fields.className = 'edit-fields';
			group.append(heading, fields);
			for (const row of section.rows) {
				const change = commonChoices.get(row.key) || row;
				const line = document.createElement('div');
				line.className = 'edit-row';
				const label = document.createElement('label');
				label.className = 'edit-label';
				label.textContent = row.label;
				const holder = document.createElement('div');
				holder.className = 'edit-control';
				const control = document.createElement(row.kind === 'boolean' ? 'input' : 'button');
				control.id = 'choice-' + row.key;
				label.htmlFor = control.id;
				control.disabled = Boolean(editable.readonly || row.readonly);
				if (row.kind === 'boolean') {
					control.type = 'checkbox';
					control.className = 'edit-check';
					control.checked = change.value === 'true';
					control.onchange = () => changeCommonChoice(row, { value: String(control.checked) });
				} else {
					control.type = 'button';
					control.className = 'edit-input type-picker';
					control.textContent = change.summary;
					control.onclick = () => vscodeApi?.postMessage({ type: 'editCommonChoice', name: row.key,
						request: ++choiceRequest, value: (commonChoices.get(row.key) || row).value });
				}
				holder.append(control);
				line.append(label, holder);
				fields.append(line);
			}
			contentRoot.append(group);
		}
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
			.map((group, index) => {
				const groupKey = escapeHtml(tabId + ':' + index);
				const rows = (group.fields || [])
					.filter((field) => !field.hideWhenDisabled || fieldEnabled(field))
					.map((field) => {
						const fieldId = 'editField_' + fieldIndex;
						const control = editControlHtml(field, fieldIndex++);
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
							<label class="edit-label" for="${fieldId}" title="${escapeHtml(field.path)}">${escapeHtml(field.label)}${state}</label>
							<div class="edit-control">${control}${reset}</div>
						</div>`;
					})
					.join('');
				return `<details class="edit-group" data-group="${groupKey}" open>
						<summary class="section-title">${escapeHtml(group.title)}</summary>
						<div class="edit-fields">${rows}</div>
					</details>`;
			})
			.join('');
		// Короткие разделы не требуют отдельного фильтра.
		document.getElementById('propertyFilter').innerHTML = fieldIndex < 8 && (tabId !== 'edit_data' || (fieldIndex === 1 && spec.groups[0].fields[0].control === 'type')) ? '' : `<div class="edit-filter-row">
				<span class="edit-filter-wrap">
					<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.6" cy="6.6" r="4.8"/><path d="m10.2 10.2 4.3 4.3"/></svg>
					<input id="editFilterInput" class="edit-input edit-filter" type="text" placeholder="Поиск свойства…" aria-label="Поиск свойства" value="${escapeHtml(editFilter)}" />
					<button aria-label="Очистить" id="editFilterClear" class="edit-filter-clear${editFilter ? '' : ' hidden'}" type="button" title="Очистить">×</button>
				</span>
				<span id="filterStatus" role="status"></span>
			</div>`;
		const tabLists = structListsForTab(tabId);
		const withTabularSections = tabId === 'edit_data' && structSupportsTabularSections();
		if (tabLists.length > 0 || withTabularSections) {
			// Раскладка конфигуратора: слева состав, справа свойства этой же вкладки.
			const tsHtml = withTabularSections
				? `<div class="section-title section-title-spaced">Табличные части${sectionCount(editedStructure?.tabularSections)}</div>${structEditTsHtml()}`
				: '';
			contentRoot.innerHTML = `<div class="edit-data-layout">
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
		const compact = fieldIndex === 1 && spec.groups[0].fields[0].control === 'type';
		contentRoot.innerHTML = `<div class="edit-columns${compact ? ' single-type' : ''}">${groupsHtml}</div>`;
		if (tabId === 'edit_main' && editable.choices) { renderCommonChoices(); }
		bindEditInputs(spec);
		bindEditFilter();
		if (tabId === 'edit_basedon') {
			const group = document.createElement('section');
			group.className = 'reverse-sources';
			group.innerHTML = '<h2 class="section-title">Является основанием для</h2><div data-based-on-sources></div>';
			contentRoot.append(group);
			renderBasedOnSources();
		}
		dataEditors.renderDataSections(tabId);
		updateFileChildButtons();
	}

	function bindEditFilter() {
		const input = /** @type {HTMLInputElement | null} */ (document.getElementById('editFilterInput'));
		for (const group of contentRoot.querySelectorAll('details[data-group]')) {
			group.open = !collapsedGroups.has(group.dataset.group);
			group.addEventListener('toggle', () => {
				if (input?.value.trim() || !group.isConnected) { return; }
				if (group.open) { collapsedGroups.delete(group.dataset.group); }
				else { collapsedGroups.add(group.dataset.group); }
			});
		}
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
		input.addEventListener('keydown', (event) => {
			if (event.key === 'Escape' && input.value) {
				input.value = '';
				sync();
			}
		});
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
		let matches = 0;
		for (const group of contentRoot.querySelectorAll('.edit-group')) {
			let visibleRows = 0;
			for (const row of group.querySelectorAll('.edit-row')) {
				const label = row.querySelector('.edit-label');
				const text = label && label.textContent ? label.textContent.toLowerCase() : '';
				const show = query.length === 0 || text.includes(query);
				row.classList.toggle('hidden', !show);
				if (show) {
					visibleRows++;
					matches++;
				}
			}
			group.classList.toggle('hidden', visibleRows === 0);
			group.open = query ? visibleRows > 0 : !collapsedGroups.has(group.dataset.group);
		}
		const status = document.getElementById('filterStatus');
		if (status) { status.textContent = query && !matches ? 'Свойства не найдены. Измените запрос.' : ''; }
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
				if (control === 'number' && fieldByPath(spec, path)?.rebuilds) {
					for (const target of inputs) {
						const field = fieldByPath(spec, target.dataset.path);
						if (field?.enabledWhen?.some((condition) => condition.path === path)) {
							target.disabled = editable.readonly || field.readonly || !fieldEnabled(field);
						}
					}
				}
				if (control === 'check' || control === 'select') {
					if (path === 'register.writeMode') { renderTabs(); }
					// Возможна смена доступности зависимых полей.
					const focused = document.activeElement === input;
					renderEditTab(spec.id);
					if (focused) { document.getElementById(input.id)?.focus({ preventScroll: true }); }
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
		bindTypeControls(contentRoot, editedProps, () => renderEditTab(spec.id), renderSaveBar);
	}

	let typeRequest = 0;
	let pendingType;
	window.addEventListener('message', ({ data }) => {
		if (data?.type === 'picturePreview' && data.src && data.reference === editedProps?.picture) {
			const img = contentRoot.querySelector('.picture-caption img');
			if (img) { img.hidden = !window.setPicturePreview(img, data.src); }
			return;
		}
		if (data?.type !== 'valueTypePicked' || !pendingType || pendingType.request !== data.request) { return; }
		const { apply, button } = pendingType;
		pendingType = undefined;
		if (!button.isConnected || saving || reloading || editable?.readonly) { return; }
		if (data.value !== undefined) { apply(data.value); } else { button.focus(); }
	});

	function bindTypeControls(root, props, redraw, changed, name) {
		if (props?.picture && root.querySelector('.picture-caption')) {
			vscodeApi?.postMessage({ type: 'previewPicture', value: props.picture });
		}
		for (const button of root.querySelectorAll('[data-pick-type]')) {
			button.addEventListener('click', () => {
				if (saving || reloading || button.disabled || editable?.readonly) { return; }
				const path = button.dataset.pickType;
				const request = ++typeRequest;
				pendingType = { request, button, apply(value) {
					setPath(props, path, value);
					redraw();
					changed();
					root.querySelector('[data-pick-type="' + path + '"]')?.focus({ preventScroll: true });
				} };
				vscodeApi?.postMessage({ type: path === 'picture' ? 'pickPicture' : 'pickValueType', request, source: path, name, value: getPath(props, path) });
			});
		}
		for (const toggle of root.querySelectorAll('[data-unlimited]')) {
			const length = toggle.closest('.type-control').querySelector('[data-type-qualifier="stringQualifiers"][data-type-key="length"]');
			let previous = length.value;
			length.addEventListener('input', () => {
				toggle.checked = length.value === '0';
				if (/^[1-9]\d*$/.test(length.value)) { previous = length.value; }
			});
			toggle.onchange = () => {
				length.value = toggle.checked ? '0' : Number(previous) > 0 ? previous : TYPE_DEFAULT_QUALIFIERS['xs:string'].stringQualifiers.length;
				length.dispatchEvent(new Event('input'));
				if (!toggle.checked) { length.select(); }
			};
		}
		for (const input of root.querySelectorAll('[data-type-path]')) {
			const path = input.dataset.typePath;
			input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', () => {
				const current = getPath(props, path) || {};
				const { typeQualifier: qualifier, typeKey: key } = input.dataset;
				const primitive = model.qualifierGroups.find((group) => group.group === qualifier)?.type;
				const defaults = TYPE_DEFAULT_QUALIFIERS[primitive]?.[qualifier];
				setPath(props, path, { ...current, [qualifier]: { ...defaults, ...current[qualifier], [key]: input.value } });
				changed();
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
		const structError = structValidationError() || dataEditors.validationError() || restrictionError();
		// Пока объект изменён вне панели, полоса остаётся и без правок: «Отменить» перечитывает объект
		const visible = Boolean(editable) && (dirty || saving || Boolean(saveError) || savedFlash || externalStale);
		bar.classList.toggle('hidden', !visible);
		if (!visible) {
			return;
		}
		saveBtn.disabled = editable.readonly || fileChildPending || saving || reloading || !dirty || Boolean(structError);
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
			if (!saveBtn.disabled && !document.querySelector('dialog[open]')) {
				saveBtn.click();
			}
		});
		saveBtn.addEventListener('click', function () {
			if (editable.readonly || fileChildPending || saving || reloading || !isDirty() || structValidationError() || dataEditors.validationError() || restrictionError()) {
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
				commonChoices: Object.fromEntries([...commonChoices].map(([key, change]) => [key, change.value])),
				commandVisibility: [
					...[...editedCommandVisibility].map(([command, common]) => ({ command, common })),
					...[...editedCommandRoles.values()].map((edit) => ({ ...edit, common: commandVisibilityChecked(edit.command) })),
				],
				content: [...editedContent.entries()].map(([key, edit]) => {
					const space = key.indexOf(' ');
					return { key: key.slice(0, space), ref: key.slice(space + 1), member: edit.member, mode: edit.mode };
				}),
				roleRights: [...editedRoleRights.entries()].map(([key, value]) => {
					const space = key.indexOf(' ');
					return { object: key.slice(0, space), right: key.slice(space + 1), value };
				}),
				roleRightsFlags: Object.fromEntries(editedRoleFlags),
				roleTemplates: templatesChanged() ? roleTemplates : undefined,
				objectRights: [...new Set([...editedObjectRights.keys(), ...editedRestrictions.keys()])].map((key) => {
					const space = key.indexOf(' ');
					return { role: key.slice(0, space), right: key.slice(space + 1), value: editedObjectRights.get(key),
						restrictions: editedRestrictions.get(key) };
				}),
				commandPlacement: commandPlacements(),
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
			editedCommandRoles.clear();
			choiceRequest++;
			commonChoices.clear();
			editedCommandPlacement.clear();
			editedCommandOrder = null;
			editedSubsystemsOrder = null;
			editedGroupsOrder = null;
			roleTemplates = undefined;
			editedRoleRights.clear();
			editedRoleFlags.clear();
			editedObjectRights.clear();
			editedRestrictions.clear();
			saveError = '';
			savedFlash = false;
			renderTabs();
			renderContent();
			renderSaveBar();
		});
		window.addEventListener('message', function (event) {
			const msg = event.data;
		if (editable && (msg?.type === 'supportChanged' || msg?.type === 'modelUpdated')) {
			model.origin = msg.origin;
			editable.readonly = Boolean(msg.readonly);
			renderOriginBadges();
			renderReadonlyNotice();
		}
		if (editable && msg?.type === 'supportChanged') {
			editable.tabs = msg.editableTabs;
			model.structureLists = msg.structureLists;
			if (!editedStructure || (!editedStructure.lists.length && !isDirty())) {
				editedStructure = structureEditsFromLists(model.structureLists);
				structBaselineOrderKey = structOrderKey(editedStructure);
			}
			renderTabs();
			renderContent();
			renderSaveBar();
			return;
		}
		if (msg && msg.type === 'modelUpdated') {
				pendingInheritanceResets.clear();
				dataEditors.reload();
				criterionFields = undefined;
				criterionError = '';
				criterionRequest++;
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
				editable.choices = msg.choices;
				if (msg.commandInterface && typeof msg.commandInterface === 'object') {
					model.commandInterface = msg.commandInterface;
				}
				if (msg.roleRights && typeof msg.roleRights === 'object') {
					model.roleRights = msg.roleRights;
				}
				editedSubsystems.clear();
				editedContent.clear();
				editedCommandVisibility.clear();
				editedCommandRoles.clear();
				choiceRequest++;
				commonChoices.clear();
				editedCommandPlacement.clear();
				editedCommandOrder = null;
				editedSubsystemsOrder = null;
				editedGroupsOrder = null;
				roleTemplates = undefined;
				editedRoleRights.clear();
				editedRoleFlags.clear();
				// Файлы ролей могли измениться: права перечитываются при следующем показе вкладки
				editedObjectRights.clear();
				editedRestrictions.clear();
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

	function createMembershipRow({ name, member, mode, modeOptions, modeLabel = 'Режим', readonly, onChange, icon }) {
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
		label.append(box);
		if (icon) { label.append(treeIcon(icon)); }
		label.append(name);
		label.title = name;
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
		return '<input class="edit-input struct-input' + classes + '" title="' + escapeHtml(value) + '" value="' + escapeHtml(value) +
			'" aria-label="' + escapeHtml(label) + '" placeholder="' + escapeHtml(label) + '" ' + attributes + '>';
	}

	function structAddButton(label, attributes) {
		return '<button type="button" class="struct-add-btn" ' + attributes + '>' + escapeHtml(label) + '</button>';
	}

	function structDeleteButton(deleted, attributes, blocked = '') {
		const label = deleted ? 'Вернуть' : 'Удалить';
		return '<button type="button" class="struct-btn' + (deleted ? '' : ' struct-btn-danger') + '" ' +
			attributes + ' title="' + escapeHtml(blocked || label) + '" aria-label="' + label + '"' +
			(blocked ? ' disabled' : '') + '>' + (deleted ? '↩' : webviewUi.removeIcon) + '</button>';
	}

	function structType(row, spath) {
		const info = metadataTypes.describe(row.type, typeLabel);
		const icon = metadataTypes.icon(info.kind).outerHTML;
		const label = spath && !editable?.readonly && !row.deleted
			? `<button type="button" class="struct-type" data-stype="${spath}" title="${escapeHtml(info.title || 'Выбрать тип')}"
				aria-label="Тип ${escapeHtml(row.name)}">${escapeHtml(info.text || 'Выбрать…')}</button>`
			: '<span class="struct-type" title="' + escapeHtml(info.title) + '">' + escapeHtml(info.text) + '</span>';
		return { icon, label };
	}

	function structHead(typed) {
		return typed ? '<div class="struct-typed struct-head"><span>Имя</span><span>Синоним</span><span>Тип</span></div>' : '';
	}

	function structEditRowHtml(row, spath, options) {
		const deleted = row.deleted;
		const invalid = !deleted && !structNameValid(row.name) ? ' struct-input-invalid' : '';
		const dis = deleted ? ' disabled' : '';
		// У команды объекта модуль открывается прямо из списка: принцип тот же, что у форм
		const moduleButton = options && options.commandModule && !deleted && row.originalName
			? `<button type="button" class="edit-module-link" data-command-open="${escapeHtml(row.originalName)}" aria-label="Открыть модуль команды ${escapeHtml(row.originalName)}">Открыть</button>`
			: '';
		const type = options?.typed ? structType(row, spath) : null;
		return `<div class="struct-item struct-edit${type ? ' struct-typed' : ''}${deleted ? ' struct-item-deleted' : ''}"${row.comment ? ` title="${escapeHtml(row.comment)}"` : ''}>
			${type ? type.icon : ''}
			${structInputHtml(row.name, 'Имя', `data-spath="${spath}" data-sfield="name" spellcheck="false"${dis}`, ' struct-input-name' + invalid)}
			${structInputHtml(row.synonym, 'Синоним', `data-spath="${spath}" data-sfield="synonym"${dis}`)}
			${type ? type.label : ''}
			<span class="struct-actions-inline">${options?.addAttribute || ''}${moduleButton}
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

	function sectionCount(rows) {
		return Array.isArray(rows) ? '<span class="section-count">' + rows.filter((row) => !row.deleted).length + '</span>' : '';
	}

	/** Списки состава сверху вниз: правится тот, что описан как редактируемый. */
	function structListsHtml(tabId) {
		return structListsForTab(tabId)
			.map(function (list, idx) {
				const rows = list.editable ? editedStructure?.lists[structEditIndex(list)]?.rows : list.rows;
				const title = `<div class="section-title${idx > 0 ? ' section-title-spaced' : ''}">${escapeHtml(
					list.title
				)}${sectionCount(rows)}</div>`;
				if (!list.editable || editable?.readonly) {
					return title + structReadonlyListHtml(list);
				}
				return title + structEditListHtml(structEditIndex(list));
			})
			.join('');
	}

	function structReadonlyListHtml(list) {
		const typed = list.rows?.some((row) => row.type);
		const rows = (list.rows || [])
			.map(function (row) {
				const type = typed ? structType(row) : null;
				const synonym = typed || (row.synonym && row.synonym !== row.name)
					? `<span class="struct-item-syn">${escapeHtml(row.synonym)}</span>`
					: '';
				return `<div class="struct-item${typed ? ' struct-typed' : ''}">${type?.icon || ''}<span class="struct-item-name">${escapeHtml(row.name)}</span>${synonym}${type?.label || ''}</div>`;
			})
			.join('');
		return `<div class="struct-list">${structHead(typed && rows.length)}${rows || '<div class="edit-ref-empty">(пусто)</div>'}</div>`;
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
		const typed = ['attributes', 'dimensions', 'resources'].includes(list.kind);
		const rows = list.rows
			.map((row, idx) => structEditRowHtml(row, `l.${listIdx}.${idx}`, { commandModule, typed }))
			.join('');
		return `<div class="struct-list">${structHead(typed && rows.length)}${rows || '<div class="edit-ref-empty">(пусто)</div>'}</div>
			<div class="struct-add-row">${structAddButton(list.addLabel || '+ Строка…', `data-sadd="l.${listIdx}"`)}</div>`;
	}

	// Раскрытие привязано к самой части: при перемещении индекс строки меняется.
	function sectionHtml(ts, index, sections, row, attributes, addRow = '') {
		const open = !ts.deleted && (sectionExpansion.get(ts) ?? (Boolean(addRow) || sections.length === 1));
		const label = escapeHtml(ts.name || 'Новая табличная часть');
		return `<div class="section-row">
			<button type="button" class="section-toggle" data-stoggle="${index}" aria-expanded="${open}"
				aria-controls="sectionRows${index}" aria-label="${label}" title="${label}"${ts.deleted ? ' disabled' : ''}>
				${metadataTypes.icon('table').outerHTML}
			</button>
			${row}
			${sectionCount(ts.attributes)}
		</div>
		<div id="sectionRows${index}" class="section-rows"${open ? '' : ' hidden'}>
			${attributes || (addRow ? '' : '<div class="edit-ref-empty">(пусто)</div>')}
			${addRow}
		</div>`;
	}

	function bindSections(sections) {
		for (const toggle of contentRoot.querySelectorAll('[data-stoggle]')) {
			toggle.addEventListener('click', () => {
				const section = sections[Number(toggle.dataset.stoggle)];
				const open = toggle.getAttribute('aria-expanded') !== 'true';
				sectionExpansion.set(section, open);
				toggle.setAttribute('aria-expanded', String(open));
				document.getElementById(toggle.getAttribute('aria-controls')).hidden = !open;
			});
		}
	}

	function structEditTsHtml() {
		if (!editedStructure) {
			return '<div class="edit-ref-empty">(нет данных)</div>';
		}
		const sections = editedStructure.tabularSections;
		if (editable?.readonly) {
			return readonlySectionsHtml(sections);
		}
		const rows = sections.map((ts, idx) => {
			const nested = ts.deleted ? '' : ts.attributes
				.map((row, j) => structEditRowHtml(row, `t.${idx}.a.${j}`, { typed: true })).join('');
			const label = escapeHtml('Добавить реквизит в ' + (ts.name || 'табличную часть'));
			const addAttribute = ts.deleted ? '' : `<button type="button" class="struct-btn" data-sadd="t.${idx}"
				aria-label="${label}" title="Добавить реквизит">+</button>`;
			const addRow = ts.deleted ? '' : `<div class="struct-add-row">${structAddButton(
				'+ Реквизит…', `data-sadd="t.${idx}" aria-label="${label}" title="Добавить реквизит"`
			)}</div>`;
			return sectionHtml(ts, idx, sections, structEditRowHtml(ts, `t.${idx}`, { addAttribute }), nested, addRow);
		}).join('');
		return `<div class="struct-list section-list">${rows || '<div class="edit-ref-empty">(пусто)</div>'}</div>
			<div class="struct-add-row"><button type="button" class="struct-add-btn" data-sadd="t">+ Табличная часть…</button></div>`;
	}

	function editStructType(row, spath, spec) {
		if (!row || row.deleted || editable?.readonly || saving || reloading) { return; }
		const dialog = document.createElement('dialog');
		dialog.className = 'struct-type-dialog';
		dialog.setAttribute('aria-labelledby', 'structTypeTitle');
		dialog.innerHTML = '<form method="dialog"><strong id="structTypeTitle"></strong><div></div>' +
			'<footer><button class="primary-btn" value="ok">ОК</button><button class="ghost-btn" value="cancel" formnovalidate>Отмена</button></footer></form>';
		dialog.querySelector('strong').textContent = 'Тип · ' + (row.name || 'Новый реквизит');
		const host = dialog.querySelector('div');
		const draft = { type: deepClone(row.type || {}) };
		const field = { path: 'type' };
		const submit = dialog.querySelector('[value="ok"]');
		function refresh() {
			const types = typesOf(draft.type);
			submit.disabled = !types.length && !draft.type.typeSets?.length;
			for (const input of host.querySelectorAll('input[data-type-path]')) {
				input.required = true;
				input.pattern = '[0-9]+';
			}
		}
		function draw() {
			host.innerHTML = typeControlHtml(field, draft.type, '');
			bindTypeControls(host, draft, draw, refresh, row.name);
			refresh();
			host.querySelector('select, button')?.focus();
		}
		dialog.addEventListener('close', () => {
			dialog.remove();
			if (dialog.returnValue !== 'ok' || row !== structRowByPath(spath)) { return; }
			row.type = draft.type;
			renderEditTab(spec.id);
			renderSaveBar();
			contentRoot.querySelector('[data-stype="' + spath + '"]')?.focus({ preventScroll: true });
		});
		document.body.append(dialog);
		draw();
		dialog.showModal();
	}

	function bindStructEditInputs(spec) {
		if (!contentRoot || !editedStructure) {
			return;
		}
		bindSections(editedStructure.tabularSections);
		for (const button of contentRoot.querySelectorAll('[data-stype]')) {
			const path = button.dataset.stype;
			button.addEventListener('click', () => editStructType(structRowByPath(path), path, spec));
		}
		for (const input of contentRoot.querySelectorAll('[data-spath]')) {
			input.addEventListener('input', function () {
				input.title = input.value;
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
					if (row.attributes) {
						const toggle = input.closest('.section-row').querySelector('.section-toggle');
						toggle.title = row.name || 'Новая табличная часть';
						toggle.setAttribute('aria-label', toggle.title);
						for (const add of contentRoot.querySelectorAll(`[data-sadd="${CSS.escape(spath)}"]`)) {
							add.setAttribute('aria-label', 'Добавить реквизит в ' + (row.name || 'табличную часть'));
						}
					}
					const invalid = !row.deleted && !structNameValid(input.value);
					input.classList.toggle('struct-input-invalid', invalid);
					input.setAttribute('aria-invalid', String(invalid));
					if (followsName) {
						row.synonym = synonymFromName(input.value);
						const synInput = contentRoot.querySelector(
							`[data-spath="${CSS.escape(spath)}"][data-sfield="synonym"]`
						);
						if (synInput) {
							synInput.value = row.synonym;
							synInput.title = row.synonym;
						}
					}
				} else {
					row[field] = input.value;
				}
				renderSaveBar();
			});
		}
		function toggleRowDeletion(spath, row) {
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
			contentRoot.querySelector('[data-sdel="' + CSS.escape(spath) + '"]')?.focus({ preventScroll: true });
			renderSaveBar();
		}
		for (const btn of contentRoot.querySelectorAll('[data-sdel]')) {
			btn.addEventListener('click', function () {
				const spath = btn.getAttribute('data-sdel');
				const row = structRowByPath(spath);
				if (!row) {
					return;
				}
				if (row.deleted) {
					toggleRowDeletion(spath, row);
				} else {
					webviewUi.confirmRemoval(row.name || 'Новый элемент', () => {
						if (structRowByPath(spath) === row) { toggleRowDeletion(spath, row); }
					});
				}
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
						sectionExpansion.set(editedStructure.tabularSections[idx], true);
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
		contentRoot.innerHTML = readonlySectionsHtml(items);
		bindSections(items);
	}

	function readonlySectionsHtml(items) {
		const blocks = items.map((item, index) => {
			const attrs = Array.isArray(item.attributes) ? item.attributes.map(asObject).filter((attr) => attr.name) : [];
			return sectionHtml(item, index, items, readonlyStructRowHtml(item), attrs.length ? structReadonlyListHtml({ rows: attrs }) : '');
		}).join('');
		return blocks ? `<div class="struct-list section-list">${blocks}</div>` : '<div class="edit-ref-empty">(пусто)</div>';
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
		formReferenceHtml,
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
		renderSplitPanes,
		revealTreeNode,
		splitListItem,
		splitListEmpty,
		treeIcon,
	});

	renderOriginBadges();
	renderWarnings();
	renderReadonlyNotice();
	renderTabs();
	renderContent();
	initSaveBar();
	initExternalChange();
	renderSaveBar();

	webviewUi.referenceNavigation(vscodeApi, point => {
		const match = value => String(value).replace(/^\w+:/, '').toLowerCase() === point.value.toLowerCase();
		function show(id) {
			activeTabId = id;
			editFilter = '';
			renderTabs();
			renderContent();
		}
		if (/^type/i.test(point.key) && point.names.length) {
			const list = structLists().find(item => item.key === point.section);
			const table = point.section === 'tabularSections'
				? editedStructure?.tabularSections?.find(item => item.name === point.names[0]) : undefined;
			if (list || table) {
				if (table) { sectionExpansion.set(table, true); }
				const tab = list?.tab || 'edit_data';
				show(tab);
				return () => {
					const group = table ? document.getElementById('sectionRows' + editedStructure.tabularSections.indexOf(table))
						: contentRoot.querySelectorAll('.edit-data-structure > .struct-list')[structListsForTab(tab).indexOf(list)];
					const row = [...(group?.querySelectorAll('.struct-item') || [])].find(item =>
						(item.querySelector('[data-sfield="name"]')?.value ?? item.querySelector('.struct-item-name')?.textContent)
							=== point.names.at(-1));
					return row?.querySelector('.struct-type') || row;
				};
			}
		}
		if (point.key === 'rightsRefs') {
			Object.assign(rightsFilter, { query: '', tag: '', showAll: false });
			show('roleRights');
			return () => [...contentRoot.querySelectorAll('td.rights-object-col')].find(cell => match(cell.title));
		}
		const section = model.refContent?.sections?.find(entry => entry.key === point.key && entry.refs?.some(match));
		if (section) {
			show('refContent');
			return () => {
				const row = [...contentRoot.querySelectorAll('[data-reference]')].find(item => item.dataset.referenceSection === section.key && match(item.dataset.reference));
				if (!row) { return; }
				revealTreeNode(row);
				return row.querySelector('.subsys-row') || row;
			};
		}
		const contains = value => Array.isArray(value) ? value.some(contains)
			: value && typeof value === 'object' ? Object.values(value).some(contains) : match(value);
		const candidates = [];
		for (const tab of editable?.tabs || []) {
			for (const group of tab.groups || []) {
				for (const field of group.fields || []) {
					if (!field.path || !contains(getPath(editedProps, field.path))) { continue; }
					candidates.push({ tab, field });
				}
			}
		}
		const found = candidates.find(({ field }) => field.path === point.fieldPath)
			|| candidates.find(({ field }) => field.path.split('.').pop() === point.key)
			|| (candidates.length === 1 ? candidates[0] : undefined);
		if (found) {
			show(found.tab.id);
			return () => {
				const label = [...contentRoot.querySelectorAll('.edit-label')].find(item => item.title === found.field.path);
				const row = label?.closest('.edit-row');
				const index = Array.isArray(getPath(editedProps, found.field.path))
					? getPath(editedProps, found.field.path).findIndex(match) : -1;
				if (index >= 0) {
					const chip = row?.querySelector('[data-ref-index="' + index + '"]')?.closest('.edit-ref-item');
					if (chip) { return chip; }
				}
				return row;
			};
		}
		const tab = tabs.find(item => item.render === 'subsystemContent');
		if (tab) {
			show(tab.id);
			return () => [...contentRoot.querySelectorAll('#subsystemContentList > *')].find(item => match(item.textContent.trim()));
		}
	});
})();
