# Релизы тестовых расширений

В ответах GitHub оставлены тег, признаки релиза и файлы для скачивания. Для теста списка релизов каждый ответ обёрнут в массив.

```sh
gh api repos/bia-technologies/yaxunit/releases/tags/25.12 --jq '[{tag_name,prerelease,draft,assets:[.assets[]|{name,browser_download_url}]}]' > yaxunit.json
gh api repos/1c-neurofish/onec-client-mcp-devkit/releases/tags/v0.6.6 --jq '[{tag_name,prerelease,draft,assets:[.assets[]|{name,browser_download_url}]}]' > client_mcp.json
```
