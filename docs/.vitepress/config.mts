import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Картинки сайта берутся из ресурсов расширения, чтобы не хранить копии в docs/.
const sharedAssets: Record<string, string> = {
	'favicon.png': path.join(repoRoot, 'resources', '1c-icon.png'),
	'cat-hi.png': path.join(repoRoot, 'resources', 'brand', 'cat-hi.png'),
};

const contentTypes: Record<string, string> = {
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.gif': 'image/gif',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
};

function sendFile(res: { setHeader(name: string, value: string): void; pipe?: unknown }, file: string) {
	res.setHeader('Content-Type', contentTypes[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
	fs.createReadStream(file).pipe(res as NodeJS.WritableStream);
}

function sharedAssetsPlugin() {
	return {
		name: 'shared-assets-from-resources',
		configureServer(server: { middlewares: { use(fn: (req: any, res: any, next: () => void) => void): void } }) {
			server.middlewares.use((req, res, next) => {
				const pathname = decodeURIComponent((req.url ?? '').split('?')[0]);
				const name = Object.keys(sharedAssets).find(
					(asset) => pathname === `/${asset}` || pathname.endsWith(`/${asset}`)
				);
				if (name) {
					return sendFile(res, sharedAssets[name]);
				}
				// Страницы ссылаются на ../resources и ../walkthrough — на dev-сервере
				// эти пути выпадают из docs/, поэтому отдаём их из корня репозитория.
				const match = pathname.match(/^\/(resources|walkthrough)\/(.+)$/);
				if (match) {
					const file = path.join(repoRoot, match[1], match[2]);
					const insideRepo = path.resolve(file).startsWith(path.join(repoRoot, match[1]) + path.sep);
					if (insideRepo && fs.existsSync(file) && fs.statSync(file).isFile()) {
						return sendFile(res, file);
					}
				}
				next();
			});
		},
	};
}

// Руководства в порядке каталога docs/README.md.
const guides = [
	{ text: '1С: Проекты', link: '/projects' },
	{ text: '1С: Администрирование', link: '/admin' },
	{ text: '1С: Инструменты', link: '/tools' },
	{ text: '1С: Служебные файлы', link: '/service-files' },
	{ text: 'Профили запуска', link: '/launch-profiles' },
	{ text: 'Настройки окружения', link: '/environment' },
	{ text: '1С: Отладка', link: '/debug' },
	{ text: '1С: Метаданные', link: '/metadata' },
	{ text: 'ER-диаграммы', link: '/er-diagrams' },
	{ text: '1С: Артефакты', link: '/artifacts' },
	{ text: '1С: Пакеты', link: '/packages' },
	{ text: '1С: Список дел', link: '/todo' },
	{ text: 'Тестирование', link: '/testing' },
	{ text: 'Автономный сервер', link: '/autonomous-server' },
	{ text: 'Данные через OData', link: '/odata' },
	{ text: 'Автоматизация', link: '/automation' },
	{ text: 'Docker', link: '/docker' },
	{ text: 'Внешние компоненты', link: '/components' },
	{ text: 'AI-агенты', link: '/ai-mcp' },
	{ text: 'Сочетания клавиш', link: '/keyboard' },
];

// Якоря заголовков как на GitHub, где ссылки docs тоже работают
const slugify = (text: string): string =>
	text
		.normalize('NFC')
		.trim()
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
		.replace(/ /g, '-')
		.replace(/^(\d)/, '_$1');

export default defineConfig({
	lang: 'ru-RU',
	title: '1C: Platform Tools',
	description:
		'Расширение Visual Studio Code (Cursor, Windsurf, VSCodium, Kiro, Antigravity IDE): проекты 1C:Конфигуратор, 1C:EDT и OneScript, метаданные, отладка, тестирование, автоматизация и MCP.',
	base: '/vscode-1c-platform-tools/',
	srcExclude: ['README.md'],
	cleanUrls: true,
	lastUpdated: true,
	head: [['link', { rel: 'icon', type: 'image/png', href: '/vscode-1c-platform-tools/favicon.png' }]],
	markdown: { anchor: { slugify } },
	vite: { plugins: [sharedAssetsPlugin()] },
	async buildEnd(siteConfig) {
		for (const [name, source] of Object.entries(sharedAssets)) {
			await fs.promises.copyFile(source, path.join(siteConfig.outDir, name));
		}
	},
	themeConfig: {
		logo: '/favicon.png',
		siteTitle: 'Platform Tools',
		nav: [
			{ text: 'Начало работы', link: '/getting-started', activeMatch: '^/getting-started' },
			{ text: 'Руководства', link: '/projects', activeMatch: '^/(?!$|getting-started|support)' },
			{
				text: 'Установить',
				items: [
					{
						text: 'Visual Studio Code',
						link: 'https://marketplace.visualstudio.com/items?itemName=yellow-hammer.1c-platform-tools',
					},
					{
						text: 'Cursor, Windsurf, VSCodium, Kiro, Antigravity IDE',
						link: 'https://open-vsx.org/extension/yellow-hammer/1c-platform-tools',
					},
					{
						text: 'Файл .vsix из релизов',
						link: 'https://github.com/yellow-hammer/vscode-1c-platform-tools/releases',
					},
				],
			},
			{ text: 'Поддержать', link: '/support', activeMatch: '^/support' },
		],
		sidebar: [
			{ text: 'Начало работы', items: [{ text: 'С чего начать', link: '/getting-started' }] },
			{ text: 'Руководства по функциям', items: guides },
			// Страницы приходят из репозитория MCP-сервера: docs/external-docs.json, scripts/sync-docs.mjs
			{
				text: 'MCP-сервер',
				items: [
					{ text: 'Установка и подключение', link: '/mcp/' },
					{ text: 'Параметры инструментов', link: '/mcp/tool-parameters' },
					{ text: 'Что писать агенту', link: '/mcp/examples' },
				],
			},
		],
		socialLinks: [
			{
				icon: {
					svg: '<svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>VS Marketplace</title><path d="M23.15 2.587 18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z"/></svg>',
				},
				link: 'https://marketplace.visualstudio.com/items?itemName=yellow-hammer.1c-platform-tools',
				ariaLabel: 'Установить из VS Marketplace',
			},
			{
				icon: {
					svg: '<svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>Open VSX</title><path d="M12 1.5 2.6 6.75v10.5L12 22.5l9.4-5.25V6.75L12 1.5zm0 2.3 7.4 4.14v8.12L12 20.2l-7.4-4.14V7.94L12 3.8zm0 3.05L7.3 9.5v5l4.7 2.65 4.7-2.65v-5L12 6.85zm0 2.3 2.7 1.52v2.86L12 15.15 9.3 13.63v-2.86L12 9.25z"/></svg>',
				},
				link: 'https://open-vsx.org/extension/yellow-hammer/1c-platform-tools',
				ariaLabel: 'Установить из Open VSX для Cursor, Windsurf, VSCodium, Kiro и Antigravity IDE',
			},
			{ icon: 'github', link: 'https://github.com/yellow-hammer/vscode-1c-platform-tools' },
		],
		search: {
			provider: 'local',
			options: {
				translations: {
					button: { buttonText: 'Поиск', buttonAriaLabel: 'Поиск по документации' },
					modal: {
						displayDetails: 'Показать подробности',
						resetButtonTitle: 'Сбросить запрос',
						backButtonTitle: 'Закрыть поиск',
						noResultsText: 'Ничего не найдено по запросу',
						footer: {
							selectText: 'выбрать',
							navigateText: 'перейти',
							closeText: 'закрыть',
						},
					},
				},
			},
		},
		outline: { label: 'На этой странице' },
		docFooter: { prev: 'Назад', next: 'Вперёд' },
		lastUpdated: { text: 'Обновлено' },
		darkModeSwitchLabel: 'Тема',
		lightModeSwitchTitle: 'Переключить на светлую тему',
		darkModeSwitchTitle: 'Переключить на тёмную тему',
		sidebarMenuLabel: 'Меню',
		returnToTopLabel: 'Наверх',
		langMenuLabel: 'Язык',
		editLink: {
			pattern: ({ filePath }) =>
				filePath.startsWith('mcp/')
					? `https://github.com/yellow-hammer/mcp-1c-platform-tools/edit/main/docs/${filePath.slice('mcp/'.length)}`
					: `https://github.com/yellow-hammer/vscode-1c-platform-tools/edit/main/docs/${filePath}`,
			text: 'Предложить правку на GitHub',
		},
		footer: {
			message: 'Распространяется по лицензии MIT.',
			copyright: '© Ivan Karlo и участники проекта',
		},
	},
});
