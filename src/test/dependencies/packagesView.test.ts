import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
	dependencyInsight,
	forgetDependencyInsight,
	rememberDependencyCheck,
	rememberDependencyDoctor,
} from '../../features/dependencies/dependencyInsight';
import type { DependencyTreeRow } from '../../features/dependencies/dependencyTree';
import { PackagesViewProvider, type PackagesTreeSource } from '../../features/dependencies/packagesView';

const LEFT = path.join(os.tmpdir(), 'pkg-left');
const RIGHT = path.join(os.tmpdir(), 'pkg-right');

function row(): DependencyTreeRow {
	return {
		label: 'add',
		packageName: 'add',
		icon: 'package',
		children: [{ label: 'logos', icon: 'package', children: [] }],
	};
}

function source(roots: readonly string[], selected?: string): PackagesTreeSource {
	return {
		roots: () => roots,
		rows: () => [row()],
		message: (root) => (root === RIGHT ? '2 пакета' : '1 пакет'),
		selected: () => selected,
	};
}

function projectRootOf(item: vscode.TreeItem): string | undefined {
	const root = (item as { projectRoot?: unknown }).projectRoot;
	return typeof root === 'string' ? root : undefined;
}

async function pause(ms: number): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(condition: () => boolean, what: string, limitMs = 10_000): Promise<void> {
	const deadline = Date.now() + limitMs;
	while (!condition()) {
		if (Date.now() > deadline) {
			throw new Error(`не дождались: ${what}`);
		}
		await pause(50);
	}
}

suite('пакеты: панель', () => {
	test('один проект показывается без группы', () => {
		const provider = new PackagesViewProvider(source([LEFT], LEFT));
		const view = { message: '' };
		provider.bind(view);
		try {
			const items = provider.getChildren();
			assert.strictEqual(items.length, 1);
			assert.strictEqual(items[0].contextValue, 'oscriptPackage');
			assert.strictEqual(projectRootOf(items[0]), LEFT);
			const nested = provider.getChildren(items[0]);
			assert.strictEqual(nested.length, 1);
			assert.strictEqual(projectRootOf(nested[0]), LEFT);
			assert.strictEqual(view.message, '1 пакет');
		} finally {
			provider.dispose();
		}
	});

	test('несколько проектов: текущий первый и раскрыт, команда идёт в его корень', () => {
		const provider = new PackagesViewProvider(source([LEFT, RIGHT], RIGHT));
		const view = { message: '' };
		provider.bind(view);
		try {
			const groups = provider.getChildren();
			assert.deepStrictEqual(groups.map((item) => item.label), ['pkg-right', 'pkg-left']);
			assert.strictEqual(groups[0].description, 'текущий');
			assert.strictEqual(groups[0].collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
			assert.strictEqual(groups[1].description, undefined);
			assert.strictEqual(groups[1].collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
			assert.strictEqual(groups[0].contextValue, 'oscriptPackagesProject');
			assert.strictEqual(projectRootOf(groups[0]), RIGHT);
			const packages = provider.getChildren(groups[1]);
			assert.strictEqual(projectRootOf(packages[0]), LEFT);
			assert.strictEqual(view.message, 'pkg-right: 2 пакета');
		} finally {
			provider.dispose();
		}
	});

	test('кнопка «Обновить» перечитывает список и сохраняет отчёты', () => {
		const provider = new PackagesViewProvider({
			...source([LEFT, RIGHT], LEFT),
			message: (root) => (dependencyInsight(root) === undefined ? '1 пакет' : 'с отчётом'),
		});
		const view = { message: '' };
		provider.bind(view);
		let changes = 0;
		const subscription = provider.onDidChangeTreeData(() => {
			changes++;
		});
		try {
			rememberDependencyCheck(LEFT, new Map());
			rememberDependencyDoctor(RIGHT, new Map());
			assert.ok(dependencyInsight(LEFT)?.checked);
			assert.ok(dependencyInsight(RIGHT)?.diagnosed);
			// Запись отчётов уже перерисовала дерево, считаем только кнопку
			changes = 0;
			provider.refresh();
			assert.strictEqual(changes, 1);
			assert.strictEqual(view.message, 'pkg-left: с отчётом');
			assert.ok(dependencyInsight(LEFT)?.checked);
			assert.ok(dependencyInsight(RIGHT)?.diagnosed);
		} finally {
			subscription.dispose();
			provider.dispose();
			forgetDependencyInsight(LEFT);
			forgetDependencyInsight(RIGHT);
		}
	});

	test('панель замечает удаление каталогов с пакетами', async function () {
		this.timeout(60_000);
		// Временный каталог получает своего наблюдателя, когда дерево уже создано
		const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'packages-watch-')));
		const modules = path.join(root, 'oscript_modules');
		const metadata = path.join(modules, 'logos', 'opm-metadata.xml');
		for (const name of ['logos', 'fs']) {
			fs.mkdirSync(path.join(modules, name), { recursive: true });
			fs.writeFileSync(path.join(modules, name, 'opm-metadata.xml'), '');
		}
		const provider = new PackagesViewProvider(source([root], root));
		let changes = 0;
		const subscription = provider.onDidChangeTreeData(() => {
			changes++;
		});
		// Панель перечитывает список через 400 мс после последнего события
		const settle = async (): Promise<void> => {
			let seen: number;
			do {
				seen = changes;
				await pause(1000);
			} while (changes !== seen);
			rememberDependencyCheck(root, new Map());
			changes = 0;
		};
		try {
			// Наблюдатель включается не сразу: правим файл, пока панель не отзовётся
			for (let attempt = 0; attempt < 20 && changes === 0; attempt++) {
				fs.writeFileSync(metadata, `<!-- ${attempt} -->`);
				await pause(1000);
			}
			assert.ok(changes > 0, 'наблюдатель не включился');
			await settle();

			fs.rmSync(path.join(modules, 'fs'), { recursive: true });
			await waitFor(() => changes > 0, 'обновление после удаления одного пакета');
			assert.strictEqual(dependencyInsight(root), undefined);
			await settle();

			fs.rmSync(modules, { recursive: true });
			await waitFor(() => changes > 0, 'обновление после удаления oscript_modules');
			assert.strictEqual(dependencyInsight(root), undefined);
		} finally {
			subscription.dispose();
			provider.dispose();
			forgetDependencyInsight(root);
			fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
		}
	});

	test('без выбранного проекта сводка над несколькими группами пустая', () => {
		const provider = new PackagesViewProvider(source([LEFT, RIGHT]));
		const view = { message: 'было' };
		provider.bind(view);
		try {
			assert.strictEqual(provider.getChildren().length, 2);
			assert.strictEqual(view.message, '');
		} finally {
			provider.dispose();
		}
	});
});
