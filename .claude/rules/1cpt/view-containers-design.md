---
description: "Дизайн панелей и контейнеров (Проекты 1С, Артефакты 1С, Список дел 1С, Инструменты 1С, Метаданные 1С)"
paths: ["package.json", "src/app/**/*.ts", "src/features/**/*.ts"]
---

# Дизайн панелей и контейнеров

Единый подход для контейнеров: **Проекты 1С**, **Артефакты 1С**, **Список дел 1С**, **Инструменты 1С**, **Метаданные 1С**.

## Меню view/title (панель инструментов)

### Порядок элементов

1. **Submenu «Просмотр и сортировка»** (group `1_<container>`) — только режимы просмотра и сортировки
2. **Настройки** (group `2_<container>`) — отдельная кнопка, **не внутри** submenu
3. Динамический переключатель режима (если есть)
4. Обновить — самая правая (максимальный group)

### Важно

- **Настройки не в submenu** — команда открытия настроек (`<домен>.openSettings`) — отдельный пункт меню на том же уровне, что и submenu
- Submenu содержит только: переключение вида (список/иерархия/теги), сортировку (если применимо)
- Референс: контейнер «Проекты 1С» — submenu и «Настройки» как соседние пункты

### Пример (package.json)

```json
[
{
  "submenu": "1c-platform-tools.artifacts.viewAndSortMenu",
  "when": "view == 1c-platform-tools-artifacts",
  "group": "1_artifacts"
},
{
  "command": "1c-platform-tools.artifacts.openSettings",
  "when": "view == 1c-platform-tools-artifacts",
  "group": "2_artifacts"
}
]
```

### Submenu содержимое

- Только команды вида/сортировки: `_viewAsList`, `_viewByFolder`, `_sortByName`, `_sortByPath` и т.п.
- Без `<домен>.openSettings`

## Контейнеры

| Контейнер      | Submenu                           | Настройки              |
|----------------|-----------------------------------|------------------------|
| Проекты 1С     | viewAndSortMenu (вид, сортировка) | projects.openSettings  |
| Артефакты 1С   | viewAndSortMenu (вид)             | artifacts.openSettings |
| Список дел 1С  | —                                 | todo.openSettings      |
| Инструменты 1С |                                   | tools.openSettings     |
| Метаданные 1С  | —                                 | metadata.openSettings  |
