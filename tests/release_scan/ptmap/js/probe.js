// Расширение-зонд: выполняет в редакторе код, который прислал сканер. Слушает только 127.0.0.1 и требует ключ.
const net = require('net'), fs = require('fs'), vscode = require('vscode');
const Fn = Object.getPrototypeOf(async function () {}).constructor;
const map = globalThis.__map ??= { ui: [], answers: [], trees: {}, views: {} };
const label = (t) => typeof t.label === 'string' ? t.label : t.label?.label ?? (t.resourceUri ? t.resourceUri.path.split('/').pop() : '');
map.walk = async (id, depth = 9, max = 20000) => {
	const p = map.trees[id], out = [];
	if (!p) return null;
	map.nodes = [];
	const go = async (el, d) => {
		for (const c of await p.getChildren(el) || []) {
			if (out.length >= max) return;
			const t = await p.getTreeItem(c);
			map.nodes.push(c);
			out.push({ n: out.length, d, l: label(t), desc: t.description, ctx: t.contextValue || '', open: t.collapsibleState, cmd: t.command?.command, uri: t.resourceUri?.fsPath, tip: typeof t.tooltip === 'string' ? t.tooltip : t.tooltip?.value });
			if (t.collapsibleState && d < depth) await go(c, d + 1);
		}
	};
	await go(undefined, 0);
	return out;
};
map.testItems = () => {
	const out = [], go = (items, d) => items.forEach((i) => { out.push({ d, id: i.id, l: i.label, uri: i.uri?.fsPath, line: i.range ? i.range.start.line + 1 : undefined, tags: i.tags.map((t) => t.id) }); go(i.children, d + 1); });
	if (map.tests) go(map.tests.items, 0);
	return out;
};
map.channel = (path, message) => new Promise((ok, no) => {
	const s = net.connect(path, () => s.write(JSON.stringify(message) + '\n')); let b = '';
	s.setEncoding('utf8'); s.on('error', no); s.on('data', (x) => { b += x; const i = b.indexOf('\n'); if (i >= 0) { s.destroy(); ok(JSON.parse(b.slice(0, i))); } });
});
// Запрос в канал окна. Если команда открыла окно с вопросом и ждёт его, ответа не дождаться: так и отвечаем.
map.ask = async (path, message, limit) => {
	map.stuck = 0;
	let done; map.channel(path, message).then((r) => done = { r }, (e) => done = { r: { error: { message: String(e) } } });
	for (const end = Date.now() + limit; Date.now() < end; await new Promise((r) => setTimeout(r, 15))) {
		if (done) return done;
		if (map.stuck && Date.now() - map.stuck > 1500) return { window: true };
	}
	return { late: true };
};
exports.activate = () => {
	const srv = net.createServer((s) => {
		let b = '';
		s.setEncoding('utf8'); s.on('error', () => {});
		s.on('data', (d) => {
			b += d;
			for (let i; (i = b.indexOf('\n')) >= 0;) {
				const q = JSON.parse(b.slice(0, i)); b = b.slice(i + 1);
				if (q.key !== process.env.PTMAP_KEY) return s.destroy();
				(async () => {
					let r;
					try { r = { ok: true, value: await new Fn('vscode', 'arg', 'map', 'require', q.code)(vscode, q.arg, map, require) }; } catch (e) { r = { ok: false, error: String(e?.stack || e) }; }
					let t; try { t = JSON.stringify({ id: q.id, ...r }); } catch (e) { t = JSON.stringify({ id: q.id, ok: false, error: 'JSON: ' + e }); }
					s.write(t + '\n');
				})();
			}
		});
	});
	srv.listen(0, '127.0.0.1', () => { fs.writeFileSync(process.env.PTMAP_PORT + '.tmp', String(srv.address().port)); fs.renameSync(process.env.PTMAP_PORT + '.tmp', process.env.PTMAP_PORT); });
};
