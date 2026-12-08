/*************************************************
 * ДОКУМЕНТЫ
 *************************************************/
const DOCUMENTS_CONFIG = Object.freeze({
  // Ссылка на корневую папку для прикрепляемых файлов:
  attachmentsFolderUrl: 'https://drive.google.com/drive/folders/1AyjWNspWbBVswPdrSy0M-JEbvZBzsjq1',
  // Название столбца, куда записывать дату обновления информации о школе:
  schoolInfoUpdatedHeader: 'Дата обн. инф. о школе (С)',
  // Корень хранилища Яндекс Диска внутри закрытой папки приложения (права cloud_api:disk.app_folder).
  yandexDisk: Object.freeze({ folderRoot: 'app:/Пользователи' }),
  // Название папки пользователя:
  userFolder: Object.freeze({
    template: '{Фамилия Имя Отчество (С)} - {Дата рождения (С)} - {Год набора (С)}'
  }),
  // Публичные настройки документов:
  client: Object.freeze({
    timings: Object.freeze({
      // Время действия временной ссылки на открываемый файл, миллисекунд:
      attachmentObjectUrlLifetimeMs: 60 * 1000,

      // Задержка перед сохранением черновика редактирования документов в браузере:
      documentDraftSaveDebounceMs: 400
    }),
    documentSections: Object.freeze({
      // Метки в конце заголовков таблицы определяют группу поля.
      // title — название раздела, отображаемое пользователю.
      groups: Object.freeze({
        '(С)': Object.freeze({ id: 'athlete', title: 'Спортсмен' }),
        '(П)': Object.freeze({ id: 'father', title: 'Отец' }),
        '(М)': Object.freeze({ id: 'mother', title: 'Мать' }),
        '(Д)': Object.freeze({ id: 'otherGuardian', title: 'Другой законный представитель' })
      })
    })
  })
});

/**
 * Временное соответствие одного исторического заголовка.
 * Самостоятельной настройки aliases в конфигурации больше нет.
 * Удалить после выполнения миграции заголовка в листе «Результат».
 */
const LEGACY_DOCUMENT_FIELD_HEADER_MAP = Object.freeze({
  'ID номер МГФСО (С)': 'ИАС «Спорт» ID (С)'
});

/* ============================================================
   НАБОР ПРАВИЛ РЕДАКТИРОВАНИЯ — СЕРВЕРНЫЙ ИСТОЧНИК ПРОВЕРКИ

   Серверная копия той же архитектуры, которую использует браузер
   для удобства ввода. В Apps Script HTML и Code.gs выполняются в
   разных контекстах, поэтому сервер обязан иметь собственный доступ
   к конфигурации и никогда не доверять объектам, изменённым в браузере.

   ВАЖНО: серверная проверка всегда использует getActiveEditConfig_().
   До первой публикации это резервный EDIT_CONFIG из кода; после публикации
   поля берутся из снимка, созданного из листа «Поля». Пока лист «Правила»
   не подключён, правила по-прежнему берутся из EDIT_CONFIG.rules.
   ============================================================ */
const EDIT_CONFIG = Object.freeze({
  // КАТАЛОГ ВАРИАНТОВ rule:
  // TEXT — любой текст; SUGGEST_TEXT — любой текст с подсказками из suggestions.
  // FULL_NAME_RU — три русских слова: «Иванов Иван Иванович».
  // YEAR — 4 цифры в настроенном диапазоне года набора.
  // CLASS_COURSE — 0–11 либо римские I–VI; RU_UPPER_LETTER — одна А–Я/Ё.
  // PHONE_RU — строго «+7 999 123-45-67»; EMAIL — адрес с @ и доменом.
  // CERTIFICATE_RU — «IV-АБ № 123456»; DATE_RU — «ДД.ММ.ГГГГ» с реальной датой.
  // SNILS — 11 цифр, дефисы/пробелы допускаются; PASSPORT_RU — «12 34 567890».
  // PASSPORT_DIVISION_CODE — «123-456»; MED_POLICY_NUMBER — 16 цифр группами 4.
  // MGFSO_ID — ровно 7 цифр; FILE — загрузка файла, текст вручную не принимается.
  rules: Object.freeze({
    // TEXT: Любая последовательность символов, включая цифры и пробелы.
    TEXT: { placeholder: '', regex: '^.*$', special: '' },
    // SUGGEST_TEXT: Текст можно ввести вручную или выбрать подсказку; обязательно задайте suggestions у поля.
    SUGGEST_TEXT: { placeholder: '', regex: '^.*$', special: 'suggest' },
    // FULL_NAME_RU: Ровно три слова с русской заглавной буквы: фамилия, имя и отчество.
    FULL_NAME_RU: { placeholder: 'Иванов Иван Иванович', regex: '^\\s*[А-ЯЁ][а-яё]+\\s+[А-ЯЁ][а-яё]+\\s+[А-ЯЁ][а-яё]+\\s*$' },
    // YEAR: Ровно четыре цифры в настроенном диапазоне года набора.
    YEAR: { placeholder: '2024', regex: '^\\d{4}$', special: 'year', min: 1950, maxOffset: 1 },
    // CLASS_COURSE: Арабское число 0–11 или римское обозначение I, II, III, IV, V, VI.
    CLASS_COURSE: { placeholder: '7', regex: '^(?:[0-9]|1[01]|I|II|III|IV|V|VI)$', maxLength: 2, special: 'classCourse' },
    // RU_UPPER_LETTER: Одна заглавная русская буква, включая Ё.
    RU_UPPER_LETTER: { placeholder: 'А', regex: '^[А-ЯЁ]$', special: 'singleRuUpper' },
    // PHONE_RU: Только формат +7 999 123-45-67; пробелы и дефисы обязательны.
    PHONE_RU: { placeholder: '+7 999 123-45-67', regex: '^\\+7\\s\\d{3}\\s\\d{3}-\\d{2}-\\d{2}$', special: 'phoneRu' },
    // EMAIL: Обычный e-mail с @ и доменной частью после точки.
    EMAIL: { placeholder: 'name@example.ru', regex: '^[A-Za-z0-9.!#$%&\'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+$', special: 'email' },
    // CERTIFICATE_RU: Серия римскими цифрами, русские буквы, знак № и шесть цифр.
    CERTIFICATE_RU: { placeholder: 'IV-АБ № 123456', regex: '^([VIX]{1,4}-[А-ЯЁ]{1,3}\\s*№\\s*\\d{6})$', special: 'certificate' },
    // DATE_RU: Формат ДД.ММ.ГГГГ; дополнительно проверяется существование даты.
    DATE_RU: { placeholder: 'ДД.ММ.ГГГГ', regex: '^\\d{2}\\.\\d{2}\\.\\d{4}$', special: 'date' },
    // SNILS: 11 цифр; допускаются дефисы или пробелы между группами.
    SNILS: { placeholder: '000-000-000-00', regex: '^\\d{3}[-\\s]?\\d{3}[-\\s]?\\d{3}[-\\s]?\\d{2}$', special: 'snils' },
    // PASSPORT_RU: Две цифры, пробел, две цифры, пробел, шесть цифр.
    PASSPORT_RU: { placeholder: '12 34 567890', regex: '^\\d{2}\\s\\d{2}\\s\\d{6}$', special: 'passportRu' },
    // PASSPORT_DIVISION_CODE: Три цифры, дефис, три цифры.
    PASSPORT_DIVISION_CODE: { placeholder: '123-456', regex: '^\\d{3}-\\d{3}$', special: 'passportDivisionCode' },
    // MED_POLICY_NUMBER: 16 цифр, разделённые пробелами на четыре группы по четыре.
    MED_POLICY_NUMBER: { placeholder: '1234 5678 9012 3456', regex: '^\\d{4}\\s\\d{4}\\s\\d{4}\\s\\d{4}$', special: 'medPolicyNumber' },
    // MGFSO_ID: Семизначный ID спортсмена в ИАС «Спорт».
    MGFSO_ID: { placeholder: '1234567', regex: '^\\d{7}$', special: 'mgfsoId' },
    // FILE: Кнопка прикрепления файла; ручной текст для ячейки запрещён.
    FILE: { placeholder: '', regex: '^$', special: 'file' }
  }),

  /* ============================================================
   СООТВЕТСТВИЕ ПОЛЕЙ И ПРАВИЛ — СЕРВЕРНАЯ КАРТА ДОСТУПА

   КАЖДАЯ строка ниже — разрешение на редактирование одного столбца.
   Ключ слева — ТОЧНЫЙ заголовок в первой строке листа «Результат».
   Если его нет в карте, запись в него запрещена — это безопасное значение
   по умолчанию. Чтобы добавить столбец, скопируйте любую строку, замените
   ключ и подберите rule из полного списка выше.

   ПАРАМЕТРЫ КАЖДОЙ СТРОКИ:
   - editable: true — любой авторизованный пользователь может сохранить значение;
     false — поле показывается, но редактирование запрещено;
     'admin' — редактирование разрешено, если у выбранной записи есть непустая
     локальная пометка adminFio, полученная из справочника администратора.
   - rule: один из TEXT, SUGGEST_TEXT, FULL_NAME_RU, YEAR, CLASS_COURSE,
     RU_UPPER_LETTER, PHONE_RU, EMAIL, CERTIFICATE_RU, DATE_RU, SNILS,
     PASSPORT_RU, PASSPORT_DIVISION_CODE, MED_POLICY_NUMBER, MGFSO_ID, FILE.
     Полное объяснение каждого варианта находится непосредственно над картой.
   - required: true — пустое значение нельзя сохранить; false — очистка поля
     разрешена. required не отменяет проверку rule.
   - isIdentityField: true — изменение обновляет текущие данные входа
     пользователя; используйте только для ФИО спортсмена, даты рождения и СНИЛС.
   - description — краткое описание поля, отображаемое в подсказке кнопки справки;
   - image — необязательная HTTPS-ссылка на изображение для окна справки;
   - instruction — текст инструкции; переносы строк задаются через \n.
     Справка использует только эти три свойства.
   - suggestions — только для SUGGEST_TEXT: sourceSheet — лист-источник,
     sourceHeader — его точный заголовок, startRow — первая строка данных
     (обычно 2, если первая строка содержит заголовки).
   - aliases — прежние заголовки таблицы, которые должны использовать ту же
     настройку поля во время переименования без потери совместимости.
   - displayTitle — название поля в интерфейсе, если оно отличается от заголовка
     столбца в таблице.
   - file — только для rule: 'FILE': template задаёт имя загружаемого файла;
     templateUrl (необязательно) задаёт ссылку на исходный шаблон документа.
   - link — ссылка рядом с названием поля: url и отображаемая label. Для старого
     заголовка из aliases используется та же настройка без дублирования.
   - onSave: 'UPDATE_SCHOOL_DATE' — после сохранения школы выполняет
     встроенное действие обновления даты школы. Не указывайте другое значение:
     других действий в коде нет.

   Существующие строки намеренно содержат только допустимые варианты. Для
   запрета уже существующего поля смените editable: true на editable: false;
   для полного запрета удалите строку из карты.
   ============================================================ */
  fields: Object.freeze({
    // ============================================================
    // СПОРТСМЕН (С)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (С)': { editable: true, rule: 'FULL_NAME_RU', required: true, isIdentityField: true, description: 'Фамилия, имя и отчество занимающегося.' },
    'Дата рождения (С)': { editable: true, rule: 'DATE_RU', required: true, isIdentityField: true, description: 'Дата рождения занимающегося.' },
    'СНИЛС: номер (С)': { editable: true, rule: 'SNILS', required: false, isIdentityField: true, description: 'Номер СНИЛС. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 000-000-000-00" },
    'Адрес регистрации / Прописка (С)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка). Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 000" },
    'Телефон +7 (С)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Личный номер телефона занимающегося. Телефон родителей здесь не указывать.' },
    'Электронная почта (С)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Личная электронная почта занимающегося. Электронную почту родителей здесь не указывать.' },

    // Обучение и спортивная подготовка
    'Год набора (С)': { editable: false, rule: 'YEAR', required: false, isIdentityField: false, description: 'Год набора зачисления секцию.' },
    'Школа (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, onSave: 'UPDATE_SCHOOL_DATE', description: 'Если школы нет в списке, то укажите полное название школы.', suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Школы', startRow: 2 } },
    'Класс / курс (С)': { editable: true, rule: 'CLASS_COURSE', required: false, isIdentityField: false, description: 'Курс пишется римскими цифрами' },
    'Литера класса (буква) (С)': { editable: true, rule: 'RU_UPPER_LETTER', required: false, isIdentityField: false},
    'Директор школы: Фамилия Имя Отчество (С)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false},
    'Тренировочная группа (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Группы тренировки', startRow: 5 } },
    'МГФСО группа (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'группа в МГФСО', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Группы МГФСО', startRow: 2 } },
    'Тренер МГФСО (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Тренер в МГФСО', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Тренер МГФСО', startRow: 2 } },

    // Свидетельство о рождении
    'Свидетельство: Серия, номер (С)': { editable: true, rule: 'CERTIFICATE_RU', required: false, isIdentityField: false, description: 'Необходимо для зачисления в спортивную школу МГФСО и для покупки билетов в поезд.', instruction: "Пример заполнения: IV-АБ № 123456" },
    'Свидетельство: Кем выдан (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Орган, выдавший свидетельство о рождении. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший свидетельство.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Свидетельство: Кем выдан (С)', startRow: 2 } },
    'Свидетельство: Когда выдан (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи свидетельства о рождении. Необходима для зачисления в спортивную школу МГФСО.' },
    'Свидетельство: скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан свидетельства о рождении.', file: Object.freeze({ template: 'Свидетельство - {Фамилия Имя Отчество (С)}' }) },

    // Паспорт спортсмена
    'Паспорт: Серия, номер (С)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Необходимо для зачисления в спортивную школу МГФСО и для покупки билетов в поезд.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (С)', startRow: 2 } },
    'Паспорт: Когда выдан (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Код подразделения (С)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта занимающегося.', file: Object.freeze({ template: 'Паспорт (С) - {Фамилия Имя Отчество (С)}' }) },

    // СНИЛС и медицинский полис
    'СНИЛС: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан СНИЛС.', file: Object.freeze({ template: 'СНИЛС - {Фамилия Имя Отчество (С)}' }) },
    'Полис: Номер (С)': { editable: true, rule: 'MED_POLICY_NUMBER', required: false, isIdentityField: false, description: 'Номер медицинского полиса. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 1234 5678 9012 3456" },
    'Полис: Страховая компания (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Укажите страховую компанию по медицинскому полису. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Название страховой компании", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Полис: Страховая компания (С)', startRow: 2 } },
    'Полис: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан медицинского полиса.', file: Object.freeze({ template: 'Полис - {Фамилия Имя Отчество (С)}' }) },

    // Зачисление, ИАС «Спорт» и спортивный разряд
    'Дата зачисления в МГФСО (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата зачисления в МГФСО.' },
    'ИАС «Спорт» ID (С)': {
      editable: true,
      rule: 'MGFSO_ID',
      required: false,
      isIdentityField: false,
      displayTitle: 'ИАС «Спорт» ID',
      description: 'ID спортсмена в электронной зачетной книжки спортсмена',
      instruction: "Пример заполнения: 1234567",
      link: Object.freeze({
        url: 'https://sportregister.ru/authorizedperson/profile',
        label: 'Профиль ИАС «Спорт»'
      })
    },
    'Регистрация ИАС «Спорт» ID (С)': {
      editable: false,
      rule: 'TEXT',
      required: false,
      isIdentityField: false,
      link: Object.freeze({
        url: 'https://sportregister.ru/',
        label: 'sportregister.ru'
      })
    },
    'Разряд (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Список разрядов', startRow: 2 } },
    'Дата получения разряда (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата получения спортивного разряда.' },

    // Страхование
    'Страховка: Действительна до (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата, до которой действует страховка.' },
    'Страховка: Номер и компаия (С)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Номер и название страховой компании.' },
    'Страховка: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан страховки.', file: Object.freeze({ template: 'Страховка - до{Страховка: Действительна до (С)}' }) },

    // Медицинский допуск и РУСАДА
    'Мед допуск до (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата, до которой действует медицинский допуск.' },
    'Мед допуск: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан медицинского допуска.', file: Object.freeze({ template: 'Мед допуск - до {Мед допуск до (С)} - {Фамилия Имя Отчество (С)}' }) },
    'РУСАДА (С)': { editable: true, rule: 'YEAR', required: false, isIdentityField: false, description: 'Год прохождения РУСАДА.' },
    'РУСАДА: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан документа РУСАДА.', file: Object.freeze({ template: 'РУСАДА - {Фамилия Имя Отчество (С)}' }) },

    // Прочие документы и фото
    'ЛКО (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан личной карточки обучающегося.', file: Object.freeze({ template: 'ЛКО - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/OyMC_fyXzb8d6Q', label: 'Шаблон' }) },
    'ЗнЗвСШ (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите заявление на зачисление в спортивную школу.', file: Object.freeze({ template: 'ЗнЗвСШ - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/0H75ijwxwDvXbQ', label: 'Шаблон' }) },
    'СнОПД (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан Согласия на обработку персональных данных', file: Object.freeze({ template: 'СнОПД - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/vJwmv6RohxZt3Q', label: 'Шаблон' }) },
    'СнФиВ (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан Согласия на фото и видеосъемку', file: Object.freeze({ template: 'СнФиВ - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/8Z3eDlC8YjFCIg', label: 'Шаблон' }) },
    'Фото (С)': {
      editable: true,
      rule: 'FILE',
      required: false,
      isIdentityField: false,
      description: 'Фотография спортсмена для документов.',
      image: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/%D0%A4%D0%BE%D1%82%D0%BE%20(%D0%A1).png',
      instruction: 'Фотография должна соответствовать образцу:\n\n— формат — 35 × 45 мм;\n— расстояние от верхнего края фотографии до макушки — 5 ± 1 мм;\n— высота головы — не более 36 мм.\n\nСнимок должен быть анфас: голова прямо, лицо по центру, взгляд направлен в объектив. Фон — светлый и однотонный.',
      file: Object.freeze({ template: 'Фото - {Фамилия Имя Отчество (С)}' })
    },

    // ============================================================
    // ОТЕЦ (П)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (П)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество отца.' },
    'Дата рождения (П)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения отца. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (П)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона отца для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (П)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта отца. Необходима для зачисления в спортивную школу МГФСО.' },

    // Паспорт
    'Паспорт: Серия, номер (П)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта отца. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (П)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт отца. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (П)', startRow: 2 } },
    'Паспорт: Когда выдан (П)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта отца. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) отца. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (П)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта отца. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (П)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта отца.', file: Object.freeze({ template: 'Паспорт (П) - {Фамилия Имя Отчество (П)}' }) },

    // Автомобиль
    'Марка автомобиля (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' },

    // ============================================================
    // МАТЬ (М)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (М)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество матери.' },
    'Дата рождения (М)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения матери. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (М)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона матери для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (М)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта матери. Необходима для зачисления в спортивную школу МГФСО.' },

    // Паспорт
    'Паспорт: Серия, номер (М)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта матери. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (М)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт матери. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (М)', startRow: 2 } },
    'Паспорт: Когда выдан (М)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта матери. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) матери. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (М)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта матери. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (М)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта матери.', file: Object.freeze({ template: 'Паспорт (М) - {Фамилия Имя Отчество (М)}' }) },

    // Автомобиль
    'Марка автомобиля (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' },

    // ============================================================
    // ДРУГОЙ ЗАКОННЫЙ ПРЕДСТАВИТЕЛЬ (Д)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (Д)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество другого законного представителя.' },
    'Дата рождения (Д)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения другого законного представителя. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (Д)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона другого законного представителя для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (Д)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта другого законного представителя. Поле необязательное.' },

    // Паспорт
    'Паспорт: Серия, номер (Д)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта другого законного представителя. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (Д)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт другого законного представителя. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (Д)', startRow: 2 } },
    'Паспорт: Когда выдан (Д)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта другого законного представителя. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) другого законного представителя. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (Д)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта другого законного представителя. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (Д)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта другого законного представителя.', file: Object.freeze({ template: 'Паспорт (Д) - {Фамилия Имя Отчество (Д)}' }) },

    // Автомобиль
    'Марка автомобиля (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' }
  })
});
 },
    // YEAR: Ровно четыре цифры в настроенном диапазоне года набора.
    YEAR: { placeholder: '2024', regex: '^\\d{4}$', special: 'year', min: 1950, maxOffset: 1 },
    // CLASS_COURSE: Арабское число 0–11 или римское обозначение I, II, III, IV, V, VI.
    CLASS_COURSE: { placeholder: '7', regex: '^(?:[0-9]|1[01]|I|II|III|IV|V|VI)$', maxLength: 2, special: 'classCourse' },
    // RU_UPPER_LETTER: Одна заглавная русская буква, включая Ё.
    RU_UPPER_LETTER: { placeholder: 'А', regex: '^[А-ЯЁ]$', special: 'singleRuUpper' },
    // PHONE_RU: Только формат +7 999 123-45-67; пробелы и дефисы обязательны.
    PHONE_RU: { placeholder: '+7 999 123-45-67', regex: '^\\+7\\s\\d{3}\\s\\d{3}-\\d{2}-\\d{2}$', special: 'phoneRu' },
    // EMAIL: Обычный e-mail с @ и доменной частью после точки.
    EMAIL: { placeholder: 'name@example.ru', regex: '^[A-Za-z0-9.!#$%&\'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+$', special: 'email' },
    // CERTIFICATE_RU: Серия римскими цифрами, русские буквы, знак № и шесть цифр.
    CERTIFICATE_RU: { placeholder: 'IV-АБ № 123456', regex: '^([VIX]{1,4}-[А-ЯЁ]{1,3}\\s*№\\s*\\d{6})$', special: 'certificate' },
    // DATE_RU: Формат ДД.ММ.ГГГГ; дополнительно проверяется существование даты.
    DATE_RU: { placeholder: 'ДД.ММ.ГГГГ', regex: '^\\d{2}\\.\\d{2}\\.\\d{4}$', special: 'date' },
    // SNILS: 11 цифр; допускаются дефисы или пробелы между группами.
    SNILS: { placeholder: '000-000-000-00', regex: '^\\d{3}[-\\s]?\\d{3}[-\\s]?\\d{3}[-\\s]?\\d{2}$', special: 'snils' },
    // PASSPORT_RU: Две цифры, пробел, две цифры, пробел, шесть цифр.
    PASSPORT_RU: { placeholder: '12 34 567890', regex: '^\\d{2}\\s\\d{2}\\s\\d{6}$', special: 'passportRu' },
    // PASSPORT_DIVISION_CODE: Три цифры, дефис, три цифры.
    PASSPORT_DIVISION_CODE: { placeholder: '123-456', regex: '^\\d{3}-\\d{3}$', special: 'passportDivisionCode' },
    // MED_POLICY_NUMBER: 16 цифр, разделённые пробелами на четыре группы по четыре.
    MED_POLICY_NUMBER: { placeholder: '1234 5678 9012 3456', regex: '^\\d{4}\\s\\d{4}\\s\\d{4}\\s\\d{4}$', special: 'medPolicyNumber' },
    // MGFSO_ID: Семизначный ID спортсмена в ИАС «Спорт».
    MGFSO_ID: { placeholder: '1234567', regex: '^\\d{7}$', special: 'mgfsoId' },
    // FILE: Кнопка прикрепления файла; ручной текст для ячейки запрещён.
    FILE: { placeholder: '', regex: '^$', special: 'file' }
  }),

  /* ============================================================
   СООТВЕТСТВИЕ ПОЛЕЙ И ПРАВИЛ — СЕРВЕРНАЯ КАРТА ДОСТУПА

   КАЖДАЯ строка ниже — разрешение на редактирование одного столбца.
   Ключ слева — ТОЧНЫЙ заголовок в первой строке листа «Результат».
   Если его нет в карте, запись в него запрещена — это безопасное значение
   по умолчанию. Чтобы добавить столбец, скопируйте любую строку, замените
   ключ и подберите rule из полного списка выше.

   ПАРАМЕТРЫ КАЖДОЙ СТРОКИ:
   - editable: true — любой авторизованный пользователь может сохранить значение;
     false — поле показывается, но редактирование запрещено;
     'admin' — редактирование разрешено, если у выбранной записи есть непустая
     локальная пометка adminFio, полученная из справочника администратора.
   - rule: один из TEXT, SUGGEST_TEXT, FULL_NAME_RU, YEAR, CLASS_COURSE,
     RU_UPPER_LETTER, PHONE_RU, EMAIL, CERTIFICATE_RU, DATE_RU, SNILS,
     PASSPORT_RU, PASSPORT_DIVISION_CODE, MED_POLICY_NUMBER, MGFSO_ID, FILE.
     Полное объяснение каждого варианта находится непосредственно над картой.
   - required: true — пустое значение нельзя сохранить; false — очистка поля
     разрешена. required не отменяет проверку rule.
   - isIdentityField: true — изменение обновляет текущие данные входа
     пользователя; используйте только для ФИО спортсмена, даты рождения и СНИЛС.
   - description — краткое описание поля, отображаемое в подсказке кнопки справки;
   - image — необязательная HTTPS-ссылка на изображение для окна справки;
   - instruction — текст инструкции; переносы строк задаются через \n.
     Справка использует только эти три свойства.
   - suggestions — только для SUGGEST_TEXT: sourceSheet — лист-источник,
     sourceHeader — его точный заголовок, startRow — первая строка данных
     (обычно 2, если первая строка содержит заголовки).
   - aliases — прежние заголовки таблицы, которые должны использовать ту же
     настройку поля во время переименования без потери совместимости.
   - displayTitle — название поля в интерфейсе, если оно отличается от заголовка
     столбца в таблице.
   - file — только для rule: 'FILE': template задаёт имя загружаемого файла;
     templateUrl (необязательно) задаёт ссылку на исходный шаблон документа.
   - link — ссылка рядом с названием поля: url и отображаемая label. Для старого
     заголовка из aliases используется та же настройка без дублирования.
   - onSave: 'UPDATE_SCHOOL_DATE' — после сохранения школы выполняет
     встроенное действие обновления даты школы. Не указывайте другое значение:
     других действий в коде нет.

   Существующие строки намеренно содержат только допустимые варианты. Для
   запрета уже существующего поля смените editable: true на editable: false;
   для полного запрета удалите строку из карты.
   ============================================================ */
  fields: Object.freeze({
    // ============================================================
    // СПОРТСМЕН (С)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (С)': { editable: true, rule: 'FULL_NAME_RU', required: true, isIdentityField: true, description: 'Фамилия, имя и отчество занимающегося.' },
    'Дата рождения (С)': { editable: true, rule: 'DATE_RU', required: true, isIdentityField: true, description: 'Дата рождения занимающегося.' },
    'СНИЛС: номер (С)': { editable: true, rule: 'SNILS', required: false, isIdentityField: true, description: 'Номер СНИЛС. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 000-000-000-00" },
    'Адрес регистрации / Прописка (С)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка). Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 000" },
    'Телефон +7 (С)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Личный номер телефона занимающегося. Телефон родителей здесь не указывать.' },
    'Электронная почта (С)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Личная электронная почта занимающегося. Электронную почту родителей здесь не указывать.' },

    // Обучение и спортивная подготовка
    'Год набора (С)': { editable: false, rule: 'YEAR', required: false, isIdentityField: false, description: 'Год набора зачисления секцию.' },
    'Школа (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, onSave: 'UPDATE_SCHOOL_DATE', description: 'Если школы нет в списке, то укажите полное название школы.', suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Школы', startRow: 2 } },
    'Класс / курс (С)': { editable: true, rule: 'CLASS_COURSE', required: false, isIdentityField: false, description: 'Курс пишется римскими цифрами' },
    'Литера класса (буква) (С)': { editable: true, rule: 'RU_UPPER_LETTER', required: false, isIdentityField: false},
    'Директор школы: Фамилия Имя Отчество (С)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false},
    'Тренировочная группа (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Группы тренировки', startRow: 5 } },
    'МГФСО группа (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'группа в МГФСО', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Группы МГФСО', startRow: 2 } },
    'Тренер МГФСО (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Тренер в МГФСО', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Тренер МГФСО', startRow: 2 } },

    // Свидетельство о рождении
    'Свидетельство: Серия, номер (С)': { editable: true, rule: 'CERTIFICATE_RU', required: false, isIdentityField: false, description: 'Необходимо для зачисления в спортивную школу МГФСО и для покупки билетов в поезд.', instruction: "Пример заполнения: IV-АБ № 123456" },
    'Свидетельство: Кем выдан (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Орган, выдавший свидетельство о рождении. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший свидетельство.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Свидетельство: Кем выдан (С)', startRow: 2 } },
    'Свидетельство: Когда выдан (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи свидетельства о рождении. Необходима для зачисления в спортивную школу МГФСО.' },
    'Свидетельство: скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан свидетельства о рождении.', file: Object.freeze({ template: 'Свидетельство - {Фамилия Имя Отчество (С)}' }) },

    // Паспорт спортсмена
    'Паспорт: Серия, номер (С)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Необходимо для зачисления в спортивную школу МГФСО и для покупки билетов в поезд.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (С)', startRow: 2 } },
    'Паспорт: Когда выдан (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Код подразделения (С)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта занимающегося.', file: Object.freeze({ template: 'Паспорт (С) - {Фамилия Имя Отчество (С)}' }) },

    // СНИЛС и медицинский полис
    'СНИЛС: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан СНИЛС.', file: Object.freeze({ template: 'СНИЛС - {Фамилия Имя Отчество (С)}' }) },
    'Полис: Номер (С)': { editable: true, rule: 'MED_POLICY_NUMBER', required: false, isIdentityField: false, description: 'Номер медицинского полиса. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 1234 5678 9012 3456" },
    'Полис: Страховая компания (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Укажите страховую компанию по медицинскому полису. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Название страховой компании", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Полис: Страховая компания (С)', startRow: 2 } },
    'Полис: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан медицинского полиса.', file: Object.freeze({ template: 'Полис - {Фамилия Имя Отчество (С)}' }) },

    // Зачисление, ИАС «Спорт» и спортивный разряд
    'Дата зачисления в МГФСО (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата зачисления в МГФСО.' },
    'ИАС «Спорт» ID (С)': {
      editable: true,
      rule: 'MGFSO_ID',
      required: false,
      isIdentityField: false,
      displayTitle: 'ИАС «Спорт» ID',
      description: 'ID спортсмена в электронной зачетной книжки спортсмена',
      instruction: "Пример заполнения: 1234567",
      link: Object.freeze({
        url: 'https://sportregister.ru/authorizedperson/profile',
        label: 'Профиль ИАС «Спорт»'
      })
    },
    'Регистрация ИАС «Спорт» ID (С)': {
      editable: false,
      rule: 'TEXT',
      required: false,
      isIdentityField: false,
      link: Object.freeze({
        url: 'https://sportregister.ru/',
        label: 'sportregister.ru'
      })
    },
    'Разряд (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Список разрядов', startRow: 2 } },
    'Дата получения разряда (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата получения спортивного разряда.' },

    // Страхование
    'Страховка: Действительна до (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата, до которой действует страховка.' },
    'Страховка: Номер и компаия (С)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Номер и название страховой компании.' },
    'Страховка: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан страховки.', file: Object.freeze({ template: 'Страховка - до{Страховка: Действительна до (С)}' }) },

    // Медицинский допуск и РУСАДА
    'Мед допуск до (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата, до которой действует медицинский допуск.' },
    'Мед допуск: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан медицинского допуска.', file: Object.freeze({ template: 'Мед допуск - до {Мед допуск до (С)} - {Фамилия Имя Отчество (С)}' }) },
    'РУСАДА (С)': { editable: true, rule: 'YEAR', required: false, isIdentityField: false, description: 'Год прохождения РУСАДА.' },
    'РУСАДА: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан документа РУСАДА.', file: Object.freeze({ template: 'РУСАДА - {Фамилия Имя Отчество (С)}' }) },

    // Прочие документы и фото
    'ЛКО (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан личной карточки обучающегося.', file: Object.freeze({ template: 'ЛКО - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/OyMC_fyXzb8d6Q', label: 'Шаблон' }) },
    'ЗнЗвСШ (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите заявление на зачисление в спортивную школу.', file: Object.freeze({ template: 'ЗнЗвСШ - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/0H75ijwxwDvXbQ', label: 'Шаблон' }) },
    'СнОПД (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан Согласия на обработку персональных данных', file: Object.freeze({ template: 'СнОПД - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/vJwmv6RohxZt3Q', label: 'Шаблон' }) },
    'СнФиВ (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан Согласия на фото и видеосъемку', file: Object.freeze({ template: 'СнФиВ - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/8Z3eDlC8YjFCIg', label: 'Шаблон' }) },
    'Фото (С)': {
      editable: true,
      rule: 'FILE',
      required: false,
      isIdentityField: false,
      description: 'Фотография спортсмена для документов.',
      image: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/%D0%A4%D0%BE%D1%82%D0%BE%20(%D0%A1).png',
      instruction: 'Фотография должна соответствовать образцу:\n\n— формат — 35 × 45 мм;\n— расстояние от верхнего края фотографии до макушки — 5 ± 1 мм;\n— высота головы — не более 36 мм.\n\nСнимок должен быть анфас: голова прямо, лицо по центру, взгляд направлен в объектив. Фон — светлый и однотонный.',
      file: Object.freeze({ template: 'Фото - {Фамилия Имя Отчество (С)}' })
    },

    // ============================================================
    // ОТЕЦ (П)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (П)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество отца.' },
    'Дата рождения (П)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения отца. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (П)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона отца для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (П)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта отца. Необходима для зачисления в спортивную школу МГФСО.' },

    // Паспорт
    'Паспорт: Серия, номер (П)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта отца. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (П)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт отца. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (П)', startRow: 2 } },
    'Паспорт: Когда выдан (П)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта отца. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) отца. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (П)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта отца. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (П)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта отца.', file: Object.freeze({ template: 'Паспорт (П) - {Фамилия Имя Отчество (П)}' }) },

    // Автомобиль
    'Марка автомобиля (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' },

    // ============================================================
    // МАТЬ (М)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (М)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество матери.' },
    'Дата рождения (М)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения матери. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (М)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона матери для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (М)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта матери. Необходима для зачисления в спортивную школу МГФСО.' },

    // Паспорт
    'Паспорт: Серия, номер (М)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта матери. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (М)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт матери. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (М)', startRow: 2 } },
    'Паспорт: Когда выдан (М)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта матери. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) матери. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (М)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта матери. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (М)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта матери.', file: Object.freeze({ template: 'Паспорт (М) - {Фамилия Имя Отчество (М)}' }) },

    // Автомобиль
    'Марка автомобиля (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' },

    // ============================================================
    // ДРУГОЙ ЗАКОННЫЙ ПРЕДСТАВИТЕЛЬ (Д)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (Д)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество другого законного представителя.' },
    'Дата рождения (Д)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения другого законного представителя. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (Д)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона другого законного представителя для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (Д)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта другого законного представителя. Поле необязательное.' },

    // Паспорт
    'Паспорт: Серия, номер (Д)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта другого законного представителя. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (Д)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт другого законного представителя. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (Д)', startRow: 2 } },
    'Паспорт: Когда выдан (Д)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта другого законного представителя. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) другого законного представителя. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (Д)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта другого законного представителя. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (Д)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта другого законного представителя.', file: Object.freeze({ template: 'Паспорт (Д) - {Фамилия Имя Отчество (Д)}' }) },

    // Автомобиль
    'Марка автомобиля (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' }
  })
});
