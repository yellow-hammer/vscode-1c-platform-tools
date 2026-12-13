# Ресурсы WebView

- Разметку экрана, стили и клиентский скрипт храни в `resources/webview/`. Не собирай целую страницу из строк в TypeScript. Для обычного шаблона используй `loadWebviewTemplate` и `fillWebviewTemplate` из [webviewTemplate.ts](../../src/shared/webviewTemplate.ts).
- В редакторах переиспользуй общие фрагменты [webviewChrome.ts](../../src/features/editors/webviewChrome.ts). Подставляй только те части каркаса, которые нужны странице. Проверь соответствие имён в `{{...}}` ключам подстановки. Не копируй общие стили, скрипт или панель сохранения в шаблоны.
- Клиент ER-диаграммы собирается из [src/webviews/metadataErCanvas/index.ts](../../src/webviews/metadataErCanvas/index.ts) в `out/webviews/metadataErCanvas/index.js`. Меняй исходники и проверяй [сборку](../../esbuild.config.mjs). В VSIX нужны и HTML с CSS, и собранный скрипт.
- В провайдере читай шаблон через `vscode.workspace.fs`, передавай начальные данные и назначай `webview.html`. Для ресурсов используй `webview.asWebviewUri`, ограничь `localResourceRoots` нужными каталогами. Проверь политику CSP, `webview.cspSource` и совпадение `nonce` для встроенных скриптов.
- В HTML соблюдай [требования к текстам интерфейса](../../AGENTS.md#тексты-и-интерфейс).
