import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { ODataCommands } from '../../commands/odataCommands';
import { compositionObjects, type CompositionRequest } from '../../features/odata/odataComposition';
import type { CommandExecutionOptions } from '../../shared/commandExecutionTypes';
import { registerODataEndpointProvider } from '../../shared/odataEndpoint';
import { fixturePath } from '../fixtures/helpers/fixturePath';
import { createMockExtensionContext } from '../fixtures/mocks/vscodeMocks';

suite('Состав OData для базы вызова', () => {
	const root = fixturePath('platform', 'odata');
	const objects = compositionObjects(JSON.parse(readFileSync(fixturePath('platform', 'odata', 'tree.json'), 'utf8')));
	const catalog = 'Справочник.Товары';
	const enumeration = 'Перечисление.ВидыТоваров';

	test('только для активного профиля сервер подтверждает состав и отсутствие изменений', async () => {
		const server = registerODataEndpointProvider({ resolve: () => ({ serviceRoot: 'http://localhost/odata/' }) });
		const projectObjects = mock.fn(async (): Promise<typeof objects | undefined> => objects);
		const read = mock.fn(async () => objects.filter((object) => object.name === catalog));
		const prepare = mock.fn(async (_request: CompositionRequest, _opts: CommandExecutionOptions) => ({ failure: 'Обработка недоступна' }));
		const commands = new ODataCommands(createMockExtensionContext());
		Object.assign(commands, { projectObjects, compositionFromServer: read, prepareComposition: prepare });
		const setup = (opts: CommandExecutionOptions) => commands.setup({ wait: true, projectPath: root, ...opts });
		try {
			assert.ok(objects.some((object) => object.name === enumeration));
			assert.ok((await setup({ include: [catalog] }))?.success);
			assert.deepEqual((await setup({}))?.data, { composition: ['Catalog_Товары'] });
			assert.equal(read.mock.callCount(), 2);
			assert.equal(prepare.mock.callCount(), 0);

			for (const target of [{ settingsFile: 'env.qa.json' }, { ibConnection: '/F./qa' }]) {
				for (const changes of [{}, { include: [catalog] }, { exclude: [enumeration], available: true }]) {
					const result = await setup({ ...target, ...changes });
					assert.equal(result?.success, false);
					const call = prepare.mock.calls.at(-1)?.arguments[1];
					assert.equal(call?.settingsFile, target.settingsFile);
					assert.equal(call?.ibConnection, target.ibConnection);
				}
			}
			const missing = await setup({ settingsFile: 'env.qa.json', include: ['Справочник.НетТакого'] });
			assert.deepEqual(missing?.data, { notFound: ['Справочник.НетТакого'] });
			assert.equal(prepare.mock.callCount(), 6);
			assert.equal(read.mock.callCount(), 2);

			projectObjects.mock.resetCalls();
			projectObjects.mock.mockImplementation(async () => undefined);
			await setup({ available: true });
			assert.equal(projectObjects.mock.callCount(), 1);
			assert.equal(prepare.mock.callCount(), 7);
		} finally {
			server.dispose();
		}
	});
});
