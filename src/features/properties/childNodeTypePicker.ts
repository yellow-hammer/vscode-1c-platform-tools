import * as vscode from 'vscode';
import { PRIMITIVE_TYPES, refTypeName, typeDisplayText } from '../metadata/metadataObjectEditSpec';

export function childTypesLabel(types: readonly string[], kindLabels: Readonly<Record<string, string>>): string {
	return types.map((type) => typeDisplayText(type, kindLabels)).join(', ');
}

export async function pickChildTypes(
	name: string,
	current: readonly string[],
	refTypes: Readonly<Record<string, unknown>>,
	kindLabels: Readonly<Record<string, string>>
): Promise<string[] | undefined> {
	const items: (vscode.QuickPickItem & { value: string })[] = PRIMITIVE_TYPES.map(({ label, value }) => ({
		label, value, picked: current.includes(value),
	}));
	for (const [kind, types] of Object.entries(refTypes)) {
		if (!Array.isArray(types)) {
			continue;
		}
		for (const value of types) {
			if (typeof value === 'string' && !items.some((item) => item.value === value)) {
				items.push({ label: refTypeName(value), description: kindLabels[kind] ?? kind, value, picked: current.includes(value) });
			}
		}
	}
	for (const value of current) {
		if (!items.some((item) => item.value === value)) {
			items.push({ label: typeDisplayText(value, kindLabels), value, picked: true });
		}
	}
	const selected = await vscode.window.showQuickPick(
		[...items.filter((item) => item.picked), ...items.filter((item) => !item.picked)],
		{ title: `Тип реквизита «${name}»`, canPickMany: true, matchOnDescription: true }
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
