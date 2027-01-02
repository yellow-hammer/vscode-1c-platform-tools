# Локальная сборка Docker

Файлы из проверки сборки проекта «Учёт» в VS Code. В `packagedef` проекта БСП в формате 1C:EDT для проверки указана версия vanessa-runner 3.0.2. В `settings.json` оставлена настройка версии 1C:EDT.

Для повторения перенесите `settings.json` в `.vscode`, выберите профиль `qa` и выполните «Собрать образ Docker». Сохраните `build/out/docker/Dockerfile` и аргументы команды `docker build` из терминала в `build.args`. Тег каталога проекта заменён на `1cpt-local:project`.

`Dockerfile.custom` взят из ручной сборки с готовым vrunner. Адреса репозиториев заменены на `registry.example/dev`.
