/**
 * Утилиты для получения названий и заголовков команд
 * Используется для единообразного отображения команд в интерфейсе
 */

export interface CommandNameAndTitle {
	id: string;
	name: string;
	title: string;
}

/**
 * Получить название и заголовок для команды новогодней сцены
 */
export function getHolidayGreetingCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.help.showHolidayGreeting',
		name: 'Новогоднее настроение',
		title: 'Новогоднее настроение'
	};
}

/**
 * Получить название и заголовок для команды создания пустой информационной базы
 */
export function getCreateEmptyInfobaseCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.infobase.create',
		name: 'Создать пустую ИБ',
		title: 'Создать пустую ИБ'
	};
}

/**
 * Получить название и заголовок для команды обновления конфигурации в ИБ (vrunner updatedb).
 *
 * Применяет изменения основной конфигурации к БД информационной базы. Не затрагивает расширения —
 * для них есть отдельная команда «Обновить расширения в ИБ» (vrunner updateext).
 */
export function getUpdateConfigurationInInfobaseCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.infobase.updateDb',
		name: 'Обновить конфигурацию в ИБ',
		title: 'Обновить конфигурацию в ИБ'
	};
}

/**
 * Получить название и заголовок для команды обновления расширений в ИБ (vrunner updateext по всем).
 *
 * Применяет изменения каждого расширения из src/cfe/<имя> к БД информационной базы.
 */
export function getUpdateExtensionsInInfobaseCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.updateDb',
		name: 'Обновить расширения в ИБ',
		title: 'Обновить расширения в ИБ'
	};
}

/**
 * Получить название и заголовок для команды загрузки конфигурации из *.cf
 */
export function getLoadConfigurationFromCfCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.loadFile',
		name: 'Загрузка конфигурации из CF',
		title: 'Загрузить конфигурацию из 1Cv8.cf'
	};
}

/**
 * Получить название и заголовок для команды загрузки расширений
 */
export function getLoadExtensionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.load',
		name: 'Загрузить расширения из исходного кода',
		title: 'Загрузить расширения из исходного кода'
	};
}

/**
 * Получить название и заголовок для команды обновления базы данных
 */
export function getUpdateDatabaseCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.infobase.runUpdateHandlers',
		name: 'Выполнить обработчики обновления',
		title: 'Выполнить обработчики обновления'
	};
}

/**
 * Получить название и заголовок для команды блокировки внешних ресурсов
 */
export function getBlockExternalResourcesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.infobase.blockExternalResources',
		name: 'Запретить работу с внешними ресурсами',
		title: 'Запретить работу с внешними ресурсами'
	};
}

/**
 * Получить название и заголовок для команды инициализации данных
 */
export function getInitializeCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.infobase.initialize',
		name: 'Инициализировать данные',
		title: 'Инициализировать данные'
	};
}

/**
 * Получить название и заголовок для команды выгрузки информационной базы в dt
 */
export function getDumpInfobaseToDtCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.infobase.dumpDt',
		name: 'Выгрузить в dt',
		title: 'Выгрузить в dt'
	};
}

/**
 * Получить название и заголовок для команды загрузки информационной базы из dt
 */
export function getLoadInfobaseFromDtCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.infobase.restoreDt',
		name: 'Загрузить из dt',
		title: 'Загрузить из dt'
	};
}

/**
 * Получить название и заголовок для команды установки зависимостей
 */
export function getInstallDependenciesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.install',
		name: 'Установить зависимости',
		title: 'Установить зависимости'
	};
}

/**
 * Получить название и заголовок для команды удаления зависимостей
 */
export function getRemoveDependenciesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.remove',
		name: 'Удалить зависимости',
		title: 'Удалить зависимости'
	};
}

/**
 * Проверка версий зависимостей проекта OneScript.
 */
export function getCheckDependenciesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.check',
		name: 'Проверить версии',
		title: 'Проверить версии'
	};
}

/**
 * Диагностика зависимостей.
 */
export function getDiagnoseDependenciesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.doctor',
		name: 'Диагностика зависимостей',
		title: 'Диагностика зависимостей'
	};
}

/**
 * Запись более новых версий зависимостей в packagedef.
 */
export function getUpgradeDependenciesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.upgrade',
		name: 'Обновить версии',
		title: 'Обновить версии'
	};
}

/**
 * Получить название и заголовок для команды инициализации проекта (packagedef)
 */
export function getInitializePackagedefCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.initializePackagedef',
		name: 'Инициализировать проект',
		title: 'Инициализировать проект'
	};
}

/**
 * Получить название и заголовок для команды инициализации структуры проекта
 */
export function getInitializeProjectStructureCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.initializeProjectStructure',
		name: 'Инициализировать структуру проекта',
		title: 'Инициализировать структуру проекта'
	};
}

/**
 * Получить название и заголовок для команды настройки MCP для Cursor
 */
export function getConfigureCursorMcpCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.mcp.configureCursor',
		name: 'Настроить MCP для Cursor',
		title: 'Настроить MCP для Cursor'
	};
}

/**
 * Получить название и заголовок для команды настройки MCP для BSL Language Server
 */
export function getConfigureBslMcpCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.mcp.configureBslLanguageServer',
		name: 'Настроить MCP для BSL Language Server',
		title: 'Настроить MCP для BSL Language Server'
	};
}

/**
 * Получить название и заголовок для команды настройки MCP для DebugMCP
 */
export function getConfigureDebugMcpCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.mcp.configureDebugMcp',
		name: 'Настроить MCP для DebugMCP',
		title: 'Настроить MCP для DebugMCP'
	};
}

/**
 * Получить название и заголовок для команды добавления навыков разработки 1С (cc-1c-skills)
 */
export function getAddDevSkillsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.skills.addDevSkills',
		name: 'Добавить навыки разработки 1С (cc-1c-skills)',
		title: 'Добавить навыки разработки 1С (cc-1c-skills)'
	};
}

/**
 * Получить название и заголовок для команды добавления навыков расширения (команды и MCP)
 */
export function getAdd1cptSkillsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.skills.add1cpt',
		name: 'Добавить навыки расширения (команды и MCP)',
		title: 'Добавить навыки расширения (команды и MCP)'
	};
}

export function getAddOnescriptSkillsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.skills.addOnescript',
		name: 'Добавить навыки OneScript',
		title: 'Добавить навыки OneScript'
	};
}

export function getAddVanessaAutomationSkillsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.skills.addVanessaAutomation',
		name: 'Добавить навыки Vanessa Automation',
		title: 'Добавить навыки Vanessa Automation'
	};
}

export function getAddYaxunitSkillsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.skills.addYaxunit',
		name: 'Добавить навыки YAxUnit',
		title: 'Добавить навыки YAxUnit'
	};
}

export function getAddXunitSkillsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.skills.addXunit',
		name: 'Добавить навыки xUnit',
		title: 'Добавить навыки xUnit'
	};
}

/**
 * Получить название и заголовок для команды установки OPM
 */
export function getUpdateOpmCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.updateOpm',
		name: 'Обновить пакетный менеджер',
		title: 'Обновить пакетный менеджер'
	};
}

/**
 * Получить название и заголовок для команды установки OneScript
 */
export function getInstallOneScriptCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.installOscript',
		name: 'Установить OneScript',
		title: 'Установить OneScript'
	};
}

/**
 * Получить название и заголовок для команды сборки пакета OneScript (opm build)
 */
export function getBuildPackageCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.package.build',
		name: 'Собрать пакет',
		title: 'Собрать пакет'
	};
}

/**
 * Получить название и заголовок для команды установки собранного пакета OneScript (opm install -f)
 */
export function getInstallPackageCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.package.install',
		name: 'Установить пакет',
		title: 'Установить пакет'
	};
}

/**
 * Получить название и заголовок для команды публикации пакета OneScript (opm push)
 */
export function getPushPackageCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.package.push',
		name: 'Опубликовать пакет',
		title: 'Опубликовать пакет'
	};
}

/**
 * Получить название и заголовок для команды настройки Git
 */
export function getSetupGitCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.dependencies.setupGit',
		name: 'Настроить Git',
		title: 'Настроить Git'
	};
}

/**
 * Получить название и заголовок для команды сборки конфигурации
 */
export function getBuildConfigurationCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.compile',
		name: 'Собрать конфигурацию',
		title: 'Собрать конфигурацию'
	};
}

/**
 * Получить название и заголовок для команды сборки внешних обработок
 */
export function getBuildExternalProcessorCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.epf.compileProcessor',
		name: 'Собрать обработки',
		title: 'Собрать обработки'
	};
}

/**
 * Получить название и заголовок для команды сборки внешних отчётов
 */
export function getBuildExternalReportCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.epf.compileReport',
		name: 'Собрать отчёты',
		title: 'Собрать отчёты'
	};
}

/**
 * Получить название и заголовок для команды разбора конфигурации
 */
export function getDecompileConfigurationCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.decompile',
		name: 'Разобрать конфигурацию',
		title: 'Разобрать конфигурацию'
	};
}

/**
 * Получить название и заголовок для команды разбора внешних обработок
 */
export function getDecompileExternalProcessorCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.epf.decompileProcessor',
		name: 'Разобрать обработки',
		title: 'Разобрать обработки'
	};
}

/**
 * Получить название и заголовок для команды разбора внешних отчётов
 */
export function getDecompileExternalReportCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.epf.decompileReport',
		name: 'Разобрать отчёты',
		title: 'Разобрать отчёты'
	};
}

/**
 * Получить название и заголовок для команды очистки кэша
 */
export function getClearCacheCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.epf.clearCache',
		name: 'Удалить кэш',
		title: 'Удалить кэш'
	};
}

/**
 * Получить название и заголовок для команды разбора расширения
 */
export function getDecompileExtensionCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.decompile',
		name: 'Разобрать расширения',
		title: 'Разобрать расширения'
	};
}

/**
 * Получить название и заголовок для команды запуска Предприятия
 */
export function getRunEnterpriseCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.run.enterprise',
		name: '1С:Предприятие',
		title: 'Запустить Предприятие'
	};
}

/**
 * Получить название и заголовок для команды запуска Конфигуратора
 */
export function getRunDesignerCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.run.designer',
		name: 'Конфигуратор',
		title: 'Запустить Конфигуратор'
	};
}

/**
 * Получить название и заголовок для команды XUnit тестов
 */
export function getXUnitTestsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.xunit',
		name: 'XUnit тесты',
		title: 'XUnit тесты'
	};
}

/**
 * Получить название и заголовок для команды синтаксического контроля
 */
export function getSyntaxCheckCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.syntaxCheck.run',
		name: 'Синтаксический контроль',
		title: 'Синтаксический контроль'
	};
}

/**
 * Получить название и заголовок для команды проверки проекта EDT
 */
export function getValidateEdtCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.validateEdt',
		name: 'Проверить проект EDT',
		title: 'Проверить проект EDT'
	};
}

/**
 * Получить название и заголовок для команды конвертации исходного кода
 */
export function getConvertSourcesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.convert',
		name: 'Конвертировать исходный код',
		title: 'Конвертировать исходный код'
	};
}

/**
 * Получить название и заголовок для команды конвертации исходного кода расширения
 */
export function getConvertExtensionSourcesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.convert',
		name: 'Конвертировать исходный код расширения',
		title: 'Конвертировать исходный код расширения'
	};
}

/** Названия команд 1С:EDT. */
export function getEdtImportCommandName(): CommandNameAndTitle {
	return { id: '1c-platform-tools.edt.import', name: 'Импортировать в проект EDT', title: 'Импортировать в проект EDT' };
}

export function getEdtExportCommandName(): CommandNameAndTitle {
	return { id: '1c-platform-tools.edt.export', name: 'Выгрузить проект EDT в XML', title: 'Выгрузить проект EDT в XML' };
}

export function getEdtValidateCommandName(): CommandNameAndTitle {
	return { id: '1c-platform-tools.edt.validate', name: 'Проверить проект EDT', title: 'Проверить проект EDT' };
}

export function getEdtFormatCommandName(): CommandNameAndTitle {
	return { id: '1c-platform-tools.edt.formatModules', name: 'Форматировать модули', title: 'Форматировать модули' };
}

export function getEdtSortCommandName(): CommandNameAndTitle {
	return { id: '1c-platform-tools.edt.sortProject', name: 'Сортировать объекты', title: 'Сортировать объекты' };
}

export function getEdtProjectInfoCommandName(): CommandNameAndTitle {
	return { id: '1c-platform-tools.edt.projectInfo', name: 'Сведения о проекте EDT', title: 'Сведения о проекте EDT' };
}

export function getRunEdtCommandName(): CommandNameAndTitle {
	return { id: '1c-platform-tools.run.edt', name: 'EDT', title: 'Запустить EDT' };
}

/**
 * Получить название и заголовок для команды Vanessa тестов
 */
export function getVanessaTestsCommandName(mode: 'normal' | 'currentFile' = 'normal'): CommandNameAndTitle {
	if (mode === 'currentFile') {
		return {
			id: '1c-platform-tools.test.vanessa',
			name: 'Vanessa тесты (текущий файл)',
			title: 'Запустить текущий feature'
		};
	}
	return {
		id: '1c-platform-tools.test.vanessa',
		name: 'Vanessa тесты',
		title: 'Vanessa тесты'
	};
}

/**
 * Получить название и заголовок для команды открытия сеанса Vanessa Automation
 */
export function getVanessaSessionStartCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.vanessaSessionStart',
		name: 'Сеанс Vanessa Automation',
		title: 'Открыть сеанс Vanessa Automation'
	};
}

/**
 * Получить название и заголовок для команды добавления MCP Vanessa Automation
 */
export function getAddVanessaMcpCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.addVanessaMcp',
		name: 'Добавить MCP Vanessa Automation',
		title: 'Добавить MCP Vanessa Automation'
	};
}

/**
 * Получить название и заголовок для команды прогона в сеансе Vanessa Automation
 */
export function getVanessaSessionRunCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.vanessaSessionRun',
		name: 'Прогон в сеансе Vanessa Automation',
		title: 'Выполнить фичу в сеансе Vanessa Automation'
	};
}

/**
 * Получить название и заголовок для команды состояния сеанса Vanessa Automation
 */
export function getVanessaSessionStatusCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.vanessaSessionStatus',
		name: 'Состояние сеанса Vanessa Automation',
		title: 'Состояние сеанса Vanessa Automation'
	};
}

/**
 * Получить название и заголовок для команды остановки сценариев в сеансе Vanessa Automation
 */
export function getVanessaSessionStopCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.vanessaSessionStop',
		name: 'Остановка сценариев сеанса Vanessa Automation',
		title: 'Остановить сценарии в сеансе Vanessa Automation'
	};
}

/**
 * Получить название и заголовок для команды отчёта Allure
 */
export function getAllureReportCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.allure',
		name: 'Отчёт Allure',
		title: 'Отчёт Allure'
	};
}

/**
 * Получить название и заголовок для команды мутационного тестирования
 */
export function getMutationTestingCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.mutatos',
		name: 'Мутационное тестирование',
		title: 'Мутационное тестирование'
	};
}

/**
 * Получить название и заголовок для команды прогона тестов OneScript (OneUnit или 1testrunner)
 */
export function getOneScriptTestsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.onescript',
		name: 'OneScript тесты',
		title: 'OneScript тесты'
	};
}

/**
 * Получить название и заголовок для команды YAxUnit тестов
 */
export function getYAxUnitTestsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.yaxunit',
		name: 'YAxUnit тесты',
		title: 'YAxUnit тесты'
	};
}

/**
 * Получить название и заголовок для команды сборки unit-тестов
 */
export function getBuildTestEpfCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.compileEpf',
		name: 'Собрать unit-тесты',
		title: 'Собрать unit-тесты'
	};
}

/**
 * Получить название и заголовок для команды разборки unit-тестов
 */
export function getDecompileTestEpfCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.decompileEpf',
		name: 'Разобрать unit-тесты',
		title: 'Разобрать unit-тесты'
	};
}

// ============================================================================
// Команды для работы с конфигурацией
// ============================================================================

/**
 * Получить название и заголовок для команды загрузки конфигурации из src/cf.
 *
 * `load` — загрузка в существующую ИБ, `init` — загрузка в пустую.
 */
export function getLoadConfigurationFromSrcCommandName(
	mode: 'init' | 'load' = 'load'
): CommandNameAndTitle {
	if (mode === 'init') {
		return {
			id: '1c-platform-tools.infobase.initFromSrc',
			name: 'Инициализация конфигурации',
			title: 'Инициализировать конфигурацию из исходного кода'
		};
	}
	return {
		id: '1c-platform-tools.cf.load',
		name: 'Загрузить конфигурацию из исходного кода',
		title: 'Загрузить конфигурацию из исходного кода'
	};
}

/**
 * Получить название и заголовок для команды выгрузки конфигурации в src/cf
 */
export function getDumpConfigurationToSrcCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.dump',
		name: 'Выгрузить конфигурацию в исходный код',
		title: 'Выгрузить конфигурацию в исходный код'
	};
}

/**
 * Получить название и заголовок для команды инкрементальной выгрузки конфигурации в src/cf (только изменения)
 */
export function getDumpConfigurationIncrementToSrcCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.dumpIncrement',
		name: 'Выгрузить изменения в исходный код',
		title: 'Выгрузить изменения в исходный код'
	};
}

/**
 * Получить название и заголовок для команды выгрузки конфигурации в 1Cv8.cf
 */
export function getDumpConfigurationToCfCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.unload',
		name: 'Выгрузить конфигурацию в 1Cv8.cf',
		title: 'Выгрузить конфигурацию в 1Cv8.cf'
	};
}

/**
 * Получить название и заголовок для команды выгрузки файла поставки в 1Cv8dist.cf
 */
export function getDumpConfigurationToDistCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.makeDist',
		name: 'Выгрузить в 1Cv8dist.cf',
		title: 'Выгрузить в 1Cv8dist.cf'
	};
}

/**
 * Получить название и заголовок для команды инкрементальной загрузки конфигурации из src/cf (git diff)
 */
export function getLoadConfigurationIncrementFromSrcCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.loadIncrement',
		name: 'Загрузить изменения (git diff)',
		title: 'Загрузить изменения (git diff)'
	};
}

/**
 * Получить название и заголовок для команды загрузки объектов конфигурации из файлов по списку в objlist.txt
 */
export function getLoadConfigurationFromFilesByListCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.loadByList',
		name: 'Загрузить из objlist.txt',
		title: 'Загрузить из objlist.txt'
	};
}

// ============================================================================
// Команды для работы с расширениями
// ============================================================================

/**
 * Получить название и заголовок для команды создания каталогов расширений из информационной базы
 */
export function getInitializeExtensionsFromIbCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.initializeFromIb',
		name: 'Инициализировать расширения из ИБ',
		title: 'Инициализировать расширения из ИБ'
	};
}

/**
 * Получить название и заголовок для команды загрузки расширений из src/cfe
 */
export function getLoadExtensionFromSrcCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.load',
		name: 'Загрузить расширения из исходного кода',
		title: 'Загрузить расширения из исходного кода'
	};
}

/**
 * Получить название и заголовок для команды частичной загрузки расширения из списка в objlist.txt
 */
export function getLoadExtensionFromFilesByListCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.loadByList',
		name: 'Загрузить из objlist.txt',
		title: 'Загрузить из objlist.txt'
	};
}

/**
 * Получить название и заголовок для команды загрузки расширения из *.cfe
 */
export function getLoadExtensionFromCfeCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.loadFile',
		name: 'Загрузить расширения из *.cfe',
		title: 'Загрузить расширения из *.cfe'
	};
}

/**
 * Получить название и заголовок для команды выгрузки расширений в src/cfe
 */
export function getDumpExtensionToSrcCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.dump',
		name: 'Выгрузить расширения в исходный код',
		title: 'Выгрузить расширения в исходный код'
	};
}

/**
 * Получить название и заголовок для команды выгрузки расширения в *.cfe
 */
export function getDumpExtensionToCfeCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.unload',
		name: 'Выгрузить расширения в *.cfe',
		title: 'Выгрузить расширения в *.cfe'
	};
}

/**
 * Получить название и заголовок для команды сборки расширения
 */
export function getBuildExtensionCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.compile',
		name: 'Собрать расширение',
		title: 'Собрать расширение'
	};
}

// ============================================================================
// Команды релиза (установка версий)
// ============================================================================

/**
 * Получить название и заголовок для команды установки версии конфигурации
 */
export function getSetVersionConfigurationCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cf.setVersion',
		name: 'Конфигурацию',
		title: 'Установить версию'
	};
}

/**
 * Получить название и заголовок для команды установки версии расширениям
 */
export function getSetVersionExtensionCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.cfe.setVersion',
		name: 'Расширение',
		title: 'Установить версию'
	};
}

export function getSetVersionReportCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.epf.setVersionReport',
		name: 'Внешние отчёты',
		title: 'Установить версию отчётов'
	};
}

export function getSetVersionProcessorCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.epf.setVersionProcessor',
		name: 'Внешние обработки',
		title: 'Установить версию обработок'
	};
}

// ============================================================================
// Команды поддержки конфигурации (designer --additional)
// ============================================================================

/**
 * Получить название и заголовок для команды обновления конфигурации на поддержке (UpdateCfg)
 */
export function getUpdateCfgSupportCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.support.updateCfg',
		name: 'Загрузить из cf/cfu',
		title: 'Загрузить из cf/cfu'
	};
}

/**
 * Получить название и заголовок для команды снятия конфигурации с поддержки
 */
export function getDisableCfgSupportCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.support.disableCfgSupport',
		name: 'Снять с поддержки',
		title: 'Снять'
	};
}

/**
 * Получить название и заголовок для команды создания файла списка шаблонов конфигураций
 */
export function getCreateTemplateListFileCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.support.createTemplateListFile',
		name: 'Создать файл списка шаблонов',
		title: 'Создать файл списка шаблонов'
	};
}

/**
 * Получить название и заголовок для команды создания файла описания комплекта поставки (edf) по шаблону
 */
export function getCreateDeliveryDescriptionFileCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.support.createDeliveryDescriptionFile',
		name: 'Создать файл описания шаблона поставки',
		title: 'Создать файл описания шаблона'
	};
}

/**
 * Получить название и заголовок для команды создания комплекта поставки (/CreateDistributivePackage)
 */
export function getCreateDistributivePackageCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.support.createDistributivePackage',
		name: 'Создать комплект',
		title: 'Создать комплект'
	};
}

/**
 * Получить название и заголовок для команды создания файлов поставки и обновления (cf/cfu)
 */
export function getCreateDistributionFilesCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.support.createDistributionFiles',
		name: 'Создать файлы поставки и обновления (cf/cfu)',
		title: 'Создать файлы поставки и обновления (cf/cfu)'
	};
}

// ============================================================================
// Команды сеансов информационной базы
// ============================================================================

/**
 * Получить название и заголовок для команды запрета начала сеансов
 */
export function getLockSessionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.session.lock',
		name: 'Запретить начало сеансов',
		title: 'Запретить начало сеансов'
	};
}

/**
 * Получить название и заголовок для команды снятия запрета начала сеансов
 */
export function getUnlockSessionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.session.unlock',
		name: 'Разрешить начало сеансов',
		title: 'Разрешить начало сеансов'
	};
}

/**
 * Получить название и заголовок для команды завершения сеансов
 */
export function getKillSessionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.session.kill',
		name: 'Завершить сеансы',
		title: 'Завершить сеансы'
	};
}

/**
 * Получить название и заголовок для команды проверки отсутствия сеансов
 */
export function getCheckSessionsClosedCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.session.checkClosed',
		name: 'Проверить отсутствие сеансов',
		title: 'Проверить отсутствие сеансов'
	};
}

/**
 * Получить название и заголовок для команды загрузки тестовых расширений
 */
export function getLoadTestExtensionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.loadExtensions',
		name: 'Загрузить тестовые расширения',
		title: 'Загрузить тестовые расширения'
	};
}

/**
 * Получить название и заголовок для команды сборки тестовых расширений
 */
export function getBuildTestExtensionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.compileExtensions',
		name: 'Собрать тестовые расширения',
		title: 'Собрать тестовые расширения'
	};
}

/**
 * Получить название и заголовок для команды выгрузки тестовых расширений
 */
export function getDumpTestExtensionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.dumpExtensions',
		name: 'Выгрузить тестовые расширения',
		title: 'Выгрузить тестовые расширения'
	};
}

/**
 * Получить название и заголовок для команды добавления YAxUnit
 */
export function getAddYaxunitCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.addYaxunit',
		name: 'Добавить YAxUnit',
		title: 'Добавить YAxUnit'
	};
}

/**
 * Получить название и заголовок для команды разборки тестовых расширений
 */
export function getDecompileTestExtensionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.test.decompileExtensions',
		name: 'Разобрать тестовые расширения',
		title: 'Разобрать тестовые расширения'
	};
}

/**
 * Получить название и заголовок для команды списка сеансов
 */
export function getListSessionsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.session.list',
		name: 'Показать сеансы',
		title: 'Показать сеансы'
	};
}

/**
 * Получить название и заголовок для команды запрета регламентных заданий
 */
export function getLockScheduledJobsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.session.lockJobs',
		name: 'Запретить регламентные задания',
		title: 'Запретить регламентные задания'
	};
}

/**
 * Получить название и заголовок для команды разрешения регламентных заданий
 */
export function getUnlockScheduledJobsCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.session.unlockJobs',
		name: 'Разрешить регламентные задания',
		title: 'Разрешить регламентные задания'
	};
}

/**
 * Получить название и заголовок для команды открытия редактора пайплайнов
 */
export function getOpenPipelineEditorCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.pipelines.openEditor',
		name: 'Открыть редактор пайплайнов',
		title: 'Открыть редактор'
	};
}

/**
 * Получить название и заголовок для команды открытия редактора хуков
 */
export function getOpenHooksEditorCommandName(): CommandNameAndTitle {
	return {
		id: '1c-platform-tools.hooks.openEditor',
		name: 'Открыть редактор хуков',
		title: 'Открыть редактор'
	};
}

