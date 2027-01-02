/**
 * Общий каркас редакторов служебных файлов (пайплайны, хуки).
 *
 * Один источник оформления и поведения: колонка со списком сущностей слева,
 * панель действий сверху, панель сохранения снизу. Редакторы отличаются только
 * содержимым центра, поэтому подписи кнопок, кнопка удаления в строке списка и
 * работа с несохранёнными правками у них одинаковые.
 */

/** Подписи действий: одни и те же во всех редакторах */
export const CHROME_LABELS = {
	add: '＋',
	remove: 'Удалить',
	json: 'JSON',
	save: 'Сохранить',
	cancel: 'Отменить',
	dirty: 'Есть несохранённые изменения',
	saved: 'Сохранено',
} as const;

/**
 * Общий CSS редакторов: переменные, кнопки, список, панели.
 *
 * @returns Текст стилей для вставки в тег style
 */
export function chromeStyles(): string {
	return /* css */ `
	.ui-root {
		--line: var(--ui-line);
		--ui-input-border: var(--ui-control-line);
		--ui-select-border: var(--ui-control-line);
		--ok: var(--ui-success);
		--fail: var(--ui-error);
		margin: 0;
		padding: 0;
		overflow: hidden;
	}
	.chrome { display: flex; flex-direction: column; height: 100vh; }
	.chrome-body { flex: 1; min-height: 0; display: grid; }
	.chrome-body > * { min-width: 0; min-height: 0; }
	.side { overflow: auto; padding: var(--ui-space-5); display: flex; flex-direction: column; gap: var(--ui-space-1); }
	.side.left { border-right: 1px solid var(--line); }
	.side.right { border-left: 1px solid var(--line); }

	.chrome h2 { color: var(--ui-bright); font-size: 1em; font-weight: 600; overflow-wrap: anywhere;
		margin: var(--ui-space-6) 0 var(--ui-space-3); display: flex; align-items: center; gap: var(--ui-space-3); }
	.chrome h2:first-child { margin-top: 0; }
	.chrome h2 button { margin-left: auto; }
	.chrome textarea { font-family: var(--ui-code-font); min-height: 52px; resize: vertical; }
	.chrome :is(button.round, button.icon, button.remove) {
		min-width: var(--ui-row-height); min-height: var(--ui-row-height); padding: 2px;
		flex-shrink: 0; line-height: 1; display: inline-grid; place-items: center;
	}
	.chrome button.round { font-size: 1.15em; background: transparent; color: inherit; }
	.chrome button.round:hover:not(:disabled) { background: var(--ui-hover-bg); }
	.chrome :is(button.round, button.remove, button.icon) { border-color: var(--ui-contrast-border); }
	.chrome .toolbar button:not(.primary), .save-bar button:not(.primary) {
		background: transparent; color: var(--ui-fg); border-color: var(--ui-line);
	}
	.chrome .toolbar button:not(.primary, :disabled):hover, .save-bar button:not(.primary, :disabled):hover {
		background: var(--ui-hover-bg);
	}
	.chrome :is(button.icon, button.remove) { background: transparent; color: inherit; }
	.chrome :is(button.icon, button.remove):hover { background: var(--ui-hover-bg); }
	.chrome :is(button.danger, button.remove):hover:not(:disabled) { color: var(--ui-error); }

	.list-item { display: flex; align-items: center; padding: 0 4px; gap: var(--ui-space-2);
		border: 1px solid transparent; border-radius: var(--ui-radius-md); }
	.list-item:hover { background: var(--ui-hover-bg); }
	.list-item.active { background: var(--ui-selection-bg); color: var(--ui-selection-fg);
		border-color: var(--vscode-contrastActiveBorder, transparent); }
	.list-item .choose { flex: 1; min-width: 0; display: flex; align-items: center; text-align: left;
		gap: var(--ui-space-4); padding: var(--ui-space-2); color: inherit; background: transparent; border: 0; }
	.list-item .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; background: currentColor; }
	.list-item .ui-symbol { width: var(--ui-icon-size); height: var(--ui-icon-size); color: inherit; }
	.list-item .text { min-width: 0; overflow-wrap: anywhere; }
	.list-item .sub { display: block; font-size: 0.92em; color: var(--ui-muted); margin-top: 2px; }
	.list-item.active .sub { color: inherit; }

	.save-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: flex-end;
		padding: 8px 12px; border-top: 1px solid var(--line); background: var(--ui-head); }
	.save-bar.hidden { display: none; }
	.save-bar .status { margin-right: auto; font-size: 0.92em; color: var(--ui-muted); overflow-wrap: anywhere; }
	.save-bar .status.error { color: var(--fail); padding: 0; }
	.save-bar .status.ok { color: var(--ui-fg); }

	.field { margin-bottom: var(--ui-space-4); }
	.main > h2:not(:first-child) { border-top: 1px solid var(--line); padding-top: var(--ui-space-5); }
	.field label { display: block; margin-bottom: var(--ui-space-2); overflow-wrap: anywhere; }
	.check { display: flex; gap: 6px; align-items: center; cursor: pointer; margin-bottom: 6px; }
	.empty { color: var(--ui-muted); padding: 8px 0; }
	.error { color: var(--fail); padding: 8px 0; }
	.hint { color: var(--ui-muted); font-size: 0.92em; margin-top: 8px; }
	@media (max-width: 660px) {
		.chrome-body:has(> .side.left + .main) {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto minmax(0, 1fr);
		}
		.side.left:has(+ .main) { max-height: 28vh; border-right: 0; border-bottom: 1px solid var(--line); }
	}

`;
}

/**
 * Общий JS редакторов: поля, список, панель сохранения.
 *
 * Скрипт ожидает от страницы функции `renderAll()` и переменные `draft`,
 * `baseline`: что именно редактируется, знает конкретный редактор.
 *
 * @param includeBaseline - Передать исходные данные для проверки конфликтов при сохранении
 * @returns Текст скрипта для вставки в тег script
 */
export function chromeScript(includeBaseline = false): string {
	return /* js */ `
const vscodeApi = acquireVsCodeApi();
let saveStatus = '';
let saveStatusKind = '';
/** В поле набирают текст: значение ещё не ушло в модель */
let pendingEdit = false;
let saving = false;
let submitted;
const validation = { problem: () => '' };

let documentVersion;
let fileChanged = false;

function post(message) {
	if (message.type === 'save' && documentVersion !== undefined) {
		message.version = documentVersion;
	}
	vscodeApi.postMessage(message);
}

/** Правки живут в форме, пока их не сохранили: файл меняется только по кнопке */
function isDirty() { return Boolean(validation.problem()) || JSON.stringify(draft) !== JSON.stringify(baseline); }

function commit() {
	pendingEdit = false;
	saveStatus = '';
	saveStatusKind = '';
	renderAll();
}

function save(overwrite = false) {
	if ((fileChanged && !overwrite) || saving || validation.problem()) { return; }
	// Значение поля попадает в модель по потере фокуса: перед записью применяем набранное
	if (pendingEdit && document.activeElement && document.activeElement.blur) {
		document.activeElement.blur();
	}
	pendingEdit = false;
	saving = true;
	submitted = JSON.parse(JSON.stringify(draft));
	renderSaveBar();
	post({ type: 'save', data: draft${includeBaseline ? ', baseline' : ''} });
}

function cancelChanges() {
	pendingEdit = false;
	draft = JSON.parse(JSON.stringify(baseline));
	saveStatus = '';
	saveStatusKind = '';
	renderAll();
}

function renderSaveBar() {
	const bar = document.getElementById('saveBar');
	const status = document.getElementById('saveStatus');
	const saveButton = document.getElementById('saveButton');
	const cancelButton = document.getElementById('cancelButton');
	const problem = validation.problem();
	const dirty = isDirty() || pendingEdit;
	if (!dirty) { fileChanged = false; }
	saveButton.textContent = fileChanged ? 'Перезаписать файл' : ${JSON.stringify(CHROME_LABELS.save)};
	cancelButton.textContent = fileChanged ? 'Загрузить из файла' : ${JSON.stringify(CHROME_LABELS.cancel)};
	bar.setAttribute('aria-busy', String(saving));
	bar.classList.toggle('hidden', !saving && !dirty && saveStatus === '');
	const statusText = dirty && saveStatusKind === 'ok' ? '' : saveStatus;
	const changes = dirty ? ${JSON.stringify(CHROME_LABELS.dirty)} : '';
	status.textContent = saving ? 'Сохранение…' : problem || (fileChanged ? 'Файл изменился' : statusText || changes);
	status.className = 'status' + (problem ? ' error' : saveStatusKind ? ' ' + saveStatusKind : '');
	saveButton.disabled = saving || !dirty || Boolean(problem);
	cancelButton.disabled = saving || !dirty;
}

function listItem(options) {
	const item = document.createElement('div');
	item.className = 'list-item' + (options.active ? ' active' : '');
	const choose = document.createElement('button');
	choose.className = 'choose';
	choose.setAttribute('aria-pressed', String(options.active));
	const marker = options.icon ? options.icon.cloneNode(true) : document.createElement('span');
	if (!options.icon) {
		marker.className = 'dot';
		if (options.color) { marker.style.background = options.color; }
	}
	const text = document.createElement('span');
	text.className = 'text';
	const name = document.createElement('span');
	name.textContent = options.title;
	text.appendChild(name);
	if (options.subtitle) {
		const sub = document.createElement('span');
		sub.className = 'sub';
		sub.textContent = options.subtitle;
		text.appendChild(sub);
	}
	choose.append(marker, text);
	choose.addEventListener('click', () => {
		const host = item.parentElement;
		options.onSelect();
		host.querySelector('.choose[aria-pressed=true]')?.focus();
	});
	item.appendChild(choose);
	if (options.onRemove) {
		const remove = document.createElement('button');
		remove.className = 'remove';
		webviewUi.removeButton(remove, ${JSON.stringify(CHROME_LABELS.remove)} + ' ' + options.title);
		remove.addEventListener('click', () => webviewUi.confirmRemoval(options.title, options.onRemove));
		item.appendChild(remove);
	}
	return item;
}

function field(labelText, value, onChange, kind) {
	const wrap = document.createElement('div');
	wrap.className = 'field';
	const label = document.createElement('label');
	label.textContent = labelText;
	const input = document.createElement(kind === 'textarea' ? 'textarea' : 'input');
	if (kind !== 'textarea') { input.type = kind === 'number' ? 'number' : 'text'; }
	input.value = value === undefined || value === null ? '' : value;
	// По ходу набора показываем панель сохранения, но форму не перерисовываем:
	// иначе поле теряло бы фокус на каждом символе. Значение уходит в модель,
	// когда поле теряет фокус или когда нажали «Сохранить»
	input.addEventListener('input', () => {
		pendingEdit = true;
		renderSaveBar();
	});
	input.addEventListener('change', () => {
		pendingEdit = false;
		onChange(input.value);
	});
	webviewUi.labelFor(label, input);
	wrap.appendChild(label);
	wrap.appendChild(input);
	return wrap;
}

/**
 * Поле с «живым» вводом: значение уходит в модель на каждый ввод, без blur.
 *
 * Перерисовка формы по change — то есть по потере фокуса — пересоздаёт DOM:
 * Tab не доходит до следующего поля, а клик из отредактированного поля
 * приходит по уничтоженному элементу и теряется. Поэтому onChange зовётся на
 * каждый ввод, а перерисовывать в ответ можно только части формы без фокуса.
 */
function liveField(labelText, value, onChange, kind) {
	const wrap = document.createElement('div');
	wrap.className = 'field';
	const label = document.createElement('label');
	label.textContent = labelText;
	const input = document.createElement(kind === 'textarea' ? 'textarea' : 'input');
	if (kind !== 'textarea') {
		input.type = kind === 'number' ? 'number' : (kind === 'password' ? 'password' : 'text');
	}
	input.value = value === undefined || value === null ? '' : value;
	input.addEventListener('input', () => onChange(input.value));
	webviewUi.labelFor(label, input);
	wrap.appendChild(label);
	wrap.appendChild(input);
	return wrap;
}

function checkbox(labelText, checked, onChange) {
	const label = document.createElement('label');
	label.className = 'check';
	const box = document.createElement('input');
	box.type = 'checkbox';
	box.checked = checked;
	box.addEventListener('change', () => onChange(box.checked));
	label.appendChild(box);
	label.append(labelText);
	return label;
}

function hint(text) {
	const element = document.createElement('div');
	element.className = 'hint';
	element.textContent = text;
	return element;
}

function empty(text) {
	const element = document.createElement('div');
	element.className = 'empty';
	element.textContent = text;
	return element;
}

window.addEventListener('message', (event) => {
	const data = event.data;
	if (data?.type === 'model' && data.version !== undefined) {
		if (documentVersion !== undefined && documentVersion !== data.version && !fileChanged && (isDirty() || pendingEdit)) {
			fileChanged = true;
			post({ type: 'conflict' });
		}
		documentVersion = data.version;
	}
	if (data?.type === 'saved') {
		documentVersion = data.version;
		fileChanged = false;
	}
	if (data?.type === 'saved' || data?.type === 'saveFailed') {
		saving = false;
		renderSaveBar();
	}
	// Ctrl+S приходит командой из расширения: внутри webview его перехватывает VS Code
	if (data?.type === 'saveRequested' && (isDirty() || pendingEdit)) {
		save();
	}
});

window.addEventListener('error', (event) => {
	post({ type: 'error', message: event.message + ' (' + event.lineno + ':' + event.colno + ')' });
});

document.getElementById('saveButton').addEventListener('click', () => save(true));
document.getElementById('cancelButton').addEventListener('click', cancelChanges);
// Кнопка JSON есть только у редакторов служебных файлов: форме без файла её открывать нечем
document.getElementById('jsonButton')?.addEventListener('click', () => post({ type: 'openJson' }));
window.addEventListener('keydown', (event) => {
	if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
		event.preventDefault();
		if (isDirty() || pendingEdit) { save(); }
	}
});
`;
}

/**
 * Разметка панели сохранения: одинаковая во всех редакторах.
 *
 * @returns HTML нижней панели
 */
export function saveBarHtml(): string {
	return /* html */ `<div class="save-bar hidden" id="saveBar">
	<span class="status" id="saveStatus" role="status"></span>
	<button id="cancelButton">${CHROME_LABELS.cancel}</button>
	<button class="primary" id="saveButton">${CHROME_LABELS.save}</button>
</div>`;
}
