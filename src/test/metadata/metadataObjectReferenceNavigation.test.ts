import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { fixturePath } from '../fixtures/helpers/fixturePath';

interface ReferencePoint {
	key: string;
	fieldPath: string;
	names: string[];
	value: string;
}

suite('Переход к ссылке в карточке метаданных', () => {
	test('совпадение значения без совпадения свойства не даёт цели перехода', () => {
		const graph = JSON.parse(readFileSync(fixturePath('er', 'ssl31-anketirovanie.json'), 'utf8')) as {
			edges: { kind: string; targetKey: string }[];
		};
		const owner = graph.edges.find(edge => edge.kind === 'catalogOwners' && edge.targetKey.startsWith('Catalog.'));
		assert.ok(owner);
		const value = owner.targetKey;
		const model = {
			editable: {
				props: { catalog: { owners: [value] } },
				tabs: [{ id: 'edit_owners', groups: [{ fields: [{ path: 'catalog.owners' }] }] }],
			},
		};
		let locate: ((point: ReferencePoint) => (() => unknown) | undefined) | undefined;
		const file = path.resolve(fixturePath(), '../../../resources/webview/metadata-object.js');
		vm.runInNewContext(readFileSync(file, 'utf8'), {
			document: {
				getElementById: (id: string) => id === 'metadata-object-initial' ? { textContent: JSON.stringify(model) } : null,
			},
			window: { addEventListener() {}, createMetadataObjectDataEditors: () => ({}) },
			matchMedia: () => ({ addEventListener() {} }),
			webviewUi: {
				supportNotice() {},
				referenceNavigation(_api: unknown, handler: typeof locate) {
					locate = handler;
				},
			},
		}, { filename: file });
		assert.ok(locate);
		assert.strictEqual(typeof locate({ key: 'owners', fieldPath: 'catalog.owners', names: [], value }), 'function');
		assert.strictEqual(locate({ key: 'contentRefs', fieldPath: 'contentRefs', names: [], value }), undefined);
	});
});
