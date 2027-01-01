/** Подсказка для редактируемого синонима или заголовка. */
function synonymFromName(name) {
	// Цифра остаётся с предыдущим словом. Подряд идущие прописные не разделяются.
	const source = String(name || '').trim();
	const words = source.split(/_+|(?<=[\p{Ll}\p{Nd}])(?=\p{Lu})/u).filter(Boolean);
	return words.map((word, index) => {
		if (index === 0) {
			return word[0].toUpperCase() + word.slice(1);
		}
		// В конце имени Конфигуратор сохраняет одиночную прописную. Подчёркивание после неё меняет результат.
		if (index === words.length - 1 && word.length === 1 && !source.endsWith('_')) {
			return word;
		}
		return /^\p{Lu}{2}/u.test(word) ? word : word[0].toLowerCase() + word.slice(1);
	}).join(' ');
}
