# Правила конвертации данных

Срез [skills-data-conversion](https://github.com/yellow-hammer/skills-data-conversion/tree/eb426f776c7f28fcaa53f9fa259346c8aea55677) сохраняет все варианты масок и ссылку КД3 на справку.

Из корня этой ревизии скопируйте `LICENSE` и три файла `rules/*.mdc` целиком.
Для остальных файлов сохраните вывод команд с теми же относительными путями.

```sh
head -n 8 skills/1c-kd2/SKILL.md
head -n 8 skills/1c-exchange-registration/SKILL.md
head -n 13 skills/1c-kd3/SKILL.md
head -n 5 skills/1c-kd3/references/manager.md
```
