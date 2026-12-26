import * as assert from 'node:assert';
import type { ErEdge, ErScope } from '../../features/metadata/er/erTypes';
import { countEdges } from '../../webviews/metadataErCanvas/edgeCounts';

const SCOPE: ErScope = {
	kind: 'object',
	label: '',
	seeds: ['Document.Заказ'],
	hops: 1,
	objectTypes: [],
	relationKinds: null,
};

function edges(...kinds: string[]): ErEdge[] {
	return kinds.map((kind) => ({ sourceKey: 'a', targetKey: 'b', kind, cardinality: '', via: [] }));
}

suite('ER-диаграмма: счётчики связей', () => {
	const before = countEdges(edges('owner', 'owner', 'movement'), SCOPE);

	test('снятый вид связи сохраняет своё число', () => {
		const next = countEdges(edges('movement'), { ...SCOPE, relationKinds: ['movement'] }, before);

		assert.deepStrictEqual(Object.fromEntries(next.byKind), { owner: 2, movement: 1 });
	});

	test('включённый вид без связей теряет прежнее число', () => {
		const next = countEdges(edges('owner'), { ...SCOPE, relationKinds: ['owner', 'movement'] }, before);

		assert.deepStrictEqual(Object.fromEntries(next.byKind), { owner: 1 });
	});

	for (const [name, change] of [
		['объекта', { seeds: ['Catalog.Валюты'] }],
		['глубины', { hops: 2 }],
		['отбора по типам', { objectTypes: ['Catalog'] }],
	] as [string, Partial<ErScope>][]) {
		test(`смена ${name} сбрасывает числа и у снятых видов`, () => {
			const next = countEdges(edges('movement'), { ...SCOPE, ...change, relationKinds: ['movement'] }, before);

			assert.deepStrictEqual(Object.fromEntries(next.byKind), { movement: 1 });
		});
	}
});
