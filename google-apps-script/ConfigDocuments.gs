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
