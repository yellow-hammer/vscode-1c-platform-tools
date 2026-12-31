function editCell(row, text) {
	const cell = document.querySelector('td[data-src-row="' + row + '"][data-src-col="1"]');
	cell.click();
	if (row === 8) {
		for (const key of ['ArrowRight', 'ArrowLeft']) {
			document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		}
	}
	cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
	const editor = cell.querySelector('textarea');
	editor.value = text;
	editor.dispatchEvent(new Event('input'));
	return editor;
}

function enter(editor) {
	editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
}

function leaveCell(editor, target) {
	const background = !document.hasFocus();
	if (target) {
		target.focus();
	} else {
		editor.blur();
	}
	if (document.activeElement === editor) {
		throw new Error('Фокус остался в ячейке');
	}
	// В фоновом окне Chromium меняет activeElement без события blur.
	if (background) {
		editor.dispatchEvent(new FocusEvent('blur', { relatedTarget: target ?? null }));
	}
}

window.addEventListener('error', (event) => vscodeApi.postMessage({ type: 'error', error: event.message }));
enter(editCell(8, 'Поставщик'));
const second = editCell(22, 'Получатель');
const searchField = document.querySelector('input[type="search"]');
window.addEventListener('message', ({ data }) => {
	if (data.type === 'cellSaved') {
		if (document.activeElement !== second || second.value !== 'Получатель') {
			throw new Error('После записи первой ячейки потерян ввод во второй');
		}
		second.value += '\nтовара';
		leaveCell(second, searchField);
	} else if (data.type === 'saveFailed') {
		if (document.activeElement !== searchField) {
			throw new Error('Отказ в записи прервал ввод в поиске');
		}
		if (second.readOnly || second.value !== 'Получатель\nтовара') {
			throw new Error('После отказа черновик недоступен для правки');
		}
		second.focus();
		second.value += ':';
		second.dispatchEvent(new Event('input'));
		leaveCell(second);
	}
});
