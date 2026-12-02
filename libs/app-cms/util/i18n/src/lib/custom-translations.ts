import type {
  I18n,
  I18nClient,
  NestedKeysStripped,
  TFunction
} from '@payloadcms/translations';
import { enTranslations } from '@payloadcms/translations/languages/en';
import z from 'zod';

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const customTranslationsSchema = z.object({
  authentication: z.object({
    cannotAssignToWorkspace: z.string(),
    cannotRemoveFromWorkspace: z.string(),
    createSite: z.string(),
    crossTenantDenied: z.string(),
    newHere: z.string(),
    passwordBreached: z.string(),
    passwordTooLong: z.string(),
    passwordTooShort: z.string(),
    tooManyLoginAttempts: z.string()
  }),
  collection: z.object({
    cardWithSuffix: z.string(),
    singleDocMissing: z.string(),
    socialMediaWithSuffix: z.string()
  }),
  customComponents: z.object({
    inputRequired: z.string(),
    newInput: z.string(),
    propRequired: z.string(),
    propsLoadFailed: z.string(),
    propsLoading: z.string(),
    propsNone: z.string(),
    propsPickComponent: z.string(),
    propsUndeclared: z.string()
  }),
  dashboard: z.object({
    badgeDraft: z.string(),
    badgeNew: z.string(),
    badgePublished: z.string(),
    buildSiteBody: z.string(),
    buildSiteCta: z.string(),
    buildSiteTitle: z.string(),
    contentLead: z.string(),
    continueEditing: z.string(),
    emptyActivitySub: z.string(),
    emptyActivityTitle: z.string(),
    emptyCta: z.string(),
    emptyDraftsSub: z.string(),
    emptyDraftsTitle: z.string(),
    gettingStartedDismiss: z.string(),
    gettingStartedSub: z.string(),
    gettingStartedTitle: z.string(),
    heading: z.string(),
    items: z.string(),
    lead: z.string(),
    limitLabel: z.string(),
    newButton: z.string(),
    openToEdit: z.string(),
    pendingSiteMeanwhile: z.string(),
    pendingSiteMeanwhileLabel: z.string(),
    pendingSiteNext: z.string(),
    pendingSiteNextLabel: z.string(),
    pendingSiteNow: z.string(),
    pendingSiteNowLabel: z.string(),
    pendingSiteTitle: z.string(),
    recentActivity: z.string(),
    showInSidebar: z.string(),
    tabAllContent: z.string(),
    tabHome: z.string(),
    tabPlatform: z.string(),
    taskAddPage: z.string(),
    taskAddPageSub: z.string(),
    taskEditMenu: z.string(),
    taskEditMenuSub: z.string(),
    taskInviteTeammate: z.string(),
    taskInviteTeammateSub: z.string(),
    taskReadMessages: z.string(),
    taskReadMessagesSub: z.string(),
    taskReadMessagesSubCount: z.string(),
    taskUploadImage: z.string(),
    taskUploadImageSub: z.string(),
    taskWritePost: z.string(),
    taskWritePostSub: z.string()
  }),
  domains: z.object({
    actionFailed: z.string(),
    active: z.string(),
    apexAddressesPending: z.string(),
    apexNote: z.string(),
    check: z.string(),
    challengeHelp: z.string(),
    checkedAt: z.string(),
    compareResolvers: z.string(),
    copyRecord: z.string(),
    details: z.string(),
    detailsSub: z.string(),
    dnsLede: z.string(),
    hasIssues: z.string(),
    heading: z.string(),
    issuedBy: z.string(),
    issuedHeading: z.string(),
    issuesActiveHeading: z.string(),
    issuesHeading: z.string(),
    mismatchBody: z.string(),
    mismatchForceLogout: z.string(),
    mismatchHeading: z.string(),
    mismatchOpenExpected: z.string(),
    moreInfo: z.string(),
    nameHelp: z.string(),
    nameHelpApex: z.string(),
    neverChecked: z.string(),
    nextStepCreate: z.string(),
    nextStepIssues: z.string(),
    nextStepIssuing: z.string(),
    nextStepNameServers: z.string(),
    nextStepSpreading: z.string(),
    nextStepWaitFly: z.string(),
    notRequested: z.string(),
    optionalHeading: z.string(),
    ownerPlatform: z.string(),
    ownerWorkspace: z.string(),
    ownershipHelp: z.string(),
    paused: z.string(),
    pending: z.string(),
    rateLimited: z.string(),
    remove: z.string(),
    request: z.string(),
    resolversAgree: z.string(),
    resolversDisagree: z.string(),
    resolversHeading: z.string(),
    resolversNameServers: z.string(),
    resolversNegativeCache: z.string(),
    resolversNoAnswer: z.string(),
    resolversUnreachable: z.string(),
    restart: z.string(),
    restartHint: z.string(),
    saveFirst: z.string(),
    subdomainNote: z.string(),
    verdictBlocking: z.string(),
    verdictMatch: z.string(),
    verdictMatchDetail: z.string(),
    verdictMissing: z.string(),
    verdictMissingDetail: z.string(),
    verdictMissingIpv4: z.string(),
    verdictMissingIpv6: z.string(),
    verdictWrong: z.string(),
    verdictWrongDetail: z.string(),
    wildcardAdvice: z.string(),
    wildcardFound: z.string()
  }),
  firstSite: z.object({
    back: z.string(),
    backToDashboard: z.string(),
    create: z.string(),
    creating: z.string(),
    errorBody: z.string(),
    errorTitle: z.string(),
    hasPagesBody: z.string(),
    hasPagesTitle: z.string(),
    heading: z.string(),
    next: z.string(),
    pageAbout: z.string(),
    pageAboutHint: z.string(),
    pageContact: z.string(),
    pageContactHint: z.string(),
    pageHome: z.string(),
    pageHomeHint: z.string(),
    pageNews: z.string(),
    pageNewsHint: z.string(),
    pagePrivacy: z.string(),
    pagePrivacyHint: z.string(),
    pagesTitle: z.string(),
    purposeAssociation: z.string(),
    purposeAssociationHint: z.string(),
    purposeBusiness: z.string(),
    purposeBusinessHint: z.string(),
    purposePortfolio: z.string(),
    purposePortfolioHint: z.string(),
    purposeTitle: z.string(),
    retry: z.string(),
    siteName: z.string(),
    stepOf: z.string(),
    summaryNote: z.string(),
    summaryPages: z.string(),
    summaryPurpose: z.string(),
    summarySite: z.string(),
    summaryTheme: z.string(),
    summaryTitle: z.string(),
    themeTitle: z.string(),
    unavailableBody: z.string(),
    unavailableTitle: z.string()
  }),
  forms: z.object({
    notificationRecipient: z.string(),
    notificationRecipientMissing: z.string(),
    notificationSettingsLink: z.string()
  }),
  formSubmissions: z.object({
    allForms: z.string(),
    deletedForm: z.string(),
    empty: z.string(),
    emptyTitle: z.string(),
    exportCsv: z.string(),
    exportNeedsForm: z.string(),
    filterByForm: z.string(),
    markAllRead: z.string(),
    noValues: z.string(),
    notificationFailed: z.string(),
    notificationFailedDetail: z.string(),
    notificationNoRecipient: z.string(),
    notificationNoRecipientDetail: z.string(),
    orphanedField: z.string(),
    pageOf: z.string(),
    received: z.string(),
    total: z.string(),
    unread: z.string(),
    unreadOnly: z.string()
  }),
  general: z.object({ clearSelectedColor: z.string() }),
  help: z.object({
    drawerDescription: z.string(),
    drawerTitle: z.string(),
    empty: z.string(),
    loadError: z.string(),
    loading: z.string(),
    manageFaq: z.string(),
    openHelp: z.string()
  }),
  inviteCodes: z.object({
    codeCopy: z.string(),
    codeHint: z.string(),
    generate: z.string(),
    regenerate: z.string()
  }),
  media: z.object({
    calloutDescriptions: z.string(),
    calloutTitle: z.string()
  }),
  nav: z.object({
    accountSettings: z.string(),
    collapseSidebar: z.string(),
    colorSchemeAuto: z.string(),
    colorSchemeDark: z.string(),
    colorSchemeLight: z.string(),
    contentLocale: z.string(),
    contentLocaleAria: z.string(),
    dragToReorder: z.string(),
    expandSidebar: z.string(),
    home: z.string(),
    interfaceLanguage: z.string(),
    logOut: z.string(),
    newBlogPost: z.string(),
    newPage: z.string(),
    noMatches: z.string(),
    noStarred: z.string(),
    openSidebar: z.string(),
    platformGroup: z.string(),
    roleEditor: z.string(),
    roleSystemAdmin: z.string(),
    searchPlaceholder: z.string(),
    themeLibrary: z.string(),
    uploadMedia: z.string()
  }),
  onboarding: z.object({
    accountBody: z.string(),
    accountTitle: z.string(),
    back: z.string(),
    dialogDescription: z.string(),
    dialogTitle: z.string(),
    draftsBody: z.string(),
    draftsTitle: z.string(),
    end: z.string(),
    finish: z.string(),
    moreBody: z.string(),
    moreTitle: z.string(),
    navigationBody: z.string(),
    navigationTitle: z.string(),
    next: z.string(),
    pagesBody: z.string(),
    pagesTitle: z.string(),
    readMore: z.string(),
    resume: z.string(),
    searchHelpBody: z.string(),
    searchHelpTitle: z.string(),
    showMe: z.string(),
    siteSettingsBody: z.string(),
    siteSettingsTitle: z.string(),
    skip: z.string(),
    statisticsBody: z.string(),
    statisticsTitle: z.string(),
    stepLabel: z.string(),
    takeTour: z.string()
  }),
  platform: z.object({
    buildTitle: z.string(),
    buildUnstamped: z.string(),
    domainsMetric: z.string(),
    domainsNone: z.string(),
    domainsOpen: z.string(),
    domainsSheetSub: z.string(),
    domainsTitle: z.string(),
    integrationsAllConfigured: z.string(),
    integrationsEmailMissing: z.string(),
    integrationsEmailNotDelivered: z.string(),
    integrationsIncomplete: z.string(),
    integrationsMetric: z.string(),
    integrationsNotProduction: z.string(),
    integrationsOpen: z.string(),
    integrationsSheetSub: z.string(),
    integrationsTitle: z.string(),
    labelEmail: z.string(),
    labelInfisical: z.string(),
    labelSentry: z.string(),
    labelStorage: z.string(),
    mailDeliveryAllDelivered: z.string(),
    mailDeliveryFailures: z.string(),
    mailDeliveryMetric: z.string(),
    mailDeliveryNoSends: z.string(),
    mailDeliveryOpen: z.string(),
    mailDeliverySheetSub: z.string(),
    mailDeliveryTitle: z.string(),
    modeHost: z.string(),
    modeTenant: z.string(),
    notConfigured: z.string(),
    summaryAllActive: z.string(),
    summaryExpiring: z.string(),
    summaryIssues: z.string(),
    summaryNotRequested: z.string(),
    summaryPaused: z.string(),
    summaryPending: z.string()
  }),
  palette: z.object({
    aboutDescription: z.string(),
    aboutTitle: z.string(),
    actionAbout: z.string(),
    actionGettingStarted: z.string(),
    actionHelp: z.string(),
    dialogDescription: z.string(),
    dialogTitle: z.string(),
    groupActions: z.string(),
    groupNavigation: z.string(),
    groupRecent: z.string(),
    groupWorkspaces: z.string(),
    noResults: z.string(),
    openPalette: z.string(),
    placeholder: z.string(),
    searchError: z.string(),
    searching: z.string(),
    untitled: z.string(),
    workspaceAll: z.string()
  }),
  provisioning: z.object({
    checkAgain: z.string(),
    checkFailed: z.string(),
    checking: z.string(),
    detailKeyMismatch: z.string(),
    detailMissingKey: z.string(),
    detailNotDeployed: z.string(),
    detailNotProvisioned: z.string(),
    detailReady: z.string(),
    detailUnreadable: z.string(),
    noDeployment: z.string(),
    open: z.string(),
    optionalKeys: z.string(),
    preview: z.string(),
    production: z.string(),
    sheetSub: z.string(),
    stateKeyMismatch: z.string(),
    stateMissingKey: z.string(),
    stateNotDeployed: z.string(),
    stateNotProvisioned: z.string(),
    stateReady: z.string(),
    stateUnreadable: z.string(),
    title: z.string()
  }),
  relatedContent: z.object({
    categoryDescription: z.string(),
    open: z.string(),
    tab: z.string(),
    tagDescription: z.string(),
    unsaved: z.string(),
    workspaceDescription: z.string()
  }),
  statistics: z.object({
    bounceRate: z.string(),
    countries: z.string(),
    dailyVisitors: z.string(),
    detailNoTrend: z.string(),
    detailTrend: z.string(),
    devices: z.string(),
    empty: z.string(),
    emptyBody: z.string(),
    emptyTitle: z.string(),
    getLogin: z.string(),
    getLoginBody: z.string(),
    listsTitle: z.string(),
    loading: z.string(),
    loginCancel: z.string(),
    loginConfirm: z.string(),
    loginFailed: z.string(),
    loginSent: z.string(),
    metricUnit: z.string(),
    metricUnitOne: z.string(),
    month: z.string(),
    openDashboard: z.string(),
    openLabel: z.string(),
    pages: z.string(),
    pageviews: z.string(),
    perDay: z.string(),
    period: z.string(),
    referrers: z.string(),
    resetLogin: z.string(),
    resetLoginBody: z.string(),
    sheetSub: z.string(),
    title: z.string(),
    unavailable: z.string(),
    unconfiguredSystem: z.string(),
    unreachable: z.string(),
    visitors: z.string(),
    visits: z.string(),
    waking: z.string(),
    week: z.string()
  }),
  themeField: z.object({
    edit: z.string(),
    open: z.string(),
    recipeSummary: z.string()
  }),
  themeLibrary: z.object({
    cardDescription: z.string(),
    couldNotSave: z.string(),
    couldNotSaveStatus: z.string(),
    extra: z.string(),
    extraTitle: z.string(),
    fineTuned: z.string(),
    fineTunedTitle: z.string(),
    forkAction: z.string(),
    forkFailed: z.string(),
    forkLabel: z.string(),
    forkName: z.string(),
    introAfter: z.string(),
    introBefore: z.string(),
    issues: z.string(),
    issuesOne: z.string(),
    issuesTitle: z.string(),
    notPortable: z.string(),
    notPortableNote: z.string(),
    notPortableTitle: z.string(),
    openInStudio: z.string(),
    primaryColour: z.string(),
    primaryColourTitle: z.string(),
    refusal: z.string(),
    title: z.string()
  }),
  themesList: z.object({
    baseTitle: z.string(),
    bodyFontTitle: z.string(),
    brandTitle: z.string(),
    headingFontTitle: z.string(),
    overridesNoneTitle: z.string(),
    overridesTitle: z.string(),
    surfaceTitle: z.string()
  }),
  totpReset: z.object({
    button: z.string(),
    title: z.string(),
    description: z.string(),
    confirm: z.string(),
    done: z.string(),
    failed: z.string()
  }),
  totpTrust: z.object({
    rememberDevice: z.string()
  }),
  totpTrustForget: z.object({
    button: z.string(),
    description: z.string(),
    passwordNote: z.string(),
    confirmMessage: z.string(),
    confirm: z.string(),
    done: z.string(),
    error: z.string()
  }),
  tourSignups: z.object({
    anonymize: z.string(),
    anonymizeConfirm: z.string(),
    allTours: z.string(),
    anonymized: z.string(),
    booked: z.string(),
    cancel: z.string(),
    cancelled: z.string(),
    email: z.string(),
    empty: z.string(),
    emptyUnsaved: z.string(),
    export: z.string(),
    fillSummary: z.string(),
    filterByTour: z.string(),
    full: z.string(),
    moveUp: z.string(),
    name: z.string(),
    notes: z.string(),
    legalDraft: z.string(),
    legalMissing: z.string(),
    legalSettingsLink: z.string(),
    partySize: z.string(),
    privacyPage: z.string(),
    termsPage: z.string(),
    people: z.string(),
    phone: z.string(),
    peopleOne: z.string(),
    promote: z.string(),
    queuePosition: z.string(),
    reorderHint: z.string(),
    restore: z.string(),
    saveFailed: z.string(),
    seatsFreeWithQueue: z.string(),
    signedUp: z.string(),
    starterFailed: z.string(),
    starterLede: z.string(),
    starterPrivacy: z.string(),
    starterTerms: z.string(),
    status: z.string(),
    statusChanged: z.string(),
    termsAccepted: z.string(),
    waiting: z.string(),
    waitingCount: z.string(),
    waitingHeading: z.string(),
    overbooked: z.string()
  }),
  validation: z.object({
    bookingDeadlineAfterDeparture: z.string(),
    bookingNeedsDeparture: z.string(),
    defaultThemeNotSelected: z.string(),
    deploymentCharacters: z.string(),
    deploymentHyphens: z.string(),
    deploymentReserved: z.string(),
    deploymentTooLong: z.string(),
    domainDuplicate: z.string(),
    domainMalformed: z.string(),
    domainNoPathOrPort: z.string(),
    domainNoScheme: z.string(),
    domainNoWildcard: z.string(),
    domainOnePrimary: z.string(),
    domainTaken: z.string(),
    fontRestricted: z.string(),
    formNeedsRecipient: z.string(),
    inviteCodeImmutable: z.string(),
    inviteCodeInvalid: z.string(),
    inviteCodeWholeNumber: z.string(),
    labelNameTaken: z.string(),
    labelNotFound: z.string(),
    labelWrongType: z.string(),
    linkHrefInvalid: z.string(),
    mustBelongToWorkspace: z.string(),
    notSupportedLocale: z.string(),
    phoneNumber: z.string(),
    platformSettingsSingleton: z.string(),
    signupWouldOverbook: z.string(),
    statsShareIdInvalid: z.string(),
    statsTeamIdInvalid: z.string(),
    statsWebsiteIdInvalid: z.string(),
    svgCode: z.string(),
    componentSlugInvalid: z.string(),
    componentSlugRequired: z.string(),
    propNameInvalid: z.string(),
    propNameDuplicate: z.string(),
    propsNotObject: z.string(),
    propsRequiredMissing: z.string(),
    themeNameBuiltIn: z.string(),
    themeNameInvalid: z.string(),
    themeNameReserved: z.string(),
    themesRequired: z.string(),
    tourClosedForSignups: z.string(),
    urlInvalid: z.string()
  })
});

type CustomTranslations = z.infer<typeof customTranslationsSchema>;

export const customTranslations: Record<'en' | 'sv', CustomTranslations> = {
  en: {
    authentication: {
      cannotAssignToWorkspace:
        "You don't have permission to assign users to this workspace.",
      cannotRemoveFromWorkspace:
        "You don't have permission to remove users from this workspace.",
      createSite: 'Create a site',
      crossTenantDenied:
        'Access denied. This workspace is not accessible without proper tenant access.',
      newHere: 'New here?',
      passwordBreached:
        'This password has appeared in a data breach elsewhere. Choose another one.',
      passwordTooLong: 'Use at most {{count}} characters.',
      passwordTooShort: 'Use at least {{count}} characters.',
      tooManyLoginAttempts:
        'Too many sign-in attempts from your network. Try again in a few minutes.'
    },
    collection: {
      cardWithSuffix: 'Card {{suffix}}',
      singleDocMissing:
        'This collection holds a single document, and it has not been created yet.',
      socialMediaWithSuffix: 'Social Media {{suffix}}'
    },
    customComponents: {
      inputRequired: 'required',
      newInput: 'New input',
      propRequired: 'Required',
      propsLoadFailed:
        'The inputs could not be loaded. Edit the values as JSON instead.',
      propsLoading: 'Loading inputs…',
      propsNone: 'This component takes no inputs.',
      propsPickComponent: 'Choose a component to fill in its inputs.',
      propsUndeclared:
        'Kept but not shown, since the component no longer declares them: {{names}}'
    },
    dashboard: {
      badgeDraft: 'Draft',
      badgeNew: 'New',
      badgePublished: 'Published',
      buildSiteBody:
        "Answer a few questions and we'll create a starter site you can edit.",
      buildSiteCta: 'Start the guide',
      buildSiteTitle: "Let's build your site",
      contentLead:
        'Everything on your site, grouped by what it does. Open a card to manage its content, or create something new right away.',
      continueEditing: 'Continue editing',
      emptyActivitySub: 'Content you and your team edit will show up here.',
      emptyActivityTitle: 'No activity yet',
      emptyCta: 'Write a post',
      emptyDraftsSub: 'Drafts you are working on will appear here.',
      emptyDraftsTitle: 'No drafts to resume',
      gettingStartedDismiss: 'Hide this checklist',
      gettingStartedSub:
        'A few steps to get your site going. They tick off by themselves as you go.',
      gettingStartedTitle: 'Getting started',
      heading: 'What would you like to do?',
      items: '{{count}} items',
      lead: "Welcome back, {{name}}. Pick a task and we'll open the right place.",
      limitLabel: 'Number of items to show',
      newButton: 'New',
      openToEdit: 'Open to edit',
      pendingSiteMeanwhile:
        'Go ahead and edit your pages and posts. Your work is saved.',
      pendingSiteMeanwhileLabel: 'In the meantime',
      pendingSiteNext: "Your site goes live once it's ready.",
      pendingSiteNextLabel: 'Next',
      pendingSiteNow: "We're preparing your site's own address and deployment.",
      pendingSiteNowLabel: 'Right now',
      pendingSiteTitle: 'Your site is being set up',
      recentActivity: 'Recent activity',
      showInSidebar: 'Show in sidebar',
      tabAllContent: 'All content',
      tabHome: 'Home',
      tabPlatform: 'Platform',
      taskAddPage: 'Add a page',
      taskAddPageSub: 'Create a new page on the website',
      taskEditMenu: 'Edit the menu',
      taskEditMenuSub: 'Change what appears in navigation',
      taskInviteTeammate: 'Invite a teammate',
      taskInviteTeammateSub: 'Give someone access to the CMS',
      taskReadMessages: 'Read new messages',
      taskReadMessagesSub: 'Check form submissions',
      taskReadMessagesSubCount: '{{count}} unread messages',
      taskUploadImage: 'Upload an image',
      taskUploadImageSub: 'Put photos or files in the library',
      taskWritePost: 'Write a blog post',
      taskWritePostSub: 'Add a new article to the blog'
    },
    domains: {
      actionFailed: 'Fly could not be reached. Try again in a moment.',
      active: 'Active',
      apexAddressesPending:
        'No addresses known yet. Press Check now to fetch them; if none appear, the app has no public address and needs one allocated in Fly.',
      apexNote:
        'This is the domain itself rather than a subdomain, so a CNAME is not allowed — it needs A and AAAA records pointing at the app’s IP addresses.',
      challengeHelp:
        'Lets Fly issue the certificate before the domain points here. Only worth adding then; the records on the card are what make the domain answer.',
      check: 'Check now',
      checkedAt: 'Checked {{when}}',
      compareResolvers: 'Compare resolvers',
      copyRecord: 'Copy the DNS target',
      details: 'Details',
      detailsSub: 'What Fly and the public resolvers say about this domain.',
      dnsLede: 'Create this record where the domain’s DNS is managed:',
      hasIssues: 'has issues',
      heading: 'Certificates',
      issuedBy: 'Issued by',
      issuedHeading: 'Certificates issued for this domain:',
      issuesActiveHeading:
        'The certificate is issued, and Fly’s last check still had this to say about the domain:',
      issuesHeading:
        'Fly’s own diagnosis from its last check — it doesn’t have to match the records suggested below:',
      mismatchBody:
        'You reached the admin on {{origin}}, but this deployment answers as {{expected}} and accepts a session from nowhere else. Signing in here cannot work until its domain settings are put right.',
      mismatchForceLogout: 'Clear the session and sign in again',
      mismatchHeading: 'This is not the address the app answers as',
      mismatchOpenExpected: 'Open the address it answers as',
      moreInfo: 'More about this',
      nameHelp:
        'In full: {{name}}. A registrar that appends the domain itself wants only {{label}}.',
      nameHelpApex:
        'The domain itself, {{name}}. Most registrars write it as @; some want the name left empty.',
      neverChecked: 'never checked',
      nextStepCreate:
        'Create these records where DNS for {{zone}} is served, then press Check now.',
      nextStepIssues: 'Fly reports a problem with this domain. See Details.',
      nextStepIssuing:
        'Fly sees the records and is issuing the certificate. Press Check now in a minute or two.',
      nextStepNameServers:
        'DNS for {{zone}} is served by {{servers}}, which doesn’t answer with these records yet. Create or change them there, then press Check now.',
      nextStepSpreading:
        'The public resolvers don’t agree yet, so the records are still spreading. Give it time, then press Check now.',
      nextStepWaitFly:
        'Public DNS answers as expected; Fly has not confirmed it yet. Press Check now.',
      notRequested: 'No certificate yet',
      optionalHeading: 'Optional records',
      ownerPlatform: 'the platform',
      ownerWorkspace: 'the workspace',
      ownershipHelp:
        'Only needed if the app has no IPv6 address, or if traffic reaches it through a CDN or proxy.',
      paused: 'Paused',
      pending: 'Waiting for DNS',
      rateLimited:
        'Let’s Encrypt has paused new attempts for this domain until {{when}}. Retrying before then only extends the pause.',
      remove: 'Remove certificate',
      resolversAgree:
        'Every resolver agrees. If the domain still will not load for you, the stale answer is on your own side — your router, your ISP or this machine, not the record.',
      resolversDisagree:
        'The resolvers do not agree yet, which is what a record still spreading looks like. Give it time rather than changing anything.',
      resolversHeading: 'What the public resolvers see',
      resolversNameServers: 'DNS for {{zone}} is served by {{servers}}.',
      resolversNegativeCache:
        'This zone tells resolvers to remember a “does not exist” answer for up to {{seconds}} seconds, so a record created recently can stay invisible that long.',
      resolversNoAnswer: 'no record yet',
      resolversUnreachable: 'could not be reached',
      request: 'Request certificate',
      restart: 'Restart app',
      restartHint:
        'A newly validated domain only takes effect after the app restarts.',
      saveFirst: 'Save to request a certificate for this domain.',
      subdomainNote:
        'A subdomain points at the app with this CNAME, or with A and AAAA records at the app’s addresses, which Fly accepts too. A CNAME cannot sit beside other records on the same name.',
      verdictBlocking:
        'Remove what {{name}} has now first: a CNAME cannot sit beside other records. Or point its A and AAAA records at the app’s addresses instead.',
      verdictMatch: 'Answers as expected',
      verdictMatchDetail:
        'Public DNS answers as expected; Fly has not confirmed it yet. Press Check now.',
      verdictMissing: 'Record missing',
      verdictMissingDetail:
        'Public DNS has no {{type}} record for {{name}} yet.',
      verdictMissingIpv4: 'Missing IPv4 record',
      verdictMissingIpv6: 'Missing IPv6 record',
      verdictWrong: 'Points at the wrong server',
      verdictWrongDetail: 'Answers {{actual}}, should be {{expected}}.',
      wildcardAdvice:
        'A * record answers for every subdomain nobody created. It doesn’t affect the names on this card, since an exact record wins, but it sends every other subdomain wherever it points; pointed at the app, they reach it without a certificate. Remove * unless the site needs it.',
      wildcardFound: 'A * record answers {{values}}.'
    },
    firstSite: {
      back: 'Back',
      backToDashboard: 'Back to the dashboard',
      create: 'Create my site',
      creating: 'Creating your site…',
      errorBody:
        'Nothing was lost. Try again, and if it keeps failing, contact support.',
      errorTitle: 'Your site could not be created',
      hasPagesBody:
        'This guide only helps with an empty site. Open the pages from the dashboard to keep editing.',
      hasPagesTitle: 'Your site already has pages',
      heading: "Let's build your site",
      next: 'Next',
      pageAbout: 'About',
      pageAboutHint: 'Tell visitors who you are',
      pageContact: 'Contact',
      pageContactHint: 'A form whose messages go to your email address',
      pageHome: 'Home',
      pageHomeHint: 'Always included',
      pageNews: 'News',
      pageNewsHint: 'A page that lists your posts',
      pagePrivacy: 'Privacy',
      pagePrivacyHint:
        "From the platform's template. Review it before publishing",
      pagesTitle: 'Which pages do you want?',
      purposeAssociation: 'Association or club',
      purposeAssociationHint: 'For members, activities and news',
      purposeBusiness: 'Business',
      purposeBusinessHint:
        'Present what you offer and make it easy to get in touch',
      purposePortfolio: 'Portfolio or personal',
      purposePortfolioHint: 'Show your work or tell your own story',
      purposeTitle: 'What is the site for?',
      retry: 'Try again',
      siteName: 'Site: {{name}}',
      stepOf: 'Step {{step}} of {{total}}',
      summaryNote:
        'Everything is created as a draft you can edit. Nothing is published yet.',
      summaryPages: 'Pages',
      summaryPurpose: 'Purpose',
      summarySite: 'Site',
      summaryTheme: 'Theme',
      summaryTitle: 'Here is what we will create',
      themeTitle: 'Pick a theme',
      unavailableBody:
        'The guide is only available to the administrator of a site that has no pages.',
      unavailableTitle: 'Not available'
    },
    forms: {
      notificationRecipient:
        'An email left without "Email To" will go to: {{recipients}}',
      notificationRecipientMissing:
        'An email left without "Email To" has nowhere to go — this workspace has no generic recipient set. Remove this notification email if none is wanted.',
      notificationSettingsLink: 'Set a generic recipient in Site Settings'
    },
    formSubmissions: {
      allForms: 'All forms',
      deletedForm: 'Deleted form',
      empty: 'Messages sent through your forms will show up here.',
      emptyTitle: 'No messages',
      exportCsv: 'Export CSV',
      exportNeedsForm: 'Pick a form to export its messages',
      filterByForm: 'Filter by form',
      markAllRead: 'Mark page as read',
      noValues: 'This message has no values.',
      notificationFailed: 'Not delivered',
      notificationFailedDetail:
        'The notification email for this message could not be delivered.',
      notificationNoRecipient: 'No recipient',
      notificationNoRecipientDetail:
        "This message's notification email had no recipient to send to — check the form's or workspace's notification settings, or remove the notification email from the form if none is wanted.",
      orphanedField: 'This field is no longer part of the form',
      pageOf: 'Page {{page}} of {{total}}',
      received: 'Received {{when}}',
      total: '{{count}} messages',
      unread: 'Unread',
      unreadOnly: 'Unread only'
    },
    general: {
      clearSelectedColor: 'Clear selected color'
    },
    help: {
      drawerDescription: 'Answers to common questions',
      drawerTitle: 'Help',
      empty: 'No help topics have been added yet.',
      loadError: 'Could not load the help topics. Try again.',
      loading: 'Loading…',
      manageFaq: 'Manage FAQ',
      openHelp: 'Help'
    },
    inviteCodes: {
      codeCopy: 'Copy invite code',
      codeHint:
        'Copy it now. Only its hash is stored, so it cannot be shown again.',
      generate: 'Generate code',
      regenerate: 'Generate another'
    },
    media: {
      calloutDescriptions: `Tags can be used to organize your files and be displayed in the web site file area.
You can assign multiple tags to a file.`,
      calloutTitle: 'Organize files with tags'
    },
    nav: {
      accountSettings: 'Account settings',
      collapseSidebar: 'Collapse sidebar',
      colorSchemeAuto: 'System mode',
      colorSchemeDark: 'Dark mode',
      colorSchemeLight: 'Light mode',
      contentLocale: 'Content',
      contentLocaleAria: 'Content language',
      dragToReorder: 'Drag to reorder',
      expandSidebar: 'Expand sidebar',
      home: 'Home',
      interfaceLanguage: 'Interface language',
      logOut: 'Log out',
      newBlogPost: 'New blog post',
      newPage: 'New page',
      noMatches: 'No matches',
      noStarred: 'Star collections on <0>All content</0> to show them here.',
      openSidebar: 'Open menu',
      platformGroup: 'Platform',
      roleEditor: 'Editor',
      roleSystemAdmin: 'System admin',
      searchPlaceholder: 'Filter menu…',
      themeLibrary: 'Theme library',
      uploadMedia: 'Upload media'
    },
    onboarding: {
      accountBody:
        'Change your password, set up the authenticator app on a new phone, or pick the language of the admin.',
      accountTitle: 'Account & sign-in',
      back: 'Back',
      dialogDescription: 'The five things that get you going',
      dialogTitle: 'Take a tour',
      draftsBody:
        'Your changes are saved as a draft while you write. Visitors see nothing until you press Publish. Every save keeps a version, so you can bring back an earlier one.',
      draftsTitle: 'Drafts & versions',
      end: 'End tour',
      finish: 'Done',
      moreBody: 'Two more things worth knowing.',
      moreTitle: 'More to discover',
      navigationBody:
        'The menu is what visitors use to find their way around your site. A new page shows up there once you add it in Navigation.',
      navigationTitle: 'Menu',
      next: 'Next',
      pagesBody:
        'A page is built from blocks: a heading with a picture, a text, a form. Add blocks, move them up or down, and use Live Preview to see the page on a phone.',
      pagesTitle: 'Pages',
      readMore: 'Read more',
      resume: 'Continue the tour',
      searchHelpBody:
        'Cmd+K / Ctrl+K finds every page, post and setting. Help in the top bar answers common questions, and you can take this tour again from there.',
      searchHelpTitle: 'Search & help',
      showMe: 'Show me',
      siteSettingsBody:
        "Your site's name and icon, the contact details in the footer and how the site looks are all set here.",
      siteSettingsTitle: 'Site settings',
      skip: 'Skip',
      statisticsBody:
        'See how many people visit your site. Open Visitors on the start page to get your own statistics login.',
      statisticsTitle: 'Statistics',
      stepLabel: 'Step {{step}} of {{total}}',
      takeTour: 'Take the tour'
    },
    platform: {
      buildTitle: 'Environment & build',
      buildUnstamped:
        'Running in production without a commit or build time — this build cannot be traced back to a commit.',
      domainsMetric: '{{count}} domains',
      domainsNone: 'No custom domains configured',
      domainsOpen: 'Show every domain',
      domainsSheetSub:
        'Every custom domain across the platform. Open one to check it or change its records.',
      domainsTitle: 'Domains & certificates',
      integrationsAllConfigured: 'Every integration is set up',
      integrationsEmailMissing:
        'No email is configured — messages this app sends go nowhere',
      integrationsEmailNotDelivered:
        'Email is going to a test inbox, not to the people it is addressed to',
      integrationsIncomplete: '{{count}} not set up',
      integrationsMetric: '{{count}} of {{total}} set up',
      integrationsNotProduction:
        'Not production, so a test inbox here is expected',
      integrationsOpen: 'Show every integration',
      integrationsSheetSub:
        'What this deployment resolved at start-up. Values are set outside the CMS.',
      integrationsTitle: 'Integrations',
      labelEmail: 'Email',
      labelInfisical: 'Secrets',
      labelSentry: 'Error tracking',
      labelStorage: 'File storage',
      mailDeliveryAllDelivered: 'All notifications delivered',
      mailDeliveryFailures: '{{count}} failed to send',
      mailDeliveryMetric: '{{count}} notifications this week',
      mailDeliveryNoSends: 'No notifications sent this week',
      mailDeliveryOpen: 'Show every failure',
      mailDeliverySheetSub:
        'Form submissions from the last 7 days whose notification email did not send.',
      mailDeliveryTitle: 'Mail delivery',
      modeHost: 'host',
      modeTenant: 'workspace',
      notConfigured: 'Not set up',
      summaryAllActive: 'All certificates active',
      summaryExpiring: '{{count}} expiring within two weeks',
      summaryIssues: '{{count}} with unresolved issues',
      summaryNotRequested: '{{count}} without a certificate',
      summaryPaused: '{{count}} paused by the certificate authority',
      summaryPending: '{{count}} waiting for DNS'
    },
    palette: {
      aboutDescription: 'Build and deployment details for this app',
      aboutTitle: 'About',
      actionAbout: 'About',
      actionGettingStarted: 'Show getting started',
      actionHelp: 'Open help',
      dialogDescription: 'Search content and run quick actions',
      dialogTitle: 'Command palette',
      groupActions: 'Quick actions',
      groupNavigation: 'Go to',
      groupRecent: 'Recent',
      groupWorkspaces: 'Workspaces',
      noResults: 'No results for "{{query}}"',
      openPalette: 'Search',
      placeholder: 'Search or jump to…',
      searchError: 'Search failed. Try again.',
      searching: 'Searching…',
      untitled: 'Untitled',
      workspaceAll: 'All workspaces'
    },
    provisioning: {
      checkAgain: 'Check again',
      checkFailed: 'Could not read the Infisical setup.',
      checking: 'Reading Infisical…',
      detailKeyMismatch: '{{count}} with a different API key',
      detailMissingKey: '{{count}} without PAYLOAD_API_KEY',
      detailNotDeployed: 'DEPLOY_ENABLED is not true in the app folder',
      detailNotProvisioned: 'Nothing set up in Infisical yet',
      detailReady: '{{count}} ready to deploy',
      detailUnreadable: 'This app cannot read its environment in Infisical',
      noDeployment:
        'Give this workspace a deployment name and save it to see its Infisical setup.',
      open: 'Show every environment',
      optionalKeys: 'Optional settings: {{keys}}',
      preview: 'Preview',
      production: 'Production',
      sheetSub:
        'What Infisical holds for this workspace in the environment this app runs in, and whether DEPLOY_ENABLED deploys it there. Key values are compared on the server and never shown.',
      stateKeyMismatch: 'Different key',
      stateMissingKey: 'Key missing',
      stateNotDeployed: 'Not deployed',
      stateNotProvisioned: 'Not set up',
      stateReady: 'Ready',
      stateUnreadable: 'Cannot read',
      title: 'Infisical setup'
    },
    relatedContent: {
      categoryDescription:
        'Content that uses this category. Each count opens the list filtered on it.',
      open: 'Open list',
      tab: 'Content',
      tagDescription:
        'Content that uses this tag. Each count opens the list filtered on it.',
      unsaved: 'Save the document to see its content.',
      workspaceDescription:
        'Documents that belong to this workspace. Each count opens the list filtered on it.'
    },
    statistics: {
      bounceRate: 'Bounce rate',
      countries: 'Countries',
      dailyVisitors: 'Visitors per day',
      detailNoTrend: 'Last 7 days',
      detailTrend: '{{trend}} on the previous 7 days',
      devices: 'Devices',
      empty: 'Nothing to list yet',
      emptyBody:
        'Figures appear here once the site has had its first visitors.',
      emptyTitle: 'No visitors yet',
      getLogin: 'Get a statistics login',
      getLoginBody:
        'A login to the statistics in Umami is created for you. The username and password are emailed to your address.',
      listsTitle: 'Most visited',
      loading: 'Loading…',
      loginCancel: 'Cancel',
      loginConfirm: 'Email me the login',
      loginFailed: 'The login could not be sent. Try again in a moment.',
      loginSent: 'The login is on its way to your inbox',
      metricUnit: '{{count}} visitors',
      metricUnitOne: '1 visitor',
      month: 'Last 30 days',
      openDashboard: 'Open in Umami',
      openLabel: 'Show visitor statistics',
      pages: 'Top pages',
      pageviews: 'Page views',
      perDay: 'per day',
      period: 'Period',
      referrers: 'Referrers',
      resetLogin: 'Reset my statistics password',
      resetLoginBody:
        'Your password to the statistics in Umami is replaced by a new one, emailed to your address. The old password stops working.',
      sheetSub: 'Visitors to your site, counted without cookies.',
      title: 'Visitors',
      unavailable: 'Not available yet',
      unconfiguredSystem:
        'Visitor statistics are not set up. Add the Umami credentials in Infisical.',
      unreachable: 'Statistics could not be loaded right now',
      visitors: 'Visitors',
      visits: 'Visits',
      waking: 'Statistics are waking up…',
      week: 'Last 7 days'
    },
    themeField: {
      edit: 'Edit in theme studio',
      open: 'Open theme studio',
      recipeSummary: '{{brand}} on {{base}}, {{surface}}'
    },
    themeLibrary: {
      cardDescription: '{{brand}} on {{base}}, {{surface}}',
      couldNotSave: 'Could not save',
      couldNotSaveStatus: 'Could not save ({{status}})',
      extra: '{{count}} extra',
      extraTitle:
        'Colours this theme declares itself, outside the standard token set. A fork keeps them.',
      fineTuned: '{{count}} fine-tuned',
      fineTunedTitle:
        'Tokens set by hand, departing from what the recipe generates',
      forkAction: 'Fork',
      forkFailed: 'The fork was not saved',
      forkLabel: 'Fork {{label}}',
      forkName: '{{label}} fork',
      introAfter:
        'it from inside the studio to get an editable copy of your own. The built-in stays as it is.',
      introBefore:
        'The themes built into the platform. Open one to see the decisions behind it, then',
      issues: '{{count}} issues',
      issuesOne: '1 issue',
      issuesTitle:
        'Contrast pairs below WCAG AA, or aliases leading nowhere. The studio marks which tokens.',
      notPortable: '{{count}} not portable',
      notPortableNote: 'Those tokens fall back to the recipe in a fork.',
      notPortableTitle:
        'Values resolved when the CSS is compiled, or aliases pointing at nothing. A fork cannot carry these.',
      openInStudio: 'Open in studio',
      primaryColour: 'Primary colour {{colour}}',
      primaryColourTitle: 'Primary colour — {{colour}}',
      refusal: 'Platform themes are managed by system administrators.',
      title: 'Theme library'
    },
    themesList: {
      baseTitle: 'Base colour — surfaces, borders, neutral text',
      bodyFontTitle: 'Body typeface',
      brandTitle: 'Brand colour — buttons, focus rings, links',
      headingFontTitle: 'Heading typeface',
      overridesNoneTitle:
        'No hand-edited tokens — this theme is exactly what its recipe generates',
      overridesTitle:
        'Tokens hand-edited in the studio, departing from the recipe',
      surfaceTitle: 'Page surface — whether content sits on its own layer'
    },
    totpReset: {
      button: 'Reset two-factor',
      title: 'Reset two-factor login?',
      description:
        "{{name}}'s authenticator setup is removed and they are signed out everywhere. If two-factor login is required for them, the next sign-in asks them to set it up again.",
      confirm: 'Reset',
      done: 'Two-factor login reset for {{name}}.',
      failed: 'Could not reset two-factor login.'
    },
    totpTrust: {
      rememberDevice: 'Trust this device for 30 days'
    },
    totpTrustForget: {
      button: 'Forget all trusted devices',
      description:
        'Every trusted device asks for the code again, this one included.',
      passwordNote: 'Changing your password also forgets your trusted devices.',
      confirmMessage:
        'Forget all trusted devices? Each one asks for the code at the next request.',
      confirm: 'Forget',
      done: 'All trusted devices are forgotten.',
      error: 'Could not forget the trusted devices.'
    },
    tourSignups: {
      anonymize: 'Clear passenger data',
      anonymizeConfirm:
        'Clear the name, email, phone and notes on every signup for this tour? Party sizes and statuses are kept. This cannot be undone.',
      allTours: 'All tours',
      anonymized: 'Personal data cleared',
      booked: 'Booked',
      cancel: 'Cancel signup',
      cancelled: 'Cancelled',
      email: 'Email',
      empty: 'Nobody has signed up yet.',
      emptyUnsaved: 'Save the tour first — signups arrive once it exists.',
      export: 'Export passenger list',
      fillSummary: '{{booked}} of {{max}} places taken',
      filterByTour: 'Filter by tour',
      full: 'Full',
      legalDraft: 'draft, not published',
      legalMissing: 'not set',
      legalSettingsLink: 'Set up in Site Settings',
      moveUp: 'Move up the queue',
      name: 'Name',
      notes: 'Notes',
      partySize: 'Party size',
      privacyPage: 'Privacy page',
      termsPage: 'Terms page',
      people: '{{count}} people',
      phone: 'Phone',
      peopleOne: '1 person',
      promote: 'Move to booked',
      queuePosition: 'Queue position',
      reorderHint:
        'Drag to set the order you will offer places in. Signup times stay as they were.',
      restore: 'Restore signup',
      saveFailed: 'Could not save the change.',
      seatsFreeWithQueue:
        '{{count}} places are free and {{name}} is first in the waiting list. New signups join the queue, so a place is only filled when you promote someone.',
      signedUp: 'Signed up',
      starterFailed: 'Could not create the page.',
      starterLede:
        'No page yet? Create a draft from our template, then review and publish it — it describes how signups are handled here, but it is not legal advice.',
      starterPrivacy: 'Create a starter privacy page',
      starterTerms: 'Create a starter terms page',
      status: 'Status',
      statusChanged: 'Status changed',
      termsAccepted: 'Terms accepted',
      waiting: 'Waiting list',
      waitingCount: '+{{count}} waiting',
      waitingHeading: 'Waiting list',
      overbooked: 'Overbooked'
    },
    validation: {
      bookingDeadlineAfterDeparture:
        'The booking deadline must be on or before the departure date.',
      bookingNeedsDeparture:
        'A tour can only be booked once it has a departure date. Use "Register interest" while the date is unconfirmed.',
      defaultThemeNotSelected:
        '"{{theme}}" is not one of the selected themes ({{themes}}).',
      deploymentCharacters:
        '"{{name}}" can only use lowercase letters, digits and hyphens.',
      deploymentHyphens:
        '"{{name}}" cannot start or end with a hyphen, or have two in a row.',
      deploymentReserved:
        '"{{name}}" would clash with the names preview deployments are given. Choose a name that does not start with "pr-" and a number.',
      deploymentTooLong:
        '"{{name}}" is too long. Use at most {{max}} characters.',
      domainDuplicate: '"{{hostname}}" is listed more than once.',
      domainMalformed: '"{{hostname}}" is not a valid domain name.',
      domainNoPathOrPort:
        'Enter the domain on its own — no path, port or query string.',
      domainNoScheme: 'Enter the domain on its own, without "https://".',
      domainNoWildcard:
        'Wildcard domains are not supported. Add each subdomain separately.',
      domainOnePrimary:
        'Only one domain per app can be the primary one. "{{app}}" has several.',
      domainTaken: '"{{hostname}}" already belongs to {{owner}}.',
      fontRestricted:
        '{{fonts}} is licensed to the platform and can only be set by a system administrator.',
      formNeedsRecipient:
        'One of the notification emails has no "Email To", and this workspace has no generic recipient set. Add one here, set a generic recipient in Site Settings → Forms, or remove this notification email if none is wanted.',
      inviteCodeImmutable:
        'An invite code cannot be changed. Create a new one instead.',
      inviteCodeInvalid:
        'Enter a valid invite code, such as ABCD-EFGH-JKMN-PQRS.',
      inviteCodeWholeNumber: 'Enter a whole number, 1 or more.',
      labelNameTaken: 'A "{{type}}" label named "{{name}}" already exists.',
      labelNotFound: 'The selected label no longer exists.',
      labelWrongType: 'Expected a "{{expected}}" label but got "{{actual}}".',
      linkHrefInvalid:
        'Enter a path starting with / or an address starting with http:// or https://.',
      mustBelongToWorkspace: 'User must belong to a workspace.',
      notSupportedLocale: `Selected locale "{{locale}}" is not supported by the current tenant.
Supported locales: {{locales}}`,
      phoneNumber: 'Please enter a valid phone number',
      platformSettingsSingleton:
        'Platform settings already exist. Edit the existing document instead of creating another.',
      signupWouldOverbook:
        'Only {{available}} of {{max}} places are left and this signup needs {{people}}. Cancel a booking or raise the maximum first.',
      statsShareIdInvalid:
        'The share link must be letters, digits, "-" and "_", at most 50 characters.',
      statsTeamIdInvalid:
        'The statistics team id must be a UUID, for example 123e4567-e89b-12d3-a456-426614174000.',
      statsWebsiteIdInvalid:
        'The statistics website id must be a UUID, for example 123e4567-e89b-12d3-a456-426614174000.',
      svgCode: 'Enter SVG code, starting with <svg>.',
      componentSlugInvalid:
        'Use lowercase letters, numbers and single dashes, starting with a letter, e.g. "price-table".',
      componentSlugRequired: 'A slug is needed; it is made from the name.',
      propNameInvalid:
        'Start with a lowercase letter and use only letters and numbers, e.g. "buttonLabel".',
      propNameDuplicate: 'Each input needs its own name. Repeated: {{names}}.',
      propsNotObject: 'The inputs must be a JSON object.',
      propsRequiredMissing: 'Fill in the required inputs: {{names}}.',
      themeNameBuiltIn:
        '"{{name}}" is already a built-in theme. Pick another name.',
      themeNameInvalid:
        'Use lowercase letters, numbers and single dashes, e.g. "deep-ocean".',
      themeNameReserved:
        '"{{name}}" is reserved — it would be indistinguishable from the light and dark setting.',
      themesRequired:
        'Select at least one theme, either a built-in one or one of your own.',
      tourClosedForSignups: 'This tour is closed for signups.',
      urlInvalid: 'Please enter a valid URL'
    }
  },
  sv: {
    authentication: {
      cannotAssignToWorkspace:
        'Du har inte behörighet att tilldela användare till den här arbetsytan.',
      cannotRemoveFromWorkspace:
        'Du har inte behörighet att ta bort användare från den här arbetsytan.',
      createSite: 'Skapa en webbplats',
      crossTenantDenied:
        'Åtkomst nekad. Den här arbetsytan är inte tillgänglig utan rätt behörighet.',
      newHere: 'Ny här?',
      passwordBreached:
        'Lösenordet finns med i en dataläcka någon annanstans. Välj ett annat lösenord.',
      passwordTooLong: 'Använd högst {{count}} tecken.',
      passwordTooShort: 'Använd minst {{count}} tecken.',
      tooManyLoginAttempts:
        'För många inloggningsförsök från ditt nätverk. Försök igen om några minuter.'
    },
    collection: {
      cardWithSuffix: 'Kort {{suffix}}',
      singleDocMissing:
        'Den här samlingen har ett enda dokument, och det har inte skapats än.',
      socialMediaWithSuffix: 'Sociala Medier {{suffix}}'
    },
    customComponents: {
      inputRequired: 'obligatorisk',
      newInput: 'Ny indata',
      propRequired: 'Obligatorisk',
      propsLoadFailed:
        'Indata kunde inte läsas in. Redigera värdena som JSON i stället.',
      propsLoading: 'Läser in indata…',
      propsNone: 'Den här komponenten har ingen indata.',
      propsPickComponent: 'Välj en komponent för att fylla i dess indata.',
      propsUndeclared:
        'Sparade men visas inte, eftersom komponenten inte längre deklarerar dem: {{names}}'
    },
    dashboard: {
      badgeDraft: 'Utkast',
      badgeNew: 'Ny',
      badgePublished: 'Publicerad',
      buildSiteBody:
        'Svara på några frågor så skapar vi en webbplats att utgå från som du kan redigera.',
      buildSiteCta: 'Starta guiden',
      buildSiteTitle: 'Låt oss bygga din webbplats',
      contentLead:
        'Allt på din webbplats, grupperat efter funktion. Öppna ett kort för att hantera innehållet, eller skapa något nytt direkt.',
      continueEditing: 'Fortsätt redigera',
      emptyActivitySub: 'Innehåll som du och ditt team redigerar visas här.',
      emptyActivityTitle: 'Ingen aktivitet ännu',
      emptyCta: 'Skriv ett inlägg',
      emptyDraftsSub: 'Utkast som du arbetar med visas här.',
      emptyDraftsTitle: 'Inga utkast att fortsätta med',
      gettingStartedDismiss: 'Dölj den här checklistan',
      gettingStartedSub:
        'Några steg för att komma igång med din webbplats. De bockas av automatiskt medan du arbetar.',
      gettingStartedTitle: 'Kom igång',
      heading: 'Vad vill du göra?',
      items: '{{count}} objekt',
      lead: 'Välkommen tillbaka, {{name}}. Välj en uppgift så öppnar vi rätt ställe.',
      limitLabel: 'Antal poster som visas',
      newButton: 'Ny',
      openToEdit: 'Öppna för att redigera',
      pendingSiteMeanwhile:
        'Fortsätt gärna redigera dina sidor och inlägg. Allt du gör sparas.',
      pendingSiteMeanwhileLabel: 'Under tiden',
      pendingSiteNext: 'Din webbplats går live så snart den är klar.',
      pendingSiteNextLabel: 'Sedan',
      pendingSiteNow:
        'Vi förbereder din webbplats egen adress och driftsättning.',
      pendingSiteNowLabel: 'Just nu',
      pendingSiteTitle: 'Din webbplats görs i ordning',
      recentActivity: 'Senaste aktivitet',
      showInSidebar: 'Visa i sidomenyn',
      tabAllContent: 'Allt innehåll',
      tabHome: 'Hem',
      tabPlatform: 'Plattform',
      taskAddPage: 'Lägg till en sida',
      taskAddPageSub: 'Skapa en ny sida på webbplatsen',
      taskEditMenu: 'Redigera menyn',
      taskEditMenuSub: 'Ändra vad som visas i navigeringen',
      taskInviteTeammate: 'Bjud in en kollega',
      taskInviteTeammateSub: 'Ge någon åtkomst till CMS:et',
      taskReadMessages: 'Läs nya meddelanden',
      taskReadMessagesSub: 'Kontrollera formulärsvar',
      taskReadMessagesSubCount: '{{count}} olästa meddelanden',
      taskUploadImage: 'Ladda upp en bild',
      taskUploadImageSub: 'Lägg bilder eller filer i biblioteket',
      taskWritePost: 'Skriv ett blogginlägg',
      taskWritePostSub: 'Lägg till en ny artikel på bloggen'
    },
    domains: {
      actionFailed: 'Fly gick inte att nå. Försök igen om en stund.',
      active: 'Aktivt',
      apexAddressesPending:
        'Inga adresser är kända ännu. Tryck på Kontrollera nu för att hämta dem. Om inga adresser visas har appen ingen publik adress, och en adress behöver tilldelas i Fly.',
      apexNote:
        'Det här är själva domänen och inte en underdomän, så CNAME är inte tillåtet — den behöver A- och AAAA-poster som pekar på appens IP-adresser.',
      challengeHelp:
        'Låter Fly utfärda certifikatet innan domänen pekar hit. Bara värd att lägga till då; posterna på kortet är det som får domänen att svara.',
      check: 'Kontrollera nu',
      checkedAt: 'Kontrollerad {{when}}',
      compareResolvers: 'Jämför DNS-servrar',
      copyRecord: 'Kopiera DNS-målet',
      details: 'Detaljer',
      detailsSub: 'Vad Fly och de publika DNS-servrarna säger om domänen.',
      dnsLede: 'Skapa den här posten där domänens DNS hanteras:',
      hasIssues: 'har problem',
      heading: 'Certifikat',
      issuedBy: 'Utfärdat av',
      issuedHeading: 'Certifikat utfärdade för den här domänen:',
      issuesActiveHeading:
        'Certifikatet är utfärdat, men Flys senaste kontroll hade ändå det här att säga om domänen:',
      issuesHeading:
        'Flys egen diagnos från senaste kontrollen — den behöver inte stämma överens med posterna som föreslås nedan:',
      mismatchBody:
        'Du nådde adminet på {{origin}}, men den här driftsättningen svarar som {{expected}} och accepterar ingen session från någon annan adress. Att logga in här fungerar inte förrän domäninställningarna är rättade.',
      mismatchForceLogout: 'Rensa sessionen och logga in igen',
      mismatchHeading: 'Det här är inte adressen appen svarar som',
      mismatchOpenExpected: 'Öppna adressen den svarar som',
      moreInfo: 'Mer om det här',
      nameHelp:
        'Fullständigt: {{name}}. En registrar som lägger till domänen själv vill bara ha {{label}}.',
      nameHelpApex:
        'Själva domänen, {{name}}. De flesta registrarer skriver den som @; vissa vill att namnet lämnas tomt.',
      neverChecked: 'aldrig kontrollerad',
      nextStepCreate:
        'Skapa posterna där DNS för {{zone}} hanteras, och tryck sedan på Kontrollera nu.',
      nextStepIssues: 'Fly rapporterar ett problem med domänen. Se Detaljer.',
      nextStepIssuing:
        'Fly ser posterna och utfärdar certifikatet. Tryck på Kontrollera nu om en minut eller två.',
      nextStepNameServers:
        'DNS för {{zone}} hanteras av {{servers}}, som inte svarar med de här posterna ännu. Skapa eller ändra dem där, och tryck sedan på Kontrollera nu.',
      nextStepSpreading:
        'De publika resolvrarna är inte överens ännu, så posterna sprids fortfarande. Ge det tid, och tryck sedan på Kontrollera nu.',
      nextStepWaitFly:
        'Publik DNS svarar som väntat, men Fly har inte bekräftat det ännu. Tryck på Kontrollera nu.',
      notRequested: 'Inget certifikat ännu',
      optionalHeading: 'Valfria poster',
      ownerPlatform: 'plattformen',
      ownerWorkspace: 'arbetsytan',
      ownershipHelp:
        'Behövs bara om appen saknar IPv6-adress, eller om trafiken når den via ett CDN eller en proxy.',
      paused: 'Pausat',
      pending: 'Väntar på DNS',
      rateLimited:
        'Let’s Encrypt har pausat nya försök för domänen till {{when}}. Att försöka igen dessförinnan förlänger bara pausen.',
      remove: 'Ta bort certifikat',
      resolversAgree:
        'Alla DNS-servrar är överens. Om domänen ändå inte laddas för dig sitter det gamla svaret på din egen sida — din router, din operatör eller den här datorn, inte posten.',
      resolversDisagree:
        'DNS-servrarna är inte överens ännu, vilket är precis hur en post som fortfarande sprids ser ut. Vänta hellre än att ändra något.',
      resolversHeading: 'Vad de publika DNS-servrarna ser',
      resolversNameServers: 'DNS för {{zone}} hanteras av {{servers}}.',
      resolversNegativeCache:
        'Zonen ber DNS-servrar minnas ett ”finns inte”-svar i upp till {{seconds}} sekunder, så en nyss skapad post kan vara osynlig så länge.',
      resolversNoAnswer: 'ingen post ännu',
      resolversUnreachable: 'gick inte att nå',
      request: 'Begär certifikat',
      restart: 'Starta om app',
      restartHint:
        'En nyligen validerad domän börjar gälla först efter att appen har startats om.',
      saveFirst: 'Spara för att begära ett certifikat för domänen.',
      subdomainNote:
        'En underdomän pekar på appen med den här CNAME-posten, eller med A- och AAAA-poster mot appens adresser, vilket Fly också godtar. En CNAME kan inte ligga bredvid andra poster på samma namn.',
      verdictBlocking:
        'Ta först bort det {{name}} har nu: en CNAME kan inte ligga bredvid andra poster. Eller peka dess A- och AAAA-poster mot appens adresser i stället.',
      verdictMatch: 'Svarar som väntat',
      verdictMatchDetail:
        'Publik DNS svarar som väntat, men Fly har inte bekräftat det ännu. Tryck på Kontrollera nu.',
      verdictMissing: 'Posten saknas',
      verdictMissingDetail:
        'Publik DNS har ingen {{type}}-post för {{name}} ännu.',
      verdictMissingIpv4: 'IPv4-post saknas',
      verdictMissingIpv6: 'IPv6-post saknas',
      verdictWrong: 'Pekar på fel server',
      verdictWrongDetail: 'Svarar {{actual}}, borde vara {{expected}}.',
      wildcardAdvice:
        'En *-post svarar för varje underdomän som ingen har skapat. Den påverkar inte namnen på kortet, eftersom en exakt post vinner, men den skickar alla andra underdomäner dit den pekar; pekar den på appen når de den utan certifikat. Ta bort * om inte webbplatsen behöver den.',
      wildcardFound: 'En *-post svarar {{values}}.'
    },
    firstSite: {
      back: 'Tillbaka',
      backToDashboard: 'Tillbaka till startsidan',
      create: 'Skapa min webbplats',
      creating: 'Skapar din webbplats…',
      errorBody:
        'Inget gick förlorat. Försök igen, och kontakta supporten om det fortsätter att misslyckas.',
      errorTitle: 'Din webbplats kunde inte skapas',
      hasPagesBody:
        'Den här guiden hjälper bara till med en tom webbplats. Öppna sidorna från startsidan för att fortsätta redigera.',
      hasPagesTitle: 'Din webbplats har redan sidor',
      heading: 'Låt oss bygga din webbplats',
      next: 'Nästa',
      pageAbout: 'Om oss',
      pageAboutHint: 'Berätta för besökarna vem du är',
      pageContact: 'Kontakt',
      pageContactHint:
        'Ett formulär vars meddelanden går till din e-postadress',
      pageHome: 'Startsida',
      pageHomeHint: 'Ingår alltid',
      pageNews: 'Nyheter',
      pageNewsHint: 'En sida som listar dina inlägg',
      pagePrivacy: 'Integritet',
      pagePrivacyHint:
        'Från plattformens mall. Gå igenom texten innan du publicerar',
      pagesTitle: 'Vilka sidor vill du ha?',
      purposeAssociation: 'Förening eller klubb',
      purposeAssociationHint: 'För medlemmar, aktiviteter och nyheter',
      purposeBusiness: 'Företag',
      purposeBusinessHint:
        'Presentera vad du erbjuder och gör det enkelt att ta kontakt',
      purposePortfolio: 'Portfolio eller personlig',
      purposePortfolioHint:
        'Visa upp ditt arbete eller berätta din egen historia',
      purposeTitle: 'Vad ska webbplatsen användas till?',
      retry: 'Försök igen',
      siteName: 'Webbplats: {{name}}',
      stepOf: 'Steg {{step}} av {{total}}',
      summaryNote:
        'Allt skapas som utkast som du kan redigera. Ingenting är publicerat ännu.',
      summaryPages: 'Sidor',
      summaryPurpose: 'Syfte',
      summarySite: 'Webbplats',
      summaryTheme: 'Tema',
      summaryTitle: 'Det här skapar vi',
      themeTitle: 'Välj ett tema',
      unavailableBody:
        'Guiden är bara tillgänglig för administratören av en webbplats som inte har några sidor.',
      unavailableTitle: 'Inte tillgänglig'
    },
    forms: {
      notificationRecipient:
        'Ett mejl utan "E-post till" går till: {{recipients}}',
      notificationRecipientMissing:
        'Ett mejl utan "E-post till" har ingenstans att ta vägen — arbetsytan saknar en allmän mottagare. Ta bort notismejlet om inget behövs.',
      notificationSettingsLink:
        'Ange en allmän mottagare i Webbplatsinställningar'
    },
    formSubmissions: {
      allForms: 'Alla formulär',
      deletedForm: 'Borttaget formulär',
      empty: 'Meddelanden som skickas via dina formulär visas här.',
      emptyTitle: 'Inga meddelanden',
      exportCsv: 'Exportera CSV',
      exportNeedsForm: 'Välj ett formulär för att exportera dess meddelanden',
      filterByForm: 'Filtrera på formulär',
      markAllRead: 'Markera sidan som läst',
      noValues: 'Det här meddelandet innehåller inga värden.',
      notificationFailed: 'Ej levererat',
      notificationFailedDetail:
        'Meddelandets e-postavisering kunde inte levereras.',
      notificationNoRecipient: 'Ingen mottagare',
      notificationNoRecipientDetail:
        'Meddelandets e-postavisering saknade en mottagare att skickas till — kontrollera formulärets eller arbetsytans aviseringsinställningar, eller ta bort notismejlet från formuläret om inget behövs.',
      orphanedField: 'Fältet ingår inte längre i formuläret',
      pageOf: 'Sida {{page}} av {{total}}',
      received: 'Mottaget {{when}}',
      total: '{{count}} meddelanden',
      unread: 'Oläst',
      unreadOnly: 'Endast olästa'
    },
    general: {
      clearSelectedColor: 'Ta bort vald färg'
    },
    help: {
      drawerDescription: 'Svar på vanliga frågor',
      drawerTitle: 'Hjälp',
      empty: 'Inga hjälpavsnitt har lagts till ännu.',
      loadError: 'Kunde inte ladda hjälpavsnitten. Försök igen.',
      loading: 'Laddar…',
      manageFaq: 'Hantera vanliga frågor',
      openHelp: 'Hjälp'
    },
    inviteCodes: {
      codeCopy: 'Kopiera inbjudningskod',
      codeHint:
        'Kopiera den nu. Bara dess hash sparas, så den kan inte visas igen.',
      generate: 'Skapa kod',
      regenerate: 'Skapa en annan'
    },
    media: {
      calloutDescriptions: `Använd etiketter för att organisera dina filer och då kunna visa dem på webbplatsens filyta.
Du kan tilldela flera etiketter till en fil.`,
      calloutTitle: 'Organisera filer med etiketter'
    },
    nav: {
      accountSettings: 'Kontoinställningar',
      collapseSidebar: 'Fäll ihop sidofältet',
      colorSchemeAuto: 'Systemläge',
      colorSchemeDark: 'Mörkt läge',
      colorSchemeLight: 'Ljust läge',
      contentLocale: 'Innehåll',
      contentLocaleAria: 'Innehållsspråk',
      dragToReorder: 'Dra för att ändra ordning',
      expandSidebar: 'Expandera sidofältet',
      home: 'Hem',
      interfaceLanguage: 'Gränssnittsspråk',
      logOut: 'Logga ut',
      newBlogPost: 'Nytt blogginlägg',
      newPage: 'Ny sida',
      noMatches: 'Inga träffar',
      noStarred:
        'Stjärnmärk samlingar under <0>Allt innehåll</0> för att visa dem här.',
      openSidebar: 'Öppna menyn',
      platformGroup: 'Plattform',
      roleEditor: 'Redaktör',
      roleSystemAdmin: 'Systemadministratör',
      searchPlaceholder: 'Filtrera menyn…',
      themeLibrary: 'Temabibliotek',
      uploadMedia: 'Ladda upp media'
    },
    onboarding: {
      accountBody:
        'Byt lösenord, ställ in autentiseringsappen på en ny mobil eller välj vilket språk administrationen visas på.',
      accountTitle: 'Konto & inloggning',
      back: 'Tillbaka',
      dialogDescription: 'Fem saker som hjälper dig att komma igång',
      dialogTitle: 'Ta en rundtur',
      draftsBody:
        'Dina ändringar sparas som utkast medan du skriver. Besökarna ser ingenting förrän du trycker på Publicera. Varje gång du sparar behålls en version, så du kan ta tillbaka en tidigare.',
      draftsTitle: 'Utkast & versioner',
      end: 'Avsluta rundturen',
      finish: 'Klar',
      moreBody: 'Två saker till som är bra att känna till.',
      moreTitle: 'Mer att upptäcka',
      navigationBody:
        'Menyn är det besökarna använder för att hitta på din webbplats. En ny sida syns där när du har lagt till den i Navigation.',
      navigationTitle: 'Menyn',
      next: 'Nästa',
      pagesBody:
        'En sida byggs av block: en rubrik med bild, en text, ett formulär. Lägg till block, flytta dem upp eller ner, och se hur sidan ser ut på en mobil med Förhandsgranskning.',
      pagesTitle: 'Sidor',
      readMore: 'Läs mer',
      resume: 'Fortsätt rundturen',
      searchHelpBody:
        'Cmd+K / Ctrl+K hittar alla sidor, inlägg och inställningar. Hjälp i verktygsfältet svarar på vanliga frågor, och där kan du ta rundturen igen.',
      searchHelpTitle: 'Sök & hjälp',
      showMe: 'Visa mig',
      siteSettingsBody:
        'Här ställer du in webbplatsens namn och ikon, kontaktuppgifterna i sidfoten och hur webbplatsen ser ut.',
      siteSettingsTitle: 'Webbplatsinställningar',
      skip: 'Hoppa över',
      statisticsBody:
        'Se hur många som besöker din webbplats. Öppna Besökare på startsidan för att skaffa en egen inloggning till statistiken.',
      statisticsTitle: 'Statistik',
      stepLabel: 'Steg {{step}} av {{total}}',
      takeTour: 'Ta rundturen'
    },
    platform: {
      buildTitle: 'Miljö & bygge',
      buildUnstamped:
        'Kör i produktion utan commit eller byggtid — bygget går inte att spåra till en commit.',
      domainsMetric: '{{count}} domäner',
      domainsNone: 'Inga egna domäner konfigurerade',
      domainsOpen: 'Visa alla domäner',
      domainsSheetSub:
        'Alla egna domäner på plattformen. Öppna en för att kontrollera den eller ändra dess poster.',
      domainsTitle: 'Domäner & certifikat',
      integrationsAllConfigured: 'Alla integrationer är uppsatta',
      integrationsEmailMissing:
        'Ingen e-post är konfigurerad — meddelanden appen skickar går ingenstans',
      integrationsEmailNotDelivered:
        'E-posten går till en testinkorg, inte till mottagarna',
      integrationsIncomplete: '{{count}} är inte uppsatta',
      integrationsMetric: '{{count}} av {{total}} uppsatta',
      integrationsNotProduction:
        'Inte produktion, så en testinkorg är väntat här',
      integrationsOpen: 'Visa alla integrationer',
      integrationsSheetSub:
        'Vad den här driftsättningen läste in vid start. Värdena sätts utanför CMS:et.',
      integrationsTitle: 'Integrationer',
      labelEmail: 'E-post',
      labelInfisical: 'Hemligheter',
      labelSentry: 'Felrapportering',
      labelStorage: 'Fillagring',
      mailDeliveryAllDelivered: 'Alla aviseringar levererade',
      mailDeliveryFailures: '{{count}} kunde inte skickas',
      mailDeliveryMetric: '{{count}} aviseringar denna vecka',
      mailDeliveryNoSends: 'Inga aviseringar skickade denna vecka',
      mailDeliveryOpen: 'Visa alla fel',
      mailDeliverySheetSub:
        'Formulärsvar från de senaste 7 dagarna vars e-postavisering inte skickades.',
      mailDeliveryTitle: 'E-postleverans',
      modeHost: 'värd',
      modeTenant: 'arbetsyta',
      notConfigured: 'Inte uppsatt',
      summaryAllActive: 'Alla certifikat är aktiva',
      summaryExpiring: '{{count}} går ut inom två veckor',
      summaryIssues: '{{count}} med olösta problem',
      summaryNotRequested: '{{count}} utan certifikat',
      summaryPaused: '{{count}} pausade av certifikatutfärdaren',
      summaryPending: '{{count}} väntar på DNS'
    },
    palette: {
      aboutDescription: 'Bygg- och distributionsdetaljer för appen',
      aboutTitle: 'Om',
      actionAbout: 'Om',
      actionGettingStarted: 'Visa kom igång',
      actionHelp: 'Öppna hjälpen',
      dialogDescription: 'Sök innehåll och kör snabbåtgärder',
      dialogTitle: 'Kommandopalett',
      groupActions: 'Snabbåtgärder',
      groupNavigation: 'Gå till',
      groupRecent: 'Senaste',
      groupWorkspaces: 'Arbetsytor',
      noResults: 'Inga träffar för "{{query}}"',
      openPalette: 'Sök',
      placeholder: 'Sök eller hoppa till…',
      searchError: 'Sökningen misslyckades. Försök igen.',
      searching: 'Söker…',
      untitled: 'Namnlös',
      workspaceAll: 'Alla arbetsytor'
    },
    provisioning: {
      checkAgain: 'Kontrollera igen',
      checkFailed: 'Det gick inte att läsa konfigurationen i Infisical.',
      checking: 'Läser från Infisical…',
      detailKeyMismatch: '{{count}} med en annan API-nyckel',
      detailMissingKey: '{{count}} utan PAYLOAD_API_KEY',
      detailNotDeployed: 'DEPLOY_ENABLED är inte true i appens mapp',
      detailNotProvisioned: 'Inget är konfigurerat i Infisical än',
      detailReady: '{{count}} redo att driftsättas',
      detailUnreadable: 'Den här appen kan inte läsa sin miljö i Infisical',
      noDeployment:
        'Ge arbetsytan ett namn för driftsättning och spara den för att se konfigurationen i Infisical.',
      open: 'Visa alla miljöer',
      optionalKeys: 'Valfria inställningar: {{keys}}',
      preview: 'Förhandsversion',
      production: 'Produktion',
      sheetSub:
        'Det som finns i Infisical för arbetsytan i den miljö som den här appen körs i, och om DEPLOY_ENABLED driftsätter den där. Nyckelvärdena jämförs på servern och visas aldrig.',
      stateKeyMismatch: 'Annan nyckel',
      stateMissingKey: 'Nyckel saknas',
      stateNotDeployed: 'Driftsätts inte',
      stateNotProvisioned: 'Inte konfigurerad',
      stateReady: 'Redo',
      stateUnreadable: 'Kan inte läsas',
      title: 'Konfiguration i Infisical'
    },
    relatedContent: {
      categoryDescription:
        'Innehåll som använder den här kategorin. Varje antal öppnar listan filtrerad på den.',
      open: 'Öppna listan',
      tab: 'Innehåll',
      tagDescription:
        'Innehåll som använder den här etiketten. Varje antal öppnar listan filtrerad på den.',
      unsaved: 'Spara dokumentet för att se dess innehåll.',
      workspaceDescription:
        'Dokument som hör till den här arbetsytan. Varje antal öppnar listan filtrerad på den.'
    },
    statistics: {
      bounceRate: 'Avvisningsfrekvens',
      countries: 'Länder',
      dailyVisitors: 'Besökare per dag',
      detailNoTrend: 'Senaste 7 dagarna',
      detailTrend: '{{trend}} jämfört med de 7 dagarna före',
      devices: 'Enheter',
      empty: 'Inget att lista ännu',
      emptyBody:
        'Siffror visas här när webbplatsen har fått sina första besökare.',
      emptyTitle: 'Inga besökare ännu',
      getLogin: 'Skaffa en inloggning till statistiken',
      getLoginBody:
        'En inloggning till statistiken i Umami skapas åt dig. Användarnamn och lösenord mejlas till din e-postadress.',
      listsTitle: 'Mest besökt',
      loading: 'Laddar…',
      loginCancel: 'Avbryt',
      loginConfirm: 'Mejla inloggningen till mig',
      loginFailed: 'Inloggningen kunde inte skickas. Försök igen om en stund.',
      loginSent: 'Inloggningen är på väg till din inkorg.',
      metricUnit: '{{count}} besökare',
      metricUnitOne: '1 besökare',
      month: 'Senaste 30 dagarna',
      openDashboard: 'Öppna i Umami',
      openLabel: 'Visa besöksstatistik',
      pages: 'Mest besökta sidor',
      pageviews: 'Sidvisningar',
      perDay: 'per dag',
      period: 'Period',
      referrers: 'Hänvisningar',
      resetLogin: 'Återställ mitt lösenord till statistiken',
      resetLoginBody:
        'Ditt lösenord till statistiken i Umami ersätts av ett nytt, som mejlas till din e-postadress. Det gamla lösenordet slutar fungera.',
      sheetSub: 'Besökare på er webbplats, räknade utan cookies.',
      title: 'Besökare',
      unavailable: 'Inte tillgänglig ännu',
      unconfiguredSystem:
        'Besöksstatistiken är inte konfigurerad. Lägg till Umami-uppgifterna i Infisical.',
      unreachable: 'Statistiken kunde inte hämtas just nu',
      visitors: 'Besökare',
      visits: 'Besök',
      waking: 'Statistiktjänsten startar…',
      week: 'Senaste 7 dagarna'
    },
    themeField: {
      edit: 'Redigera i temastudion',
      open: 'Öppna temastudion',
      recipeSummary: '{{brand}} på {{base}}, {{surface}}'
    },
    themeLibrary: {
      cardDescription: '{{brand}} på {{base}}, {{surface}}',
      couldNotSave: 'Kunde inte spara',
      couldNotSaveStatus: 'Kunde inte spara ({{status}})',
      extra: '{{count}} extra',
      extraTitle:
        'Färger som temat deklarerar själv, utanför standarduppsättningen av tokens. En kopia behåller dem.',
      fineTuned: '{{count}} finjusterade',
      fineTunedTitle:
        'Tokens som satts för hand och avviker från vad receptet genererar',
      forkAction: 'Kopiera',
      forkFailed: 'Kopian sparades inte',
      forkLabel: 'Kopiera {{label}}',
      forkName: '{{label}} (kopia)',
      introAfter:
        'det inifrån studion för att få en egen kopia att redigera. Det inbyggda temat förblir som det är.',
      introBefore:
        'Temana som är inbyggda i plattformen. Öppna ett för att se besluten bakom det, och',
      issues: '{{count}} problem',
      issuesOne: '1 problem',
      issuesTitle:
        'Kontrastpar under WCAG AA, eller alias som inte leder någonstans. Studion markerar vilka tokens.',
      notPortable: '{{count}} inte portabla',
      notPortableNote: 'I en kopia faller de tokens tillbaka på receptet.',
      notPortableTitle:
        'Värden som räknas fram när CSS:en kompileras, eller alias som pekar på ingenting. En kopia kan inte ta med dem.',
      openInStudio: 'Öppna i studion',
      primaryColour: 'Primärfärg {{colour}}',
      primaryColourTitle: 'Primärfärg — {{colour}}',
      refusal: 'Plattformens teman hanteras av systemadministratörer.',
      title: 'Temabibliotek'
    },
    themesList: {
      baseTitle: 'Basfärg — ytor, kanter, neutral text',
      bodyFontTitle: 'Typsnitt för brödtext',
      brandTitle: 'Varumärkesfärg — knappar, fokusringar, länkar',
      headingFontTitle: 'Typsnitt för rubriker',
      overridesNoneTitle:
        'Inga handredigerade tokens — temat är exakt vad receptet genererar',
      overridesTitle:
        'Tokens som redigerats för hand i studion och avviker från receptet',
      surfaceTitle: 'Sidyta — om innehållet ligger på ett eget lager'
    },
    totpReset: {
      button: 'Återställ tvåstegsinloggning',
      title: 'Återställ tvåstegsinloggning?',
      description:
        'Kopplingen till autentiseringsappen tas bort för {{name}}, som också loggas ut överallt. Om tvåstegsinloggning krävs får {{name}} ställa in den på nytt vid nästa inloggning.',
      confirm: 'Återställ',
      done: 'Tvåstegsinloggningen är återställd för {{name}}.',
      failed: 'Det gick inte att återställa tvåstegsinloggningen.'
    },
    totpTrust: {
      rememberDevice: 'Lita på den här enheten i 30 dagar'
    },
    totpTrustForget: {
      button: 'Glöm alla betrodda enheter',
      description:
        'Alla betrodda enheter frågar efter koden igen, även den här.',
      passwordNote: 'Byter du lösenord glöms också dina betrodda enheter.',
      confirmMessage:
        'Glömma alla betrodda enheter? Var och en frågar efter koden vid nästa begäran.',
      confirm: 'Glöm',
      done: 'Alla betrodda enheter är glömda.',
      error: 'Det gick inte att glömma de betrodda enheterna.'
    },
    tourSignups: {
      anonymize: 'Rensa passageraruppgifter',
      anonymizeConfirm:
        'Vill du rensa namn, e-post, telefon och anteckningar på alla anmälningar för den här resan? Antal personer och status behålls. Detta går inte att ångra.',
      allTours: 'Alla resor',
      anonymized: 'Personuppgifter rensade',
      booked: 'Bokad',
      cancel: 'Avboka',
      cancelled: 'Avbokad',
      email: 'E-post',
      empty: 'Ingen har anmält sig ännu.',
      emptyUnsaved: 'Spara resan först — anmälningar kommer när den finns.',
      export: 'Exportera passagerarlista',
      fillSummary: '{{booked}} av {{max}} platser tagna',
      filterByTour: 'Filtrera på resa',
      full: 'Fullbokad',
      legalDraft: 'utkast, ej publicerad',
      legalMissing: 'inte vald',
      legalSettingsLink: 'Ställ in i Webbplatsinställningar',
      moveUp: 'Flytta upp på väntelistan',
      name: 'Namn',
      notes: 'Anteckningar',
      partySize: 'Antal personer',
      privacyPage: 'Integritetssida',
      termsPage: 'Villkorssida',
      people: '{{count}} personer',
      phone: 'Telefon',
      peopleOne: '1 person',
      promote: 'Gör till bokad',
      queuePosition: 'Plats på väntelistan',
      reorderHint:
        'Dra för att ställa in i vilken ordning du erbjuder platser. Anmälningstiderna påverkas inte.',
      restore: 'Återställ anmälan',
      saveFailed: 'Det gick inte att spara ändringen.',
      seatsFreeWithQueue:
        '{{count}} platser är lediga och {{name}} står först på väntelistan. Nya anmälningar hamnar på väntelistan, så en plats fylls bara när du flyttar upp någon.',
      signedUp: 'Anmäld',
      starterFailed: 'Det gick inte att skapa sidan.',
      starterLede:
        'Saknar du sida? Skapa ett utkast från vår mall, läs igenom och publicera — den beskriver hur anmälningar hanteras här, men är inte juridisk rådgivning.',
      starterPrivacy: 'Skapa utkast till integritetssida',
      starterTerms: 'Skapa utkast till villkorssida',
      status: 'Status',
      statusChanged: 'Status ändrad',
      termsAccepted: 'Villkor godkända',
      waiting: 'Väntelista',
      waitingCount: '+{{count}} på väntelistan',
      waitingHeading: 'Väntelista',
      overbooked: 'Överbokad'
    },
    validation: {
      bookingDeadlineAfterDeparture:
        'Sista bokningsdag måste vara samma dag som eller före avresedatum.',
      bookingNeedsDeparture:
        'En resa kan bara bokas när den har ett avresedatum. Använd "Intresseanmälan" så länge datumet inte är fastställt.',
      defaultThemeNotSelected:
        '"{{theme}}" är inte ett av de valda temana ({{themes}}).',
      deploymentCharacters:
        '"{{name}}" får bara innehålla små bokstäver, siffror och bindestreck.',
      deploymentHyphens:
        '"{{name}}" får inte börja eller sluta med bindestreck, och får inte ha två bindestreck i rad.',
      deploymentReserved:
        '"{{name}}" krockar med de namn som förhandsversioner får. Välj ett namn som inte börjar med "pr-" följt av en siffra.',
      deploymentTooLong:
        '"{{name}}" är för långt. Använd högst {{max}} tecken.',
      domainDuplicate: '"{{hostname}}" förekommer flera gånger.',
      domainMalformed: '"{{hostname}}" är inte ett giltigt domännamn.',
      domainNoPathOrPort:
        'Ange enbart domänen — utan sökväg, port eller frågesträng.',
      domainNoScheme: 'Ange enbart domänen, utan "https://".',
      domainNoWildcard:
        'Wildcard-domäner stöds inte. Lägg till varje underdomän för sig.',
      domainOnePrimary:
        'Bara en domän per app kan vara den primära. "{{app}}" har flera.',
      domainTaken: '"{{hostname}}" tillhör redan {{owner}}.',
      fontRestricted:
        '{{fonts}} är licensierat till plattformen och kan bara väljas av en systemadministratör.',
      formNeedsRecipient:
        'Ett av notismejlen saknar "E-post till", och arbetsytan har ingen allmän mottagare inställd. Ange en här, ange en allmän mottagare i Webbplatsinställningar → Formulär, eller ta bort det här notismejlet om inget behövs.',
      inviteCodeImmutable:
        'En inbjudningskod kan inte ändras. Skapa en ny istället.',
      inviteCodeInvalid:
        'Ange en giltig inbjudningskod, till exempel ABCD-EFGH-JKMN-PQRS.',
      inviteCodeWholeNumber: 'Ange ett heltal, 1 eller mer.',
      labelNameTaken:
        'Det finns redan en etikett av typen "{{type}}" med namnet "{{name}}".',
      labelNotFound: 'Den valda etiketten finns inte längre.',
      labelWrongType:
        'Förväntade en etikett av typen "{{expected}}" men fick "{{actual}}".',
      linkHrefInvalid:
        'Ange en sökväg som börjar med / eller en adress som börjar med http:// eller https://.',
      mustBelongToWorkspace: 'Användaren måste tillhöra en arbetsyta.',
      notSupportedLocale: `Valt språk "{{locale}}" stöds inte av den aktuella arbetsytan.
Språk som stöds: {{locales}}`,
      phoneNumber: 'Ange ett giltigt telefonnummer',
      platformSettingsSingleton:
        'Plattformsinställningar finns redan. Redigera det befintliga dokumentet istället för att skapa ett nytt.',
      signupWouldOverbook:
        'Endast {{available}} av {{max}} platser återstår och anmälan behöver {{people}}. Avboka någon eller höj maxantalet först.',
      statsShareIdInvalid:
        'Delningslänken får bara innehålla bokstäver, siffror, "-" och "_", högst 50 tecken.',
      statsTeamIdInvalid:
        'Statistik-team-id:t måste vara ett UUID, till exempel 123e4567-e89b-12d3-a456-426614174000.',
      statsWebsiteIdInvalid:
        'Statistik-id:t måste vara ett UUID, till exempel 123e4567-e89b-12d3-a456-426614174000.',
      svgCode: 'Ange SVG-kod som börjar med <svg>.',
      componentSlugInvalid:
        'Använd små bokstäver, siffror och enkla bindestreck, och börja med en bokstav, t.ex. "pristabell".',
      componentSlugRequired: 'En slug behövs; den skapas från namnet.',
      propNameInvalid:
        'Börja med en liten bokstav och använd bara bokstäver och siffror, t.ex. "knappText".',
      propNameDuplicate:
        'Varje indatafält behöver ett eget namn. Upprepade: {{names}}.',
      propsNotObject: 'Indata måste vara ett JSON-objekt.',
      propsRequiredMissing: 'Fyll i obligatorisk indata: {{names}}.',
      themeNameBuiltIn:
        '"{{name}}" är redan ett inbyggt tema. Välj ett annat namn.',
      themeNameInvalid:
        'Använd små bokstäver, siffror och enkla bindestreck, t.ex. "deep-ocean".',
      themeNameReserved:
        '"{{name}}" är reserverat — det skulle inte gå att skilja från inställningen för ljust och mörkt.',
      themesRequired:
        'Välj minst ett tema, antingen ett inbyggt eller ett eget.',
      tourClosedForSignups: 'Resan är stängd för anmälan.',
      urlInvalid: 'Ange en giltig webbadress'
    }
  }
};

/**
 * Re-type a Payload `t` so our own translation keys resolve.
 *
 * Accepts the client variant too, for admin views that render on the server
 * and only get `i18n` from `ServerProps`.
 */
export const customT = (t: I18n['t'] | I18nClient['t']) =>
  t as TFunction<TranslationsKeys>;

export type TranslationsObject = CustomTranslations & typeof enTranslations;
export type TranslationsKeys = NestedKeysStripped<TranslationsObject>;
