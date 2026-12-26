"""Независимое чтение выгрузки: что в ней есть на самом деле. С этим сверяется дерево метаданных."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path

MD = "{http://v8.1c.ru/8.3/MDClasses}"
FOLDER = {"Subsystem": "Subsystems", "StyleItem": "StyleItems", "Style": "Styles", "CommonPicture": "CommonPictures", "SessionParameter": "SessionParameters", "Role": "Roles", "CommonTemplate": "CommonTemplates",
          "FilterCriterion": "FilterCriteria", "CommonModule": "CommonModules", "CommonAttribute": "CommonAttributes", "ExchangePlan": "ExchangePlans", "XDTOPackage": "XDTOPackages", "WebService": "WebServices",
          "HTTPService": "HTTPServices", "WSReference": "WSReferences", "EventSubscription": "EventSubscriptions", "ScheduledJob": "ScheduledJobs", "SettingsStorage": "SettingsStorages",
          "FunctionalOption": "FunctionalOptions", "FunctionalOptionsParameter": "FunctionalOptionsParameters", "DefinedType": "DefinedTypes", "CommonCommand": "CommonCommands", "CommandGroup": "CommandGroups",
          "Constant": "Constants", "CommonForm": "CommonForms", "Catalog": "Catalogs", "Document": "Documents", "DocumentNumerator": "DocumentNumerators", "Sequence": "Sequences", "DocumentJournal": "DocumentJournals",
          "Enum": "Enums", "Report": "Reports", "DataProcessor": "DataProcessors", "InformationRegister": "InformationRegisters", "AccumulationRegister": "AccumulationRegisters",
          "ChartOfCharacteristicTypes": "ChartsOfCharacteristicTypes", "ChartOfAccounts": "ChartsOfAccounts", "AccountingRegister": "AccountingRegisters", "ChartOfCalculationTypes": "ChartsOfCalculationTypes",
          "CalculationRegister": "CalculationRegisters", "BusinessProcess": "BusinessProcesses", "Task": "Tasks", "ExternalDataSource": "ExternalDataSources", "Language": "Languages", "Bot": "Bots",
          "IntegrationService": "IntegrationServices", "WebSocketClient": "WebSocketClients", "PaletteColor": "PaletteColors"}
RU = {"Subsystem": "Подсистемы", "StyleItem": "Элементы стиля", "Style": "Стили", "CommonPicture": "Общие картинки", "SessionParameter": "Параметры сеанса", "Role": "Роли", "CommonTemplate": "Общие макеты",
      "FilterCriterion": "Критерии отбора", "CommonModule": "Общие модули", "CommonAttribute": "Общие реквизиты", "ExchangePlan": "Планы обмена", "XDTOPackage": "XDTO-пакеты", "WebService": "Web-сервисы",
      "HTTPService": "HTTP-сервисы", "WSReference": "WS-ссылки", "EventSubscription": "Подписки на события", "ScheduledJob": "Регламентные задания", "SettingsStorage": "Хранилища настроек",
      "FunctionalOption": "Функциональные опции", "FunctionalOptionsParameter": "Параметры функциональных опций", "DefinedType": "Определяемые типы", "CommonCommand": "Общие команды", "CommandGroup": "Группы команд",
      "Constant": "Константы", "CommonForm": "Общие формы", "Catalog": "Справочники", "Document": "Документы", "DocumentNumerator": "Нумераторы", "Sequence": "Последовательности", "DocumentJournal": "Журналы документов",
      "Enum": "Перечисления", "Report": "Отчёты", "DataProcessor": "Обработки", "InformationRegister": "Регистры сведений", "AccumulationRegister": "Регистры накопления",
      "ChartOfCharacteristicTypes": "Планы видов характеристик", "ChartOfAccounts": "Планы счетов", "AccountingRegister": "Регистры бухгалтерии", "ChartOfCalculationTypes": "Планы видов расчёта",
      "CalculationRegister": "Регистры расчёта", "BusinessProcess": "Бизнес-процессы", "Task": "Задачи", "ExternalDataSource": "Внешние источники данных", "Language": "Языки", "Bot": "Боты",
      "IntegrationService": "Сервисы интеграции", "Configuration": "Конфигурация"}


def tag(e: ET.Element) -> str:
    return e.tag.rsplit("}", 1)[-1]


class Node:
    """Объект или его часть: вид, имя, свойства, вложенные части."""

    def __init__(self, e: ET.Element, address: str, file: str):
        self.e, self.kind, self.address, self.file = e, tag(e), address, file
        self.props = e.find(f"{MD}Properties")
        self.name = (self.props.findtext(f"{MD}Name") or "") if self.props is not None else (e.text or "").strip()

    def children(self) -> list["Node"]:
        k = self.e.find(f"{MD}ChildObjects")
        return [Node(c, "", self.file) for c in (k if k is not None else [])]


class Dump:
    def __init__(self, root: Path, name: str):
        self.root, self.name = root, name
        self.conf = Node(ET.parse(root / "Configuration.xml").getroot()[0], f"{name}:Configuration", "Configuration.xml")
        self.objects = [Node(ET.parse(root / f"{FOLDER[k]}/{n}.xml").getroot()[0], f"{name}:{k}.{n}", f"{FOLDER[k]}/{n}.xml") for k, n in ((c.kind, c.name) for c in self.conf.children())]
