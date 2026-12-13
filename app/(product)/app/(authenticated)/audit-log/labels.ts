// The audit screen's two registries, lifted out of page.tsx so they can be
// tested.
//
// They are a second place every audited action has to be written down, and
// nothing in the type system connects them to `recordAudit`. An action that
// is missing here still records perfectly; it just renders in the Hebrew
// audit log as a raw English string like `mcp.oauth.granted`, and its
// entity type is missing from the filter, so nobody can select it.
//
// That is exactly what had happened: a live run of the screen in September
// 2026 turned up fifteen actions and five entity types with no entry, some
// dating back to Phase 10. tests/unit/audit-labels.test.ts now scans every
// `recordAudit` call site in the source and fails if one is unregistered
// here, so the next omission is caught before it ships instead of a year
// later by accident.

import en from "@/messages/en.json";

// ADR 0006: ACTION_LABEL below stays the Hebrew registry. It is not only
// the screen's: the client file's "יומן עדכונים" (lib/app-domain/
// client-file-view.ts) writes these labels into a file Claude and the
// team read, and that file does not change with a reader's language.
// The screen itself shows `auditLog.actions.<actionMessageKey(action)>`
// from the dictionaries, whose Hebrew is these same strings
// (tests/unit/audit-labels.test.ts holds the two equal).

/// The dictionary key for an action: dots and underscores folded into
/// camelCase ("user.invite.resent" -> "userInviteResent"), because a dot in
/// a next-intl key means nesting and "user.invite" is itself an action.
export function actionMessageKey(action: string): string {
  return action.replace(/[._]+([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

export const ENTITY_TYPES = [
  "User",
  "Client",
  "Category",
  "TimeEntry",
  "BillingPolicy",
  "HourBank",
  "HourBankAdjustment",
  "AlertRule",
  "AlertEvent",
  "EmailDelivery",
  "ReportSchedule",
  "Task",
  "ImportantDate",
  "ReminderRule",
  "HolidayCalendarSubscription",
  // The nightly export records itself against a "System" entity - no row
  // in any table is its subject, the run is.
  "System",
  // Credentials vault. Failed identity checks record against "User".
  "ClientCredential",
  "ClientConnection",
  "Passkey",
  // Both halves of a Claude grant's life: "OAuthClient" is what consent
  // records when access is given, "McpGrant" what revoking records when
  // it is taken away. Neither was filterable before - the granted rows
  // had been landing in this table since Phase 15 with no way to select
  // them and no Hebrew label, which a live run of the audit screen is
  // how we noticed.
  "OAuthClient",
  "McpGrant",
  // Portal phase 2.
  "Decision",
  "ClientDocument",
  "ClientContact",
  "ClientOrganization",
  "ClientSource",
  "ClientDomain",
  "SystemAccess",
  "ClientFact",
  "ClientEntity",
  "KnowledgeBatch",
  "KnowledgeProposal",
  "AutoApplyPause",
  "AutoCell",
  "AppSetting",
  "RequestType",
  "ClientPolicy",
  "PolicyException",
  "Process",
  "ClientNarrative",
  "ExtractionGuide",
  "Agent",
  "AgentVersion",
  "AgentClientAddition",
  "AgentInstallation",
  "AgentCategory",
  "SharedBlock",
  "PortalSummary",
  // Employee agreements.
  "EmployeeAgreement",
  "AgreementSignLink",
  // WhatsApp POC (31.10.2026): a message sent from the test screen.
  "WhatsAppChat",
  // WhatsApp POC stage 2: a call recording sent for transcription.
  "CallRecording",
  "CommsChannel",
  "CommsBlock",
  "CommsConversation",
  // "התיבות שלי" (27.11.2026).
  "MailChannel",
  "MailBlock",
  "MailThread",
  // System issues (27.11.2026): closed by a person, or noted by Claude.
  "SystemIssue",
  // The blog on the Ankora MCP (28.11.2026): entityId is "<locale>/<slug>".
  "BlogPost",
];

export const ACTION_LABEL: Record<string, string> = {
  "login.success": "התחברות מוצלחת",
  "login.failure": "ניסיון התחברות כושל",
  "login.passkey": "אימות דו-שלבי בכניסה",
  "login.passkey_failure": "אימות דו-שלבי שנכשל בכניסה",
  "user.login_passkey_required": "שינוי אימות דו-שלבי בכניסה",
  "password_reset.requested": "בקשת איפוס סיסמה",
  "password_reset.completed": "איפוס סיסמה הושלם",
  // Portal phase 0.
  "login_link.requested": "בקשת קישור כניסה לפורטל",
  "login_link.success": "כניסה לפורטל בקישור",
  "portal.preview.start": "כניסה לתצוגת לקוח",
  // Portal phase 2.
  "decision.create": "פתיחת החלטה ללקוח",
  "decision.cancel": "ביטול החלטה",
  "decision.respond": "אישור החלטה על ידי הלקוח",
  // Portal phase 3.
  "portal.preferences.update": "עדכון העדפות שירות בפורטל",
  "portal.digest.update": "שינוי תדירות עדכונים בפורטל",
  "client_contact.add": "הוספת איש קשר לתיק הלקוח",
  "client_contact.update": "עדכון איש קשר בתיק הלקוח",
  "client_contact.remove": "הסרת איש קשר מתיק הלקוח",
  "client_organization.add": "הוספת ארגון לתיק הלקוח",
  "client_organization.remove": "הסרת ארגון מתיק הלקוח",
  "client_organization.update": "עדכון ארגון בתיק הלקוח",
  "client_source.add": "הוספת מקור למרשם המקורות",
  "client_source.confirm_with_client": "אישור מול הלקוח של פריטים ממקור של אנקורה",
  "client_file.questions_asked": "שאלות לתיק נשלחו ללקוח",
  "client_file.ask_client": "פריט נוסף לשאלות ללקוח או הוסר מהן",
  "client_file.question_snoozed": "שאלה ללקוח נדחתה לתאריך",
  "client_source.update": "עדכון מקור במרשם המקורות",
  "client_source.remove": "הסרת מקור ממרשם המקורות",
  "client_domain.add": "הוספת דומיין ללקוח",
  "client_domain.remove": "הסרת דומיין מהלקוח",
  "client_source_anchors.set": "עדכון עוגני מקורות של לקוח",
  "system_access.add": "הוספת מערכת למפת המערכות",
  "system_access.update": "עדכון מערכת במפת המערכות",
  "system_access.remove": "הסרת מערכת ממפת המערכות",
  "client_fact.add": "הוספת פריט לתיק הלקוח",
  "client_fact.supersede": "החלפת פריט בתיק הלקוח בגרסה חדשה",
  "client_fact.confirm": "אישור פריט בתיק הלקוח",
  "client_fact.add_sources": "הוספת מקור לפריט בתיק הלקוח",
  "client_fact.answer": "תשובה לשאלה פתוחה בתיק הלקוח",
  "client_fact.contradict": "רישום גרסה סותרת לפריט בתיק הלקוח",
  "client_fact.to_task": "פתיחת משימה משאלה פתוחה",
  "client_fact.dismiss_question": "שאלה פתוחה נסגרה כלא רלוונטית",
  "client_fact.close": "סגירת מידע זמני בתיק הלקוח",
  "client_fact.remove": "הסרת פריט מתיק הלקוח",
  "client_fact.restore": "פריט בתיק הלקוח חזר למה שהיה (ביטול הצעה)",
  "client_entity.add": "הוספת ישות משפטית ללקוח",
  "client_entity.update": "עדכון ישות משפטית של הלקוח",
  "client_entity.remove": "הסרת ישות משפטית של הלקוח",
  "knowledge_batch.propose": "הצעות חדשות לתיק הלקוח מ-Claude",
  "knowledge_batch.await_assignment": "שיחה ממתינה לשיוך ללקוח",
  "knowledge_batch.assign": "שיחה שויכה ללקוח",
  "knowledge_batch.discard": "שיחה שממתינה לשיוך הוסרה",
  "knowledge_proposal.approve": "אישור הצעה לתיק הלקוח",
  "knowledge_proposal.merge": "הוספת הצעה לפריט קיים בתיק",
  "knowledge_proposal.reject": "דחיית הצעה לתיק הלקוח",
  "knowledge_proposal.attach": "הצעה שכבר בתיק: המקור נוסף לפריט הקיים",
  "knowledge_proposal.handled": "הצעה למשימה נסגרה: כבר טופלה",
  "knowledge_proposal.expire": "הצעה למשימה פגה: חיכתה יותר מ-14 ימים בלי החלטה",
  "knowledge_proposal.retarget": "הצעה עברה לגרסה החדשה של הפריט",
  "knowledge_proposal.to_task": "הצעה לתיק הלקוח הפכה למשימה",
  "knowledge_proposal.revert": "ביטול הצעה שאושרה: הפריט הוסר מתיק הלקוח או חזר למה שהיה",
  "knowledge_proposal.auto_apply": "הצעה לתיק הלקוח נכנסה לתיק אוטומטית",
  "knowledge_proposal.auto_review": "פריט שנכנס לתיק אוטומטית נבדק וסומן תקין",
  "knowledge.auto_apply_switch": "הפעלה או כיבוי של כניסה אוטומטית לתיקי הלקוחות",
  "knowledge.auto_apply_pause": "כניסה אוטומטית נעצרה אחרי שגיאות: ההצעות חוזרות לאישור של אדם",
  "knowledge.auto_apply_lift": "מנהל החזיר לכניסה אוטומטית",
  "knowledge.auto_cell_auto_promote": "משבצת של הצעות עלתה לבד לכניסה אוטומטית, לפי הנתונים שלה",
  "knowledge.auto_cell_auto_demote": "משבצת של הצעות ירדה לבד לאישור של אדם, לפי הנתונים שלה או אחרי עצירה של הסוג",
  "knowledge.auto_cell_override": "מנהל קבע משבצת של הצעות: ידני תמיד, אוטומטי גם מתחת לרף, או לפי הכלל",
  "claude_usage.settings": "שינוי מושבים או סף בשימוש בקלוד",
  "system_issue.resolved": "סגירת תקלת מערכת",
  "system_issue.annotated": "הערה או קישור לתיקון על תקלת מערכת",
  "brain_metrics.weekly_email": "נשלח מייל שבועי של מדדי התיק",
  "request_type.add": "הוספת סוג פנייה לתיק הלקוח",
  "request_type.update": "עדכון סוג פנייה בתיק הלקוח",
  "request_type.remove": "הסרת סוג פנייה מתיק הלקוח",
  "client_policy.add": "הוספת כלל לתיק הלקוח",
  "client_policy.update": "עדכון כלל בתיק הלקוח",
  "client_policy.reopen": "שינוי בכלל שבתוקף, שחזר לאישור",
  "client_policy.approve": "אישור כלל של לקוח",
  "client_policy.internal_confirm": "אימות כלל בתיק הפנימי של אנקורה",
  "client_policy.approve_together": "אישור כמה כללים של לקוח יחד",
  "client_policy.retire": "ביטול כלל של לקוח",
  "client_policy.remove": "הסרת כלל מוצע מתיק הלקוח",
  "policy_exception.request": "בקשה לחריגה מכלל של לקוח",
  "policy_exception.approve": "אישור חריגה מכלל של לקוח",
  "policy_exception.reject": "דחיית בקשה לחריגה מכלל של לקוח",
  "policy_exception.withdraw": "משיכת בקשה לחריגה מכלל של לקוח",
  "process.add": "הוספת תהליך לתיק הלקוח",
  "process.update": "עדכון תהליך בתיק הלקוח",
  "process.field_not_applicable": "סימון שדה בתהליך כלא רלוונטי",
  "process.status": "השהיה, חידוש או ביטול של תהליך",
  "process.remove": "הסרת תהליך מתיק הלקוח",
  "process.dates": "קישור מועדים לתהליך",
  "process.rhythm": "עריכת הקצב של תהליך",
  "process.reconfirmed": "אישור שמסמך הנוהל עדיין נכון",
  "process.audit_prep": "הכנה לביקורת של נוהל",
  "process.kind": "שינוי סוג של תהליך (תהליך שרץ או הוראת עבודה)",
  "process.version_save": "שמירת טיוטה של נוהל",
  "process.version_discard": "ויתור על טיוטה של נוהל",
  "process.version_approve": "אישור נוהל",
  "process.translation_save": "שמירת תרגום של נוהל לאנגלית",
  "process.translation_approve": "אישור תרגום של נוהל",
  "process.document_export": "הורדת מסמך נוהל",
  "process.document_pack_export": "הורדת כל הנהלים של לקוח",
  "process.needs_review": "תהליך סומן כדורש סקירה",
  "process.review_cleared": "סימון הסקירה ירד מתהליך",
  "process.reviewed": "סימון שתהליך נסקר",
  "process.lesson": "הערה על נוהל אחרי ריצה",
  "process.lesson_applied": "הערה על נוהל נכנסה לנוהל",
  "process.lesson_dismissed": "הערה על נוהל לא נכנסה לנוהל",
  "process.run_open": "פתיחת ריצה של תהליך",
  // P8 (3.11.2026): noticing a new vendor in a task.
  "vendor_detection.create": "זיהוי של ספק חדש במשימה",
  "vendor_detection.existing": "ספק קיים: נרשם בריצה שלו",
  "vendor_detection.dismiss": "סימון שאין ספק חדש",
  "vendor_detection.open_run": "פתיחת ריצת P8 לספק חדש",
  "vendor_detection.auto_open": "פתיחה אוטומטית של ריצת P8 בלי תשובה",
  "process.stranger_test": "מבחן זר לתהליך",
  "process.stranger_answer": "תשובה לשאלה של מבחן הזר",
  "process.stranger_not_relevant": "שאלה של מבחן הזר סומנה כלא רלוונטית",
  "process.check": "בדיקה של תהליך שוטף",
  "client.rule_approvers": "שינוי מי מאשר חריגות ומידע רגיש אצל לקוח",
  "user.exception_approver": "שינוי הרשאת אישור חריגות ומידע רגיש",
  "user.comms_access": "שינוי הגישה למסך התקשורת",
  "client_narrative.save": "גרסה חדשה לטקסט בתיק הלקוח",
  "extraction_guide.propose": "הצעת גרסה להנחיות החילוץ",
  "extraction_guide.approve": "אישור גרסה של הנחיות החילוץ",
  "extraction_guide.reject": "דחיית גרסה של הנחיות החילוץ",
  "agent.create": "יצירת סוכן",
  "agent.draft_save": "שמירת טיוטה של סוכן",
  "agent.draft_discard": "ביטול טיוטה של סוכן",
  "agent.archive": "העברת סוכן לארכיון",
  "agent.process": "קישור סוכן לתהליך",
  "agent.categories": "שינוי הקטגוריות של סוכן",
  "agent_category.create": "יצירת קטגוריה לסוכנים",
  "agent_category.rename": "שינוי שם של קטגוריה לסוכנים",
  "agent_category.archive": "העברת קטגוריה של סוכנים לארכיון",
  "agent_category.restore": "שחזור קטגוריה של סוכנים מהארכיון",
  "agent.purpose": "עדכון תיאור של סוכן",
  "agent.slug": "שינוי המזהה של סוכן",
  "agent.submit": "שליחת גרסה של סוכן לאישור",
  "agent.approve": "אישור גרסה של סוכן",
  "agent.reject": "דחיית גרסה של סוכן",
  "agent.client_value": "קביעת ערך ללקוח בסוכן",
  "agent.addition_save": "שמירת טיוטה של תוספת ללקוח בסוכן",
  "agent.addition_submit": "שליחת תוספת ללקוח בסוכן לאישור",
  "agent.addition_discard": "ביטול טיוטה של תוספת ללקוח בסוכן",
  "agent.addition_approve": "אישור תוספת ללקוח בסוכן",
  "agent.addition_reject": "דחיית תוספת ללקוח בסוכן",
  "agent.install": "התקנת סוכן",
  "agent.uninstall": "הסרת התקנה של סוכן",
  "agent.update_accept": "עדכון התקנה של סוכן לגרסה חדשה",
  "agent.mark_faulty": "סימון גרסה של סוכן כתקולה",
  "agent.revert": "חזרה לגרסה קודמת של סוכן",
  "agent.installation_value": "שמירת ערך של התקנת סוכן",
  "agent.library_propose": "הצעת גרסה לקטע בספריית הסוכנים",
  "agent.library_approve": "אישור גרסה של קטע בספריית הסוכנים",
  "agent.library_reject": "דחיית גרסה של קטע בספריית הסוכנים",
  "agent.lesson_propose": "הצעת שינוי לסוכן מתוך ריצה",
  "agent.lesson_decide": "טיפול בהצעת שינוי לסוכן",
  "client_document.add": "צירוף מסמך לתיק הלקוח",
  "client_document.visibility": "שינוי חשיפת מסמך ללקוח",
  "client_document.kind": "שינוי סוג מסמך",
  "client_document.ai_excluded": "מסמך סומן בלי AI",
  "client_document.ai_included": "הסימון בלי AI הוסר ממסמך",
  "client_document.remove": "הסרת מסמך מתיק הלקוח",
  "client_document.read": "קריאת מסמך מתיק הלקוח דרך קלוד",
  "portal_summary.generate": "הפקת טיוטת סיכום חודשי",
  "portal_summary.approve": "אישור סיכום חודשי ללקוח",
  "portal_summary.discard": "ביטול טיוטת סיכום חודשי",
  "user.invite": "הזמנת משתמש",
  "user.invite.resent": "שליחת הזמנה מחדש",
  "user.role_status_change": "שינוי תפקיד/סטטוס",
  "user.client_access_change": "שינוי גישה ללקוחות",
  "user.logout_all_sessions": "ניתוק כל ההתחברויות",
  "user.personal_email_change": "שינוי מייל פרטי",
  "user.portal_identity_change": "שינוי השם בפורטל הלקוח",
  // Employee agreements.
  "agreement.sign": "חתימה על מסמך של איש צוות",
  "agreement.link_issued": "שליחת קישור לחתימה על הצהרת מחיקה",
  "agreement.pdf_recorded": "רישום חתימה ב-PDF",
  "agreement.blank_issued": "הורדת טופס הסכם לחתימה",
  "agreement.upload_code_issued": "יצירת קוד להעלאת PDF חתום",
  "agreement.pdf_upload_dismissed": "דחיית PDF חתום שהועלה",
  "agreement.pdf_uploaded": "העלאת PDF חתום בקישור",
  // Employee lifecycle.
  "employee_lifecycle.task_opened": "פתיחת משימת קליטה או עזיבה",
  "employee_lifecycle.trigger_failed": "כשל בפתיחת משימת קליטה או עזיבה",
  "employee.passkeys_removed": "הסרת passkeys בהשעיה",
  "employee.step_up_revoked": "סגירת חלונות אימות בהשעיה",
  "employee.sign_links_expired": "ביטול קישורי חתימה בהשעיה",
  "client.create": "יצירת לקוח",
  "client.settings_change": "עדכון הגדרות לקוח",
  "client.ai_excluded": "לקוח סומן בלי AI",
  "client.ai_included": "הסימון בלי AI הוסר מלקוח",
  "client.subprocessor_notice": "עדכון התחייבות לעדכון יזום על תת-מעבד",
  "client.communication_locale": "שינוי שפת התקשורת עם הלקוח",
  "client.archive": "העברת לקוח לארכיון",
  "client.restore": "שחזור לקוח מהארכיון",
  "client.onboarding_discard": "מחיקת לקוח בהקמה",
  "client.activate": "הפעלת לקוח בסוף ההקמה",
  "client.no_special_rules": "אישור שאין ללקוח כללים מיוחדים",
  "category.create": "יצירת קטגוריה",
  "category.update": "עדכון קטגוריה",
  "category.archive": "העברת קטגוריה לארכיון",
  // Phase 2 (spec 16.1: "Create/Edit/Delete TimeEntry") - covers both
  // timer start/stop and manual entries; the entry's own source/before-
  // after JSON (visible via the entry detail) distinguishes which.
  "time_entry.create": "יצירת דיווח זמן",
  "time_entry.update": "עדכון דיווח זמן",
  "time_entry.delete": "מחיקת דיווח זמן",
  "time_entry.restore": "שחזור דיווח זמן",
  // Phase 3 (spec 8: בנק שעות + מדיניות חיוב).
  "billing_policy.create": "יצירת מדיניות חיוב",
  "billing_policy.update": "עדכון מדיניות חיוב",
  "hour_bank.open_cycle": "פתיחת מחזור בנק שעות",
  "hour_bank.load_package": "טעינת חבילת שעות",
  "hour_bank.closed_override": "שינוי בחבילה או מחזור סגורים (עקיפה של מנהל)",
  "hour_bank.adjustment.create": "התאמה ידנית לבנק שעות",
  // Phase 4 (spec 9/16.1: "Alert rule change").
  "alert_rule.create": "יצירת כלל התראה",
  "alert_rule.create_default": "יצירת כלל התראה (ברירת מחדל)",
  "alert_rule.update": "עדכון כלל התראה",
  "alert_rule.delete": "מחיקת כלל התראה",
  "email_delivery.retry": "ניסיון שליחה חוזר להתראה",
  "alert_event.resolve": "סימון התראה כטופלה",
  "alert_event.reopen": "פתיחה מחדש של התראה",
  "alert_event.auto_close": "סגירה אוטומטית של התראות",
  "report_schedule.create": "יצירת דוח מתוזמן",
  "report_schedule.update": "עדכון דוח מתוזמן",
  "report_schedule.delete": "מחיקת דוח מתוזמן",
  "report_schedule.sent": "שליחת דוח מתוזמן",
  // Phase 9 gap-fix (spec §11): Tasks/Profile self-service actions.
  "task.create": "יצירת משימה",
  "task.status_change": "שינוי סטטוס משימה",
  "task.client_approval": "תיעוד אישור של הלקוח בשלב של ריצה",
  "task.evidence_link": "קישור לראיה בשלב של ריצה",
  "task.process_link": "סימון משימה כריצה של תהליך",
  "task.shared": "שליחת משימה לעמית מהמספר או מהתיבה של השולח",
  "task.approve": "אישור משימה",
  "task.comment": "הערה על משימה",
  "task.comment_delete": "מחיקת הערה על משימה",
  "task.portal_note_add": "שורה ללקוח בפורטל על משימה",
  "task.portal_note_remove": "הסרת שורה ללקוח מהפורטל",
  "whatsapp_poc.messages_to_task": "הודעות וואטסאפ שצורפו למשימה",
  // Tasks phase 5. Written once per step, by the server, when the task
  // above it is closed. Named for what a person reading the log needs to
  // know: this step did not close on its own.
  "task.step_closed_with_parent": "סגירת שלב עם המשימה שמעליו",
  // Tasks phase 5: a procedure from the SOP book was applied to a task.
  // Worth its own line rather than being inferred from a burst of
  // creations, because "האם עבדנו לפי הנוהל" is a question somebody asks
  // about a specific task months later.
  "task.template_applied": "החלת נוהל על משימה",
  "task.steps_removed": "הסרת שלבים ממשימה",
  // "קדם עם קלוד" (10.10.2026): the work plan of a task.
  "task.plan_saved": "שמירת תוכנית עבודה",
  "task.plan_approved": "אישור תוכנית עבודה",
  "task.plan_steps_applied": "הפיכת תוכנית עבודה לשלבים",
  "task.advance_prompt_copied": "העתקת פרומט \"קדם עם קלוד\"",
  // 25.9.2026, Ariel's rule: nothing reaches a client unless a person
  // sent it. This line is the other half of that rule - a message a
  // person sent is a message the product can account for later.
  "client.message_sent": "הודעה נשלחה ללקוח",
  "task.blocked": "המשימה ממתינה",
  "task.unblocked": "ההמתנה הסתיימה",
  "task.ai_excluded": "המשימה סומנה בלי AI",
  "task.ai_included": "הסימון בלי AI הוסר ממשימה",
  "profile.password_change": "החלפת סיסמה עצמית",
  // Claude (MCP) grants, both directions: the consent endpoint has
  // recorded "granted" since Phase 15, revoking is new in Phase 4.
  "mcp.oauth.granted": "אישור חיבור Claude",
  "mcp_grant.revoke": "ניתוק חיבור Claude",
  "mcp_grant.revoke_all": "ניתוק כל חיבורי Claude של משתמש",
  "profile.timezone_update": "עדכון אזור זמן",
  "profile.locale_update": "עדכון שפת הממשק",
  "task.update": "עדכון משימה",
  "task.close_covered_by_process": "סגירת משימה שתהליך מכסה",
  "task.auto_create_from_important_date": "יצירת משימה אוטומטית ממועד חשוב",
  "profile.name_update": "עדכון שם תצוגה",
  "profile.whatsapp_update": "עדכון מספר וואטסאפ",
  "profile.notification_preference_update": "עדכון העדפת התראות",
  // Phase 10 (מועדים חשובים) and its reminder rules - audited since they
  // shipped, unlabelled until this pass.
  "important_date.create": "יצירת מועד חשוב",
  "important_date.update": "עדכון מועד חשוב",
  "important_date.calendar": "מועד עבר ללוח ימי העבודה של התהליך שלו",
  "important_date.status_change": "שינוי סטטוס מועד חשוב",
  "important_date.snooze": "דחיית מועד חשוב",
  "important_date.delete": "מחיקת מועד חשוב",
  "important_date.auto_create_holiday": "יצירת מועד אוטומטית מלוח חגים",
  "holiday_calendar_subscription.update": "עדכון מנוי ללוח חגים",
  "reminder_rule.create": "יצירת כלל תזכורת",
  "reminder_rule.delete": "מחיקת כלל תזכורת",
  // Phase 11: the nightly data export, recorded so a missing backup is
  // visible here and not only in a mailbox.
  "backup.nightly_export.sent": "שליחת גיבוי יומי",
  // Weekly snapshot of the site's source code to Drive. The failure gets its
  // own row so a missing week shows up here, not only in Vercel's logs.
  "backup.code_snapshot.sent": "גיבוי שבועי של קוד האתר",
  "backup.code_snapshot.upload_failed": "גיבוי שבועי של קוד האתר נכשל",
  // Credentials vault (6.10.2026). Every reveal, every refused reveal and
  // every failed "verify it's you" is a row here, by design.
  "credential.create": "הוספת גישה למערכת",
  "credential.update": "עדכון גישה למערכת",
  "credential.delete": "מחיקת גישה למערכת",
  "credential.reveal": "צפייה בפרטי גישה",
  "credential.reveal_denied": "ניסיון צפייה בפרטי גישה שנחסם",
  "credential.use_by_connection": "שימוש בפרטי גישה בידי חיבור של נוהל",
  "connection.add": "חיבור מערכת של לקוח לנהלים",
  "connection.revoke": "ניתוק מערכת של לקוח מהנהלים",
  "connection.test": "בדיקת חיבור של לקוח",
  "connection.reconnect": "חיבור מחדש של מערכת של לקוח",
  "connection.mail_read": "קריאה מתיבת הדואר של לקוח",
  "connection.mail_write": "כתיבה בתיבת הדואר של לקוח",
  "connection.calendar_read": "קריאה מהיומן של לקוח",
  "connection.calendar_write": "כתיבה ביומן של לקוח",
  "connection.mailbox_access_grant": "הוספת עובד לגישה לתיבת דואר של לקוח",
  "connection.mailbox_access_change": "שינוי רמת גישה לתיבת דואר של לקוח",
  "connection.mailbox_access_revoke": "הסרת עובד מהגישה לתיבת דואר של לקוח",
  "credential.stepup_failed": "אימות זהות שנכשל",
  "credential.exposure_report": "הפקת דוח גישות שנצפו",
  "vault.rewrap": "העברת הכספת למפתח חדש",
  "passkey.create": "הוספת passkey",
  "passkey.delete": "הסרת passkey",
  "passkey.reset": "איפוס passkeys בידי מנהל",
  "passkey.link_code": "הפקת קוד להוספת מכשיר",
  "passkey.link_code_used": "הוספת מכשיר בקוד ממכשיר מחובר",
  "passkey.link_code_failure": "קוד שגוי בהוספת מכשיר",
  "whatsapp_poc.message_sent": "שליחת הודעת WhatsApp ממסך הבדיקה",
  "whatsapp_poc.recording_transcribed": "שליחת הקלטת שיחה לתמלול",
  "whatsapp_poc.voice_note_transcribed": "שליחת הודעה קולית ב-WhatsApp לתמלול",
  "call_recording.retention_sweep": "מחיקת הקלטות שיחה לפי זמן השמירה",
  "call_recording.manual_import": "ייבוא הקלטות שאלוהה שלחה ידנית",
  "comms_channel.connected": "חיבור מספר WhatsApp לשמירה",
  "comms_channel.reconnected": "חיבור מחדש של מספר WhatsApp",
  "comms_channel.excluded_viewers_updated": "עריכת מי לא רואה שיחות ממספר WhatsApp",
  "comms_channel.extraction_updated": "שינוי קריאת החילוץ האוטומטי במספר WhatsApp",
  "comms_channel.store_started": "התחלת שמירה של שיחות WhatsApp",
  "comms_channel.owner_changed": "שינוי הבעלים של מספר WhatsApp",
  "comms_block.requested": "בקשה לא לשמור שיחות עם מספר",
  "comms_block.approved": "חסימת מספר משמירה, ומחיקת מה שנשמר ממנו",
  "comms_block.rejected": "דחיית בקשת חסימה",
  "comms_block.revoked": "ביטול חסימת מספר",
  "mail_channel.connected": "חיבור תיבת דואר לסריקה",
  "mail_channel.reused": "חיבור תיבת דואר של לקוח לסריקה דרך החיבור הקיים",
  "mail_channel.reconnected": "חיבור מחדש של תיבת דואר",
  "mail_channel.kind_chosen": "בחירה של מי תיבת הדואר",
  "mail_channel.scan_started": "הפעלת סריקה של תיבת דואר",
  "mail_channel.extraction_updated": "שינוי חילוץ הידע מתיבת דואר",
  "mail_channel.owner_changed": "שינוי הבעלים של תיבת דואר",
  "mail_block.requested": "בקשה לא לקרוא כתובת בתיבת דואר",
  "mail_block.approved": "\"לא לקרוא\" בתיבת דואר, ומחיקת מה שנרשם",
  "mail_block.rejected": "דחיית בקשת \"לא לקרוא\"",
  "mail_block.revoked": "ביטול \"לא לקרוא\" בתיבת דואר",
  "task.mail_wait_started": "מעקב אחרי תשובה למייל במשימה",
  "task.mail_wait_stopped": "הפסקת מעקב אחרי תשובה למייל",
  "task.mail_wait_rescheduled": "שינוי מועד התזכורת לתשובה למייל",
  "task.mail_reminder_sent": "שליחת תזכורת במייל",
  "task.unblocked_by_reply": "הגיעה תשובה במייל, והמשימה כבר לא ממתינה",
  "mail_thread.extraction_read": "קריאת שרשור מייל לחילוץ ידע",
  "mail_thread.extraction_attachment": "קריאת קובץ מצורף ממייל לחילוץ ידע",
  "comms_whatsapp.retention_sweep": "מחיקת שיחות WhatsApp לפי זמן השמירה",
  "comms_group.assigned": "שיוך קבוצת WhatsApp ללקוח",
  "comms_engagement_end.sweep": "מחיקת שיחות והקלטות של לקוח שההתקשרות איתו הסתיימה",
  "comms_export.downloaded": "ייצוא שיחות והקלטות של לקוח",
  // The blog on the Ankora MCP (28.11.2026).
  "blog_post.save": "שמירת פוסט בבלוג דרך קלוד",
  "blog_post.publish": "פרסום פוסט בבלוג דרך קלוד",
  "blog_post.unpublish": "הורדת פוסט מהבלוג דרך קלוד",
  "blog_image.upload": "העלאת תמונה לבלוג דרך קלוד",
};

// App redesign (handoff README, screen 14 "יומן פעולות"): "שורה: תג סוג
// (יצירה/עריכה/מחיקה/הרשאות/התחברות/כשלון)" - derives one of those six
// kinds from the action string's own naming convention (verified against
// every action key in ACTION_LABEL above) rather than adding a parallel
// "kind" column to the schema.
export type AuditKind = "failure" | "reveal" | "report" | "login" | "access" | "delete" | "create" | "edit";

/// The row's tag. Returns a kind, not words: the screen words it from
/// `auditLog.kinds.<kind>` in the reader's language.
export function classifyAction(action: string): { kind: AuditKind; tone: "green" | "amber" | "gray" | "red" } {
  if (action.includes("failure") || action.endsWith("_failed") || action.endsWith("_denied"))
    return { kind: "failure", tone: "red" };
  // A secret was shown to someone. Not an edit, and the one row an admin
  // reading this screen most needs to be able to pick out.
  if (action.endsWith(".reveal")) return { kind: "reveal", tone: "amber" };
  if (action.endsWith("_report")) return { kind: "report", tone: "gray" };
  if (action.startsWith("login.") || action === "logout" || action.includes("logout_all_sessions"))
    return { kind: "login", tone: "gray" };
  if (
    action.includes("role_status_change") ||
    action.includes("client_access_change") ||
    action.includes("invite") ||
    // Giving or revoking a credential is an access change, not an edit -
    // without this both would fall through to the generic "עריכה" tag
    // and read as routine on a screen an admin scans for exactly these
    // events.
    action.includes(".revoke") ||
    action.includes(".granted")
  )
    return { kind: "access", tone: "amber" };
  if (action.includes(".delete") || action.includes(".archive")) return { kind: "delete", tone: "red" };
  if (action.includes(".create") || action.includes(".requested")) return { kind: "create", tone: "green" };
  return { kind: "edit", tone: "amber" };
}

/// What the audit screen's search box looks in.
///
/// Ariel, 26.9.2026: "צריך להכיר את השם באנגלית וזה מחפש רק בשדה הזה".
/// The box matched only the raw action key (`task.create`), which is not
/// what the screen shows: the screen shows "יצירת משימה", a person's name,
/// a client and a short id. So it now looks in all of them:
///
///   - the action key, as before, for anyone who knows it;
///   - the Hebrew label: every key whose label contains the words typed,
///     so "משימה" finds task.create, task.update and the rest, and the
///     English label the same way;
///   - who did it, by name or email;
///   - the client;
///   - the entity, by type or by id, with a leading "#" dropped so the
///     short id copied off the screen ("#z2o1de") finds its row.
///
/// Shared by the screen and the CSV export, so the file always holds the
/// rows the screen showed.
export function auditSearchWhere(raw: string) {
  const q = raw.trim();
  if (!q) return {};
  const contains = { contains: q, mode: "insensitive" as const };
  const idQuery = q.replace(/^#/, "");
  // ADR 0006: the English labels too, so a reader of the English screen
  // finds a row by the words that screen shows. The export runs the same
  // search, so the file still holds the rows the screen showed.
  const englishLabels = en.auditLog.actions as Record<string, string>;
  const lower = q.toLowerCase();
  const labelled = Object.entries(ACTION_LABEL)
    .filter(([action, label]) => label.includes(q) || englishLabels[actionMessageKey(action)]?.toLowerCase().includes(lower))
    .map(([action]) => action);
  return {
    OR: [
      { action: contains },
      ...(labelled.length > 0 ? [{ action: { in: labelled } }] : []),
      { actor: { name: contains } },
      { actor: { email: contains } },
      { client: { name: contains } },
      { entityType: contains },
      ...(idQuery ? [{ entityId: { contains: idQuery, mode: "insensitive" as const } }] : []),
    ],
  };
}
