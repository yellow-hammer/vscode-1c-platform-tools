import * as vscode from 'vscode';
import { metadataHeaderIcon } from './metadataIcons';
import { fillWebviewTemplate, loadWebviewTemplate, webviewUiScriptUri } from '../../shared/webviewTemplate';
import { registerFormPanel } from '../editors/formPanels';
import { beginOpenPanel, endOpenPanel, revealOpenPanel, trackOpenContentPanel } from '../editors/openPanels';
import type { MdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowMutation } from './mdSparrowMutationQueue';
import { runMdSparrowParamsMutation, runMdSparrowParamsRead, supportReadonlyReason } from './mdSparrowParams';
import { metadataFileVersion, watchMetadataFile, watchMetadataSupport } from './metadataFileChanges';

/**
 * Открывает расписание в отдельной вкладке. Его файл сохраняется независимо от свойств задания.
 *
 * @param context - Контекст расширения
 * @param runtime - Среда выполнения md-sparrow
 * @param input - Файл расписания, задание и формат выгрузки
 * @returns Промис, который разрешается после открытия вкладки
 */
export async function openJobSchedule(
	context: vscode.ExtensionContext,
	runtime: MdSparrowRuntime,
	input: { file: string; name: string; schemaVersion: string; cwd: string }
): Promise<void> {
	let { file, name } = input;
	if (revealOpenPanel('jobSchedule', file) || !beginOpenPanel('jobSchedule', file)) {
		return;
	}
	const { cwd, schemaVersion } = input;
	const read = async () => {
		const version = await metadataFileVersion(file);
		const [result, reason] = await Promise.all([
			runMdSparrowParamsRead(runtime, { op: 'cf-job-schedule-get', objectXml: file, schemaVersion }, { cwd }),
			supportReadonlyReason(runtime, file, cwd, 'Расписание доступно только для просмотра.'),
		]);
		if (result.exitCode !== 0) {
			throw new Error('Не удалось прочитать расписание.');
		}
		return { version, reason, schedule: JSON.parse(result.stdout) };
	};
	try {
		const [template, initial] = await Promise.all([loadWebviewTemplate(context.extensionUri, 'job-schedule.html'), read()]);
		const root = vscode.Uri.joinPath(context.extensionUri, 'resources', 'webview');
		const panel = vscode.window.createWebviewPanel('1cJobSchedule', `Расписание: ${name}`, vscode.ViewColumn.Active, {
			enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [root],
		});
		registerFormPanel(panel);
		const webview = panel.webview;
		const uri = (resource: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, resource)).toString();
		let { version, reason } = initial;
		const observe = () => {
			const current = watchMetadataFile(file, version);
			current.onDidChange(() => void webview.postMessage({ type: 'externalChange' }));
			return current;
		};
		let watch = observe();
		panel.onDidDispose(() => watch.dispose());
		const isOpen = trackOpenContentPanel('jobSchedule', file, panel, (next, nextName) => {
			watch.dispose();
			file = next;
			name = nextName;
			panel.title = `Расписание: ${name}`;
			watch = observe();
			void webview.postMessage({ type: 'renamed', name });
		});
		let busy = false;
		watchMetadataSupport(panel, () => file, async () => {
			const next = await supportReadonlyReason(runtime, file, cwd, 'Расписание доступно только для просмотра.');
			if (isOpen() && next !== reason) {
				reason = next;
				await webview.postMessage({ type: 'supportChanged', reason });
			}
		});
		webview.onDidReceiveMessage(async (message) => {
			if (busy || !message) {
				return;
			}
			busy = true;
			try {
				if (message.type === 'reload') {
					const model = await read();
					if (!isOpen()) {
						return;
					}
					watch.dispose();
					({ version, reason } = model);
					watch = observe();
					await webview.postMessage({ type: 'loaded', ...model });
				} else if (message.type === 'save' && !reason) {
					await runMdSparrowMutation(() => watch.run(async () => {
						if (!await watch.isCurrent()) {
							throw new Error('Расписание изменилось. Перечитайте файл перед сохранением.');
						}
						const result = await runMdSparrowParamsMutation(runtime, {
							op: 'cf-job-schedule-set', objectXml: file, schemaVersion, expectedSha256: version,
							payloadJson: JSON.stringify(message.changes),
						}, { cwd });
						if (result.exitCode !== 0) {
							throw new Error((result.stderr.trim() || 'Не удалось сохранить расписание.').slice(0, 400));
						}
						version = await watch.remember();
					}));
					await webview.postMessage({ type: 'saved' });
				}
			} catch (error) {
				if (isOpen()) {
					await webview.postMessage({ type: 'failed', error: error instanceof Error ? error.message : String(error) });
				}
			} finally {
				busy = false;
			}
		});
		webview.html = fillWebviewTemplate(template, {
			HEADER_ICON: await metadataHeaderIcon(context.extensionUri, 'ScheduledJob'),
			CSP_SOURCE: webview.cspSource, CSS_URI: uri('metadata-object.css'),
			UI_JS_URI: webviewUiScriptUri(webview, context.extensionUri),
			SCHEDULE_CSS_URI: uri('job-schedule.css'), JS_URI: uri('job-schedule.js'),
			INITIAL_JSON: JSON.stringify({ name, ...initial }).replaceAll('<', String.raw`\u003c`),
		});
	} finally {
		endOpenPanel('jobSchedule', input.file);
	}
}
