import * as assert from 'node:assert';
import { parseSettingsJson } from '../../shared/settingsJson';
import {
	BSL_MCP_SERVER,
	CURSOR_MCP,
	DEBUG_MCP_SERVER,
	VSCODE_MCP,
	agentMcpConfig,
	bslMcpUrl,
	debugMcpUrl,
	hasBslServer,
	hasDebugMcpServer,
	withBslServer,
	withDebugMcpServer,
	withWorkspaceSettings,
} from '../../features/serviceFiles/bslMcp';

const url = bslMcpUrl('8236');

suite('MCP BSL LS: конфиг агента', () => {
	test('Cursor пишет в .cursor/mcp.json, VS Code в .vscode/mcp.json', () => {
		assert.strictEqual(agentMcpConfig('Cursor'), CURSOR_MCP);
		assert.strictEqual(agentMcpConfig('Visual Studio Code'), VSCODE_MCP);
	});

	test('нового файла: запись сервера в формате агента', () => {
		const cursor = parseSettingsJson(withBslServer('', CURSOR_MCP, url));
		assert.deepStrictEqual(cursor, { mcpServers: { [BSL_MCP_SERVER]: { disabled: false, url } } });
		const vscode = parseSettingsJson(withBslServer('', VSCODE_MCP, url));
		assert.deepStrictEqual(vscode, { servers: { [BSL_MCP_SERVER]: { type: 'http', url } } });
	});

	test('другие серверы и комментарии остаются', () => {
		const text = '{\n\t// сервер расширения\n\t"mcpServers": {\n\t\t"mcp-1c-platform-tools": { "command": "node" }\n\t}\n}\n';
		const result = withBslServer(text, CURSOR_MCP, url);
		assert.ok(result.includes('// сервер расширения'));
		const doc = parseSettingsJson(result) as { mcpServers: Record<string, unknown> };
		assert.deepStrictEqual(Object.keys(doc.mcpServers), ['mcp-1c-platform-tools', BSL_MCP_SERVER]);
		assert.ok(hasBslServer(doc, CURSOR_MCP, url));
	});

	test('старый адрес заменяется новым', () => {
		const old = withBslServer('', VSCODE_MCP, bslMcpUrl('8080'));
		const doc = parseSettingsJson(withBslServer(old, VSCODE_MCP, url));
		assert.ok(hasBslServer(doc, VSCODE_MCP, url));
		assert.ok(!hasBslServer(doc, VSCODE_MCP, bslMcpUrl('8080')));
	});

	test('файл с ошибкой не перезаписывается', () => {
		assert.throws(() => withBslServer('{ "mcpServers": ', CURSOR_MCP, url));
	});

	test('settings.json получает порт и включение, чужие ключи остаются', () => {
		const text = '{\n\t// свои\n\t"1c-platform-tools.server.debug": true\n}\n';
		const result = withWorkspaceSettings(text, {
			'language-1c-bsl.languageServerMcpEnabled': true,
			'language-1c-bsl.languageServerMcpPort': '8236',
			'debugmcp.serverPort': 3001,
		});
		assert.ok(result.includes('// свои'));
		assert.deepStrictEqual(parseSettingsJson(result), {
			'1c-platform-tools.server.debug': true,
			'language-1c-bsl.languageServerMcpEnabled': true,
			'language-1c-bsl.languageServerMcpPort': '8236',
			'debugmcp.serverPort': 3001,
		});
	});

	test('битый settings.json не перезаписывается', () => {
		assert.throws(() => withWorkspaceSettings('{ "', { 'debugmcp.serverPort': 3001 }));
	});

	test('DebugMCP пишется в формате агента и не затирает другие серверы', () => {
		const debugUrl = debugMcpUrl(3001);
		const cursorDoc = parseSettingsJson(withDebugMcpServer(withBslServer('', CURSOR_MCP, url), CURSOR_MCP, debugUrl));
		assert.deepStrictEqual(
			(cursorDoc as { mcpServers: Record<string, unknown> }).mcpServers[DEBUG_MCP_SERVER],
			{ disabled: false, type: 'streamableHttp', url: debugUrl }
		);
		assert.ok(hasDebugMcpServer(cursorDoc, CURSOR_MCP, debugUrl));
		assert.ok(hasBslServer(cursorDoc, CURSOR_MCP, url));
		const vscodeDoc = parseSettingsJson(withDebugMcpServer('', VSCODE_MCP, debugUrl));
		assert.deepStrictEqual(vscodeDoc, { servers: { [DEBUG_MCP_SERVER]: { type: 'http', url: debugUrl } } });
	});
});
