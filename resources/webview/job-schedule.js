(() => {
	'use strict';
	const vscode = acquireVsCodeApi();
	const byId = (id) => document.getElementById(id);
	const form = byId('schedule');
	const fields = form.querySelector('fieldset');
	const initial = JSON.parse(byId('initial').textContent);
	const emptyDate = '0001-01-01';
	let original = initial.schedule;
	let draft;
	let fieldId = 0;
	let busy = false;
	let stale = false;

	function changes() {
		return Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
			JSON.stringify(value) !== JSON.stringify(original[key])));
	}

	const jump = byId('scheduleGroup');
	jump.onchange = () => {
		if (!jump.value) { return; }
		const group = byId(jump.value).closest('section');
		jump.value = '';
		group.scrollIntoView({ block: 'start' });
		const target = group.querySelector('input:enabled, button:enabled') || group.querySelector('h2');
		if (target.tagName === 'H2') { target.tabIndex = -1; }
		target.focus({ preventScroll: true });
	};

	function update(error = '') {
		const dates = [draft.beginDate, draft.endDate].map((date) => date && date !== emptyDate ? date : '');
		const summary = [];
		if (dates[0]) { summary.push('с ' + dates[0]); }
		if (dates[1]) { summary.push('по ' + dates[1]); }
		if (draft.daysRepeatPeriod) { summary.push('период ' + draft.daysRepeatPeriod + ' дн.'); }
		summary.push('интервалов ' + draft.dailySchedules.length);
		byId('summary').textContent = summary.join(' · ');
		jump.querySelector('[value="intervals"]').hidden = Boolean(initial.reason) && !draft.dailySchedules.length;
		const dirty = Object.keys(changes()).length > 0;
		fields.disabled = busy || Boolean(initial.reason);
		byId('external').classList.toggle('hidden', !stale);
		byId('reload').disabled = busy;
		byId('saveBar').classList.toggle('hidden', !dirty && !error && !busy);
		byId('save').disabled = busy || stale || Boolean(initial.reason) || !dirty;
		byId('reset').disabled = busy;
		byId('status').textContent = error || (busy ? 'Сохранение…' : 'Есть несохранённые изменения');
		byId('status').classList.toggle('save-status-error', Boolean(error));
	}

	function field(group, data, key, label, type = 'number', limit) {
		const row = byId('field').content.firstElementChild.cloneNode(true);
		const input = row.querySelector('input');
		input.id = 'field' + fieldId++;
		const caption = row.querySelector('label');
		caption.htmlFor = input.id;
		caption.textContent = label;
		input.name = key;
		input.type = type;
		input.required = type !== 'date';
		if (type === 'date') {
			input.max = '9999-12-31';
		} else if (type === 'number') {
			input.min = '0';
		} else if (type === 'time') {
			input.step = '1';
		}
		const start = data[key];
		input.value = limit ? Math.abs(start) : start === emptyDate ? '' : start;
		// Знак дня в расписании задаёт отсчёт от начала или от конца месяца.
		let direction;
		if (limit) {
			input.max = limit;
			direction = document.createElement('select');
			direction.className = 'edit-input';
			direction.setAttribute('aria-label', label + ', отсчёт');
			direction.add(new Option('С начала', '1'));
			direction.add(new Option('С конца', '-1'));
			direction.value = start < 0 ? '-1' : '1';
			row.classList.add('ordinal');
			row.append(direction);
		}
		input.addEventListener('invalid', () => input.setAttribute('aria-invalid', 'true'));
		row.addEventListener('input', () => {
			if (input.validity.valid) { input.removeAttribute('aria-invalid'); }
			const value = input.value;
			if (type === 'number') {
				data[key] = input.valueAsNumber * (direction ? Number(direction.value) : 1);
			} else if (type === 'date') {
				data[key] = value || emptyDate;
			} else {
				data[key] = value.length === 5 ? value + ':00' : value;
			}
			row.classList.toggle('edit-row-changed', data[key] !== start);
			update();
		});
		group.append(row);
	}

	function choices(key, labels) {
		const group = byId(key);
		group.replaceChildren();
		labels.forEach((text, index) => {
			const label = document.createElement('label');
			const box = document.createElement('input');
			box.type = 'checkbox';
			box.checked = draft[key].includes(index + 1);
			box.addEventListener('change', () => {
				draft[key] = Array.from(group.querySelectorAll('input'), (item, i) => item.checked ? i + 1 : 0).filter(Boolean);
				update();
			});
			label.append(box, text);
			group.append(label);
		});
	}

	function daily(group, data) {
		field(group, data, 'beginTime', 'Время начала', 'time');
		field(group, data, 'endTime', 'Время окончания', 'time');
		field(group, data, 'repeatPeriodInDay', 'Повторять каждые, сек.');
		field(group, data, 'repeatPause', 'Повторять с паузой, сек.');
		field(group, data, 'completionTime', 'Завершать после', 'time');
		field(group, data, 'completionInterval', 'Завершать через, сек.');
	}

	function interval(data) {
		const group = document.createElement('div');
		group.className = 'edit-fields';
		daily(group, data);
		if (!initial.reason) {
			const remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'ghost-btn';
			webviewUi.removeButton(remove, 'Удалить интервал');
			remove.onclick = () => webviewUi.confirmRemoval('Интервал ' + (draft.dailySchedules.indexOf(data) + 1), () => {
				draft.dailySchedules.splice(draft.dailySchedules.indexOf(data), 1);
				group.remove();
				update();
				byId('add').focus();
			});
			group.append(remove);
		}
		byId('intervals').append(group);
		return group;
	}

	function render(values = original) {
		draft = structuredClone(values);
		byId('name').textContent = initial.name;
		webviewUi.supportNotice(byId('warnings'), initial.reason, byId('locked'));
		for (const id of ['general', 'daily', 'weekly', 'monthly', 'intervals']) {
			byId(id).replaceChildren();
		}
		field(byId('general'), draft, 'beginDate', 'Дата начала', 'date');
		field(byId('general'), draft, 'endDate', 'Дата окончания', 'date');
		field(byId('general'), draft, 'daysRepeatPeriod', 'Повторять через, дн.');
		daily(byId('daily'), draft);
		choices('weekDays', ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']);
		field(byId('weekly'), draft, 'weeksPeriod', 'Повторять через, нед.');
		choices('months', ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']);
		field(byId('monthly'), draft, 'dayInMonth', 'День месяца', 'number', 31);
		field(byId('monthly'), draft, 'weekDayInMonth', 'День недели в месяце', 'number', 5);
		byId('add').hidden = Boolean(initial.reason);
		form.querySelector('.details').hidden = Boolean(initial.reason) && !draft.dailySchedules.length;
		draft.dailySchedules.forEach(interval);
		update();
	}

	byId('add').onclick = () => {
		const item = {
			beginTime: '00:00:00', endTime: '00:00:00', completionTime: '00:00:00',
			repeatPeriodInDay: 0, repeatPause: 0, completionInterval: 0,
		};
		draft.dailySchedules.push(item);
		interval(item).querySelector('input').focus();
		update();
	};
	function send(type, edits) {
		busy = true;
		update();
		vscode.postMessage({ type, changes: edits });
	}
	form.onsubmit = (event) => {
		event.preventDefault();
		if (!byId('save').disabled && !initial.reason) {
			send('save', changes());
		}
	};
	byId('reload').onclick = () => send('reload');
	byId('reset').onclick = () => stale ? send('reload') : render();
	window.addEventListener('message', ({ data }) => {
		switch (data.type) {
			case 'saveRequested':
				form.requestSubmit();
				break;
			case 'supportChanged':
				initial.reason = data.reason;
				render(draft);
				break;
			case 'externalChange':
				stale = true;
				if (Object.keys(changes()).length) {
					update();
				} else {
					send('reload');
				}
				break;
			case 'renamed':
				initial.name = byId('name').textContent = data.name;
				break;
			case 'loaded':
				initial.reason = data.reason;
				original = data.schedule;
				stale = busy = false;
				render();
				break;
			case 'saved':
				original = draft;
				busy = false;
				render();
				break;
			case 'failed':
				busy = false;
				update(data.error);
				break;
		}
	});
	render();
})();
