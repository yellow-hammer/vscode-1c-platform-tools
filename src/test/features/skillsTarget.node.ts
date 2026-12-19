import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { explicitLocation } from '../../features/skills/target';

const root = path.resolve('workspace');
const remote = { scheme: 'vscode-remote', fsPath: root };

test('явное назначение работает в единственной папке удалённого хоста', () => {
	assert.deepEqual(explicitLocation(undefined, 'agents', [remote], 'ssh-remote'), { root, base: '.agents/skills' });
	assert.deepEqual(explicitLocation(undefined, 'cursor', [remote], 'dev-container'), { root, base: '.cursor/skills' });
});

test('единственная локальная папка используется без выбранного проекта 1С', () => {
	assert.deepEqual(explicitLocation(undefined, 'agents', [{ scheme: 'file', fsPath: root }], undefined),
		{ root, base: '.agents/skills' });
});

test('без текущего проекта не угадывает папку при нескольких корнях', () => {
	const other = { scheme: 'vscode-remote', fsPath: path.resolve('other') };
	assert.throws(() => explicitLocation(undefined, 'agents', [remote, other], 'ssh-remote'), /папку проекта/);
	assert.deepEqual(explicitLocation(root, 'agents', [remote, other], 'ssh-remote'), { root, base: '.agents/skills' });
});

test('виртуальная папка и удалённый URI без удалённого хоста отклоняются', () => {
	assert.throws(() => explicitLocation(undefined, 'agents', [{ scheme: 'memfs', fsPath: root }], undefined), /файловой системе/);
	assert.throws(() => explicitLocation(undefined, 'agents', [remote], undefined), /файловой системе/);
});

test('явный абсолютный каталог не зависит от виртуальной рабочей области', () => {
	const target = path.resolve('chosen', 'skills');
	const loc = explicitLocation(undefined, target, [{ scheme: 'memfs', fsPath: root }], undefined);
	assert.equal(path.join(loc.root, loc.base), target);
});
