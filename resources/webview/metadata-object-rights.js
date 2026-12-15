(function () {
	'use strict';

	/** При выдаче нужны все связанные права, при снятии уходят зависящие от него. */
	function linked(requires, right, value) {
		const others = value
			? requires[right] || []
			: Object.keys(requires).filter((name) => requires[name].includes(right));
		return [right, ...others];
	}

	/** Связи, которые редактор учитывал до появления словаря зависимостей в md-sparrow. */
	const basicRequires = {
		Update: ['Read'],
		Delete: ['Read'],
		Posting: ['Read', 'Update'],
		UndoPosting: ['Read', 'Update'],
		InteractiveInsert: ['Insert'],
		InteractiveDelete: ['Read', 'Delete'],
		InteractiveDeleteMarked: ['Read', 'Delete']
	};

	function role(objects, labels, edits, roleFlagChecked) {
		const stored = new Map(objects.map((object) => [object.name.toLowerCase(), object.rights]));
		const kinds = labels.rightsByKind || {};
		const names = new Map(Object.keys(labels.rights || {}).map((name) => [name.toLowerCase(), name]));

		function row(name) {
			const parts = name.split('.');
			const kind = parts.at(-2);
			const entries = stored.get(name.toLowerCase()) || [];
			const values = new Map(entries.map(({ name, value }) => [names.get(name.toLowerCase()) || name, value]));
			const rights = kinds[kind] || (parts.length > 2 ? [...values.keys()] : []);
			const requires = labels.requiresByKind ? labels.requiresByKind[kind] || {} : basicRequires;
			const flag = kind === 'Attribute' ? 'setForAttributesByDefault' : 'setForNewObjects';
			return { name, tag: parts[0], rights, values, requires, flag };
		}

		function baseline(item, right) {
			return item.values.get(right) ?? (item.rights.includes(right) && roleFlagChecked(item.flag));
		}

		function checked(item, right) {
			const explicit = (name) => edits.get(item.name + ' ' + name) ?? item.values.get(name);
			const requires = item.requires[right] || [];
			return explicit(right) ?? (baseline(item, right) && requires.every((name) => explicit(name) !== false));
		}

		function hasRights(item) {
			return item.rights.some((right) => checked(item, right) || edits.has(item.name + ' ' + right));
		}

		function toggle(item, right, value, keepDraft = false) {
			if (!item.rights.includes(right)) {
				return;
			}
			for (const name of linked(item.requires, right, value)) {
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

		return { row, checked, hasRights, toggle, refreshDependencies };
	}

	window.metadataObjectRights = { role, linked };
})();
