/** Общие картинки в карточке метаданных и в палитре свойств. */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import yauzl from 'yauzl';
import { logger } from '../../shared/logger';
import type { MdSparrowRuntime } from './mdSparrowBootstrap';
import { runMdSparrowParamsRead } from './mdSparrowParams';

const log = logger.scope('metadata-picture');
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
const FORMATS: Readonly<Record<string, string>> = {
	png: 'image/png', svg: 'image/svg+xml', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', ico: 'image/x-icon',
};

export interface PictureSource {
	readonly runtime: MdSparrowRuntime;
	readonly configurationXml: string;
	readonly schemaVersion: string;
	readonly cwd: string;
}

export interface PictureChoice {
	variant: string;
	reference: string;
}

interface PictureOptions {
	source?: PictureSource;
	current?: Partial<PictureChoice>;
	variants: readonly string[];
	allowName?: boolean;
}

/** Пустая ссылка снимает картинку. Отмена сохраняет черновик. */
export type ChoosePicture = (options: PictureOptions) => Promise<PictureChoice | undefined>;

async function commonNames(source: PictureSource): Promise<string[]> {
	const { runtime, configurationXml, schemaVersion, cwd } = source;
	const response = await runMdSparrowParamsRead(runtime, {
		op: 'cf-list-child-objects', configurationXml, schemaVersion, tag: 'CommonPicture',
	}, { cwd });
	if (response.exitCode !== 0) { throw new Error(response.stderr); }
	const names: string[] = JSON.parse(response.stdout);
	return names.sort(new Intl.Collator('ru', { numeric: true }).compare);
}

export function validPictureChoice(
	value: unknown, options: PictureOptions, names: ReadonlySet<string>
): value is PictureChoice {
	if (!value || typeof value !== 'object') { return false; }
	const { variant, reference } = value as Partial<PictureChoice>;
	if (variant === '' && reference === '') { return true; }
	return (variant === 'standard' || variant === 'common') && options.variants.includes(variant)
		&& typeof reference === 'string' && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(reference)
		&& (options.allowName === true || (variant === 'common' && names.has(reference)));
}

/** Один запрос на WebView. Смена выделенного объекта завершает старый выбор без применения. */
export class PicturePicker {
	private request = 0;
	private cancelPending?: (silent?: boolean) => void;

	constructor(private readonly webview: Pick<vscode.Webview, 'onDidReceiveMessage' | 'postMessage'>) {}

	cancel(): void {
		this.cancelPending?.();
	}

	dispose(): void {
		this.cancelPending?.(true);
	}

	readonly choose: ChoosePicture = (options) => {
		this.cancel();
		const request = ++this.request;
		const { source, current, variants, allowName } = options;
		const names = new Set<string>();
		const active = () => this.request === request && !!this.cancelPending;
		const send = (type: string, data: object = {}) => this.webview.postMessage({ type, request, ...data });
		return new Promise((resolve) => {
			const finish = (choice?: PictureChoice) => {
				if (!active()) { return; }
				this.cancelPending = undefined;
				listener.dispose();
				resolve(choice);
			};
			const listener = this.webview.onDidReceiveMessage((message) => {
				if (!active() || message?.request !== request) { return; }
				if (message.type === 'pictureChoice') {
					finish(validPictureChoice(message.choice, options, names) ? message.choice : undefined);
				} else if (message.type === 'pictureThumbnail' && source && names.has(message.name)) {
					const name: string = message.name;
					void picturePreview(source.configurationXml, 'CommonPicture.' + name).then((src) => {
						if (active()) { void send('pictureThumbnail', { name, src }); }
					});
				}
			});
			this.cancelPending = (silent) => {
				finish();
				if (!silent) { void send('closePictures'); }
			};
			const open = async () => {
				const loading = !!source && variants.includes('common');
				if (!await send('openPictures', { current, variants, allowName, loading })) {
					finish();
					return;
				}
				if (!loading || !active()) { return; }
				try {
					for (const name of await commonNames(source)) { names.add(name); }
					if (active()) { await send('commonPictures', { names: [...names] }); }
				} catch (error) {
					log.warn('Не удалось получить общие картинки: ' + String(error));
					if (active()) { await send('commonPictures', { error: 'Не удалось прочитать общие картинки.' }); }
				}
			};
			void open().catch(() => finish());
		});
	};
}

export async function pickCommonPicture(choose: ChoosePicture, source: PictureSource, reference: string) {
	return (await choose({ source, current: { variant: 'common', reference }, variants: ['common'] }))?.reference;
}

function imageData(bytes: Buffer, format: string): string {
	return 'data:' + FORMATS[format] + ';base64,' + bytes.toString('base64');
}

/** Варианты одного набора БСП. Для миниатюры 24 px предпочтителен масштаб 150 % (mdpi). */
export function pictureVariant(names: readonly string[]): string | undefined {
	const priorities = [
		['picture'], ['150', 'm'], ['100', 'l'], ['200', 'h'], ['125', 'a'], ['175', 'a1'], ['300', 'x'], ['400', 'u'], ['85', 'b'],
	];
	const candidates = new Map<number, string | undefined>();
	for (const name of names) {
		const match = /^([^/\\]+)\.(png|svg|gif|jpe?g|ico)$/i.exec(name);
		if (!match) { continue; }
		const stem = match[1].toLowerCase();
		const density = stem.slice(stem.lastIndexOf('_') + 1);
		const rank = priorities.findIndex(group => group.includes(density));
		const key = rank < 0 ? priorities.length : rank;
		// Внутри одного масштаба может быть несколько разных изображений.
		candidates.set(key, candidates.has(key) ? undefined : name);
	}
	return candidates.get(Math.min(...candidates.keys()));
}

async function archivePreview(file: string): Promise<string | undefined> {
	const zip = await yauzl.openPromise(file, { lazyEntries: true, autoClose: false });
	try {
		const entries: yauzl.Entry[] = [];
		for await (const entry of zip.eachEntry()) {
			if (entry.uncompressedSize <= MAX_PREVIEW_BYTES) { entries.push(entry); }
		}
		const name = pictureVariant(entries.map(entry => entry.fileName));
		const best = entries.find(entry => entry.fileName === name);
		if (!best) { return undefined; }
		const stream = await zip.openReadStreamPromise(best);
		const chunks: Buffer[] = [];
		for await (const chunk of stream) {
			chunks.push(chunk);
		}
		return imageData(Buffer.concat(chunks), path.extname(best.fileName).slice(1).toLowerCase());
	} finally {
		zip.close();
	}
}

/** Промис с миниатюрой для img. Отсутствие файла не мешает редактировать ссылку. */
export async function picturePreview(configurationXml: string, reference: string): Promise<string | undefined> {
	const name = /^CommonPicture\.([\p{L}_][\p{L}\p{N}_]*)$/u.exec(reference)?.[1];
	if (!name || !configurationXml) { return undefined; }
	const edt = configurationXml.toLowerCase().endsWith('.mdo');
	const root = path.dirname(edt ? path.dirname(configurationXml) : configurationXml);
	const dir = path.join(root, 'CommonPictures', name, ...(edt ? [] : ['Ext', 'Picture']));
	try {
		const files = (await fs.readdir(dir)).filter((file) => /^Picture\.(zip|svg|png|gif|jpe?g|ico)$/i.test(file));
		if (files.length !== 1) { return undefined; }
		const file = await fs.realpath(path.join(dir, files[0]));
		const expected = path.join(await fs.realpath(root), path.relative(root, dir), files[0]);
		if (path.relative(expected, file)) { return undefined; }
		const format = path.extname(file).slice(1).toLowerCase();
		if (format === 'zip') { return await archivePreview(file); }
		if (!FORMATS[format] || (await fs.stat(file)).size > MAX_PREVIEW_BYTES) { return undefined; }
		return imageData(await fs.readFile(file), format);
	} catch (error) {
		log.debug('Миниатюра ' + name + ' недоступна: ' + String(error));
		return undefined;
	}
}
