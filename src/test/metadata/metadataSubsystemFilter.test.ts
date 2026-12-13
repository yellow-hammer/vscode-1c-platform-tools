import * as assert from 'node:assert';
import { computeSubsystemFilter } from '../../features/metadata/metadataSubsystemFilter';
import { MetadataFilterViewProvider, type FilterSelection } from '../../features/metadata/metadataFilterView';
import { directoryKey } from '../../shared/projectLayout';
import { subsystems } from '../fixtures/helpers/subsystems';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('metadataSubsystemFilter: состав отбора', () => {
	const [root] = subsystems.edt;
	const [child, sibling] = root.children;
	const options = { includeNested: true, includeParents: false };

	test('вложенные подсистемы включаются по переключателю', () => {
		const paths = new Set([root.xmlPath]);
		const all = computeSubsystemFilter(subsystems.edt, paths, options);
		const parent = computeSubsystemFilter(subsystems.edt, paths, { ...options, includeNested: false });
		assert.ok(all?.members.get(root.sourceId)?.has('Report.АнализОпроса'));
		assert.deepStrictEqual(parent?.members.get(root.sourceId), new Set(root.contentRefs));
	});

	test('путь к отмеченной подсистеме виден даже без включения объектов родителя', () => {
		const paths = new Set([child.xmlPath]);
		const single = computeSubsystemFilter(subsystems.edt, paths, options);
		assert.deepStrictEqual(single?.subsystemPaths, new Set([directoryKey(root.xmlPath), directoryKey(child.xmlPath)]));
		assert.deepStrictEqual(single?.members.get(root.sourceId), new Set(child.contentRefs));

		const both = computeSubsystemFilter(subsystems.edt, paths, { ...options, includeParents: true });
		assert.deepStrictEqual(both?.members.get(root.sourceId), new Set([...root.contentRefs, ...child.contentRefs]));
		assert.ok(!both?.subsystemPaths.has(directoryKey(sibling.xmlPath)));

		const children = computeSubsystemFilter(subsystems.edt, new Set([child.xmlPath, sibling.xmlPath]), options);
		assert.deepStrictEqual(children?.members.get(root.sourceId), new Set([...child.contentRefs, ...sibling.contentRefs]));
	});

	test('отмеченные подсистемы объединяются в пределах каждого источника', () => {
		const [main, extension] = subsystems.designer;
		const paths = new Set([main.xmlPath, extension.xmlPath]);
		const filter = computeSubsystemFilter(subsystems.designer, paths, options);
		assert.strictEqual(filter?.members.size, 2);
		assert.deepStrictEqual(filter?.members.get(main.sourceId), new Set(main.contentRefs));
		assert.deepStrictEqual(filter?.members.get(extension.sourceId), new Set(extension.contentRefs));
	});
});

suite('metadataSubsystemFilter: выбор в дереве и на панели', () => {
	test('контекстное меню выбирает путь одноимённой подсистемы расширения, сброс снимает флажок сразу', async () => {
		const selections: FilterSelection[] = [];
		const panel = new MetadataFilterViewProvider(
			createMockExtensionContext(),
			async () => subsystems.designer,
			(selection) => selections.push(selection)
		);
		const extension = subsystems.designer[1];
		assert.ok(await panel.select(extension.xmlPath));
		assert.deepStrictEqual(selections[0].checkedPaths, new Set([extension.xmlPath]));
		panel.clear();
		assert.strictEqual(selections[1].checkedPaths.size, 0);
	});

	test('обновление пересчитывает активный отбор и снимает его при удалении подсистемы', async () => {
		let roots = subsystems.edt;
		const selections: FilterSelection[] = [];
		const panel = new MetadataFilterViewProvider(
			createMockExtensionContext(),
			async () => roots,
			(selection) => selections.push(selection)
		);
		const [root] = roots;
		const [child] = root.children;
		assert.ok(await panel.select(child.xmlPath));
		roots = [{ ...root, children: [{ ...child, contentRefs: [] }] }];
		await panel.refresh();
		const updated = selections[1];
		const filter = computeSubsystemFilter(updated.roots, updated.checkedPaths, updated);
		assert.strictEqual(filter?.members.get(root.sourceId)?.size, 0);

		roots = [];
		await panel.refresh();
		const removed = selections[2];
		assert.strictEqual(removed.checkedPaths.size, 0);
		assert.strictEqual(computeSubsystemFilter(removed.roots, removed.checkedPaths, removed), undefined);
	});
});
