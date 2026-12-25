/**
 * Tiptap 编辑器多语言类型定义
 *
 * 命名约定：
 * - editor.*       UI 标签、按钮、占位符、aria 文案
 * - messages.*     Toast / 通知类反馈（成功、失败、警告）
 * - placeholder.*  编辑器内容区占位符
 * - stats.*        状态栏统计与缩放
 * - table.*        表格上下文菜单（部分键为 schema/命令预留，当前 UI 未全部使用）
 * - slashCommand.* 斜杠命令 / 块选择菜单
 * - dragMenu.*     拖拽手柄块菜单
 * - codeBlock.*    代码块控件
 * - aiSettings.*   AI 设置弹窗
 */

export type LocaleCode = "zh-CN" | "en-US";

export interface TiptapLocale {
  table: {
    insertTable: string;
    deleteTable: string;
    addColumnBefore: string;
    addColumnAfter: string;
    deleteColumn: string;
    addRowBefore: string;
    addRowAfter: string;
    deleteRow: string;
    mergeCells: string;
    splitCell: string;
    toggleHeaderCell: string;
    toggleHeaderColumn: string;
    toggleHeaderRow: string;
    cellBackgroundColor: string;
    selectRow: string;
    selectColumn: string;
    insertRowHere: string;
    insertColumnHere: string;
    addRowAtEnd: string;
    addColumnAtEnd: string;
    setCellAttribute: string;
    fixTables: string;
  };

  dragMenu: {
    duplicateBlock: string;
    deleteBlock: string;
    transformTo: string;
  };

  codeBlock: {
    language: string;
    selectLanguage: string;
    exitCodeBlock: string;
  };

  stats: {
    characters: string;
    words: string;
    pages: string;
    resetZoom: string;
    total: string;
    characterLimitAria: string;
  };

  placeholder: {
    heading: string;
    /** 默认段落占位（basic / full 等非斜杠命令场景） */
    paragraph: string;
    /** 启用斜杠命令时的段落占位（notion preset） */
    paragraphWithSlash: string;
    codeBlock: string;
  };

  messages: {
    imageUploadFailed: string;
    videoUploadFailed: string;
    imageUploadSuccess: string;
    invalidImageFormat: string;
    imageTooLarge: string;
    networkError: string;
    pasteCleanedUp: string;
    linkRequired: string;
    linkInvalid: string;
    translationFailed: string;
    polishFailed: string;
    summarizeFailed: string;
    continueWritingFailed: string;
    customAiFailed: string;
    wordImportSuccess: string;
    wordExportSuccess: string;
    wordImportFailed: string;
    wordImportSecurityBlocked: string;
    wordExportFailed: string;
    optionalPeerMissing: string;
    imageUploadNotConfigured: string;
    videoUploadNotConfigured: string;
    aiNotConfigured: string;
    aiRequestFailed: string;
    aiDocumentContextTruncated: string;
    maxLengthReached: string;
    clipboardReadFailed: string;
    clipboardEmpty: string;
  };

  editor: {
    paragraph: string;
    heading: string;
    h1: string;
    h2: string;
    h3: string;
    h4: string;
    h5: string;
    h6: string;

    bold: string;
    italic: string;
    underline: string;
    strikethrough: string;
    inlineCode: string;
    superscript: string;
    subscript: string;

    bulletList: string;
    orderedList: string;
    taskList: string;

    align: string;
    alignLeft: string;
    alignCenter: string;
    alignRight: string;
    alignJustify: string;
    alignTop: string;
    alignMiddle: string;
    alignBottom: string;

    colors: string;
    textColor: string;
    backgroundColor: string;
    defaultColors: string;
    standardColors: string;
    showAdvanced: string;
    hideAdvanced: string;
    clearColor: string;

    undo: string;
    redo: string;
    clearFormat: string;
    formatPainter: string;

    fontFamily: string;
    defaultFont: string;
    fontSize: string;
    lineHeight: string;

    insertLink: string;
    insertImage: string;
    insertTable: string;
    insertCodeBlock: string;
    insertEmoji: string;
    insertMention: string;
    emoji: string;
    emojiCategorySmileys: string;
    emojiCategoryGestures: string;
    emojiCategoryCelebration: string;
    emojiCategoryNature: string;
    emojiCategoryFood: string;
    emojiCategoryObjects: string;
    image: string;
    link: string;
    editLink: string;
    openLink: string;
    removeLink: string;
    linkPlaceholder: string;
    imagePlaceholder: string;

    deleteTable: string;
    includeHeader: string;

    localUpload: string;
    localUploadImage: string;
    webUpload: string;
    clickOrDragUpload: string;
    onlySupportImage: string;
    localUploadVideo: string;
    uploadVideo: string;
    onlySupportVideo: string;

    word: string;
    importWordModeLabel: string;
    importWordModeInsert: string;
    importWordModeReplace: string;
    importWordModeInsertHint: string;
    importWordModeReplaceHint: string;
    importWordReplaceTitle: string;
    importWordReplaceHint: string;
    importWordReplaceConfirm: string;
    importWordConflictTitle: string;
    importWordConflictHint: string;
    importWordConflictConfirm: string;
    importWordConflictInsertHint: string;
    importWordConflictInsertConfirm: string;
    importWord: string;
    exportWord: string;
    clickOrDragUploadWord: string;
    onlySupportDocx: string;
    importing: string;
    exporting: string;
    exportFilenamePlaceholder: string;

    ai: string;

    formatPainterSelectTextFirst: string;
    formatPainterSelectTextHint: string;
    formatPainterDoubleClickSelect: string;
    formatPainterAppliedOnce: string;
    formatPainterAppliedMulti: string;
    formatPainterExited: string;
    formatPainterDisabled: string;

    findReplace: string;
    findReplaceTitle: string;
    findPlaceholder: string;
    replacePlaceholder: string;
    findNext: string;
    findPrev: string;
    replaceOnce: string;
    replaceAll: string;
    findReplaceMatchCase: string;
    findReplaceRegexRejected: string;
    findReplaceTruncated: string;

    outlineToggle: string;
    outlineTitle: string;
    outlineEmpty: string;
    outlineClose: string;

    /** 媒体上下文条 */
    mediaPreview: string;
    imageDelete: string;
    videoDelete: string;

    /** 拖拽手柄 aria-label */
    dragHandleAddBlock: string;
    dragHandleOpenMenu: string;

    /** Session 状态 */
    sessionLoading: string;
    sessionRetry: string;
    sessionInitFailed: string;

    toolbarLabel: string;
    toolbarSectionHistory: string;
    toolbarSectionTypography: string;
    toolbarSectionParagraph: string;
    toolbarSectionInsert: string;
    toolbarSectionDocument: string;
    toolbarSectionTools: string;
    toolbarSectionAssistant: string;
    statusBarShortcutHints: string;
    statusBarShortcutHintsTitle: string;
    officePasteImageTitle: string;
    officePasteImageBody: string;
    officePasteImageBatchHint: string;
    /** 写进文档正文的图片占位文案（会被转义后包进 `<span data-office-paste-image>`） */
    officePasteImagePlaceholder: string;
    largePasteProgress: string;
    largePasteCancel: string;
    pasteAsMarkdown: string;

    enterValidLink: string;

    math: string;
    mathInline: string;
    mathBlock: string;
    mathPlaceholder: string;
    mathEmpty: string;

    insertTemplate: string;
    templateMeetingMinutes: string;
    templateMeetingMinutesDesc: string;
    templateWeeklyReport: string;
    templateWeeklyReportDesc: string;
    templateDailyReport: string;
    templateDailyReportDesc: string;
    templateProjectPlan: string;
    templateProjectPlanDesc: string;
    templateProductRequirement: string;
    templateProductRequirementDesc: string;

    imageGallery: string;
    galleryEmpty: string;
    galleryEmptyHint: string;
    galleryCount: string;
    galleryInsert: string;
    /** 无障碍：图库项 aria-label 前缀 */
    galleryImage: string;
    /** 无障碍：表格尺寸选择网格 */
    tableSizePick: string;
    /** 无障碍：数学公式输入框 label */
    mathLatexInput: string;
    /** 无障碍：数学公式显示态可激活编辑 */
    mathEdit: string;
    /** 无障碍：颜色选择器取色输入 */
    colorPickCustom: string;
    /** 无障碍：颜色十六进制输入 */
    colorHexInput: string;
    /** 无障碍：下拉分裂项的子菜单触发 */
    submenuExpand: string;

    continueWriting: string;
    polish: string;
    summarize: string;
    translate: string;
    translateTo: string;
    customAi: string;
    selectLanguage: string;

    aiSuggestion: string;
    aiContinueWriting: string;
    originalText: string;
    suggestedText: string;
    generatedContent: string;
    generating: string;
    selectedContent: string;
    pleaseSelectText: string;
    continueWritingRequiresSelection: string;
    polishRequiresSelection: string;
    summarizeRequiresSelection: string;
    translateRequiresSelection: string;
    customAiRequiresSelection: string;
    aiPromptPlaceholder: string;
    customAiCommand: string;
    execute: string;
    confirm: string;
    close: string;
    clearInput: string;
    cancel: string;
    reject: string;
    accept: string;
    aiConflictWarning: string;
    aiReopenStashed: string;
    aiRegenerate: string;

    lang: {
      "zh-CN": string;
      "zh-TW": string;
      zh: string;
      en: string;
      ja: string;
      th: string;
      fr: string;
      es: string;
      pt: string;
      ko: string;
      vi: string;
      ru: string;
      de: string;
      hi: string;
      id: string;
      ar: string;
    };
  };

  slashCommand: {
    /** 无障碍：块选择弹层的 listbox 名称 */
    menuLabel: string;
    /** 无障碍：提及候选弹层的 listbox 名称 */
    mentionMenuLabel: string;
    noResults: string;
    basicBlocks: string;
    lists: string;
    notionBlocks: string;
    advanced: string;
    paragraph: string;
    paragraphDesc: string;
    heading1: string;
    heading1Desc: string;
    heading2: string;
    heading2Desc: string;
    heading3: string;
    heading3Desc: string;
    bulletList: string;
    bulletListDesc: string;
    orderedList: string;
    orderedListDesc: string;
    taskList: string;
    taskListDesc: string;
    toggleBlock: string;
    toggleBlockDesc: string;
    callout: string;
    calloutDesc: string;
    columnLayout: string;
    columnLayoutDesc: string;
    embed: string;
    embedDesc: string;
    embedUrlPrompt: string;
    mention: string;
    mentionDesc: string;
    mentionNoResults: string;
    blockquote: string;
    blockquoteDesc: string;
    codeBlock: string;
    codeBlockDesc: string;
    table: string;
    tableDesc: string;
    image: string;
    imageDesc: string;
    imageUrlPrompt: string;
    video: string;
    videoDesc: string;
    videoUrlPrompt: string;
    math: string;
    mathDesc: string;
    horizontalRule: string;
    horizontalRuleDesc: string;
    pasteMarkdown: string;
    pasteMarkdownDesc: string;
  };

  aiSettings: {
    title: string;
    provider: string;
    apiKeyPlaceholder: string;
    apiKeyHint: string;
    endpoint: string;
    model: string;
    enableAi: string;
    testConnection: string;
    testing: string;
    testSuccess: string;
    testFailed: string;
    viewDocs: string;
    save: string;
    cancel: string;
    clearConfig: string;
    storageMode: string;
    storageModeHint: string;
    storageModeMemory: string;
    storageModeProxy: string;
    storageModeLocal: string;
    /** 提供商展示名与说明；key 与 `AiProvider` 一一对应 */
    providerName: Record<AiProviderKey, string>;
    providerDesc: Record<AiProviderKey, string>;
    /** 连接测试结果文案；`useAiConfig` 只返回 key，由 UI 层翻译 */
    testUnknownProvider: string;
    testMissingApiKey: string;
    testMissingEndpoint: string;
    testTimeout: string;
    testNotConfigured: string;
  };

  /** `VITE_AI_DEMO_MODE=true` 时代替真实请求的模拟流式输出 */
  aiDemo: {
    continue: string;
    polish: string;
    summarize: string;
    translate: string;
    custom: string;
  };
}

/** 与 `features/ai/config/types.ts` 的 `AiProvider` 保持一致（此处不反向依赖 AI 子包） */
type AiProviderKey = "openai" | "deepseek" | "aliyun" | "ollama" | "custom";

export type TranslationKey = string;
export type TranslationFunction = (key: string, params?: Record<string, any>) => string;
