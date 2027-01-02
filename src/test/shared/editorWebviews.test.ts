import * as assert from 'node:assert';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { chromeScript } from '../../features/editors/webviewChrome';

const EXTENSION_ROOT = path.resolve(__dirname, '../../..');
const WEBVIEW = path.join('resources', 'webview');

/** Редакторы служебных файлов: правят файл, поэтому у них есть кнопка JSON. */
const FILE_EDITORS = [
	{
		name: 'пайплайны',
		file: path.join('src', 'features', 'pipelines', 'pipelineEditorProvider.ts'),
		page: path.join(WEBVIEW, 'pipeline-editor.html'),
	},
	{
		name: 'хуки',
		file: path.join('src', 'features', 'hooks', 'hooksEditorProvider.ts'),
		page: path.join(WEBVIEW, 'hooks-editor.html'),
	},
];

/**
 * Все формы на общем каркасе.
 *
 * Форма подключений к кластерам файла под собой не имеет — список живёт в
 * состоянии расширения, поэтому кнопки JSON у неё нет, а остальное оформление
 * и поведение общие.
 */
const EDITORS = [
	...FILE_EDITORS,
	{
		name: 'подключения к кластерам',
		file: path.join('src', 'features', 'clusters', 'connectionsEditor.ts'),
		page: path.join(WEBVIEW, 'cluster-connections.html'),
	},
];

/**
 * Редактор профиля запуска пишет правки в файл сразу, точечно через jsonc:
 * так в файле остаются комментарии пользователя. Панели сохранения у него нет,
 * поэтому общими с остальными редакторами проверяются оформление и подписи.
 */
const PROFILE_EDITOR = path.join('src', 'features', 'profileEditor', 'profileEditorProvider.ts');

const CHROME = path.join('src', 'features', 'editors', 'webviewChrome.ts');

/** Исходник модуля. */
function source(relPath: string): string {
	return fs.readFileSync(path.join(EXTENSION_ROOT, relPath), 'utf8');
}

/** Разметка и скрипт формы из ресурса webview. */
function parts(relPath: string): { html: string; script: string } {
	const text = source(relPath);
	const scriptStart = text.indexOf('<script nonce=');
	const scriptBody = text.slice(text.indexOf('>', scriptStart) + 1, text.indexOf('</script>', scriptStart));
	return { html: text.slice(text.indexOf('<body'), scriptStart), script: scriptBody };
}

/** Имена, которые определяет общий каркас. */
function chromeFunctions(): Set<string> {
	return new Set([...source(CHROME).matchAll(/function (\w+)\(/g)].map((match) => match[1]));
}

/** Идентификаторы элементов из разметки каркаса. */
function chromeIds(): Set<string> {
	return new Set([...source(CHROME).matchAll(/id="([\w-]+)"/g)].map((match) => match[1]));
}

/** Слова, которые выглядят как вызов функции, но ей не являются. */
const NOT_FUNCTIONS = new Set([
	'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'function',
	'JSON', 'Math', 'Number', 'String', 'Object', 'Array', 'Map', 'Set',
	'parseInt', 'parseFloat', 'isNaN', 'document', 'window', 'acquireVsCodeApi',
	'setTimeout', 'requestAnimationFrame',
	// части css-значений в строках стиля
	'scale', 'translate', 'url', 'var',
]);

suite('общие вкладки WebView', () => {
	test('стрелки продолжают переключать вкладки после перерисовки кнопок', () => {
		const tabs = new Function(source(path.join(WEBVIEW, 'shared', 'ui.js')) + '\nreturn webviewUi.tabs;')();
		let focused = 0;
		let selected = 0;
		const strip = {
			children: [] as ReturnType<typeof button>[],
			querySelector: () => strip.children[selected],
			onkeydown: (_event: unknown) => {},
			setAttribute() {},
		};
		function button(index: number) {
			return {
				isConnected: true,
				matches: () => true,
				setAttribute() {},
				focus() { if (this.isConnected) { focused = index; } },
				click() {
					selected = index;
					render();
				},
			};
		}
		function render() {
			// Как в СКД, при обновлении счётчиков заменяются и сами кнопки.
			for (const item of strip.children) { item.isConnected = false; }
			strip.children = [0, 1, 2].map(button);
			tabs(strip, strip.children[selected]);
		}
		render();
		for (const [key, expected] of [['ArrowRight', 1], ['ArrowRight', 2], ['ArrowLeft', 1]] as const) {
			strip.onkeydown({ key, target: strip.children[focused], preventDefault() {} });
			assert.strictEqual(selected, expected);
			assert.strictEqual(focused, selected);
		}
	});
});

suite('редакторы служебных файлов: общий каркас', () => {
	function createForm() {
		const messages: unknown[] = [];
		const events = new EventTarget();
		const save = new EventTarget();
		const cancel = new EventTarget();
		const controls = {
			saveButton: save, cancelButton: cancel, saveStatus: {},
			saveBar: { setAttribute() {}, classList: { toggle() {} } },
		};
		const document = {
			getElementById: (id: keyof typeof controls) => controls[id],
			activeElement: { blur: () => { draft.name = 'после ввода'; } },
		};
		const draft = { name: 'до ввода' };
		const run = new Function('acquireVsCodeApi', 'document', 'window', 'draft', `
			const baseline = { ...draft };
			function renderAll() { renderSaveBar(); }
			${chromeScript()}
			pendingEdit = true;
		`);
		run(() => ({ postMessage: (message: unknown) => messages.push(structuredClone(message)) }), document, events, draft);
		const receive = (type: string, version?: number) => events.dispatchEvent(new MessageEvent('message', { data: { type, version } }));
		return { messages, save, cancel, receive };
	}

	test('обновление файла блокирует Ctrl+S до явного выбора версии', () => {
		const { messages, save, receive } = createForm();
		receive('model', 1);
		receive('model', 1);
		assert.deepStrictEqual(messages, []);
		receive('model', 2);
		receive('model', 3);
		receive('saveRequested');
		assert.deepStrictEqual(messages, [{ type: 'conflict' }]);
		save.dispatchEvent(new Event('click'));
		assert.deepStrictEqual(messages[1], { type: 'save', version: 3, data: { name: 'после ввода' } });
		receive('saved', 4);
		receive('model', 4);
		assert.strictEqual(messages.length, 2);
	});

	test('запись учитывает активное поле, ждёт ответа и допускает повтор после отказа', () => {
		const { messages, save, cancel, receive } = createForm();
		save.dispatchEvent(new Event('click'));
		receive('saveRequested');
		assert.deepStrictEqual(messages, [{ type: 'save', data: { name: 'после ввода' } }]);
		receive('saveFailed');
		receive('saveRequested');
		assert.strictEqual(messages.length, 2);
		assert.deepStrictEqual(messages[1], messages[0]);
		receive('saveFailed');
		cancel.dispatchEvent(new Event('click'));
		receive('saveRequested');
		assert.strictEqual(messages.length, 2);
	});

	test('форма не обращается к элементам, которых нет в разметке', () => {
		const ids = chromeIds();
		for (const editor of EDITORS) {
			const { html, script } = parts(editor.page);
			const declared = new Set([...html.matchAll(/id="([\w-]+)"/g)].map((match) => match[1]));
			const used = [...script.matchAll(/getElementById\('([\w-]+)'\)/g)].map((match) => match[1]);
			const missing = used.filter((id) => !declared.has(id) && !ids.has(id));
			assert.deepStrictEqual(missing, [], `${editor.name}: нет элементов ${missing.join(', ')}`);
		}
	});

	test('форма не вызывает функций, которых нет ни в ней, ни в каркасе', () => {
		const shared = chromeFunctions();
		for (const editor of EDITORS) {
			const { script } = parts(editor.page);
			const defined = new Set([...script.matchAll(/function (\w+)\(/g)].map((match) => match[1]));
			const called = new Set([...script.matchAll(/(?<![\w.$])(\w+)\(/g)].map((match) => match[1]));
			const missing = [...called].filter(
				(name) =>
					name[0] === name[0].toLowerCase() &&
					name.length > 2 &&
					!defined.has(name) &&
					!shared.has(name) &&
					!NOT_FUNCTIONS.has(name)
			);
			assert.deepStrictEqual(missing, [], `${editor.name}: не определены ${missing.join(', ')}`);
		}
	});

	test('формы собраны на общем каркасе', () => {
		for (const editor of EDITORS) {
			const text = source(editor.file);
			for (const marker of ['chromeStyles()', 'chromeScript()', 'saveBarHtml()']) {
				assert.ok(text.includes(marker), `${editor.name}: не использует ${marker}`);
			}
		}
	});

	test('редактор профиля запуска оформлен тем же каркасом', () => {
		const text = source(PROFILE_EDITOR);
		assert.ok(text.includes('chromeStyles()'), 'редактор профиля не использует общий CSS');
		assert.ok(text.includes('CHROME_LABELS.json'), 'подпись JSON задана мимо каркаса');
	});

	test('панель сохранения одна на всех и подписи берутся из каркаса', () => {
		const chrome = source(CHROME);
		assert.ok(chrome.includes("id=\"saveButton\""), 'в каркасе нет кнопки сохранения');
		assert.ok(chrome.includes("id=\"cancelButton\""), 'в каркасе нет кнопки отмены');
		for (const editor of EDITORS) {
			const { html } = parts(editor.page);
			assert.ok(
				!/>\s*(Сохранить|Отменить)\s*</.test(html),
				`${editor.name}: подписи сохранения заданы мимо каркаса`
			);
		}
		for (const editor of FILE_EDITORS) {
			const { html } = parts(editor.page);
			assert.ok(html.includes('{{JSON_LABEL}}'), `${editor.name}: подпись JSON задана мимо каркаса`);
		}
	});

	test('удаление сущности живёт в списке, а не в панели действий', () => {
		for (const editor of EDITORS) {
			const { html } = parts(editor.page);
			assert.ok(
				!html.includes('{{REMOVE_LABEL}}'),
				`${editor.name}: кнопка удаления вернулась в панель действий`
			);
		}
		assert.ok(source(CHROME).includes('options.onRemove'), 'в списке недоступно удаление');
	});
});
