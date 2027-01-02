import * as path from 'node:path';
import * as vscode from 'vscode';
import type { CommandExecutionOptions, StructuredCommandResult } from '../../shared/commandExecutionTypes';
import { watchGitHead } from '../../shared/gitHeadWatch';
import { launchSelectionOverride } from '../../shared/launchSelection';
import { logger } from '../../shared/logger';
import { notifyQuiet } from '../../shared/notify';
import { directoryKey, resolveProjectLayout } from '../../shared/projectLayout';
import { onDidChangeProjectLayout } from '../../shared/projectLayoutWatch';
import type { VRunnerIntent } from '../../shared/vrunnerCli';
import { VRunnerManager } from '../../shared/vrunnerManager';
import { currentProject, currentRoot, onDidChangeCurrentProject, onDidChangeProjects, outsideProject, runWithProject } from '../../shared/workspaceProjects';
import { isWorkspaceTrusted, onWorkspaceTrustGranted } from '../../shared/workspaceTrust';
import { SourceChanges, updateSources, type UpdateSource } from './sourceChanges';

const log = logger.scope('sourceUpdates');
type SaveSnapshot = () => Promise<void>;
type Load = (sources: UpdateSource[]) => Promise<StructuredCommandResult | void>;

/** Наблюдение за исходниками текущего проекта не зависит от включения автозагрузки. */
export class SourceUpdates implements vscode.Disposable {
	private readonly runner = VRunnerManager.getInstance();
	private readonly auto = vscode.window.createStatusBarItem('1c-platform-tools.tools.autoUpdate', vscode.StatusBarAlignment.Left, 3);
	private readonly pending = vscode.window.createStatusBarItem('1c-platform-tools.tools.updateChanged', vscode.StatusBarAlignment.Left, 2);
	private readonly subscriptions: vscode.Disposable[];
	private watcher?: vscode.Disposable;
	private root?: string;
	private database?: string;
	private sources: SourceChanges[] = [];
	private readonly files = new Set<string>();
	private timer?: NodeJS.Timeout;
	private enabled = false;
	private checkingLayout = true;
	private valid = false;
	private running?: Promise<boolean>;
	private reading = Promise.resolve();

	constructor(private readonly storage: string, private readonly load: Load) {
		this.auto.name = '1С: Автообновление';
		this.auto.command = '1c-platform-tools.tools.toggleAutoUpdate';
		this.pending.name = '1С: Обновить изменённое';
		this.pending.command = '1c-platform-tools.tools.updateChanged';
		const select = () => outsideProject(() => this.select());
		const check = () => outsideProject(() => this.schedule(true));
		const profileChanged = () => {
			this.enabled = false;
			this.render();
			check();
		};
		this.subscriptions = [
			this.auto, this.pending,
			onDidChangeCurrentProject(select), onDidChangeProjects(select), onWorkspaceTrustGranted(select),
			onDidChangeProjectLayout(check),
			this.runner.onDidChangeActiveEnvProfile(profileChanged), this.runner.onDidChangeActiveEnvironment(profileChanged),
			this.runner.onDidChangeEnvOverrides(profileChanged), this.runner.onDidChangeVRunnerVersion(check),
			vscode.workspace.onDidSaveTextDocument(doc => this.changed(doc.uri)),
		];
		select();
	}

	dispose(): void {
		this.root = undefined;
		this.enabled = false;
		this.sources = [];
		clearTimeout(this.timer);
		this.watcher?.dispose();
		for (const item of this.subscriptions) { item.dispose(); }
	}

	private select(): void {
		const project = currentProject();
		const root = isWorkspaceTrusted() && project?.kind !== 'onescript' ? project?.root : undefined;
		if (root === this.root) { return; }
		this.watcher?.dispose();
		clearTimeout(this.timer);
		this.root = root;
		this.enabled = false;
		this.database = undefined;
		this.valid = false;
		this.checkingLayout = true;
		this.sources = [];
		this.files.clear();
		this.render();
		if (!root) { return; }
		const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**/*'));
		this.watcher = vscode.Disposable.from(watcher,
			watcher.onDidCreate(uri => this.changed(uri)), watcher.onDidChange(uri => this.changed(uri)),
			watcher.onDidDelete(uri => this.changed(uri)), watchGitHead(root, () => this.schedule(true)));
		void this.flush();
	}

	private changed(uri: vscode.Uri): void {
		if (!this.root || uri.scheme !== 'file') { return; }
		const file = uri.fsPath;
		if (/^(env.*\.json|autumn-properties.*|\.env.*)$/.test(path.relative(this.root, file))) {
			this.schedule(true);
		} else if (!this.database || this.sources.some(source => source.relative(file))) {
			this.files.add(file);
			this.schedule();
		}
	}

	private schedule(layout = false): void {
		if (!this.root) { return; }
		this.checkingLayout ||= layout;
		clearTimeout(this.timer);
		this.timer = setTimeout(async () => {
			await this.flush();
			if (this.running) { await this.running; }
			if (this.enabled && this.dirty().length) { await this.update(); }
		}, 900);
	}

	/** Смена базы не должна переносить запущенное автообновление на другую ИБ. */
	private flush(): Promise<void> {
		const root = this.root;
		if (!root) { return Promise.resolve(); }
		this.reading = this.reading.then(() => runWithProject(root, async () => {
			if (root !== this.root) { return; }
			const database = await this.runner.getIbConnectionValue();
			if (root !== this.root) { return; }
			if (database !== this.database || this.checkingLayout) {
				this.checkingLayout = false;
				const output = path.resolve(root, this.runner.getOutPath());
				const sources = updateSources(await resolveProjectLayout(root));
				const next: SourceChanges[] = [];
				if (this.database !== database) { this.enabled = false; }
				for (const source of sources) {
					const known = this.database === database && this.sources.find(s =>
						s.output === output && s.source.dir === source.dir && s.source.kind === source.kind && s.source.format === source.format);
					if (known) { known.source.name = source.name; }
					next.push(known || await SourceChanges.open(source, this.storage, database, output, database !== this.database));
					if (root !== this.root) { return; }
				}
				if (root !== this.root) { return; }
				this.database = database;
				this.sources = next;
			}
			const files = [...this.files];
			this.files.clear();
			for (const file of files) {
				for (const source of this.sources) { await source.refresh(file); }
			}
			this.valid = true;
			this.render();
		})).catch(error => {
			this.enabled = false;
			this.valid = false;
			this.checkingLayout = true;
			log.error(`Не удалось проверить исходники: ${error}`);
			this.render();
		});
		return this.reading;
	}

	private dirty(): SourceChanges[] {
		return this.sources.filter(source => source.changed.size > 0);
	}

	private render(): void {
		const root = this.root;
		if (!root || !this.sources.length) {
			this.auto.hide();
			this.pending.hide();
			return;
		}
		this.auto.text = this.running ? '$(sync~spin) 1С: Обновление'
			: this.enabled ? '$(debug-stop) 1С: Автообновление' : '$(play) 1С: Автообновление';
		this.auto.tooltip = this.enabled ? 'Остановить автообновление' : 'Включить автообновление после сохранения';
		this.auto.show();
		const dirty = this.dirty();
		if (dirty.length === 0) { this.pending.hide(); return; }
		const count = dirty.reduce((total, source) => total + source.changed.size, 0);
		const files: string[] = [];
		for (const { source, changed } of dirty) {
			for (const name of changed) {
				if (files.length === 20) { break; }
				files.push(path.relative(root, path.join(source.dir, name)));
			}
		}
		if (count > files.length) { files.push(`Ещё ${count - files.length}`); }
		this.pending.text = `$(cloud-upload) ${count}`;
		this.pending.tooltip = ['Обновить изменённое', ...files].join('\n');
		this.pending.show();
	}

	/** Снимок берём до запуска, сохраняем только после успеха соответствующей группы. */
	async capture(intents: readonly VRunnerIntent[], opts?: CommandExecutionOptions): Promise<(SaveSnapshot | undefined)[]> {
		const root = this.root;
		if (!root || root !== currentRoot() || launchSelectionOverride() || opts?.settingsFile || opts?.ibConnection) { return []; }
		const paths = intents.map(intent => {
			if (intent.kind !== 'cf.loadFromSrc' && intent.kind !== 'cfe.loadFromSrc'
				&& intent.kind !== 'infobase.init' && intent.kind !== 'epf.build') { return; }
			if (!intent.src || (intent.kind === 'cf.loadFromSrc' && intent.listFile)) { return; }
			return directoryKey(path.resolve(root, intent.src));
		});
		if (!paths.some(Boolean)) { return []; }
		// Частичная загрузка по Git в vrunner 2 не подтверждает незакоммиченные правки.
		if (intents.some(item => item.kind === 'cf.loadFromSrc' && item.increment)
			&& !await this.runner.supportsVRunnerFeature('cli3')) { return []; }
		await this.flush();
		if (!this.valid || root !== this.root) { return []; }
		return paths.map(key => {
			const target = this.sources.find(s => directoryKey(s.source.dir) === key);
			if (!target) { return; }
			const save = target.capture();
			return async () => {
				try { await save(); }
				catch (error) { log.error(`Не удалось сохранить снимок исходников: ${error}`); }
				this.render();
			};
		});
	}

	/** Переключает автозагрузку только на время работы с этим проектом. */
	async toggle(): Promise<void> {
		await this.flush();
		if (!this.valid || !this.sources.length) { notifyQuiet('Нет исходников для автообновления'); return; }
		this.enabled = !this.enabled;
		this.render();
		if (this.enabled) {
			this.schedule();
		} else if (this.running) {
			notifyQuiet('Автообновление выключено. Текущая операция завершится.');
		}
	}

	/** Объединяет повторные нажатия до завершения общей очереди. */
	async update(): Promise<boolean> {
		if (this.running) { return this.running; }
		const root = this.root;
		if (!root || !isWorkspaceTrusted()) { return false; }
		const database = this.database;
		this.running = runWithProject(root, async () => {
			await this.flush();
			if (!this.valid || root !== this.root || (database && database !== this.database)) { return false; }
			const dirty = this.dirty();
			if (!dirty.length) { notifyQuiet('Нет изменений для загрузки'); return true; }
			const result = await this.load(dirty.map(item => item.source));
			if (!result?.success) { throw new Error(result?.stderr || result?.stdout || 'Ошибка запуска'); }
			notifyQuiet('Изменения применены');
			return true;
		}).catch(error => {
			this.enabled = false;
			log.error(`Не удалось обновить изменённое: ${error}`);
			void vscode.window.showErrorMessage('Не удалось применить изменения. Подробности в журнале 1С.');
			return false;
		}).finally(() => {
			this.running = undefined;
			this.render();
		});
		this.render();
		return this.running;
	}

	/** Интерактивный запуск проверяет и ручные правки при остановленном автообновлении. */
	async beforeEnterprise(): Promise<boolean> {
		const root = this.root;
		if (!root || root !== currentRoot()) { return true; }
		if (this.running) { await this.running; }
		await this.flush();
		if (root !== this.root) { return false; }
		const dirty = this.dirty();
		if (!dirty.length) { return true; }
		const database = this.database;
		clearTimeout(this.timer);
		const update = 'Обновить и запустить';
		const skip = 'Запустить без обновления';
		const choice = await vscode.window.showWarningMessage('Есть неприменённые изменения. Обновить перед запуском Предприятия?',
			{ modal: true, detail: dirty.map(item => item.source.name).join(', ') }, update, skip);
		await this.flush();
		if (root !== this.root || database !== this.database) { return false; }
		return choice === skip || (choice === update && await this.update());
	}
}
