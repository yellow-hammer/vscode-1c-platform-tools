(function () {
	const vscode = acquireVsCodeApi();
	const initial = window.__INITIAL_DATA__ || {};
	const sourceKind = window.__SOURCE_KIND__ || '';
	const dictionaries = window.__DICTIONARIES__ || { enums: {}, labels: { values: {}, byProperty: {} } };
	let support = window.__SUPPORT__ || null;
	const statusEl = document.getElementById('status');

	/** Поддержка поставщика: бейдж в шапке и запрет правки при полной поддержке. */
	function applySupportState() {
		const host = document.getElementById('originBadges');
		host?.replaceChildren();
		if (host && support && support.configurationState) {
			const badge = document.createElement('span');
			// корень закрыт своим правилом либо возможность изменения ещё не включена
			const locked = support.rootState === 'locked' || support.editingEnabled === false;
			badge.className = 'origin-badge ' + (locked ? 'origin-badge-locked' : 'origin-badge-support');
			badge.textContent = support.editingEnabled === false
				? 'На поддержке: изменение не включено'
				: (locked ? 'На поддержке: изменение запрещено' : 'На поддержке: изменение разрешено');
			const hint = [];
			if (support.vendor) {
				hint.push('Поставщик: ' + support.vendor);
			}
			if (support.version) {
				hint.push('Версия поставки: ' + support.version);
			}
			badge.title = hint.join(' • ');
			host.appendChild(badge);
		}
		const closed = support
			&& (support.rootState === 'locked' || support.editingEnabled === false);
		const reason = !closed ? '' : support.editingEnabled === false
			? 'Конфигурация на поддержке, возможность изменения не включена: свойства только на просмотр.'
				+ ' Включите возможность изменения в конфигураторе. Из дерева метаданных доступно только снятие с поддержки.'
			: 'Корень конфигурации не редактируется: свойства только на просмотр.'
				+ ' Смените правило поддержки корня конфигурации или снимите её с поддержки.';
		webviewUi.supportNotice(document.getElementById('readonlyNotice'), reason);
		for (const el of document.querySelectorAll('.edit-input, #defaultRoles button, #usePurposes input, #saveBtn')) {
			el.disabled = Boolean(closed);
		}
	}

	/** Подпись значения: словарь md-sparrow, версии собираются из имени. */
	function valueLabel(property, name) {
		if (!name) {
			return '';
		}
		const special = (dictionaries.labels.byProperty['configuration.' + property] || {})[name];
		if (special) {
			return special;
		}
		const known = dictionaries.labels.values[name];
		if (known) {
			return known;
		}
		const version = /^VERSION_(\d+)_(\d+)(?:_(\d+))?$/.exec(name);
		if (version) {
			return 'Версия ' + version[1] + '.' + version[2] + (version[3] ? '.' + version[3] : '');
		}
		return name;
	}

	function initSelect(id, selected) {
		const el = document.getElementById(id);
		el.textContent = '';
		const values = (dictionaries.enums[id] || []).slice();
		// Значение вне словаря формата остаётся выбираемым, а не теряется
		if (selected && !values.includes(selected)) {
			values.unshift(selected);
		}
		// Свойства нет в файле - пустой вариант: иначе сохранение дописало бы
		// в выгрузку значение, которого там не было
		const empty = document.createElement('option');
		empty.value = '';
		empty.textContent = 'Не задано';
		el.appendChild(empty);
		for (const v of values) {
			const opt = document.createElement('option');
			opt.value = v;
			opt.textContent = valueLabel(id, v);
			el.appendChild(opt);
		}
		el.value = selected && values.includes(selected) ? selected : '';
	}

	function setValue(id, value) {
		const el = document.getElementById(id);
		if (!el) {
			return;
		}
		el.value = value || '';
	}

	/** Список флажков: значения с подписями, отмеченные собираются по data-value. */
	function initCheckList(id, values, selected, labelOf) {
		const el = document.getElementById(id);
		el.textContent = '';
		const all = values.slice();
		// Отмеченное значение вне словаря остаётся видимым и снимаемым
		for (const v of selected || []) {
			if (!all.includes(v)) {
				all.push(v);
			}
		}
		for (const v of all) {
			const label = document.createElement('label');
			const box = document.createElement('input');
			box.type = 'checkbox';
			box.dataset.value = v;
			box.checked = (selected || []).includes(v);
			label.appendChild(box);
			label.appendChild(document.createTextNode(' ' + labelOf(v)));
			el.appendChild(label);
		}
	}

	/** Основные роли: плашки с удалением, добавление через подбор в редакторе. */
	let selectedRoles = [];

	function renderRoleChips() {
		const el = document.getElementById('defaultRoles');
		el.textContent = '';
		for (const role of selectedRoles) {
			const chip = document.createElement('span');
			chip.className = 'edit-chip edit-chip-action';
			const name = document.createElement('span');
			name.textContent = String(role).replace(/^Role\./, '');
			name.title = role;
			chip.appendChild(name);
			const remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'edit-chip-remove';
			remove.title = 'Убрать роль';
			remove.setAttribute('aria-label', 'Убрать роль ' + name.textContent);
			remove.textContent = '✕';
			remove.addEventListener('click', (function (target) {
				return function () {
					selectedRoles = selectedRoles.filter(function (candidate) { return candidate !== target; });
					renderRoleChips();
					remember();
				};
			})(role));
			chip.appendChild(remove);
			el.appendChild(chip);
		}
		const add = document.createElement('button');
		add.type = 'button';
		add.className = 'struct-add-btn';
		add.textContent = '+ Роль…';
		add.addEventListener('click', function () {
			vscode.postMessage({ type: 'pickRole', taken: selectedRoles.slice() });
		});
		el.appendChild(add);
	}

	function collectCheckList(id) {
		const out = [];
		for (const box of document.getElementById(id).querySelectorAll('input[type="checkbox"]')) {
			if (box.checked) {
				out.push(box.dataset.value);
			}
		}
		return out;
	}

	function collect() {
		return {
			name: document.getElementById('name').value.trim(),
			synonym: document.getElementById('synonym').value,
			comment: document.getElementById('comment').value,
			defaultRunMode: document.getElementById('defaultRunMode').value,
			usePurposes: collectCheckList('usePurposes'),
			scriptVariant: document.getElementById('scriptVariant').value,
			defaultRoles: selectedRoles.slice(),
			managedApplicationModule: initial.managedApplicationModule || '',
			sessionModule: initial.sessionModule || '',
			externalConnectionModule: initial.externalConnectionModule || '',
			briefInformation: document.getElementById('briefInformation').value,
			detailedInformation: document.getElementById('detailedInformation').value,
			copyright: document.getElementById('copyright').value,
			vendorInformationAddress: document.getElementById('vendorInformationAddress').value,
			configurationInformationAddress: document.getElementById('configurationInformationAddress').value,
			vendor: document.getElementById('vendor').value,
			version: document.getElementById('version').value,
			updateCatalogAddress: document.getElementById('updateCatalogAddress').value,
			dataLockControlMode: document.getElementById('dataLockControlMode').value,
			objectAutonumerationMode: document.getElementById('objectAutonumerationMode').value,
			modalityUseMode: document.getElementById('modalityUseMode').value,
			synchronousPlatformExtensionAndAddInCallUseMode: document.getElementById('synchronousPlatformExtensionAndAddInCallUseMode').value,
			interfaceCompatibilityMode: document.getElementById('interfaceCompatibilityMode').value,
			compatibilityMode: document.getElementById('compatibilityMode').value
		};
	}

	function fillFromDto(dto) {
		setValue('name', dto.name);
		setValue('synonym', dto.synonym);
		setValue('comment', dto.comment);
		initCheckList('usePurposes', dto.usePurposeOptions || [], dto.usePurposes || [], (v) => valueLabel('usePurposes', v));
		selectedRoles = (dto.defaultRoles || []).slice();
		renderRoleChips();
		setValue('briefInformation', dto.briefInformation);
		setValue('detailedInformation', dto.detailedInformation);
		setValue('copyright', dto.copyright);
		setValue('vendorInformationAddress', dto.vendorInformationAddress);
		setValue('configurationInformationAddress', dto.configurationInformationAddress);
		setValue('vendor', dto.vendor);
		setValue('version', dto.version);
		setValue('updateCatalogAddress', dto.updateCatalogAddress);

		initSelect('defaultRunMode', dto.defaultRunMode);
		initSelect('scriptVariant', dto.scriptVariant);
		initSelect('dataLockControlMode', dto.dataLockControlMode);
		initSelect('objectAutonumerationMode', dto.objectAutonumerationMode);
		initSelect('modalityUseMode', dto.modalityUseMode);
		initSelect(
			'synchronousPlatformExtensionAndAddInCallUseMode',
			dto.synchronousPlatformExtensionAndAddInCallUseMode
		);
		initSelect('interfaceCompatibilityMode', dto.interfaceCompatibilityMode);
		initSelect('compatibilityMode', dto.compatibilityMode);
	}

	document.getElementById('openExternalConnectionModule').addEventListener('click', () => {
		vscode.postMessage({ type: 'openModule', module: 'externalConnection' });
	});
	document.getElementById('openApplicationModule').addEventListener('click', () => {
		vscode.postMessage({ type: 'openModule', module: 'application' });
	});
	document.getElementById('openSessionModule').addEventListener('click', () => {
		vscode.postMessage({ type: 'openModule', module: 'session' });
	});
	document.getElementById('saveBtn').addEventListener('click', function () {
		if (this.disabled) { return; }
		this.disabled = true;
		statusEl.textContent = 'Сохранение…';
		vscode.postMessage({ type: 'save', payload: collect() });
	});


	// Ctrl+S приходит командой из расширения: внутри webview его перехватывает VS Code
	window.addEventListener('message', (event) => {
		if (!event.data || event.data.type !== 'saveRequested') {
			return;
		}
		const button = /** @type {HTMLButtonElement | null} */ (document.getElementById('saveBtn'));
		if (button && !button.disabled) {
			button.click();
		}
	});

	window.addEventListener('message', (event) => {
		const picked = event.data;
		if (picked?.type === 'supportChanged') {
			support = picked.support;
			applySupportState();
			return;
		}
		if (picked && typeof picked === 'object' && picked.type === 'rolePicked' && typeof picked.role === 'string') {
			if (!selectedRoles.includes(picked.role)) {
				selectedRoles.push(picked.role);
				renderRoleChips();
				remember();
			}
			return;
		}
		const msg = event.data;
		if (!msg || typeof msg !== 'object' || msg.type !== 'saved') {
			return;
		}
		applySupportState();
		// Ответ подтверждает снимок отправленных полей. Пользователь уже мог изменить их.
		statusEl.textContent = !msg.ok ? 'Ошибка сохранения'
			: JSON.stringify(collect()) === JSON.stringify(msg.payload) ? 'Сохранено' : 'Есть несохранённые изменения';
	});

	function remember() {
		vscode.postMessage({ type: 'draft', payload: collect() });
		statusEl.textContent = 'Есть несохранённые изменения';
	}

	fillFromDto(window.__SOURCE_DRAFT__ || initial);
	webviewUi.referenceNavigation(vscode, point => () =>
		[...document.querySelectorAll('#defaultRoles [title]')].find(item => item.title === point.value)?.parentElement);
	if (window.__SOURCE_DRAFT__) {
		statusEl.textContent = 'Черновик восстановлен';
	}
	document.addEventListener('input', remember);
	applySupportState();

	if (sourceKind === 'externalErf' || sourceKind === 'externalEpf') {
		const modulesSection = document.getElementById('modulesSection');
		if (modulesSection) {
			modulesSection.classList.add('hidden');
		}
	}
})();
