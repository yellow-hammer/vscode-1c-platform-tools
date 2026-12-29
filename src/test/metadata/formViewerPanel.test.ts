import * as assert from 'assert';
import * as path from 'path';
import * as fs from 'node:fs';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import {
	findHandlerLine,
	formItemProperties,
	dataPathTitles,
	dataPathTypes,
	commandTitles,
	commandsAtRight,
	autoCommandBarButtons,
	mainAttributeKind,
	knowsAutoCommandBar,
	tableDataKinds,
	layoutDefaults,
} from '../../features/metadata/formViewerPanel';
import type { FormItemDto } from '../../features/metadata/formViewerPanel';
import {
	acceptsFormItem, canChangeStructure, canContain, editedFormValueType, formItemsUsingData, formNameConflict, formTextChange, itemFits,
	formDataProperties, formTypeLabel, formValueTypeOptions, nextFormName, resolvePlacement, type FormItemKindOption,
} from '../../features/metadata/formEditing';
import { enumValueLabel, propertyLabel } from '../../features/metadata/formItemPropertySpec';

function currencyListForm(): { items: FormItemDto[]; catalog: FormItemKindOption[] } {
	return JSON.parse(fs.readFileSync(fixturePath('metadata', 'currency-list-form.json'), 'utf8'));
}

suite('Порядок элементов формы', () => {
	const content = currencyListForm();
	const { catalog } = content;
	const [, bar, table] = content.items;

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

	function renderForm(content: { items: FormItemDto[] }) {
		class Element extends EventTarget {
			className = '';
			classList = { contains: (name: string) => this.className.split(' ').includes(name), add: (name: string) => { this.className += ' ' + name; }, remove() {}, toggle() {} };
			style = {
				width: '',
				values: new Map<string, string>(),
				setProperty(name: string, value: string) { this.values.set(name, value); },
			};
			dataset: Record<string, string> = {};
			draggable = false;
			children: Element[] = [];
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
			querySelectorAll() { return []; }
			querySelector() { return new Element(); }
			scrollIntoView() {}
			setAttribute() {}
			removeAttribute() {}
			toggleAttribute() {}
			find(item: FormItemDto): Element | undefined {
				return this.dataset.dropItem === item.id ? this : this.children.map(child => child.find(item)).find(Boolean);
			}
		}

		const hosts = Object.fromEntries([...read('form-viewer.html').matchAll(/id="(\w+)"/g)].map(([, id]) => [id, new Element()]));
		const document = Object.assign(new Element(), {
			createElement: () => new Element(),
			getElementById: (id: string) => hosts[id],
		});
		const messages: unknown[] = [];
		const window = Object.assign(new EventTarget(), { __FORM_DATA__: { content, version: 1 } });
		const script = new Function('window', 'document', 'acquireVsCodeApi', 'getComputedStyle', read('form-viewer.js'));
		script(window, document, () => ({ postMessage: (message: unknown) => messages.push(message) }),
			(node: Element) => ({ display: node.classList.contains('pv-table-head') ? 'flex' : 'block', flexDirection: 'row' }));

		return { hosts, messages, window };
	}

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

	test('перенос из дерева и превью учитывает расположение колонок и запрещает перенос в потомка', () => {
		const content = currencyListForm();
		const [attached, , table] = content.items;
		const [first, second] = table.items!.filter(canChangeStructure);
		const { hosts, messages, window } = renderForm(content);
		const { preview, formElementItems } = hosts;
		function move(source: ReturnType<typeof preview.find>, to: FormItemDto, clientX: number, clientY: number) {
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
			window.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'operationDone' } }));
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

	test('ширину колонки подписей отмеряет скрипт, а не стили', () => {
		const css = read('form-viewer.css');
		const rules = [...css.matchAll(/\.pv-label(?![\w-])[^{]*\{([^}]*)\}/g)].map((match) => match[1]);
		assert.ok(rules.length > 0, 'оформление подписи не разобрано');

		// Ширина колонки зависит от самой длинной подписи соседей, поэтому в стилях её быть не может.
		const fixed = rules.filter((rule) => /(?:min-)?width\s*:/.test(rule));
		assert.deepStrictEqual(fixed, [], 'постоянная ширина подписи разъезжается с шириной колонки');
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
