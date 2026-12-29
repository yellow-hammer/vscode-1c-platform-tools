/** Редакторы составных свойств оформления из словаря md-sparrow. */
import * as vscode from 'vscode';
import { picturePreview, type ChoosePicture, type PictureSource } from './metadataPicture';

export type FormAppearanceKind = 'color' | 'font' | 'picture';

/** Значение свойства оформления формы, как его отдаёт md-sparrow. */
export interface FormStructuredProperty {
	variant: string;
	color?: string;
	reference?: string;
	faceName?: string;
	height?: number;
	scale?: number;
	lineHeight?: number;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	strikeout?: boolean;
}

const DEFAULT_VALUE = 'По умолчанию';
const VARIANTS: Record<FormAppearanceKind, Record<string, string>> = {
	color: {
		rgb: 'Цвет RGB',
		style: 'Цвет стиля',
		system: 'Системный цвет',
		web: 'Цвет HTML',
		palette: 'Цвет палитры',
		auto: 'Авто',
	},
	font: {
		absolute: 'Шрифт и размер',
		style: 'Шрифт стиля',
		system: 'Системный шрифт',
		auto: 'Авто',
	},
	picture: {
		standard: 'Стандартная картинка',
		common: 'Общая картинка',
	},
};

export const COMMAND_PICTURES = Object.keys(VARIANTS.picture);

export function commandPictureReference(value: string | undefined): string | undefined {
	if (!value) { return value; }
	const change = formAppearanceChange('picture', COMMAND_PICTURES, value);
	if (!('structuredValue' in change) || !change.structuredValue.reference) {
		throw new Error('Не указано имя картинки.');
	}
	const { variant, reference } = change.structuredValue;
	return (variant === 'common' ? 'CommonPicture.' : 'StdPicture.') + reference;
}

const FONT_FLAGS = [
	{ name: 'bold', label: 'Полужирный' },
	{ name: 'italic', label: 'Курсив' },
	{ name: 'underline', label: 'Подчёркнутый' },
	{ name: 'strikeout', label: 'Зачёркнутый' },
] as const;

const COLORS = [
	{ label: 'Чёрный', description: '#000000' },
	{ label: 'Белый', description: '#FFFFFF' },
	{ label: 'Красный', description: '#FF0000' },
	{ label: 'Зелёный', description: '#008000' },
	{ label: 'Синий', description: '#0000FF' },
	{ label: 'Жёлтый', description: '#FFFF00' },
];

export function isFormAppearanceKind(kind: string): kind is FormAppearanceKind {
	return kind === 'color' || kind === 'font' || kind === 'picture';
}

export function formAppearanceVariants(kind: FormAppearanceKind, variants?: readonly string[]): string[] {
	return (variants ?? []).filter((variant) => Object.hasOwn(VARIANTS[kind], variant));
}

export function formAppearanceSummary(
	kind: FormAppearanceKind, value?: FormStructuredProperty, fallback?: string
): string {
	if (!value) {
		return fallback === 'auto' ? 'Авто' : fallback || DEFAULT_VALUE;
	}
	if (kind === 'picture' && value.variant === 'unsupported') {
		return 'Картинка из файла формы';
	}
	if (value.variant === 'rgb' && value.color) {
		return value.color.toUpperCase();
	}
	const parts: string[] = [];
	if (value.reference) {
		parts.push(kind === 'font' && value.variant === 'system' && value.reference === 'DefaultGUIFont'
			? 'Шрифт диалогов и меню' : value.reference);
	} else if (value.variant === 'absolute' && value.faceName) {
		parts.push(value.faceName);
	}
	if (value.height !== undefined) {
		parts.push(`${value.height} пт`);
	}
	if (value.scale !== undefined) {
		parts.push(`${value.scale}%`);
	}
	if (value.lineHeight !== undefined) {
		parts.push(`высота строки ${value.lineHeight}`);
	}
	for (const { name, label } of FONT_FLAGS) {
		if (value[name]) {
			parts.push(label.toLocaleLowerCase('ru'));
		}
	}
	return parts.join(', ') || (Object.hasOwn(VARIANTS[kind], value.variant)
		? VARIANTS[kind][value.variant] : fallback || 'Особое оформление');
}

export function formAppearanceChange(
	kind: FormAppearanceKind, variants: readonly string[] | undefined, value: string
): { value: null } | { structuredValue: FormStructuredProperty } {
	if (!value) {
		return { value: null };
	}
	const structured = JSON.parse(value) as FormStructuredProperty | null;
	if (!structured || !formAppearanceVariants(kind, variants).includes(structured.variant)) {
		throw new Error('Вариант оформления недоступен. Выберите значение снова.');
	}
	return { structuredValue: structured };
}

/** Выбор оформления меняет только черновик палитры. */
export async function pickFormAppearanceProperty(
	kind: FormAppearanceKind,
	label: string,
	values: readonly string[] | undefined,
	fields: readonly string[] | undefined,
	value: string,
	edt: boolean,
	choose: ChoosePicture,
	pictureSource?: PictureSource
): Promise<{ value: string; summary: string; preview?: string } | undefined> {
	const current = value ? JSON.parse(value) as FormStructuredProperty : undefined;
	const variants = formAppearanceVariants(kind, values);
	if (kind === 'picture') {
		const next = await choose({ source: pictureSource, current, variants, allowName: true });
		if (!next) { return undefined; }
		if (!next.reference) { return { value: '', summary: DEFAULT_VALUE }; }
		const preview = next.variant === 'common' && pictureSource
			? await picturePreview(pictureSource.configurationXml, 'CommonPicture.' + next.reference) : undefined;
		return { value: JSON.stringify(next), summary: formAppearanceSummary(kind, next), preview };
	}
	const choice = await vscode.window.showQuickPick([
		{ variant: '', label: DEFAULT_VALUE },
		...variants.map((variant) => ({
			variant,
			label: VARIANTS[kind][variant],
			description: variant === current?.variant ? formAppearanceSummary(kind, current) : undefined,
		})),
	], { title: label });
	if (!choice) {
		return undefined;
	}
	if (!choice.variant) {
		return { value: '', summary: DEFAULT_VALUE };
	}
	const existing = current?.variant === choice.variant ? current : undefined;
	let next: FormStructuredProperty | undefined;
	if (kind === 'font') {
		next = await pickFont(choice.variant, label, new Set(fields ?? []), edt, existing);
	} else {
		next = await pickColor(choice.variant, label, existing);
	}
	return next ? { value: JSON.stringify(next), summary: formAppearanceSummary(kind, next) } : undefined;
}

async function pickColor(variant: string, title: string, current?: FormStructuredProperty): Promise<FormStructuredProperty | undefined> {
	if (variant === 'auto') {
		return { variant };
	}
	if (variant !== 'rgb') {
		const reference = await pickReference(title, VARIANTS.color[variant], current?.reference, variant === 'palette');
		return reference === undefined ? undefined : { variant, reference };
	}
	const choice = await vscode.window.showQuickPick([...COLORS, { label: 'Другой цвет…', description: '' }], { title });
	if (!choice) {
		return undefined;
	}
	const hex = choice.description || await vscode.window.showInputBox({
		title,
		value: current?.color ?? '#000000',
		prompt: 'Шестнадцатеричный цвет RGB',
		placeHolder: '#A0B1C2',
		validateInput: (input) => /^#?[a-f\d]{6}$/i.test(input.trim()) ? undefined : 'Введите цвет в формате #RRGGBB.',
	});
	return hex ? { variant, color: '#' + hex.trim().replace(/^#/, '').toUpperCase() } : undefined;
}

async function pickFont(
	variant: string, title: string, fields: ReadonlySet<string>, edt: boolean, current?: FormStructuredProperty
): Promise<FormStructuredProperty | undefined> {
	const next: FormStructuredProperty = { ...current, variant };
	const referenceVariant = variant === 'style' || variant === 'system';
	if (referenceVariant && !next.reference) {
		next.reference = await pickReference(title, VARIANTS.font[variant]);
		if (next.reference === undefined) {
			return undefined;
		}
	}
	if (!current && variant === 'absolute') {
		next.faceName = 'Arial';
		next.height = 10;
	}
	const fontFields = [
		{ name: 'faceName', label: 'Название шрифта' },
		{ name: 'height', label: 'Размер в пунктах' },
		{ name: 'scale', label: 'Масштаб в процентах' },
		{ name: 'lineHeight', label: 'Высота строки' },
		...FONT_FLAGS,
	] as const;
	const options = fontFields.filter(({ name }) => fields.has(name)
		|| (variant === 'absolute' && (name === 'faceName' || name === 'height')));
	for (;;) {
		const choice = await vscode.window.showQuickPick([
			{ name: 'done' as const, label: 'Готово' },
			...(referenceVariant ? [{ name: 'reference' as const, label: VARIANTS.font[variant], description: next.reference }] : []),
			...options.map((option) => ({ ...option, description: fontFieldLabel(next[option.name]) })),
		], { title });
		if (!choice) {
			return undefined;
		}
		const { name, label } = choice;
		if (name === 'done') {
			return next;
		}
		if (name === 'reference') {
			next.reference = await pickReference(title, label, next.reference) ?? next.reference;
		} else if (name === 'faceName') {
			const input = await vscode.window.showInputBox({ title, prompt: label, value: next.faceName });
			if (input !== undefined) {
				next.faceName = input.trim() || undefined;
			}
		} else if (name === 'height' || name === 'scale' || name === 'lineHeight') {
			const number = await pickFontNumber(title, label, next[name], edt && name === 'scale');
			if (number !== undefined) {
				next[name] = number ?? undefined;
			}
		} else {
			const picked = await vscode.window.showQuickPick([
				{ label: DEFAULT_VALUE, value: undefined }, { label: 'Да', value: true }, { label: 'Нет', value: false },
			], { title: label });
			if (picked) {
				next[name] = picked.value;
			}
		}
	}
}

function fontFieldLabel(value: string | number | boolean | undefined): string {
	return typeof value === 'boolean' ? (value ? 'Да' : 'Нет') : String(value ?? DEFAULT_VALUE);
}

async function pickReference(title: string, prompt: string, value?: string, palette = false): Promise<string | undefined> {
	const identifier = /^[\p{L}_][\p{L}\p{N}_]*$/u;
	const paletteId = /^#@(?:\d+|-?\d+:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;
	return (await vscode.window.showInputBox({
		title, prompt, value,
		validateInput: (input) => identifier.test(input.trim()) || (palette && paletteId.test(input.trim()))
			? undefined : palette ? 'Введите имя или идентификатор цвета палитры.' : 'Введите имя.',
	}))?.trim();
}

/** Пустое необязательное значение отличаем от отмены ввода. */
async function pickFontNumber(title: string, prompt: string, value?: number, integer = false): Promise<number | null | undefined> {
	const number = (input: string) => Number(input.trim().replace(',', '.'));
	const pattern = integer ? /^\d+$/ : /^\d+(?:[.,]\d+)?$/;
	const selected = await vscode.window.showInputBox({
		title, prompt, value: value?.toString(),
		validateInput: (input) => !input.trim() || (pattern.test(input.trim()) && Number.isFinite(number(input)) && number(input) > 0)
			? undefined : integer ? 'Введите целое положительное число.' : 'Введите положительное число.',
	});
	return selected === undefined ? undefined : selected.trim() ? number(selected) : null;
}
