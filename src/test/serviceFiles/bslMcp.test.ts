import * as assert from 'node:assert';
import { parseSettingsJson } from '../../shared/settingsJson';
import {
	BSL_MCP_SERVER,
	CURSOR_MCP,
	VSCODE_MCP,
	agentMcpConfig,
	bslMcpUrl,
	hasBslServer,
	withBslServer,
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
});
