# CAPITAL OS · Foundation
Закрытая демонстрационная PWA на русском языке. Отдельная сборка кандидата v0.2 по Issue #1. Используйте только синтетические данные.

## Локальный запуск
Node.js 24 и npm. Из корня репозитория выполните `npm ci`, затем `npm run dev`. Откройте http://localhost:5173. Для проверки офлайн-режима остановите dev-сервер, выполните `npm run build` и `npm run preview`. После загрузки и активации service worker повторно откройте страницу без сети. Для разработки используйте отдельный профиль браузера во избежание старого кеша.

## Проверки
```sh
npm test
npm run build
npx playwright install --with-deps chromium webkit
npm run e2e
npm run test:auth
```
При наличии системного Chromium вместо установки можно задать CHROMIUM_PATH=/usr/bin/chromium для Chromium. Полный прогон включает также WebKit с профилем iPhone 13. Playwright запускает собранное приложение на 127.0.0.1:4173. GitHub Actions выполняет проверки в PR и на main. Для Cloudflare добавлена проверка Wrangler без публикации. См. [вход владельца, сборки и откат](CLOUDFLARE.md).

Перед разработкой прочитайте [правила](AGENTS.md), [контекст](PROJECT_CONTEXT.md), [план](ROADMAP.md), [передачу работы](HANDOFF.md) и исходники затрагиваемых модулей.
