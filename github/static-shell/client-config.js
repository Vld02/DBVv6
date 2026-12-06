/*
 * Публичная конфигурация интерфейса ДБВv6.
 * Это безопасный офлайн-снимок настроек, которые сервер также отдаёт через buildPublicClientConfig_().
 * Персональные данные, закрытые идентификаторы таблиц/папок и секреты здесь не хранятся.
 * При изменении публичной клиентской конфигурации в Config.gs / ConfigTraining.gs /
 * ConfigDocuments.gs / TechnicalConfig.gs обновляйте этот снимок.
 */
window.DBV6_STATIC_CONFIG = {
  version: 1,
  app: {
    title: 'ДБВv6',
    themeColor: '#179bcf',
    iconUrls: {
      icon32: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/32.png',
      icon72: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/72.png',
      icon192: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/192.png',
      icon512: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/512.png'
    },
    sectionNames: {
      docs: 'ДБВv6 Документы',
      attendance: 'ДБВv6 Посещаемость',
      gear: 'ДБВv6 Снаряжение'
    }
  },
  client: {
    storageKeys: {
      savedLogin: 'dbv6_savedLogin',
      savedDate: 'dbv6_savedDate',
      savedSnils: 'dbv6_savedSnils',
      documentAthletes: 'dbv6_documentAthletesV1',
      isLoggedIn: 'dbv6_isLoggedIn',
      activeTab: 'dbv6_activeTab',
      attendanceRows: 'dbv6_attendanceRowsDraftV1',
      attendanceDraftDeleteAfter: 'dbv6_attendanceDraftDeleteAfterAtV1',
      lastSilentSync: 'dbv6_lastSilentSyncAt',
      trainingHistory: 'dbv6_trainingHistoryItemsV1',
      documentEditDrafts: 'dbv6_documentEditDraftsV1',
      trainingFillAccess: 'dbv6_trainingFillAccessV1'
    },
    storageRetention: {
      documentAthleteDirectoryMonths: 1
    },
    timings: {
      toastAutoHideMs: 3500,
      authLoadingAnimationMs: 450,
      suggestionBlurDelayMs: 120,
      fieldHelpImageResetDelayMs: 1000,
      attendanceDraftTtlMs: 1800000,
      silentSyncIntervalMs: 900000,
      nameMatchDebounceMs: 400,
      attendanceNoticeMs: 1800,
      trainingSyncSuccessMs: 950,
      attachmentObjectUrlLifetimeMs: 60000,
      documentDraftSaveDebounceMs: 400
    },
    urls: {
      ipLookup: 'https://api.ipify.org?format=json',
      attendanceTable: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQAnNOAevcu7f79FGp8ol6XHXki2BUa_zXnujvbk-g3EzvQBXkVqFuK-SKMTfDHhMlRikuu220nf77D/pubhtml?gid=866330013&single=true&widget=true&headers=false',
      attendanceForm: 'https://docs.google.com/forms/d/e/1FAIpQLSdGwQQhPaY3wXjT90TX2daQx7U-mjnfkoL_7VZ9nJ8NUqbKtw/viewform?entry.286976530',
      trainingSheet: 'https://docs.google.com/spreadsheets/d/1K1TtjIL2retzFoXBlQaePKbeKIEkMZZedZX-Ans4VjY/edit?usp=sharing'
    },
    authFields: {
      login: 'Фамилия Имя Отчество (С)',
      password: 'Дата рождения (С)',
      snils: 'СНИЛС: номер (С)'
    },
    ui: {
      initialTrainingVisibleCount: 5,
      attendanceIframeTitle: 'Таблица посещаемости'
    },
    noGroupLabel: 'Без группы',
    validation: {
      enrollmentYearMin: 1950,
      enrollmentYearOffset: 1
    },
    responsive: {
      pageMaxWidth: 1088,
      compactModeWidth: 1080,
      compactMinViewportWidth: 1020,
      minimumInterfaceScale: 1
    },
    documentSections: {
      groups: {
        '(С)': { id: 'athlete', title: 'Спортсмен' },
        '(П)': { id: 'father', title: 'Отец' },
        '(М)': { id: 'mother', title: 'Мать' },
        '(Д)': { id: 'otherGuardian', title: 'Другой законный представитель' }
      }
    }
  }
};
