import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { explicitLocation } from '../../features/skills/target';

const root = path.resolve('workspace');
const remote = { scheme: 'vscode-remote', fsPath: root };
const project = { root, base: '.agents/skills', agent: 'codex' };

test('псевдоним и путь агента на удалённом хосте указывают на один каталог', () => {
	for (const [agent, folder] of [['codex', '.agents'], ['claude', '.claude'], ['copilot', '.github'], ['cursor', '.cursor']]) {
		const expected = { root, base: folder + '/skills', agent };
		assert.deepEqual(explicitLocation(undefined, agent, [remote], 'ssh-remote'), expected);
		assert.deepEqual(explicitLocation(undefined, folder + '/skills', [remote], 'dev-container'), expected);
		assert.deepEqual(explicitLocation(undefined, path.join(root, folder, 'skills'), [], undefined), expected);
	}
});

test('единственная локальная папка используется без выбранного проекта 1С', () => {
	assert.deepEqual(explicitLocation(undefined, 'codex', [{ scheme: 'file', fsPath: root }], undefined), project);
});

test('без текущего проекта не угадывает папку при нескольких корнях', () => {
	const other = { scheme: 'vscode-remote', fsPath: path.resolve('other') };
	assert.throws(() => explicitLocation(undefined, 'codex', [remote, other], 'ssh-remote'), /папку проекта/);
	assert.deepEqual(explicitLocation(root, 'codex', [remote, other], 'ssh-remote'), project);
});

test('виртуальная папка и удалённый URI без удалённого хоста отклоняются', () => {
	assert.throws(() => explicitLocation(undefined, 'codex', [{ scheme: 'memfs', fsPath: root }], undefined), /файловой системе/);
	assert.throws(() => explicitLocation(undefined, 'codex', [remote], undefined), /файловой системе/);
});

test('явный абсолютный каталог не зависит от виртуальной рабочей области', () => {
	const target = path.resolve('chosen', 'skills');
	const loc = explicitLocation(undefined, target, [{ scheme: 'memfs', fsPath: root }], undefined);
	assert.equal(path.join(loc.root, loc.base), target);
	assert.equal(loc.agent, undefined);
});

test('регистр пути агента не меняет каталог на Windows и macOS', { skip: process.platform === 'linux' }, () => {
	const folder = path.join(root, '.Cursor', 'Skills');
	assert.deepEqual(explicitLocation(undefined, folder, [], undefined), { root, base: '.Cursor/Skills', agent: 'cursor' });
});
