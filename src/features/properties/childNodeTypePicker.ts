import * as vscode from 'vscode';
import { metadataTypeOptions, typeDisplayText, type MetadataEditOption, type MetadataRefTypeDictionary } from '../metadata/metadataObjectEditSpec';

export function childTypesLabel(types: readonly string[], kindLabels: Readonly<Record<string, string>>): string {
	return types.map((type) => typeDisplayText(type, kindLabels)).join(', ');
}

export async function pickChildTypes(
	name: string,
	current: readonly string[],
	refTypes: MetadataRefTypeDictionary,
	kindLabels: Readonly<Record<string, string>>,
	label = 'Тип реквизита'
): Promise<string[] | undefined> {
	const options = metadataTypeOptions(refTypes, kindLabels);
	const known = new Set(options.map((item) => item.value));
	for (const value of current) {
		if (!known.has(value)) {
			options.push({ label: typeDisplayText(value, kindLabels), value });
		}
	}
	return pickValueTypes(`${label} «${name}»`, current, options);
}

/** Один порядок выбора и одна обработка отмены в дереве, палитре и управляемой форме. */
export async function pickValueTypes(
	title: string, current: readonly string[], options: readonly MetadataEditOption[]
): Promise<string[] | undefined> {
	const items = [...new Map(options.map((option) => [option.value, option])).values()]
		.map(({ label, value, hint }) => ({ label, value, description: hint, picked: current.includes(value) }));
	const selected = await vscode.window.showQuickPick(
		[...items.filter((item) => item.picked), ...items.filter((item) => !item.picked)],
		{ title, placeHolder: 'Выберите один или несколько типов', canPickMany: true, matchOnDescription: true }
	);
	if (!selected) {
		return;
	}
	if (selected.length === 0) {
		void vscode.window.showWarningMessage('Выберите хотя бы один тип.');
		return;
	}
	const values = selected.map((item) => item.value);
	return [...current.filter((type) => values.includes(type)), ...values.filter((type) => !current.includes(type))];
}
