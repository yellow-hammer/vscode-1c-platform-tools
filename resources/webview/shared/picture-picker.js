/** Миниатюры приходят из metadataPicture в виде данных файла, без внешнего адреса. */
window.setPicturePreview = function (image, source) {
	if (typeof source !== 'string') { return false; }
	const match = /^data:image\/(png|jpeg|gif|svg\+xml|x-icon);base64,([A-Za-z0-9+/]+={0,2})$/.exec(source);
	if (!match) { return false; }
	image.src = 'data:image/' + match[1] + ';base64,' + match[2];
	return true;
};

/** Общая галерея карточки и палитры. До выбора черновик остаётся у вызывающей панели. */
window.installPicturePicker = function (vscode) {
	let picker;
	window.addEventListener('message', ({ data }) => {
		if (data?.type === 'openPictures') {
			picker?.close();
			picker = open(data);
		} else if (picker && data?.request === picker.request) {
			if (data.type === 'commonPictures') { picker.loaded(data); }
			if (data.type === 'pictureThumbnail') { picker.thumbnail(data); }
			if (data.type === 'closePictures') { picker.close(); }
		}
	});

	function open({ request, current, variants, loading, allowName }) {
		const dialog = document.createElement('dialog');
		dialog.className = 'picture-picker';
		dialog.setAttribute('aria-label', 'Выбор картинки');
		dialog.innerHTML = '<div class="picture-sources"></div>' +
			'<div class="ui-find"><input type="text" class="ui-input" aria-label="Поиск картинки" placeholder="Поиск картинки" autofocus></div>' +
			'<div class="picture-grid" role="group" aria-label="Картинки"></div>' +
			'<div class="picture-detail" role="status"></div><div class="picture-actions"></div>';
		const [sources, find, grid, detail, actions] = dialog.children;
		const search = find.querySelector('input');
		const common = new Map();
		let failure;
		let variant = variants.includes(current?.variant) ? current.variant : variants[0];
		let tiles = [];
		let cursor = 0;
		const standard = Object.entries(window.commandPictures.labels).map(([name, label]) => ({ name, label }))
			.sort((a, b) => a.label.localeCompare(b.label, 'ru'));
		const previews = new Map();
		const visible = new Set();
		const pending = new Set();
		const observer = new IntersectionObserver(entries => {
			for (const { target, isIntersecting } of entries) {
				if (isIntersecting && target.isConnected) { visible.add(target); }
				else { visible.delete(target); }
			}
			loadVisible();
		}, { root: grid });

		function loadVisible() {
			if (!dialog.open || variant !== 'common') { return; }
			for (const tile of visible) {
				if (pending.size >= 6) { break; }
				const name = tile.dataset.name;
				if (previews.has(name) || pending.has(name)) { continue; }
				pending.add(name);
				vscode.postMessage({ type: 'pictureThumbnail', request, name });
			}
		}

		function button(parent, text, click) {
			const control = document.createElement('button');
			control.type = 'button';
			control.textContent = text;
			control.addEventListener('click', click);
			parent.append(control);
			return control;
		}

		function close() {
			observer.disconnect();
			dialog.close();
			dialog.remove();
			if (picker?.request === request) { picker = undefined; }
		}

		function finish(choice) {
			close();
			vscode.postMessage({ type: 'pictureChoice', request, choice });
		}

		function choose(reference) { finish({ variant, reference }); }

		function paint(tile, src) {
			if (src) {
				const image = document.createElement('img');
				image.alt = '';
				image.onerror = () => paint(tile, undefined);
				// У горизонтальной ленты в ячейке показываем начало. Ссылка сохраняется целиком.
				image.onload = () => { if (image.naturalWidth >= image.naturalHeight * 3) { image.classList.add('picture-strip'); } };
				if (window.setPicturePreview(image, src)) {
					tile.replaceChildren(image);
					return;
				}
			}
			tile.textContent = tile.dataset.name.slice(0, 2);
			tile.title = tile.dataset.name + ' · Миниатюра недоступна';
		}

		function describe(tile) {
			detail.textContent = tile.title;
			detail.title = tile.title;
		}

		function move(index, focus) {
			if (!tiles.length) { return; }
			tiles[cursor].tabIndex = -1;
			cursor = Math.max(0, Math.min(tiles.length - 1, index));
			const tile = tiles[cursor];
			tile.tabIndex = 0;
			if (focus) { tile.focus({ preventScroll: true }); }
			tile.scrollIntoView({ block: 'nearest' });
			describe(tile);
		}

		function render() {
			visible.clear();
			observer.disconnect();
			grid.replaceChildren();
			tiles = [];
			cursor = 0;
			const text = search.value.trim();
			const words = text.toLowerCase().split(/\s+/);
			const list = variant === 'common' ? [...common.values()] : standard;
			const selected = current?.variant === variant ? current.reference : undefined;
			const matching = list.filter(({ name, label }) => words.every(word => (label + ' ' + name).toLowerCase().includes(word)));
			for (const { name, label } of matching) {
				const tile = button(grid, '', () => choose(name));
				tile.dataset.name = name;
				tile.title = label === name ? name : label + ' · ' + name;
				tile.setAttribute('aria-label', tile.title);
				tile.setAttribute('aria-pressed', String(selected === name));
				if (name === selected) { cursor = tiles.length; }
				tile.tabIndex = -1;
				if (variant === 'standard') { tile.append(window.commandPictures.picture(name)); }
				else if (previews.has(name)) { paint(tile, previews.get(name)); }
				else { observer.observe(tile); }
				tiles.push(tile);
			}
			for (const tab of sources.querySelectorAll('button')) { tab.setAttribute('aria-pressed', String(tab.dataset.variant === variant)); }
			if (tiles.length) {
				const exact = matching.findIndex(item => item.name.toLowerCase() === text.toLowerCase());
				move(exact >= 0 ? exact : cursor, false);
			}
			else {
				const message = variant === 'common' && loading ? 'Загрузка…' : variant === 'common' && failure ? failure
					: text ? 'Картинок не найдено' : 'Нет общих картинок';
				grid.textContent = message;
				detail.textContent = '';
			}
			manual.hidden = !allowName || (variant === 'standard' && !/^[a-z]/i.test(text)) || !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(text) ||
				list.some(item => item.name.toLowerCase() === text.toLowerCase());
			manual.title = 'Использовать имя «' + text + '»';
		}

		for (const kind of variants) {
			if (variants.length === 1) {
				sources.textContent = kind === 'common' ? 'Общие картинки' : 'Стандартные картинки';
				break;
			}
			const tab = button(sources, kind === 'common' ? 'Общие' : 'Стандартные', () => {
				variant = kind;
				render();
				search.focus();
			});
			tab.dataset.variant = kind;
		}
		const manual = button(actions, 'По имени', () => choose(search.value.trim()));
		button(actions, 'Без картинки', () => finish({ variant: '', reference: '' })).disabled = !current?.reference;
		button(actions, 'Отмена', () => finish());
		for (const action of actions.children) { action.className = 'ui-button'; }
		search.addEventListener('input', render);
		search.addEventListener('keydown', event => {
			if (event.isComposing || !tiles.length) { return; }
			if (event.key === 'ArrowDown') { event.preventDefault(); move(cursor, true); }
			if (event.key === 'Enter') { event.preventDefault(); tiles[cursor].click(); }
		});
		grid.addEventListener('pointerover', event => {
			const tile = event.target.closest('button');
			if (tile) { describe(tile); }
		});
		grid.addEventListener('pointerleave', () => { if (tiles.length) { describe(tiles[cursor]); } });
		grid.addEventListener('keydown', event => {
			const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
			const next = { ArrowLeft: cursor - 1, ArrowRight: cursor + 1, ArrowUp: cursor - columns,
				ArrowDown: cursor + columns, Home: 0, End: tiles.length - 1 };
			if (Object.hasOwn(next, event.key)) {
				event.preventDefault();
				if (event.key === 'ArrowUp' && cursor < columns) { search.focus(); }
				else { move(next[event.key], true); }
			}
		});
		dialog.addEventListener('cancel', event => { event.preventDefault(); finish(); });
		document.body.append(dialog);
		dialog.showModal();
		render();
		return {
			request, close,
			loaded({ names, error }) {
				loading = false;
				failure = error;
				for (const name of names ?? []) { common.set(name, { name, label: name }); }
				if (variant === 'common') { render(); }
			},
			thumbnail({ name, src }) {
				pending.delete(name);
				previews.set(name, src);
				if (variant === 'common') {
					const tile = tiles.find(tile => tile.dataset.name === name);
					if (tile) { paint(tile, src); }
					loadVisible();
				}
			},
		};
	}
};
