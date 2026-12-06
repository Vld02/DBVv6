# Исходники Google Apps Script ДБВv6

В этой папке находится комплект серверного кода и HTML Service:

- `Code.gs` — серверные методы и маршрутизация Web App.
- `Config.gs` — основная таблица и общие настройки.
- `ConfigDocuments.gs` — поля документов и настройки файлов.
- `ConfigTraining.gs` — посещаемость, форма и таблица ответов.
- `TechnicalConfig.gs` — внутренние ключи кэша и локальных данных.
- `index.html` — прежний интерфейс HTML Service.
- `LocalShellBridge.html` — iframe-мост между GitHub Pages и Apps Script.
- `NewDomainNotice.html` — уведомление о новом адресе при открытии `/exec`.

## Перенос в Google Apps Script

Используй **существующий проект Google Apps Script**:

1. Открой его редактор.
2. Для файлов с совпадающими именами замени содержимое кодом из этой папки.
3. Добавь HTML-файл `LocalShellBridge` с содержимым `LocalShellBridge.html`.
4. Добавь HTML-файл `NewDomainNotice` с содержимым `NewDomainNotice.html`.
5. Сохрани проект и обнови версию существующего Web App-развёртывания.

Обычное открытие ссылки `/exec` покажет уведомление с переходом на GitHub Pages: `https://vld02.github.io/DBVv6/`. Прежний интерфейс останется доступен по адресу `/exec?view=legacy`. Служебные маршруты `?view=publicConfig` и `?view=localShellBridge` продолжают работать отдельно.

Не создавай новый Apps Script проект. Не меняй таблицы, формы, папки Google Drive, настройки проекта, Script Properties и остальные Google-ресурсы. В конфигурациях сохранены текущие подключения; основная таблица указана на копию ДБВv6.

Файлы из этой папки копируются по одному: редактор Apps Script не поддерживает каталоги из GitHub как структуру файлов проекта. `README.md` добавлять в редактор Apps Script не нужно.
