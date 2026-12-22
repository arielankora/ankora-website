# Schema / ERD

Generated from `prisma/schema.prisma` for spec §26's "תרשים schema/ERD"
deliverable. Grouped by the phase that introduced each model, matching the
`// --- Phase N: ... ---` section comments in `schema.prisma` itself — read
this diagram alongside that file's inline rationale comments, not instead of
them (this document only shows structure and cardinality; the *why* behind
each field/default lives in the schema comments and in `docs/adr/0001`'s
per-phase addenda).

All timestamps are UTC (`timestamptz`). All durations are stored as integer
seconds or minutes, never floats (spec §25). Soft delete (`deletedAt`) is
used throughout instead of hard deletes, except on models that are
append-only/immutable by design (`AuditEvent`, `TimeEntryRevision`,
`ReportRun`), which have no `deletedAt` at all.

## Full entity-relationship diagram

```mermaid
erDiagram
    User ||--o{ PasswordResetToken : "requests"
    User ||--o{ ClientUser : "has membership"
    User ||--o{ UserClientAccess : "is granted"
    User ||--o{ AuditEvent : "acts as actor"
    User ||--o{ TimeEntry : "logs"
    User ||--o{ TimeEntryRevision : "edits as"
    User ||--o{ HourBankAdjustment : "creates"
    User ||--o{ Notification : "receives"

    Client ||--o{ ClientUser : "has portal users"
    Client ||--o{ UserClientAccess : "grants employee access"
    Client ||--o{ Category : "scopes"
    Client ||--o{ AuditEvent : "is subject of"
    Client ||--o{ Task : "owns"
    Client ||--o{ TimeEntry : "is billed for"
    Client ||--o| BillingPolicy : "configures"
    Client ||--o{ HourBank : "owns cycles"
    Client ||--o{ HourBankAdjustment : "receives"
    Client ||--o{ AlertRule : "defines"
    Client ||--o{ ReportSchedule : "subscribes to"

    Category ||--o{ Task : "classifies"
    Category ||--o{ TimeEntry : "classifies"

    Task ||--o{ TimeEntry : "is worked on"

    TimeEntry ||--o{ TimeEntryRevision : "has history"

    HourBank ||--o{ HourBankAdjustment : "is adjusted by"
    HourBank ||--o{ AlertEvent : "triggers (by hourBankId, unenforced FK)"

    AlertRule ||--o{ AlertEvent : "fires"
    AlertEvent ||--o{ EmailDelivery : "sends"

    ReportSchedule ||--o{ ReportRun : "produces"
    ReportRun ||--o{ EmailDelivery : "sends"

    IntegrationConnection ||--o{ ExternalMapping : "maps (by provider)"

    Client ||--o{ ImportantDate : "owns"
    Client ||--o{ HolidayCalendarSubscription : "subscribes to"
    User ||--o{ ImportantDate : "is responsible for"
    Category ||--o{ ImportantDate : "classifies auto-task"
    ImportantDate ||--o{ ReminderRule : "schedules"
    ImportantDate ||--o{ ReminderOccurrence : "emits"
    ReminderRule ||--o{ ReminderOccurrence : "schedules"
    ImportantDate ||--o{ Task : "auto-creates"

    User {
        string id PK
        string email UK
        string username UK
        UserRole role
        UserStatus status
        int tokenVersion
        int failedLoginAttempts
        datetime lockedUntil
        string whatsappNumber "nullable, the number a task share opens a WhatsApp chat with, as typed on the profile screen"
        AppLocale locale "he or en, the language of the interface for this person (ADR 0006), default he"
        CommsAccessLevel commsAccessLevel "NONE, OWN, CALLS or FULL: access to the communications screen, default NONE"
        string portalName "nullable, the Hebrew spelling of the name the client portal greets with"
        PortalGender portalGender "nullable, MALE or FEMALE: what the portal line is conjugated by"
        datetime deletedAt
    }

    PasswordResetToken {
        string id PK
        string userId FK
        string tokenHash UK
        datetime expiresAt
        datetime usedAt
    }

    Client {
        string id PK
        string name
        ClientStatus status "ACTIVE, PAUSED, ARCHIVED or ONBOARDING (being set up in the new-client wizard)"
        string timezone
        bool portalShowEmployeeNames
        string sourceKeywords "(list) words that name the client in a meeting title"
        string driveFolderId "nullable, the Drive folder its conversations are saved to"
        string conversationsDocId "nullable, the running conversations document"
        bool aiExcluded "nothing of this client passes through AI: its tasks, documents and file"
        bool procedureApprovalSeparation "whoever wrote a version of a procedure does not approve it, default false"
        SubprocessorNotice subprocessorNotice "the commitment to notify the client of a new sub-processor, default UNCHECKED"
        string subprocessorNoticeSource "nullable, where the answer came from"
        string subprocessorNoticeDocumentId FK "nullable, the document that holds the commitment"
        datetime subprocessorNoticeCheckedAt "nullable"
        string subprocessorNoticeCheckedById FK "nullable"
        bool auditRequirements "the client is audited (SOC 2, ISO): procedures get compliance fields and audit readiness, default false"
        AppLocale communicationLocale "the language Ankora writes to the client's people who have no account, default he"
        string backupManagerId FK "nullable, who stands in for the account manager"
        ClientChannel preferredChannel "nullable, the channel the client prefers to be reached on"
        int onboardingStep "nullable, the furthest wizard step saved while ONBOARDING"
        datetime noSpecialRulesAt "nullable, someone confirmed the client has no information rules of its own"
        datetime activatedAt "nullable, when the client left setup"
        datetime deletedAt
    }

    ClientUser {
        string id PK
        string clientId FK
        string userId FK
        ClientUserRole role
    }

    UserClientAccess {
        string id PK
        string userId FK
        string clientId FK
    }

    Category {
        string id PK
        string name
        CategoryVisibility visibility
        string clientId FK "nullable, required when CLIENT"
        bool active
        datetime deletedAt
    }

    AuditEvent {
        string id PK
        string actorId FK "nullable"
        string clientId FK "nullable"
        string action
        string entityType
        string entityId
        json beforeJson
        json afterJson
        datetime createdAt
    }

    Task {
        string id PK
        string clientId FK
        string categoryId FK "nullable"
        string title
        TaskStatus status "OPEN / IN_PROGRESS / PENDING_APPROVAL / DONE / ARCHIVED"
        string source "local or external provider name"
        string externalRef "nullable"
        bool mappingTask "a handover mapping stage: what it learns goes to the client file before it closes"
        bool aiExcluded "the client asked that this task stay away from AI; steps and documents inherit it"
        string approvalContactId "nullable, a run step approved by a contact at the client (plain id)"
        json approvalEvidence "nullable, when and how the contact approved, and who recorded it"
        string evidenceLink "nullable, a link to what shows a run step was done (audit clients)"
        json runBrief "nullable, what a run task shows about its procedure, as data, read in each reader's language"
        datetime deletedAt
    }

    TimeEntry {
        string id PK
        string userId FK
        string clientId FK
        string categoryId FK
        string taskId FK "nullable"
        datetime startAt
        datetime endAt "null while timer running"
        int actualSeconds "server-computed"
        int billableSeconds "server-computed"
        TimeEntrySource source
        bool isEdited
        datetime deletedAt
    }

    TimeEntryRevision {
        string id PK
        string timeEntryId FK
        int version
        string changedById FK "nullable"
        json beforeJson
        json afterJson
        string reason
    }

    BillingPolicy {
        string id PK
        string clientId UK "also FK to Client; one row per client"
        int minimumMinutes
        int incrementMinutes
        RoundingMode roundingMode
        BillingAggregationScope aggregationScope
    }

    HourBank {
        string id PK
        string clientId FK
        datetime cycleStart
        datetime cycleEnd
        int purchasedMinutes
        int rolloverInMinutes
        RolloverMode rolloverMode
        int consumedMinutes "cached, recomputed on read"
        HourBankStatus status
        datetime deletedAt
    }

    HourBankAdjustment {
        string id PK
        string clientId FK
        string hourBankId FK "nullable"
        int minutes "signed"
        string reason
        string createdById FK "nullable"
        datetime effectiveAt
    }

    AlertRule {
        string id PK
        string clientId FK
        AlertThresholdType type
        int thresholdValue
        string_array recipientsAnkora
        string_array recipientsClient
        bool enabled
        bool allowRetrigger
    }

    AlertEvent {
        string id PK
        string ruleId FK
        string hourBankId "plain column, no formal relation"
        datetime triggeredAt
        int value
        datetime resolvedAt "nullable, set once back under threshold"
        AlertCloseKind closeKind "nullable, how it was closed: MANUAL, BELOW_THRESHOLD, NEW_CYCLE, HOURS_LOADED or SUPERSEDED"
        string closeReason "nullable"
    }

    EmailDelivery {
        string id PK
        string alertEventId FK "nullable"
        string reportRunId FK "nullable, exactly one of the two set"
        string template
        string_array recipients
        EmailDeliveryStatus status
        int attempts
        string error
    }

    ReportSchedule {
        string id PK
        string clientId FK
        ClientReportType reportType
        ReportFrequency frequency
        string_array recipients
        string timezone
        int dayOfWeek "0-6, WEEKLY only"
        int dayOfMonth "1-28, MONTHLY only"
        int hour
        bool enabled
        datetime lastSentAt
    }

    ReportRun {
        string id PK
        string scheduleId FK
        datetime periodStart
        datetime periodEnd
        json snapshotJson "frozen exact-sent report"
    }

    IntegrationConnection {
        string id PK
        string provider UK
        IntegrationStatus status
        string credentialsRef "opaque pointer, never the secret itself"
        json config
    }

    ExternalMapping {
        string id PK
        string provider FK "references IntegrationConnection.provider"
        string internalEntityType
        string internalEntityId
        string externalEntityType
        string externalEntityId
        json syncMetadata
    }

    Notification {
        string id PK
        string userId FK
        string type "free string, e.g. long_running_timer"
        string title
        string body
        string entityType "nullable"
        string entityId "nullable, dedupe key with type"
        datetime readAt "nullable"
        datetime emailedAt "nullable, when it also went out by email (27.11.2026)"
        datetime createdAt
    }

    ImportantDate {
        string id PK
        string clientId FK
        string title
        ImportantDateCategory category
        CalendarType calendarType "GREGORIAN or HEBREW"
        int month
        int day
        RecurrenceType recurrence "ONCE, ANNUAL, MONTHLY, CUSTOM_INTERVAL, WEEKLY, BUSINESS_DAILY or DAILY"
        string responsibleUserId FK
        ImportantDateStatus status
        ImportantDateSensitivity sensitivity
        boolean createAutoTask
        string autoTaskCategoryId FK "nullable"
        datetime nextOccurrenceAt "nullable"
        datetime snoozedUntil "nullable"
        boolean expectsReceipt "something is due to reach us from outside on this date"
        string expectedFrom "nullable, who sends it, in words"
        ImportantDateSource source "MANUAL, HOLIDAY or TEMPLATE"
        string holidayKey "nullable, unique per client"
        string processStartId FK "nullable, the process start this date was generated for; edited from the process rhythm only"
        datetime deletedAt "nullable"
    }

    ReminderRule {
        string id PK
        string importantDateId FK
        int daysBefore
        boolean sendInApp
        boolean sendEmail
        boolean enabled
        boolean createTask
        boolean escalateToManager
        int escalateAfterDays "nullable"
    }

    ReminderOccurrence {
        string id PK
        string importantDateId FK
        string reminderRuleId FK "nullable"
        int occurrenceYear
        datetime occurrenceDate
        ReminderChannel channel "IN_APP or EMAIL"
        datetime scheduledFor
        datetime sentAt "nullable"
        ReminderOccurrenceStatus status
        int attempts
        string idempotencyKey UK
    }

    HolidayCalendarSubscription {
        string id PK
        string clientId FK
        string calendarKey "unique per client, e.g. il_holidays"
        boolean enabled
        int defaultReminderDaysBefore "int[], default [30, 7]"
        string responsibleUserId FK "nullable"
        boolean createTasks
    }
```

## Models grouped by introducing phase

| Phase | Models | Scope (spec §23) |
| --- | --- | --- |
| 0 / 1 | `User`, `PasswordResetToken`, `Client`, `ClientUser`, `UserClientAccess`, `Category`, `AuditEvent` | Auth, roles, users, clients, categories |
| 2 | `Task`, `TimeEntry`, `TimeEntryRevision` | Timer + TimeEntry + manual entry + audit revisions |
| 3 | `BillingPolicy`, `HourBank`, `HourBankAdjustment` | Billing policy + hour bank + live client snapshot |
| 4 | `AlertRule`, `AlertEvent`, `EmailDelivery` | Alerts + email delivery logs |
| 6 | `ReportSchedule`, `ReportRun` | Client portal + scheduled reports (`EmailDelivery.reportRunId` also added this phase) |
| 8 | `IntegrationConnection`, `ExternalMapping` | Integration foundation validation + production rollout |
| 9 | `Notification` (+ `Task.status` added to the Phase 2 `Task` model) | Full spec re-audit gap-fix: Tasks/Profile/Notifications screens, long-timer email/notification, XLSX/PDF export |
| 10 | `ImportantDate`, `ReminderRule`, `ReminderOccurrence`, `HolidayCalendarSubscription` (+ `Task.importantDateId` / `Task.importantDateOccurrenceKey` added to the Phase 2 `Task` model) | Important Dates (מועדים חשובים): per-client dated records, reminder rules, per-occurrence delivery log, and holiday-catalog subscriptions |
| 12 | `User.notifyLongRunningTimerByEmail` (no new tables) | Profile screen's personal email-notification toggle |
| Advance with Claude (10.10.2026) | `TaskPlan` (+ `TaskPlanStatus` enum) | A task's work plan, one row per version: written with Claude through MCP (`save_task_plan`) or edited on the task screen, approved by a person, and optionally copied into the task's steps |

Phases 5, 7 and 11 (internal dashboards/reports/exports; PWA/mobile/
performance/security hardening; the nightly Excel report + JSON backup
email) added no new tables: they built screens, jobs and infrastructure on
top of the models above.

Development stopped being numbered after that. Everything added since the
credentials vault (6.10.2026) is listed in "Entities added after Phase 12"
below, grouped by area rather than by phase.

## Entities added after Phase 12 (credentials vault, client file, processes, portal phase 3)

The diagram above covers Phases 0 to 12 and is kept as written. The
sections below are generated from `prisma/schema.prisma` and cover the
models added since, grouped by the area they belong to rather than by a
phase number: the work stopped being numbered once the client file
("המוח הארגוני") became the main line of development. Relationship lines
show only the one-to-many edges declared inside each group; cross-group
edges, nearly all of which hang off `Client` or `User`, are left out to
keep each diagram readable.

### Client portal access and sign-in

```mermaid
erDiagram
    PortalLoginToken {
        string id PK
        string userId FK
        string tokenHash
        datetime expiresAt
        datetime usedAt "nullable"
        datetime createdAt
    }

    PendingLogin {
        string id PK
        string userId FK
        string tokenHash
        string method
        datetime verifiedAt "nullable"
        string secondFactor "nullable"
        datetime deviceLinkedAt "nullable"
        datetime expiresAt
        datetime createdAt
    }

    DeviceLinkCode {
        string id PK
        string userId FK
        string codeHash
        int attempts
        datetime expiresAt
        datetime createdAt
    }

    WebAuthnChallenge {
        string id PK
        string userId FK
        string purpose
        string challenge
        datetime expiresAt
        datetime createdAt
    }

    Passkey {
        string id PK
        string userId FK
        string credentialId
        bytes publicKey
        int counter
        string transports "(list)"
        string name
        string deviceType
        boolean backedUp
        datetime createdAt
        datetime lastUsedAt "nullable"
    }

    StepUpGrant {
        string id PK
        string userId FK
        int tokenVersion
        string method
        datetime expiresAt
        datetime createdAt
    }
```

### MCP and OAuth

```mermaid
erDiagram
    OAuthClient ||--o{ OAuthAuthorizationCode : "has"
    OAuthClient ||--o{ OAuthToken : "has"

    McpAccessToken {
        string id PK
        string userId FK
        string label
        string tokenHash
        int tokenVersion
        datetime lastUsedAt "nullable"
        datetime expiresAt
        datetime revokedAt "nullable"
        datetime createdAt
    }

    OAuthClient {
        string id PK
        string clientId
        string clientSecretHash "nullable"
        string clientName
        string redirectUris "(list)"
        string grantTypes "(list)"
        string scopes "(list)"
        datetime createdAt
        datetime lastUsedAt "nullable"
    }

    OAuthAuthorizationCode {
        string id PK
        string codeHash
        string clientId FK
        string userId FK
        string redirectUri
        string scope
        string codeChallenge
        string codeChallengeMethod
        string resource "nullable"
        datetime expiresAt
        datetime consumedAt "nullable"
        datetime createdAt
    }

    OAuthToken {
        string id PK
        string clientId FK
        string userId FK
        string accessTokenHash
        string refreshTokenHash "nullable"
        string scope
        string resource "nullable"
        int tokenVersion
        datetime accessExpiresAt
        datetime refreshExpiresAt "nullable"
        datetime revokedAt "nullable"
        string rotatedToId "nullable"
        datetime lastUsedAt "nullable"
        datetime createdAt
    }

    McpFileTicket {
        string id PK
        string tokenHash
        string purpose
        string userId
        int tokenVersion
        string clientId
        string documentId "nullable"
        string taskId "nullable"
        string title "nullable"
        string kind "enum ClientDocumentKind, nullable"
        string fileName "nullable"
        string mimeType "nullable"
        boolean clientVisible
        datetime expiresAt
        datetime usedAt "nullable"
        datetime createdAt
    }
```

### Tasks, decisions and portal content

```mermaid
erDiagram
    Decision ||--o{ DecisionOption : "has"
    DecisionOption ||--o{ DecisionResponse : "has"

    TaskPortalNote {
        string id PK
        string taskId FK
        string body "one line the client sees in the portal for this task, not the internal thread"
        string createdById "nullable, plain id of a User"
        datetime createdAt
        datetime deletedAt "nullable"
    }

    VendorDetection {
        string id PK
        string sourceTaskId FK "unique, the task that mentioned the vendor"
        string clientId "plain id of a Client"
        string vendorName "nullable"
        string vendorSlug "nullable"
        string matched "the text that matched"
        VendorDetectionStatus status "default PENDING"
        string runTaskId FK "nullable, the sub-processor run opened for it"
        boolean autoOpened "the run was opened by the server, not by a person"
        string decidedById FK "nullable"
        datetime decidedAt "nullable"
        datetime createdAt
        datetime updatedAt
    }

    TaskComment {
        string id PK
        string taskId FK
        string authorId FK "nullable"
        string body
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    Decision {
        string id PK
        string clientId FK
        string taskId FK "nullable"
        string question
        string background "nullable"
        int amountMinor "nullable"
        int ceilingMinorAtCreation "nullable"
        datetime dueAt "nullable"
        string status "enum DecisionStatus"
        string createdById FK
        datetime createdAt
        datetime updatedAt
        datetime cancelledAt "nullable"
    }

    DecisionOption {
        string id PK
        string decisionId FK
        string label
        string detail "nullable"
        int amountMinor "nullable"
        boolean recommended
        int position
    }

    DecisionResponse {
        string id PK
        string decisionId FK
        string optionId FK
        string respondedById FK
        datetime respondedAt
        string questionSnapshot
        string optionLabelSnapshot
        int amountMinorSnapshot "nullable"
    }

    ClientDocument {
        string id PK
        string clientId FK
        string taskId FK "nullable"
        string title
        string kind "enum ClientDocumentKind"
        string driveFileId
        string mimeType
        int sizeBytes "nullable"
        boolean clientVisible
        boolean aiExcluded "this document stays away from AI, also when its task or client is excluded"
        string uploadedById FK "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    PortalSummary {
        string id PK
        string clientId FK
        datetime periodStart
        datetime periodEnd
        string draft
        string status "enum PortalSummaryStatus"
        string sourceTaskIds "(list)"
        string sourceDecisionIds "(list)"
        datetime generatedAt
        string approvedById FK "nullable"
        datetime approvedAt "nullable"
        datetime createdAt
        datetime updatedAt
    }
```

### Credentials vault

```mermaid
erDiagram
    ClientCredential ||--o{ SystemAccess : "has"

    ClientCredential {
        string id PK
        string clientId FK
        string systemName
        string url "nullable"
        bytes secretCiphertext "nullable"
        bytes secretIv "nullable"
        bytes secretTag "nullable"
        bytes wrappedDek "nullable"
        string kekRef "nullable"
        int encVersion
        boolean hasUsername
        boolean hasPassword
        boolean hasNotes
        datetime secretUpdatedAt "nullable"
        datetime lastRevealedAt "nullable"
        string lastRevealedById FK "nullable"
        string createdById FK
        string updatedById FK
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }
```

### Website leads

```mermaid
erDiagram
    WebsiteLead {
        string id PK
        datetime createdAt
        string name
        string email
        string phone "nullable"
        string areas "(list)"
        string message "nullable"
        string company "nullable"
        string locale "nullable"
        string source "nullable"
        string firstSource "nullable"
        string landingPage "nullable"
        string referrer "nullable"
        string utmSource "nullable"
        string utmMedium "nullable"
        string utmCampaign "nullable"
        string utmTerm "nullable"
        string utmContent "nullable"
        string gclid "nullable"
        int visitNumber "nullable"
        datetime firstSeenAt "nullable"
        datetime visitStartedAt "nullable"
        string gaClientId "nullable"
        string gaSessionId "nullable"
        string country "nullable"
        string region "nullable"
        string city "nullable"
        string deviceType "nullable"
        string os "nullable"
        string browser "nullable"
        string userAgent "nullable"
        json attribution "nullable"
        string emailStatus
    }
```

### Client file: identity and people

```mermaid
erDiagram
    Organization ||--o{ ClientDomain : "has"
    Organization ||--o{ ClientOrganization : "has"
    Organization ||--o{ Person : "has"
    Person ||--o{ ClientContact : "has"

    Organization {
        string id PK
        string name
        string domains "(list)"
        string website "nullable"
        string notes "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    Person {
        string id PK
        string name "nullable"
        string emails "(list)"
        string phones "(list)"
        string organizationId FK "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    ClientContact {
        string id PK
        string clientId FK
        string personId FK
        string role "nullable"
        string relationship "enum ContactRelationship"
        string entityId FK "nullable"
        string context "nullable"
        string channelOrder "(list)"
        boolean isPrimary
        boolean isDecisionMaker
        string userId "nullable"
        string clientSideAddress "nullable"
        string knowledgeStatus "enum KnowledgeStatus"
        json fieldStatus
        json sources
        json externalRefs
        json alternatives
        string toResolve "nullable"
        string importance "enum KnowledgeImportance"
        string audience "enum KnowledgeAudience"
        string audienceUserIds "(list)"
        string doNotDisclose "nullable"
        string sensitivity "enum KnowledgeSensitivity"
        boolean clientVisible
        string ownerId "nullable"
        datetime verifiedAt "nullable"
        string supersededById "nullable"
        datetime supersededAt "nullable"
        datetime endedAt "nullable, left the client or the role; kept so past runs still name them"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    ClientOrganization {
        string id PK
        string clientId FK
        string organizationId FK
        string role "nullable"
        string relationship "enum ContactRelationship"
        int monthlyCostMinor "nullable"
        string currency "nullable"
        string notes "nullable"
        string knowledgeStatus "enum KnowledgeStatus"
        json fieldStatus
        json sources
        json externalRefs
        json alternatives
        string toResolve "nullable"
        string importance "enum KnowledgeImportance"
        string audience "enum KnowledgeAudience"
        string audienceUserIds "(list)"
        string doNotDisclose "nullable"
        string sensitivity "enum KnowledgeSensitivity"
        boolean clientVisible
        string ownerId "nullable"
        datetime verifiedAt "nullable"
        string supersededById "nullable"
        datetime supersededAt "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    ClientSource {
        string id PK
        string clientId FK
        int seq
        string code
        string kind "enum SourceKind"
        string weight "enum SourceWeight"
        string title
        datetime occurredAt "nullable"
        string participants "(list)"
        json externalRefs
        string restriction "enum SourceRestriction"
        string notes "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    ClientDomain {
        string id PK
        string clientId FK
        string domain
        string kind "enum ClientDomainKind"
        string organizationId FK "nullable"
        string notes "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime deletedAt "nullable"
    }

    SystemAccess {
        string id PK
        string clientId FK
        string systemName
        string purpose "nullable"
        string entityId FK "nullable"
        string url "nullable"
        string accountUsed "nullable"
        string ourPermission "enum SystemPermission"
        string accessStatus "enum SystemAccessStatus"
        string blocker "nullable"
        string clientAdmin "nullable"
        string credentialId FK "nullable"
        string billingCycle "enum BillingCycle, nullable"
        int billingCostMinor "nullable"
        string billingCurrency "nullable"
        string cardLast4 "nullable"
        string invoiceTo "nullable"
        string notes "nullable"
        string knowledgeStatus "enum KnowledgeStatus"
        json fieldStatus
        json sources
        json externalRefs
        json alternatives
        string toResolve "nullable"
        string importance "enum KnowledgeImportance"
        string audience "enum KnowledgeAudience"
        string audienceUserIds "(list)"
        string doNotDisclose "nullable"
        string sensitivity "enum KnowledgeSensitivity"
        boolean clientVisible
        string ownerId "nullable"
        datetime verifiedAt "nullable"
        string supersededById "nullable"
        datetime supersededAt "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }
```

### Client file: knowledge

```mermaid
erDiagram
    ClientEntity ||--o{ ClientContact : "has"
    ClientEntity ||--o{ ClientEntity : "has"
    ClientEntity ||--o{ RequestType : "has"
    ClientEntity ||--o{ SystemAccess : "has"
    KnowledgeBatch ||--o{ KnowledgeProposal : "has"

    ClientFact {
        string id PK
        string clientId FK
        string kind "enum FactKind"
        string topic "enum FactTopic, nullable"
        string body
        string subjectContactId "nullable"
        string subjectOrgId "nullable"
        string referTo "nullable"
        datetime validUntil "nullable"
        string validUntilEvent "nullable"
        datetime closedAt "nullable"
        datetime decidedAt "nullable"
        string decidedBy "nullable"
        string assigneeId "nullable"
        datetime answeredAt "nullable"
        string answer "nullable"
        string taskId "nullable"
        string knowledgeStatus "enum KnowledgeStatus"
        json fieldStatus
        json sources
        json externalRefs
        json alternatives
        string toResolve "nullable"
        string importance "enum KnowledgeImportance"
        string audience "enum KnowledgeAudience"
        string audienceUserIds "(list)"
        string doNotDisclose "nullable"
        string sensitivity "enum KnowledgeSensitivity"
        boolean clientVisible
        string ownerId "nullable"
        datetime verifiedAt "nullable"
        string supersededById "nullable"
        datetime supersededAt "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    ClientEntity {
        string id PK
        string clientId FK
        string name
        string legalName "nullable"
        string registrationNumber "nullable"
        string country "nullable"
        string currency "nullable"
        string billingAddress "nullable"
        string parentId FK "nullable"
        string knowledgeStatus "enum KnowledgeStatus"
        json fieldStatus
        json sources
        json externalRefs
        json alternatives
        string toResolve "nullable"
        string importance "enum KnowledgeImportance"
        string audience "enum KnowledgeAudience"
        string audienceUserIds "(list)"
        string doNotDisclose "nullable"
        string sensitivity "enum KnowledgeSensitivity"
        boolean clientVisible
        string ownerId "nullable"
        datetime verifiedAt "nullable"
        string supersededById "nullable"
        datetime supersededAt "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    KnowledgeBatch {
        boolean awaitingAssignment "a conversation no participant decides the client of"
        string candidateClientIds "(list)"
        string assignmentReason "nullable, which client Claude thinks it is, and why"
        json pendingInput "nullable"
        string id PK
        string clientId FK
        string sourceId "nullable"
        string via "enum KnowledgeBatchVia"
        string note "nullable"
        json dropped
        string createdById "nullable"
        datetime createdAt
        datetime closedAt "nullable"
    }

    KnowledgeProposal {
        string id PK
        string batchId FK
        string clientId
        string target "enum ProposalTarget"
        string action "enum ProposalAction"
        string targetId "nullable"
        json payload
        string reason "nullable"
        string quote "nullable"
        json flags
        string state "enum ProposalState"
        string decidedById "nullable"
        datetime decidedAt "nullable"
        string rejectReason "nullable"
        boolean edited
        string_array editedFields "which fields the reviewer changed before approving"
        string confidence "nullable, HIGH / MEDIUM / LOW, as Claude reported it"
        boolean attached "it was already in the file, so approving only added its sources"
        string resultId "nullable"
        boolean autoApplied "approved by the server with no person (approval tiers)"
        datetime revertedAt "nullable, its item was taken out of the file again"
        string revertedById "nullable"
        datetime autoReviewedAt "nullable, a person looked at an auto-applied item and found it right"
        string autoReviewedById "nullable"
        boolean selfReported "nullable, for a proposal about a contact: whether that contact wrote its source (measuring only)"
        string reviewLevel "nullable, HIGH / MEDIUM / LOW when it arrived (12.12.2026, extraction quality)"
        string tierAtCreation "nullable, AUTO / QUICK / INDIVIDUAL approval tier when it arrived"
        int guideVersion "nullable, the approved extraction guide version in force; null: the guidance in code"
        boolean bulk "nullable, decided together with others on the screen; null while pending"
        datetime createdAt
    }

    RequestType {
        string id PK
        string clientId FK
        string title
        string fromWho "nullable"
        string arrivesVia "nullable"
        string handling
        string routeToContactIds "(list)"
        string entityId FK "nullable"
        string processId FK "nullable"
        string knowledgeStatus "enum KnowledgeStatus"
        json fieldStatus
        json sources
        json externalRefs
        json alternatives
        string toResolve "nullable"
        string importance "enum KnowledgeImportance"
        string audience "enum KnowledgeAudience"
        string audienceUserIds "(list)"
        string doNotDisclose "nullable"
        string sensitivity "enum KnowledgeSensitivity"
        boolean clientVisible
        string ownerId "nullable"
        datetime verifiedAt "nullable"
        string supersededById "nullable"
        datetime supersededAt "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    ClientNarrative {
        string id PK
        string clientId FK
        string kind "enum NarrativeKind"
        int version
        string body
        string createdById "nullable"
        datetime createdAt
    }

    ExtractionGuide {
        string id PK
        int version
        string body
        string note "nullable"
        string state "enum GuideState"
        string createdById "nullable"
        datetime createdAt
        string decidedById "nullable"
        datetime decidedAt "nullable"
        string rejectReason "nullable"
    }

    AutoApplyPause {
        string id PK
        string scope "enum AutoApplyScope, KIND or CLIENT"
        string key "the kind key, or the client's id"
        string reason
        int errors
        datetime createdAt
        datetime liftedAt "nullable"
        string liftedById "nullable"
    }

    AutoCell {
        string key PK "kind, CREATE or CHANGE, review level, joined by a pipe"
        boolean auto
        string source "STATIC, MOVED or RULE"
        datetime since
        datetime trialFrom "nullable, every item is looked at for 14 days from then"
        json reason "nullable, why it is manual"
        datetime evidenceFrom "nullable, evidence counts only from here"
        string override "nullable, FORCE_AUTO or FORCE_MANUAL"
        string overrideById "nullable"
        datetime overrideAt "nullable"
        datetime updatedAt
    }

    AutoCellChange {
        string id PK
        string key "the cell's key"
        string change "PROMOTE or DEMOTE"
        string by "RULE, KIND_PAUSE, MANAGER or MIGRATION"
        string actorId "nullable"
        json detail "nullable, the reason and the numbers"
        datetime at
    }

    AppSetting {
        string key PK
        json value
        datetime updatedAt
        string updatedById "nullable"
    }
```

`AutoCell` and `AutoCellChange` (13.12.2026, "אישור אוטומטי",
`lib/auto-cells.ts`) hold which cells of proposals enter a client file on
their own, and every move of a cell. A cell with no row is manual. The
nightly `/api/cron/auto-cells` applies the rule, and a manager's
`override` wins over it. Neither table has a formal foreign key: `key`,
`overrideById` and `actorId` are plain string columns.

### Client file: rules and processes

```mermaid
erDiagram
    ClientPolicy ||--o{ PolicyException : "has"
    Process ||--o{ ImportantDate : "has"
    Process ||--o{ ProcessCheck : "has"
    Process ||--o{ ProcessLesson : "has"
    Process ||--o{ ProcessStrangerTest : "has"
    Process ||--o{ ProcessVersion : "has"
    Process ||--o{ RequestType : "has"

    ClientPolicy {
        string id PK
        string clientId FK
        string kind "enum PolicyKind"
        string status "enum PolicyStatus"
        int version
        string title
        string statement
        string rationale "nullable"
        string interimStatement "nullable"
        json params
        json interimParams
        string approvedById "nullable"
        datetime approvedAt "nullable"
        datetime retiredAt "nullable"
        datetime effectiveFrom "nullable, the day the rule starts to bind"
        datetime reviewBy "nullable, the day someone looks at it again"
        string retiredById "nullable"
        string knowledgeStatus "enum KnowledgeStatus"
        json fieldStatus
        json sources
        json externalRefs
        json alternatives
        string toResolve "nullable"
        string importance "enum KnowledgeImportance"
        string audience "enum KnowledgeAudience"
        string audienceUserIds "(list)"
        string doNotDisclose "nullable"
        string sensitivity "enum KnowledgeSensitivity"
        boolean clientVisible
        string ownerId "nullable"
        datetime verifiedAt "nullable"
        string supersededById "nullable"
        datetime supersededAt "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    PolicyException {
        string id PK
        string clientId FK
        string policyId FK
        string what
        string reason
        datetime validUntil
        string status "enum PolicyExceptionStatus"
        string requestedById
        string decidedById "nullable"
        datetime decidedAt "nullable"
        string decisionNote "nullable"
        datetime createdAt
        datetime updatedAt
    }

    Process {
        string id PK
        string clientId FK
        int seq
        string code
        string title
        string purpose "nullable"
        string kind "enum ProcessKind: PROCESS, or GUIDE (a work instruction with no rhythm and no runs)"
        string triggerKinds "enum ProcessTrigger (list), derived from ProcessStart rows on every save"
        string triggerText "nullable"
        string triggerNotes "nullable, notes on the rhythm that schedule nothing"
        string ownerId "nullable"
        string backupOwnerId "nullable"
        string slaText "nullable"
        int slaBusinessDays "nullable"
        string externalPartyContactIds "(list)"
        string externalPartyText "nullable"
        string requiredSystemIds "(list)"
        string approverText "nullable"
        string approverContactId "nullable"
        string approvalPolicyIds "(list)"
        string approvalText "nullable"
        string exceptionPlaybook "nullable"
        string notApplicableFields "(list), documentation fields marked not relevant: sla, systems, approvals, external, exceptions"
        json requiredSystemPermissions
        string approverUserId "nullable"
        string executorUserId "nullable"
        string executorContactId "nullable"
        string businessCalendar "nullable, which country's working days the steps are counted by"
        string scope "nullable, procedure document: tchula"
        string definitions "nullable, procedure document: hagdarot"
        string controlRefs "(list), procedure document: referenced controls"
        string classification "enum ProcedureClassification"
        string relatedDocs "nullable, procedure document: related documents"
        string entityId "nullable"
        string executorText "nullable"
        string transitionStatus "enum ProcessTransition"
        string status "enum ProcessStatus"
        string categoryId "nullable"
        int reviewEveryDays "nullable"
        datetime lastReviewedAt "nullable"
        datetime lastRunAt "nullable"
        boolean needsReview
        string reviewReason "nullable"
        int checkEveryDays "nullable"
        string checkText "nullable"
        datetime lastCheckedAt "nullable"
        string knowledgeStatus "enum KnowledgeStatus"
        json fieldStatus
        json sources
        json externalRefs
        json alternatives
        string toResolve "nullable"
        string importance "enum KnowledgeImportance"
        string audience "enum KnowledgeAudience"
        string audienceUserIds "(list)"
        string doNotDisclose "nullable"
        string sensitivity "enum KnowledgeSensitivity"
        boolean clientVisible
        datetime verifiedAt "nullable"
        string supersededById "nullable"
        datetime supersededAt "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime deletedAt "nullable"
    }

    ProcessVersion {
        string id PK
        string processId FK
        int version
        string status "enum ProcessVersionStatus"
        json steps
        json flow "nullable, the procedure as a flow with conditions and branches, steps is derived from it on every save"
        string highlights "nullable"
        string outputs "nullable"
        string changeNote "nullable"
        json approvalChecks "nullable, what the checks said when the version was approved"
        json document "nullable, the version as a SOC 2 style procedure document"
        json translationEn "nullable, the approved English version"
        string translationEnById "nullable"
        datetime translationEnAt "nullable"
        string translationEnApprovedById "nullable"
        datetime translationEnApprovedAt "nullable"
        string createdById "nullable"
        datetime createdAt
        string approvedById "nullable"
        datetime approvedAt "nullable"
        datetime reconfirmedAt "nullable, an approver said the document is still right after a change around it"
        string reconfirmedById "nullable"
    }

    ProcessCheck {
        string id PK
        string processId FK
        string clientId
        string checkedById "nullable"
        string outcome "enum ProcessCheckOutcome"
        string note "nullable"
        string taskId "nullable"
        datetime createdAt
    }

    ProcessLesson {
        string id PK
        string processId FK
        string clientId
        string taskId
        int version "nullable"
        string status "enum ProcessLessonStatus"
        string body "nullable"
        string authorId "nullable"
        datetime createdAt
        string resolvedById "nullable"
        datetime resolvedAt "nullable"
        string resolution "nullable"
    }

    ProcessStrangerTest {
        string id PK
        string processId FK
        string clientId
        int version "nullable, the procedure version walked"
        string summary "nullable"
        string ranById "nullable"
        string sourceCode "nullable, the source the answers are recorded under"
        datetime createdAt
    }

    ProcessStrangerQuestion {
        string id PK
        string testId FK
        string processId
        string clientId
        int step "nullable, 1-based, null for the process as a whole"
        string severity "enum StrangerSeverity"
        string askWho "enum StrangerAskWho"
        string question
        string status "enum StrangerQuestionStatus"
        string answer "nullable"
        string answeredById "nullable"
        datetime answeredAt "nullable"
        string factId "nullable, the fact the answer became"
        string policyId "nullable, the rule the answer changed"
        datetime createdAt
    }

    ProcessStrangerTest ||--o{ ProcessStrangerQuestion : "has"

    ProcessStart {
        string id PK
        string processId FK
        string clientId
        string kind "enum ProcessStartKind"
        json schedule "nullable, SCHEDULE: the rule the rhythm editor wrote; its dates link back by ImportantDate.processStartId"
        string description "nullable, EVENT: what happens, in words"
        int checkEveryDays "nullable, CONTINUOUS"
        string checkText "nullable, CONTINUOUS"
        string externalWhere "nullable, EXTERNAL"
        string externalWhen "nullable, EXTERNAL"
        string externalRecipient "nullable, EXTERNAL"
        int sortOrder
        datetime createdAt
        datetime updatedAt
    }

    Process ||--o{ ProcessStart : "starts"
    ProcessStart ||--o{ ImportantDate : "generates"
```

### Internal suppliers: agreements

```mermaid
erDiagram
    EmployeeAgreement {
        string id PK
        string userId FK
        string kind "enum AgreementKind"
        string version
        string channel "enum AgreementChannel"
        datetime signedAt
        string signedName
        string ip "nullable"
        string userAgent "nullable"
        string contentHash
        string driveFileId "nullable"
        string recordedById "nullable"
        datetime createdAt
    }

    AgreementSignLink {
        string id PK
        string userId FK
        string kind "enum AgreementKind"
        string version
        string purpose "enum AgreementLinkPurpose"
        string tokenHash
        datetime expiresAt
        datetime usedAt "nullable"
        string documentId "nullable"
        datetime reviewedAt "nullable"
        string reviewedById "nullable"
        string createdById
        datetime createdAt
    }
```

### Enums added in the same period

| Enum | Values |
| --- | --- |
| `AgreementChannel` | `APP`, `EMAIL_PDF` |
| `AgreementKind` | `CONFIDENTIALITY`, `DELETION_DECLARATION` |
| `AgreementLinkPurpose` | `APP_SIGN`, `PDF_UPLOAD` |
| `AlertCloseKind` | `MANUAL`, `BELOW_THRESHOLD`, `NEW_CYCLE`, `HOURS_LOADED`, `SUPERSEDED` |
| `AppLocale` | `he`, `en` |
| `BillingCycle` | `MONTHLY`, `ANNUAL`, `OTHER` |
| `ClientDocumentKind` | `POLICY`, `PROCEDURE`, `CERTIFICATE`, `CONTRACT`, `INVOICE`, `OTHER` |
| `ClientDomainKind` | `CLIENT`, `PARTNER` |
| `ClientKind` | `BUSINESS`, `PRIVATE` |
| `ConnectionKind` | `GOOGLE_OAUTH`, `MAIL_APP_PASSWORD`, `MANAGER_SEND`, `UNIPILE_MAIL` |
| `ContactRelationship` | `CLIENT_STAFF`, `PROVIDER`, `ADVISOR`, `INVESTOR`, `SUPPLIER`, `ANKORA` |
| `DatePrecision` | `EXACT`, `APPROXIMATE`, `UNKNOWN` |
| `DecisionStatus` | `OPEN`, `ANSWERED`, `CANCELLED` |
| `EmployeeLifecycleKind` | `ONBOARDING`, `OFFBOARDING` |
| `EntryOrigin` | `APP`, `MCP` |
| `FactKind` | `SCOPE_IN`, `SCOPE_OUT`, `PREFERENCE`, `REQUIREMENT`, `LOCATION`, `FINANCE`, `TEMPORARY`, `ONE_OFF_DECISION`, `QUESTION`, `NOTE` |
| `FactTopic` | `COMMUNICATION`, `REPORTING`, `DOCUMENTS`, `AUTOMATION`, `ADMINS`, `PAYMENTS`, `SUPPLIERS`, `OTHER` |
| `GuideState` | `DRAFT`, `APPROVED`, `REJECTED` |
| `HourBankKind` | `CYCLE`, `PREPAID` |
| `KnowledgeAudience` | `ALL_STAFF`, `ACCOUNT_TEAM`, `RESTRICTED` |
| `KnowledgeBatchVia` | `MCP`, `SCREEN` |
| `KnowledgeImportance` | `NORMAL`, `LOW` |
| `KnowledgeSensitivity` | `NORMAL`, `SENSITIVE` |
| `KnowledgeStatus` | `CONFIRMED`, `UNCERTAIN`, `MISSING`, `SUPERSEDED` |
| `LeadUnit` | `CALENDAR_DAYS`, `BUSINESS_DAYS` |
| `NarrativeKind` | `OVERVIEW`, `BACKGROUND`, `OUR_ROLE` |
| `PolicyExceptionStatus` | `REQUESTED`, `APPROVED`, `REJECTED`, `WITHDRAWN` |
| `PolicyKind` | `DATA_HANDLING`, `DISCLOSURE`, `COMMUNICATION`, `SEPARATION`, `APPROVAL_REQUIRED`, `THRESHOLD`, `REQUIRED_STEP`, `TIMING`, `FORBIDDEN`, `INFO` |
| `PolicyStatus` | `PROPOSED`, `ACTIVE`, `RETIRED` |
| `PortalDigest` | `EVERY_DECISION`, `WEEKLY`, `MONTHLY` |
| `PortalSummaryStatus` | `DRAFT`, `APPROVED`, `DISCARDED` |
| `ProcessCheckOutcome` | `OK`, `ISSUE` |
| `ProcessKind` | `PROCESS`, `GUIDE` |
| `ProcessLessonStatus` | `NOTHING`, `OPEN`, `APPLIED`, `DISMISSED` |
| `ProcessStatus` | `DRAFT`, `ACTIVE`, `PAUSED`, `RETIRED` |
| `ProcessStartKind` | `SCHEDULE`, `EVENT`, `ON_DEMAND`, `CONTINUOUS`, `EXTERNAL` |
| `ProcessStepMode` | `MANUAL`, `ASSISTED`, `AUTOMATED` |
| `ProcessTransition` | `WITH_CLIENT`, `IN_HANDOVER`, `WITH_ANKORA`, `NOT_PLANNED` |
| `ProcessTrigger` | `SCHEDULED`, `EVENT`, `ON_DEMAND`, `CONTINUOUS`, `EXTERNAL` |
| `ProcessVersionStatus` | `DRAFT`, `APPROVED`, `SUPERSEDED` |
| `ProposalAction` | `CREATE`, `SUPERSEDE`, `CONTRADICT` |
| `ProcedureClassification` | `PUBLIC`, `INTERNAL`, `CONFIDENTIAL` |
| `ProposalState` | `PENDING`, `APPROVED`, `REJECTED`, `TASK`, `EXPIRED` |
| `ProposalTarget` | `FACT`, `CONTACT`, `ORGANIZATION`, `SYSTEM`, `REQUEST_TYPE`, `POLICY`, `ENTITY`, `NARRATIVE`, `PROCESS`, `DOMAIN`, `TASK`, `DATE` |
| `RollConvention` | `NONE`, `PREVIOUS_BUSINESS_DAY`, `NEXT_BUSINESS_DAY` |
| `SourceKind` | `TRANSCRIPT`, `CLIENT_DOCUMENT`, `TASK`, `PERSON`, `ANKORA_DOCUMENT`, `EMAIL` |
| `SourceRestriction` | `NONE`, `TOPICS_ONLY` |
| `SourceWeight` | `PRIMARY`, `SECONDARY` |
| `StrangerAskWho` | `ANKORA`, `CLIENT` |
| `StrangerQuestionStatus` | `OPEN`, `ANSWERED`, `NOT_RELEVANT`, `REPLACED` |
| `StrangerSeverity` | `BLOCKER`, `SLOWS`, `IMPROVES` |
| `SubprocessorNotice` | `UNCHECKED`, `COMMITTED`, `NOT_COMMITTED` |
| `SupplierExperience` | `GOOD`, `OK`, `AVOID` |
| `SystemAccessStatus` | `HAS_ACCESS`, `PENDING`, `NO_ACCESS`, `NOT_NEEDED` |
| `SystemPermission` | `NONE`, `VIEWER`, `USER`, `BILLING`, `ADMIN`, `OWNER` |
| `TaskBlocker` | `CLIENT`, `SUPPLIER`, `INTERNAL`, `OTHER` |
| `TaskPriority` | `LOW`, `NORMAL`, `HIGH`, `URGENT` |
| `VendorDetectionStatus` | `PENDING`, `OPENED`, `NOT_A_VENDOR`, `EXISTING` |

### Communications: call recordings, transcripts and WhatsApp (November 2026)

Stored copies of the Aloha line's call recordings and of the WhatsApp
conversations of connected numbers, for the communications screen
(`/app/whatsapp-poc`) and, later, for extraction into the client file.
Audio files live in Google Drive (`driveFileId`); the database keeps the
metadata, the message text and the transcripts. Retention is enforced by
the nightly `/api/cron/comms-recordings` job: audio 12 months, text while
the engagement is active plus 30 days, unassigned chats 12 months without
activity.

```mermaid
erDiagram
    CallRecording ||--o| Transcript : "transcribed as"
    CommsAttachment ||--o| Transcript : "voice note transcribed as"
    User ||--o{ CommsChannel : "owns number"
    CommsChannel ||--o{ CommsConversation : "has"
    CommsChannel ||--o{ CommsBlock : "blocks"
    CommsChannel ||--o{ CommsReadChat : "chats read with nothing to keep"
    CommsChannel ||--o{ CommsRecheckChat : "chats to read again"
    CommsConversation ||--o{ CommsMessage : "has"
    CommsMessage ||--o{ CommsAttachment : "has"

    CallRecording {
        string id PK
        string emailId UK "Unipile id of the Aloha email"
        string mailAccountId
        string fromPhone
        string toPhone
        string otherPhone "E.164, the other side"
        string direction "enum CallDirection"
        datetime callAt
        int durationSec "nullable"
        int sizeBytes "nullable"
        string mimeType
        string driveFileId "nullable"
        datetime audioDeletedAt "nullable, after 12 months"
        datetime createdAt
        datetime updatedAt
    }

    Transcript {
        string id PK
        string recordingId FK "nullable, unique"
        string attachmentId FK "nullable, unique"
        string status "enum TranscriptStatus"
        string text "nullable"
        string model "nullable"
        int attempts
        string lastError "nullable"
        datetime doneAt "nullable"
        datetime createdAt
        datetime updatedAt
    }

    CommsChannel {
        string id PK
        string accountId UK "Unipile WhatsApp account"
        string phone "nullable"
        string ownerUserId FK
        string excludedViewerIds "string[], never see this number"
        boolean excludeAllViewers "nobody but the owner sees this number, also people added later"
        boolean extractionAllowed "automatic extraction reads it (14.11.2026)"
        boolean storeEnabled
        datetime storeStartedAt "nullable"
        datetime historyLoadedAt "nullable, the nightly history load first went through every chat"
        datetime createdAt
        datetime updatedAt
    }

    CommsConversation {
        string id PK
        string channelId FK
        string externalChatId "unique with channelId"
        boolean isGroup
        string otherPhone "nullable"
        string name
        datetime lastMessageAt "nullable"
        string groupClientId "nullable, plain id of a Client"
        datetime backfilledAt "nullable"
        datetime recheckedThrough "nullable, Unipile's last activity time when the nightly run last read it again"
        datetime reviewedAt "nullable, an owner or manager decided to keep this new conversation"
        datetime createdAt
        datetime updatedAt
    }

    CommsMessage {
        string id PK
        string conversationId FK
        string externalId "unique with conversationId"
        datetime at
        boolean isSender
        string senderName "nullable"
        string text
        boolean isDeleted
        boolean isEdited
        boolean held "hidden while a block request is pending"
        string quotedExternalId "nullable, the message this one replies to"
        string quotedText "nullable"
        string quotedSenderName "nullable"
        string quotedKind "nullable"
        boolean forwarded
        int eventType "nullable, a WhatsApp event shown as a line (call, group change)"
        json eventData "nullable"
        json reactions "nullable, [{ reaction, count }]"
        json mentions "nullable, [{ start, length, userId }]"
        boolean viewOnce
        boolean disappearing "sent in a chat whose messages WhatsApp deletes; kept here and marked"
        string buttons "(list), a business message's buttons"
        datetime createdAt
        datetime updatedAt
    }

    CommsAttachment {
        string id PK
        string messageId FK
        string externalId "unique with messageId"
        string type
        string mimetype "nullable"
        boolean voiceNote
        int durationSec "nullable"
        string fileName "nullable"
        string driveFileId "nullable, voice notes only"
        string contactName "nullable, a shared contact card"
        string contactPhones "(list)"
        string contactEmails "(list)"
        string contactOrg "nullable"
        boolean unavailable "gone from WhatsApp servers"
        boolean sticker
        boolean gif
        datetime createdAt
    }

    CommsBlock {
        string id PK
        string channelId FK
        string kind "enum CommsBlockKind"
        string value "phone or chat id, unique with channelId and kind"
        string label "nullable"
        string status "enum CommsBlockStatus"
        string requestedById
        datetime requestedAt
        string decidedById "nullable"
        datetime decidedAt "nullable"
    }

    CommsReadChat {
        string id PK
        string channelId FK
        string externalChatId "unique with channelId"
        datetime readAt
    }

    CommsRecheckChat {
        string id PK
        string channelId FK
        string externalChatId "unique with channelId"
        datetime failedAt
    }
```

| Enum | Values |
| --- | --- |
| `CallDirection` | `IN`, `OUT`, `UNKNOWN` |
| `TranscriptStatus` | `PENDING`, `DONE`, `FAILED`, `SKIPPED`, `EMPTY` |
| `CommsBlockKind` | `PHONE`, `CHAT` |
| `CommsBlockStatus` | `PENDING`, `APPROVED`, `REJECTED`, `REVOKED` |
| `CommsAccessLevel` | `NONE`, `OWN`, `CALLS`, `FULL` |

`CommsLineOwner` (table `comms_line_owners`, columns `line` PK in E.164,
nullable `userId` and `updatedAt`) names the employee who owns each Aloha
line. A block on that person's WhatsApp also leaves out the recordings of
calls on their line.

`CallRecordingSkip` (table `call_recording_skips`, columns `emailId` PK and
`createdAt`, 14.11.2026) holds the id of each recording email left out
because its number is blocked on the line owner's WhatsApp. Nothing else of
the call is kept; it tells the nightly reconcile the email was handled.

`CommsReadChat` (table `comms_read_chats`, 12.12.2026) is a chat of a
number's list that the history load read and found nothing to keep in. With
no conversation row it was read again every night; a chat listed here is
passed over like a loaded one, and a message that arrives in it later is
stored by the webhook as any other. It is read again only when it has
activity after `readAt`.

`CommsRecheckChat` (table `comms_recheck_chats`, 16.12.2026) is a chat
where storing an incoming message failed. The nightly run reads it again
and removes the row once it has been read to the end.

`TranscriptStatus.EMPTY` (16.12.2026) marks an empty call recording (0
seconds and a few bytes, a call nobody answered): it is not sent to
transcription.

A `Transcript` belongs to exactly one of `recordingId` and `attachmentId`;
this is an application-level invariant, not a database constraint.
`CommsConversation.groupClientId`, `CommsBlock.requestedById` and
`CommsBlock.decidedById` are plain string columns, not formal foreign keys.

### Client connections (November 2026)

The accounts a client has connected so Ankora can act in them (Google through OAuth, a mail account through an app password, or a manager sending on the client's behalf), managed from `/app/clients/[clientId]/connections`. The secret itself lives in the credentials vault (`credentialId`), not in this table.

```mermaid
erDiagram
    Client ||--o{ ClientConnection : "has"

    ClientConnection {
        string id PK
        string clientId FK
        ConnectionKind kind "GOOGLE_OAUTH, MAIL_APP_PASSWORD, MANAGER_SEND or UNIPILE_MAIL"
        string account "the connected address"
        string_array scopes
        string credentialId UK "nullable, the vault entry that holds the secret"
        string ownerUserId "nullable, plain id of a User"
        string consentText "nullable, what the client agreed to"
        string connectedById "plain id of a User"
        datetime connectedAt
        datetime lastUsedAt "nullable"
        datetime revokedAt "nullable"
        string revokedById "nullable"
        string unipileAccountId UK "nullable, UNIPILE_MAIL only: the mailbox's account at Unipile, no vault row"
    }
```

A `UNIPILE_MAIL` connection (26.11.2026) is a client's mailbox read and sent
through Unipile. `MailboxAccess` (see "Mailboxes" below) lists the staff who
may use it.

### Claude usage measurement (November 2026)

The data behind the "שימוש בקלוד" screen (`/app/claude-usage`, permission
`claude_usage.view`, SUPER_ADMIN only) and the `get_claude_usage` MCP tool.
Each table belongs to one source: calls to the Ankora MCP connector, prompts
copied from the app, telemetry events sent by Cowork and Claude Code, and the
quota readings reported by the Chrome extension. None of them stores prompt
text. `userId` is nullable in all four and set to null when the user is
deleted; incoming events and readings are matched to a user by email.

```mermaid
erDiagram
    User ||--o{ McpToolCall : "made"
    User ||--o{ ClaudePromptCopy : "copied"
    User ||--o{ CoworkEvent : "sent"
    User ||--o{ ClaudeLimitSample : "reported"

    McpToolCall {
        string id PK
        string userId FK "nullable, null for a refused token"
        string tool
        boolean ok "false when the tool answered with isError"
        int resultBytes
        int resultChars
        int imageCount
        boolean truncated
        string argsHash "first 16 hex of SHA-256 over the arguments"
        int durationMs
        datetime createdAt
    }

    ClaudePromptCopy {
        string id PK
        string userId FK "nullable"
        string kind "see PROMPT_KINDS in lib/claude-usage/prompt-kinds.ts"
        int chars "length only, never the prompt"
        datetime createdAt
    }

    CoworkEvent {
        string id PK
        string dedupeKey UK
        string eventName "user_prompt, api_request, api_error or tool_result"
        string userId FK "nullable"
        string userEmail "nullable"
        string accountUuid "nullable"
        string sessionId "nullable"
        string promptId "nullable"
        datetime occurredAt
        string source "nullable, service.name"
        string appVersion "nullable"
        string model "nullable"
        decimal costUsd "nullable, Cowork's estimate, not a bill"
        int inputTokens "nullable"
        int outputTokens "nullable"
        int cacheReadTokens "nullable"
        int cacheCreationTokens "nullable"
        int durationMs "nullable"
        string speed "nullable"
        string statusCode "nullable"
        int attempt "nullable"
        string errorText "nullable, api_error only, at most 300 chars"
        string toolName "nullable"
        boolean toolSuccess "nullable"
        int toolResultBytes "nullable"
        string mcpServer "nullable"
        string mcpTool "nullable"
        int promptLength "nullable"
        datetime receivedAt
    }

    ClaudeLimitSample {
        string id PK
        string userId FK "nullable"
        string email "lower case"
        float fiveHourPct "nullable, 0 to 100"
        datetime fiveHourResetsAt "nullable"
        float sevenDayPct "nullable, 0 to 100"
        datetime sevenDayResetsAt "nullable"
        datetime observedAt
        string extensionVersion "nullable"
        datetime receivedAt
    }
```

Tables: `mcp_tool_calls`, `claude_prompt_copies`, `cowork_events`,
`claude_limit_samples`.

### System issues and nightly runs (November 2026)

The data behind the "תקלות מערכת" screen (`/app/system-issues`, permission
`system_issue.manage`, SUPER_ADMIN and ANKORA_ADMIN) and the MCP tools in
`lib/mcp/system-issue-tools.ts`. A `SystemIssue` is one row per `area` and
`key`: a repeat raises `count` and `lastSeenAt` instead of adding a row.
`CronRun` is one row per run of a scheduled job; a run with no `finishedAt`
was cut off. `DriveFileDeletion` holds a Drive file that retention, a block or
the end of an engagement should have deleted and Drive refused; the nightly
run retries it.

```mermaid
erDiagram
    SystemIssue {
        string id PK
        string area "What part of the system ('email', 'mcp', 'cron', 'comms', 'server', ...)"
        string key "What exactly, stable across occurrences ('tool:create_task', 'job:mail-waits')"
        string title "One line for a person, in Hebrew"
        string detail "nullable, The latest error, without secrets or message bodies"
        SystemIssueSeverity severity
        SystemIssueStatus status "default OPEN"
        int count "default 1"
        datetime firstSeenAt
        datetime lastSeenAt
        datetime lastAlertedAt "nullable, When the admins were last emailed about it"
        datetime resolvedAt "nullable"
        string resolvedById "nullable"
        string note "nullable, A note and a pull request link left by a person or by Claude"
        string prUrl "nullable"
    }

    CronRun {
        string id PK
        string job
        datetime startedAt
        datetime finishedAt "nullable"
        bool ok "nullable"
        json summary "nullable, Counts the job returned, no names or content"
        string error "nullable"
    }

    DriveFileDeletion {
        string fileId PK
        string reason "Why it is being deleted ('call-retention', 'whatsapp-block', ...)"
        int attempts "default 1"
        string lastError "nullable"
        datetime createdAt
        datetime attemptedAt
    }
```

Tables: `system_issues`, `cron_runs`, `drive_file_deletions`. Unique:
`SystemIssue` on (`area`, `key`). `resolvedById` is a plain string column.

### Mailboxes: "התיבות שלי" and client mailboxes (November 2026)

A staff member's own mailbox connected for scanning through Unipile
(`MailChannel`, screens under `/app/whatsapp-poc/mail`), the threads recorded
from it with clients (`MailThread`), what not to read (`MailBlock`), a task
waiting for an emailed reply (`TaskMailWait`), and who may use a client's
mailbox connected as a `UNIPILE_MAIL` `ClientConnection` (`MailboxAccess`).

```mermaid
erDiagram
    User ||--o{ MailChannel : "owns"
    Client ||--o{ MailChannel : "client mailbox"
    MailChannel ||--o{ MailThread : "records"
    MailChannel ||--o{ MailBlock : "does not read"
    MailThread ||--o{ TaskMailWait : "waited on"
    Task ||--o{ TaskMailWait : "waits for reply"
    ClientConnection ||--o{ MailboxAccess : "grants"
    User ||--o{ MailboxAccess : "may use"

    MailChannel {
        string id PK
        string accountId UK
        string address "The address, lower case ('anna@ankora.co.il')"
        string ownerUserId FK
        string clientId FK "nullable, The client whose mailbox this is (office@grantor.co.il): every thread"
        datetime kindChosenAt "nullable, When the owner answered 'של מי התיבה'. Scanning waits for it"
        bool extractionAllowed "As on CommsChannel: a manager may turn off extraction from it, default true"
        bool scanEnabled "Nothing is scanned until the owner went through 'מה לא לקרוא' and, default false"
        datetime scanStartedAt "nullable"
        datetime lastEmailAt "nullable, The newest email recorded from this mailbox"
        datetime createdAt
        datetime updatedAt
    }

    MailThread {
        string id PK
        string channelId FK
        string externalThreadId
        string_array clientIds "The clients it was matched to (more than one for a shared partner)"
        string_array participants "Every address seen in it, lower case"
        string lastEmailId
        datetime lastEmailAt
        string lastFromAddress "nullable, Who wrote the newest email, lower case"
        int emailCount "default 1"
        bool held "default false"
        datetime lastSentAt "nullable"
        string_array lastSentTo
        datetime keepUntil "nullable"
        string_array senders "Stage 3 (27.11.2026): everyone who wrote an email in it, lower case"
        datetime extractedThroughAt "nullable, Stage 3: the extraction read the thread up to the email of this time"
        datetime firstSeenAt
        datetime updatedAt
    }

    MailBlock {
        string id PK
        string channelId FK
        MailBlockKind kind
        string value "Lower case"
        string label "nullable, A name shown with the request, so a manager knows who it is"
        CommsBlockStatus status
        string requestedById
        datetime requestedAt
        string decidedById "nullable"
        datetime decidedAt "nullable"
    }

    TaskMailWait {
        string id PK
        string taskId FK
        string threadId FK "nullable"
        string channelId
        string externalThreadId
        string_array sentTo "Whom the email went to, and when: what the screens show"
        datetime sentAt
        string lastEmailId "The email a reminder answers"
        string createdById FK
        MailWaitVia via "default MANUAL"
        datetime remindAt "nullable"
        datetime remindedAt "nullable"
        datetime replyAt "nullable"
        string replyFrom "nullable"
        datetime endedAt "nullable"
        MailWaitEnd endedHow "nullable"
        datetime createdAt
        datetime updatedAt
    }

    MailboxAccess {
        string id PK
        string connectionId FK
        string userId FK
        bool canSend "False: read only, default true"
        string grantedById
        datetime grantedAt
    }
```

Tables: `mail_channels`, `mail_threads`, `mail_blocks`, `task_mail_waits`,
`mailbox_access`. `TaskMailWait.channelId`, `MailBlock.requestedById` and
`decidedById`, and `MailboxAccess.grantedById` are plain string columns.

### Agents (November 2026)

The store of instructions for Claude agents (`/app/agents`), their versions
and approval, per-client values and additions, installations, run log,
lessons from runs, and the shared library of blocks (`/app/agents/library`).
Used by the MCP tools in `lib/mcp/agent-tools.ts`.

```mermaid
erDiagram
    Agent ||--o{ AgentVersion : "versions"
    Agent ||--o{ AgentClientValue : "values per client"
    Agent ||--o{ AgentClientAddition : "additions per client"
    Agent ||--o{ AgentInstallation : "installed as"
    Agent ||--o{ AgentLesson : "lessons"
    AgentInstallation ||--o{ AgentRun : "runs"
    SharedBlock ||--o{ SharedBlockVersion : "versions"
    Process ||--o{ Agent : "carried out by"
    Client ||--o{ AgentClientValue : "has"
    Client ||--o{ AgentClientAddition : "has"

    Agent {
        string id PK
        string slug UK "Stable, appears in the bootstrap text"
        string name
        string purpose "What it does, in a line"
        AgentKind kind
        string ownerId "nullable"
        string processId FK "nullable, The Ankora process whose approved procedure this agent carries out"
        string createdById "nullable"
        datetime createdAt
        datetime updatedAt
        datetime archivedAt "nullable"
        string_array categoryIds "AgentCategory ids, for the agents screen (24.11.2026)"
    }

    AgentCategory {
        string id PK
        string name
        int sortOrder "default 0"
        datetime createdAt
        datetime updatedAt
        datetime archivedAt "nullable"
    }

    AgentVersion {
        string id PK
        string agentId FK
        int version
        AgentVersionState state "default DRAFT"
        AgentActionLevel actionLevel "default READ"
        json blocks "[{ key, kind, title, body, why?, clientId?, safety?, overridable? }] (lib/agents/model.ts)"
        json params "[{ key, label, level, type, required, default?, clientField? }]"
        json requirements
        json files
        string changeNote "nullable, What changed and why, in plain words: what people see in the update question"
        string createdById "nullable"
        datetime createdAt
        datetime submittedAt "nullable"
        string decidedById "nullable"
        datetime decidedAt "nullable"
        string rejectReason "nullable"
        datetime faultyAt "nullable, Phase 2: a manager marked this approved version faulty"
        string faultyById "nullable"
        string faultyReason "nullable"
    }

    AgentClientValue {
        string id PK
        string agentId FK
        string clientId FK
        string key
        string value
        string setById "nullable"
        datetime updatedAt
    }

    AgentClientAddition {
        string id PK
        string agentId FK
        string clientId FK
        int version
        AgentVersionState state "default DRAFT"
        json blocks "[{ key, kind, title, body, why?, replaces? }] (lib/agents/model.ts)"
        string changeNote "nullable"
        string createdById "nullable"
        datetime createdAt
        datetime submittedAt "nullable"
        string decidedById "nullable"
        datetime decidedAt "nullable"
        string rejectReason "nullable"
    }

    AgentInstallation {
        string id PK
        string agentId FK
        string userId
        AgentSurface surface
        string claudeAccount "nullable"
        AgentClientScope clientScope "default ONE"
        string_array clientIds
        json schedules "[{ cron, tz }]; a schedule without a time zone is refused"
        json values "Installation-level parameter values, by key"
        string pinnedVersionId
        AgentUpdateCheck checkEvery "default DAILY"
        datetime lastCheckedAt "nullable"
        int pendingVersion "nullable, A newer approved version this installation has not taken yet"
        datetime lastFetchedAt "nullable"
        AgentInstallationStatus status "default ACTIVE"
        datetime createdAt
        datetime updatedAt
    }

    AgentRun {
        string id PK
        string installationId FK
        int version
        AgentRunOutcome outcome
        string summary "One line: what the run did"
        string_array problems "What went wrong or is missing, one item per line"
        string_array missing "Requirements the agent found missing (a connector, a skill)"
        datetime startedAt "nullable"
        datetime createdAt
    }

    AgentLesson {
        string id PK
        string agentId FK
        string installationId "nullable"
        string blockKey "nullable, The block it is about, when the agent named one"
        string text
        AgentLessonStatus status "default OPEN"
        string createdById "nullable"
        datetime createdAt
        string decidedById "nullable"
        datetime decidedAt "nullable"
    }

    SharedBlock {
        string id PK
        string key UK
        string title
        string kind
        string createdById "nullable"
        datetime createdAt
    }

    SharedBlockVersion {
        string id PK
        string sharedBlockId FK
        int version
        AgentVersionState state "default PENDING"
        string body
        string changeNote "nullable"
        string createdById "nullable"
        datetime createdAt
        string decidedById "nullable"
        datetime decidedAt "nullable"
        string rejectReason "nullable"
    }
```

Tables: `agents`, `agent_categories`, `agent_versions`, `agent_client_values`,
`agent_client_additions`, `agent_installations`, `agent_runs`,
`agent_lessons`, `shared_blocks`, `shared_block_versions`.
`Agent.categoryIds` holds `AgentCategory` ids without a formal relation, and
`AgentInstallation.userId`, `pinnedVersionId` and the `...ById` columns are
plain string columns.

| Enum | Values |
| --- | --- |
| `PortalGender` | `MALE`, `FEMALE` |
| `ClientChannel` | `WHATSAPP`, `EMAIL`, `PHONE` |
| `SystemIssueSeverity` | `CRITICAL`, `WARNING` |
| `SystemIssueStatus` | `OPEN`, `RESOLVED` |
| `MailWaitVia` | `MANUAL`, `CLAUDE` |
| `MailWaitEnd` | `REPLY`, `STOPPED`, `REPLACED` |
| `MailBlockKind` | `ADDRESS`, `DOMAIN` |
| `AgentKind` | `CLIENT_PROJECT`, `SCHEDULED`, `SKILL` |
| `AgentVersionState` | `DRAFT`, `PENDING`, `APPROVED`, `REJECTED` |
| `AgentActionLevel` | `READ`, `DRAFT`, `SEND` |
| `AgentSurface` | `PROJECT`, `SCHEDULED`, `PERSISTENT_SESSION`, `SKILL` |
| `AgentClientScope` | `ONE`, `LIST`, `ALL_MINE` |
| `AgentUpdateCheck` | `RUN`, `DAILY`, `WEEKLY` |
| `AgentInstallationStatus` | `ACTIVE`, `REMOVED` |
| `AgentRunOutcome` | `OK`, `PARTIAL`, `FAILED` |
| `AgentLessonStatus` | `OPEN`, `USED`, `DISMISSED` |

## Notes on relationships not enforced by a Prisma `@relation`

- `AlertEvent.hourBankId` is a plain string column, not a formal foreign key.
  It exists so an alert event records which hour-bank cycle it fired against,
  but no `HourBank` relation/cascade is declared for it in `schema.prisma`.
- `TimeEntry`'s single-active-timer-per-user constraint (spec §18.2) exists
  only as a hand-authored Postgres partial unique index in the Phase 2
  migration SQL (`CREATE UNIQUE INDEX ... WHERE end_at IS NULL`) — Prisma's
  schema DSL cannot express a partial unique index, so it does not appear in
  this diagram's cardinalities and must not be dropped by a future
  Prisma-generated migration. See `schema.prisma`'s Phase 2 header comment.
- `Task.importantDateOccurrenceKey` is a plain string (the occurrence's date
  key), unique together with `importantDateId`. It is what makes the daily
  Important Dates job idempotent: an auto-task is created once per occurrence
  no matter how many times the job runs, without a formal FK to an
  occurrence row.
- `EmailDelivery` has two nullable FKs (`alertEventId`, `reportRunId`); every
  write path sets exactly one, but this is an application-level invariant,
  not a database `CHECK` constraint (Prisma has no portable way to express
  XOR across nullable FKs).
