import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import * as vm from 'node:vm';
import * as vscode from 'vscode';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { commandPictureReference } from '../../features/metadata/formAppearanceProperties';
import { PicturePicker, pictureVariant, validPictureChoice } from '../../features/metadata/metadataPicture';

suite('Выбор картинки из палитры', () => {
	test('общий предпросмотр принимает данные картинки и отклоняет внешние адреса', () => {
		const resource = (...parts: string[]) => fixturePath('../../..', 'resources', ...parts);
		const script = readFileSync(resource('webview', 'shared', 'picture-picker.js'), 'utf8');
		const picker = {} as { setPicturePreview(image: { src: string }, value: unknown): boolean };
		vm.runInNewContext(script, { window: picker });
		const data = readFileSync(resource('metadata-tree-icons', 'catalog.svg')).toString('base64');
		const preview = 'data:image/svg+xml;base64,' + data;
		const image = { src: '' };
		assert.ok(picker.setPicturePreview(image, preview));
		assert.strictEqual(image.src, preview);
		for (const source of [undefined, 'https://example.org/icon.png', 'data:text/plain;base64,' + data, preview + '?']) {
			assert.strictEqual(picker.setPicturePreview(image, source), false);
			assert.strictEqual(image.src, preview);
		}
	});

	test('миниатюра из набора учитывает масштаб, формат и неоднозначность', () => {
		assert.strictEqual(pictureVariant(['manifest.xml', '100.gif', '150.gif', '200.gif']), '150.gif');
		assert.strictEqual(pictureVariant(['l.png', 'a1.png', 'm.png', 'x.png']), 'm.png');
		assert.strictEqual(pictureVariant(['RegECS_85.png', 'RegECS_100.png']), 'RegECS_100.png');
		assert.strictEqual(pictureVariant(['picture.svg', '150.png']), 'picture.svg');
		assert.strictEqual(pictureVariant(['a_100.png', 'b_100.png']), undefined);
		assert.strictEqual(pictureVariant(['../150.gif', 'manifest.xml']), undefined);
	});

	test('команда формы различает замену, снятие картинки и правку других свойств', () => {
		assert.strictEqual(commandPictureReference(undefined), undefined);
		assert.strictEqual(commandPictureReference(''), '');
		assert.strictEqual(commandPictureReference(JSON.stringify({ variant: 'common', reference: 'Печать' })), 'CommonPicture.Печать');
		assert.strictEqual(commandPictureReference(JSON.stringify({ variant: 'standard', reference: 'Write' })), 'StdPicture.Write');
		assert.throws(() => commandPictureReference(JSON.stringify({ variant: 'unsupported' })));
	});

	test('ограничения источника, ручное имя и очистка проверяются раздельно', () => {
		const options = { variants: ['common'] };
		const names = new Set(['СохранитьКак']);
		const selected = { variant: 'common', reference: 'СохранитьКак' };
		assert.ok(validPictureChoice(selected, options, names));
		assert.ok(!validPictureChoice({ ...selected, variant: 'standard' }, options, names));
		assert.ok(!validPictureChoice(selected, options, new Set()));
		assert.ok(validPictureChoice(selected, { ...options, allowName: true }, new Set()));
		assert.ok(!validPictureChoice({ variant: 'common', reference: '../Картинка' }, { ...options, allowName: true }, names));
		assert.ok(validPictureChoice({ variant: '', reference: '' }, options, names));
		assert.ok(!validPictureChoice(undefined, options, names));
	});

	test('смена объекта отменяет выбор, запоздалый ответ не меняет новую форму', async () => {
		const messages = new vscode.EventEmitter<unknown>();
		const sent: { type: string; request: number }[] = [];
		const picker = new PicturePicker({
			onDidReceiveMessage: messages.event,
			postMessage: async (message: typeof sent[number]) => { sent.push(message); return true; },
		});
		const options = { variants: ['standard'], allowName: true };
		const first = picker.choose(options);
		const request = sent.at(-1)!.request;
		const second = picker.choose(options);
		assert.strictEqual(await first, undefined);
		const choice = { variant: 'standard', reference: 'CheckAll' };
		messages.fire({ type: 'pictureChoice', request, choice });
		const next = { ...choice, reference: 'Refresh' };
		messages.fire({ type: 'pictureChoice', request: sent.at(-1)!.request, choice: next });
		assert.deepStrictEqual(await second, next);
		const third = picker.choose(options);
		picker.cancel();
		assert.strictEqual(await third, undefined);
		messages.dispose();
	});
});
