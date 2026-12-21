/**
 * Тестовые расширения из релизов: выбор файла расширения и версии.
 * Запуск: npm run compile && node --test out/test/testing/extensionReleases.node.js
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { VANESSA_MCP, YAXUNIT, latestExtensionRelease, parseExtensionReleases } from '../../features/testing/extensionReleases';

/** Релиз в виде ответа GitHub API. */
function release(tag: string, assets: string[], extra: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		tag_name: tag,
		prerelease: false,
		draft: false,
		assets: assets.map((name) => ({ name, browser_download_url: `https://example.test/${tag}/${name}` })),
		...extra,
	};
}

describe('релизы тестовых расширений', () => {
	test('из релиза берётся YAxUnit, а не Smoke', () => {
		const [found] = parseExtensionReleases([release('25.12', ['Smoke-25.12.cfe', 'YAxUnit-25.12.cfe'])], YAXUNIT);

		assert.equal(found.tag, '25.12');
		assert.equal(found.assetName, 'YAxUnit-25.12.cfe');
		assert.equal(found.assetUrl, 'https://example.test/25.12/YAxUnit-25.12.cfe');
	});

	test('старое имя файла YAxUnit без версии тоже подходит', () => {
		const [found] = parseExtensionReleases([release('22.11', ['yaxunit.cfe'])], YAXUNIT);

		assert.equal(found.assetName, 'yaxunit.cfe');
	});

	test('MCP Vanessa Automation: файл client_mcp.cfe', () => {
		const found = parseExtensionReleases([
			release('v0.6.6', ['client_mcp.cfe', 'Source code.zip']),
			release('v0.6.5', ['YAxUnit-25.12.cfe']),
		], VANESSA_MCP);

		assert.deepEqual(found.map((item) => `${item.tag} ${item.assetName}`), ['v0.6.6 client_mcp.cfe']);
	});

	test('черновики, релизы без файла и чужие данные пропускаются', () => {
		const found = parseExtensionReleases([
			release('26.01', ['YAxUnit-26.01.cfe'], { draft: true }),
			release('25.13', ['sources.zip']),
			null,
			{ tag_name: 1 },
			release('25.12', ['YAxUnit-25.12.cfe']),
		], YAXUNIT);

		assert.deepEqual(found.map((item) => item.tag), ['25.12']);
		assert.deepEqual(parseExtensionReleases({ message: 'API rate limit exceeded' }, YAXUNIT), []);
	});

	test('по умолчанию последний стабильный, а без стабильных самый новый', () => {
		const releases = parseExtensionReleases([
			release('26.01', ['YAxUnit-26.01.cfe'], { prerelease: true }),
			release('25.12', ['YAxUnit-25.12.cfe']),
			release('25.04', ['YAxUnit-25.04.cfe']),
		], YAXUNIT);

		assert.equal(latestExtensionRelease(releases)?.tag, '25.12');
		assert.equal(latestExtensionRelease(releases.slice(0, 1))?.tag, '26.01');
		assert.equal(latestExtensionRelease([]), undefined);
	});
});
