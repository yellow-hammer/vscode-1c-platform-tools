# Дизайн панелей и контейнеров

В [package.json](../../package.json) найди представление в `contributes.views`. В `contributes.menus["view/title"]` укажи его идентификатор в условии `when`. Сверь [общие настройки и состав помощи](../../CONTRIBUTING.md#панели).

## Кнопки в заголовке

- Для кнопок используй группы `navigation@N`. Подбери значок и начало подписи по [viewTitleButtons.test.ts](../../src/test/shared/viewTitleButtons.test.ts). Кнопке «Настройки» с `$(gear)` назначь `navigation@20`, кнопке «Обновить» с `$(refresh)` назначь `navigation@30`.
- В «Инструментах» и дереве метаданных «Выбрать проект» стоит сразу слева от настроек (`navigation@19`). Справа от обновления оставь переход к списку дел в «Инструментах» и подменю «Ещё» в дереве метаданных (`navigation@40`).
- Для переключения вида в избранных проектах, артефактах и списке дел используй `navigation@11`. Условия `when` должны показывать только переход в другой режим.

## Меню «Просмотр и сортировка»

В «Избранном» проектов и в «Артефактах» размещай подменю `viewAndSortMenu` и команду `openSettings` рядом в меню заголовка. В подменю включай только выбор вида и сортировку. У проектов это `viewAsList`, `viewAsTags`, `sortByName` и `sortByPath`, у артефактов только `viewAsList` и `viewByFolder`.

Для «Избранного» используй группы `1_projects` и `2_projects`. Во «Всех проектах» настройки доступны кнопкой в `navigation@20`. Для «Артефактов» сохраняй такую пару пунктов в `view/title`.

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
