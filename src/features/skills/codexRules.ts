import { Catalog } from './catalog';
import { rulePath } from './rules';

const start = '<!-- 1cpt:rules -->';
const end = '<!-- /1cpt:rules -->';
const heading = [
	start, '## Правила 1С для Codex', '',
	'Если ты Codex, перед созданием, изменением или ревью файла прочитай и примени все правила с подходящими масками. Маски и пути заданы от корня проекта.',
	''
];

/** В AGENTS.md обновляем только маски устанавливаемого набора. Текст правил остаётся в .agents/rules. */
export function editInstructions(bytes: Buffer, catalog: Catalog): Buffer {
	const text = bytes.toString('utf8');
	const first = text.indexOf(start);
	const last = text.indexOf(end);
	if (text.includes('\0') || !bytes.equals(Buffer.from(text)) || (first < 0) !== (last < 0)
		|| last < first || first !== text.lastIndexOf(start) || last !== text.lastIndexOf(end)) {
		throw new Error('Проверьте раздел правил 1С и кодировку UTF-8 в AGENTS.md');
	}
	const crlf = first < 0 ? text.includes('\r\n') : text.startsWith('\r\n', first + start.length);
	const eol = crlf ? '\r\n' : '\n';
	const lines = first < 0 ? [...heading] : text.slice(first, last).replace(/\r?\n$/, '').split(/\r?\n/);
	for (const [id, rule] of catalog.rules) {
		const file = rulePath('codex', id);
		const suffix = ' → `' + file + '`';
		const line = '- `' + rule.glob + '`' + suffix;
		const index = lines.findIndex(value => value.startsWith('- `') && value.endsWith(suffix));
		if (index < 0) {
			lines.push(line);
		} else {
			lines[index] = line;
		}
	}
	const before = first < 0 ? text + (text ? eol + eol : '') : text.slice(0, first);
	const after = last < 0 ? eol : text.slice(last + end.length);
	const updated = Buffer.from(before + [...lines, end].join(eol) + after);
	if (updated.length > 32 * 1024) {
		throw new Error('AGENTS.md превысит стандартный лимит Codex в 32 КиБ. Сократите файл.');
	}
	return updated;
}
