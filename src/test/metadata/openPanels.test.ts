import * as assert from 'node:assert';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { revealReference, revealOpenPanel, trackOpenContentPanel, trackOpenPanel } from '../../features/editors/openPanels';
import { openDcsEditorPanel } from '../../features/metadata/dcsEditorPanel';
import { openFormListPanel } from '../../features/metadata/formListEditor';
import { createMdSparrowMutationRunner } from '../../features/metadata/mdSparrowMutationQueue';
import { notifyMetadataFileMoved } from '../../features/metadata/metadataFileChanges';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

/** Вкладка-заглушка: реестру нужны только reveal и onDidDispose. */
function fakePanel(): { panel: vscode.WebviewPanel; revealed: () => number; dispose: () => void } {
	let revealCount = 0;
	let onDispose: (() => void) | undefined;
	const panel = {
		viewColumn: vscode.ViewColumn.One,
		dispose: () => onDispose?.(),
		reveal: () => {
			revealCount += 1;
		},
		onDidDispose: (listener: () => void) => {
			onDispose = listener;
			return { dispose: () => undefined };
		},
	} as unknown as vscode.WebviewPanel;
	return { panel, revealed: () => revealCount, dispose: () => onDispose?.() };
}

suite('реестр открытых вкладок', () => {
	test('первый переход ждёт страницу, повторный доставляется в ту же вкладку', async () => {
		const messages: unknown[] = [];
		const incoming = new vscode.EventEmitter<unknown>();
		const { panel, dispose } = fakePanel();
		Object.assign(panel, { webview: {
			onDidReceiveMessage: incoming.event,
			postMessage: (message: unknown) => messages.push(message),
		} });
		const file = 'C:/ws/src/cf/Subsystems/Продажи.xml';
		try {
			trackOpenPanel('objectProperties', file, panel);
			revealReference('objectProperties', file, { key: 'contentRefs' });
			assert.deepStrictEqual(messages, []);
			incoming.fire({ type: 'referenceReady' });
			await Promise.resolve();
			revealReference('objectProperties', file, { key: 'owners' });
			assert.deepStrictEqual(messages, [
				{ type: 'revealReference', point: { key: 'contentRefs' } },
				{ type: 'revealReference', point: { key: 'owners' } },
			]);
		} finally {
			dispose();
			incoming.dispose();
		}
	});

	test('второе открытие того же объекта показывает уже открытую вкладку', () => {
		const path = 'C:/ws/src/cf/Catalogs/Справочник1.xml';
		assert.strictEqual(revealOpenPanel('objectProperties', path), false);

		const first = fakePanel();
		trackOpenPanel('objectProperties', path, first.panel);

		assert.strictEqual(revealOpenPanel('objectProperties', path), true);
		assert.strictEqual(first.revealed(), 1);
	});

	test('у разных объектов вкладки разные', () => {
		const one = 'C:/ws/src/cf/Catalogs/Справочник2.xml';
		const two = 'C:/ws/src/cf/Catalogs/Справочник3.xml';
		const panel = fakePanel();
		trackOpenPanel('objectProperties', one, panel.panel);

		assert.strictEqual(revealOpenPanel('objectProperties', two), false);
		assert.strictEqual(panel.revealed(), 0);
	});

	test('у одного файла свойства и форма — разные вкладки', () => {
		const path = 'C:/ws/src/cf/CommonForms/Настройки.xml';
		const properties = fakePanel();
		trackOpenPanel('objectProperties', path, properties.panel);

		assert.strictEqual(revealOpenPanel('form', path), false);
		assert.strictEqual(properties.revealed(), 0);
	});

	test('путь сравнивается без учёта регистра: Windows отдаёт разный регистр диска', () => {
		const path = 'C:/ws/src/cf/Catalogs/Справочник4.xml';
		trackOpenPanel('objectProperties', path, fakePanel().panel);
		assert.strictEqual(revealOpenPanel('objectProperties', 'c:/WS/src/cf/Catalogs/Справочник4.xml'), true);
	});

	test('закрытая вкладка снимается с учёта', () => {
		const path = 'C:/ws/src/cf/Catalogs/Справочник5.xml';
		const panel = fakePanel();
		trackOpenPanel('objectProperties', path, panel.panel);
		panel.dispose();

		assert.strictEqual(revealOpenPanel('objectProperties', path), false);
	});
	test('сохранение из открытого редактора использует новый путь после переименования', async () => {
		const from = path.join('workspace', 'Reports', 'Отчет1', 'Templates', 'Схема');
		const to = path.join(path.dirname(from), 'ОсновнаяСхема');
		const original = path.join(from, 'Ext', 'Template.xml');
		const renamed = path.join(to, 'Ext', 'Template.xml');
		const editor = fakePanel();
		let editing = original;
		const isOpen = trackOpenContentPanel('dcsEditor', original, editor.panel, (file) => { editing = file; });
		const queue = createMdSparrowMutationRunner();
		const rename = queue(async () => notifyMetadataFileMoved({ from, to, directory: true }));
		const writePath = queue(async () => editing);
		await rename;
		assert.strictEqual(await writePath, renamed);
		assert.strictEqual(revealOpenPanel('dcsEditor', original), false);
		assert.strictEqual(revealOpenPanel('dcsEditor', renamed), true);

		notifyMetadataFileMoved({ from: to, directory: true });

		assert.strictEqual(isOpen(), false);
		assert.strictEqual(revealOpenPanel('dcsEditor', renamed), false);
	});

});

suite('конструкторы динамического списка', () => {
	const form = 'C:/ws/Catalogs/Валюты/Forms/ФормаСписка/Ext/Form.xml';

	test('два вызова создают одну схему, после закрытия можно открыть новую', async () => {
		const first = fakePanel();
		const next = fakePanel();
		let created = 0;
		const open = () => openFormListPanel(form, 'Список', 'query', async () => (++created === 1 ? first : next).panel);
		try {
			await Promise.all([open(), open()]);
			await open();
			assert.strictEqual(created, 1);
			assert.strictEqual(first.revealed(), 1);
			first.dispose();
			assert.strictEqual(await open(), next.panel);
		} finally {
			first.dispose();
			next.dispose();
		}
	});

	test('форма, реквизит и режим различают вкладки', async () => {
		const targets = [
			[form, 'Список', 'query'],
			[form, 'Список', 'settings'],
			[form, 'ДругойСписок', 'query'],
			[form.replace('Валюты', 'Пользователи'), 'Список', 'query'],
		] as const;
		const panels = targets.map(() => fakePanel());
		try {
			for (const [index, [file, attribute, mode]] of targets.entries()) {
				const panel = panels[index].panel;
				assert.strictEqual(await openFormListPanel(file, attribute, mode, async () => panel), panel);
			}
		} finally {
			for (const panel of panels) { panel.dispose(); }
		}
	});
});

suite('редактор схемы компоновки: повторное открытие', () => {
	test('пока схема читается, второй щелчок не начинает новое открытие', async () => {
		let started = 0;
		const context = createMockExtensionContext();
		// С этого каталога начинается подготовка md-sparrow: сбой заменяет чтение схемы
		Object.defineProperty(context, 'globalStorageUri', {
			get: () => {
				started += 1;
				throw new Error('md-sparrow не готов');
			},
		});
		const open = () =>
			openDcsEditorPanel(context, {
				templateXmlFsPath: 'C:/ws/src/cf/Reports/Продажи/Templates/Схема/Ext/Template.xml',
				title: 'Схема',
				cwd: 'C:/ws',
				schemaFlag: 'V2_20',
				enqueueMutation: (fn) => fn(),
			});

		const results = await Promise.allSettled([open(), open()]);
		assert.deepStrictEqual(results.map((result) => result.status), ['rejected', 'fulfilled']);
		assert.strictEqual(started, 1);

		// После сбоя макет можно открыть снова
		await assert.rejects(open(), /md-sparrow не готов/);
		assert.strictEqual(started, 2);
	});
});
