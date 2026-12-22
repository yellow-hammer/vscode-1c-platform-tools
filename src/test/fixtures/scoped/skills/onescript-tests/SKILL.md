---
name: onescript-tests
description: Пишет и запускает тесты OneScript на OneUnit (аннотации &Тест, asserts, фикстуры). Использовать при tests/*.os, opm run test, oneunit, 1testrunner, Ожидаем.Что.
---

# Тесты OneScript

Новый пакет на OneUnit: в `packagedef` стоят `.РазработкаЗависитОт("oneunit")` и `.РазработкаЗависитОт("asserts")`. Если в манифесте уже `1testrunner`, оставайся на нём и не переписывай набор на OneUnit. В `oscript-library` так чаще, чем OneUnit. У части пакетов раннера в манифесте нет: не добавляй его сам.
