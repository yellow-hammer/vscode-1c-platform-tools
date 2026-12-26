/**
 * Счётчики рёбер по видам связи для фильтра ER-диаграммы.
 *
 * @module webviews/metadataErCanvas/edgeCounts
 */

import type { ErEdge, ErScope } from '../../features/metadata/er/erTypes';

/** Счётчики и выборка, по которой они посчитаны. */
export interface EdgeCounts {
	readonly scope: ErScope;
	readonly byKind: ReadonlyMap<string, number>;
}

/**
 * Считает рёбра подграфа по видам связи.
 *
 * Подграф не содержит рёбер снятых видов, поэтому их прежние числа сохраняются.
 * Со сменой набора объектов они уже ничего не значат и отбрасываются.
 *
 * @param edges - Рёбра нового подграфа
 * @param scope - Выборка, по которой он построен
 * @param previous - Прежние счётчики
 * @returns Счётчики для новой выборки
 */
export function countEdges(edges: readonly ErEdge[], scope: ErScope, previous?: EdgeCounts): EdgeCounts {
	const byKind = new Map<string, number>();
	if (previous && scope.relationKinds !== null && objectsKey(previous.scope) === objectsKey(scope)) {
		const enabled = new Set(scope.relationKinds);
		for (const [kind, count] of previous.byKind) {
			if (!enabled.has(kind)) {
				byKind.set(kind, count);
			}
		}
	}
	for (const edge of edges) {
		byKind.set(edge.kind, (byKind.get(edge.kind) ?? 0) + 1);
	}
	return { scope, byKind };
}

/** Отбор объектов без учёта видов связи. */
function objectsKey(scope: ErScope): string {
	return JSON.stringify([scope.kind, scope.seeds, scope.hops, scope.objectTypes]);
}
