---
name: epf-build
description: Собрать внешнюю обработку 1С (EPF/ERF) из XML-исходников. Используй когда пользователь просит собрать, скомпилировать обработку или получить EPF/ERF файл из исходников
argument-hint: <ProcessorName>
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
---

## Команда

```powershell
powershell.exe -NoProfile -File ".agents/skills/epf-build/scripts/epf-build.ps1" <параметры>
```
