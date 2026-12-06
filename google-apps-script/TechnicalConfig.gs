/*************************************************
 * ВНУТРЕННИЕ ТЕХНИЧЕСКИЕ НАСТРОЙКИ
 *************************************************/
const TechnicalConfig = Object.freeze({
  // Ключ, по которому в ScriptCache сохраняется список ФИО спортсменов.
  // Изменение создаёт отдельную техническую запись кэша:
  NAMES_CACHE_KEY: 'dbv6_full_names_v1',

  // Внутренние имена записей, сохраняемых сайтом в памяти браузера.
  // Переименование каждого ключа создаёт новое локальное хранилище данных:
  storageKeys: Object.freeze({
    attendanceRows: 'dbv6_attendanceRowsDraftV1',
    attendanceDraftDeleteAfter: 'dbv6_attendanceDraftDeleteAfterAtV1',
    lastSilentSync: 'dbv6_lastSilentSyncAt',
    trainingHistory: 'dbv6_trainingHistoryItemsV1',
    documentEditDrafts: 'dbv6_documentEditDraftsV1',
    trainingFillAccess: 'dbv6_trainingFillAccessV1'
  })
});
