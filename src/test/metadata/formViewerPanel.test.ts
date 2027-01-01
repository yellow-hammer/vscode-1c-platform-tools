import { canDeleteFormItem, inheritedFormContent } from '../../features/metadata/formInheritance';
import { nestedChange } from '../../features/metadata/formNestedProperties';
import * as assert from 'assert';
import * as path from 'path';
import * as fs from 'node:fs';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { findHandlerLine } from '../../shared/bslDeclaration';
import {
	formItemProperties,
	dataPathTitles,
	dataPathTypes,
	commandTitles,
	commandsAtRight,
	autoCommandBarButtons,
	formStandardChoices,
	commandDocuments,
	placeCommandButton,
	standardPreviewFields,
	formGlobalChoices,
	formButtonPictures,
	formCommandPaths,
	mainAttributeKind,
	knowsAutoCommandBar,
	tableDataKinds,
	layoutDefaults,
} from '../../features/metadata/formViewerPanel';
import type { FormContentDto, FormItemDto } from '../../features/metadata/formViewerPanel';
import {
	acceptsFormItem, canChangeStructure, canContain, editedFormValueType, formItemsUsingData, formNameConflict, formTextChange, itemFits,
	formDataProperties, formTypeLabel, formValueTypeOptions, nextFormName, resolvePlacement, type FormItemKindOption,
} from '../../features/metadata/formEditing';
import { enumValueLabel, propertyLabel } from '../../features/metadata/formItemPropertySpec';

function currencyListForm(): { items: FormItemDto[]; catalog: FormItemKindOption[] } {
	return JSON.parse(fs.readFileSync(fixturePath('metadata', 'currency-list-form.json'), 'utf8'));
}

function journalListBar() {
	const content: { items: FormItemDto[] } = JSON.parse(fs.readFileSync(fixturePath('metadata', 'journal-list-bar.json'), 'utf8'));
	const [table] = content.items;
	const [bar] = table.items!;
	assert.strictEqual(table.properties?.CommandBarLocation, 'None');
	assert.strictEqual(bar.properties?.Autofill, 'false');
	assert.strictEqual(bar.items?.length, 2);
	return { content, table, bar };
}

suite('Состав заимствованной формы', () => {
	test('заполняет пропуски только для унаследованных элементов и не меняет исходные данные', () => {
		const { table, bar } = journalListBar();
		const original = bar.items![0];
		const base = { items: [table], attributes: [{ name: table.dataPath, main: true }] };
		const borrowed = { ...original, borrowed: true, properties: { CommandName: '0' } };
		const local = {
			adopted: true, attributes: [], items: [
				{ ...table, borrowed: true, dataPath: undefined, items: [] },
				{ ...bar, items: [borrowed] },
			],
		};
		const content = inheritedFormContent(local, base);
		assert.strictEqual(content.items![0].dataPath, table.dataPath);
		assert.strictEqual(content.items![1].items![0].properties?.CommandName, original.properties?.CommandName);
		assert.strictEqual(content.attributes![0].inherited, true);
		assert.strictEqual(canDeleteFormItem(content.items![1]), false);
		assert.strictEqual(borrowed.properties.CommandName, '0');
		assert.deepStrictEqual(local.attributes, []);
		assert.strictEqual(local.items[0].dataPath, undefined);
		assert.ok(formDataProperties('attributes', content.attributes![0]).groups.every((g) => g.rows.every((row) => row.readonly)));
	});

	test('сохраняет собственную привязку, заголовок и несовпадающий элемент', () => {
		const { table } = journalListBar();
		const local = {
			adopted: true,
			attributes: [{ name: table.dataPath, borrowed: true, title: table.name }],
			items: [{ ...table, borrowed: true, dataPath: table.name }, { ...table, name: table.type, borrowed: true, dataPath: undefined }],
		};
		const result = inheritedFormContent(local, { items: [table], attributes: [{ name: table.dataPath }] });
		assert.deepStrictEqual(result.items?.map((item) => item.dataPath), [table.name, undefined]);
		assert.strictEqual(result.attributes?.length, 1);
		assert.strictEqual(result.attributes![0].title, table.name);
		assert.strictEqual(result.attributes![0].inherited, undefined);
		assert.strictEqual(inheritedFormContent(local, {}).attributes?.length, 1);
	});
});

suite('Порядок элементов формы', () => {
	const content = currencyListForm();
	const { catalog } = content;
	const [, bar, table] = content.items;

	test('перенос на скрытую панель добавляет только кнопку с именем и привязкой Конфигуратора', () => {
		const { content, bar } = journalListBar();
		const buttons = bar.items!;
		bar.items = [];
		const placement = resolvePlacement(content, catalog, bar.id, 'inside');
		for (const button of buttons) {
			const command = button.properties!.CommandName;
			const before = structuredClone(content);
			const operation = placeCommandButton(content, placement, command);
			assert.strictEqual(operation.op, 'cf-form-item-add');
			assert.strictEqual(operation.parentId, bar.id);
			assert.deepStrictEqual(JSON.parse(operation.payloadJson!), { type: 'Button', name: button.name, commandName: command });
			assert.deepStrictEqual(content, before);
			bar.items.push(button);
		}
		const repeat = placeCommandButton(content, placement, buttons[1].properties!.CommandName);
		assert.strictEqual(JSON.parse(repeat.payloadJson!).name, buttons[1].name + '1');
	});

	test('панель определяет имя новой кнопки, источник определяет её команду', () => {
		type Sample = FormContentDto & { buttons: { parent: string; command: string; name: string }[] };
		const { tree, list }: { tree: Sample; list: Sample } =
			JSON.parse(fs.readFileSync(fixturePath('metadata', 'standard-button-drops.json'), 'utf8'));
		const commands = Object.keys(formStandardChoices(tree, {}, {})).filter(command => command.startsWith('Form.Item.'));
		assert.deepStrictEqual(commands, tree.buttons.map(button => button.command));
		for (const sample of [tree, list]) {
			const [formBar, table] = sample.items!;
			for (const { parent, command, name } of sample.buttons) {
				const target = [formBar, ...table.items!].find(item => item.name === parent)!;
				const placement = resolvePlacement(sample, catalog, target.id, 'inside');
				const operation = placeCommandButton(sample, placement, command);
				assert.strictEqual(operation.parentId, target.id);
				assert.deepStrictEqual(JSON.parse(operation.payloadJson!), { type: 'Button', name, commandName: command });
			}
		}
	});

	test('срез формы валют содержит командную панель, таблицу и её колонки', () => {
		assert.strictEqual(bar.type, 'CommandBar');
		assert.strictEqual(table.dataPath, 'Список');
		assert.deepStrictEqual(table.items?.filter(canChangeStructure).map((item) => item.name),
			['НаименованиеПолное', 'Код', 'Наименование', 'Курс', 'Кратность', 'Ссылка']);
	});

	test('после колонки вставляем перед соседней колонкой или в конец таблицы', () => {
		const columns = table.items!.filter(canChangeStructure);
		const place = resolvePlacement(content, catalog, columns[0].id);
		assert.strictEqual(place.parentId, table.id);
		assert.strictEqual(place.beforeId, columns[1].id);
		assert.strictEqual(resolvePlacement(content, catalog, columns.at(-1)!.id).beforeId, undefined);
	});

	test('выделение группы добавляет последним ребёнком, выделение формы добавляет в корень', () => {
		assert.deepStrictEqual(resolvePlacement(content, catalog, bar.id), { parent: bar, parentId: bar.id });
		assert.deepStrictEqual(resolvePlacement(content, catalog), {});
	});

	test('стрелки и перетаскивание могут поставить элемент рядом с группой', () => {
		assert.strictEqual(resolvePlacement(content, catalog, bar.id, 'before').beforeId, bar.id);
		const after = resolvePlacement(content, catalog, bar.id, 'after');
		assert.strictEqual(after.parentId, undefined);
		assert.strictEqual(after.beforeId, table.id);
		assert.throws(() => resolvePlacement(content, catalog, bar.items![0].id, 'after'), /обычный элемент/);
	});
});

suite('Просмотр формы: переход к обработчику', () => {
	test('обработчик находится по объявлению процедуры', () => {
		const module = [
			'&НаСервере',
			'Процедура ПриСозданииНаСервереСлужебная(Отказ)',
			'КонецПроцедуры',
			'',
			'&НаСервере',
			'Процедура ПриСозданииНаСервере(Отказ, СтандартнаяОбработка)',
			'КонецПроцедуры',
		].join('\n');

		assert.strictEqual(findHandlerLine(module, 'ПриСозданииНаСервере'), 5);
	});

	test('функция-обработчик тоже находится, а чужого имени нет', () => {
		const module = ['Функция КодПриИзменении(Элемент)', 'КонецФункции'].join('\n');

		assert.strictEqual(findHandlerLine(module, 'КодПриИзменении'), 0);
		assert.strictEqual(findHandlerLine(module, 'НетТакого'), -1);
	});
});

suite('Просмотр формы: разметка и скрипт', () => {
	const webviewRoot = path.resolve(__dirname, '../../..', 'resources', 'webview');

	function read(name: string): string {
		return fs.readFileSync(path.join(webviewRoot, name), 'utf8');
	}

	test('подсказка синонима в карточке и палитре совпадает с Конфигуратором', () => {
		const examples: Record<string, string> = JSON.parse(fs.readFileSync(
			fixturePath('metadata', 'name-synonyms.json'), 'utf8'
		));
		const suggest = new Function('name', read('shared/metadata-name.js') + '\nreturn synonymFromName(name);');
		assert.ok(Object.keys(examples).length > 0);
		for (const [name, expected] of Object.entries(examples)) {
			assert.strictEqual(suggest(name), expected, name);
		}
	});

	function openForm(previewOnly = false, content: { items: FormItemDto[] } = currencyListForm()) {
		class Element extends EventTarget {
			className = '';
			id = '';
			ariaPressed?: string;
			ariaExpanded?: string;
			ariaDisabled?: string;
			classList = { contains: (name: string) => this.className.split(' ').includes(name), add: (name: string) => { this.className += " " + name; }, remove() {}, toggle() {} };
			style = {
				width: '',
				values: new Map<string, string>(),
				setProperty(name: string, value: string) { this.values.set(name, value); },
			};
			dataset: Record<string, string> = {};
			draggable = false;
			children: Element[] = [];
			private text = '';
			get textContent() { return this.text; }
			set textContent(value: string) {
				this.text = value;
				this.children = [];
			}
			parentElement?: Element;
			closest(): Element { return this.dataset.dropItem ? this : this.parentElement!.closest(); }
			getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 20 }; }
			append(...nodes: (Element | string)[]) {
				for (const node of nodes) {
					// Как в DOM, children содержит только элементы, без текстовых узлов.
					if (typeof node === 'string') {
						continue;
					}
					node.parentElement = this;
					this.children.push(node);
				}
			}
			get lastElementChild() { return this.children.at(-1); }
			countText(value: string): number {
				return Number(this.textContent === value) + this.children.reduce((sum, child) => sum + child.countText(value), 0);
			}
			prepend(node: Element) {
				node.parentElement = this;
				this.children.unshift(node);
			}
			findData(key: string, value: string): Element | undefined {
				return this.dataset[key] === value ? this : this.children.map(child => child.findData(key, value)).find(Boolean);
			}
			querySelectorAll() { return []; }
			querySelector() { return new Element(); }
			scrollRequests = 0;
			scrollIntoView() { this.scrollRequests++; }
			toggleAttribute(key: string, force: boolean) { if (force) { this.setAttribute(key, ""); } else { this.removeAttribute(key); } }
			private attributes = new Map<string, string>();
			setAttribute(name: string, value: string) { this.attributes.set(name, value); }
			getAttribute(name: string) { return this.attributes.get(name) ?? ''; }
			findAttribute(key: string, value: string): Element | undefined {
				return this.getAttribute(key) === value ? this : this.children.map(child => child.findAttribute(key, value)).find(Boolean);
			}
			remove() {
				if (this.parentElement) { this.parentElement.children = this.parentElement.children.filter(child => child !== this); }
			}
			focus() {}
			removeAttribute(name: string) { this.attributes.delete(name); }
			images(): number {
				return Number(this.getAttribute('role') === 'img' && !!this.getAttribute('aria-label'))
					+ this.children.reduce((sum, child) => sum + child.images(), 0);
			}
			find(item: FormItemDto): Element | undefined {
				return this.dataset.dropItem === item.id ? this : this.children.map(child => child.find(item)).find(Boolean);
			}
		}

		const hosts = Object.fromEntries([...read('form-viewer.html').matchAll(/id="(\w+)"/g)].map(([, id]) => [id, new Element()]));
		const commandTab = new Element();
		commandTab.dataset.tab = 'commands';
		const document = Object.assign(new Element(), {
			body: new Element(),
			querySelectorAll: (selector: string) => selector === '#dataTabs .pane-tab' ? [commandTab] : [],
			createDocumentFragment: () => new Element(),
			createElement: () => new Element(),
			createElementNS: () => new Element(),
			getElementById: (id: string) => hosts[id],
		});
		const messages: unknown[] = [];
		const window = Object.assign(new EventTarget(), { __FORM_DATA__: { content, version: 1, previewOnly } });
		// В тесте нет движка раскладки и размеров панелей.
		const script = new Function('window', 'document', 'webviewUi', 'acquireVsCodeApi', 'getComputedStyle', [read('shared/metadata-types.js'), read('shared/command-pictures.js'), read('form-viewer.js')].join('\n'));
		script(window, document, { overflowTabs() {}, supportNotice() {} }, () => ({ postMessage: (message: unknown) => messages.push(message) }),
			(node: Element) => ({ display: node.classList.contains('pv-table-head') ? 'flex' : 'block', flexDirection: 'row' }));

		const receive = (data: unknown) => window.dispatchEvent(Object.assign(new Event('message'), { data }));
		return { hosts, content, messages, receive, commandTab, window, body: document.body };
	}

	test('переход к ссылке выбирает элемент формы и запрашивает нужное поле палитры', () => {
		const { content, receive, messages } = openForm();
		const item = content.items.find(entry => entry.dataPath)!;
		for (const key of ['DataPath', 'FooterDataPath']) {
			receive({ type: 'revealReference', point: { section: 'items', itemId: item.id, key } });
			assert.deepStrictEqual(messages.at(-1), {
				type: 'showProperties', selection: { kind: 'item', id: item.id }, focusKey: key, version: 1,
			});
		}
	});

	test('выбор колонки из дерева прокручивает предпросмотр, обновление формы сохраняет позицию', () => {
		const { hosts, content, receive } = openForm();
		const column = content.items[2].items!.filter(canChangeStructure).at(-1)!;
		const row = hosts.formElementItems.find(column)!;
		row.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }));
		assert.strictEqual(hosts.preview.find(column)?.scrollRequests, 1);
		receive({ type: 'content', model: { content, version: 2 }, selection: { kind: 'item', id: column.id } });
		assert.strictEqual(hosts.preview.find(column)?.scrollRequests, 0);
	});

	test('ограничения таблицы действуют и при автозаполнении, и при восстановлении команд из набора', () => {
		const { hosts, receive } = openForm();
		const { table, tableCommandBar }: { table: FormItemDto; tableCommandBar: Record<string, unknown[]> } =
			JSON.parse(fs.readFileSync(fixturePath('metadata', 'form-table-commands.json'), 'utf8'));
		const content = { items: [table] };
		const bar = table.items!.find(item => item.type === 'AutoCommandBar')!;
		const commands = ['Add', 'MoveUp', 'MoveDown'];
		const tableKinds = { [table.dataPath!]: 'ObjectTablePart' };
		const standard = formStandardChoices(content, {}, tableKinds);
		assert.ok(standard['Form.Item.' + table.name + '.StandardCommand.Add']);
		let version = 1;
		function check(expected: string[]) {
			for (const source of [standard, {}]) {
				receive({ type: 'content', model: { content, standard: source, tableKinds, tableCommandBar, version: ++version } });
				const panel = hosts.preview.find(bar)!;
				const shown = commands.filter(name => panel.countText(name) || panel.findAttribute('aria-label', name));
				assert.deepStrictEqual(shown, expected);
			}
		}
		check(commands);
		table.readOnly = true;
		check([]);
		table.readOnly = false;
		table.properties = { ChangeRowOrder: 'false' };
		check(['Add']);
		table.properties = { ChangeRowSet: 'false' };
		check(['MoveUp', 'MoveDown']);
		table.properties = {};
		table.excludedCommands = commands;
		check([]);
	});

	function renderForm(content: { items: FormItemDto[] }) { return openForm(false, content); }

	test('явная группировка из палитры определяет раскладку вложенной группы', () => {
		for (const [mode, expected] of [
			['Vertical', 'is-vertical'], ['Horizontal', 'is-horizontal'],
			['HorizontalIfPossible', 'is-horizontal is-nowrap is-if-possible'], ['AlwaysHorizontal', 'is-horizontal is-nowrap'],
		]) {
			const group: FormItemDto = {
				id: '23', type: 'UsualGroup', name: 'Группа', group: 'Vertical', properties: { Group: mode },
				items: [{ id: '24', type: 'Button', title: 'Открыть' }, { id: '25', type: 'Button', title: 'Закрыть' }],
			};
			const { hosts } = renderForm({ items: [group] });
			assert.equal(hosts.preview.find(group)?.className, 'pv-group ' + expected);
		}
	});

	test('растяжение проходит через одиночную группу без оформления, но не через соседние колонки', () => {
		const content: FormItemDto = { type: 'UsualGroup', id: '3', horizontalStretch: 'true', items: [{ type: 'Button', id: '4' }] };
		const inner: FormItemDto = {
			type: 'UsualGroup', id: '2', width: '77', horizontalStretch: 'false', representation: 'None',
			items: [content, { type: 'UsualGroup', id: '5' }, { type: 'Button', id: '6', visible: false }],
		};
		const outer: FormItemDto = { type: 'UsualGroup', id: '1', group: 'AlwaysHorizontal', width: '100', items: [inner] };
		const fills = () => renderForm({ items: [outer] }).hosts.preview.find(inner)?.classList.contains('is-fill-slot');
		assert.equal(fills(), true);
		content.horizontalStretch = 'false';
		assert.equal(fills(), false);
		content.horizontalStretch = 'true';
		outer.items!.push({ type: 'Button', id: '7' });
		assert.equal(fills(), false);
	});

	test('растягиваемая группа сохраняет исходную ширину, а поле передаёт ширину для проверки переноса', () => {
		const field: FormItemDto = {
			type: 'InputField', id: '3', width: '80', horizontalStretch: 'auto', properties: { MultiLine: 'true' },
		};
		const group: FormItemDto = {
			type: 'UsualGroup', id: '2', group: 'HorizontalIfPossible', width: '81', horizontalStretch: 'true',
			items: [field, { type: 'Button', id: '4', title: 'Отправить' }],
		};
		const { hosts } = renderForm({ items: [group] });
		const box = hosts.preview.find(group);
		assert.equal(box?.style.width, '648px');
		assert.equal(box?.classList.contains('is-fixed-width'), false);
		assert.equal(hosts.preview.find(field)?.style.values.get('--pv-multiline-width'), '640px');
	});

	test('ширина панели страниц учитывает растяжение видимого содержимого', () => {
		const child: FormItemDto = { type: 'InputField', id: '4', horizontalStretch: 'true' };
		const pages: FormItemDto = {
			type: 'Pages', id: '2', width: '75', horizontalStretch: 'false',
			items: [{ type: 'Page', id: '3', items: [child] }],
		};
		const group: FormItemDto = { type: 'UsualGroup', group: 'Vertical', id: '1', items: [pages] };
		const flexible = () => renderForm({ items: [group] }).hosts.preview.find(pages)?.classList.contains('has-flexible-page');
		assert.equal(flexible(), true);
		child.visible = false;
		assert.equal(flexible(), false);
	});

	test('проверяем заполнение по данным, явная отметка поля важнее, у таблицы одна отметка', () => {
		const { hosts, receive, messages } = openForm();
		const samples = JSON.parse(fs.readFileSync(fixturePath('metadata', 'form-fill-checking.json'), 'utf8'));
		let version = 1;
		function marks(content: { items: FormItemDto[] }) {
			receive({ type: 'content', model: { content, version: ++version } });
			return content.items.map(item => hosts.preview.find(item)?.images());
		}
		assert.deepStrictEqual(marks(samples.source), [1, 0]);
		assert.deepStrictEqual(marks(samples.off), [0]);
		assert.deepStrictEqual(marks(samples.on), [1]);
		assert.deepStrictEqual(marks(samples.table), [1]);
		assert.deepStrictEqual(messages, [{ type: 'ready' }]);
	});

	test('панели переключаются независимо и оставляют доступ к форме при выносе предпросмотра', () => {
		const { hosts, messages, receive } = openForm();
		const { toggleTree, toggleData, maximizePreview } = hosts;
		const expanded = () => [toggleTree.ariaExpanded, toggleData.ariaExpanded];
		const click = (button: typeof toggleTree) => button.dispatchEvent(new Event('click'));
		assert.deepStrictEqual(expanded(), ['true', 'true']);
		click(toggleTree);
		assert.deepStrictEqual(expanded(), ['false', 'true']);
		click(maximizePreview);
		assert.deepStrictEqual(expanded(), ['false', 'false']);
		click(maximizePreview);
		assert.deepStrictEqual(expanded(), ['false', 'true']);
		click(toggleData);
		assert.deepStrictEqual(expanded(), ['false', 'false']);

		receive({ type: 'previewLayout', detached: true });
		assert.deepStrictEqual(expanded(), ['true', 'true']);
		receive({ type: 'previewLayout', detached: false });
		assert.deepStrictEqual(expanded(), ['false', 'false']);

		click(toggleTree);
		receive({ type: 'previewLayout', detached: true });
		assert.strictEqual(toggleTree.ariaDisabled, 'true');
		click(toggleTree);
		assert.deepStrictEqual(expanded(), ['true', 'false']);
		click(toggleData);
		click(toggleTree);
		assert.deepStrictEqual(expanded(), ['false', 'true']);
		receive({ type: 'previewLayout', detached: false });
		assert.strictEqual(toggleData.ariaDisabled, 'false');
		assert.deepStrictEqual(messages, [{ type: 'ready' }]);
	});

	test('после скрытия и разворота предпросмотра можно вернуть прежние панели', () => {
		const { hosts, messages } = openForm();
		const { toggleTree, toggleData, togglePreview, maximizePreview } = hosts;
		const click = (button: typeof toggleTree) => button.dispatchEvent(new Event('click'));
		const visible = () => [toggleTree, toggleData, togglePreview].map(button => button.ariaExpanded === 'true');
		click(togglePreview);
		assert.deepStrictEqual(visible(), [true, true, false]);
		click(toggleTree);
		click(toggleData);
		assert.deepStrictEqual(visible(), [false, true, false], 'нельзя закрыть последнюю панель');
		click(togglePreview);
		assert.deepStrictEqual(visible(), [false, true, true]);
		click(maximizePreview);
		assert.deepStrictEqual(visible(), [false, false, true]);
		assert.strictEqual(maximizePreview.ariaPressed, 'true');
		click(maximizePreview);
		assert.deepStrictEqual(visible(), [false, true, true]);
		assert.strictEqual(maximizePreview.ariaPressed, 'false');
		click(toggleData);
		assert.deepStrictEqual(visible(), [false, false, true]);
		click(maximizePreview);
		assert.deepStrictEqual(visible(), [true, true, true]);
		assert.deepStrictEqual(messages, [{ type: 'ready' }]);
	});

	test('после возврата видны последние правки, сделанные при скрытом предпросмотре', () => {
		const { hosts, content, receive, messages } = openForm();
		const table = content.items[2];
		const [removed, kept] = table.items!.filter(canChangeStructure);
		const { togglePreview, preview } = hosts;
		assert.ok(preview.find(removed));
		togglePreview.dispatchEvent(new Event('click'));
		table.items = table.items!.filter(item => item !== removed);
		receive({ type: 'content', model: { content, version: 2, dirty: true } });
		togglePreview.dispatchEvent(new Event('click'));
		assert.ok(!preview.find(removed));
		assert.ok(preview.find(kept)?.draggable);
		assert.deepStrictEqual(messages, [{ type: 'ready' }]);
	});

	test('предпросмотр возвращается из соседней вкладки и после закрытия отдельного окна', () => {
		const { hosts, messages, receive } = openForm();
		const { togglePreview, besidePreview, windowPreview } = hosts;
		const click = (button: typeof togglePreview) => button.dispatchEvent(new Event('click'));
		click(besidePreview);
		assert.strictEqual(togglePreview.ariaExpanded, 'true', 'открытие ещё не подтверждено');
		receive({ type: 'previewLayout', detached: true });
		assert.strictEqual(togglePreview.ariaExpanded, 'false');
		click(togglePreview);
		receive({ type: 'previewLayout', detached: false });
		assert.strictEqual(togglePreview.ariaExpanded, 'true');
		click(windowPreview);
		receive({ type: 'previewLayout', detached: true });
		assert.strictEqual(togglePreview.ariaExpanded, 'false');
		receive({ type: 'previewLayout', detached: false });
		assert.strictEqual(togglePreview.ariaExpanded, 'true');
		assert.deepStrictEqual(messages, [
			{ type: 'ready' }, { type: 'preview', mode: 'beside' },
			{ type: 'preview', mode: 'inline' }, { type: 'preview', mode: 'window' },
		]);
	});

	test('вынесенный предпросмотр возвращается по собственной команде', () => {
		const { hosts, messages } = openForm(true);
		hosts.returnPreview.dispatchEvent(new Event('click'));
		assert.deepStrictEqual(messages, [{ type: 'ready' }, { type: 'preview', mode: 'inline' }]);
	});

	test('панель списка показывает создание и даёт выбрать обновление через дополнительное меню', () => {
		const { hosts, receive, messages, body } = openForm();
		const { content, table, bar } = journalListBar();
		const [create, refresh] = bar.items!;
		let version = 1;
		for (const location of ['None', 'Top', 'Bottom', 'None']) {
			table.properties!.CommandBarLocation = location;
			receive({ type: 'content', model: { content, version: ++version } });
			assert.ok(hosts.preview.find(table));
			for (const item of [bar, ...bar.items!]) {
				assert.ok(hosts.formElementItems.find(item));
			}
			assert.strictEqual(Boolean(hosts.preview.find(bar)), location !== 'None');
			assert.strictEqual(Boolean(hosts.preview.find(create)), location !== 'None');
			assert.ok(!hosts.preview.find(refresh));
			const more = hosts.preview.findAttribute('aria-haspopup', 'menu');
			assert.strictEqual(Boolean(more), location !== 'None');
			if (more) {
				for (const [index, item] of bar.items!.entries()) {
					hosts.preview.findAttribute('aria-haspopup', 'menu')!.dispatchEvent(new Event('click'));
					const menu = body.findAttribute('role', 'menu')!;
					assert.strictEqual(menu.children.length, bar.items!.length);
					menu.children[index].dispatchEvent(new Event('click'));
					assert.deepStrictEqual(messages.at(-1), { type: 'select', selection: { kind: 'item', id: item.id }, version });
				}
			}
		}
		table.properties!.CommandBarLocation = 'Top';
		refresh.properties!.LocationInCommandBar = 'InCommandBar';
		receive({ type: 'content', model: { content, version: ++version } });
		assert.ok(hosts.preview.find(refresh));
		assert.ok(!hosts.preview.findAttribute('aria-haspopup', 'menu'));
	});

	test('в форме выбора кнопка на другой панели не отменяет автозаполнение от формы', () => {
		const { hosts, receive } = openForm();
		const { choice }: { choice: FormContentDto } =
			JSON.parse(fs.readFileSync(fixturePath('metadata', 'standard-button-drops.json'), 'utf8'));
		const [upper, lower] = choice.items!;
		const formCreate = upper.items![0].properties!.CommandName;
		const listCreate = lower.items![0].properties!.CommandName;
		const standard = { [formCreate]: formCreate, [listCreate]: listCreate };
		const model = { content: choice, standard, commandTitles: standard, tableKinds: { Список: 'DynamicList' } };
		receive({ type: 'content', model: { ...model, version: 2 } });
		assert.strictEqual(hosts.preview.find(upper)!.countText(formCreate), 1);
		assert.strictEqual(hosts.preview.find(lower)!.countText(formCreate), 1);
		assert.strictEqual(hosts.preview.find(lower)!.countText(listCreate), 1);
		// После переноса на ту же панель явная кнопка заменяет автоматическую.
		lower.items!.push(upper.items!.pop()!);
		receive({ type: 'content', model: { ...model, version: 3 } });
		assert.strictEqual(hosts.preview.find(lower)!.countText(formCreate), 1);
		assert.ok(hosts.preview.find(lower.items![1]));
	});

	test('быстрый перенос команды создаёт одну кнопку на выбранной панели формы или списка', () => {
		const { hosts, receive, messages, commandTab, window } = openForm();
		const content: { items: FormItemDto[]; buttons: FormItemDto[] } =
			JSON.parse(fs.readFileSync(fixturePath('metadata', 'journal-commands.json'), 'utf8'));
		const names = [...new Set(content.buttons.map(button => button.properties!.CommandName))];
		const standard = Object.fromEntries(names.map(name => [name, name]));
		receive({ type: 'content', model: { version: 2, content, standard, containerKinds: ['AutoCommandBar'] } });
		commandTab.dispatchEvent(new Event('click'));
		hosts.dataBody.findData('group', 'standard')!.dispatchEvent(new Event('click'));

		function gesture(name: string, panel: FormItemDto, mode: 'fast' | 'native' | 'cancel') {
			const source = hosts.dataBody.findData('dataName', name);
			const destination = hosts.formElementItems.find(panel);
			assert.ok(source && destination);
			function point(type: string) {
				const event = Object.assign(new Event(type), { pointerId: 1, pointerType: 'mouse', buttons: 1, button: 0 });
				Object.defineProperty(event, 'target', { value: destination });
				hosts.elementsTree.dispatchEvent(event);
			}
			source.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1, pointerType: 'mouse', button: 0 }));
			if (mode !== 'native') { point('pointermove'); }
			const start = Object.assign(new Event('dragstart', { cancelable: true }), { dataTransfer: { setData() {} } });
			source.dispatchEvent(start);
			// Chromium отменяет события указателя, когда принимает системное перетаскивание.
			if (!start.defaultPrevented) {
				window.dispatchEvent(new Event('pointercancel'));
				if (mode === 'native') { point('drop'); }
				source.dispatchEvent(new Event('dragend'));
			} else {
				if (mode === 'cancel') { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })); }
				point('pointerup');
				window.dispatchEvent(new Event('pointerup'));
			}
			receive({ type: 'operationDone' });
		}

		const formBar = content.items.find(item => item.type === 'AutoCommandBar')!;
		const listBar = content.items.find(item => item.type === 'Table')!.items!.find(item => item.type === 'AutoCommandBar')!;
		const form = names.find(name => name.startsWith('Form.StandardCommand.'))!;
		const list = names.find(name => name.startsWith('Form.Item.'))!;
		gesture(form, formBar, 'cancel');
		gesture(form, formBar, 'fast');
		gesture(list, listBar, 'fast');
		gesture(list, listBar, 'native');
		assert.deepStrictEqual(messages, [
			{ type: 'ready' },
			{ type: 'placeCommand', name: form, target: formBar.id, position: 'inside', version: 2 },
			{ type: 'placeCommand', name: list, target: listBar.id, position: 'inside', version: 2 },
			{ type: 'placeCommand', name: list, target: listBar.id, position: 'inside', version: 2 },
		]);
	});

	test('перенос из дерева и превью учитывает расположение колонок и запрещает перенос в потомка', () => {
		const { hosts, content, messages, receive } = openForm();
		const [attached, , table] = content.items;
		const [first, second] = table.items!.filter(canChangeStructure);
		const { preview, formElementItems } = hosts;
		function move(source: typeof preview | undefined, to: FormItemDto, clientX: number, clientY: number) {
			assert.ok(source?.draggable);
			const start = Object.assign(new Event('dragstart'), { dataTransfer: { setData() {} } });
			source.dispatchEvent(start);
			assert.ok(start.cancelBubble, 'событие не должно начинать перенос родителя');
			const fire = (type: string) => {
				const event = Object.assign(new Event(type, { cancelable: true }), { clientX, clientY, dataTransfer: {} });
				Object.defineProperty(event, 'target', { value: preview.find(to) });
				preview.dispatchEvent(event);
				return event.defaultPrevented;
			};
			const accepted = fire('dragover');
			assert.strictEqual(fire('drop'), accepted);
			receive({ type: 'operationDone' });
		}

		assert.strictEqual(preview.find(attached)?.draggable, false);
		move(preview.find(table), second, 90, 1);
		move(preview.find(first), second, 90, 1);
		move(formElementItems.find(second), first, 10, 19);
		move(preview.find(first), table, 90, 10);
		assert.deepStrictEqual(messages, [
			{ type: 'ready' },
			{ type: 'moveItem', id: first.id, target: second.id, position: 'after', version: 1 },
			{ type: 'moveItem', id: second.id, target: first.id, position: 'before', version: 1 },
			{ type: 'moveItem', id: first.id, target: table.id, position: 'inside', version: 1 },
		]);

		// Вынесенный просмотр передаёт выделение без встречного select и не создаёт вторую правку.
		messages.length = 0;
		hosts.besidePreview.dispatchEvent(new Event('click'));
		receive({ type: 'previewLayout', detached: true });
		receive({ type: 'selection', version: 1, selection: { kind: 'item', id: first.id } });
		receive({ type: 'selection', version: 0, selection: { kind: 'item', id: second.id } });
		hosts.editItem.dispatchEvent(new Event('click'));
		assert.deepStrictEqual(messages, [
			{ type: 'preview', mode: 'beside' },
			{ type: 'showProperties', selection: { kind: 'item', id: first.id }, version: 1 },
		]);
		messages.length = 0;
		receive({ type: 'previewLayout', detached: false });
		move(preview.find(first), second, 90, 1);
		assert.deepStrictEqual(messages, [
			{ type: 'moveItem', id: first.id, target: second.id, position: 'after', version: 1 },
		]);
	});

	test('скрипт обращается только к элементам, которые есть в разметке', () => {
		const html = read('form-viewer.html');
		const script = read('form-viewer.js');
		const declared = new Set([...html.matchAll(/id="([\w-]+)"/g)].map((match) => match[1]));
		const used = [...script.matchAll(/getElementById\('([\w-]+)'\)/g)].map((match) => match[1]);

		const missing = used.filter((id) => !declared.has(id));
		assert.deepStrictEqual(missing, [], `нет в разметке: ${missing.join(', ')}`);
	});

	test('шаблон подставляет данные и скрипт', () => {
		const html = read('form-viewer.html');
		for (const placeholder of ['{{CSP_SOURCE}}', '{{NONCE}}', '{{CSS_URI}}', '{{JS_URI}}', '{{INITIAL_JSON}}']) {
			assert.ok(html.includes(placeholder), `в шаблоне нет ${placeholder}`);
		}
	});

	test('данные подставляются в шаблоны функцией, а не строкой замены', () => {
		// В строке замены работают шаблоны $` $' $& $$: «Цена в $`» в синониме ломает скрипт панели
		const featuresRoot = path.resolve(__dirname, '../../..', 'src', 'features');
		const files = (fs.readdirSync(featuresRoot, { recursive: true }) as string[]).filter((name) => name.endsWith('.ts'));
		const unsafe: string[] = [];
		for (const name of files) {
			const text = fs.readFileSync(path.join(featuresRoot, name), 'utf8');
			for (const match of text.matchAll(/\.replaceAll\('\{\{(\w+)\}\}', (?!\(\) =>|')/g)) {
				unsafe.push(`${name}: ${match[1]}`);
			}
		}
		assert.deepStrictEqual(unsafe, []);
		assert.strictEqual('{{X}}'.replaceAll('{{X}}', () => 'Цена в $`'), 'Цена в $`');
	});

	test('наборы видов элементов названы теми же видами, что и список видов', () => {
		const script = read('form-viewer.js');
		const known = new Set(listBetween(script, 'const TYPE_LABELS', '\n\t};', /(\w+):/g));
		assert.ok(known.size > 0, 'список видов элементов не разобран');

		for (const set of ['const SERVICE_TYPES', 'const CONTENT_SIZED_TYPES']) {
			const types = listBetween(script, set, ']);', /'(\w+)'/g);
			const unknown = types.filter((type) => !known.has(type));
			assert.deepStrictEqual(unknown, [], `${set}: вид с опечаткой ни на что не влияет: ${unknown.join(', ')}`);
		}
	});

	test('служебные части таблицы стоят по свойствам положения, а не под переключателем', () => {
		const script = read('form-viewer.js');
		const service = listBetween(script, 'const SERVICE_TYPES', ']);', /'(\w+)'/g);
		const locations = listBetween(script, 'const ADDITION_LOCATIONS', '\n\t};', /(\w+):/g);

		for (const addition of ['SearchStringAddition', 'ViewStatusAddition', 'SearchControlAddition']) {
			assert.ok(!service.includes(addition), `${addition} редактор формы показывает`);
			assert.ok(locations.includes(addition), `${addition} без свойства положения рисовался бы всегда`);
		}
	});

	test('положение служебной части таблицы читается свойством таблицы', () => {
		const script = read('form-viewer.js');
		const properties = listBetween(script, 'const ADDITION_LOCATIONS', '\n\t};', /: '(\w+)'/g);

		assert.deepStrictEqual(
			properties.sort(),
			['SearchControlLocation', 'SearchStringLocation', 'ViewStatusLocation'],
			'положение задаёт таблица, а не сама служебная часть'
		);
	});

	test('группа колонок раскладывается по своей группировке', () => {
		const script = read('form-viewer.js');
		const grouping = script.slice(script.indexOf('function tableColumnHead'));

		assert.ok(grouping.includes("'Group'"), 'без свойства группировки ярусы были бы у любой группы');
		assert.ok(grouping.includes("'Horizontal'"), 'горизонтальная группа разводит колонки соседними');
		assert.ok(grouping.includes("'InCell'"), 'группа «в ячейке» ставит колонки рядом в одной ячейке');
	});

	test('над горизонтальной группой колонок общего заголовка нет', () => {
		const script = read('form-viewer.js');
		const css = read('form-viewer.css');
		const head = script.slice(script.indexOf('function tableColumnHead'), script.indexOf('function tableColumnBody'));

		// Конфигуратор полосу с заголовком группы не рисует: колонки просто стоят соседними.
		assert.ok(!head.includes('is-colgroup-title'), 'полоса с заголовком группы платформе неизвестна');
		assert.ok(!css.includes('is-colgroup-title'), 'оформление ненарисованной полосы осталось бы мусором');
	});

	test('заголовок группы с рамкой встаёт слева только у необъединённой группы в одну строку', () => {
		const script = read('form-viewer.js');
		const place = script.slice(script.indexOf('function placeGroupTitle'));

		// Слева заголовок стоит только у группы со снятым объединением и содержимым в одну строку.
		assert.ok(/United/.test(script.slice(script.indexOf('function previewGroup'))), 'объединение решает сторону');
		assert.ok(place.includes('is-horizontal'), 'многострочной группе заголовок ставится сверху');
		assert.ok(place.includes('is-title-left') && place.includes('is-title-top'), 'обе стороны разбираются');

		// Сторону пересчитывает укладка: «по возможности горизонтальная» сворачивается по месту.
		const fold = script.slice(script.indexOf('function foldTightGroups'));
		assert.ok(fold.includes('placeGroupTitle'), 'свернувшейся группе заголовок уходит наверх');
	});

	test('у группы с рамкой рисуется линия слева, а не рамка вокруг', () => {
		const css = read('form-viewer.css');
		const framed = /\.pv-group\.is-framed[^{]*\{([^}]*)\}/.exec(css);
		assert.ok(framed, 'оформление группы с рамкой не разобрано');

		// Конфигуратор рамки не рисует: у заголовка сверху слева от содержимого идёт линия.
		assert.ok(!/(?:^|;)\s*border\s*:/.test(framed[1]), 'рамки вокруг группы у платформы нет');
		assert.ok(framed[1].includes('border-left'), 'линия слева от содержимого остаётся');
	});

	test('стороны заголовка названы константами, которые знает словарь значений', () => {
		const sides = listBetween(read('form-viewer.js'), 'const TITLE_SIDES', '\n\t};', /(\w+):/g);

		assert.ok(sides.includes('Left'), 'без заголовка слева колонка подписей не соберётся');
		const unknown = sides.filter((constant) => enumValueLabel('TitleLocation', constant) === constant);
		assert.deepStrictEqual(unknown, [], `константа с опечаткой ни на что не влияет: ${unknown.join(', ')}`);
	});

	test('оформление классов превью лежит в стилях', () => {
		const script = read('form-viewer.js');
		const css = read('form-viewer.css');
		const classes = new Set([
			...[...script.matchAll(/element\('\w+', '([\w -]+)'/g)].flatMap((match) => match[1].trim().split(' ')),
			...[...script.matchAll(/classList\.add\('([\w-]+)'\)/g)].map((match) => match[1]),
		]);

		const missing = [...classes].filter((name) => name.startsWith('pv-') && !css.includes(`.${name}`));
		assert.deepStrictEqual(missing, [], `нет оформления: ${missing.join(', ')}`);
	});

	test('пометку о стандартных командах превью ставит по автозаполнению панели', () => {
		const script = read('form-viewer.js');
		const filled = script.slice(script.indexOf('function autoFilled'));

		assert.ok(filled.includes("'AutoCommandBar'"), 'обычную панель платформа не наполняет');
		assert.ok(filled.includes("'Autofill'"), 'без автозаполнения панель остаётся такой, как записана');
		// Обычная панель и группа кнопок наполняются от записанного источника команд.
		assert.ok(filled.includes("'CommandSource'"), 'без источника команд панель списка осталась бы с одной кнопкой');
		assert.ok(filled.includes("'ButtonGroup'"), 'группу кнопок платформа наполняет так же, как панель');
	});

	test('панель без кнопок превью не рисует', () => {
		const script = read('form-viewer.js');
		const css = read('form-viewer.css');
		const bar = script.slice(script.indexOf('function previewCommandBar'), script.indexOf('function commandBarAlign'));

		assert.ok(bar.includes("classList.add('is-empty')"), 'пустая панель помечается, а не подписывается видом');
		assert.ok(
			/\.pv-commandbar\.is-empty[^{]*\{[^}]*display:\s*none/.test(css),
			'пустой панели на форме не видно'
		);
	});

	test('набранные платформой команды стоят перед записанными кнопками', () => {
		const script = read('form-viewer.js');
		const bar = script.slice(script.indexOf('function previewCommandBar'), script.indexOf('function commandBarAlign'));

		// Конфигуратор ставит стандартные команды первыми, а записанную кнопку - за ними.
		assert.ok(
			bar.indexOf('standardCommandsNote') < bar.indexOf('previewNode(child)'),
			'пометка о стандартных командах идёт до кнопок из файла'
		);
	});

	test('«Еще» есть у любой панели, которую наполняет платформа', () => {
		const script = read('form-viewer.js');
		const more = script.slice(script.indexOf('function hasMoreMenu'));

		// Панель списка с источником команд платформа наполняет и заводит ей «Еще».
		assert.ok(!/item\.type !== 'AutoCommandBar'/.test(more), 'обычная панель с источником команд тоже наполняется');
		assert.ok(more.includes('autoFilled'), 'наполнение решает, есть ли подменю');
		assert.ok(more.includes("'ButtonGroup'"), 'группа кнопок своего подменю не заводит');
	});

	test('положение командной панели формы превью берёт у самой формы, а не у панели', () => {
		const script = read('form-viewer.js');
		const place = script.slice(script.indexOf('function formCommandBarPlace'));

		// Свойство записано в корне Form.xml: у панели его нет, и через свойства элемента не пройдёт.
		assert.ok(
			/function formProperty[\s\S]*content\.properties/.test(script),
			'свойства самой формы приходят отдельным блоком содержимого'
		);
		assert.ok(place.includes("'CommandBarLocation'"), 'без свойства панель всегда стояла бы сверху');
		assert.ok(place.includes("'Bottom'"), 'конфигуратор ставит панель вниз по записанному положению');
		assert.ok(place.includes("'None'"), 'с положением «нет» панели не видно совсем');
	});

	test('колонка со снятым расположением заголовка стоит с пустой шапкой', () => {
		const script = read('form-viewer.js');
		const title = script.slice(script.indexOf('function columnTitle'));

		assert.ok(title.includes('titleSide'), 'подпись колонки решает расположение заголовка');
		assert.ok(/'none'/.test(title.slice(0, title.indexOf('\n\t}'))), 'служебная колонка отступа идёт без подписи');
	});

	test('ширина колонки берётся из файла, а не делится на всю таблицу', () => {
		const script = read('form-viewer.js');
		const css = read('form-viewer.css');
		const width = script.slice(script.indexOf('function columnWidth'), script.indexOf('function tableHeadCell'));

		assert.ok(width.includes('item.width'), 'без записанной ширины колонки встали бы поровну');
		assert.ok(width.includes("flex = 'none'"), 'колонка с шириной не сжимается под ширину таблицы');
		const table = /\.pv-table-grid(?![\w-])[^{]*\{([^}]*)\}/.exec(css);
		assert.ok(table, 'оформление таблицы не разобрано');
		assert.ok(/overflow-x:\s*auto/.test(table[1]), 'колонки шире таблицы уходят под горизонтальную прокрутку');
	});

	test('после сворачивания и разворачивания формы у каждой колонки открываются её свойства', () => {
		const { hosts, content, messages } = openForm();
		const columns = content.items[2].items!.filter(canChangeStructure);
		assert.ok(columns.length > 1);
		hosts.togglePreview.dispatchEvent(new Event('click'));
		hosts.togglePreview.dispatchEvent(new Event('click'));
		for (const column of columns) {
			const cell = hosts.preview.find(column);
			assert.ok(cell, column.name);
			cell.dispatchEvent(new Event('click'));
			hosts.editItem.dispatchEvent(new Event('click'));
			assert.deepStrictEqual(messages.at(-1), {
				type: 'showProperties', selection: { kind: 'item', id: column.id }, version: 1,
			});
		}
	});

	test('свободное место строки делят все растянутые элементы', () => {
		const script = read('form-viewer.js');
		const stretch = script.slice(script.indexOf('function stretchRow'), script.indexOf('function previewNode'));

		assert.ok(stretch.includes('canStretch'), 'растяжение решает свойство элемента');
		// Строка с парой растянутых полей делится пополам, а не остаётся по содержимому.
		assert.ok(!/length === 1/.test(stretch), 'место достаётся не только единственному растянутому элементу');
	});

	test('свободное место строки группе со значением «авто» не достаётся', () => {
		const script = read('form-viewer.js');
		const stretch = script.slice(script.indexOf('function canStretch'), script.indexOf('function stretchRow'));

		// Растянутая группа увела бы соседа к правому краю, а поля внутри - шире записанной ширины.
		assert.ok(stretch.includes('CONTAINER_TYPES'), 'группа делит место строки наравне с полем');
		assert.ok(
			/const CONTAINER_TYPES[^;]*'UsualGroup'/.test(script),
			'обычная группа в список контейнеров не попала'
		);
		// Умолчание вида читается целиком: у таблицы оно растянутое, у поля - «авто».
		assert.ok(stretch.includes("value === 'true'"), 'записанное умолчание вида не читается');
		assert.ok(stretch.includes("horizontalStretch === 'true'"), 'записанное растяжение сильнее умолчания');
	});

	test('свободную высоту занимает элемент с вертикальным растяжением', () => {
		const script = read('form-viewer.js');
		const css = read('form-viewer.css');
		const down = script.slice(script.indexOf('function canStretchDown'), script.indexOf('function stretchColumn'));

		assert.ok(down.includes("'VerticalStretch'"), 'высоту раздаёт свойство, а не вид элемента');
		// У таблицы умолчание вида уже растянутое, поэтому она занимает всё, что осталось от полей.
		assert.ok(down.includes("value === 'true'"), 'умолчание вида до раздачи высоты не доходит');
		// Со значением «авто» высоту набирает содержимое: контейнер тянется вслед за вложенным.
		assert.ok(down.includes('CONTAINER_TYPES'), 'группа над таблицей высоту не передаёт');
		assert.ok(script.includes("root.style.flex = '1 1 auto'"), 'корень передаёт свободную высоту элементам');
		assert.doesNotMatch(css, /\.pv-form[^{]*\{[^}]*min-height:\s*100%/, 'форма не должна растягиваться до высоты окна');
		assert.ok(script.includes("form.style.transform = 'scale('"), 'обе оси формы масштабируются вместе');
	});

	test('сторону заголовка в колонке задаёт имя значения выравнивания', () => {
		const script = read('form-viewer.js');
		const css = read('form-viewer.css');
		const side = script.slice(script.indexOf('function markTitlesSide'), script.indexOf('function previewGroup'));

		// «Элементы слева, заголовки слева»: к правому краю колонки идут только значения с TitlesRight.
		assert.ok(side.includes("'TitlesRight'"), 'сторона заголовка читается из имени значения');
		assert.ok(
			/\.pv-label\.is-aligned(?![\w-])[^{]*\{[^}]*text-align:\s*left/.test(css),
			'по умолчанию заголовки колонки прижаты не к левому краю'
		);
		assert.ok(
			/\.pv-label\.is-aligned\.is-titles-right[^{]*\{[^}]*text-align:\s*right/.test(css),
			'значение с заголовками справа колонку не разворачивает'
		);
	});

	test('свойства, которые читает превью, доходят до него умолчаниями', () => {
		const used = previewProperties(read('form-viewer.js'));
		assert.ok(used.length > 0, 'свойства из скрипта не разобраны');

		// Умолчания собирает layoutDefaults: свойства не из его списка до превью не доедут,
		// и незаписанное свойство осталось бы пустым вместо значения по умолчанию.
		const defaults =
			layoutDefaults({ InputField: used.map((name) => ({ name, kind: 'enum', defaultValue: 'auto' })) }).InputField ??
			{};

		const missing = used.filter((name) => defaults[name] === undefined);
		assert.deepStrictEqual(missing, [], `нет в списке свойств превью: ${missing.join(', ')}`);
	});
});

/**
 * Имена свойств, которые скрипт превью читает у элемента формы.
 *
 * Умолчания читают effective и setting. Функция written намеренно читает только явные значения XML.
 */
function previewProperties(script: string): string[] {
	const direct = [
		...script.matchAll(/(?:setting|effective)\(\w+(?:\.\w+)*, '(\w+)'(?=[,)])/g),
		// Свойства самой формы приходят умолчаниями того же словаря, только видом Form.
		...script.matchAll(/formProperty\('(\w+)'/g),
	].map((match) => match[1]);
	return [
		...new Set([
			...direct,
			...listBetween(script, 'const FIELD_BUTTONS', '];', /\['(\w+)'/g),
			...listBetween(script, 'const ADDITION_LOCATIONS', '\n\t};', /: '(\w+)'/g),
		]),
	];
}

/** Значения из объявления скрипта: от `start` до ближайшего `end`. */
function listBetween(script: string, start: string, end: string, pattern: RegExp): string[] {
	const tail = script.slice(script.indexOf(start) + start.length);
	return [...tail.slice(0, tail.indexOf(end)).matchAll(pattern)].map((match) => match[1]);
}

suite('Свойства элемента формы для палитры', () => {
	const dictionary = {
		InputField: [
			{ name: 'name', kind: 'string' },
			{ name: 'DataPath', kind: 'string', defaultValue: '' },
			{ name: 'Visible', kind: 'boolean', defaultValue: 'true' },
			{ name: 'Width', kind: 'number', defaultValue: '0' },
			{ name: 'TitleLocation', kind: 'enum', defaultValue: 'Auto', values: ['Auto', 'None'] },
			{ name: 'Wrap', kind: 'boolean', defaultValue: 'false' },
		],
	};

	test('вложенные значения доступны и при отсутствии списка в словаре 1C:EDT', () => {
		const fields = [
			{ row: 1, name: 'presentation', detail: 'ru', kind: 'text', value: 'вводится вручную' },
			{ row: 1, name: 'value', detail: '', kind: 'reference', value: 'Enum.СпособыУстановкиКурсаВалюты.EnumValue.РучнойВвод' },
		];
		const item = { type: 'RadioButtonField', id: '101', nestedProperties: { ChoiceList: fields } };
		for (const specs of [[], [{ name: 'ChoiceList', kind: 'complex' }]]) {
			const state = formItemProperties(item, { RadioButtonField: specs });
			const rows = state.groups.flatMap((group) => group.rows).filter((row) => row.key === 'ChoiceList');
			assert.strictEqual(rows.length, 1);
			assert.strictEqual(rows[0].readonly, false);
			const values = JSON.parse(rows[0].value!) as string[];
			values[0] = 'задаётся вручную';
			const edit = nestedChange(fields, JSON.stringify(values));
			assert.strictEqual(edit.before[0].value, 'вводится вручную');
			assert.strictEqual(edit.values[1], fields[1].value);
			assert.throws(() => nestedChange(fields, '[]'));
		}
	});

	test('показывается весь состав свойств вида элемента, незаписанные - по умолчанию', () => {
		const state = formItemProperties(
			{ type: 'InputField', name: 'Код', properties: { name: 'Код', DataPath: 'Объект.Code', Width: '3' } },
			dictionary
		);

		const rows = state.groups.filter((group) => group.title !== 'События').flatMap((group) => group.rows);
		assert.strictEqual(rows.length, 6, 'состав берётся из словаря, а не из файла');
		const byKey = new Map(rows.map((row) => [row.key, row]));
		assert.strictEqual(byKey.get('Width')?.value, '3', 'записанное значение важнее умолчания');
		assert.strictEqual(byKey.get('Visible')?.value, 'true', 'значение отдаём как в файле, словом его назовёт панель');
		assert.strictEqual(byKey.get('TitleLocation')?.value, 'Auto');
		assert.deepStrictEqual(
			byKey.get('TitleLocation')?.options,
			[
				{ value: 'Auto', label: 'Авто' },
				{ value: 'None', label: 'Нет' },
			],
			'константы перечисления показываются по-русски'
		);
		assert.ok(byKey.get('Visible')?.hint?.includes('по умолчанию'), 'видно, что значение не записано');
	});

	test('правятся только те свойства, которые md-sparrow пишет точечно', () => {
		const state = formItemProperties({ type: 'InputField', name: 'Код' }, {
			InputField: [
				{ name: 'name', kind: 'string', attribute: true },
				{ name: 'Visible', kind: 'boolean', defaultValue: 'true' },
				{ name: 'Font', kind: 'complex' },
			],
		});

		const byKey = new Map(state.groups.flatMap((group) => group.rows).map((row) => [row.key, row]));
		assert.strictEqual(byKey.get('name')?.readonly, true, 'имя элемента записано атрибутом');
		assert.strictEqual(byKey.get('Font')?.readonly, true, 'составное значение палитра не правит');
		assert.strictEqual(byKey.get('Visible')?.readonly, false);
	});

	test('свойства разложены по группам палитры', () => {
		const state = formItemProperties({ type: 'InputField', name: 'Код' }, dictionary);

		assert.deepStrictEqual(
			state.groups.map((group) => group.title),
			['Основные', 'Использование', 'Расположение', 'Оформление', 'Данные', 'События'],
			'группы идут в порядке палитры'
		);
	});

	test('свойство без описания попадает в «Прочие», а не теряется', () => {
		const state = formItemProperties({ type: 'InputField', name: 'Код' }, {
			InputField: [{ name: 'ПоканеизвестноеСвойство', kind: 'string' }],
		});

		assert.deepStrictEqual(
			state.groups.map((group) => group.title),
			['События', 'Прочие']
		);
	});

	test('без словаря показываем то, что записано в файле', () => {
		const state = formItemProperties({
			type: 'InputField',
			name: 'Код',
			properties: { name: 'Код', DataPath: 'Объект.Code' },
			events: [{ name: 'OnChange', handler: 'КодПриИзменении' }],
		});

		const rows = state.groups.filter((group) => group.title !== 'События').flatMap((group) => group.rows);
		assert.deepStrictEqual(
			rows.map((row) => row.key),
			['name', 'DataPath']
		);
		const onChange = state.groups.find((group) => group.title === 'События')?.rows.find((row) => row.key === 'event.OnChange');
		assert.ok(onChange?.actions?.some((action) => action.id === 'open' && action.link && !action.requiresEditable));
		assert.strictEqual(state.subtitle, 'Поле ввода');
	});

	test('палитра формы показывает свойства корня, открытие назначенного и создание пустого обработчика', () => {
		const state = formItemProperties({ type: 'Form', events: [{ name: 'OnCreateAtServer', handler: 'Инициализация' }] }, {
			Form: [{ name: 'WindowOpeningMode', kind: 'enum' }],
		}, true, { type: 'Form', formKind: 'object' });
		const rows = state.groups.flatMap((group) => group.rows);
		assert.ok(rows.some((row) => row.key === 'WindowOpeningMode' && row.label === 'Режим открытия окна'));
		assert.ok(rows.find((row) => row.key === 'event.OnCreateAtServer')?.actions
			?.some((action) => action.id === 'open' && action.label === 'Инициализация'));
		assert.ok(rows.find((row) => row.key === 'event.OnOpen')?.actions
			?.some((action) => action.id === 'create' && action.requiresEditable));
	});

	test('у элемента без имени в заголовке вид элемента', () => {
		const state = formItemProperties({ type: 'AutoCommandBar' });

		assert.strictEqual(state.title, 'Командная панель');
	});
});

suite('Подписи свойств и значений элемента формы', () => {
	test('подпись свойства из словаря, неизвестное - именем узла', () => {
		assert.strictEqual(propertyLabel('TitleLocation'), 'Положение заголовка');
		assert.strictEqual(propertyLabel('MinWidth'), 'Минимальная ширина');
		assert.strictEqual(propertyLabel('ChoiceButtonPicture'), 'Картинка кнопки выбора');
		assert.strictEqual(propertyLabel('MultipleValuesFont'), 'Шрифт множественных значений');
		assert.strictEqual(propertyLabel('ПоканеизвестноеСвойство'), 'ПоканеизвестноеСвойство');
	});

	test('значения «да/нет/авто» одинаковы у всех свойств', () => {
		assert.strictEqual(enumValueLabel('SkipOnInput', 'true'), 'Да');
		assert.strictEqual(enumValueLabel('HorizontalStretch', 'false'), 'Нет');
		assert.strictEqual(enumValueLabel('MultiLine', 'auto'), 'Авто');
	});

	test('одна и та же константа у разных свойств названа по-своему', () => {
		assert.strictEqual(enumValueLabel('Group', 'Horizontal'), 'Горизонтальная');
		assert.strictEqual(enumValueLabel('Representation', 'Text'), 'Текст');
		assert.strictEqual(enumValueLabel('Representation', 'Line'), 'Линия');
		assert.strictEqual(enumValueLabel('HorizontalSpacing', 'Single'), 'Одинарный');
		assert.strictEqual(enumValueLabel('SelectionMode', 'Single'), 'Одиночный');
		assert.strictEqual(enumValueLabel('WindowOpeningMode', 'LockOwnerWindow'), 'Блокировать окно владельца');
		assert.strictEqual(enumValueLabel('EnterKeyBehavior', 'ControlNavigation'), 'Переход по элементам формы');
		assert.strictEqual(enumValueLabel('EnterKeyBehavior', 'DefaultButton'), 'Кнопка по умолчанию');
	});

	test('незнакомая константа остаётся как есть', () => {
		assert.strictEqual(enumValueLabel('Representation', 'ПоканеизвестноеЗначение'), 'ПоканеизвестноеЗначение');
	});
});

suite('Типы реквизитов формы', () => {
	test('подписи строк и палитры используют виды объектов и встроенные типы', () => {
		const kinds = { Catalog: 'Справочник', DefinedType: 'Определяемый тип' };
		assert.strictEqual(formTypeLabel('cfg:CatalogObject.Валюты', kinds), 'Справочник (объект): Валюты');
		const type = { types: ['xs:string', 'v8:ValueListType'], typeSets: ['cfg:DefinedType.Пользователь'] };
		const property = formDataProperties('attributes', { name: 'Реквизит', type }, kinds).groups[0].rows
			.find(({ key }) => key === 'type');
		assert.strictEqual(property?.summary, 'Строка, Список значений, Определяемый тип: Пользователь');
	});

	test('выбор типа дополняет словарь конфигурации встроенными типами формы', () => {
		const options = formValueTypeOptions({ DefinedType: ['cfg:DefinedType.Любой'], Catalog: ['cfg:CatalogRef.Валюты'] }, { types: ['mxl:CustomType'] }, true);
		for (const type of ['cfg:CatalogRef.Валюты', 'cfg:CatalogObject.Валюты', 'v8:ValueListType', 'cfg:DefinedType.Любой', 'mxl:CustomType', 'cfg:DynamicList']) {
			assert.ok(options.includes(type));
		}
	});
});

suite('Подписи полей формы по синонимам реквизитов', () => {
	test('синоним берётся и у обычного, и у стандартного реквизита', () => {
		const titles = dataPathTitles(
			{
				attributes: [{ name: 'НаименованиеПолное', synonym: 'Наименование валюты' }],
				standardAttributeSynonyms: { Code: 'Цифровой код', Description: 'Символьный код' },
				tabularSections: [
					{ name: 'Курсы', synonym: 'Курсы валют', attributes: [{ name: 'Курс', synonym: 'Курс валюты' }] },
				],
			},
			'Объект'
		);

		assert.strictEqual(titles['Объект.НаименованиеПолное'], 'Наименование валюты');
		assert.strictEqual(titles['Объект.Code'], 'Цифровой код');
		assert.strictEqual(titles['Объект.Description'], 'Символьный код');
		assert.strictEqual(titles['Объект.Курсы.Курс'], 'Курс валюты');
	});

	test('у колонки по стандартному реквизиту табличной части подпись от платформы', () => {
		const titles = dataPathTitles(
			{
				tabularSections: [
					{
						name: 'ТабличнаяЧасть1',
						synonym: 'Табличная часть 1',
						attributes: [{ name: 'Значение1', synonym: 'Значение 1' }],
						standardAttributeSynonyms: { LineNumber: 'N' },
					},
				],
			},
			'Объект'
		);

		assert.strictEqual(titles['Объект.ТабличнаяЧасть1.LineNumber'], 'N');
		assert.strictEqual(titles['Объект.ТабличнаяЧасть1.Значение1'], 'Значение 1');
	});

	test('реквизит табличной части сильнее одноимённого стандартного', () => {
		const titles = dataPathTitles(
			{
				tabularSections: [
					{
						name: 'Строки',
						attributes: [{ name: 'LineNumber', synonym: 'Свой номер' }],
						standardAttributeSynonyms: { LineNumber: 'N' },
					},
				],
			},
			'Объект'
		);

		assert.strictEqual(titles['Объект.Строки.LineNumber'], 'Свой номер');
	});

	test('колонки динамического списка подписаны синонимами полей основной таблицы', () => {
		const titles = dataPathTitles(
			{
				internalName: 'ЗамерыОбластиСтатистики',
				childSynonyms: { КоличествоЗначений: 'Количество значений', ОперацияСтатистики: 'Операция статистики' },
			},
			'Список',
			[{ name: 'Список', main: true, mainTable: 'InformationRegister.ЗамерыОбластиСтатистики' }]
		);

		assert.strictEqual(titles['Список.КоличествоЗначений'], 'Количество значений');
		assert.strictEqual(titles['Список.ОперацияСтатистики'], 'Операция статистики');
	});

	test('список над чужой таблицей синонимами владельца не подписывается', () => {
		const titles = dataPathTitles(
			{
				internalName: 'ВариантыОтчетов',
				attributes: [{ name: 'Наименование', synonym: 'Имя варианта' }],
				childSynonyms: { Признак: 'Признак варианта' },
			},
			'Список',
			[{ name: 'Список', main: true, mainTable: 'Catalog.ДругойСправочник' }]
		);

		assert.deepStrictEqual(titles, {}, 'имена полей у разных объектов совпадают случайно');
	});

	test('без главного реквизита остаются подписи реквизитов формы', () => {
		const titles = dataPathTitles({ attributes: [{ name: 'А', synonym: 'Б' }] }, '', [
			{ name: 'Список', title: 'Список валют' },
		]);

		assert.deepStrictEqual(titles, { 'Список': 'Список валют' }, 'реквизит объекта без главного не подписать');
	});

	test('реквизиты формы и их колонки подписываются своими заголовками', () => {
		const titles = dataPathTitles({}, 'Объект', [
			{ name: 'Список', title: 'Список валют', columns: [{ name: 'Курс', title: 'Курс на дату' }] },
		]);

		assert.strictEqual(titles['Список'], 'Список валют');
		assert.strictEqual(titles['Список.Курс'], 'Курс на дату');
	});
});

suite('Типы реквизитов объекта для превью формы', () => {
	test('тип берётся и у реквизита объекта, и у колонки табличной части', () => {
		const types = dataPathTypes(
			{
				attributes: [{ name: 'Партнер', type: { types: ['cfg:CatalogRef.Партнеры'] } }],
				tabularSections: [{ name: 'Счета', attributes: [{ name: 'Счет', type: { types: ['cfg:DocumentRef.Счет'] } }] }],
			},
			'Объект'
		);

		assert.deepStrictEqual(types['Объект.Партнер'], ['cfg:CatalogRef.Партнеры']);
		assert.deepStrictEqual(types['Объект.Счета.Счет'], ['cfg:DocumentRef.Счет']);
	});

	test('реквизит без типа в набор не попадает', () => {
		const types = dataPathTypes({ attributes: [{ name: 'Сумма', type: { types: [] } }] }, 'Объект');

		assert.deepStrictEqual(types, {});
	});

	test('определяемый тип доступен в составе данных формы', () => {
		const types = dataPathTypes({ attributes: [{ name: 'Сумма', type: { typeSets: ['cfg:DefinedType.Сумма'] } }] }, 'Объект');

		assert.deepStrictEqual(types['Объект.Сумма'], ['cfg:DefinedType.Сумма']);
	});

	test('список над чужим объектом типов владельца не получает', () => {
		const types = dataPathTypes(
			{ internalName: 'Валюты', attributes: [{ name: 'Курс', type: { types: ['xs:decimal'] } }] },
			'Список',
			[{ name: 'Список', main: true, mainTable: 'InformationRegister.КурсыВалют' }]
		);

		assert.deepStrictEqual(types, {}, 'имена полей у разных объектов совпадают случайно');
	});
});

suite('Умолчания раскладки для превью формы', () => {
	test('берутся только свойства, от которых зависит раскладка', () => {
		const defaults = layoutDefaults({
			UsualGroup: [
				{ name: 'Group', kind: 'enum', defaultValue: 'HorizontalIfPossible' },
				{ name: 'Representation', kind: 'enum', defaultValue: 'WeakSeparation' },
				{ name: 'ToolTip', kind: 'localString' },
				{ name: 'Width', kind: 'number', defaultValue: '0' },
			],
		});

		assert.deepStrictEqual(defaults, {
			UsualGroup: { Group: 'HorizontalIfPossible', Representation: 'WeakSeparation' },
		});
	});

	test('выравнивание дочерних элементов уходит в превью: со значением «нет» общей колонки подписей не будет', () => {
		const defaults = layoutDefaults({
			UsualGroup: [
				{
					name: 'ChildrenAlign',
					kind: 'enum',
					defaultValue: 'Auto',
					values: ['Auto', 'None', 'ItemsLeftTitlesLeft', 'ItemsRightTitlesLeft'],
				},
			],
		});

		assert.strictEqual(defaults.UsualGroup?.ChildrenAlign, 'Auto');
	});

	test('сквозное выравнивание уходит в превью: по нему группы-соседи держат общую колонку подписей', () => {
		const defaults = layoutDefaults({
			UsualGroup: [
				{ name: 'ThroughAlign', kind: 'enum', defaultValue: 'Auto', values: ['Use', 'DontUse', 'Auto'] },
			],
		});

		assert.strictEqual(defaults.UsualGroup?.ThroughAlign, 'Auto');
	});

	test('отображение закладок страниц уходит в превью: без него страницы рисуются подряд', () => {
		const defaults = layoutDefaults({
			Pages: [{ name: 'PagesRepresentation', kind: 'enum', defaultValue: 'TabsOnTop', values: ['None', 'TabsOnTop'] }],
		});

		assert.strictEqual(defaults.Pages?.PagesRepresentation, 'TabsOnTop');
	});

	test('положение командной панели таблицы уходит в превью: с ним панели может не быть совсем', () => {
		const defaults = layoutDefaults({
			Table: [
				{ name: 'CommandBarLocation', kind: 'enum', defaultValue: 'Auto', values: ['None', 'Auto', 'Top', 'Bottom'] },
			],
		});

		assert.strictEqual(defaults.Table?.CommandBarLocation, 'Auto');
	});

	test('умолчания самой формы приходят таким же видом, как у элементов', () => {
		const defaults = layoutDefaults({
			Form: [
				{ name: 'CommandBarLocation', kind: 'enum', defaultValue: 'Auto', values: ['None', 'Auto', 'Top', 'Bottom'] },
				{ name: 'AutoTitle', kind: 'boolean', defaultValue: 'true' },
			],
		});

		assert.strictEqual(defaults.Form?.CommandBarLocation, 'Auto');
		assert.strictEqual(defaults.Form?.AutoTitle, undefined, 'на раскладку автозаголовок не влияет');
	});

	test('палитра передаёт в предпросмотр выравнивание элемента и содержимого группы раздельно', () => {
		const props = {
			Group: 'HorizontalIfPossible', GroupHorizontalAlign: 'Right', GroupVerticalAlign: 'Bottom',
			HorizontalAlign: 'Center', VerticalAlign: 'Top', ChildItemsWidth: 'LeftWide', VerticalSpacing: 'Half',
		};
		const defaults = layoutDefaults({
			UsualGroup: Object.entries(props).map(([name, defaultValue]) => ({ name, kind: 'enum', defaultValue })),
		});
		assert.deepStrictEqual(defaults.UsualGroup, props);
	});

	test('умолчания собираются по видам элементов отдельно', () => {
		const defaults = layoutDefaults({
			Button: [{ name: 'DefaultButton', kind: 'boolean', defaultValue: 'false' }],
			AutoCommandBar: [{ name: 'Autofill', kind: 'boolean', defaultValue: 'true' }],
			CheckBoxField: [{ name: 'TitleLocation', kind: 'enum', defaultValue: 'Auto' }],
		});

		assert.strictEqual(defaults.Button?.DefaultButton, 'false');
		assert.strictEqual(defaults.AutoCommandBar?.Autofill, 'true');
		assert.strictEqual(
			defaults.CheckBoxField?.HorizontalStretch,
			undefined,
			'у вида без растяжения его быть не должно: по этому превью и понимает, что тянуть нечего'
		);
	});

	test('вид без свойств раскладки в умолчания не попадает', () => {
		const defaults = layoutDefaults({ Button: [{ name: 'Title', kind: 'localString' }] });

		assert.deepStrictEqual(defaults, {});
	});

	test('без словаря умолчаний нет', () => {
		assert.deepStrictEqual(layoutDefaults(), {});
	});
});

suite('Подписи кнопок по синонимам команд', () => {
	test('команда формы подписывается своим заголовком', () => {
		const titles = commandTitles({}, [{ name: 'Обновить', title: 'Обновить курсы' }]);

		assert.strictEqual(titles['Form.Command.Обновить'], 'Обновить курсы');
	});

	test('команда объекта подписывается синонимом из его структуры', () => {
		const titles = commandTitles({ commandSynonyms: { ОтветитьВсем: 'Ответить всем' } });

		assert.strictEqual(titles['Command.ОтветитьВсем'], 'Ответить всем');
	});

	test('стандартную команду формы подписывает платформа', () => {
		const titles = commandTitles({}, [], { PostAndClose: 'Провести и закрыть', Help: 'Справка' });

		assert.strictEqual(titles['Form.StandardCommand.PostAndClose'], 'Провести и закрыть');
		assert.strictEqual(titles['Form.StandardCommand.Help'], 'Справка');
	});

	test('свой заголовок команды формы сильнее подписи платформы', () => {
		const titles = commandTitles({}, [{ name: 'Записать', title: 'Сохранить' }], { Записать: 'Записать' });

		assert.strictEqual(titles['Form.Command.Записать'], 'Сохранить');
		assert.strictEqual(titles['Form.StandardCommand.Записать'], 'Записать', 'команды лежат по разным ссылкам');
	});

	test('стандартную команду таблицы подписывает свой словарь', () => {
		const titles = commandTitles({}, [], { Find: 'Найти' }, { Find: 'Расширенный поиск', Add: 'Добавить' });

		assert.strictEqual(titles['Form.Item.StandardCommand.Find'], 'Расширенный поиск');
		assert.strictEqual(titles['Form.Item.StandardCommand.Add'], 'Добавить');
		assert.strictEqual(titles['Form.StandardCommand.Find'], 'Найти', 'команда формы подписана своим');
	});

	test('имя таблицы в ключ подписи не входит', () => {
		const titles = commandTitles({}, [], {}, { Add: 'Добавить' });

		assert.deepStrictEqual(Object.keys(titles), ['Form.Item.StandardCommand.Add']);
	});

	test('без заголовков и синонимов подписей нет', () => {
		assert.deepStrictEqual(commandTitles({}, [{ name: 'Обновить' }]), {});
	});
});

suite('Стандартные команды правой части панели', () => {
	test('имя команды приходит со своей приставкой', () => {
		assert.deepStrictEqual(commandsAtRight({ atRight: ['CustomizeForm', 'Help'] }), [
			'Form.StandardCommand.CustomizeForm',
			'Form.StandardCommand.Help',
		]);
	});

	test('порядок команд сохраняется: он же порядок кнопок на панели', () => {
		assert.deepStrictEqual(commandsAtRight({ atRight: ['Help', 'CustomizeForm'] }), [
			'Form.StandardCommand.Help',
			'Form.StandardCommand.CustomizeForm',
		]);
	});

	test('без словаря правой части нет', () => {
		assert.deepStrictEqual(commandsAtRight(), []);
		assert.deepStrictEqual(commandsAtRight({ labels: { Help: 'Справка' } }), []);
	});
});

suite('Чем платформа наполняет командную панель', () => {
	const dictionary = {
		autoCommandBar: {
			CatalogObject: [{ command: 'WriteAndClose', defaultButton: true }, { command: 'Write' }, { command: 'Help' }],
			DynamicList: [{ command: 'Refresh' }, { command: 'Help' }],
		},
	};
	const form = (type: string, items: FormItemDto[] = []) => ({
		items,
		attributes: [{ name: 'Объект', main: true, type: { types: [type] } }],
	});

	test('параметр общей команды выбирается по типу с учётом ссылок и данных таблицы', () => {
		const content = {
			...form('cfg:CatalogObject.Валюты', [{ type: 'Table', name: 'Список', dataPath: 'Отбор' }]),
			attributes: [
				{ name: 'Объект', main: true, type: { types: ['cfg:CatalogObject.Валюты'] } },
				{ name: 'Отбор', type: { types: ['cfg:DynamicList'] }, mainTable: 'Catalog.Валюты' },
			],
		};
		const paths = formCommandPaths(content, { 'Объект.Наименование': ['xs:string'] },
			'CommonCommand.Проверка', ['cfg:CatalogRef.Валюты']);
		assert.deepStrictEqual(paths, ['Объект.Ref', 'Items.Список.CurrentData.Ref']);
	});

	test('кнопка наследует картинку команды формы до назначения собственной картинки', () => {
		const mail = { variant: 'common', reference: 'ЭлектронноеПисьмо' };
		const dialog = { variant: 'standard', reference: 'DialogExclamation' };
		const button = {
			type: 'Button', name: 'ОтправитьПоПочте', id: '1',
			properties: { CommandName: 'Form.Command.ОтправитьПоПочте', Representation: 'Picture' },
		};
		const commands = [{ name: 'ОтправитьПоПочте', picture: mail }];
		assert.deepStrictEqual(formButtonPictures({ items: [button], commands }).get('1'), mail);
		const own = { ...button, structuredProperties: { Picture: dialog } };
		assert.deepStrictEqual(formButtonPictures({ items: [{ type: 'ButtonGroup', items: [own] }], commands }).get('1'), dialog);
		assert.strictEqual(formButtonPictures({ items: [button], commands: [] }).size, 0);
	});

	test('у одной команды сохраняются разные группы в разделах и порядок из командного интерфейса', () => {
		const panel = 'CommonCommand._ДемоПанельОтчетовНачальнаяСтраница';
		const report = 'CommonCommand.СнимкиОтчетовДляАвтономногоРежима';
		const archive = 'CommonCommand.АрхивСообщенийОбменов';
		const { globalGroups, commandCategories } = formGlobalChoices(form('cfg:CatalogObject.Валюты', []), {}, {
			commands: [
				{ name: report, title: 'Снимки', types: [] },
				{ name: archive, title: 'Архив сообщений обменов', types: [] },
				{ name: panel, title: 'Панель', types: [] },
			],
			sections: { 'Subsystem.Отчёты': [panel] }, sectionTitles: { 'Subsystem.Отчёты': 'Отчёты' }, hierarchical: [], nonPosting: [], defined: {},
			placements: {
				Главное: { [panel]: 'NavigationPanelOrdinary', [report]: 'NavigationPanelOrdinary' },
				'Subsystem.Отчёты': { [panel]: 'ActionsPanelReports' },
			},
		});
		assert.deepStrictEqual(globalGroups.Главное, [panel, report]);
		assert.deepStrictEqual(globalGroups['Subsystem.Отчёты'], [panel]);
		assert.ok(Object.values(globalGroups).some(group => group.includes(archive)));
		assert.notStrictEqual(commandCategories['Главное:' + panel], commandCategories['Subsystem.Отчёты:' + panel]);
	});

	test('одинаковые подписи подсистем не смешивают глобальные команды и основной раздел', () => {
		const first = 'Subsystem._ДемоАнкетирование';
		const second = 'Subsystem._ДемоБизнесПроцессыИЗадачи';
		const panel = 'CommonCommand._ДемоПанельОтчетовНачальнаяСтраница';
		const report = 'CommonCommand.СнимкиОтчетовДляАвтономногоРежима';
		const { globalGroups, sectionTitles } = formGlobalChoices(form('cfg:CatalogObject.Валюты', []), {}, {
			commands: [{ name: panel, title: 'Панель', types: [] }, { name: report, title: 'Снимки', types: [] }],
			sections: { [first]: [panel], [second]: [report] },
			sectionTitles: { [first]: 'Главное', [second]: 'Главное' },
			placements: { Главное: { [panel]: 'NavigationPanelOrdinary' } },
			hierarchical: [], nonPosting: [], defined: {},
		});
		assert.deepStrictEqual(globalGroups[first], [panel]);
		assert.deepStrictEqual(globalGroups[second], [report]);
		assert.deepStrictEqual(globalGroups.Главное, [panel]);
		assert.notStrictEqual(sectionTitles[first], sectionTitles[second]);
	});

	test('глобальные команды фильтруются по типу параметра и незаписанным данным формы', () => {
		const content = form('cfg:CatalogObject.Валюты', [{ type: 'Table', name: 'БезДанных' }]);
		const result = formGlobalChoices(content, {}, {
			commands: [
				{ name: 'CommonCommand.Все', title: 'Все', types: [] },
				{ name: 'CommonCommand.Курс', title: 'Курс', types: ['cfg:DefinedType.Валюта'] },
				{ name: 'CommonCommand.Товар', title: 'Товар', types: ['cfg:CatalogRef.Товары'] },
			],
			sections: {}, sectionTitles: {}, hierarchical: [], nonPosting: [],
			defined: { 'cfg:DefinedType.Валюта': ['cfg:CatalogRef.Валюты'] },
		});
		assert.deepStrictEqual(result.parameters['CommonCommand.Курс'], ['Объект.Ref']);
		assert.deepStrictEqual(result.parameters['CommonCommand.Все'], []);
		assert.deepStrictEqual(result.globalGroups.Главное, ['CommonCommand.Все']);
		assert.ok(!Object.hasOwn(result.globalCommands, 'CommonCommand.Товар'));
	});

	test('у табличного документа свой набор команд и исключений в обоих форматах', () => {
		const spreadsheetLabels = { Print: 'Печать...', Find: 'Найти...', FixTable: 'Зафиксировать таблицу' };
		for (const type of ['SpreadSheetDocumentField', 'SpreadsheetDocumentField']) {
			const choices = formStandardChoices({
				items: [{ type, name: 'ТаблицаОтчета', dataPath: 'ТаблицаОтчета', excludedCommands: ['Find'] }],
			}, { ...dictionary, spreadsheetLabels }, {});
			assert.deepStrictEqual(Object.keys(choices).filter(key => key.startsWith('Form.Item.')), [
				'Form.Item.ТаблицаОтчета.StandardCommand.Print',
				'Form.Item.ТаблицаОтчета.StandardCommand.FixTable',
			]);
		}
	});

	test('табличная часть и таблица значений дают одинаковые действия над строками', () => {
		const choices = formStandardChoices({
			attributes: [{ name: 'Строки', type: { types: ['v8:ValueTable'] } }],
			items: [
				{ type: 'Table', name: 'Товары', dataPath: 'Объект.Товары' },
				{ type: 'Table', name: 'ТаблицаТоваров', dataPath: 'Строки' },
			],
		}, dictionary, { 'Объект.Товары': 'ObjectTablePart' });
		const commands = (name: string) => Object.keys(choices)
			.filter(key => key.startsWith('Form.Item.' + name + '.')).map(key => key.split('.').at(-1));
		assert.deepStrictEqual(commands('Товары'), commands('ТаблицаТоваров'));
		assert.ok(commands('Товары').includes('MoveUp'));
		assert.ok(!commands('Товары').includes('UnselectAll'));
		assert.ok(!commands('Товары').includes('ClearTableMarksAppearance'));
	});

	test('исключение стандартной команды таблицы не затрагивает соседнюю таблицу', () => {
		const choices = formStandardChoices({
			attributes: [{ name: 'Строки', type: { types: ['v8:ValueTable'] } }],
			items: [
				{ type: 'Table', name: 'Первая', dataPath: 'Строки', excludedCommands: ['Change', 'Add'] },
				{ type: 'Table', name: 'Вторая', dataPath: 'Строки' },
			],
		}, dictionary, {});
		assert.ok(!choices['Form.Item.Первая.StandardCommand.Change']);
		assert.ok(!choices['Form.Item.Первая.StandardCommand.Add']);
		assert.ok(choices['Form.Item.Вторая.StandardCommand.Change']);
		assert.ok(!choices['Form.Item.Вторая.StandardCommand.Edit']);
		assert.ok(choices['Form.Item.Первая.StandardCommand.MoveUp']);
	});

	test('предпросмотр получает длину номера у документа, а длину кода у источника списка', () => {
		const fields = standardPreviewFields({ attributes: [
			{ name: 'Объект', type: { types: ['cfg:DocumentObject.Заказ'] } },
			{ name: 'Список', mainTable: 'Catalog.Валюты' },
		] }, { 'Список.Parent': ['cfg:CatalogRef.Другой'] }, new Map([
			['Document.Заказ', { numberLength: 11 }],
			['Catalog.Валюты', { codeLength: '9', hierarchical: true }],
		]));
		assert.deepStrictEqual(fields.dataPathWidths, { 'Объект.Number': 11, 'Список.Code': 9 });
		assert.deepStrictEqual(fields.dataPathTypes['Список.Parent'], ['cfg:CatalogRef.Другой']);
	});

	test('распределённая ИБ и исключения определяют доступность команд обмена', () => {
		const content = {
			attributes: [{ name: 'Список', main: true, type: { types: ['cfg:DynamicList'] }, mainTable: 'ExchangePlan._ДемоОбменВРаспределеннойИнформационнойБазе' }],
			items: [{ type: 'Table', name: 'Список', dataPath: 'Список' }],
			excludedCommands: ['ReadChanges', 'WriteChanges'],
		};
		const tables = { Список: 'DynamicList' };
		const normal = formStandardChoices(content, dictionary, tables, { distributedInfoBase: false });
		assert.ok(!normal['Form.StandardCommand.CreateInitialImage']);
		const distributed = formStandardChoices(content, dictionary, tables, { distributedInfoBase: true });
		assert.ok(distributed['Form.StandardCommand.CreateInitialImage']);
		assert.ok(!distributed['Form.StandardCommand.ReadChanges']);
		const all = formStandardChoices(content, dictionary, tables, { distributedInfoBase: true }, true);
		assert.ok(all['Form.StandardCommand.ReadChanges']);
		assert.ok(all['Form.StandardCommand.WriteChanges']);
	});

	test('запрет проведения и отсутствие иерархии ограничивают доступные команды', () => {
		const doc = form('cfg:DocumentObject.Заказ');
		const disabled = formStandardChoices(doc, dictionary, {}, { posting: false });
		assert.ok(disabled['Form.StandardCommand.WriteAndClose']);
		assert.ok(!disabled['Form.StandardCommand.Post']);
		const buttons = autoCommandBarButtons(doc, {
			autoCommandBar: { DocumentObject: [{ command: 'PostAndClose' }, { command: 'Post' }, { command: 'Write' }] },
		}, false, { posting: false });
		assert.ok(buttons.some((button) => button.command === 'WriteAndClose'));
		assert.ok(buttons.every((button) => disabled['Form.StandardCommand.' + button.command]));
		assert.ok(formStandardChoices(doc, dictionary, {}, { posting: true })['Form.StandardCommand.Post']);
		const list = {
			attributes: [{ name: 'Список', main: true, type: { types: ['cfg:DynamicList'] }, mainTable: 'Catalog.Валюты' }],
			items: [{ type: 'Table', name: 'Валюты', dataPath: 'Список' }],
		};
		assert.ok(!formStandardChoices({ attributes: list.attributes }, dictionary, {})['Form.StandardCommand.Refresh']);
		const url = 'Form.StandardCommand.GetURL';
		assert.ok(formStandardChoices(list, dictionary, {})[url]);
		const hidden = { ...list, items: [{ ...list.items[0], properties: { AllowGettingCurrentRowURL: 'false' } }] };
		const restricted = formStandardChoices(hidden, dictionary, { Список: 'DynamicList' });
		assert.ok(!restricted[url]);
		assert.ok(!restricted['Form.Item.Валюты.StandardCommand.GetURL']);
		const folder = 'Form.StandardCommand.CreateFolder';
		assert.ok(!formStandardChoices(list, dictionary, {}, { hierarchical: false })[folder]);
		assert.ok(formStandardChoices(list, dictionary, {}, { hierarchical: true })[folder]);
	});

	test('запись регистра можно скопировать, бизнес-процесс можно стартовать и закрыть', () => {
		const record = formStandardChoices(form('cfg:InformationRegisterRecordManager.Курсы'), dictionary, {});
		assert.ok(record['Form.StandardCommand.Copy']);
		assert.ok(!record['Form.StandardCommand.ShowInList']);
		const bp = formStandardChoices(form('cfg:BusinessProcessObject.Заказ'), dictionary, {});
		assert.ok(bp['Form.StandardCommand.StartAndClose']);
		assert.ok(!bp['Form.StandardCommand.WriteAndClose']);
	});

	test('кнопки создания берут виды документов из журнала своего списка и хранят выбор независимо', () => {
		const { documents, buttons, mainTable }: { documents: string[]; buttons: FormItemDto[]; mainTable: string } =
			JSON.parse(fs.readFileSync(fixturePath('metadata', 'journal-commands.json'), 'utf8'));
		const lists = {
			attributes: [{ name: 'Основной', main: true, mainTable }, { name: 'Другой', mainTable: 'DocumentJournal.Взаимодействия' }],
			items: [{ type: 'Table', name: 'Список', dataPath: 'Основной' }],
		};
		const journals = new Map([[mainTable, documents], ['DocumentJournal.Взаимодействия', ['Встреча']]]);
		const parameters = buttons.map((button) => {
			const choices = commandDocuments(lists, button.properties?.CommandName, journals);
			const state = formItemProperties(button, undefined, false, undefined, [], undefined, choices);
			const parameter = state.groups.flatMap((group) => group.rows).find((row) => row.key === 'Parameter');
			assert.ok(parameter && !parameter.readonly);
			assert.deepStrictEqual(parameter.options?.map((option) => option.value), ['', ...documents]);
			return parameter.value;
		});
		assert.deepStrictEqual(parameters, ['_ДемоЗаказПокупателя', 'Анкета', 'Встреча']);
		lists.items[0].dataPath = 'Другой';
		assert.deepStrictEqual(commandDocuments(lists, buttons[0].properties?.CommandName, journals), documents);
		assert.deepStrictEqual(commandDocuments(lists, buttons[1].properties?.CommandName, journals), ['Встреча']);
		assert.deepStrictEqual(commandDocuments(lists, 'Form.StandardCommand.Create', journals), []);
	});

	test('команды списка и таблицы учитывают вид регистра и подчинение регистратору', () => {
		const list = (mainTable: string, context = {}) => formStandardChoices({
			attributes: [{ name: 'Список', main: true, type: { types: ['cfg:DynamicList'] }, mainTable }],
			items: [{ type: 'Table', name: 'Строки', dataPath: 'Список' }],
		}, dictionary, { Список: 'DynamicList' }, context);
		const info = list('InformationRegister.Курсы', { periodic: true });
		const nonPeriodic = list('InformationRegister.Состояния', { periodic: false });
		const subordinate = list('InformationRegister.Остатки', { subordinate: true });
		const ledger = list('AccountingRegister.Проводки');
		const journals = new Map([['DocumentJournal.ВсеДокументы', ['Анкета', 'Встреча']], ['DocumentJournal.Заказы', ['Заказ']]]);
		const journal = list('DocumentJournal.ВсеДокументы', { journals });
		const single = list('DocumentJournal.Заказы', { journals });
		for (const scope of ['Form.StandardCommand.', 'Form.Item.Строки.StandardCommand.']) {
			assert.ok(info[scope + 'SetDateInterval']);
			assert.ok(!nonPeriodic[scope + 'SetDateInterval']);
			assert.ok(info[scope + 'Create']);
			assert.ok(!subordinate[scope + 'Create']);
			assert.ok(!ledger[scope + 'Delete']);
			assert.ok(ledger[scope + 'Change']);
			assert.ok(ledger[scope + 'SetDateInterval']);
			assert.ok(journal[scope + 'Post']);
			assert.ok(journal[scope + 'CreateByParameter']);
			assert.ok(!single[scope + 'CreateByParameter']);
		}
	});

	test('режим выбора и исключения формы не меняют доступность команд самой таблицы', () => {
		const choices = formStandardChoices({
			attributes: [{ name: 'Список', main: true, type: { types: ['cfg:DynamicList'] }, mainTable: 'Catalog._ДемоБанковскиеСчета' }],
			items: [{ type: 'Table', name: 'Список', dataPath: 'Список', properties: { ChoiceMode: 'true' } }],
			excludedCommands: ['Create', 'Copy', 'Delete', 'Yes', 'Retry'],
		}, dictionary, { Список: 'DynamicList' });
		assert.ok(choices['Form.StandardCommand.Choose']);
		assert.ok(choices['Form.Item.Список.StandardCommand.Choose']);
		assert.ok(choices['Form.Item.Список.StandardCommand.Create']);
		assert.ok(!choices['Form.StandardCommand.Create']);
		assert.ok(!choices['Form.StandardCommand.Yes']);
		assert.ok(!choices['Form.StandardCommand.Retry']);
	});

	test('задача, отчёт и узел плана обмена предлагают команды своих видов', () => {
		const task = formStandardChoices(form('cfg:TaskObject.ЗадачаИсполнителя'), dictionary, {});
		assert.ok(task['Form.StandardCommand.Activate']);
		assert.ok(task['Form.StandardCommand.ExecuteAndClose']);
		assert.ok(!task['Form.StandardCommand.WriteAndClose']);
		const report = formStandardChoices(form('cfg:ReportObject.Анализ'), dictionary, {});
		assert.ok(report['Form.StandardCommand.ClearChartAppearance']);
		assert.ok(report['Form.StandardCommand.ChangeSettingsStructure']);
		assert.ok(!report['Form.StandardCommand.Post']);
		const plan = formStandardChoices(form('cfg:ExchangePlanObject.Обмен'), dictionary, {});
		assert.ok(plan['Form.StandardCommand.WriteAndClose']);
		assert.ok(!plan['Form.StandardCommand.CreateInitialImage']);
		const node = form('cfg:ExchangePlanObject.Обмен');
		const context = { distributedInfoBase: true };
		const distributed = formStandardChoices(node, dictionary, {}, context);
		const commands = ['WriteChanges', 'ReadChanges', 'CreateInitialImage'];
		for (const name of commands) { assert.ok(distributed['Form.StandardCommand.' + name]); }
		const bar = { autoCommandBar: { ExchangePlanObject: commands.map(command => ({ command })) } };
		assert.deepStrictEqual(autoCommandBarButtons(node, bar), []);
		const limited = { ...node, excludedCommands: ['ReadChanges'] };
		assert.deepStrictEqual(autoCommandBarButtons(limited, bar, true, context).map(button => button.command),
			['WriteChanges', 'CreateInitialImage']);
	});

	test('вторую кнопку и команду таблицы можно разместить независимо от автозаполнения', () => {
		const content = form('cfg:CatalogObject.Валюты', [
			{ type: 'Button', properties: { CommandName: 'Form.StandardCommand.Write' } },
			{ type: 'Table', name: 'Позиции', dataPath: 'Объект.Позиции' },
		]);
		const choices = formStandardChoices(content, {
			...dictionary, tableCommandBar: { ObjectTablePart: [{ command: 'Add' }, { representation: 'Picture' }] },
		}, { 'Объект.Позиции': 'ObjectTablePart' });
		assert.ok(choices['Form.StandardCommand.Write']);
		assert.ok(choices['Form.StandardCommand.Copy']);
		assert.ok(!choices['Form.StandardCommand.Post']);
		assert.ok(choices['Form.Item.Позиции.StandardCommand.Add']);
		assert.ok(!choices['Form.Item.Позиции.StandardCommand.undefined']);
		assert.ok(!autoCommandBarButtons(content, dictionary).some((item) => item.command === 'Write'));
	});

	test('вид берётся из типа главного реквизита', () => {
		assert.strictEqual(mainAttributeKind(form('cfg:CatalogObject.Валюты')), 'CatalogObject');
		assert.strictEqual(mainAttributeKind(form('cfg:DynamicList')), 'DynamicList');
	});

	test('без главного реквизита вида нет', () => {
		assert.strictEqual(mainAttributeKind({}), '');
		assert.strictEqual(mainAttributeKind({ attributes: [{ name: 'Список' }] }), '');
	});

	test('набор идёт по виду главного реквизита', () => {
		const buttons = autoCommandBarButtons(form('cfg:CatalogObject.Валюты'), dictionary);

		assert.deepStrictEqual(
			buttons.map((button) => button.command),
			['WriteAndClose', 'Write', 'Help']
		);
	});

	test('команда, положенная кнопкой формы, из набора выпадает', () => {
		const items = [
			{
				type: 'AutoCommandBar',
				items: [{ type: 'Button', properties: { CommandName: 'Form.StandardCommand.Write' } }],
			},
		];
		const buttons = autoCommandBarButtons(form('cfg:CatalogObject.Валюты', items), dictionary);

		assert.deepStrictEqual(
			buttons.map((button) => button.command),
			['WriteAndClose', 'Help']
		);
	});

	test('без справочной информации у объекта справки в наборе нет', () => {
		const buttons = autoCommandBarButtons(form('cfg:CatalogObject.Валюты'), dictionary, false);

		assert.deepStrictEqual(
			buttons.map((button) => button.command),
			['WriteAndClose', 'Write']
		);
	});

	test('неизвестный ответ про справку её оставляет', () => {
		const buttons = autoCommandBarButtons(form('cfg:CatalogObject.Валюты'), dictionary, undefined);

		assert.ok(buttons.some((button) => button.command === 'Help'));
	});

	test('у формы списка справка остаётся и без справочной информации объекта', () => {
		const buttons = autoCommandBarButtons(form('cfg:DynamicList'), dictionary, false);

		assert.deepStrictEqual(
			buttons.map((button) => button.command),
			['Refresh', 'Help']
		);
	});

	test('снятый вид отличается от неснятого и с пустым набором', () => {
		assert.strictEqual(knowsAutoCommandBar(form('cfg:CatalogObject.Валюты'), dictionary), true);
		assert.strictEqual(knowsAutoCommandBar(form('cfg:TaskObject.Задача'), dictionary), false);
		assert.strictEqual(knowsAutoCommandBar(form('cfg:CatalogObject.Валюты')), false);
	});

	test('неснятый вид набора не имеет', () => {
		assert.deepStrictEqual(autoCommandBarButtons(form('cfg:TaskObject.Задача'), dictionary), []);
		assert.deepStrictEqual(autoCommandBarButtons(form('cfg:CatalogObject.Валюты')), []);
	});
});

suite('Вид данных таблицы', () => {
	const structure = {
		internalName: 'Подразделения',
		tabularSections: [{ name: 'Сотрудники' }, { name: 'Контакты' }],
	};
	const main = [{ name: 'Объект', main: true, type: { types: ['cfg:CatalogObject.Подразделения'] } }];

	test('табличная часть объекта опознаётся по структуре', () => {
		assert.deepStrictEqual(tableDataKinds(structure, 'Объект', main), {
			'Объект.Сотрудники': 'ObjectTablePart',
			'Объект.Контакты': 'ObjectTablePart',
		});
	});

	test('без главного реквизита видов нет', () => {
		assert.deepStrictEqual(tableDataKinds(structure, '', main), {});
	});

	test('список над другим объектом видов не даёт', () => {
		const list = [{ name: 'Список', main: true, mainTable: 'Справочник.Валюты' }];

		assert.deepStrictEqual(tableDataKinds(structure, 'Список', list), {});
	});

	test('объект без табличных частей видов не даёт', () => {
		assert.deepStrictEqual(tableDataKinds({ internalName: 'Подразделения' }, 'Объект', main), {});
	});

	test('динамический список опознаётся по типу реквизита формы', () => {
		const list = [{ name: 'Список', main: true, type: { types: ['cfg:DynamicList'] } }];

		assert.deepStrictEqual(tableDataKinds({}, 'Список', list), { 'Список': 'DynamicList' });
	});

	test('список рядом с объектом не мешает табличным частям', () => {
		const attributes = [...main, { name: 'Связанные', type: { types: ['cfg:DynamicList'] } }];

		assert.deepStrictEqual(tableDataKinds(structure, 'Объект', attributes), {
			'Связанные': 'DynamicList',
			'Объект.Сотрудники': 'ObjectTablePart',
			'Объект.Контакты': 'ObjectTablePart',
		});
	});
});

suite('Редактор формы: свойства словаря', () => {
	test('записанное свойство без описания видно, но закрыто для записи', () => {
		const state = formItemProperties({ id: '1', type: 'InputField', properties: { Width: '12' } }, { InputField: [] });
		const width = state.groups.flatMap((group) => group.rows).find((row) => row.key === 'Width');
		assert.strictEqual(width?.value, '12');
		assert.strictEqual(width?.readonly, true);
	});

	test('имя элемента правится через структурную операцию, а идентификатор только показывается', () => {
		const state = formItemProperties({ id: '1', type: 'InputField', name: 'Поле' }, {
			InputField: [{ name: 'name', kind: 'string', attribute: true }, { name: 'id', kind: 'number', attribute: true }],
		});
		const rows = state.groups.flatMap((group) => group.rows);
		assert.strictEqual(rows.find((row) => row.key === 'name')?.value, 'Поле');
		assert.strictEqual(rows.find((row) => row.key === 'name')?.readonly, false);
		assert.strictEqual(rows.find((row) => row.key === 'id')?.readonly, true);
	});
});

suite('Редактор формы: размещение и запись', () => {
	test('страницы и таблицы принимают только подходящие элементы', () => {
		assert.strictEqual(itemFits('InputField', { type: 'Pages' }), false);
		assert.strictEqual(itemFits('Page', { type: 'Pages' }), true);
		assert.strictEqual(itemFits('Page'), false);
		assert.strictEqual(itemFits('Table', { type: 'ColumnGroup' }), false);
		assert.strictEqual(itemFits('CheckBoxField', { type: 'Table' }), true);
	});

	test('каталог схемы разрешает вложение в командную панель формы', () => {
		const { items: [bar], catalog } = currencyListForm();
		const button = catalog.find((kind) => kind.type === 'Button')!;
		const field = catalog.find((kind) => kind.type === 'InputField')!;
		assert.strictEqual(canChangeStructure(bar), false);
		assert.strictEqual(canContain(bar, catalog), true);
		assert.strictEqual(acceptsFormItem(button, bar), true);
		assert.strictEqual(acceptsFormItem(field, bar), false);
		assert.strictEqual(acceptsFormItem(button, { type: 'Pages' }), false);
	});

	test('изменение допустимой длины реквизита формы не ограничивает строку десятью символами', () => {
		const type = { types: ['xs:string'] };
		assert.deepStrictEqual(editedFormValueType(type, { 'stringQualifiers.allowedLength': 'VARIABLE' }), {
			...type, stringQualifiers: { length: '0', allowedLength: 'VARIABLE' },
		});
	});

	test('правка квалификатора сохраняет остальные части составного типа', () => {
		const type = {
			types: ['xs:string', 'xs:decimal'], typeSets: ['cfg:DefinedType.Товар'],
			stringQualifiers: { length: '100', allowedLength: 'FIXED' },
			numberQualifiers: { digits: '12', fractionDigits: '2', allowedSign: 'ANY' },
		};
		assert.deepStrictEqual(editedFormValueType(type, { 'numberQualifiers.fractionDigits': '3' }), {
			...type, numberQualifiers: { ...type.numberQualifiers, fractionDigits: '3' },
		});
		assert.strictEqual(editedFormValueType(type, { title: 'Заголовок' }), undefined);
		assert.throws(() => editedFormValueType(type, { 'numberQualifiers.digits': '1' }), /разрядность/);
	});

	test('удаление данных включает только связанные элементы и не дублирует потомков', () => {
		const { items } = currencyListForm();
		assert.deepStrictEqual(formItemsUsingData(items, 'attributes', 'Список'), ['25']);
		assert.deepStrictEqual(formItemsUsingData(items, 'attributes', 'Список.Наименование'), ['32']);
		assert.deepStrictEqual(formItemsUsingData(items, 'commands', 'ПодборИзКлассификатора'), ['44']);
		assert.deepStrictEqual(formItemsUsingData(items, 'parameters', 'Список'), []);
	});

	test('имя нового элемента учитывает совпадение без регистра', () => {
		assert.strictEqual(nextFormName('Группа', ['группа1', 'Группа3']), 'Группа2');
		assert.strictEqual(formNameConflict('поле', ['Поле', 'Другое'], 'Другое'), true);
		assert.strictEqual(formNameConflict('поле', ['Поле', 'Другое'], 'Поле'), false);
	});

	test('замена сохраняет CRLF и содержимое вокруг изменённого свойства', () => {
		const before = '\ufeff<Form>\r\n\t<Title>Валюты</Title>\r\n</Form>';
		const after = before.replace('Валюты', 'Валюты ✨');
		const edit = formTextChange(before, after);
		assert.strictEqual(edit.text, ' ✨');
		assert.strictEqual(edit.start, edit.end);
		assert.strictEqual(before.slice(0, edit.start) + edit.text + before.slice(edit.end), after);
	});

	test('словарь значений использует только объявленные ключи', () => {
		assert.strictEqual(propertyLabel('constructor'), 'constructor');
		assert.strictEqual(enumValueLabel('TitleLocation', 'toString'), 'toString');
	});
});
