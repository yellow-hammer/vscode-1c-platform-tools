---
description: "Fallback «С чего начать» для Cursor — Webview вместо walkthrough"
paths: ["src/features/tools/getStartedView.ts"]
---

# Get Started: fallback для Cursor

В Cursor команда `workbench.action.openWalkthrough` не работает: она ссылается на `walkThrough://vscode_getting_started_page`, которого нет в Cursor (форк VS Code с другим приветствием).

## Решение

**Источник:** `src/features/tools/getStartedView.ts`

- **Определение Cursor:** `vscode.env.appName.toLowerCase().includes('cursor')`
- **Fallback:** Webview с двухколоночным layout — слева контент и кнопки, справа скриншот/медиа (не теряется при прокрутке)
- **VS Code** вызывает `workbench.action.openWalkthrough` с ID из `getGetStartedWalkthroughCategoryId`. При ошибке повторяет вызов через 400 мс, после второй неудачи открывает тот же Webview, что и Cursor.

## Layout Webview (Cursor)

| Левая колонка                          | Правая колонка (фиксированная)                       |
|----------------------------------------|------------------------------------------------------|
| Список шагов (кликабельный)            | Скриншот текущего шага                               |
| Заголовок, описание, расширенный текст | `walkthrough/images/stepN.png` или `placeholder.svg` |
| Кнопки команд                          |                                                      |

Правая часть всегда видна, скриншот меняется при выборе шага.

## Динамическая загрузка (без дублирования)

- **package.json** `walkthroughs[0]` — единый источник: title, description, steps (title, description, media.markdown)
- **walkthrough/*.md** — расширенный контент и путь к скриншоту (`![Alt](images/stepN.png)`)

При добавлении шага достаточно обновить package.json и создать walkthrough/stepN-*.md. Cursor fallback подхватит данные автоматически.
