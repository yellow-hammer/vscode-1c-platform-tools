import * as assert from 'node:assert';
import { projectTool } from '../../features/tools/projectTool';
import { fixturePath } from '../fixtures/helpers/fixturePath';

suite('Инструменты текущего проекта', () => {
	test('наличие vrunner на машине не задаёт вид проекта без исходников', () => {
		const root = fixturePath('workspaceProjects', 'инструменты', 'tools', 'deploy');
		assert.strictEqual(projectTool(undefined, 3), undefined);
		assert.strictEqual(projectTool({ root }, 3), undefined);
		assert.strictEqual(projectTool({ kind: 'onescript', root: fixturePath('depos', 'project') }, 3), undefined);
		assert.strictEqual(projectTool({ kind: 'onescript', root }, 3), 'onescript');
		assert.strictEqual(projectTool({ kind: 'onescript', root: fixturePath('depos', 'ip'), package: true }, undefined), 'onescript');
	});

	test('у проекта 1С неизвестная версия не подменяется версией по умолчанию, у EDT сохраняется его формат', () => {
		const root = fixturePath('workspaceProjects', 'проект');
		assert.strictEqual(projectTool({ root, kind: 'onec' }, undefined), 'onec');
		assert.strictEqual(projectTool({ root, kind: 'onec' }, 2), 'v2');
		assert.strictEqual(projectTool({ root, kind: 'designer' }, 3), 'v3');
		assert.strictEqual(projectTool({ root, kind: 'edt' }, 3), 'edt');
	});
});
