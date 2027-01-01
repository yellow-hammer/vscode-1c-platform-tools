const vscodeApi = acquireVsCodeApi();
const areas = sheetState.areas;
const rowCount = sheetState.rowCount;
const saved = vscodeApi.getState() || {};

function remember(patch) {
	vscodeApi.setState(Object.assign({}, vscodeApi.getState() || {}, patch));
}

function clear(className) {
	for (const node of document.querySelectorAll('.' + className)) {
		node.classList.remove(className);
	}
}

// На узком экране у областей один список с поиском по началу имени с клавиатуры.
const areaSelect = document.createElement('select');
if (areas.length) {
	areaSelect.className = 'ui-input area-select';
	areaSelect.setAttribute('aria-label', 'Перейти к области');
	areaSelect.appendChild(new Option('Область…', ''));
	for (const [kind, label] of [['rows', 'Строки'], ['columns', 'Колонки'], ['cells', 'Ячейки']]) {
		const group = document.createElement('optgroup');
		group.label = label;
		areas.forEach((area, index) => {
			if ((['rows', 'columns'].includes(area.kind) ? area.kind : 'cells') !== kind) { return; }
			const start = kind === 'columns' ? area.beginColumn : area.beginRow;
			const end = kind === 'columns' ? area.endColumn : area.endRow;
			const range = start >= 0 ? ' (' + (start + 1) + (end > start ? '…' + (end + 1) : '') + ')' : '';
			group.appendChild(new Option(area.name + range, String(index)));
		});
		if (group.children.length) { areaSelect.appendChild(group); }
	}
	areaSelect.addEventListener('change', () => {
		const chip = document.querySelector('[data-area="' + areaSelect.value + '"]');
		if (chip) { chip.click(); }
		else {
			clear('mark');
			for (const item of document.querySelectorAll('.chip.active')) {
				item.classList.remove('active');
				item.setAttribute('aria-pressed', 'false');
			}
			remember({ area: undefined });
		}
	});
	document.querySelector('.main').prepend(areaSelect);
}

function showArea(chip, scroll) {
	areaSelect.value = chip.dataset.area;
	clear('mark');
	for (const item of document.querySelectorAll('.chip')) {
		item.classList.toggle('active', item === chip);
		item.setAttribute('aria-pressed', String(item === chip));
	}
	const area = areas[Number(chip.dataset.area)];
	const beginRow = area.beginRow < 0 ? 0 : area.beginRow;
	const endRow = area.endRow < 0 ? rowCount - 1 : area.endRow;
	const beginColumn = area.beginColumn < 0 ? 0 : area.beginColumn;
	const endColumn = area.endColumn < 0 ? sheetState.columnCount - 1 : area.endColumn;
	if (area.kind !== 'columns') {
		for (let row = beginRow; row <= endRow; row++) {
			document.querySelector('tr[data-row="' + row + '"]')?.classList.add('mark');
		}
	}
	if (area.kind !== 'rows') {
		for (const cell of document.querySelectorAll('td[data-col]')) {
			const column = Number(cell.dataset.col);
			const row = Number(cell.parentElement && cell.parentElement.dataset.row);
			if (column >= beginColumn && column <= endColumn && (area.kind === 'columns' || (row >= beginRow && row <= endRow))) {
				cell.classList.add('mark');
			}
		}
	}
	const target = document.querySelector('tr[data-row="' + beginRow + '"]');
	if (target && scroll) {
		target.scrollIntoView({ block: 'center' });
	}
}

for (const chip of document.querySelectorAll('[data-area]')) {
	chip.addEventListener('click', () => {
		showArea(chip, true);
		remember({ area: chip.dataset.area });
	});
}

const input = document.querySelector('input');
const found = document.querySelector('.found');
let hits = [];
let hit = 0;

function search(next, scroll = true, direction = 1) {
	const query = input.value.trim().toLowerCase();
	remember({ query: input.value });
	clear('hit');
	if (!query) {
		found.textContent = '';
		hits = [];
		return;
	}
	if (!next) {
		hits = [...document.querySelectorAll('tbody td')].filter((cell) => (cell.dataset.fullText ?? cell.textContent).toLowerCase().includes(query));
		hit = 0;
	} else if (hits.length) {
		hit = (hit + direction + hits.length) % hits.length;
	}
	found.textContent = hits.length ? (hit + 1) + ' из ' + hits.length : 'нет';
	const cell = hits[hit];
	if (cell) {
		cell.classList.add('hit');
		if (scroll) {
			cell.scrollIntoView({ block: 'center', inline: 'center' });
		}
	}
}

input.addEventListener('input', () => search(false));
input.addEventListener('keydown', (event) => {
	if (event.key === 'Enter') {
		event.preventDefault();
		search(true, true, event.shiftKey ? -1 : 1);
	}
});

const scroller = document.querySelector('.scroll');
const saveError = document.querySelector('[role="alert"]');
let stale = false;

function cellAt(row, column) {
	return scroller.querySelector('td[data-src-row="' + row + '"][data-src-col="' + column + '"]');
}

function rememberEdits() {
	const edits = [...scroller.querySelectorAll('.cell-edit')].map((editor) => {
		const cell = editor.parentElement;
		return {
			row: Number(cell.dataset.srcRow),
			column: Number(cell.dataset.srcCol),
			original: cell.dataset.text,
			parameter: cell.dataset.parameter === '1',
			text: editor.value,
		};
	});
	remember({ edits, version: sheetState.version });
}

function reloadIfIdle() {
	if (stale && !scroller.querySelector('.cell-edit')) {
		scroller.inert = true;
		vscodeApi.postMessage({ type: 'reload' });
	}
}

function clearError(editor) {
	delete editor.dataset.error;
	editor.removeAttribute('aria-invalid');
	saveError.textContent = scroller.querySelector('.cell-edit[data-error]')?.dataset.error || '';
}

function showOverflow(cell) {
	delete cell.dataset.fullText;
	if (!cell.hasAttribute('data-block') || !cell.textContent) {
		return;
	}
	const context = document.createElement('canvas').getContext('2d');
	const style = getComputedStyle(cell);
	context.font = style.font;
	const width = Math.max(0, cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
	if (cell.textContent.split('\n').some((line) => context.measureText(line).width > width)) {
		cell.dataset.fullText = cell.textContent;
		cell.textContent = '#'.repeat(Math.floor(width / context.measureText('#').width));
	}
}

for (const cell of scroller.querySelectorAll('[data-block]')) {
	showOverflow(cell);
}

function finish(cell, text) {
	cell.dataset.text = text;
	cell.textContent = cell.dataset.parameter && text ? '<' + text + '>' : text;
	showOverflow(cell);
	rememberEdits();
	if (input.value) {
		search(false, false);
	}
	reloadIfIdle();
}

window.addEventListener('message', ({ data }) => {
	if (data.type === 'externalChange') {
		stale = true;
		reloadIfIdle();
		return;
	}
	const cell = cellAt(data.row, data.column);
	const editor = cell?.querySelector('.cell-edit');
	if (!editor) {
		return;
	}
	if (data.type === 'cellSaved') {
		sheetState.version = data.version;
		finish(cell, editor.value);
	} else if (data.type === 'saveFailed') {
		editor.readOnly = false;
		editor.dataset.error = data.error;
		editor.setAttribute('aria-invalid', 'true');
		saveError.textContent = data.error;
	}
});

function openEditor(cell, draft) {
	const parameter = cell.dataset.parameter === '1';
	const original = cell.dataset.text;
	const multiline = !parameter || /[\r\n]/.test(original);
	const editor = document.createElement(multiline ? 'textarea' : 'input');
	editor.className = 'cell-edit';
	editor.setAttribute('aria-label', parameter ? 'Имя параметра' : 'Текст ячейки');
	editor.setAttribute('aria-describedby', 'save-error');
	if (multiline) {
		editor.rows = 1;
		editor.wrap = cell.style.whiteSpace === 'pre-wrap' ? 'soft' : 'off';
	}
	editor.value = draft ?? original;
	cell.textContent = '';
	cell.append(editor);
	if (draft === undefined) {
		editor.focus({ preventScroll: true });
		editor.select();
	}
	const row = Number(cell.dataset.srcRow);
	const column = Number(cell.dataset.srcCol);
	editor.addEventListener('input', () => {
		if (editor.dataset.error) {
			clearError(editor);
		}
		rememberEdits();
	});
	const commit = () => {
		if (editor.readOnly) {
			return;
		}
		editor.readOnly = true;
		clearError(editor);
		const text = editor.value;
		if (text === original.replace(/\r\n?/g, '\n')) {
			finish(cell, original);
			return;
		}
		rememberEdits();
		vscodeApi.postMessage({ type: 'setText', row, column, text, parameter });
	};
	editor.addEventListener('keydown', (keyEvent) => {
		if (keyEvent.isComposing || editor.readOnly) {
			return;
		}
		if (keyEvent.key === 'Enter' && (!keyEvent.shiftKey || !multiline)) {
			keyEvent.preventDefault();
			commit();
		}
		if (keyEvent.key === 'Escape') {
			keyEvent.preventDefault();
			editor.readOnly = true;
			clearError(editor);
			finish(cell, original);
		}
	});
	editor.addEventListener('blur', () => {
		if (!editor.dataset.error) {
			commit();
		}
	});
}

let current = scroller.querySelector('td[data-col]');
if (current) {
	current.tabIndex = 0;
}

function selectCell(cell, notify = true) {
	if (current) {
		current.classList.remove('selected');
		current.tabIndex = -1;
	}
	current = cell;
	cell.tabIndex = 0;
	cell.classList.add('selected');
	const row = Number(cell.parentElement.dataset.row);
	const column = Number(cell.dataset.col);
	if (notify) {
		remember({ row, column });
		vscodeApi.postMessage({ type: 'select', row, column });
	}
}

scroller.addEventListener('click', (event) => {
	const cell = event.target.closest('td[data-col]');
	if (cell && !cell.querySelector('.cell-edit')) {
		selectCell(cell);
		cell.focus({ preventScroll: true });
	}
});
scroller.addEventListener('dblclick', (event) => {
	const cell = event.target.closest('td[data-edit]');
	if (cell && !cell.querySelector('.cell-edit')) {
		openEditor(cell);
	}
});
scroller.addEventListener('keydown', (event) => {
	if (event.target !== current) {
		return;
	}
	if (event.key === 'Enter' && current.dataset.edit) {
		event.preventDefault();
		openEditor(current);
		return;
	}
	let row = Number(current.parentElement.dataset.row);
	let column = Number(current.dataset.col);
	switch (event.key) {
		case 'ArrowRight': column += current.colSpan; break;
		case 'ArrowLeft': column--; break;
		case 'ArrowDown': row += current.rowSpan; break;
		case 'ArrowUp': row--; break;
		default: return;
	}
	const next = visibleCell(row, column);
	if (next) {
		event.preventDefault();
		selectCell(next);
		next.focus();
	}
});

let scrollPending = false;
scroller.addEventListener('scroll', () => {
	if (scrollPending) {
		return;
	}
	scrollPending = true;
	requestAnimationFrame(() => {
		scrollPending = false;
		remember({ top: scroller.scrollTop, left: scroller.scrollLeft });
	});
});

function visibleCell(row, column) {
	const line = scroller.querySelector('tr[data-row="' + row + '"]');
	if (!line || column < 0) {
		return;
	}
	const direct = line.querySelector('td[data-col="' + column + '"]');
	if (direct) {
		return direct;
	}
	// При движении вверх и влево можно попасть внутрь объединения.
	for (const cell of line.parentElement.querySelectorAll('td[colspan]')) {
		const firstRow = Number(cell.parentElement.dataset.row);
		const firstColumn = Number(cell.dataset.col);
		if (firstRow <= row && row < firstRow + cell.rowSpan && firstColumn <= column && column < firstColumn + cell.colSpan) {
			return cell;
		}
	}
}

if (saved.row !== undefined) {
	const cell = visibleCell(saved.row, saved.column);
	if (cell) {
		selectCell(cell, false);
	}
}
const savedChip = saved.area === undefined ? null : document.querySelector('[data-area="' + saved.area + '"]');
if (savedChip) {
	showArea(savedChip, false);
}
if (saved.query) {
	input.value = saved.query;
	search(false, false);
}
scroller.scrollTop = saved.top || 0;
scroller.scrollLeft = saved.left || 0;

if (saved.version === sheetState.version && saved.edits) {
	for (const { row, column, original, text, parameter } of saved.edits) {
		const cell = cellAt(row, column);
		if (cell && cell.dataset.text === original && original !== text && parameter === (cell.dataset.parameter === '1')) {
			openEditor(cell, text);
		}
	}
	scroller.querySelector('.cell-edit')?.focus({ preventScroll: true });
}
