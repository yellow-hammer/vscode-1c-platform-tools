# Стандарты разработки 1С

Срез [1c-standards.zip из dev-rules v0.5.0](https://github.com/yellow-hammer/dev-rules/releases/tag/v0.5.0), Иван Карло, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Оставлены начало лицензии и один путь от навыка через указатель к странице.

После распаковки сохраните вывод команд в файлы с теми же путями.

```sh
head -n 3 LICENSE
head -n 12 skills/1c-standards/SKILL.md
sed -n '1,2p;40p' skills/1c-standards/references/contents.md
head -n 5 skills/1c-standards/references/metadata/documents.md
gh api repos/yellow-hammer/dev-rules/releases/tags/v0.5.0 --jq '{tag_name,draft,prerelease,assets:[.assets[]|select(.name=="1c-standards.zip")|{name,digest}]}' > release.json
```
