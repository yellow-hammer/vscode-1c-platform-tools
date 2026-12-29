/** Представление типов в составе объекта и дереве реквизитов формы. Исходный DTO не меняется. */
const metadataTypes = (() => {
	const shapes = {
		string: 'M1.5 4.5h13v7h-13z M4 6.5v3',
		number: 'M6 2 4 14M12 2l-2 12M2 6h12M1 10h12',
		boolean: 'M2 2h12v12H2z M4.5 8l2.5 2.5 4.5-5',
		date: 'M2 3.5h12v10H2z M2 6.5h12M5 2v3M11 2v3M5 9h1M9 9h1',
		catalog: 'M2 2h12v12H2z M2 6h12M2 10h12M6 6v8',
		enum: 'M5 3 2 8l3 5M11 3l3 5-3 5M7 8h2',
		defined: 'M8 1.5 14.5 8 8 14.5 1.5 8z M6 8h4',
		multiple: 'M2 2h8v8H2z M10 6h4v8H6v-4',
		table: 'M1 3h14v10H1z M1 6h14M5 6v7M10 6v7',
		other: 'M2 8h12',
	};

	function icon(kind) {
		const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('class', 'metadata-type-icon');
		svg.setAttribute('data-kind', kind);
		svg.setAttribute('viewBox', '0 0 16 16');
		svg.setAttribute('aria-hidden', 'true');
		const path = document.createElementNS(svg.namespaceURI, 'path');
		path.setAttribute('d', shapes[kind]);
		svg.append(path);
		return svg;
	}

	function kindOf(values) {
		if (values.length > 1) { return 'multiple'; }
		const value = values[0] || '';
		if (value === 'xs:string') { return 'string'; }
		if (value === 'xs:decimal') { return 'number'; }
		if (value === 'xs:boolean') { return 'boolean'; }
		if (value === 'xs:dateTime') { return 'date'; }
		if (value.startsWith('cfg:EnumRef.')) { return 'enum'; }
		if (value.startsWith('cfg:DefinedType.')) { return 'defined'; }
		if (value.startsWith('cfg:')) { return 'catalog'; }
		return 'other';
	}

	function qualifier(type, value) {
		if (value === 'xs:string' && Number(type.stringQualifiers?.length) > 0) {
			return ' (' + type.stringQualifiers.length + ')';
		}
		if (value === 'xs:decimal' && type.numberQualifiers?.digits) {
			const { digits, fractionDigits } = type.numberQualifiers;
			return ' (' + [digits, fractionDigits].filter((part) => part != null && part !== '').join(', ') + ')';
		}
		if (value === 'xs:dateTime') {
			switch (type.dateQualifiers?.dateFractions) {
				case 'TIME': return ' (время)';
				case 'DATE_TIME': return ' (дата и время)';
			}
		}
		return '';
	}

	function describe(type, label) {
		const values = [type?.types, type?.typeSets].flatMap((list) =>
			Array.isArray(list) ? list.filter((value) => typeof value === 'string') : []);
		const names = values.map((value) => label(value) + qualifier(type, value));
		const short = values.map((value, i) => /^cfg:\w+\./.test(value) ? value.slice(value.indexOf('.') + 1) : names[i]);
		return { kind: kindOf(values), text: short.join(', '), title: names.join(', ') };
	}

	return { describe, icon };
})();
