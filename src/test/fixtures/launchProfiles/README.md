# Файлы настроек профиля запуска

## Окружение и подключение

В `environment/` вынесены файлы из сценариев `launchEnvironment.test.ts`. Как в тестах хуков, файлы `*.env` копируются во временный проект под именами `.env`, `.env.local` и `.env.<имя>`. В `personal/` лежат общий профиль и личный файл настроек.

Каталоги `linked/v2` и `linked/v3` воспроизводят [пример со связанным файлом vrunner](https://github.com/yellow-hammer/vscode-1c-platform-tools/issues/858) в двух форматах профиля. В каждом есть основная база, ссылка на `tools/vrunner.json` и профиль `qa` со своей базой на каждую ветку. Файл `linked/HEAD` задаёт ветку `feature/ib`. В профиле `qa` без окружения ожидается база `/F./qa-feature-ib`, с окружением `ci` ожидается `/F./build/ci`.

Тесты копируют `linked/env.local.json` отдельно, чтобы проверить запуск до и после добавления локальных параметров. Учётные данные тестовые.

Для проверки выполните `npm test`. Выбор окружения проверяет `launchEnvironment.test.ts`, а соответствие аргументов vrunner выбранной базе проверяет `envOverridesIntegration.test.ts`.

## Чтение профиля

Файлы для `src/test/shared/settingsGate.test.ts`: тест кладёт их во временный проект под
именем базового файла схемы и проверяет, что команды и панель видят профиль одинаково.

| Файл | Что в нём |
| --- | --- |
| `autumn-properties.bom.json` | формат vanessa-runner 3, BOM и комментарий |
| `env.bom.json` | формат vanessa-runner 2, BOM |
| `autumn-properties.v2-format.json` | плоские секции 2.x под именем файла 3.x |
| `autumn-properties.broken.json` | незакрытый JSON |
