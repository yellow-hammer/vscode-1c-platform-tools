import type { Agent, Catalog, Files, Source } from './catalog';

/** Размещение задаёт расширение. Из архива берём только известные правила выбранных навыков. */
const bindings: Partial<Record<Source, Record<string, string>>> = {
	onescript: { 'os-code-style': 'onescript', 'os-pitfalls': 'onescript', 'os-package': 'onescript', 'os-tests': 'onescript-tests' },
	vanessa: { 'va-features': 'vanessa-automation', 'va-run': 'vanessa-automation' },
	yaxunit: { 'yaxunit-tests': 'yaxunit' },
	xunit: { 'xunit-tests': 'xunit' },
	conversion: { 'kd2-exchange': '1c-kd2', 'kd3-manager': '1c-kd3', 'exchange-registration': '1c-exchange-registration' }
};

export function ruleIds(source: Source, names?: string[]): string[] {
	const rules = bindings[source] ?? {};
	return Object.keys(rules).filter(id => !names || names.includes(rules[id]));
}

// Вложенные папки старые команды распознавали по пути каталога навыков.
const clientFolders = ['.cursor/skills', '.claude/skills', '.github/skills', '.github/copilot/skills', '.kiro/skills', '.grok/skills'];

const formats = {
	plain: (id: string) => 'rules/' + id + '.mdc',
	cursor: (id: string) => '.cursor/rules/' + id + '.mdc',
	// Терминал Grok читает корневые .claude/rules/*.md без учёта paths. Claude читает и подпапки.
	claude: (id: string) => '.claude/rules/1cpt/' + id + '.md',
	copilot: (id: string) => '.github/instructions/' + id + '.instructions.md',
	kiro: (id: string) => '.kiro/steering/' + id + '.md',
	windsurf: (id: string) => '.windsurf/rules/' + id + '.md'
};

export type RuleAgent = keyof typeof formats;

export function ruleAgents(base: string, agents: Agent[]): RuleAgent[] {
	if (base === '.agents/skills') {
		return agents.filter((agent): agent is Agent & RuleAgent => Object.hasOwn(formats, agent));
	}
	switch (clientFolders.find(folder => base.startsWith(folder + '/')) ?? base) {
		case '.cursor/skills': return ['cursor'];
		case '.claude/skills': return ['claude'];
		case '.github/skills':
		case '.github/copilot/skills': return ['copilot'];
		case '.kiro/skills': return ['kiro'];
		case '.grok/skills': return [];
		default: return ['plain'];
	}
}

export function rulePath(agent: RuleAgent, id: string, flatClaude = false): string {
	return flatClaude && agent === 'claude' ? '.claude/rules/' + id + '.md' : formats[agent](id);
}

// КД поставляет одну группу альтернатив. Не допускаем вложенные группы, выход за корень и общую маску **/*.
function validGlob(glob: string, id: string): boolean {
	if (ruleIds('conversion').includes(id)) {
		const alternatives = /^\*\*\/\{([а-яА-ЯёЁa-zA-Z0-9*./_,-]+)\}$/.exec(glob)?.[1].split(',');
		return !!alternatives && alternatives.length >= 2 && alternatives.length <= 16
			&& alternatives.every(file => /^(?:[а-яА-ЯёЁa-zA-Z0-9_-]+\*?\/)*(?:[а-яА-ЯёЁa-zA-Z0-9_-]+\*?\.(?:xml|bsl)|Template\.txt)$/.test(file));
	}
	return /^[a-zA-Z0-9*./_-]+$/.test(glob) && !glob.split('/').some(part => !part || part === '.' || part === '..')
		&& /(?:\.(os|feature|bsl|json)|(?:^|\/)packagedef)$/.test(glob);
}

/** Заголовки других форматов и глобальные правила не устанавливаем. */
export function parseRule(raw: Buffer, id: string): { glob: string; body: string } {
	const match = /^---\n(?:description: [^\n]+\n)?globs: "([^"\n]+)"\nalwaysApply: false\n---\n+([\s\S]+)$/
		.exec(raw.toString('utf8').replaceAll('\r\n', '\n'));
	if (!match || !match[2].trim() || !validGlob(match[1], id)) {
		throw new Error('Проверьте маску и заголовок правила ' + id);
	}
	return { glob: match[1], body: match[2] };
}

export function ruleBytes(raw: Buffer, id: string, agent: RuleAgent, flatClaude = false, source = agent): Buffer {
	const { glob, body } = parseRule(raw, id);
	if (agent === 'plain') {
		return raw;
	}
	const mask = JSON.stringify(glob);
	const header = {
		cursor: 'globs: ' + mask + '\nalwaysApply: false',
		claude: 'paths: ' + (flatClaude ? mask : JSON.stringify([glob])),
		copilot: 'applyTo: ' + mask,
		kiro: 'inclusion: fileMatch\nfileMatchPattern: ' + mask,
		windsurf: 'trigger: glob\nglobs: ' + mask
	};
	const text = agent === source ? body : 'Прочитай файл ' + rulePath(source, id) + ' от корня проекта и примени правило.\n';
	return Buffer.from('---\n' + header[agent] + '\n---\n\n' + text);
}

// Сначала устанавливаем полный текст, затем ссылки. Порядок выбора клиентов не влияет на путь.
const priority: RuleAgent[] = ['claude', 'copilot', 'cursor', 'kiro', 'windsurf', 'plain'];

/** Copilot CLI и VS Code уже применяют правила Claude по их маскам. */
export function ruleTargets(agents: RuleAgent[], legacy: boolean): RuleAgent[] {
	return legacy ? agents : priority.filter(agent => agents.includes(agent) && !(agent === 'copilot' && agents.includes('claude')));
}

export function addRules(files: Files, catalog: Catalog, selected: string[], agents: RuleAgent[], legacy = false): void {
	// Для продолжения прерванной записи нужны прежние пути и контрольные суммы.
	const targets = ruleTargets(agents, legacy);
	const source = legacy ? undefined : targets[0];
	for (const id of ruleIds(catalog.source, selected)) {
		const raw = catalog.rules?.get(id);
		if (raw) {
			for (const agent of targets) {
				files.set(rulePath(agent, id), ruleBytes(raw, id, agent, false, source));
			}
		}
	}
}
