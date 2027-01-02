import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { chromeScript } from '../../features/editors/webviewChrome';
import { adminSections, toAdminForm } from '../../features/clusters/adminProperties';

type Listener = (event?: unknown) => void;

class StubElement {
	readonly children: StubElement[] = [];
	readonly listeners = new Map<string, Listener[]>();
	readonly style: Record<string, string> = {};
	readonly classList = { toggle: () => undefined };
	value = '';
	textContent = '';
	className = '';
	disabled = false;
	title = '';
	id = '';
	type = '';
	placeholder = '';
	selected = false;
	checked = false;

	constructor(readonly tagName: string) {}

	appendChild(child: StubElement): void {
		this.children.push(child);
	}

	append(child: StubElement): void {
		this.children.push(child);
	}

	querySelector(tag: string): StubElement | undefined {
		return this.children.find((child) => child.tagName === tag);
	}

	setAttribute(): void {}

	removeAttribute(): void {}

	remove(): void {}

	addEventListener(type: string, listener: Listener): void {
		const list = this.listeners.get(type) ?? [];
		list.push(listener);
		this.listeners.set(type, list);
	}

	focus(): void {}

	blur(): void {}
}

interface PostedMessage {
	type: string;
	data?: {
		connections: Array<{ id: string; name: string; agentSetId: string }>;
		sets: Array<{ id: string; password?: string; clearPassword?: boolean }>;
	};
}

interface PageHarness {
	send(message: unknown): void;
	created: StubElement[];
	byId: Map<string, StubElement>;
	posted: PostedMessage[];
}

/** Исполняет страницу кластера с минимальной заглушкой DOM. */
function loadPage(name: 'cluster-connections' | 'cluster-properties'): PageHarness {
	const root = path.resolve(__dirname, '../../..');
	const html = fs.readFileSync(path.join(root, 'resources', 'webview', name + '.html'), 'utf8');
	const scriptStart = html.indexOf('>', html.indexOf('<script nonce=')) + 1;
	const scriptEnd = html.indexOf('</script>', scriptStart);
	const script = html
		.slice(scriptStart, scriptEnd)
		.replace('{{UI_SCRIPT}}', () => fs.readFileSync(path.join(root, 'resources', 'webview', 'shared', 'ui.js'), 'utf8'))
		.replace('{{CHROME_SCRIPT}}', chromeScript(true))
		.replace('{{DEFAULT_RAS_PORT}}', '1545')
		.replace('{{SET_COLORS}}', JSON.stringify({ cluster: '#1', agent: '#2', infobase: '#3' }))
		.replaceAll('{{SAVED_LABEL}}', JSON.stringify('Сохранено'));

	const created: StubElement[] = [];
	const byId = new Map<string, StubElement>();
	const posted: PostedMessage[] = [];
	const windowListeners = new Map<string, Listener[]>();
	const documentStub = {
		getElementById(id: string): StubElement | undefined {
			if (id === 'jsonButton') {
				return undefined;
			}
			if (!byId.has(id)) {
				byId.set(id, new StubElement('div'));
			}
			return byId.get(id);
		},
		createElement(tag: string): StubElement {
			const element = new StubElement(tag);
			created.push(element);
			return element;
		},
		querySelector(): null {
			return null;
		},
		activeElement: undefined,
	};
	const windowStub = {
		addEventListener(type: string, listener: Listener): void {
			const list = windowListeners.get(type) ?? [];
			list.push(listener);
			windowListeners.set(type, list);
		},
	};
	vm.runInNewContext(script, {
		window: windowStub,
		document: documentStub,
		acquireVsCodeApi: () => ({ postMessage: (message: PostedMessage) => posted.push(message) }),
		console,
	});
	return {
		send(message: unknown): void {
			for (const listener of windowListeners.get('message') ?? []) {
				listener({ data: message });
			}
		},
		created,
		byId,
		posted,
	};
}

suite('повторное открытие карточки кластера', () => {
	test('обновление ждёт отмены правок, в том числе ввода в активном поле', () => {
		const page = loadPage('cluster-properties');
		page.send({ type: 'model', values: toAdminForm(), sections: adminSections(false) });
		const input = page.created.find(item => item.tagName === 'input');
		assert.ok(input);
		input.value = 'rac';
		input.listeners.get('input')?.[0]?.();
		page.send({ type: 'reloadIfClean' });
		input.listeners.get('change')?.[0]?.();
		page.send({ type: 'reloadIfClean' });
		assert.strictEqual(page.posted.length, 0);
		page.byId.get('cancelButton')?.listeners.get('click')?.[0]?.();
		page.send({ type: 'reloadIfClean' });
		assert.deepStrictEqual(page.posted.map(message => message.type), ['reload']);
	});

	test('новые учётные данные базы защищены и до первого успешного чтения', () => {
		const page = loadPage('cluster-properties');
		page.send({ type: 'failed', access: { sets: [] } });
		const password = page.created.find(item => item.type === 'password');
		assert.ok(password);
		password.value = 'test';
		password.listeners.get('input')?.[0]?.();
		page.send({ type: 'reloadIfClean' });
		assert.strictEqual(page.posted.length, 0);
		password.value = '';
		password.listeners.get('input')?.[0]?.();
		page.send({ type: 'reloadIfClean' });
		assert.deepStrictEqual(page.posted.map(message => message.type), ['reload']);
	});

	test('после записи администратора без перечитывания правками остаются только новые значения', () => {
		const page = loadPage('cluster-properties');
		page.send({ type: 'model', values: toAdminForm(), sections: adminSections(false) });
		const input = page.created.find(item => item.tagName === 'input');
		assert.ok(input);
		input.value = 'rac';
		input.listeners.get('change')?.[0]?.();
		page.byId.get('saveButton')?.listeners.get('click')?.[0]?.();
		input.value = 'rac2';
		input.listeners.get('change')?.[0]?.();
		page.send({ type: 'saved', acceptSubmitted: true });
		page.send({ type: 'reloadIfClean' });
		assert.deepStrictEqual(page.posted.map(message => message.type), ['save']);
		input.value = 'rac';
		input.listeners.get('change')?.[0]?.();
		page.send({ type: 'reloadIfClean' });
		assert.deepStrictEqual(page.posted.map(message => message.type), ['save', 'reload']);
	});

	test('ответ на повторное чтение не сбрасывает начатый за это время ввод', () => {
		const page = loadPage('cluster-properties');
		const failed = { type: 'failed', access: { sets: [] } };
		page.send(failed);
		page.send({ type: 'reloadIfClean' });
		const user = page.created.find(item => item.tagName === 'input');
		assert.ok(user);
		user.value = 'rac';
		user.listeners.get('input')?.[0]?.();
		page.send(failed);
		page.send({ type: 'reloadIfClean' });
		assert.deepStrictEqual(page.posted.map(message => message.type), ['reload']);
	});
});

suite('форма подключений: пароль набора', () => {
	test('стирание ввода не удаляет пароль, явное удаление можно отменить и повторить', () => {
		const page = loadPage('cluster-connections');
		const set = { id: 'set-a', name: 'Админ', user: 'admin', kind: 'agent', hasPassword: true };
		page.send({ type: 'model', model: { connections: [], sets: [set], selected: { kind: 'set', id: set.id } } });
		const password = page.created.find((item) => item.type === 'password');
		assert.ok(password);
		for (const value of ['x', '']) {
			password.value = value;
			password.listeners.get('input')?.[0]?.();
		}
		const clear = () => {
			const toggle = page.created.filter((item) => item.type === 'checkbox').at(-1);
			assert.ok(toggle);
			toggle.checked = true;
			toggle.listeners.get('change')?.[0]?.();
		};
		assert.strictEqual(page.byId.get('saveButton')?.disabled, true);
		clear();
		assert.strictEqual(page.byId.get('saveButton')?.disabled, false);
		page.byId.get('cancelButton')?.listeners.get('click')?.[0]?.();
		assert.strictEqual(page.byId.get('saveButton')?.disabled, true);
		clear();
		page.byId.get('saveButton')?.listeners.get('click')?.[0]?.();
		const saved = page.posted.find((message) => message.type === 'save')?.data?.sets[0];
		assert.strictEqual(saved?.id, set.id);
		assert.strictEqual(saved?.clearPassword, true);
	});
});

suite('форма подключений: внешние привязки при несохранённых правках', () => {
	test('сохранение формы не снимает привязку, назначенную извне во время правки', () => {
		const page = loadPage('cluster-connections');
		const connection = (id: string, name: string, agentSetId = '') => ({
			id,
			name,
			host: 'srv',
			port: 1545,
			platformVersion: '',
			clusterSetId: '',
			agentSetId,
		});
		const model = (agentSetId: string, selected: { kind: string; id: string }) => ({
			connections: [connection('c1', 'Первый', agentSetId), connection('c2', 'Второй')],
			sets: [{ id: 'set-a', name: 'Админ', user: 'admin', kind: 'agent', hasPassword: true }],
			selected,
		});
		const envelope = (value: unknown) => ({
			type: 'model',
			model: value,
			bindings: [],
			clusterBindings: [],
			serverBindings: [],
			versions: [],
			defaultPort: 1545,
		});

		page.send(envelope(model('', { kind: 'connection', id: 'c2' })));
		const nameInput = page.created.find((item) => item.tagName === 'input' && item.value === 'Второй');
		assert.ok(nameInput, 'поле названия выбранного подключения не построено');
		nameInput.value = 'Второй (правка)';
		nameInput.listeners.get('input')?.[0]?.();

		page.send(envelope(model('set-a', { kind: 'set', id: 'set-a' })));
		page.byId.get('saveButton')?.listeners.get('click')?.[0]?.();

		const saved = [...page.posted].reverse().find((message) => message.type === 'save');
		assert.ok(saved?.data, 'форма не отправила модель на сохранение');
		const byConnection = new Map(saved.data.connections.map((item) => [item.id, item]));
		assert.strictEqual(byConnection.get('c1')?.agentSetId, 'set-a');
		assert.strictEqual(byConnection.get('c2')?.name, 'Второй (правка)');
	});
});
