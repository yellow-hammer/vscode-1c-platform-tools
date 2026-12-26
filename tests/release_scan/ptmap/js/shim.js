// Прослойка между расширением и редактором: записывает окна и вопросы, отвечает на них по сценарию, запоминает деревья панелей.
// Код расширения не меняется: подменяется только объект vscode, который оно получает.
const Module = require('module'), path = require('path');
const map = globalThis.__map ??= { ui: [], answers: [], trees: {}, views: {} };
const load = Module._load; let proxy;
const text = (x) => typeof x === 'string' ? x : x?.label ?? x?.title ?? '';
function wrap(v) {
	const win = {}, ask = (kind, said, options, blocks, pick) => {
		const rec = { kind, text: said || '', options: options.map(text) }; map.ui.push(rec);
		const i = map.answers.findIndex((a) => (!a.kind || a.kind === kind) && (!a.text || new RegExp(a.text).test(rec.text)));
		if (i < 0) { if (!map.nobody || !blocks) return undefined; map.stuck = Date.now(); return new Promise(() => {}); }   // у экрана никого нет: ответа не будет
		const [a] = map.answers.splice(i, 1); rec.answer = a.value; return pick(a.value);
	};
	for (const k of ['Information', 'Warning', 'Error']) win[`show${k}Message`] = async (m, ...z) => { const o = z.filter((x) => typeof x === 'string' || x?.title); const d = z.find((x) => x?.modal); return ask(k + (d ? 'Modal' : ''), m + (d?.detail ? '\n' + d.detail : ''), o, o.length > 0 || !!d, (a) => o.find((x) => text(x) === a)); };
	win.showQuickPick = async (items, o) => { const all = await items; const hit = (x, a) => [].concat(a).some((y) => new RegExp(y).test(text(x))); return ask('QuickPick', o?.title || o?.placeHolder, all, true, (a) => o?.canPickMany ? all.filter((x) => hit(x, a)) : all.find((x) => hit(x, a))); };
	win.showInputBox = async (o) => ask('InputBox', [o?.title, o?.prompt].filter(Boolean).join(': '), [], true, async (a) => { const e = await o?.validateInput?.(a); if (e) { map.ui.push({ kind: 'InputError', text: text(e) || e.message, options: [] }); return undefined; } return a; });
	win.showOpenDialog = async (o) => ask('OpenDialog', o?.title || o?.openLabel, [], true, (a) => [].concat(a).map((x) => v.Uri.file(x)));
	win.showSaveDialog = async (o) => ask('SaveDialog', o?.title || o?.saveLabel, [], true, (a) => v.Uri.file(a));
	win.createQuickPick = () => {
		const q = v.window.createQuickPick(), on = {}; const ev = (n) => (f) => { (on[n] ??= []).push(f); return { dispose() {} }; };
		let shown = false;
		return new Proxy(q, {
			get: (x, p) => p === 'onDidAccept' || p === 'onDidHide' || p === 'onDidChangeSelection' || p === 'onDidTriggerButton' || p === 'onDidTriggerItemButton' ? ev(p) : p === 'show' ? () => {
				if (shown) return; shown = true;
				setTimeout(() => { const a = ask('QuickPick', x.title || x.placeholder, [...x.items], true, (y) => ({ y })); if (a?.y !== undefined) { x.selectedItems = x.items.filter((i) => [].concat(a.y).some((z) => new RegExp(z).test(text(i)))); (on.onDidChangeSelection || []).forEach((f) => f(x.selectedItems)); (on.onDidAccept || []).forEach((f) => f()); } else if (a === undefined) (on.onDidHide || []).forEach((f) => f()); }, 50);
			} : p === 'hide' ? () => { (on.onDidHide || []).forEach((f) => f()); } : typeof x[p] === 'function' ? x[p].bind(x) : x[p],
			set: (x, p, y) => { x[p] = y; return true; },
		});
	};
	win.createTerminal = (...a) => {
		const o = typeof a[0] === 'object' ? a[0] : { name: a[0], shellPath: a[1], shellArgs: a[2] }; const rec = { kind: 'Terminal', text: o.name || '', options: [], sent: [] }; map.ui.push(rec);
		const t = v.window.createTerminal(...a); return new Proxy(t, { get: (x, p) => p === 'sendText' ? (s, n) => { rec.sent.push(s); return t.sendText(s, n); } : typeof x[p] === 'function' ? x[p].bind(x) : x[p] });
	};
	win.registerTreeDataProvider = (id, p) => { map.trees[id] = p; return v.window.registerTreeDataProvider(id, p); };
	win.createTreeView = (id, o) => { map.trees[id] = o.treeDataProvider; return v.window.createTreeView(id, o); };
	win.registerWebviewViewProvider = (id, p, o) => { map.views[id] = p; return v.window.registerWebviewViewProvider(id, p, o); };
	const over = (x, y) => new Proxy(x, { get: (z, p) => p in y ? y[p] : z[p] });
	const root = { window: over(v.window, win), env: over(v.env, { openExternal: async (u) => { map.ui.push({ kind: 'Browser', text: String(u), options: [] }); return true; } }), tests: over(v.tests, { createTestController: (...a) => map.tests = v.tests.createTestController(...a) }) };
	return over(v, root);
}
Module._load = function (r, parent, ...z) {
	const m = load.call(this, r, parent, ...z);
	return r === 'vscode' && parent?.filename?.startsWith(path.join(__dirname, 'out')) ? proxy ??= wrap(m) : m;
};
module.exports = require('./out/extension.js');
