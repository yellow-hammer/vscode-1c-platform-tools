import * as vscode from 'vscode';
import type { FormAttributeDto, FormItemDto, FormValueType } from './formViewerPanel';

export interface FormDataNode {
	path: string;
	name: string;
	title?: string;
	type?: FormValueType;
	attribute?: boolean;
	main?: boolean;
	children: FormDataNode[];
}

/** Одно дерево для выбора привязки и страницы реквизитов. */
export function formDataTree(attributes: readonly FormAttributeDto[], items: readonly FormItemDto[],
	titles: Record<string, string>, types: Record<string, string[]>, tables: Record<string, string>,
	queryFields?: (query: string) => string[]): FormDataNode[] {
	const roots: FormDataNode[] = [];
	const nodes = new Map<string, FormDataNode>();
	function ensure(path: string): FormDataNode {
		const known = nodes.get(path);
		if (known) { return known; }
		const at = path.lastIndexOf('.');
		const node: FormDataNode = { path, name: path.slice(at + 1), title: Object.hasOwn(titles, path) ? titles[path] : undefined,
			type: { types: Object.hasOwn(types, path) ? types[path] : undefined }, children: [] };
		const siblings = at < 0 ? roots : ensure(path.slice(0, at)).children;
		siblings.push(node);
		nodes.set(path, node);
		return node;
	}
	function add(entry: FormAttributeDto, prefix = ''): void {
		if (!entry.name) { return; }
		const node = ensure(prefix + entry.name);
		Object.assign(node, { attribute: true, main: entry.main, type: entry.type, title: entry.title || node.title });
		entry.columns?.forEach((column) => add(column, node.path + '.'));
	}
	attributes.forEach((entry) => add(entry));
	const customFields = new Map<string, Set<string>>();
	for (const attr of attributes) {
		if (attr.name && attr.dynamicList?.customQuery && attr.dynamicList.queryText && queryFields) {
			const fields = queryFields(attr.dynamicList.queryText);
			if (fields.length) {
				customFields.set(attr.name, new Set(fields));
				for (const field of fields) { ensure(attr.name + '.' + field); }
			}
		}
	}
	function addKnown(path: string): void {
		const [root, field] = path.split('.');
		const allowed = customFields.get(root);
		if (nodes.has(root) && (!field || !allowed || allowed.has(field))) {
			ensure(path);
		}
	}
	[...Object.keys(titles), ...Object.keys(types), ...Object.keys(tables)].forEach(addKnown);
	function addBindings(entries: readonly FormItemDto[]): void {
		for (const item of entries) {
			if (item.dataPath) { addKnown(item.dataPath); }
			if (item.items) { addBindings(item.items); }
		}
	}
	addBindings(items);
	return roots;
}

interface PathChoice extends vscode.QuickPickItem { path: string }

/** Раскрытие ветвей и поиск по полному пути. Ввод в строке поиска лишь фильтрует реквизиты. */
export function pickFormDataPath(roots: readonly FormDataNode[], current: string, clear: boolean): Promise<string | undefined> {
	const picker = vscode.window.createQuickPick<PathChoice>();
	picker.title = 'Путь к данным';
	picker.placeholder = 'Поиск реквизита формы';
	picker.matchOnDescription = true;
	const expanded = new Set<string>();
	for (let prefix = current; prefix.includes('.');) {
		prefix = prefix.slice(0, prefix.lastIndexOf('.'));
		expanded.add(prefix);
	}
	function render(active: string): void {
		const rows: PathChoice[] = [];
		const searching = Boolean(picker.value.trim());
		function visit(node: FormDataNode, depth: number, parentLabel: string): void {
			const open = expanded.has(node.path);
			const branch = node.children.length > 0;
			const label = node.attribute ? node.name : node.title || node.name;
			const pathLabel = parentLabel ? parentLabel + '.' + label : label;
			rows.push({ path: node.path, label: searching ? pathLabel : '　'.repeat(depth) + label,
				description: node.title !== label ? node.title : undefined,
				alwaysShow: searching && node.path.toLocaleLowerCase().includes(picker.value.trim().toLocaleLowerCase()),
				buttons: branch && !searching ? [{ iconPath: new vscode.ThemeIcon(open ? 'chevron-down' : 'chevron-right'),
					tooltip: open ? 'Свернуть' : 'Развернуть' }] : undefined });
			if (searching || open) { node.children.forEach((child) => visit(child, depth + 1, pathLabel)); }
		}
		roots.forEach((node) => visit(node, 0, ''));
		if (clear) { rows.push({ path: '', label: 'Снять привязку' }); }
		picker.items = rows;
		picker.activeItems = rows.filter((row) => row.path === active);
	}
	return new Promise((resolve) => {
		const subscriptions = [
			picker.onDidChangeValue(() => render(picker.activeItems[0]?.path || current)),
			picker.onDidTriggerItemButton(({ item }) => {
				if (expanded.has(item.path)) { expanded.delete(item.path); } else { expanded.add(item.path); }
				render(item.path);
			}),
			picker.onDidAccept(() => {
				const selected = picker.selectedItems[0];
				if (selected) { resolve(selected.path); picker.hide(); }
			}),
			picker.onDidHide(() => { resolve(undefined); subscriptions.forEach((s) => s.dispose()); picker.dispose(); }),
		];
		render(current);
		picker.show();
	});
}
