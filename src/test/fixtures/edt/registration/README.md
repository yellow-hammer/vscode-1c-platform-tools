Для обновления `project.location` скопируйте `projectLayout/edt-workspace/учёт` в каталог `Пример EDT/УчётДемо`, выполните `1cedtcli -data <workspace> -command import --project "<путь>/Пример EDT/УчётДемо"` и возьмите `<workspace>/.metadata/.plugins/org.eclipse.core.resources/.projects/УчётДемо/.location`. Путь в URI приведён к `file:/C:/Пример%20EDT/УчётДемо` с пересчётом длины в байтах, чтобы запись читалась и на Windows, и на Linux.

`docker.location` получен в контейнере с 1C:EDT 2026.1 командой `1cedtcli -data /workspace/build/edt-workspace-docker -command import --configuration-files /workspace/build/start --project /workspace/Учёт` на выгрузке пустой базы. Файл `.location` взят из записи проекта `Учёт` в том же каталоге `.projects`.

`.project` в `projectLayout/edt-workspace/учёт.РасширениеУчёта` получен через `md-sparrow apply-mutation` с операцией `init-empty-cfe` для базы `учёт` и имени `РасширениеУчёта`.
