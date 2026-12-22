<img src="../resources/brand/cat-surprised.png" alt="" width="72" align="right">

# Навыки и AI

> <img src="../resources/brand/cat-surprised.png" alt="" width="26" align="left"> Навыки подсказывают агенту, какие команды выбрать. Через MCP он выполняет их из чата.

## Навыки и правила

В **1С: Служебные файлы → Навыки и AI** выберите **Добавить навыки 1Cpt**. Агент получит инструкции по командам расширения и правила отладки 1С.

Для работы с формами, ролями и метаданными добавьте **навыки разработки 1С**. Для OneScript, Vanessa Automation, YAxUnit и xUnit есть отдельные наборы навыков.

| Набор | Для чего нужен |
| --- | --- |
| 1C Platform Tools | Сборка, запуск и отладка, работа с информационными базами |
| [Навыки разработчика 1С](https://github.com/Nikolay-Shirokov/cc-1c-skills) | Работа с метаданными, формами, ролями, обработками и отчётами |
| [Стандарты разработки 1С](https://yellow-hammer.github.io/dev-rules/) | Проверка кода, форм и метаданных по соглашению о разработке |
| [OneScript](https://github.com/yellow-hammer/skills-onescript) | Разработка пакетов и тесты OneUnit |
| [Vanessa Automation](https://github.com/yellow-hammer/skills-vanessa-automation), [YAxUnit](https://github.com/yellow-hammer/skills-yaxunit), [xUnit](https://github.com/yellow-hammer/skills-xunit) | Подготовка и запуск тестов. Движки тестирования в наборы не входят |
| [Конвертация данных 1С](https://github.com/yellow-hammer/skills-data-conversion) | Правила обмена КД2, обмен через EnterpriseData в КД3 и регистрация изменений |

## MCP-серверы

Расширения для работы с MCP входят в [1C: Platform Extension Pack](getting-started.md#установка).

### Platform Tools MCP

Выполняет команды 1Cpt в выбранном проекте. Агент может собрать конфигурацию, загрузить её в базу, запустить тесты и проверить данные через [OData](odata.md).

- [Как повторить один сценарий Vanessa Automation](agent-vanessa.md)

### BSL Language Server

Находит определения процедур и функций в коде 1С, показывает их параметры и описания.

- [Как найти в коде условие, которое блокирует поле формы](agent-bsl.md)

### DebugMCP

Управляет отладчиком VS Code. Агент может ставить точки останова, выполнять код по шагам, смотреть стек вызовов и значения переменных.

- [Как отладить форму при запуске сценария Vanessa Automation](agent-debug.md)
- [Как проверить ответ HTTP-сервиса в отладчике](agent-http.md)
