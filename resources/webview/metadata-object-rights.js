(function () {
	'use strict';

	/** При выдаче нужны все связанные права, при снятии уходят зависящие от него. */
	function linked(requires, right, value) {
		const others = value
			? requires[right] || []
			: Object.keys(requires).filter((name) => requires[name].includes(right));
		return [right, ...others];
	}

	function role(objects, labels, edits, byDefault) {
		const stored = new Map(objects.map((object) => [object.name.toLowerCase(), object.rights]));
		const kinds = labels.rightsByKind || {};
		const tags = Object.keys(kinds);
		const canEdit = tags.length > 0 && tags.every((tag) => labels.requiresByKind?.[tag]);
		const names = new Map(Object.keys(labels.rights || {}).map((name) => [name.toLowerCase(), name]));

		function row(name) {
			const parts = name.split('.');
			const tag = parts[0];
			const child = parts.length > 2;
			const entries = stored.get(name.toLowerCase()) || [];
			// Для подчинённых объектов известны только записанные права, без умолчания владельца.
			const values = new Map(entries.map(({ name, value }) => [names.get(name.toLowerCase()) || name, value]));
			const rights = child ? [...values.keys()] : kinds[tag] || [];
			return { name, tag, child, rights, values };
		}

		function baseline(item, right) {
			return item.values.get(right) ?? (!item.child && item.rights.includes(right) && byDefault());
		}

		function checked(item, right) {
			const explicit = (name) => edits.get(item.name + ' ' + name) ?? item.values.get(name);
			const requires = labels.requiresByKind?.[item.tag]?.[right] || [];
			return explicit(right) ?? (baseline(item, right) && requires.every((name) => explicit(name) !== false));
		}

		function hasRights(item) {
			return item.rights.some((right) => checked(item, right) || edits.has(item.name + ' ' + right));
		}

		function toggle(item, right, value, keepDraft = false) {
			if (!canEdit || !item.rights.includes(right)) {
				return;
			}
			const requires = item.child ? {} : labels.requiresByKind[item.tag];
			for (const name of linked(requires, right, value)) {
				if (!item.rights.includes(name)) {
					continue;
				}
				const key = item.name + ' ' + name;
				if (value !== baseline(item, name)) {
					edits.set(key, value);
				} else if (!keepDraft) {
					edits.delete(key);
				}
			}
		}

		/** Зависимости, совпадавшие с прежним умолчанием, могли не попасть в черновик. */
		function refreshDependencies() {
			for (const [key, value] of [...edits]) {
				const space = key.indexOf(' ');
				toggle(row(key.slice(0, space)), key.slice(space + 1), value, true);
			}
		}

		return { canEdit, row, checked, hasRights, toggle, refreshDependencies };
	}

	window.metadataObjectRights = { role, linked };
})();
