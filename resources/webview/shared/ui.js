/* Помощники подключаются в конкретной панели, обработчики действуют внутри компонента. */
const webviewUi = (() => {
	let serial = 0;

	function labelFor(label, control, description) {
		control.id ||= 'ui-field-' + ++serial;
		label.htmlFor = control.id;
		if (description) {
			description.id ||= control.id + '-hint';
			control.setAttribute('aria-describedby', description.id);
		}
	}

	function activateByKey(element) {
		element.tabIndex = 0;
		element.addEventListener('keydown', (event) => {
			if (event.target === element && (event.key === 'Enter' || event.key === ' ')) {
				event.preventDefault();
				element.click();
			}
		});
	}

	function tabs(container, active) {
		container.setAttribute('role', 'tablist');
		const buttons = [...container.children].filter((button) => button.matches('button:not([disabled],[hidden])'));
		for (const button of buttons) {
			button.setAttribute('role', 'tab');
			button.setAttribute('aria-selected', String(button === active));
			button.tabIndex = button === active ? 0 : -1;
		}
		container.onkeydown = (event) => {
			const index = buttons.indexOf(event.target);
			if (index < 0) { return; }
			const target = {
				ArrowRight: (index + 1) % buttons.length,
				ArrowLeft: (index + buttons.length - 1) % buttons.length,
				Home: 0,
				End: buttons.length - 1,
			}[event.key];
			if (target === undefined) { return; }
			event.preventDefault();
			const next = buttons[target];
			next.click();
			// В форме вкладка выходит из «Ещё», а в СКД и карточке кнопки создаются заново.
			const current = next.isConnected ? next : container.querySelector('[aria-selected=true]');
			current?.focus();
		};
	}

	/* Читаем размеры один раз до скрытия кнопок. Изменение ширины не пересоздаёт
	   содержимое вкладки и не трогает незавершённый ввод. */
	function overflowTabs(strip, active, pinned) {
		const row = strip.querySelector('.ui-tabs');
		const more = strip.querySelector('select');
		// Восстанавливаем порядок для стрелок, включая вкладки из меню «Ещё».
		const buttons = [...row.querySelectorAll('button:not(:disabled), button[role="tab"]:disabled')];
		for (const button of buttons) {
			button.hidden = false;
			button.title = button.textContent;
		}
		tabs(row, active);
		const layout = () => {
			row.setAttribute('data-measuring', '');
			for (const button of buttons) { button.hidden = false; }
			more.hidden = false;
			const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
			const widths = buttons.map((button) => Math.max(button.offsetWidth, button.scrollWidth + 2) + gap);
			row.removeAttribute('data-measuring');
			const limit = strip.clientWidth + gap;
			// Если всё помещается, ширину меню резервировать не нужно.
			let used = widths.reduce((sum, width) => sum + width, 0);
			if (used <= limit) {
				more.hidden = true;
				return;
			}
			const available = limit - more.offsetWidth - (parseFloat(getComputedStyle(strip).columnGap) || 0);
			for (let i = buttons.length - 1; i >= 0 && used > available; i--) {
				if (buttons[i] === active || buttons[i] === pinned) { continue; }
				buttons[i].hidden = true;
				used -= widths[i];
			}
			more.replaceChildren(new Option('Ещё', ''));
			more.options[0].hidden = true;
			buttons.forEach((button, index) => {
				if (button.hidden) {
					const option = new Option(button.textContent, String(index));
					option.disabled = button.disabled;
					more.add(option);
				}
			});
			more.hidden = more.options.length === 1;
		};
		more.onchange = () => {
			if (more.value === '') { return; }
			buttons[Number(more.value)].click();
			row.querySelector('[aria-selected=true]')?.focus();
		};
		tabObservers.get(strip)?.disconnect();
		const observer = new ResizeObserver(layout);
		tabObservers.set(strip, observer);
		observer.observe(strip);
		layout();
	}

	// В форме две независимо изменяемые панели.
	const tabObservers = new WeakMap();

	const removeIcon = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">' +
		'<path stroke="currentColor" fill="none" d="M2 4h12M6 4V2h4v2M4 4l.6 10h6.8L12 4M7 6v6M9 6v6"/></svg>';

	function removeButton(button, label, title = 'Удалить') {
		button.title = title;
		button.setAttribute('aria-label', label);
		button.innerHTML = removeIcon;
	}

	function confirmRemoval(name, onRemove) {
		confirmAction('Удалить «' + name + '»?', 'Удалить', onRemove);
	}

	function confirmAction(prompt, action, onAccept) {
		const dialog = document.createElement('dialog');
		dialog.className = 'ui-confirm ui-controls';
		const question = document.createElement('p');
		question.id = 'ui-question-' + ++serial;
		question.textContent = prompt;
		dialog.setAttribute('aria-labelledby', question.id);
		const cancel = document.createElement('button');
		cancel.textContent = 'Отмена';
		cancel.autofocus = true;
		cancel.onclick = () => dialog.close();
		const remove = document.createElement('button');
		remove.textContent = action;
		remove.className = 'primary';
		remove.onclick = () => dialog.close('remove');
		dialog.append(question, cancel, remove);
		dialog.onclose = () => {
			dialog.remove();
			if (dialog.returnValue === 'remove') { onAccept(); }
		};
		document.body.appendChild(dialog);
		dialog.showModal();
	}

	// Причина и следующий шаг приходят одной строкой. Оба остаются доступны для копирования.
	function supportNotice(host, reason, badge) {
		host.hidden = !reason;
		if (badge) { badge.hidden = host.hidden; }
		host.replaceChildren();
		if (!reason) { return; }
		const split = reason.indexOf('. ');
		const lead = document.createElement('strong');
		lead.textContent = split < 0 ? reason : reason.slice(0, split + 1);
		host.append(lead);
		if (split >= 0) { host.append(reason.slice(split + 1)); }
	}

	/** Переход из поиска ссылок. Часть редакторов загружает состав вкладки асинхронно. */
	function referenceNavigation(api, locate) {
		let observer;
		let timeout;
		window.addEventListener('message', ({ data }) => {
			if (data?.type !== 'revealReference' || !data.point) { return; }
			observer?.disconnect();
			clearTimeout(timeout);
			document.querySelector('.ui-reference-target')?.classList.remove('ui-reference-target');
			const find = locate(data.point);
			if (typeof find !== 'function') { return; }
			function reveal() {
				const element = find();
				if (!element) { return false; }
				observer?.disconnect();
				clearTimeout(timeout);
				for (let parent = element.parentElement; parent; parent = parent.parentElement) {
					if (parent.tagName === 'DETAILS') { parent.open = true; }
				}
				element.classList.add('ui-reference-target');
				element.scrollIntoView({ block: 'center', inline: 'nearest' });
				if (element.tabIndex < 0) { element.tabIndex = -1; }
				element.focus({ preventScroll: true });
				return true;
			}
			if (!reveal()) {
				observer = new MutationObserver(reveal);
				observer.observe(document.body, { childList: true, subtree: true });
				timeout = setTimeout(() => observer.disconnect(), 8000);
			}
		});
		api?.postMessage({ type: 'referenceReady' });
	}

	return { referenceNavigation, labelFor, activateByKey, tabs, overflowTabs, removeIcon, removeButton, confirmRemoval, confirmAction, supportNotice };
})();
