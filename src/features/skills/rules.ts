import type { Agent, Source } from './catalog';

/** Размещение задаёт расширение. Из архива берём только известные правила набора. */
export const bindings: Partial<Record<Source, Record<string, string>>> = {
	'1cpt': { '1c-platform-tools-debug': '1c-platform-tools-debug' },
	onescript: { 'os-code-style': 'onescript', 'os-pitfalls': 'onescript', 'os-package': 'onescript', 'os-tests': 'onescript-tests' },
	vanessa: { 'va-features': 'vanessa-automation', 'va-run': 'vanessa-automation' },
	yaxunit: { 'yaxunit-tests': 'yaxunit' },
	xunit: { 'xunit-tests': 'xunit' },
	conversion: { 'kd2-exchange': '1c-kd2', 'kd3-manager': '1c-kd3', 'exchange-registration': '1c-exchange-registration' }
};

export type RuleAgent = Agent | 'plain';

export interface Rule {
	raw: Buffer;
	glob: string;
	body: string;
}

/**
 * Определяет путь к правилу по формату клиента.
 * @param agent формат правила
 * @param id идентификатор правила в источнике
 * @returns путь к файлу относительно корня установки
 */
export function rulePath(agent: RuleAgent, id: string): string {
	switch (agent) {
		case 'plain': return 'rules/' + id + '.mdc';
		case 'codex': return '.agents/rules/' + id + '.md';
		case 'claude': return '.claude/rules/' + id + '.md';
		case 'copilot': return '.github/instructions/' + id + '.instructions.md';
		case 'cursor': return '.cursor/rules/' + id + '.mdc';
	}
}

// КД поставляет одну группу альтернатив. Не допускаем вложенные группы, выход за корень и общую маску **/*.
export function validGlob(glob: string, id: string): boolean {
	if (Object.hasOwn(bindings.conversion!, id)) {
		const alternatives = /^\*\*\/\{([а-яА-ЯёЁa-zA-Z0-9*./_,-]+)\}$/.exec(glob)?.[1].split(',');
		return !!alternatives && alternatives.length >= 2 && alternatives.length <= 16
			&& alternatives.every(file => /^(?:[а-яА-ЯёЁa-zA-Z0-9_-]+\*?\/)*(?:[а-яА-ЯёЁa-zA-Z0-9_-]+\*?\.(?:xml|bsl)|Template\.txt)$/.test(file));
	}
	return /^[a-zA-Z0-9*./_-]+$/.test(glob) && !glob.split('/').some(part => !part || part === '.' || part === '..')
		&& /(?:\.(os|feature|bsl|json)|(?:^|\/)packagedef)$/.test(glob);
}

/** Заголовки других форматов и глобальные правила не устанавливаем. */
export function parseRule(raw: Buffer, id: string): Rule {
	const match = /^---\n(?:description: [^\n]+\n)?globs: "([^"\n]+)"\nalwaysApply: false\n---\n+([\s\S]+)$/
		.exec(raw.toString('utf8').replaceAll('\r\n', '\n'));
	if (!match || !match[2].trim() || !validGlob(match[1], id)) {
		throw new Error('Проверьте маску и заголовок правила ' + id);
	}
	return { raw, glob: match[1], body: match[2] };
}

/**
 * Преобразует маску и оставляет полный текст правила.
 * @param rule содержимое .mdc из каталога
 * @param agent формат правила
 * @returns полный текст с заголовком для выбранного клиента
 */
export function ruleBytes({ raw, glob, body }: Rule, agent: RuleAgent): Buffer {
	if (agent === 'plain') {
		return raw;
	}
	if (agent === 'codex') {
		// Маски Codex хранит в AGENTS.md.
		return Buffer.from(body);
	}
	const mask = JSON.stringify(glob);
	const header = {
		cursor: 'globs: ' + mask + '\nalwaysApply: false',
		claude: 'paths: ' + JSON.stringify([glob]),
		copilot: 'applyTo: ' + mask
	};
	return Buffer.from('---\n' + header[agent] + '\n---\n\n' + body);
}
