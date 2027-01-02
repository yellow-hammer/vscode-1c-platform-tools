import * as assert from 'node:assert';
import { CREDENTIAL_SETS_STATE_KEY } from '../../features/clusters/constants';
import {
	ClusterCredentialStore,
	normalizeStoredBinding,
	normalizeStoredClusterBinding,
	normalizeStoredConnectionBinding,
	normalizeStoredSet,
	validateCredentialSetInput,
	type CredentialSet,
} from '../../features/clusters/credentials';
import { missingCredentialsMessage } from '../../features/clusters/credentialsNotify';
import { ConnectionStore } from '../../features/clusters/connectionStore';
import { ClusterConnectionsEditor, passwordChange, toConnectionDraft, toCredentialSetDraft } from '../../features/clusters/connectionsEditor';

/** Набор для проверок с заполненными полями. */
function set(overrides: Partial<CredentialSet> = {}): CredentialSet {
	return {
		id: 'set-1',
		name: 'Тест',
		user: 'Админ',
		kind: 'cluster',
		...overrides,
	};
}

suite('наборы учётных данных: разбор', () => {
	test('пустое поле оставляет пароль, убрать его можно только явным выбором', () => {
		const draft = toCredentialSetDraft(set(), true);
		assert.strictEqual(passwordChange(draft), undefined);
		assert.strictEqual(passwordChange({ ...draft, password: '' }), undefined);
		assert.strictEqual(passwordChange({ ...draft, password: ' new ' }), ' new ');
		assert.strictEqual(passwordChange({ ...draft, clearPassword: true }), '');
		assert.strictEqual(passwordChange({ ...draft, password: 'new', clearPassword: true }), '');
	});

	test('без названия или пользователя запись бесполезна', () => {
		assert.strictEqual(normalizeStoredSet({ user: 'admin' }, 0), undefined);
		assert.strictEqual(normalizeStoredSet({ name: 'Боевой' }, 0), undefined);
	});

	test('идентификатор подставляется, запись без роли отбрасывается', () => {
		assert.deepStrictEqual(
			normalizeStoredSet({ name: 'Тест', user: 'Админ', kind: 'infobase' }, 0),
			{ id: 'set-1', name: 'Тест', user: 'Админ', kind: 'infobase' }
		);
		assert.strictEqual(normalizeStoredSet({ name: 'Тест', user: 'Админ' }, 1), undefined);
	});

	test('привязка подключения без роли или набора отбрасывается', () => {
		assert.strictEqual(
			normalizeStoredConnectionBinding({ connectionId: 'c1', setId: 's1' }),
			undefined
		);
		assert.strictEqual(
			normalizeStoredConnectionBinding({ connectionId: 'c1', role: 'cluster' }),
			undefined
		);
		assert.deepStrictEqual(
			normalizeStoredConnectionBinding({ connectionId: 'c1', role: 'cluster', setId: 's1' }),
			{ connectionId: 'c1', role: 'cluster', setId: 's1' }
		);
	});

	test('привязка кластера без кластера или набора отбрасывается', () => {
		assert.strictEqual(
			normalizeStoredClusterBinding({ connectionId: 'c1', setId: 's1' }),
			undefined
		);
		assert.ok(
			normalizeStoredClusterBinding({
				connectionId: 'c1',
				clusterId: 'cl',
				setId: 's1',
				connectionName: 'Локальный',
				clusterName: 'Кластер',
			})
		);
	});

	test('привязка без базы или набора отбрасывается', () => {
		assert.strictEqual(normalizeStoredBinding({ connectionId: 'c1', setId: 's1' }), undefined);
		assert.ok(
			normalizeStoredBinding({
				connectionId: 'c1',
				clusterId: 'cl',
				infobaseId: 'ib',
				setId: 's1',
				connectionName: 'Локальный',
				infobaseName: 'ib',
			})
		);
	});

	test('без названия и пользователя сохранять нечего', () => {
		assert.deepStrictEqual(validateCredentialSetInput({ name: '   ', user: '' }), [
			'не задано название',
			'не задано имя пользователя',
		]);
		assert.deepStrictEqual(validateCredentialSetInput({ name: 'Тест', user: 'Тест' }), []);
	});
});

suite('наборы учётных данных: форма', () => {
	test('сохранённый набор разворачивается в поля формы', () => {
		const draft = toCredentialSetDraft(set({ kind: 'infobase' }), true);

		assert.strictEqual(draft.kind, 'infobase');
		assert.strictEqual(draft.hasPassword, true);
	});
});

suite('наборы учётных данных: уведомления', () => {
	test('текст называет базу, когда она известна', () => {
		assert.strictEqual(
			missingCredentialsMessage({ kind: 'infobaseMissing', infobaseName: 'ib' }),
			'Нет учётных данных для базы «ib»'
		);
		assert.strictEqual(
			missingCredentialsMessage({ kind: 'clusterMissing' }),
			'Нет учётных данных администратора кластера'
		);
	});
});

/** Память вместо глобального состояния VS Code. */
class FakeMemento {
	private data = new Map<string, unknown>();

	get<T>(key: string, fallback: T): T {
		return (this.data.get(key) as T) ?? fallback;
	}

	keys(): readonly string[] {
		return [...this.data.keys()];
	}

	update(key: string, value: unknown): Thenable<void> {
		this.data.set(key, JSON.parse(JSON.stringify(value)) as unknown);
		return Promise.resolve();
	}
}

/** Защищённое хранилище в памяти. */
class FakeSecrets {
	private data = new Map<string, string>();

	get(key: string): Thenable<string | undefined> {
		return Promise.resolve(this.data.get(key));
	}

	store(key: string, value: string): Thenable<void> {
		this.data.set(key, value);
		return Promise.resolve();
	}

	delete(key: string): Thenable<void> {
		this.data.delete(key);
		return Promise.resolve();
	}
}

function storeOn(state = new FakeMemento(), secrets = new FakeSecrets()): ClusterCredentialStore {
	return new ClusterCredentialStore(
		state as unknown as ConstructorParameters<typeof ClusterCredentialStore>[0],
		secrets as unknown as ConstructorParameters<typeof ClusterCredentialStore>[1]
	);
}

suite('наборы учётных данных: хранилище', () => {
	test('после синхронизации новый набор не получает локальный пароль удалённого', async () => {
		const state = new FakeMemento();
		const a = storeOn(state);
		const b = storeOn(state);
		const first = await a.add(set(), 'old');
		await b.remove(first.id);
		const next = await b.add(set({ user: 'Другой' }), 'other');
		assert.notStrictEqual(first.id, next.id);
		assert.strictEqual(await a.password(next.id), undefined);
		assert.deepStrictEqual(a.list(), [next]);
	});

	test('форма не удаляет добавленное другим окном и не затирает изменённую запись', async () => {
		const state = new FakeMemento();
		const connections = () => new ConnectionStore(state as unknown as ConstructorParameters<typeof ConnectionStore>[0]);
		const editor = new ClusterConnectionsEditor(
			connections(), storeOn(state),
			{} as ConstructorParameters<typeof ClusterConnectionsEditor>[2],
			{ refresh: () => undefined } as unknown as ConstructorParameters<typeof ClusterConnectionsEditor>[3],
			{} as ConstructorParameters<typeof ClusterConnectionsEditor>[4]
		);
		const save = (editor as unknown as { save(model: unknown, baseline: unknown): Promise<void> }).save.bind(editor);
		const original = await connections().add({ name: 'Первая', host: 'one', port: 1545 });
		const form = { connections: [toConnectionDraft(original)], sets: [], selected: { kind: '', id: '' } };
		await connections().add({ name: 'Вторая', host: 'two', port: 1545 });
		await storeOn(state).add(set(), '');
		await save({ ...form, sets: [toCredentialSetDraft(set({ id: 'new-1', name: 'Новый' }), false)] }, form);
		assert.deepStrictEqual(connections().list().map(item => item.host), ['one', 'two']);
		assert.deepStrictEqual(storeOn(state).list().map(item => item.name), ['Тест', 'Новый']);

		await connections().update(original.id, { ...original, host: 'changed' });
		await save({ ...form, connections: [] }, form);
		assert.strictEqual(connections().get(original.id)?.host, 'changed');
	});

	test('обновление сохраняет, заменяет и явно убирает пароль без потери привязки', async () => {
		const state = new FakeMemento();
		const secrets = new FakeSecrets();
		const store = storeOn(state, secrets);
		const input = set();
		const { id } = await store.add(input, 'old');
		await store.bindConnectionRole('c1', 'cluster', id);

		await store.update(id, input);
		assert.strictEqual(await store.password(id), 'old');
		await store.update(id, input, 'new');
		assert.strictEqual(await store.password(id), 'new');
		await store.update(id, input, '');

		const restored = storeOn(state, secrets);
		assert.strictEqual(await restored.password(id), undefined);
		assert.deepStrictEqual(await restored.resolveRole('cluster', 'c1'), { user: input.user, password: '' });
	});

	test('пароли не попадают в глобальное состояние', async () => {
		const state = new FakeMemento();
		const store = storeOn(state);
		await store.add({ name: 'Тест', user: 'Тест', kind: 'infobase' }, '123');

		const raw = JSON.stringify(state.get(CREDENTIAL_SETS_STATE_KEY, []));
		assert.ok(!raw.includes('123'));
		assert.ok(!raw.toLowerCase().includes('password'));
	});

	test('пароль переживает перезапуск, в списке его нет', async () => {
		const state = new FakeMemento();
		const secrets = new FakeSecrets();
		const store = storeOn(state, secrets);
		const added = await store.add({ name: 'Тест', user: 'Тест', kind: 'infobase' }, '123');

		const restored = storeOn(state, secrets);
		assert.strictEqual(await restored.password(added.id), '123');
		assert.strictEqual(restored.get(added.id)?.user, 'Тест');
		assert.strictEqual(restored.get(added.id)?.kind, 'infobase');
	});

	test('база получает данные только по явной привязке', async () => {
		const store = storeOn();
		const special = await store.add({ name: 'Особый', user: 'spec', kind: 'infobase' }, 'bbb');
		await store.bindInfobase({
			connectionId: 'c1',
			clusterId: 'cl',
			infobaseId: 'ib',
			setId: special.id,
			connectionName: 'Локальный',
			infobaseName: 'ib',
		});

		const bound = await store.resolveInfobase('c1', 'ib');

		assert.strictEqual(bound?.user, 'spec');
		assert.strictEqual(bound?.password, 'bbb');
		assert.strictEqual(await store.resolveInfobase('c1', 'other'), undefined);
		assert.strictEqual(store.boundSetName('c1', 'ib'), 'Особый');
	});

	test('подключение получает данные только по своей привязке', async () => {
		const store = storeOn();
		const added = await store.add({ name: 'Кластер', user: 'adm', kind: 'cluster' }, 'aaa');
		await store.bindConnectionRole('c1', 'cluster', added.id);

		assert.strictEqual((await store.resolveRole('cluster', 'c1'))?.user, 'adm');
		assert.strictEqual(await store.resolveRole('cluster', 'c2'), undefined);
		assert.ok(store.hasRoleFor('cluster', 'c1'));
		assert.ok(!store.hasRoleFor('cluster', 'c2'));
	});

	test('привязка к кластеру точнее привязки к подключению', async () => {
		const store = storeOn();
		const conn = await store.add({ name: 'Для сервера', user: 'conn', kind: 'cluster' }, '2');
		const exact = await store.add({ name: 'Для кластера', user: 'exact', kind: 'cluster' }, '3');
		await store.bindConnectionRole('c1', 'cluster', conn.id);
		await store.bindCluster({
			connectionId: 'c1',
			clusterId: 'cl-1',
			setId: exact.id,
			connectionName: 'А',
			clusterName: 'Кластер',
		});

		assert.strictEqual((await store.resolveClusterAdmin('c1', 'cl-1'))?.user, 'exact');
		assert.strictEqual((await store.resolveClusterAdmin('c1', 'cl-2'))?.user, 'conn');
		assert.strictEqual(await store.resolveClusterAdmin('c2', 'cl-1'), undefined);

		await store.unbindCluster('c1', 'cl-1');
		assert.strictEqual((await store.resolveClusterAdmin('c1', 'cl-1'))?.user, 'conn');
	});

	test('пустой выбор снимает привязку подключения, удаление набора — тоже', async () => {
		const store = storeOn();
		const added = await store.add({ name: 'Тест', user: 'Тест', kind: 'agent' }, '1');
		await store.bindConnectionRole('c1', 'agent', added.id);
		assert.strictEqual(store.boundConnectionSet('c1', 'agent')?.id, added.id);

		await store.bindConnectionRole('c1', 'agent', '');
		assert.strictEqual(store.boundConnectionSet('c1', 'agent'), undefined);

		await store.bindConnectionRole('c1', 'agent', added.id);
		await store.remove(added.id);
		assert.strictEqual(store.boundConnectionSet('c1', 'agent'), undefined);
	});

	test('удаление набора снимает привязки и пароль', async () => {
		const secrets = new FakeSecrets();
		const store = storeOn(new FakeMemento(), secrets);
		const added = await store.add({ name: 'Тест', user: 'Тест', kind: 'cluster' }, '123');
		await store.bindInfobase({
			connectionId: 'c1',
			clusterId: 'cl',
			infobaseId: 'ib',
			setId: added.id,
			connectionName: 'Локальный',
			infobaseName: 'ib',
		});
		await store.bindCluster({
			connectionId: 'c1',
			clusterId: 'cl',
			setId: added.id,
			connectionName: 'Локальный',
			clusterName: 'Кластер',
		});

		await store.remove(added.id);

		assert.strictEqual(store.list().length, 0);
		assert.strictEqual(store.listBindings().length, 0);
		assert.strictEqual(store.listClusterBindings().length, 0);
		assert.strictEqual(await store.password(added.id), undefined);
	});

	test('удаление подключения снимает только его привязки', async () => {
		const store = storeOn();
		const added = await store.add({ name: 'Тест', user: 'Тест', kind: 'infobase' }, '1');
		await store.bindInfobase({
			connectionId: 'c1',
			clusterId: 'cl',
			infobaseId: 'ib1',
			setId: added.id,
			connectionName: 'А',
			infobaseName: 'ib1',
		});
		await store.bindInfobase({
			connectionId: 'c2',
			clusterId: 'cl',
			infobaseId: 'ib2',
			setId: added.id,
			connectionName: 'Б',
			infobaseName: 'ib2',
		});
		await store.bindConnectionRole('c1', 'cluster', added.id);
		await store.bindCluster({
			connectionId: 'c1',
			clusterId: 'cl',
			setId: added.id,
			connectionName: 'А',
			clusterName: 'Кластер',
		});

		await store.forgetConnection('c1');

		assert.strictEqual(store.listBindings().length, 1);
		assert.strictEqual(store.listBindings()[0].connectionId, 'c2');
		assert.strictEqual(store.boundConnectionSet('c1', 'cluster'), undefined);
		assert.strictEqual(store.listClusterBindings().length, 0);
	});
});

suite('наборы учётных данных: отбор по роли', () => {
	test('список с ролью отдаёт только её наборы', async () => {
		const store = storeOn();
		await store.add({ name: 'Кластер', user: 'Админ', kind: 'cluster' }, '1');
		await store.add({ name: 'База', user: 'Админ', kind: 'infobase' }, '2');

		assert.deepStrictEqual(store.list('infobase').map((set) => set.name), ['База']);
		assert.strictEqual(store.list().length, 2);
	});
});
