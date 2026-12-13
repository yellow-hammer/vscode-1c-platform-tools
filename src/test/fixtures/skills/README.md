# Навыки разработчика 1С

Срез [cc-1c-skills, ветка port-agents](https://github.com/Nikolay-Shirokov/cc-1c-skills/tree/0230056eed6fbfd5c51158142ad2868797a75b17) сохраняет основной навык `cf-edit`, общий скрипт сборки EPF и ERF и ручной вызов `form-remove`. Фрагменты PowerShell нужны только для проверки копирования и ссылок.

Скопируйте `LICENSE` с переводами строк LF. В `.agents/skills/.cc-1c-skills.json` оставьте в массиве `skills` только четыре имени из списка ниже. В каталоге `.agents/skills` этой ревизии сохраните вывод команд с теми же относительными путями.

```sh
sed -n '1,11p;14p' cf-edit/SKILL.md
sed -n '1,11p;43,47p' epf-build/SKILL.md
sed -n '1,11p;41,47p' erf-build/SKILL.md
sed -n '1,14p;32,36p' form-remove/SKILL.md
sed -n '4,10p;50p' epf-build/scripts/epf-build.ps1
sed -n '3,14p' form-remove/scripts/remove-form.ps1
```
