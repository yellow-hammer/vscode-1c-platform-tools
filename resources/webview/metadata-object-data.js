(function () {
	'use strict';

	window.createMetadataObjectDataEditors = function ({
		formReferenceHtml,
		vscodeApi,
		contentRoot,
		model,
		editable,
		activeTab,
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
		renderSplitPanes, revealTreeNode, splitListItem, splitListEmpty, treeIcon,
	}) {
		const standardAttributes = { model: null, rows: [], error: '', request: 0, loading: false, selected: '' };
		const predefined = { model: null, items: [], deleted: new Set(), error: '', loading: false, request: 0 };
		const additionalIndexes = { model: null, rows: [], deleted: new Set(), error: '', loading: false, request: 0, selected: '', tables: null, field: null, collapsed: new Set() };
		const characteristics = { model: null, rows: [], fieldLabels: {}, error: '', loading: false, request: 0 };
		let characteristicPicker;
		let characteristicPickRequest = 0;
		const INDEX_FIELD_LIMIT = 16;
		const compositions = new Map();
		const editedComposition = new Map();
		let compositionRequest = 0;


		function dataNameValid(name) {
			return /^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(name);
		}

		const COMMON_ATTRIBUTE_USE = [
			{ value: 'AUTO', label: 'Авто' },
			{ value: 'USE', label: 'Использовать' },
			{ value: 'DONT_USE', label: 'Не использовать' },
		];
		const EXCHANGE_AUTO_RECORD = [
			{ value: 'Deny', label: 'Запретить' },
			{ value: 'Allow', label: 'Разрешить' },
		];

		function requestComposition(section) {
			const state = { request: ++compositionRequest };
			compositions.set(section, state);
			vscodeApi?.postMessage({ type: 'loadComposition', section, request: state.request });
			return state;
		}

		window.addEventListener('message', function (event) {
			const msg = event.data;
			if (msg?.type !== 'composition') {
				return;
			}
			const state = compositions.get(msg.section);
			if (!state || msg.request !== state.request) {
				return;
			}
			state.model = msg.model;
			state.error = msg.error;
			if (activeTab() === msg.section) {
				renderContent();
			} else if (msg.section === 'commonAttributes' && activeTab() === 'edit_data') {
				const host = contentRoot.querySelector('[data-common-attributes]');
				if (host) {
					renderComposition(host, msg.section);
				}
			}
		});

		function compositionValue(section, row, ref) {
			const initial = ['commonAttributes', 'exchangePlans'].includes(section) ? row.mode : String(row.refs.includes(ref));
			const key = JSON.stringify([section, row.name, ref]);
			return {
				current: editedComposition.get(key)?.value ?? initial,
				set(value) {
					if (value === initial) {
						editedComposition.delete(key);
					} else {
						editedComposition.set(key, { section, name: row.name, ref, value });
					}
					renderSaveBar();
				},
			};
		}

		function renderComposition(host, section, targets = []) {
			const state = compositions.get(section) || requestComposition(section);
			host.textContent = '';
			if (section === 'commonAttributes') {
				const title = document.createElement('h2');
				title.className = 'section-title section-title-spaced';
				title.textContent = 'Общие реквизиты';
				host.append(title);
			}
			if (!state.model || state.model.rows.length === 0) {
				const empty = document.createElement('div');
				empty.className = 'empty';
				empty.textContent = state.error || (state.model ? 'Нет данных.' : 'Чтение состава…');
				if (state.error) {
					const retry = document.createElement('button');
					retry.type = 'button';
					retry.className = 'ghost-btn';
					retry.textContent = 'Повторить';
					retry.addEventListener('click', function () {
						requestComposition(section);
						renderComposition(host, section, targets);
					});
					empty.append(' ', retry);
				}
				host.append(empty);
				return;
			}

			const { object, rows } = state.model;
			const relation = {
				functionalOptions: ['FunctionalOption', 'Поиск функциональной опции'],
				sequences: ['Sequence', 'Поиск последовательности'],
				documentJournals: ['DocumentJournal', 'Поиск журнала'],
				recorders: ['Document', 'Поиск документа'],
			}[section];
			if (section === 'exchangePlans') {
				const tree = document.createElement('div');
				tree.className = 'membership-list exchange-plans';
				const controls = document.createElement('div');
				controls.className = 'membership-controls';
				const checks = [];
				const actions = [true, false].map((all) => {
					const button = document.createElement('button');
					button.type = 'button';
					button.className = 'struct-add-btn';
					button.textContent = all ? 'Включить все' : 'Выключить все';
					button.addEventListener('click', () => {
						for (const check of checks) {
							if (!check.disabled && check.checked !== all) { check.click(); }
						}
					});
					controls.append(button);
					return button;
				});
				function refresh() {
					actions[0].disabled = !checks.some((check) => !check.disabled && !check.checked);
					actions[1].disabled = !checks.some((check) => !check.disabled && check.checked);
				}
				for (const row of rows) {
					const value = compositionValue(section, row, object);
					const member = createMembershipRow({
						name: (row.synonym || row.name) + (row.distributed ? ' (РИБ)' : ''),
						icon: 'ExchangePlan',
						member: Boolean(value.current),
						mode: value.current || EXCHANGE_AUTO_RECORD[0].value,
						modeOptions: EXCHANGE_AUTO_RECORD,
						modeLabel: 'Авторегистрация',
						readonly: !editable || editable.readonly || row.readonly,
						onChange(checked, mode) {
							value.set(checked ? mode : '');
							refresh();
						},
					});
					member.title = row.name;
					checks.push(member.querySelector('input'));
					tree.append(member);
				}
				refresh();
				const heading = document.createElement('div');
				heading.className = 'subsys-row exchange-header';
				heading.innerHTML = '<span>План обмена</span><span>Авторегистрация</span>';
				tree.prepend(heading);
				host.append(controls, tree);
				return;
			}
			if (relation) {
				const controls = document.createElement('div');
				controls.className = 'membership-controls';
				const filter = document.createElement('input');
				filter.type = 'search';
				filter.className = 'edit-input';
				filter.placeholder = relation[1];
				filter.setAttribute('aria-label', filter.placeholder);
				filter.value = state.query || '';
				controls.append(filter);
				// По умолчанию список относится ко всему объекту. Для реквизитов сохраняем отдельный выбор.
				if (targets.length > 1) {
					const target = document.createElement('select');
					target.className = 'edit-input';
					target.setAttribute('aria-label', 'Состав объекта');
					for (const entry of targets) {
						const option = document.createElement('option');
						option.value = entry.suffix;
						const path = entry.suffix.split('.').filter((_, i) => i > 0 && i % 2 === 0).join('.');
						option.textContent = path ? (entry.label === path ? path : entry.label + ' · ' + path) : 'Весь объект';
						option.title = entry.suffix.slice(1) || entry.label;
						target.append(option);
					}
					target.value = state.selected || '';
					target.addEventListener('change', () => {
						state.selected = target.value;
						fill();
					});
					controls.append(target);
				}
				const list = document.createElement('div');
				list.className = 'membership-list';
				const panes = section === 'recorders' ? renderSplitPanes(controls) : null;
				const selected = document.createElement('div');
				selected.className = 'struct-list';
				const title = document.createElement('div');
				title.className = 'split-title';
				const nodes = new Map();
				function selectedDocuments() {
					if (!panes) { return; }
					selected.textContent = '';
					for (const row of rows) {
						if (compositionValue(section, row, object).current !== 'true') { continue; }
						const item = splitListItem([row.name], () => {
							filter.value = state.query = '';
							fill();
							revealTreeNode(nodes.get(row.name));
						});
						item.prepend(treeIcon('Document'));
						selected.append(item);
					}
					title.textContent = 'Регистраторы (' + selected.childElementCount + ')';
					if (!selected.childElementCount) { selected.append(splitListEmpty()); }
				}
				function fill() {
					list.textContent = '';
					const needle = filter.value.trim().toLowerCase();
					for (const row of rows) {
						if (needle && !(row.name + ' ' + (row.synonym || '')).toLowerCase().includes(needle)) { continue; }
						const value = compositionValue(section, row, object + (state.selected || ''));
						const member = createMembershipRow({
							name: row.name, icon: section === 'functionalOptions' ? undefined : relation[0],
							member: value.current === 'true',
							readonly: !editable || editable.readonly || row.readonly,
							onChange: (checked) => { value.set(String(checked)); selectedDocuments(); },
						});
						if (row.synonym) { member.querySelector('label').title = row.synonym; }
						if (section !== 'functionalOptions') {
							const open = document.createElement('button');
							open.type = 'button';
							open.className = 'struct-btn relation-open';
							open.title = 'Открыть';
							open.setAttribute('aria-label', 'Открыть ' + row.name);
							open.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="M7.5 3.5h-5v10h10v-5M7 9l6.5-6.5M9 2.5h4.5V7"/></svg>';
							open.addEventListener('click', () => vscodeApi?.postMessage({ type: 'openRelation', section, name: row.name }));
							member.querySelector('.subsys-row').append(open);
						}
						if (panes) { nodes.set(row.name, member); }
						list.append(member);
					}
					if (!list.childElementCount) { list.textContent = 'Ничего не найдено.'; }
				}
				filter.addEventListener('input', () => {
					state.query = filter.value;
					fill();
				});
				fill();
				if (panes) {
					list.className = 'subsys-tree';
					panes.top.append(list);
					panes.bottom.append(title, selected);
					selectedDocuments();
					host.append(panes.split);
				} else {
					host.append(controls, list);
				}
				return;
			}
			const table = document.createElement('div');
			table.className = 'composition-table';
			table.innerHTML = '<table><thead><tr><th scope="col">Общий реквизит</th><th scope="col">Использование</th>' +
				'<th scope="col">Условное разделение</th></tr></thead><tbody></tbody></table>';
			const body = table.querySelector('tbody');
			for (const row of rows) {
				const value = compositionValue(section, row, object);
				const tr = body.insertRow();
				const name = tr.insertCell();
				name.textContent = row.synonym || row.name;
				name.title = row.name;
				const mode = document.createElement('select');
				mode.className = 'edit-input';
				mode.setAttribute('aria-label', row.name + ', использование');
				mode.innerHTML = selectOptionsHtml(COMMON_ATTRIBUTE_USE, value.current || COMMON_ATTRIBUTE_USE[0].value);
				mode.disabled = !editable || editable.readonly || row.readonly;
				mode.addEventListener('change', () => value.set(mode.value));
				tr.insertCell().append(mode);
				tr.insertCell().textContent = row.conditionalSeparation || '-';
			}
			host.append(table);
		}

		function renderDataSections(tabId) {
			if (tabId !== 'edit_data') {
				return;
			}
			const props = contentRoot.querySelector('.edit-data-props') || contentRoot;
			if (model.standardAttributes) {
				const host = document.createElement('section');
				host.dataset.standardAttributes = '';
				props.append(host);
				renderStandardAttributes(host);
			}
			if (model.commonAttributes) {
				const host = document.createElement('section');
				host.dataset.commonAttributes = '';
				props.append(host);
				renderComposition(host, 'commonAttributes');
			}
		}

		function standardAttributeEdits() {
			if (!standardAttributes.model) {
				return [];
			}
			const originals = new Map(standardAttributes.model.attributes.map((entry) => [entry.name, entry.properties]));
			return standardAttributes.rows.filter((entry) =>
				JSON.stringify(entry.properties) !== JSON.stringify(originals.get(entry.name)));
		}

		function standardAttributesError() {
			for (const { properties } of standardAttributeEdits()) {
				if (properties.links.some((link) => !link.name.trim() || !link.dataPath.trim())) {
					return 'Заполните имя и путь связи параметра выбора.';
				}
				if (properties.choiceForm && !/^[\p{L}\p{Nd}_.]+$/u.test(properties.choiceForm)) {
					return 'Введите корректную ссылку на форму выбора.';
				}
			}
			return '';
		}

		window.addEventListener('message', function (event) {
			const msg = event.data;
			if (msg?.type !== 'standardAttributes' || msg.request !== standardAttributes.request) {
				return;
			}
			standardAttributes.loading = false;
			standardAttributes.model = msg.model || null;
			standardAttributes.rows = msg.model ? deepClone(msg.model.attributes) : [];
			standardAttributes.error = msg.error || '';
			const host = activeTab() === 'edit_data' && contentRoot.querySelector('[data-standard-attributes]');
			if (host) {
				renderStandardAttributes(host);
			}
		});

		function renderStandardAttributes(host) {
			const state = standardAttributes;
			host.innerHTML = '<h2 class="section-title section-title-spaced">Стандартные реквизиты</h2>';
			if (!state.model || state.rows.length === 0) {
				const empty = document.createElement('div');
				empty.className = 'empty';
				empty.textContent = state.error || (state.model ? 'Нет данных.' : 'Чтение стандартных реквизитов…');
				const request = () => {
					state.loading = true;
					vscodeApi?.postMessage({ type: 'loadStandardAttributes', request: ++state.request });
				};
				if (state.error) {
					const retry = document.createElement('button');
					retry.type = 'button';
					retry.className = 'ghost-btn';
					retry.textContent = 'Повторить';
					retry.addEventListener('click', function () {
						state.error = '';
						request();
						renderStandardAttributes(host);
					});
					empty.append(' ', retry);
				} else if (!state.model && !state.loading) {
					request();
				}
				host.append(empty);
				return;
			}
			const entry = state.rows.find((row) => row.name === state.selected) ?? state.rows[0];
			const disabled = !editable || editable.readonly === true ? ' disabled' : '';
			const p = entry.properties;
			const fields = [
				['synonym', 'Синоним'],
				['comment', 'Комментарий'],
				['toolTip', 'Подсказка'],
				['fillChecking', 'Проверка заполнения', [
					{ value: '', label: 'По умолчанию' }, { value: 'DontCheck', label: 'Не проверять' },
					{ value: 'ShowError', label: 'Выдавать ошибку' },
				]],
				['quickChoice', 'Быстрый выбор', [
					{ value: '', label: 'По умолчанию' }, { value: 'Auto', label: 'Авто' },
					{ value: 'Use', label: 'Использовать' }, { value: 'DontUse', label: 'Не использовать' },
				]],
				['choiceForm', 'Форма выбора'],
			];
			const form = fields.map(([key, title, options]) => {
				const input = options
					? '<select class="edit-input" data-standard-property="' + key + '"' + disabled + '>' +
						selectOptionsHtml(options, p[key]) + '</select>'
					: '<input type="text" class="edit-input" data-standard-property="' + key +
						'" value="' + escapeHtml(p[key]) + '"' + disabled + '>';
				return '<label class="edit-row"><span class="edit-label">' + title + '</span>' + (key === 'choiceForm' ? formReferenceHtml(input, disabled) : input) + '</label>';
			}).join('');
			const links = p.links.map((link, index) =>
				'<div class="standard-link"><input type="text" class="edit-input" aria-label="Имя параметра" placeholder="Имя параметра" ' +
				'list="standard-parameters" data-standard-link="name" data-index="' + index + '" value="' + escapeHtml(link.name) + '"' + disabled + '>' +
				'<input type="text" class="edit-input" aria-label="Путь к данным" placeholder="Путь к данным" ' +
				'list="standard-paths" data-standard-link="dataPath" data-index="' + index + '" value="' + escapeHtml(link.dataPath) + '"' + disabled + '>' +
				'<select class="edit-input" aria-label="При изменении" data-standard-link="valueChange" data-index="' + index +
				'"' + disabled + '>' + selectOptionsHtml([
					{ value: '', label: 'По умолчанию' }, { value: 'Clear', label: 'Очищать' },
					{ value: 'DontChange', label: 'Не изменять' },
				], link.valueChange) + '</select>' +
				(disabled ? '' : '<button type="button" class="edit-ref-move" title="Удалить" aria-label="Удалить связь" data-remove-standard-link="' +
					index + '">×</button>') + '</div>'
			).join('');
			const attributes = state.rows.map(({ name, label }) => ({ value: name, label }));
			const paths = new Set(attributes.map((item) => item.value));
			const names = new Set();
			for (const row of state.rows) {
				for (const link of row.properties.links) {
					if (link.name) { names.add(link.name); }
					if (link.dataPath) { paths.add(link.dataPath); }
				}
			}
			for (const list of model.structureLists?.lists || []) {
				if (list.key === 'attributes') { for (const row of list.rows) { paths.add(row.name); } }
			}
			for (const [id, values] of [['standard-paths', paths], ['standard-parameters', names]]) {
				const list = document.createElement('datalist');
				list.id = id;
				for (const value of values) { list.appendChild(new Option(value, value)); }
				host.appendChild(list);
			}
			host.insertAdjacentHTML('beforeend',
				'<select class="edit-input" data-standard-attribute aria-label="Стандартный реквизит">' +
				selectOptionsHtml(attributes, entry.name) + '</select><div class="edit-fields standard-attribute-fields">' + form + '</div>' +
				'<h3 class="section-title section-title-spaced">Связи параметров выбора</h3>' + links +
				(disabled ? '' : '<button type="button" class="ghost-btn" data-add-standard-link>Добавить связь</button>'));
			host.querySelector('[data-standard-attribute]').addEventListener('change', function (event) {
				state.selected = event.target.value;
				renderStandardAttributes(host);
				host.querySelector('[data-standard-attribute]').focus();
			});
			for (const input of host.querySelectorAll('[data-standard-property]')) {
				input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', function () {
					p[input.dataset.standardProperty] = input.value;
					renderSaveBar();
				});
			}
			for (const input of host.querySelectorAll('[data-standard-link]')) {
				input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', function () {
					p.links[Number(input.dataset.index)][input.dataset.standardLink] = input.value;
					renderSaveBar();
				});
			}
			host.querySelector('[data-add-standard-link]')?.addEventListener('click', function () {
				p.links.push({ name: '', dataPath: '', valueChange: '' });
				renderStandardAttributes(host);
				host.querySelector('[data-standard-link="name"][data-index="' + (p.links.length - 1) + '"]').focus();
				renderSaveBar();
			});
			for (const button of host.querySelectorAll('[data-remove-standard-link]')) {
				button.addEventListener('click', function () {
					p.links.splice(Number(button.dataset.removeStandardLink), 1);
					renderStandardAttributes(host);
					renderSaveBar();
				});
			}
		}

		function characteristicsDirty() {
			return Boolean(characteristics.model) &&
				JSON.stringify(characteristics.rows) !== JSON.stringify(characteristics.model.rows);
		}

		function characteristicsError() {
			return characteristicsDirty() && characteristics.rows.some((row) => !row.types || !row.values)
				? 'Выберите источники видов и значений характеристик.'
				: '';
		}

		function requestCharacteristics() {
			if (!characteristics.loading && vscodeApi) {
				characteristics.error = '';
				characteristics.loading = true;
				vscodeApi.postMessage({ type: 'loadCharacteristics', request: ++characteristics.request });
			}
		}

		window.addEventListener('message', function (event) {
			const msg = event.data;
			if (msg?.type === 'characteristicRef' && characteristicPicker?.request === msg.request) {
				const { row, field } = characteristicPicker;
				characteristicPicker = undefined;
				if (typeof msg.value !== 'string' || !characteristics.rows.includes(row) || row[field] === msg.value) {
					return;
				}
				if (msg.value && msg.label && field !== 'types' && field !== 'values') {
					characteristics.fieldLabels[msg.value] = msg.label;
				}
				row[field] = msg.value;
				if (field === 'types') {
					row.key = '';
				} else if (field === 'values') {
					row.object = row.type = row.value = '';
				}
				if (activeTab() === 'characteristics') {
					const scroll = contentRoot.querySelector('.rights-table-box');
					const left = scroll?.scrollLeft ?? 0;
					const top = scroll?.scrollTop ?? 0;
					renderCharacteristics();
					contentRoot.querySelector('.rights-table-box')?.scrollTo(left, top);
					const rowElement = contentRoot.querySelector('[data-characteristic-row="' + characteristics.rows.indexOf(row) + '"]');
					rowElement?.querySelector('[data-characteristic-field="' + field + '"]')?.focus({ preventScroll: true });
				}
				renderSaveBar();
				return;
			}
			if (msg?.type === 'characteristics' && msg.request === characteristics.request) {
				characteristics.model = msg.model || null;
				characteristics.rows = msg.model ? deepClone(msg.model.rows) : [];
				characteristics.fieldLabels = { ...msg.model?.fieldLabels };
				characteristics.loading = false;
				characteristics.error = msg.error || '';
				if (activeTab() === 'characteristics') {
					renderCharacteristics();
				}
			}
		});

		function renderCharacteristics() {
			const state = characteristics;
			if (!state.model) {
				contentRoot.innerHTML = state.error
					? '<div class="empty">' + escapeHtml(state.error) + ' <button class="ghost-btn" type="button">Повторить</button></div>'
					: '<div class="empty">Чтение характеристик…</div>';
				if (state.error) {
					contentRoot.querySelector('button').addEventListener('click', function () {
						requestCharacteristics();
						renderCharacteristics();
					});
				} else {
					requestCharacteristics();
				}
				return;
			}
			const readonly = !editable || editable.readonly === true;
			const rows = state.rows;
			const types = [
				['key', 'Поле ключа'],
				['filterField', 'Поле отбора', true],
				['filterValue', 'Значение отбора', true],
				['dataPathField', 'Поле пути к данным', true],
				['multipleValuesUseField', 'Поле использования множественных значений', true],
			];
			const values = [
				['object', 'Поле объекта'],
				['type', 'Поле вида'],
				['value', 'Поле значения'],
				['multipleValuesKeyField', 'Поле ключа множественных значений', true],
				['multipleValuesOrderField', 'Поле порядка множественных значений', true],
			];
			const header = `<thead><tr><th scope="colgroup" colspan="${types.length}">Виды характеристик</th>
				<th scope="colgroup" colspan="${values.length}">Значения характеристик</th>
				${readonly ? '' : '<td rowspan="2"></td>'}</tr><tr>${[...types, ...values].map(([, title]) =>
					'<th scope="col">' + title + '</th>').join('')}</tr></thead>`;
			const table = rows.length ? '<div class="rights-table-box"><table class="rights-table characteristics-table">' +
				'<colgroup span="' + types.length + '"></colgroup><colgroup span="' + values.length + '"></colgroup>' +
				(readonly ? '' : '<colgroup class="characteristic-actions-col" span="1"></colgroup>') + header +
				rows.map((row, at) => rowHtml(row, at)).join('') + '</table></div>' :
				'<div class="struct-list"><div class="edit-ref-empty">Характеристики не настроены.</div></div>';
			contentRoot.innerHTML = table + (readonly ? '' : '<div class="struct-add-row">' +
				structAddButton('+ Характеристика…', 'data-characteristic-add') + '</div>');
			contentRoot.querySelector('[data-characteristic-add]')?.addEventListener('click', function () {
				rows.push({ index: -1, types: '', key: '', values: '', object: '', type: '', value: '' });
				refresh(rows.length - 1, 'types');
			});
			for (const entry of contentRoot.querySelectorAll('[data-characteristic-row]')) {
				const at = Number(entry.dataset.characteristicRow);
				const row = rows[at];
				entry.querySelector('[data-characteristic-remove]')?.addEventListener('click', function () {
					rows.splice(at, 1);
					refresh(Math.min(at, rows.length - 1), 'types');
				});
				for (const button of entry.querySelectorAll('[data-characteristic-field]')) {
					button.addEventListener('click', function () {
						const field = button.dataset.characteristicField;
						const source = field === 'types' || field === 'values' ? undefined : field === 'key' ? row.types : row.values;
						const request = ++characteristicPickRequest;
						characteristicPicker = { request, row, field };
						vscodeApi?.postMessage({ type: 'pickCharacteristicRef', source, request });
					});
				}
			}

			function refresh(at, field) {
				renderCharacteristics();
				renderSaveBar();
				const entry = contentRoot.querySelector('[data-characteristic-row="' + at + '"]');
				(entry?.querySelector('[data-characteristic-field="' + field + '"]') ??
					contentRoot.querySelector('[data-characteristic-add]'))?.focus();
			}

			function rowHtml(row, at) {
				const original = state.model.rows[row.index];
				const detail = state.model.details?.[row.index];
				function cell(field, title, value, options = {}) {
					const { source = false, canPick = false, colspan = 1 } = options;
					const path = field === 'filterValue' ? value : humanizeMetadataReference(value, true) || value;
					const label = source || field === 'filterValue' ? path :
						state.fieldLabels[value] || value.split('.').at(-1);
					return `<td colspan="${colspan}" title="${escapeHtml(path)}">${canPick
						? `<button type="button" class="edit-input struct-input characteristic-field" data-characteristic-field="${field}"
							aria-label="${title}">${escapeHtml(label || (source ? 'Выбрать…' : 'По умолчанию'))}</button>`
						: escapeHtml(label || '-')}</td>`;
				}

				function fields(definitions, source) {
					return definitions.map(([field, title, readOnly]) => cell(field, title,
						(readOnly ? (row[source] === original?.[source] ? detail?.[field] : '') : row[field]) || '',
						{ canPick: !readonly && !readOnly && Boolean(row[source]) })).join('');
				}
				return `<tbody data-characteristic-row="${at}"><tr class="characteristic-sources">
					${cell('types', 'Источник видов', row.types, { source: true, canPick: !readonly, colspan: types.length })}
					${cell('values', 'Источник значений', row.values, { source: true, canPick: !readonly, colspan: values.length })}
					${readonly ? '' : '<td rowspan="2">' + structDeleteButton(false, 'data-characteristic-remove') + '</td>'}
					</tr><tr>${fields(types, 'types')}${fields(values, 'values')}</tr></tbody>`;
			}
		}

		function indexRows() {
			return additionalIndexes.rows.filter((row) => !additionalIndexes.deleted.has(row.id));
		}

		function indexesDirty() {
			return Boolean(additionalIndexes.model) &&
				JSON.stringify(indexRows()) !== JSON.stringify(additionalIndexes.model.indexes);
		}

		function indexesError() {
			if (!indexesDirty()) {
				return '';
			}
			const names = new Set();
			for (const row of indexRows()) {
				if (!dataNameValid(row.name)) {
					return 'Введите корректное имя индекса.';
				}
				const name = row.name.toLowerCase();
				if (names.has(name)) {
					return 'Имя индекса «' + row.name + '» уже используется.';
				}
				names.add(name);
				if (!row.indexedFields.length) {
					return 'Добавьте индексируемое поле в индекс «' + row.name + '».';
				}
				if (row.indexedFields.length + row.additionalFields.length > INDEX_FIELD_LIMIT) {
					return 'В индексе «' + row.name + '» допускается до ' + INDEX_FIELD_LIMIT + ' полей.';
				}
			}
			return '';
		}

		function requestIndexes() {
			if (!additionalIndexes.loading && vscodeApi) {
				additionalIndexes.loading = true;
				additionalIndexes.error = '';
				vscodeApi.postMessage({ type: 'loadAdditionalIndexes', request: ++additionalIndexes.request });
			}
		}

		window.addEventListener('message', function (event) {
			const msg = event.data;
			if (msg?.type !== 'additionalIndexes' || msg.request !== additionalIndexes.request) {
				return;
			}
			additionalIndexes.loading = false;
			additionalIndexes.model = msg.model || null;
			additionalIndexes.tables = msg.tables || null;
			additionalIndexes.rows = msg.model ? deepClone(msg.model.indexes) : [];
			additionalIndexes.deleted.clear();
			additionalIndexes.field = null;
			additionalIndexes.error = msg.error || '';
			if (activeTab() === 'additionalIndexes') {
				renderContent();
			}
		});

		function renderAdditionalIndexes(defaultTables) {
			const state = additionalIndexes;
			const tables = state.tables ?? defaultTables;
			if (!state.model) {
				contentRoot.innerHTML = state.error
					? '<div class="empty">' + escapeHtml(state.error) + ' <button class="ghost-btn" type="button">Повторить</button></div>'
					: '<div class="empty">Чтение индексов…</div>';
				if (state.error) {
					contentRoot.querySelector('button').addEventListener('click', function () {
						requestIndexes();
						renderAdditionalIndexes(defaultTables);
					});
				} else {
					requestIndexes();
				}
				return;
			}

			const readonly = !editable || editable.readonly === true;
			const rows = state.rows;
			const active = indexRows();
			const selected = active.find((row) => row.id === state.selected) ?? active[0];
			state.selected = selected?.id ?? '';
			const table = tables.find((item) => item.value === selected?.table);
			const used = new Set([...(selected?.indexedFields ?? []), ...(selected?.additionalFields ?? [])]);
			const indexed = 'indexedFields';
			const additional = 'additionalFields';
			const pickedTable = tables[state.field?.table];
			const pickedField = pickedTable?.fields[state.field?.field];
			const hasCapacity = used.size < INDEX_FIELD_LIMIT;
			const canTransfer = selected && pickedField && !used.has(pickedField.value) &&
				(!used.size || pickedTable === table) && hasCapacity && !readonly;
			const indexList = rows.length ? rows.map((row, at) => indexHtml(row, at)).join('') :
				'<div class="edit-ref-empty">Дополнительных индексов нет.</div>';
			contentRoot.innerHTML = `<div class="index-layout">
				<section><h2 class="section-title">Индексы</h2><div class="struct-list">${indexList}</div>
					${readonly ? '' : '<div class="struct-add-row">' + structAddButton('+ Индекс…', 'data-index-add') + '</div>'}</section>
				<section><h2 class="section-title">Доступные поля</h2><div class="struct-list">
					${tables.map((entry, at) => availableFields(entry, at)).join('')}</div></section>
				${readonly ? '' : `<div class="index-transfer">
					<button type="button" class="struct-btn" data-index-transfer="${indexed}" aria-label="Добавить в индексируемые поля"
						title="Добавить в индексируемые поля"${canTransfer ? '' : ' disabled'}>→ Индексируемые</button>
					<button type="button" class="struct-btn" data-index-transfer="${additional}" aria-label="Добавить в дополнительные поля"
						title="Добавить в дополнительные поля"${canTransfer ? '' : ' disabled'}>→ Дополнительные</button>
				</div>`}
				<section><h2 class="section-title">Выбранные поля</h2><div class="struct-list">
					${selected ? selectedFields(indexed, 'Индексируемые поля') + selectedFields(additional, 'Дополнительные поля') :
						'<div class="edit-ref-empty">Выберите индекс.</div>'}</div></section></div>`;

			for (const group of contentRoot.querySelectorAll('[data-index-group]')) {
				group.addEventListener('toggle', function () {
					if (group.open) {
						state.collapsed.delete(group.dataset.indexGroup);
					} else {
						state.collapsed.add(group.dataset.indexGroup);
					}
				});
			}
			for (const button of contentRoot.querySelectorAll('[data-index-select]')) {
				button.addEventListener('click', function () {
					state.selected = rows[Number(button.dataset.indexSelect)].id;
					state.field = null;
					refresh('[data-index-name]');
				});
			}
			for (const button of contentRoot.querySelectorAll('[data-index-remove]')) {
				button.addEventListener('click', function () {
					const at = Number(button.dataset.indexRemove);
					const row = rows[at];
					if (!state.deleted.delete(row.id)) {
						if (state.model.indexes.some((item) => item.id === row.id)) {
							state.deleted.add(row.id);
						} else {
							rows.splice(at, 1);
						}
					} else {
						state.selected = row.id;
					}
					state.field = null;
					refresh('[data-index-name], [data-index-add]');
				});
			}
			contentRoot.querySelector('[data-index-add]')?.addEventListener('click', function () {
				const taken = new Set(rows.map((row) => row.name.toLowerCase()));
				let suffix = 1;
				while (taken.has('индекс' + suffix)) {
					suffix++;
				}
				const id = crypto.randomUUID();
				rows.push({ id, name: 'Индекс' + suffix, table: tables[0].value, indexedFields: [], additionalFields: [] });
				state.selected = id;
				state.field = null;
				refresh('[data-index-name]');
				contentRoot.querySelector('[data-index-name]')?.select();
			});
			contentRoot.querySelector('[data-index-name]')?.addEventListener('input', function (event) {
				selected.name = event.target.value;
				event.target.classList.toggle('struct-input-invalid', !dataNameValid(selected.name));
				renderSaveBar();
			});
			for (const button of contentRoot.querySelectorAll('[data-index-available]')) {
				button.addEventListener('click', function () {
					const [table, field] = button.dataset.indexAvailable.split('.').map(Number);
					state.field = { table, field };
					refresh('[data-index-available="' + button.dataset.indexAvailable + '"]');
				});
			}
			for (const button of contentRoot.querySelectorAll('[data-index-transfer]')) {
				button.addEventListener('click', function () {
					selected.table = pickedTable.value;
					selected[button.dataset.indexTransfer].push(pickedField.value);
					state.collapsed.delete(button.dataset.indexTransfer);
					state.field = null;
					refresh('[data-index-field-action="' + button.dataset.indexTransfer + '"]');
				});
			}
			for (const button of contentRoot.querySelectorAll('[data-index-field-action]')) {
				button.addEventListener('click', function () {
					const key = button.dataset.indexFieldAction;
					const list = selected[key];
					const at = Number(button.dataset.fieldIndex);
					const [moved] = list.splice(at, 1);
					const direction = Number(button.dataset.direction || 0);
					if (direction) {
						list.splice(at + direction, 0, moved);
					}
					refresh('[data-index-field-action="' + key + '"][data-field-index="' +
						Math.min(at + direction, list.length - 1) + '"]:not(:disabled)');
				});
			}

			function refresh(selector) {
				const offsets = [...contentRoot.querySelectorAll('.index-layout .struct-list')].map((list) => list.scrollTop);
				renderAdditionalIndexes(defaultTables);
				renderSaveBar();
				contentRoot.querySelectorAll('.index-layout .struct-list').forEach((list, at) => {
					list.scrollTop = offsets[at] ?? 0;
				});
				(contentRoot.querySelector(selector) ?? contentRoot.querySelector('[data-index-name]'))?.focus();
			}

			function indexHtml(row, at) {
				const deleted = state.deleted.has(row.id);
				const current = selected === row;
				const name = !readonly && current
					? structInputHtml(row.name, 'Имя индекса', 'data-index-name spellcheck="false"',
						' struct-input-name' + (dataNameValid(row.name) ? '' : ' struct-input-invalid'))
					: deleted ? '<span class="struct-item-name">' + escapeHtml(row.name) + '</span>' :
					`<button type="button" class="index-option" aria-pressed="${current}" data-index-select="${at}">${escapeHtml(row.name)}</button>`;
				return `<div class="struct-item${deleted ? ' struct-item-deleted' : ''}${current ? ' index-current' : ''}">${name}
					${readonly ? '' : '<span class="struct-actions-inline">' +
						structDeleteButton(deleted, 'data-index-remove="' + at + '"') + '</span>'}</div>`;
			}

			function availableFields(entry, at) {
				const entries = entry.fields.map((field, index) => {
					const part = state.field?.table === at && state.field?.field === index;
					const disabled = readonly || !selected || !hasCapacity || (used.size && (table !== entry || used.has(field.value)));
					return `<div class="struct-item"><button type="button" class="index-option" data-index-available="${at}.${index}"
						aria-pressed="${part}" title="${escapeHtml(field.value)}"${disabled ? ' disabled' : ''}>
						${escapeHtml(field.label)}</button></div>`;
				}).join('');
				return `<details class="struct-ts" data-index-group="${at}"${state.collapsed.has(String(at)) ? '' : ' open'}>
					<summary class="struct-item">${escapeHtml(entry.label)}</summary>
					<div class="struct-ts-body">${entries || '<div class="edit-ref-empty">(пусто)</div>'}</div></details>`;
			}

			function selectedFields(key, title) {
				const fields = selected[key];
				return `<details class="struct-ts" data-index-group="${key}"${state.collapsed.has(key) ? '' : ' open'}>
					<summary class="struct-item">${title}</summary><div class="struct-ts-body">
					${fields.map((value, at) => {
						const label = table?.fields.find((field) => field.value === value)?.label ?? value;
						const attrs = `data-index-field-action="${key}" data-field-index="${at}"`;
						return `<div class="struct-item"><span class="struct-item-name" title="${escapeHtml(value)}">${escapeHtml(label)}</span>
							${readonly ? '' : `<span class="struct-actions-inline">
								<button type="button" class="struct-btn" ${attrs} data-direction="-1" title="Вверх"${at === 0 ? ' disabled' : ''}>↑</button>
								<button type="button" class="struct-btn" ${attrs} data-direction="1" title="Вниз"${at === fields.length - 1 ? ' disabled' : ''}>↓</button>
								${structDeleteButton(false, attrs)}</span>`}</div>`;
					}).join('') || '<div class="edit-ref-empty">(пусто)</div>'}</div></details>`;
			}
		}

		function predefinedItems() {
			return predefined.items.filter((row) => !predefined.deleted.has(row.id));
		}

		function predefinedDirty() {
			return Boolean(predefined.model) && JSON.stringify(predefinedItems()) !== JSON.stringify(predefined.model.items);
		}

		function predefinedError() {
			if (!predefinedDirty()) {
				return '';
			}
			const names = new Set();
			const baseline = new Map(predefined.model.items.map((row) => [row.id, row]));
			const planPrefix = 'ChartOfCalculationTypes.' + model.internalName + '.';
			const deletedRefs = new Set(predefined.items.filter((row) => predefined.deleted.has(row.id)).flatMap((row) =>
				['id:' + row.id, planPrefix + (baseline.get(row.id)?.name ?? row.name)]));

			for (const row of predefinedItems()) {
				const before = baseline.get(row.id);
				const name = row.name.toLowerCase();
				if (row.name !== before?.name && !dataNameValid(row.name)) {
					return 'Введите корректное имя предопределённого элемента.';
				}
				if (names.has(name)) {
					return 'Имя «' + row.name + '» уже используется.';
				}
				names.add(name);
				if (predefined.model.numericCode && row.code && row.code !== before?.code && !/^\d+$/.test(row.code)) {
					return 'Код элемента «' + row.name + '» должен содержать только цифры.';
				}
				if (row.calculation && CALCULATION_LINKS.some(([group]) =>
					row.calculation[group].some((ref) => deletedRefs.has(ref)))) {
					return 'Удалите ссылку на удалённый вид расчёта в строке «' + row.name + '».';
				}
			}
			return '';
		}

		function loadPredefined() {
			if (!vscodeApi || predefined.loading) {
				return;
			}
			predefined.error = '';
			predefined.loading = true;
			vscodeApi.postMessage({ type: 'loadPredefined', request: ++predefined.request });
		}

		window.addEventListener('message', function (event) {
			const msg = event.data;
			if (!msg || msg.type !== 'predefined' || msg.request !== predefined.request) {
				return;
			}
			predefined.loading = false;
			predefined.error = msg.error || '';
			predefined.model = msg.model || null;
			predefined.items = msg.model ? deepClone(msg.model.items) : [];
			predefined.deleted.clear();
			if (activeTab() === 'predefined') {
				renderPredefinedTab();
			}
		});

		const ACCOUNT_TYPES = [
			{ value: 'Active', label: 'Активный' },
			{ value: 'Passive', label: 'Пассивный' },
			{ value: 'ActivePassive', label: 'Активно-пассивный' },
		];
		const CALCULATION_LINKS = [
			['displaced', 'Вытесняющие виды расчёта'],
			['base', 'Базовые виды расчёта'],
			['leading', 'Ведущие виды расчёта'],
		];

		function renderPredefinedTab() {
			if (!predefined.model) {
				contentRoot.innerHTML = predefined.error
					? '<div class="empty">' + escapeHtml(predefined.error) +
						' <button type="button" class="ghost-btn">Повторить</button></div>'
					: '<div class="empty">Чтение предопределённых данных…</div>';
				if (predefined.error) {
					contentRoot.querySelector('button').addEventListener('click', function () {
						loadPredefined();
						renderPredefinedTab();
					});
				} else {
					loadPredefined();
				}
				return;
			}

			const readonly = !editable || editable.readonly === true;
			const { hierarchy, numericCode, options } = predefined.model;
			const accounts = options && model.objectKind === 'chartOfAccounts';
			const calculations = options && model.objectKind === 'chartOfCalculationTypes';
			const opened = new Set([...contentRoot.querySelectorAll('[data-predefined-details][open]')]
				.map((section) => section.dataset.predefinedDetails));
			const originalIdsByName = new Map(predefined.model.items.map((row) => [row.name, row.id]));
			const planPrefix = 'ChartOfCalculationTypes.' + model.internalName + '.';
			const hierarchical = hierarchy !== 'none';
			const rows = predefined.items;
			const byId = new Map(rows.map((row) => [row.id, row]));
			const byParent = new Map();
			for (const row of rows) {
				if (!byParent.has(row.parentId)) {
					byParent.set(row.parentId, []);
				}
				byParent.get(row.parentId).push(row);
			}
			const ordered = [];
			function append(parent, depth) {
				for (const row of byParent.get(parent) || []) {
					ordered.push({ row, depth });
					append(row.id, depth + 1);
				}
			}
			append('', 0);

			const columns = ['Имя', 'Код', 'Наименование'];
			if (accounts) {
				columns.push('Вид', 'Забалансовый', 'Порядок');
			}
			if (hierarchical) {
				columns.push('Родитель');
			}
			if (hierarchy === 'folders') {
				columns.push('Группа');
			}
			contentRoot.innerHTML = '<div class="struct-list predefined-list' +
				(hierarchical ? ' predefined-hierarchy' : '') + (hierarchy === 'folders' ? ' predefined-folders' : '') +
				(accounts ? ' predefined-accounts' : '') + '">' + (ordered.length ? '<div class="struct-item predefined-row-head" aria-hidden="true">' +
					columns.map((label) => '<span>' + label + '</span>').join('') + '</div>' +
					ordered.map(({ row, depth }) => rowHtml(row, depth) + detailsHtml(row)).join('') :
					'<div class="edit-ref-empty">Предопределённых элементов нет.</div>') + '</div>' +
				(readonly ? '' : '<div class="struct-add-row">' +
					structAddButton(model.objectKind === 'chartOfAccounts' ? '+ Счёт…' : '+ Элемент…', 'data-predefined-add="item"') +
					(hierarchy === 'folders' ? structAddButton('+ Группа…', 'data-predefined-add="folder"') : '') + '</div>');

			function hasChildren(id) {
				return byParent.get(id)?.some((row) => !predefined.deleted.has(row.id));
			}

			function parentPath(candidate, excluded) {
				const path = [];
				for (let ancestor = candidate; ancestor && ancestor !== excluded; ancestor = byId.get(ancestor.parentId)) {
					path.unshift(ancestor.name || 'Без имени');
					if (!ancestor.parentId) {
						return path.join(' / ');
					}
				}
				return '';
			}

			function parentOptions(row) {
				const options = [{ value: '', label: 'Корень' }];
				for (const { row: candidate } of ordered) {
					if (predefined.deleted.has(candidate.id) || (hierarchy === 'folders' && !candidate.folder)) {
						continue;
					}
					const label = parentPath(candidate, row);
					if (label) {
						options.push({ value: candidate.id, label });
					}
				}
				return selectOptionsHtml(options, row.parentId);
			}

			function rowHtml(row, depth) {
				const deleted = predefined.deleted.has(row.id);
				const disabled = readonly || deleted ? ' disabled' : '';
				const invalid = !deleted && !dataNameValid(row.name) ? ' struct-input-invalid' : '';
				const parent = byId.get(row.parentId);
				const parentUnavailable = parent && (predefined.deleted.has(parent.id) || (hierarchy === 'folders' && !parent.folder));
				const blocked = deleted && parentUnavailable ? 'Сначала восстановите родительскую группу или элемент' :
					!deleted && hasChildren(row.id) ? 'Сначала перенесите или удалите вложенные элементы' : '';
				return `<div class="struct-item predefined-item${deleted ? ' struct-item-deleted' : ''}" data-predefined-id="${escapeHtml(row.id)}">
					<span class="predefined-name" data-depth="${depth}">${depth ? '<span aria-hidden="true">↳</span>' : ''}
						${structInputHtml(row.name, 'Имя', 'data-predefined-field="name" spellcheck="false"' + disabled, ' struct-input-name' + invalid)}
					</span>
					${structInputHtml(row.code, 'Код', 'data-predefined-field="code"' + (numericCode ? ' inputmode="numeric"' : '') + disabled)}
					${structInputHtml(row.description, 'Наименование', 'data-predefined-field="description"' + disabled)}
					${accounts && row.account ? `<select class="edit-input struct-input" aria-label="Вид счёта"
						data-predefined-account="type"${disabled}>${selectOptionsHtml(ACCOUNT_TYPES, row.account.type)}</select>
						<input type="checkbox" class="edit-check" aria-label="Забалансовый" data-predefined-account="offBalance"
							${row.account.offBalance ? ' checked' : ''}${disabled}>
						${structInputHtml(row.account.order, 'Порядок', 'data-predefined-account="order"' + disabled)}` : ''}
					${hierarchical ? `<select class="edit-input struct-input" aria-label="Родитель" data-predefined-parent${disabled}>
						<option value="${escapeHtml(row.parentId)}">${escapeHtml(parent ? parentPath(parent) : 'Корень')}</option></select>` : ''}
					${hierarchy === 'folders' ? `<input type="checkbox" class="edit-check" aria-label="Группа" data-predefined-folder
						${row.folder ? ' checked' : ''}${disabled || (hasChildren(row.id) ? ' disabled' : '')}>` : ''}
					${readonly ? '' : '<span class="struct-actions-inline">' +
						structDeleteButton(deleted, 'data-predefined-remove', blocked) + '</span>'}
				</div>`;
			}

			function referenceLabel(ref) {
				return ref.split('.').at(-1);
			}

			function checkbox(text, data, checked, disabled) {
				return `<label class="subsys-label"><input type="checkbox" ${data}
					${checked ? ' checked' : ''}${disabled}> ${escapeHtml(text)}</label>`;
			}

			function flags(flags, refs, attributes, disabled) {
				return [...new Set([...refs, ...flags])].map((ref) =>
					checkbox(referenceLabel(ref), attributes + ' data-value="' + escapeHtml(ref) + '"',
						flags.includes(ref), disabled)).join('');
			}

			function choices(options, label, attributes) {
				return options.length ? `<select class="edit-input struct-input" aria-label="${label}" ${attributes}>
					${selectOptionsHtml([{ value: '', label }, ...options], '')}</select>` : '';
			}

			function localIdentity(ref) {
				if (ref.startsWith('id:')) {
					return ref.slice(3);
				}
				return ref.startsWith(planPrefix) ? originalIdsByName.get(ref.slice(planPrefix.length)) : undefined;
			}

			function calculationFields(row, disabled) {
				const calculation = row.calculation;
				const external = options.calculationTypes.map((ref) => ({
					value: ref, label: ref.split('.').slice(1).join(' / '),
				}));
				const local = predefinedItems().filter((candidate) => candidate.id !== row.id && dataNameValid(candidate.name))
					.map((candidate) => ({ value: 'id:' + candidate.id, label: candidate.name }));
				return checkbox('Период действия является базовым', 'data-calculation-period', calculation.actionPeriodIsBase, disabled) +
					CALCULATION_LINKS.map(([kind, label]) => {
						const refs = calculation[kind];
						const knownIds = new Set(refs.map(localIdentity));
						const allowed = [...local.filter((entry) => !knownIds.has(localIdentity(entry.value)) &&
								(kind !== 'base' || options.baseCalculationPlans.includes(planPrefix.slice(0, -1)))),
							...external.filter((entry) => !refs.includes(entry.value) && kind !== 'displaced' &&
								(kind !== 'base' || options.baseCalculationPlans.includes(entry.value.slice(0, entry.value.lastIndexOf('.')))))];
						return `<div class="section-title">${label}</div><div class="struct-list">
							${refs.map((ref, at) => `<div class="struct-item">
								<span class="struct-item-name">${escapeHtml(byId.get(localIdentity(ref))?.name || ref.split('.').slice(-2).join(' / '))}</span>
								${disabled ? '' : structDeleteButton(false, 'data-calculation-remove="' + kind + '" data-at="' + at + '"')}
								</div>`).join('')}
							${disabled ? '' : choices(allowed, 'Добавить вид расчёта…', 'data-calculation-add="' + kind + '"')}</div>`;
					}).join('');
			}

			function accountFields(account, disabled) {
				const canAdd = options.maxSubconto < 0 || account.subconto.length < options.maxSubconto;
				const available = options.subcontoTypes.filter((ref) => !account.subconto.some((entry) => entry.type === ref))
					.map((ref) => ({ value: ref, label: referenceLabel(ref) }));
				return `<div class="section-title">Признаки учёта</div><div class="predefined-flags">
					${flags(account.flags, options.accountFlags, 'data-account-flag', disabled) || '-'}</div>
					<div class="section-title">Виды субконто</div><div class="struct-list">
					${account.subconto.map((entry, at) => `<div class="struct-item predefined-subconto">
						<span class="struct-item-name">${escapeHtml(referenceLabel(entry.type))}</span>
						${checkbox('Только обороты', 'data-subconto-turnover="' + at + '"', entry.turnover, disabled)}
						${flags(entry.flags, options.subcontoFlags, 'data-subconto-flag="' + at + '"', disabled)}
						${disabled ? '' : `<span class="struct-actions-inline">
						<button type="button" class="struct-btn" title="Вверх" data-subconto-move="-1" data-at="${at}"${at ? '' : ' disabled'}>↑</button>
						<button type="button" class="struct-btn" title="Вниз" data-subconto-move="1" data-at="${at}"${at + 1 < account.subconto.length ? '' : ' disabled'}>↓</button>
						${structDeleteButton(false, 'data-subconto-remove="' + at + '"')}</span>`}
						</div>`).join('')}
					${disabled || !canAdd ? '' : choices(available, 'Добавить субконто…', 'data-subconto-add')}</div>`;
			}

			function detailsHtml(row) {
				const account = accounts && row.account;
				const calculation = calculations && row.calculation;
				if ((!account && !calculation) || predefined.deleted.has(row.id)) {
					return '';
				}
				const id = escapeHtml(row.id);
				const disabled = readonly ? ' disabled' : '';
				const caption = account ? 'Признаки учёта и субконто' : 'Связи видов расчёта';
				return `<details class="struct-ts predefined-special" data-predefined-details="${id}"${opened.has(row.id) ? ' open' : ''}>
					<summary class="struct-item">${caption}</summary><div class="struct-ts-body">
					${account ? accountFields(account, disabled) : calculationFields(row, disabled)}</div></details>`;
			}

			function bindDetails(section) {
				const row = byId.get(section.dataset.predefinedDetails);
				for (const input of section.querySelectorAll('input')) {
					input.addEventListener('change', () => {
						if (input.hasAttribute('data-account-flag')) {
							toggleFlag(row.account.flags, input.dataset.value, input.checked);
						} else if (input.hasAttribute('data-subconto-flag')) {
							toggleFlag(row.account.subconto[Number(input.dataset.subcontoFlag)].flags, input.dataset.value, input.checked);
						} else if (input.hasAttribute('data-subconto-turnover')) {
							row.account.subconto[Number(input.dataset.subcontoTurnover)].turnover = input.checked;
						} else {
							row.calculation.actionPeriodIsBase = input.checked;
						}
						renderSaveBar();
					});
				}
				for (const select of section.querySelectorAll('select')) {
					select.addEventListener('change', () => {
						if (!select.value) {
							return;
						}
						if (select.hasAttribute('data-subconto-add')) {
							row.account.subconto.push({ type: select.value, turnover: false, flags: [] });
						} else {
							row.calculation[select.dataset.calculationAdd].push(select.value);
						}
						refresh(row.id, 'summary');
					});
				}
				for (const button of section.querySelectorAll('button')) {
					button.addEventListener('click', () => {
						if (button.hasAttribute('data-subconto-remove')) {
							row.account.subconto.splice(Number(button.dataset.subcontoRemove), 1);
						} else if (button.hasAttribute('data-subconto-move')) {
							const at = Number(button.dataset.at);
							const [entry] = row.account.subconto.splice(at, 1);
							row.account.subconto.splice(at + Number(button.dataset.subcontoMove), 0, entry);
						} else {
							row.calculation[button.dataset.calculationRemove].splice(Number(button.dataset.at), 1);
						}
						refresh(row.id, 'summary');
					});
				}
			}

			function toggleFlag(flags, ref, enabled) {
				if (enabled) {
					flags.push(ref);
				} else {
					flags.splice(flags.indexOf(ref), 1);
				}
			}

			function refresh(focusId, selector) {
				renderPredefinedTab();
				renderSaveBar();
				const entry = [...contentRoot.querySelectorAll('[data-predefined-id], [data-predefined-details]')]
					.find((element) => (element.dataset.predefinedId ?? element.dataset.predefinedDetails) === focusId &&
						element.querySelector(selector));
				entry?.querySelector(selector)?.focus();
			}

			for (const button of contentRoot.querySelectorAll('[data-predefined-add]')) {
				button.addEventListener('click', function () {
					const id = crypto.randomUUID();
					const row = { id, parentId: '', name: '', code: '', description: '', folder: button.dataset.predefinedAdd === 'folder' };
					if (accounts) {
						row.account = { type: 'Active', offBalance: false, order: '', flags: [], subconto: [] };
					}
					if (calculations) {
						row.calculation = { actionPeriodIsBase: false, displaced: [], base: [], leading: [] };
					}
					rows.push(row);
					refresh(id, '[data-predefined-field="name"]');
				});
			}
			for (const section of contentRoot.querySelectorAll('[data-predefined-details]')) {
				bindDetails(section);
			}
			for (const element of contentRoot.querySelectorAll('[data-predefined-id]')) {
				const row = byId.get(element.dataset.predefinedId);
				const name = element.querySelector('.predefined-name');
				name.style.setProperty('--item-depth', Math.min(Number(name.dataset.depth), 4));
				for (const input of element.querySelectorAll('[data-predefined-field]')) {
					input.addEventListener('input', function () {
						const field = input.dataset.predefinedField;
						row[field] = input.value;
						if (field === 'name') {
							input.classList.toggle('struct-input-invalid', !dataNameValid(row.name));
						}
						renderSaveBar();
					});
				}
				for (const control of element.querySelectorAll('[data-predefined-account]')) {
					control.addEventListener(control.dataset.predefinedAccount === 'order' ? 'input' : 'change', () => {
						row.account[control.dataset.predefinedAccount] = control.type === 'checkbox' ? control.checked : control.value;
						renderSaveBar();
					});
				}
				const parent = element.querySelector('[data-predefined-parent]');
				parent?.addEventListener('focus', () => { parent.innerHTML = parentOptions(row); });
				parent?.addEventListener('change', function () {
					row.parentId = parent.value;
					refresh(row.id, '[data-predefined-parent]');
				});
				const folder = element.querySelector('[data-predefined-folder]');
				folder?.addEventListener('change', function () {
					row.folder = folder.checked;
					refresh(row.id, '[data-predefined-folder]');
				});
				element.querySelector('[data-predefined-remove]')?.addEventListener('click', function () {
					if (!predefined.deleted.delete(row.id)) {
						if (predefined.model.items.some((original) => original.id === row.id)) {
							predefined.deleted.add(row.id);
						} else {
							for (const child of byParent.get(row.id) || []) {
								child.parentId = row.parentId;
							}
							rows.splice(rows.indexOf(row), 1);
						}
					}
					refresh(row.id, '[data-predefined-remove]');
				});
			}
		}

		return {
			renderComposition,
			renderPredefinedTab,
			renderAdditionalIndexes,
			renderCharacteristics,
			renderDataSections,
			isDirty() {
				return predefinedDirty() || indexesDirty() || characteristicsDirty() || editedComposition.size > 0 ||
					standardAttributeEdits().length > 0;
			},
			validationError() {
				return predefinedError() || indexesError() || characteristicsError() || standardAttributesError();
			},
			edits() {
				const standard = standardAttributeEdits();
				return {
					standardAttributes: standard.length
						? { generation: standardAttributes.model.generation, edits: Object.fromEntries(
							standard.map(({ name, properties }) => [name, properties])
						) }
						: undefined,
					composition: [...editedComposition.values()],
					characteristics: characteristicsDirty()
						? { generation: characteristics.model.generation, rows: characteristics.rows }
						: undefined,
					additionalIndexes: indexesDirty()
						? { generation: additionalIndexes.model.generation, indexes: indexRows() }
						: undefined,
					predefined: predefinedDirty()
						? { generation: predefined.model.generation, items: predefinedItems() }
						: undefined,
				};
			},
			reset() {
				standardAttributes.rows = standardAttributes.model ? deepClone(standardAttributes.model.attributes) : [];
				predefined.items = predefined.model ? deepClone(predefined.model.items) : [];
				predefined.deleted.clear();
				additionalIndexes.rows = additionalIndexes.model ? deepClone(additionalIndexes.model.indexes) : [];
				additionalIndexes.deleted.clear();
				additionalIndexes.field = null;
				characteristics.rows = characteristics.model ? deepClone(characteristics.model.rows) : [];
				characteristicPicker = undefined;
				editedComposition.clear();
			},
			reload() {
				for (const editor of [predefined, additionalIndexes, characteristics]) {
					editor.model = null;
					editor.error = '';
					editor.loading = false;
					editor.request++;
				}
				standardAttributes.model = null;
				standardAttributes.rows = [];
				standardAttributes.error = '';
				standardAttributes.loading = false;
				standardAttributes.request++;
				predefined.items = [];
				predefined.deleted.clear();
				additionalIndexes.rows = [];
				additionalIndexes.tables = null;
				additionalIndexes.deleted.clear();
				additionalIndexes.field = null;
				characteristics.rows = [];
				characteristicPicker = undefined;
				compositions.clear();
				editedComposition.clear();
			},
		};
	};
})();
