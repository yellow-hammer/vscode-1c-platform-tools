import * as assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { mock } from 'node:test';
import * as vscode from 'vscode';
import { MetadataSearchViewProvider } from '../../features/metadata/metadataSearchView';
import { moduleReferences, type ReferenceContext } from '../../features/metadata/metadataReferences';
import { bslOffsets, formReferences, propertyReferences } from '../../features/metadata/referenceMatcher';
import { PropertyPaletteViewProvider } from '../../features/properties/propertyPaletteView';
import { fixturePath } from '../fixtures/helpers/fixturePath';

/** Панель-заглушка: запоминает разметку, отправленные сообщения и обработчик входящих. */
function fakeView(): { view: vscode.WebviewView; posted: unknown[]; receive: (message: unknown) => void } {
	const posted: unknown[] = [];
	let handler: (message: unknown) => void = () => undefined;
	const webview = {
		options: {},
		html: '',
		postMessage: (message: unknown) => {
			posted.push(message);
			return Promise.resolve(true);
		},
		onDidReceiveMessage: (listener: (message: unknown) => void) => {
			handler = listener;
			return { dispose: () => undefined };
		},
	};
	const view = { webview, onDidDispose: () => ({ dispose: () => undefined }) } as unknown as vscode.WebviewView;
	return { view, posted, receive: (message) => handler(message) };
}

const EXTENSION_ROOT = vscode.Uri.file(path.resolve(__dirname, '../../..'));

suite('Отмена поиска ссылок', () => {
	test('смена проекта во время подготовки отменяет запуск поиска', async () => {
		const file = fixturePath('metadata', 'catalog-without-file-children.json');
		const { props } = JSON.parse(await readFile(file, 'utf8')) as { props: { internalName: string } };
		const provider = new MetadataSearchViewProvider(EXTENSION_ROOT, () => undefined);
		let finishPreparation!: (context: ReferenceContext | undefined) => void;
		const preparation = new Promise<ReferenceContext | undefined>(resolve => { finishPreparation = resolve; });
		const focus = mock.method(vscode.commands, 'executeCommand', async () => undefined);
		try {
			const search = provider.findReferences(path.dirname(file), { kind: 'Catalog', owner: props.internalName }, () => preparation);
			provider.closeReferences();
			finishPreparation({
				tree: { fileOwners: () => new Map() } as unknown as ReferenceContext['tree'],
				palette: new PropertyPaletteViewProvider(EXTENSION_ROOT),
				read: async () => undefined,
			});
			await search;
			assert.strictEqual(focus.mock.callCount(), 0);
		} finally {
			focus.mock.restore();
		}
	});
});

suite('Поиск ссылок на объект', () => {
	test('объявления процедур и строковые значения не дают ссылок', async () => {
		const file = fixturePath('yaxunit', 'TestPresentation.bsl');
		const text = await readFile(file, 'utf8');
		assert.deepStrictEqual(moduleReferences(text, { kind: 'Document', owner: 'ПроведениеДокумента' }, file, false, false), []);
	});

	const catalog = { kind: 'Catalog', owner: 'Товары' };
	const attr = { ...catalog, member: 'Имя', memberKind: 'attribute' };

	test('различает владельца, вид объекта, комментарии и аргумент Тип', () => {
		const code = ['// Справочники.Товары', 'Сообщить("Справочники.Товары");', 'Документы.Товары;',
			'Справочники.Товары.НайтиПоКоду(Код);', 'Тип("СправочникСсылка.Товары");'].join('\r\n');
		const hits = moduleReferences(code, catalog, 'Module.bsl', false, false);
		assert.deepStrictEqual(hits.map((hit) => hit.line), [4]);
		for (const hit of hits) {
			assert.ok(code.split('\n')[hit.line!].slice(hit.column).startsWith('Товары'));
		}
	});

	test('промежуточный объект, реквизит и табличная часть не считаются конечной ссылкой', () => {
		const code = ['Справочники.Товары;', 'Справочники.Товары.Имя;', 'Справочники.Товары.Имя.Код;'].join('\n');
		assert.deepStrictEqual(moduleReferences(code, catalog, 'Module.bsl', false, false).map(hit => hit.line), [0]);
		assert.deepStrictEqual(moduleReferences(code, attr, 'Module.bsl', false, false).map(hit => hit.line), [1]);
		const model = { contentRefs: ['Catalog.Товары.Attribute.Имя', 'Catalog.Товары.TabularSection.Состав.Attribute.Имя'] };
		assert.deepStrictEqual(propertyReferences(model, catalog), []);
		assert.strictEqual(propertyReferences(model, attr).length, 1);
		assert.deepStrictEqual(propertyReferences(model, { ...catalog, member: 'Состав', memberKind: 'tabularSection' }), []);
	});

	test('тип локальной переменной не переносится в соседнюю процедуру', () => {
		const code = ['Процедура А()', 'Т = Справочники.Товары.СоздатьЭлемент();', 'Т.Имя = Имя;',
			'КонецПроцедуры', 'Процедура Б(Т)', 'Т.Имя = Имя;', 'КонецПроцедуры'].join('\n');
		assert.deepStrictEqual(moduleReferences(code, attr, 'Module.bsl', false, false).map((hit) => hit.line), [2]);
	});

	test('повторное присваивание объекта того же справочника сохраняет ссылки на реквизит', () => {
		const code = [
			'Процедура А(Имя)',
			'Т = Справочники.Товары.СоздатьЭлемент();',
			'Т.Имя = Имя;',
			'Т = Справочники.Товары.СоздатьЭлемент();',
			'Т.Имя = Имя;',
			'КонецПроцедуры',
		].join('\n');
		assert.deepStrictEqual(bslOffsets(code, attr, false), [
			code.indexOf('Т.Имя') + 'Т.'.length,
			code.lastIndexOf('Т.Имя') + 'Т.'.length,
		]);
	});

	test('в запросе реквизит принадлежит таблице с указанным псевдонимом', () => {
		const code = 'Запрос.Текст = "ВЫБРАТЬ Т.Имя, Д.Имя\n|ИЗ Справочник.Товары КАК Т СОЕДИНЕНИЕ Документ.Товары КАК Д ПО ИСТИНА";';
		const hits = moduleReferences(code, attr, 'Module.bsl', false, false);
		assert.deepStrictEqual(hits.map((hit) => hit.column), [code.indexOf('Имя')]);
	});

	test('тип ссылки, путь подвала и колонка учитывают владельца', () => {
		const model = { type: { types: ['cfg:CatalogRef.Товары'] }, comment: 'Document.Товары' };
		assert.strictEqual(propertyReferences(model, catalog).length, 1);
		assert.deepStrictEqual(propertyReferences(model, { ...catalog, kind: 'Document' }), []);
		const form = {
			attributes: [{ name: 'Объект', main: true, type: { types: ['cfg:CatalogObject.Товары'] } }],
			items: [{ dataPath: 'Объект.Другая.Имя', properties: { FooterDataPath: 'Объект.Состав.Имя' } }],
		};
		assert.deepStrictEqual(formReferences(form, attr, true), []);
		assert.deepStrictEqual(formReferences(form, { ...attr, owner: 'Партнеры', section: 'Состав' }, false), []);
		const hits = formReferences(form, { ...attr, section: 'Состав' }, true);
		assert.deepStrictEqual(hits.map(({ key, value }) => [key, value]), [['FooterDataPath', 'Объект.Состав.Имя']]);
	});
});

suite('Поиск метаданных: поле после скрытия панели', () => {
	test('загруженная заново страница получает запрос, которым отобрано дерево', async () => {
		// Скрытая панель теряет страницу, и VS Code грузит её заново из той же разметки:
		// запрос в разметке остался бы тем, что был при первом показе
		let treeQuery = '';
		const provider = new MetadataSearchViewProvider(EXTENSION_ROOT, () => undefined, () => treeQuery);
		const { view, posted, receive } = fakeView();
		await provider.resolveWebviewView(view);
		treeQuery = 'Номенклатура';

		assert.ok(view.webview.html.includes("postMessage({ type: 'ready' })"), 'страница не сообщает о загрузке');
		receive({ type: 'ready' });
		assert.deepStrictEqual(posted, [{ type: 'setQuery', query: 'Номенклатура' }]);
	});

	test('набранный запрос уходит в дерево', async () => {
		const queries: string[] = [];
		const provider = new MetadataSearchViewProvider(EXTENSION_ROOT, (query) => queries.push(query));
		const { view, receive } = fakeView();
		await provider.resolveWebviewView(view);

		receive({ type: 'search', query: 'Товары' });
		assert.deepStrictEqual(queries, ['Товары']);
	});
});
