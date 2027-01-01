"use strict";
(() => {
  const SESSION_KEY = "aivanta.superadmin.token.v1";
  const LANG_KEY = "aivanta_lang";
  const ICONS = {
    overview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    workspaces: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/></svg>',
    subscriptions: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>',
    finance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
    "ai-costs": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg>',
    "social-accounts": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/></svg>',
    "content-publishing": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>',
    "system-health": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
    "audit-logs": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'
  };
  const DICT = {
    en: {
      "mfa.heading": "Two-factor authentication",
      "mfa.enrollDesc": "To open Super Admin, connect an authenticator app such as Google Authenticator or Microsoft Authenticator.",
      "mfa.enroll": "Connect authenticator app",
      "mfa.scan": "Scan the QR code with your authenticator app, or enter the setup key manually. Then enter the six-digit code.",
      "mfa.secret": "Setup key",
      "mfa.qr": "Authenticator QR code",
      "mfa.code": "Six-digit code",
      "mfa.verify": "Verify code",
      "mfa.verifyDesc": "Enter the six-digit code from your authenticator app to continue.",
      "mfa.unsupported": "Your account uses another verification method. Use a TOTP authenticator for Super Admin.",
      "mfa.cancel": "Sign out and return",
      "mfa.invalid": "The verification code is incorrect or has expired. Try again.",
      "mfa.unavailable": "Two-factor authentication is currently unavailable. Try again later.",
      "mfa.required": "Two-factor authentication is required.",
      "err.auditUnavailable": "The audit log is unavailable. The request was stopped.",
      "err.auditIncomplete": "The change was applied, but the audit record could not be completed. Refresh the page before trying again.",
      "err.serverFailed": "The request could not be completed. Try again.",
      "gate.subtitle": "Super Admin Control Center", "gate.heading": "Owner Authentication",
      "gate.desc": "Private platform-wide command center. Access is restricted and verified server-side on every request.",
      "gate.email": "Email address", "gate.password": "Password", "gate.submit": "Sign in to Control Center",
      "gate.notice": "Public registration is disabled. All access attempts are logged.",
      "nav.overview": "Overview", "nav.users": "Users", "nav.workspaces": "Workspaces", "nav.subscriptions": "Subscriptions",
      "nav.finance": "Revenue & Finance", "nav.ai-costs": "AI Usage & Costs", "nav.social-accounts": "Social Accounts",
      "nav.content-publishing": "Content & Publishing", "nav.system-health": "System Health", "nav.audit-logs": "Audit Logs",
      "nav.settings": "Settings", "nav.logout": "Sign out",
      "common.refresh": "Refresh", "common.unavailable": "Unavailable", "common.noData": "No records found.",
      "quality.title": "Data quality warning",
      "quality.authIncomplete": "The Auth user directory is incomplete; user totals and lookup results may be partial.",
      "quality.queryErrors": "{count} data source query(s) failed. Some totals or lists may be incomplete.",
      "common.loading": "Loading platform data…", "common.prev": "Previous", "common.next": "Next", "common.close": "Close", "common.save": "Save",
      "doc.title": "AIVANTA — Super Admin Control Center",
      "brand.role": "Super Admin",
      "top.subtitle": "Platform-wide live telemetry",
      "aria.authGate": "Super Admin authentication", "aria.language": "Language", "aria.nav": "Super Admin navigation",
      "aria.closeNav": "Close navigation", "aria.openNav": "Open navigation", "aria.dialog": "Details", "aria.chart": "Financial performance chart",
      "session.expires": "Expires: {date}",
      "common.yes": "Yes", "common.no": "No", "common.enabled": "Enabled", "common.disabled": "Disabled",
      "common.none": "None", "common.filter": "Filter", "common.local": "local", "schedule.hourly": "hourly", "month.1": "Jan", "month.2": "Feb", "month.3": "Mar", "month.4": "Apr", "month.5": "May", "month.6": "Jun", "month.7": "Jul", "month.8": "Aug", "month.9": "Sep", "month.10": "Oct", "month.11": "Nov", "month.12": "Dec",
      "page.users": "Page {page} of {pages} ({total} users)",
      "page.workspaces": "Page {page} of {pages} ({total} workspaces)",
      "err.invalidCredentials": "Invalid email or password.",
      "err.sessionExpired": "Your session has expired or you are not authorized. Please sign in again.",
      "err.unauthorized": "You are not authorized.",
      "err.requestFailed": "The request failed (code {status}).",
      "err.loadSection": "Could not load this section.",
      "err.tooManyAttempts": "Too many failed attempts. Please try again later.",
      "err.authConfig": "Server sign-in is not configured.",
      "err.userNotFound": "User not found.",
      "err.userIdRequired": "A user ID is required.",
      "err.workspaceRequired": "A workspace is required.",
      "err.invalidPlan": "Invalid plan. Choose a plan from the billing catalog.",
      "err.invalidSubStatus": "Invalid subscription status.",
      "err.reasonRequired": "A reason of at least 3 characters is required for the audit log.",
      "err.cannotSuspendSelf": "The Super Admin cannot suspend their own account.",
      "err.invalidAccountStatus": "Account status must be suspended or active.",
      "err.invalidExpenseCategory": "Invalid expense category.",
      "err.providerRequired": "Provider is required.",
      "err.invalidAmount": "Enter a valid amount of 0 or more.",
      "err.invalidDate": "The date must be in YYYY-MM-DD format.",
      "err.unsupportedAction": "This action is not supported.",
      "err.methodNotAllowed": "This request method is not allowed.",
      "err.invalidPayload": "The request data is invalid.",
      "err.registrationDisabled": "Public registration is disabled for Super Admin.",
      "err.unknownSection": "Unknown section.",
      "status.online": "Online", "status.active": "Active", "status.connected": "Connected", "status.paid": "Paid",
      "status.published": "Published", "status.succeeded": "Succeeded", "status.operational": "Operational", "status.success": "Success",
      "status.actual": "Actual", "status.recently_active": "Recently active", "status.trialing": "Trial", "status.pending": "Pending",
      "status.expiring": "Expiring", "status.queued": "Queued", "status.processing": "Processing", "status.partial_data": "Partial data",
      "status.unconfirmed": "Unconfirmed", "status.suspended": "Suspended", "status.failed": "Failed", "status.error": "Error",
      "status.denied": "Denied", "status.cancelled": "Cancelled", "status.canceled": "Cancelled",
      "status.reauthorization_required": "Reconnect required", "status.degraded": "Degraded", "status.offline": "Offline",
      "status.inactive": "Inactive", "status.free": "Free", "status.scheduled": "Scheduled", "status.draft": "Draft",
      "status.complete": "Complete", "status.unavailable": "Unavailable", "status.ok": "OK", "status.warn": "Warning",
      "status.past_due": "Past due", "status.expired": "Expired", "status.refunded": "Refunded", "status.rendering": "Rendering",
      "status.settled": "Settled", "status.unknown": "Unknown", "status.archived": "Archived",
      "role.owner": "Owner", "role.admin": "Admin", "role.member": "Member", "role.editor": "Editor", "role.viewer": "Viewer",
      "plan.free": "FREE ($0/mo)", "plan.starter": "STARTER ($49/mo)", "plan.growth": "GROWTH ($99/mo)", "plan.business": "BUSINESS ($249/mo)",
      "workspace.none": "No workspace",
      "overview.presencePending": "Online-user tracking is not active yet: the presence table has not been created in the database.",
      "overview.totalUsers": "Total registered users",
      "overview.newUsers": "+{today} today · +{week} in 7 days",
      "overview.online": "Currently online (last 5 min)",
      "overview.recentlyActive": "Recently active (last 30 min): {count}",
      "overview.activeUsers": "Active users (day / week / month)",
      "overview.activeUsersMeta": "Based on activity and sign-ins",
      "overview.workspaces": "Workspaces (active / inactive)",
      "overview.workspacesMeta": "All workspaces on the platform",
      "overview.connectedSocial": "Connected social accounts",
      "overview.totalAccounts": "Total accounts: {count}",
      "overview.scheduledPosts": "Scheduled posts",
      "overview.postsMeta": "Published: {published} · Failed: {failed}",
      "overview.activeAgents": "Active AI agents",
      "overview.agentsMeta": "Across all workspaces",
      "overview.byPlan": "Workspaces by subscription plan",
      "overview.onlineUsers": "Online users and live activity",
      "overview.noOnline": "No users are online right now (active in the last 5 min).",
      "overview.suspicious": "Suspicious sign-ins and failed jobs",
      "overview.noSuspicious": "No failed jobs or suspicious sign-in attempts recorded.",
      "overview.recentRegistrations": "Recent registrations and sign-ins",
      "overview.recentPayments": "Recent payments and publishing",
      "overview.noPayments": "No payment orders recorded yet.",
      "users.searchPlaceholder": "Search by name, email, ID or workspace…",
      "users.allPlans": "All plans", "users.allStatuses": "All statuses", "users.allPresence": "All activity",
      "users.online5": "Online (last 5 min)", "users.recentlyActive": "Recently active", "users.offline": "Offline",
      "users.active": "Active", "users.suspended": "Suspended", "users.unconfirmed": "Unconfirmed",
      "th.user": "User", "th.presence": "Activity", "th.planStatus": "Plan / status", "th.workspace": "Workspace",
      "th.social": "Social", "th.posts": "Posts", "th.aiUsage": "AI usage", "th.payments": "Payments", "th.account": "Account", "th.actions": "Actions",
      "users.profile": "Profile", "users.plan": "Plan", "users.suspend": "Suspend", "users.reactivate": "Reactivate",
      "detail.registered": "Registered: {date}",
      "detail.workspaces": "Workspaces ({count})", "detail.noWorkspaces": "No workspaces",
      "detail.social": "Connected social accounts ({count})",
      "detail.payments": "Payment history ({count})", "detail.noPayments": "No payment records",
      "sub.title": "Change workspace subscription",
      "sub.desc": "This change is checked on the server and recorded in the Super Admin audit log.",
      "sub.plan": "Plan (billing catalog)", "sub.status": "Status",
      "sub.reason": "Reason for the audit log (required)", "sub.reasonPlaceholder": "e.g., Manual upgrade approved by the owner",
      "sub.confirm": "Confirm subscription change",
      "substatus.active": "Active", "substatus.trialing": "Trial", "substatus.cancelled": "Cancelled", "substatus.inactive": "Inactive",
      "toggle.suspendTitle": "Suspend user account", "toggle.reactivateTitle": "Reactivate user account",
      "toggle.target": "User: {email}. This action is recorded in the Super Admin audit log.",
      "toggle.reason": "Reason for confirmation (required)", "toggle.reasonPlaceholder": "Write the exact reason for the audit log",
      "toggle.confirmSuspend": "Confirm suspension", "toggle.confirmReactivate": "Confirm reactivation",
      "th.slug": "Slug", "th.status": "Status", "th.plan": "Plan", "th.members": "Members", "th.created": "Created",
      "subs.catalog": "Plan prices are read only from the billing catalog ({source}). Live payments enabled: {live}.",
      "subs.conversion": "Paid conversion rate", "subs.conversionMeta": "Active paid / all workspaces",
      "subs.churn": "Subscription churn", "subs.churnMeta": "Cancelled / subscriptions that were ever paid",
      "th.monthlyPrice": "Monthly price", "th.activation": "Activation", "th.subscribers": "Subscribers", "th.active": "Active",
      "th.trial": "Trial", "th.cancelled": "Cancelled", "th.verifiedRevenueUsd": "Verified revenue (USD)",
      "subs.notInCatalog": "Not in catalog",
      "finance.missingSources": "Some cost or billing sources are missing (only real records are shown, nothing is estimated):",
      "finance.missing.storage": "Storage costs (no verified entries recorded)",
      "finance.missing.infrastructure": "Infrastructure/hosting costs (no verified entries recorded)",
      "finance.missing.recurring": "Verified recurring USD subscription billing (live payments are off or there are no active paid periods)",
      "finance.missing.uzsRate": "UZS to USD exchange rate (UZS revenue is shown separately and never estimated)",
      "finance.totalRevenue": "Verified total revenue (USD)", "finance.uzsSeparate": "UZS separately: {amount} UZS",
      "finance.mrr": "Verified MRR", "finance.mrrMeta": "From active paid billing periods",
      "finance.arr": "Verified ARR",
      "finance.arrFormula": "Verified MRR × 12 (from active verified paid billing periods)",
      "finance.arrNoPeriods": "No active verified recurring USD payment periods recorded yet.",
      "finance.arrDisabled": "Live recurring payments are disabled and there are no active verified recurring USD payment periods.",
      "finance.revenuePeriods": "Revenue (today / 7 days / month)",
      "finance.revenuePeriodsMeta": "7 days: {week} · Month: {month}",
      "finance.aiCosts": "AI provider costs", "finance.aiCostsMeta": "Settled: {settled} · Uncertain: {uncertain}",
      "finance.videoCosts": "Video rendering costs", "finance.videoCostsMeta": "Recorded video rendering events",
      "finance.storageInfra": "Storage / infrastructure", "finance.storageInfraMeta": "Storage: {storage} · Infrastructure: {infra}",
      "finance.grossProfit": "Gross profit", "finance.grossProfitMeta": "Net verified revenue − direct costs",
      "finance.netProfit": "Net profit / loss", "finance.netProfitMeta": "Net verified revenue − all recorded expenses",
      "finance.paymentsHealth": "Payment health", "finance.paidFailed": "{paid} paid / {failed} failed",
      "finance.paymentsMeta": "Refunds: {refunds} · Outstanding: {outstanding}",
      "finance.chartTitle": "Financial performance over time",
      "finance.chartSub": "Verified USD revenue vs recorded costs vs net profit/loss",
      "finance.recordExpense": "+ Record expense",
      "period.daily": "Daily", "period.weekly": "Weekly", "period.monthly": "Monthly", "period.yearly": "Yearly",
      "chart.revenue": "Revenue", "chart.costs": "Costs",
      "chart.legendRevenue": "Verified revenue (USD)", "chart.legendCosts": "Recorded costs (USD)", "chart.legendProfit": "Net profit / loss (USD)",
      "finance.byPlan": "Verified revenue by plan", "finance.byWorkspace": "Verified revenue by workspace",
      "finance.noWorkspacePayments": "No verified workspace payments yet.",
      "th.paidOrders": "Paid orders", "th.usdRevenue": "USD revenue", "th.uzsRevenue": "UZS revenue", "th.orders": "Orders",
      "finance.formulas": "How the figures are calculated",
      "formula.verified_revenue": "Verified revenue", "formula.verified_revenue.expr": "Sum of paid USD payment orders",
      "formula.net_verified_revenue": "Net verified revenue", "formula.net_verified_revenue.expr": "Verified revenue − verified refunds",
      "formula.direct_cogs": "Direct costs", "formula.direct_cogs.expr": "AI costs + video rendering costs + direct operational expenses",
      "formula.gross_profit": "Gross profit", "formula.gross_profit.expr": "Net verified revenue − direct costs",
      "formula.net_profit": "Net profit", "formula.net_profit.expr": "Net verified revenue − all recorded operational and AI expenses",
      "formula.mrr": "MRR (monthly recurring revenue)", "formula.mrr.expr": "Sum of verified paid USD orders for 30-day periods that cover today",
      "formula.arr": "ARR (annual recurring revenue)", "formula.arr.expr": "Verified MRR × 12 (shown only when verified recurring billing periods exist)",
      "expense.title": "Record a verified operational expense",
      "expense.category": "Category", "expense.provider": "Provider / vendor", "expense.providerPlaceholder": "e.g., Supabase, Netlify, OpenAI",
      "expense.amount": "Amount (USD)", "expense.date": "Date", "expense.desc": "Description / invoice reference", "expense.descPlaceholder": "Invoice number or note",
      "expcat.storage": "Storage", "expcat.infrastructure": "Infrastructure / hosting", "expcat.ai_provider": "AI provider",
      "expcat.video_rendering": "Video rendering", "expcat.payment_fees": "Payment fees", "expcat.other": "Other operational",
      "ai.settled": "Settled AI cost (USD)", "ai.settledMeta": "Verified actual cost events",
      "ai.uncertain": "Uncertain reserved (USD)", "ai.uncertainMeta": "Waiting for settlement",
      "ai.tokens": "Total tokens", "ai.tokensMeta": "In: {input} · Out: {output}",
      "ai.agentsMeta": "Total cost events: {count}",
      "ai.breakdown": "Cost breakdown by provider and model",
      "th.provider": "Provider", "th.model": "Model", "th.events": "Events", "th.settledUsd": "Settled USD", "th.uncertainUsd": "Uncertain USD",
      "th.inputTokens": "Input tokens", "th.outputTokens": "Output tokens",
      "social.summary": "Connected platforms summary",
      "th.platform": "Platform", "th.client": "Client", "th.lastVerified": "Last verified", "th.error": "Error",
      "content.totalPosts": "Total posts", "content.publishedPosts": "Published posts", "content.failedPubs": "Failed publications",
      "content.videoQueue": "Video rendering queue", "content.totalBatches": "Total batches: {count}",
      "content.recent": "Recent publications",
      "th.id": "ID", "th.scheduledFor": "Scheduled for", "th.publishedAt": "Published at",
      "health.backend": "Backend API", "health.database": "Supabase database", "health.latency": "Query latency: {ms} ms",
      "health.deploy": "Netlify deploy", "health.deployMeta": "Branch: {branch} · Site: {site}",
      "health.failedJobs": "Failed automation jobs", "health.recentRuns": "Recent runs: {count}",
      "health.queueActive": "{count} active", "health.queueMeta": "Failed: {failed} · Total: {total}",
      "health.storageAssets": "Storage assets", "health.assets": "{count} assets", "health.byteMetering": "Byte metering: {status}",
      "health.social": "Social integration health",
      "health.connected": "Connected", "health.expiring": "Expiring tokens", "health.reauth": "Reconnect required", "health.errorState": "Error state",
      "health.workers": "Scheduled workers and database readiness",
      "health.presenceTable": "Online-user tracking table", "health.auditTable": "Audit log table",
      "audit.pending": "The audit log is not active yet: its table has not been created in the database.",
      "th.timestamp": "Time", "th.actor": "Actor", "th.action": "Action", "th.target": "Target", "th.outcome": "Outcome", "th.details": "Details",
      "settings.policy": "Super Admin security policy (read-only)",
      "settings.ownerEmail": "Authorized owner email",
      "settings.publicRegistration": "Public Super Admin registration",
      "settings.sessionLifetime": "Maximum session lifetime", "settings.hours": "{count} hours",
      "settings.lockout": "Brute-force lockout", "settings.lockoutValue": "{failures} failures / {minutes} min",
      "settings.requireFlag": "Require the Super Admin flag on the account", "settings.optional": "Optional (controlled by server setting)",
      "settings.livePayments": "Live payments",
      "settings.checklist": "Secure password setup checklist",
      "settings.bootstrapTitle": "Owner account activation",
      "settings.bootstrapDesc": "After signing in as the configured owner and completing TOTP verification, activate the Super Admin account flag. This is a one-time, audited action.",
      "settings.bootstrapButton": "Activate my Super Admin access",
      "settings.bootstrapConfirm": "Activate Super Admin for the currently signed-in owner account? This action is recorded in the audit log.",
      "settings.bootstrapSuccess": "Super Admin flag was set. Sign in again and complete TOTP verification to refresh your session.",
      "settings.bootstrapError": "Activation failed. No success was confirmed; check the audit log and try again.",
      "settings.check1": "Create the owner account ({email}) in Supabase Auth with a strong unique password and a confirmed email.",
      "settings.check2": "Use the owner-only activation control after TOTP verification; the server writes the Super Admin flag to app metadata.",
      "settings.check3": "Make sure the Supabase URL and service key are set only in server-side Netlify Functions settings (never in the browser).",
      "settings.check4": "Apply the Super Admin database migration only after explicit owner review and a backup."
    },
    uz: {
      "mfa.heading": "Ikki bosqichli autentifikatsiya",
      "mfa.enrollDesc": "Super Admin panelini ochish uchun Google Authenticator yoki Microsoft Authenticator kabi ilovani ulang.",
      "mfa.enroll": "Autentifikator ilovasini ulash",
      "mfa.scan": "QR kodni autentifikator ilovasida skanerlang yoki sozlash kalitini qo‘lda kiriting. So‘ng olti xonali kodni yozing.",
      "mfa.secret": "Sozlash kaliti",
      "mfa.qr": "Autentifikator QR kodi",
      "mfa.code": "Olti xonali kod",
      "mfa.verify": "Kodni tasdiqlash",
      "mfa.verifyDesc": "Davom etish uchun autentifikator ilovasidagi olti xonali kodni kiriting.",
      "mfa.unsupported": "Hisobingizda boshqa tasdiqlash usuli ishlatilmoqda. Super Admin uchun TOTP autentifikatoridan foydalaning.",
      "mfa.cancel": "Chiqish va orqaga qaytish",
      "mfa.invalid": "Tasdiqlash kodi noto‘g‘ri yoki muddati tugagan. Qaytadan urinib ko‘ring.",
      "mfa.unavailable": "Ikki bosqichli autentifikatsiya hozircha ishlamayapti. Keyinroq urinib ko‘ring.",
      "mfa.required": "Ikki bosqichli autentifikatsiya talab qilinadi.",
      "err.auditUnavailable": "Audit jurnali ishlamayapti. So‘rov to‘xtatildi.",
      "err.auditIncomplete": "O‘zgarish kiritildi, lekin audit yozuvini yakunlab bo‘lmadi. Qayta urinishdan oldin sahifani yangilang.",
      "err.serverFailed": "So‘rovni bajarib bo‘lmadi. Qaytadan urinib ko‘ring.",
      "gate.subtitle": "Super Admin Boshqaruv Markazi", "gate.heading": "Egasi autentifikatsiyasi",
      "gate.desc": "Platforma miqyosidagi yopiq boshqaruv markazi. Kirish har bir so‘rovda server tomonidan tekshiriladi.",
      "gate.email": "Elektron pochta", "gate.password": "Parol", "gate.submit": "Boshqaruv markaziga kirish",
      "gate.notice": "Ochiq ro‘yxatdan o‘tish o‘chirilgan. Barcha urinishlar audit jurnaliga yoziladi.",
      "nav.overview": "Umumiy ko‘rinish", "nav.users": "Foydalanuvchilar", "nav.workspaces": "Ish maydonlari", "nav.subscriptions": "Obunalar",
      "nav.finance": "Daromad va Moliya", "nav.ai-costs": "AI sarfi va Xarajatlar", "nav.social-accounts": "Ijtimoiy tarmoqlar",
      "nav.content-publishing": "Kontent va Nashrlar", "nav.system-health": "Tizim holati", "nav.audit-logs": "Audit jurnali",
      "nav.settings": "Sozlamalar", "nav.logout": "Chiqish",
      "common.refresh": "Yangilash", "common.unavailable": "Mavjud emas", "common.noData": "Ma’lumot topilmadi.",
      "quality.title": "Ma’lumotlar sifati bo‘yicha ogohlantirish",
      "quality.authIncomplete": "Auth foydalanuvchilari ro‘yxati to‘liq emas; foydalanuvchilar soni va qidiruv natijalari qisman bo‘lishi mumkin.",
      "quality.queryErrors": "{count} ta ma’lumot manbasi so‘rovi bajarilmadi. Ayrim raqamlar yoki ro‘yxatlar to‘liq bo‘lmasligi mumkin.",
      "common.loading": "Platforma ma’lumotlari yuklanmoqda…", "common.prev": "Oldingi", "common.next": "Keyingi", "common.close": "Yopish", "common.save": "Saqlash",
      "doc.title": "AIVANTA — Super Admin Boshqaruv Markazi",
      "brand.role": "Super Admin",
      "top.subtitle": "Butun platforma bo‘yicha jonli ma’lumotlar",
      "aria.authGate": "Super Admin autentifikatsiyasi", "aria.language": "Til", "aria.nav": "Super Admin menyusi",
      "aria.closeNav": "Menyuni yopish", "aria.openNav": "Menyuni ochish", "aria.dialog": "Tafsilotlar", "aria.chart": "Moliyaviy ko‘rsatkichlar diagrammasi",
      "session.expires": "Tugaydi: {date}",
      "common.yes": "Ha", "common.no": "Yo‘q", "common.enabled": "Yoqilgan", "common.disabled": "O‘chirilgan",
      "common.none": "Yo‘q", "common.filter": "Saralash", "common.local": "lokal", "schedule.hourly": "har soatda", "month.1": "yan", "month.2": "fev", "month.3": "mar", "month.4": "apr", "month.5": "may", "month.6": "iyn", "month.7": "iyl", "month.8": "avg", "month.9": "sen", "month.10": "okt", "month.11": "noy", "month.12": "dek",
      "page.users": "{pages} sahifadan {page}-sahifa ({total} foydalanuvchi)",
      "page.workspaces": "{pages} sahifadan {page}-sahifa ({total} ish maydoni)",
      "err.invalidCredentials": "Elektron pochta yoki parol noto‘g‘ri.",
      "err.sessionExpired": "Sessiya muddati tugagan yoki sizda ruxsat yo‘q. Iltimos, qaytadan kiring.",
      "err.unauthorized": "Sizda ruxsat yo‘q.",
      "err.requestFailed": "So‘rov bajarilmadi (kod {status}).",
      "err.loadSection": "Bu bo‘limni yuklab bo‘lmadi.",
      "err.tooManyAttempts": "Juda ko‘p muvaffaqiyatsiz urinish. Iltimos, keyinroq qayta urinib ko‘ring.",
      "err.authConfig": "Serverda kirish sozlanmagan.",
      "err.userNotFound": "Foydalanuvchi topilmadi.",
      "err.userIdRequired": "Foydalanuvchi ID si kerak.",
      "err.workspaceRequired": "Ish maydoni kerak.",
      "err.invalidPlan": "Tarif noto‘g‘ri. Tariflar ro‘yxatidan tanlang.",
      "err.invalidSubStatus": "Obuna holati noto‘g‘ri.",
      "err.reasonRequired": "Audit jurnali uchun kamida 3 ta belgidan iborat sabab kerak.",
      "err.cannotSuspendSelf": "Super Admin o‘z akkauntini bloklay olmaydi.",
      "err.invalidAccountStatus": "Akkaunt holati bloklangan yoki faol bo‘lishi kerak.",
      "err.invalidExpenseCategory": "Xarajat toifasi noto‘g‘ri.",
      "err.providerRequired": "Provayder ko‘rsatilishi kerak.",
      "err.invalidAmount": "0 yoki undan katta to‘g‘ri summa kiriting.",
      "err.invalidDate": "Sana YYYY-MM-DD formatida bo‘lishi kerak.",
      "err.unsupportedAction": "Bu amal qo‘llab-quvvatlanmaydi.",
      "err.methodNotAllowed": "Bu so‘rov usuliga ruxsat berilmagan.",
      "err.invalidPayload": "So‘rov ma’lumotlari noto‘g‘ri.",
      "err.registrationDisabled": "Super Admin uchun ochiq ro‘yxatdan o‘tish o‘chirilgan.",
      "err.unknownSection": "Noma’lum bo‘lim.",
      "status.online": "Onlayn", "status.active": "Faol", "status.connected": "Ulangan", "status.paid": "To‘langan",
      "status.published": "Nashr qilingan", "status.succeeded": "Muvaffaqiyatli", "status.operational": "Ishlayapti", "status.success": "Muvaffaqiyatli",
      "status.actual": "Aniq", "status.recently_active": "Yaqinda faol", "status.trialing": "Sinov", "status.pending": "Kutilmoqda",
      "status.expiring": "Muddati tugayapti", "status.queued": "Navbatda", "status.processing": "Bajarilmoqda", "status.partial_data": "Qisman ma’lumot",
      "status.unconfirmed": "Tasdiqlanmagan", "status.suspended": "Bloklangan", "status.failed": "Xato", "status.error": "Xato",
      "status.denied": "Rad etilgan", "status.cancelled": "Bekor qilingan", "status.canceled": "Bekor qilingan",
      "status.reauthorization_required": "Qayta ulash kerak", "status.degraded": "Nosozlik bor", "status.offline": "Oflayn",
      "status.inactive": "Nofaol", "status.free": "Bepul", "status.scheduled": "Rejalashtirilgan", "status.draft": "Qoralama",
      "status.complete": "To‘liq", "status.unavailable": "Mavjud emas", "status.ok": "Yaxshi", "status.warn": "Ogohlantirish",
      "status.past_due": "Muddati o‘tgan", "status.expired": "Muddati tugagan", "status.refunded": "Qaytarilgan", "status.rendering": "Tayyorlanmoqda",
      "status.settled": "Yakunlangan", "status.unknown": "Noma’lum", "status.archived": "Arxivlangan",
      "role.owner": "Egasi", "role.admin": "Administrator", "role.member": "A’zo", "role.editor": "Muharrir", "role.viewer": "Kuzatuvchi",
      "plan.free": "FREE (oyiga $0)", "plan.starter": "STARTER (oyiga $49)", "plan.growth": "GROWTH (oyiga $99)", "plan.business": "BUSINESS (oyiga $249)",
      "workspace.none": "Ish maydoni yo‘q",
      "overview.presencePending": "Onlayn foydalanuvchilarni kuzatish hali yoqilmagan: ma’lumotlar bazasida faollik jadvali yaratilmagan.",
      "overview.totalUsers": "Jami ro‘yxatdan o‘tgan foydalanuvchilar",
      "overview.newUsers": "Bugun +{today} · 7 kunda +{week}",
      "overview.online": "Hozir onlayn (oxirgi 5 daqiqa)",
      "overview.recentlyActive": "Yaqinda faol (oxirgi 30 daqiqa): {count}",
      "overview.activeUsers": "Faol foydalanuvchilar (kun / hafta / oy)",
      "overview.activeUsersMeta": "Faollik va tizimga kirishlar asosida",
      "overview.workspaces": "Ish maydonlari (faol / nofaol)",
      "overview.workspacesMeta": "Platformadagi barcha ish maydonlari",
      "overview.connectedSocial": "Ulangan ijtimoiy tarmoq akkauntlari",
      "overview.totalAccounts": "Jami akkauntlar: {count}",
      "overview.scheduledPosts": "Rejalashtirilgan postlar",
      "overview.postsMeta": "Nashr qilingan: {published} · Xato: {failed}",
      "overview.activeAgents": "Faol AI agentlar",
      "overview.agentsMeta": "Barcha ish maydonlari bo‘yicha",
      "overview.byPlan": "Obuna tariflari bo‘yicha ish maydonlari",
      "overview.onlineUsers": "Onlayn foydalanuvchilar va jonli faollik",
      "overview.noOnline": "Hozir onlayn foydalanuvchilar yo‘q (oxirgi 5 daqiqada faol).",
      "overview.suspicious": "Shubhali kirishlar va xato bilan tugagan vazifalar",
      "overview.noSuspicious": "Xato bilan tugagan vazifalar yoki shubhali kirish urinishlari qayd etilmagan.",
      "overview.recentRegistrations": "So‘nggi ro‘yxatdan o‘tishlar va kirishlar",
      "overview.recentPayments": "So‘nggi to‘lovlar va nashrlar",
      "overview.noPayments": "Hali to‘lov buyurtmalari qayd etilmagan.",
      "users.searchPlaceholder": "Ism, email, ID yoki ish maydoni bo‘yicha qidirish…",
      "users.allPlans": "Barcha tariflar", "users.allStatuses": "Barcha holatlar", "users.allPresence": "Barcha faollik",
      "users.online5": "Onlayn (oxirgi 5 daqiqa)", "users.recentlyActive": "Yaqinda faol", "users.offline": "Oflayn",
      "users.active": "Faol", "users.suspended": "Bloklangan", "users.unconfirmed": "Tasdiqlanmagan",
      "th.user": "Foydalanuvchi", "th.presence": "Faollik", "th.planStatus": "Tarif / holat", "th.workspace": "Ish maydoni",
      "th.social": "Ijtimoiy tarmoqlar", "th.posts": "Postlar", "th.aiUsage": "AI sarfi", "th.payments": "To‘lovlar", "th.account": "Akkaunt", "th.actions": "Amallar",
      "users.profile": "Profil", "users.plan": "Tarif", "users.suspend": "Bloklash", "users.reactivate": "Tiklash",
      "detail.registered": "Ro‘yxatdan o‘tgan: {date}",
      "detail.workspaces": "Ish maydonlari ({count})", "detail.noWorkspaces": "Ish maydonlari yo‘q",
      "detail.social": "Ulangan ijtimoiy tarmoq akkauntlari ({count})",
      "detail.payments": "To‘lovlar tarixi ({count})", "detail.noPayments": "To‘lovlar qayd etilmagan",
      "sub.title": "Ish maydoni obunasini o‘zgartirish",
      "sub.desc": "Bu o‘zgarish serverda tekshiriladi va Super Admin audit jurnaliga yoziladi.",
      "sub.plan": "Tarif (to‘lov tariflari ro‘yxati)", "sub.status": "Holat",
      "sub.reason": "Audit jurnali uchun sabab (majburiy)", "sub.reasonPlaceholder": "masalan, Egasi tasdiqlagan qo‘lda oshirish",
      "sub.confirm": "Obuna o‘zgarishini tasdiqlash",
      "substatus.active": "Faol", "substatus.trialing": "Sinov", "substatus.cancelled": "Bekor qilingan", "substatus.inactive": "Nofaol",
      "toggle.suspendTitle": "Foydalanuvchi akkauntini bloklash", "toggle.reactivateTitle": "Foydalanuvchi akkauntini tiklash",
      "toggle.target": "Foydalanuvchi: {email}. Bu amal Super Admin audit jurnaliga yoziladi.",
      "toggle.reason": "Tasdiqlash sababi (majburiy)", "toggle.reasonPlaceholder": "Audit jurnali uchun aniq sababni yozing",
      "toggle.confirmSuspend": "Bloklashni tasdiqlash", "toggle.confirmReactivate": "Tiklashni tasdiqlash",
      "th.slug": "Qisqa nom", "th.status": "Holat", "th.plan": "Tarif", "th.members": "A’zolar", "th.created": "Yaratilgan",
      "subs.catalog": "Tarif narxlari faqat to‘lov tariflari ro‘yxatidan ({source}) olinadi. Jonli to‘lovlar yoqilgan: {live}.",
      "subs.conversion": "Pullik tarifga o‘tish darajasi", "subs.conversionMeta": "Faol pullik / barcha ish maydonlari",
      "subs.churn": "Obunadan voz kechish", "subs.churnMeta": "Bekor qilingan / biror marta to‘langan obunalar",
      "th.monthlyPrice": "Oylik narx", "th.activation": "Faollashtirish", "th.subscribers": "Obunachilar", "th.active": "Faol",
      "th.trial": "Sinov", "th.cancelled": "Bekor qilingan", "th.verifiedRevenueUsd": "Tasdiqlangan daromad (USD)",
      "subs.notInCatalog": "Ro‘yxatda yo‘q",
      "finance.missingSources": "Ba’zi xarajat yoki to‘lov manbalari yetishmayapti (faqat haqiqiy yozuvlar ko‘rsatiladi, hech narsa taxmin qilinmaydi):",
      "finance.missing.storage": "Xotira xarajatlari (tasdiqlangan yozuvlar yo‘q)",
      "finance.missing.infrastructure": "Infratuzilma/hosting xarajatlari (tasdiqlangan yozuvlar yo‘q)",
      "finance.missing.recurring": "Tasdiqlangan takroriy USD obuna to‘lovlari (jonli to‘lovlar o‘chirilgan yoki faol to‘langan davrlar yo‘q)",
      "finance.missing.uzsRate": "UZS dan USD ga kurs (UZS daromadi alohida ko‘rsatiladi va hech qachon taxmin qilinmaydi)",
      "finance.totalRevenue": "Tasdiqlangan jami daromad (USD)", "finance.uzsSeparate": "UZS alohida: {amount} UZS",
      "finance.mrr": "Tasdiqlangan MRR", "finance.mrrMeta": "Faol to‘langan hisob-kitob davrlaridan",
      "finance.arr": "Tasdiqlangan ARR",
      "finance.arrFormula": "Tasdiqlangan MRR × 12 (faol tasdiqlangan to‘langan davrlardan)",
      "finance.arrNoPeriods": "Hali faol tasdiqlangan takroriy USD to‘lov davrlari qayd etilmagan.",
      "finance.arrDisabled": "Jonli takroriy to‘lovlar o‘chirilgan va faol tasdiqlangan takroriy USD to‘lov davrlari yo‘q.",
      "finance.revenuePeriods": "Daromad (bugun / 7 kun / oy)",
      "finance.revenuePeriodsMeta": "7 kun: {week} · Oy: {month}",
      "finance.aiCosts": "AI provayder xarajatlari", "finance.aiCostsMeta": "Yakunlangan: {settled} · Noaniq: {uncertain}",
      "finance.videoCosts": "Video tayyorlash xarajatlari", "finance.videoCostsMeta": "Qayd etilgan video tayyorlash hodisalari",
      "finance.storageInfra": "Xotira / infratuzilma", "finance.storageInfraMeta": "Xotira: {storage} · Infratuzilma: {infra}",
      "finance.grossProfit": "Yalpi foyda", "finance.grossProfitMeta": "Sof tasdiqlangan daromad − bevosita xarajatlar",
      "finance.netProfit": "Sof foyda / zarar", "finance.netProfitMeta": "Sof tasdiqlangan daromad − barcha qayd etilgan xarajatlar",
      "finance.paymentsHealth": "To‘lovlar holati", "finance.paidFailed": "{paid} to‘langan / {failed} xato",
      "finance.paymentsMeta": "Qaytarilgan: {refunds} · Kutilayotgan: {outstanding}",
      "finance.chartTitle": "Vaqt bo‘yicha moliyaviy ko‘rsatkichlar",
      "finance.chartSub": "Tasdiqlangan USD daromad, qayd etilgan xarajatlar va sof foyda/zarar",
      "finance.recordExpense": "+ Xarajat kiritish",
      "period.daily": "Kunlik", "period.weekly": "Haftalik", "period.monthly": "Oylik", "period.yearly": "Yillik",
      "chart.revenue": "Daromad", "chart.costs": "Xarajatlar",
      "chart.legendRevenue": "Tasdiqlangan daromad (USD)", "chart.legendCosts": "Qayd etilgan xarajatlar (USD)", "chart.legendProfit": "Sof foyda / zarar (USD)",
      "finance.byPlan": "Tariflar bo‘yicha tasdiqlangan daromad", "finance.byWorkspace": "Ish maydonlari bo‘yicha tasdiqlangan daromad",
      "finance.noWorkspacePayments": "Hali ish maydonlaridan tasdiqlangan to‘lovlar yo‘q.",
      "th.paidOrders": "To‘langan buyurtmalar", "th.usdRevenue": "USD daromad", "th.uzsRevenue": "UZS daromad", "th.orders": "Buyurtmalar",
      "finance.formulas": "Ko‘rsatkichlar qanday hisoblanadi",
      "formula.verified_revenue": "Tasdiqlangan daromad", "formula.verified_revenue.expr": "To‘langan USD to‘lov buyurtmalari yig‘indisi",
      "formula.net_verified_revenue": "Sof tasdiqlangan daromad", "formula.net_verified_revenue.expr": "Tasdiqlangan daromad − tasdiqlangan qaytarishlar",
      "formula.direct_cogs": "Bevosita xarajatlar", "formula.direct_cogs.expr": "AI xarajatlari + video tayyorlash xarajatlari + bevosita operatsion xarajatlar",
      "formula.gross_profit": "Yalpi foyda", "formula.gross_profit.expr": "Sof tasdiqlangan daromad − bevosita xarajatlar",
      "formula.net_profit": "Sof foyda", "formula.net_profit.expr": "Sof tasdiqlangan daromad − barcha qayd etilgan operatsion va AI xarajatlari",
      "formula.mrr": "MRR (oylik takroriy daromad)", "formula.mrr.expr": "Bugungi kunni qamrab olgan 30 kunlik davrlar uchun tasdiqlangan to‘langan USD buyurtmalari yig‘indisi",
      "formula.arr": "ARR (yillik takroriy daromad)", "formula.arr.expr": "Tasdiqlangan MRR × 12 (faqat tasdiqlangan takroriy to‘lov davrlari bo‘lsa ko‘rsatiladi)",
      "expense.title": "Tasdiqlangan operatsion xarajatni kiritish",
      "expense.category": "Toifa", "expense.provider": "Provayder / yetkazib beruvchi", "expense.providerPlaceholder": "masalan, Supabase, Netlify, OpenAI",
      "expense.amount": "Summa (USD)", "expense.date": "Sana", "expense.desc": "Tavsif / hisob-faktura raqami", "expense.descPlaceholder": "Hisob-faktura raqami yoki izoh",
      "expcat.storage": "Xotira", "expcat.infrastructure": "Infratuzilma / hosting", "expcat.ai_provider": "AI provayder",
      "expcat.video_rendering": "Video tayyorlash", "expcat.payment_fees": "To‘lov komissiyalari", "expcat.other": "Boshqa operatsion",
      "ai.settled": "Yakunlangan AI xarajati (USD)", "ai.settledMeta": "Tasdiqlangan haqiqiy xarajat hodisalari",
      "ai.uncertain": "Noaniq zaxiralangan (USD)", "ai.uncertainMeta": "Yakunlanishi kutilmoqda",
      "ai.tokens": "Jami tokenlar", "ai.tokensMeta": "Kirish: {input} · Chiqish: {output}",
      "ai.agentsMeta": "Jami xarajat hodisalari: {count}",
      "ai.breakdown": "Provayder va model bo‘yicha xarajatlar",
      "th.provider": "Provayder", "th.model": "Model", "th.events": "Hodisalar", "th.settledUsd": "Yakunlangan USD", "th.uncertainUsd": "Noaniq USD",
      "th.inputTokens": "Kirish tokenlari", "th.outputTokens": "Chiqish tokenlari",
      "social.summary": "Ulangan platformalar bo‘yicha umumiy ma’lumot",
      "th.platform": "Platforma", "th.client": "Mijoz", "th.lastVerified": "Oxirgi tekshiruv", "th.error": "Xato",
      "content.totalPosts": "Jami postlar", "content.publishedPosts": "Nashr qilingan postlar", "content.failedPubs": "Xato bilan tugagan nashrlar",
      "content.videoQueue": "Video tayyorlash navbati", "content.totalBatches": "Jami paketlar: {count}",
      "content.recent": "So‘nggi nashrlar",
      "th.id": "ID", "th.scheduledFor": "Rejalashtirilgan vaqt", "th.publishedAt": "Nashr qilingan vaqt",
      "health.backend": "Server API", "health.database": "Supabase ma’lumotlar bazasi", "health.latency": "So‘rov tezligi: {ms} ms",
      "health.deploy": "Netlify deploy", "health.deployMeta": "Branch: {branch} · Sayt: {site}",
      "health.failedJobs": "Xato bilan tugagan avtomatlashtirish vazifalari", "health.recentRuns": "So‘nggi ishga tushishlar: {count}",
      "health.queueActive": "{count} faol", "health.queueMeta": "Xato: {failed} · Jami: {total}",
      "health.storageAssets": "Xotiradagi fayllar", "health.assets": "{count} fayl", "health.byteMetering": "Hajm o‘lchovi: {status}",
      "health.social": "Ijtimoiy tarmoq ulanishlari holati",
      "health.connected": "Ulangan", "health.expiring": "Muddati tugayotgan tokenlar", "health.reauth": "Qayta ulash kerak", "health.errorState": "Xato holati",
      "health.workers": "Rejalashtirilgan jarayonlar va baza tayyorligi",
      "health.presenceTable": "Onlayn foydalanuvchilar jadvali", "health.auditTable": "Audit jurnali jadvali",
      "audit.pending": "Audit jurnali hali yoqilmagan: uning jadvali ma’lumotlar bazasida yaratilmagan.",
      "th.timestamp": "Vaqt", "th.actor": "Kim bajargan", "th.action": "Amal", "th.target": "Obyekt", "th.outcome": "Natija", "th.details": "Tafsilotlar",
      "settings.policy": "Super Admin xavfsizlik siyosati (faqat o‘qish)",
      "settings.ownerEmail": "Ruxsat berilgan egasining emaili",
      "settings.publicRegistration": "Ochiq Super Admin ro‘yxatdan o‘tishi",
      "settings.sessionLifetime": "Sessiyaning maksimal muddati", "settings.hours": "{count} soat",
      "settings.lockout": "Parolni ko‘p marta noto‘g‘ri kiritishdan himoya", "settings.lockoutValue": "{minutes} daqiqada {failures} xato",
      "settings.requireFlag": "Akkauntda Super Admin belgisi talab qilinadi", "settings.optional": "Ixtiyoriy (server sozlamasi bilan boshqariladi)",
      "settings.livePayments": "Jonli to‘lovlar",
      "settings.checklist": "Xavfsiz parol o‘rnatish ro‘yxati",
      "settings.bootstrapTitle": "Ega akkauntini faollashtirish",
      "settings.bootstrapDesc": "Belgilangan ega sifatida tizimga kirib, TOTP tasdig‘idan o‘tgach, Super Admin belgisini faollashtiring. Bu bir martalik amal audit jurnaliga yoziladi.",
      "settings.bootstrapButton": "Super Admin huquqimni faollashtirish",
      "settings.bootstrapConfirm": "Hozir tizimga kirgan ega akkaunti uchun Super Admin huquqi faollashtirilsinmi? Bu amal audit jurnaliga yoziladi.",
      "settings.bootstrapSuccess": "Super Admin belgisi o‘rnatildi. Sessiyani yangilash uchun qayta kiring va TOTP tasdig‘idan o‘ting.",
      "settings.bootstrapError": "Faollashtirish amalga oshmadi. Muvaffaqiyat tasdiqlanmadi; audit jurnalini tekshirib, qayta urinib ko‘ring.",
      "settings.check1": "Supabase Auth da egasining akkauntini ({email}) kuchli va noyob parol hamda tasdiqlangan email bilan yarating.",
      "settings.check2": "TOTP tasdig‘idan keyin faqat egaga ko‘rinadigan faollashtirish tugmasidan foydalaning; server Super Admin belgisini app metadata ga yozadi.",
      "settings.check3": "Supabase URL va xizmat kaliti faqat server tomonidagi Netlify Functions sozlamalarida ekaniga ishonch hosil qiling (hech qachon brauzerda emas).",
      "settings.check4": "Super Admin baza migratsiyasini faqat egasining aniq ko‘rib chiqishi va zaxira nusxadan keyin qo‘llang."
    },
    ru: {
      "mfa.heading": "Двухфакторная аутентификация",
      "mfa.enrollDesc": "Чтобы открыть Super Admin, подключите приложение-аутентификатор, например Google Authenticator или Microsoft Authenticator.",
      "mfa.enroll": "Подключить аутентификатор",
      "mfa.scan": "Отсканируйте QR-код в приложении-аутентификаторе или введите ключ настройки вручную. Затем введите шестизначный код.",
      "mfa.secret": "Ключ настройки",
      "mfa.qr": "QR-код аутентификатора",
      "mfa.code": "Шестизначный код",
      "mfa.verify": "Подтвердить код",
      "mfa.verifyDesc": "Чтобы продолжить, введите шестизначный код из приложения-аутентификатора.",
      "mfa.unsupported": "В вашей учётной записи используется другой способ подтверждения. Для Super Admin нужен TOTP-аутентификатор.",
      "mfa.cancel": "Выйти и вернуться",
      "mfa.invalid": "Код подтверждения неверен или истёк. Попробуйте ещё раз.",
      "mfa.unavailable": "Двухфакторная аутентификация сейчас недоступна. Попробуйте позже.",
      "mfa.required": "Требуется двухфакторная аутентификация.",
      "err.auditUnavailable": "Журнал аудита недоступен. Запрос остановлен.",
      "err.auditIncomplete": "Изменение применено, но завершить запись аудита не удалось. Обновите страницу перед повторной попыткой.",
      "err.serverFailed": "Не удалось выполнить запрос. Попробуйте ещё раз.",
      "gate.subtitle": "Центр управления Super Admin", "gate.heading": "Вход владельца",
      "gate.desc": "Закрытый центр управления платформой. Доступ проверяется на сервере при каждом запросе.",
      "gate.email": "Электронная почта", "gate.password": "Пароль", "gate.submit": "Войти в панель",
      "gate.notice": "Публичная регистрация отключена. Все попытки входа фиксируются.",
      "nav.overview": "Обзор", "nav.users": "Пользователи", "nav.workspaces": "Пространства", "nav.subscriptions": "Подписки",
      "nav.finance": "Доходы и Финансы", "nav.ai-costs": "AI и Расходы", "nav.social-accounts": "Соцсети",
      "nav.content-publishing": "Контент и Публикации", "nav.system-health": "Состояние системы", "nav.audit-logs": "Журнал аудита",
      "nav.settings": "Настройки", "nav.logout": "Выйти",
      "common.refresh": "Обновить", "common.unavailable": "Недоступно", "common.noData": "Записи не найдены.",
      "quality.title": "Предупреждение о качестве данных",
      "quality.authIncomplete": "Список пользователей Auth загружен не полностью; количество пользователей и результаты поиска могут быть неполными.",
      "quality.queryErrors": "Не выполнено запросов к источникам данных: {count}. Некоторые показатели или списки могут быть неполными.",
      "common.loading": "Загрузка данных платформы…", "common.prev": "Назад", "common.next": "Далее", "common.close": "Закрыть", "common.save": "Сохранить",
      "doc.title": "AIVANTA — Центр управления Super Admin",
      "brand.role": "Super Admin",
      "top.subtitle": "Актуальные данные по всей платформе",
      "aria.authGate": "Вход Super Admin", "aria.language": "Язык", "aria.nav": "Меню Super Admin",
      "aria.closeNav": "Закрыть меню", "aria.openNav": "Открыть меню", "aria.dialog": "Подробности", "aria.chart": "График финансовых показателей",
      "session.expires": "Истекает: {date}",
      "common.yes": "Да", "common.no": "Нет", "common.enabled": "Включено", "common.disabled": "Отключено",
      "common.none": "Нет", "common.filter": "Фильтр", "common.local": "локально", "schedule.hourly": "каждый час", "month.1": "янв", "month.2": "фев", "month.3": "мар", "month.4": "апр", "month.5": "май", "month.6": "июн", "month.7": "июл", "month.8": "авг", "month.9": "сен", "month.10": "окт", "month.11": "ноя", "month.12": "дек",
      "page.users": "Страница {page} из {pages} ({total} пользователей)",
      "page.workspaces": "Страница {page} из {pages} ({total} пространств)",
      "err.invalidCredentials": "Неверная почта или пароль.",
      "err.sessionExpired": "Сессия истекла или у вас нет доступа. Пожалуйста, войдите снова.",
      "err.unauthorized": "У вас нет доступа.",
      "err.requestFailed": "Запрос не выполнен (код {status}).",
      "err.loadSection": "Не удалось загрузить этот раздел.",
      "err.tooManyAttempts": "Слишком много неудачных попыток. Пожалуйста, попробуйте позже.",
      "err.authConfig": "Вход на сервере не настроен.",
      "err.userNotFound": "Пользователь не найден.",
      "err.userIdRequired": "Нужен ID пользователя.",
      "err.workspaceRequired": "Нужно указать пространство.",
      "err.invalidPlan": "Неверный тариф. Выберите тариф из списка.",
      "err.invalidSubStatus": "Неверный статус подписки.",
      "err.reasonRequired": "Для журнала аудита нужна причина не короче 3 символов.",
      "err.cannotSuspendSelf": "Super Admin не может заблокировать свой собственный аккаунт.",
      "err.invalidAccountStatus": "Статус аккаунта должен быть «заблокирован» или «активен».",
      "err.invalidExpenseCategory": "Неверная категория расхода.",
      "err.providerRequired": "Нужно указать провайдера.",
      "err.invalidAmount": "Введите корректную сумму от 0.",
      "err.invalidDate": "Дата должна быть в формате ГГГГ-ММ-ДД.",
      "err.unsupportedAction": "Это действие не поддерживается.",
      "err.methodNotAllowed": "Этот метод запроса не разрешён.",
      "err.invalidPayload": "Неверные данные запроса.",
      "err.registrationDisabled": "Публичная регистрация для Super Admin отключена.",
      "err.unknownSection": "Неизвестный раздел.",
      "status.online": "В сети", "status.active": "Активен", "status.connected": "Подключено", "status.paid": "Оплачено",
      "status.published": "Опубликовано", "status.succeeded": "Успешно", "status.operational": "Работает", "status.success": "Успешно",
      "status.actual": "Фактические данные", "status.recently_active": "Недавно был в сети", "status.trialing": "Пробный период", "status.pending": "Ожидает",
      "status.expiring": "Скоро истекает", "status.queued": "В очереди", "status.processing": "Выполняется", "status.partial_data": "Частичные данные",
      "status.unconfirmed": "Не подтверждён", "status.suspended": "Заблокирован", "status.failed": "Ошибка", "status.error": "Ошибка",
      "status.denied": "Отклонено", "status.cancelled": "Отменено", "status.canceled": "Отменено",
      "status.reauthorization_required": "Нужно переподключить", "status.degraded": "Есть сбои", "status.offline": "Не в сети",
      "status.inactive": "Неактивен", "status.free": "Бесплатный", "status.scheduled": "Запланировано", "status.draft": "Черновик",
      "status.complete": "Полные данные", "status.unavailable": "Недоступно", "status.ok": "В порядке", "status.warn": "Предупреждение",
      "status.past_due": "Просрочено", "status.expired": "Истекло", "status.refunded": "Возвращено", "status.rendering": "Создаётся",
      "status.settled": "Рассчитано", "status.unknown": "Неизвестно", "status.archived": "В архиве",
      "role.owner": "Владелец", "role.admin": "Администратор", "role.member": "Участник", "role.editor": "Редактор", "role.viewer": "Наблюдатель",
      "plan.free": "FREE ($0/мес.)", "plan.starter": "STARTER ($49/мес.)", "plan.growth": "GROWTH ($99/мес.)", "plan.business": "BUSINESS ($249/мес.)",
      "workspace.none": "Нет пространства",
      "overview.presencePending": "Отслеживание пользователей в сети пока не включено: таблица активности ещё не создана в базе данных.",
      "overview.totalUsers": "Всего зарегистрированных пользователей",
      "overview.newUsers": "+{today} сегодня · +{week} за 7 дней",
      "overview.online": "Сейчас в сети (последние 5 мин)",
      "overview.recentlyActive": "Недавно были в сети (последние 30 мин): {count}",
      "overview.activeUsers": "Активные пользователи (день / неделя / месяц)",
      "overview.activeUsersMeta": "По активности и входам",
      "overview.workspaces": "Пространства (активные / неактивные)",
      "overview.workspacesMeta": "Все пространства платформы",
      "overview.connectedSocial": "Подключённые аккаунты соцсетей",
      "overview.totalAccounts": "Всего аккаунтов: {count}",
      "overview.scheduledPosts": "Запланированные посты",
      "overview.postsMeta": "Опубликовано: {published} · Ошибки: {failed}",
      "overview.activeAgents": "Активные AI-агенты",
      "overview.agentsMeta": "По всем пространствам",
      "overview.byPlan": "Пространства по тарифам подписки",
      "overview.onlineUsers": "Пользователи в сети и текущая активность",
      "overview.noOnline": "Сейчас нет пользователей в сети (активных за последние 5 мин).",
      "overview.suspicious": "Подозрительные входы и неудачные задачи",
      "overview.noSuspicious": "Неудачных задач или подозрительных попыток входа не зафиксировано.",
      "overview.recentRegistrations": "Последние регистрации и входы",
      "overview.recentPayments": "Последние платежи и публикации",
      "overview.noPayments": "Платёжных заказов пока нет.",
      "users.searchPlaceholder": "Поиск по имени, почте, ID или пространству…",
      "users.allPlans": "Все тарифы", "users.allStatuses": "Все статусы", "users.allPresence": "Любая активность",
      "users.online5": "В сети (последние 5 мин)", "users.recentlyActive": "Недавно были в сети", "users.offline": "Не в сети",
      "users.active": "Активен", "users.suspended": "Заблокирован", "users.unconfirmed": "Не подтверждён",
      "th.user": "Пользователь", "th.presence": "Активность", "th.planStatus": "Тариф / статус", "th.workspace": "Пространство",
      "th.social": "Соцсети", "th.posts": "Посты", "th.aiUsage": "Расход AI", "th.payments": "Платежи", "th.account": "Аккаунт", "th.actions": "Действия",
      "users.profile": "Профиль", "users.plan": "Тариф", "users.suspend": "Заблокировать", "users.reactivate": "Разблокировать",
      "detail.registered": "Регистрация: {date}",
      "detail.workspaces": "Пространства ({count})", "detail.noWorkspaces": "Нет пространств",
      "detail.social": "Подключённые аккаунты соцсетей ({count})",
      "detail.payments": "История платежей ({count})", "detail.noPayments": "Платежей нет",
      "sub.title": "Изменить подписку пространства",
      "sub.desc": "Изменение проверяется на сервере и записывается в журнал аудита Super Admin.",
      "sub.plan": "Тариф (список тарифов)", "sub.status": "Статус",
      "sub.reason": "Причина для журнала аудита (обязательно)", "sub.reasonPlaceholder": "например, повышение тарифа одобрено владельцем",
      "sub.confirm": "Подтвердить изменение подписки",
      "substatus.active": "Активна", "substatus.trialing": "Пробный период", "substatus.cancelled": "Отменена", "substatus.inactive": "Неактивна",
      "toggle.suspendTitle": "Заблокировать аккаунт пользователя", "toggle.reactivateTitle": "Разблокировать аккаунт пользователя",
      "toggle.target": "Пользователь: {email}. Это действие записывается в журнал аудита Super Admin.",
      "toggle.reason": "Причина подтверждения (обязательно)", "toggle.reasonPlaceholder": "Укажите точную причину для журнала аудита",
      "toggle.confirmSuspend": "Подтвердить блокировку", "toggle.confirmReactivate": "Подтвердить разблокировку",
      "th.slug": "Короткое имя", "th.status": "Статус", "th.plan": "Тариф", "th.members": "Участники", "th.created": "Создано",
      "subs.catalog": "Цены тарифов берутся только из списка тарифов ({source}). Реальные платежи включены: {live}.",
      "subs.conversion": "Доля перехода на платный тариф", "subs.conversionMeta": "Активные платные / все пространства",
      "subs.churn": "Отток подписок", "subs.churnMeta": "Отменённые / подписки, которые хотя бы раз оплачивались",
      "th.monthlyPrice": "Цена в месяц", "th.activation": "Подключение", "th.subscribers": "Подписчики", "th.active": "Активные",
      "th.trial": "Пробные", "th.cancelled": "Отменённые", "th.verifiedRevenueUsd": "Подтверждённый доход (USD)",
      "subs.notInCatalog": "Нет в списке тарифов",
      "finance.missingSources": "Не хватает некоторых источников расходов или платежей (показаны только реальные записи, ничего не оценивается):",
      "finance.missing.storage": "Расходы на хранилище (нет подтверждённых записей)",
      "finance.missing.infrastructure": "Расходы на инфраструктуру/хостинг (нет подтверждённых записей)",
      "finance.missing.recurring": "Подтверждённые регулярные платежи по подписке в USD (реальные платежи отключены или нет активных оплаченных периодов)",
      "finance.missing.uzsRate": "Курс UZS к USD (доход в UZS показан отдельно и никогда не оценивается)",
      "finance.totalRevenue": "Подтверждённый общий доход (USD)", "finance.uzsSeparate": "UZS отдельно: {amount} UZS",
      "finance.mrr": "Подтверждённый MRR", "finance.mrrMeta": "По активным оплаченным периодам",
      "finance.arr": "Подтверждённый ARR",
      "finance.arrFormula": "Подтверждённый MRR × 12 (по активным подтверждённым оплаченным периодам)",
      "finance.arrNoPeriods": "Активных подтверждённых периодов регулярных платежей в USD пока нет.",
      "finance.arrDisabled": "Реальные регулярные платежи отключены, и активных подтверждённых периодов регулярных платежей в USD нет.",
      "finance.revenuePeriods": "Доход (сегодня / 7 дней / месяц)",
      "finance.revenuePeriodsMeta": "7 дней: {week} · Месяц: {month}",
      "finance.aiCosts": "Расходы на AI-провайдеров", "finance.aiCostsMeta": "Рассчитано: {settled} · Не подтверждено: {uncertain}",
      "finance.videoCosts": "Расходы на создание видео", "finance.videoCostsMeta": "Записанные операции создания видео",
      "finance.storageInfra": "Хранилище / инфраструктура", "finance.storageInfraMeta": "Хранилище: {storage} · Инфраструктура: {infra}",
      "finance.grossProfit": "Валовая прибыль", "finance.grossProfitMeta": "Чистый подтверждённый доход − прямые расходы",
      "finance.netProfit": "Чистая прибыль / убыток", "finance.netProfitMeta": "Чистый подтверждённый доход − все записанные расходы",
      "finance.paymentsHealth": "Состояние платежей", "finance.paidFailed": "{paid} оплачено / {failed} с ошибкой",
      "finance.paymentsMeta": "Возвраты: {refunds} · Ожидается: {outstanding}",
      "finance.chartTitle": "Финансовые показатели по времени",
      "finance.chartSub": "Подтверждённый доход в USD, записанные расходы и чистая прибыль/убыток",
      "finance.recordExpense": "+ Добавить расход",
      "period.daily": "По дням", "period.weekly": "По неделям", "period.monthly": "По месяцам", "period.yearly": "По годам",
      "chart.revenue": "Доход", "chart.costs": "Расходы",
      "chart.legendRevenue": "Подтверждённый доход (USD)", "chart.legendCosts": "Записанные расходы (USD)", "chart.legendProfit": "Чистая прибыль / убыток (USD)",
      "finance.byPlan": "Подтверждённый доход по тарифам", "finance.byWorkspace": "Подтверждённый доход по пространствам",
      "finance.noWorkspacePayments": "Подтверждённых платежей от пространств пока нет.",
      "th.paidOrders": "Оплаченные заказы", "th.usdRevenue": "Доход в USD", "th.uzsRevenue": "Доход в UZS", "th.orders": "Заказы",
      "finance.formulas": "Как рассчитываются показатели",
      "formula.verified_revenue": "Подтверждённый доход", "formula.verified_revenue.expr": "Сумма оплаченных платёжных заказов в USD",
      "formula.net_verified_revenue": "Чистый подтверждённый доход", "formula.net_verified_revenue.expr": "Подтверждённый доход − подтверждённые возвраты",
      "formula.direct_cogs": "Прямые расходы", "formula.direct_cogs.expr": "Расходы на AI + расходы на создание видео + прямые операционные расходы",
      "formula.gross_profit": "Валовая прибыль", "formula.gross_profit.expr": "Чистый подтверждённый доход − прямые расходы",
      "formula.net_profit": "Чистая прибыль", "formula.net_profit.expr": "Чистый подтверждённый доход − все записанные операционные расходы и расходы на AI",
      "formula.mrr": "MRR (ежемесячный регулярный доход)", "formula.mrr.expr": "Сумма подтверждённых оплаченных заказов в USD за 30-дневные периоды, включающие сегодняшний день",
      "formula.arr": "ARR (годовой регулярный доход)", "formula.arr.expr": "Подтверждённый MRR × 12 (показывается только при наличии подтверждённых периодов регулярных платежей)",
      "expense.title": "Добавить подтверждённый операционный расход",
      "expense.category": "Категория", "expense.provider": "Провайдер / поставщик", "expense.providerPlaceholder": "например, Supabase, Netlify, OpenAI",
      "expense.amount": "Сумма (USD)", "expense.date": "Дата", "expense.desc": "Описание / номер счёта", "expense.descPlaceholder": "Номер счёта или заметка",
      "expcat.storage": "Хранилище", "expcat.infrastructure": "Инфраструктура / хостинг", "expcat.ai_provider": "AI-провайдер",
      "expcat.video_rendering": "Создание видео", "expcat.payment_fees": "Комиссии за платежи", "expcat.other": "Прочие операционные",
      "ai.settled": "Рассчитанные расходы на AI (USD)", "ai.settledMeta": "Подтверждённые фактические расходы",
      "ai.uncertain": "Зарезервировано без подтверждения (USD)", "ai.uncertainMeta": "Ожидает расчёта",
      "ai.tokens": "Всего токенов", "ai.tokensMeta": "Вход: {input} · Выход: {output}",
      "ai.agentsMeta": "Всего операций с расходами: {count}",
      "ai.breakdown": "Расходы по провайдерам и моделям",
      "th.provider": "Провайдер", "th.model": "Модель", "th.events": "Операции", "th.settledUsd": "Рассчитано, USD", "th.uncertainUsd": "Не подтверждено, USD",
      "th.inputTokens": "Входные токены", "th.outputTokens": "Выходные токены",
      "social.summary": "Сводка по подключённым платформам",
      "th.platform": "Платформа", "th.client": "Клиент", "th.lastVerified": "Последняя проверка", "th.error": "Ошибка",
      "content.totalPosts": "Всего постов", "content.publishedPosts": "Опубликованные посты", "content.failedPubs": "Неудачные публикации",
      "content.videoQueue": "Очередь создания видео", "content.totalBatches": "Всего пакетов: {count}",
      "content.recent": "Последние публикации",
      "th.id": "ID", "th.scheduledFor": "Запланировано на", "th.publishedAt": "Опубликовано",
      "health.backend": "Серверный API", "health.database": "База данных Supabase", "health.latency": "Время ответа: {ms} мс",
      "health.deploy": "Деплой Netlify", "health.deployMeta": "Ветка: {branch} · Сайт: {site}",
      "health.failedJobs": "Неудачные задачи автоматизации", "health.recentRuns": "Последние запуски: {count}",
      "health.queueActive": "{count} активных", "health.queueMeta": "Ошибки: {failed} · Всего: {total}",
      "health.storageAssets": "Файлы в хранилище", "health.assets": "{count} файлов", "health.byteMetering": "Учёт объёма: {status}",
      "health.social": "Состояние подключений соцсетей",
      "health.connected": "Подключено", "health.expiring": "Токены скоро истекают", "health.reauth": "Нужно переподключить", "health.errorState": "Состояние ошибки",
      "health.workers": "Плановые процессы и готовность базы",
      "health.presenceTable": "Таблица пользователей в сети", "health.auditTable": "Таблица журнала аудита",
      "audit.pending": "Журнал аудита пока не включён: его таблица ещё не создана в базе данных.",
      "th.timestamp": "Время", "th.actor": "Кто выполнил", "th.action": "Действие", "th.target": "Объект", "th.outcome": "Результат", "th.details": "Подробности",
      "settings.policy": "Политика безопасности Super Admin (только чтение)",
      "settings.ownerEmail": "Почта владельца с доступом",
      "settings.publicRegistration": "Публичная регистрация Super Admin",
      "settings.sessionLifetime": "Максимальная длительность сессии", "settings.hours": "{count} ч",
      "settings.lockout": "Защита от подбора пароля", "settings.lockoutValue": "{failures} ошибок за {minutes} мин",
      "settings.requireFlag": "Требовать отметку Super Admin у аккаунта", "settings.optional": "Необязательно (управляется настройкой сервера)",
      "settings.livePayments": "Реальные платежи",
      "settings.checklist": "Список шагов для безопасной настройки пароля",
      "settings.bootstrapTitle": "Активация аккаунта владельца",
      "settings.bootstrapDesc": "Войдите как назначенный владелец и пройдите проверку TOTP, затем активируйте флаг Super Admin. Это одноразовое действие записывается в журнал аудита.",
      "settings.bootstrapButton": "Активировать мой доступ Super Admin",
      "settings.bootstrapConfirm": "Активировать Super Admin для текущего аккаунта владельца? Действие будет записано в журнал аудита.",
      "settings.bootstrapSuccess": "Флаг Super Admin установлен. Войдите снова и пройдите проверку TOTP, чтобы обновить сеанс.",
      "settings.bootstrapError": "Не удалось выполнить активацию. Успех не подтверждён; проверьте журнал аудита и повторите попытку.",
      "settings.check1": "Создайте аккаунт владельца ({email}) в Supabase Auth с надёжным уникальным паролем и подтверждённой почтой.",
      "settings.check2": "После проверки TOTP используйте доступный только владельцу элемент активации; сервер запишет флаг Super Admin в app metadata.",
      "settings.check3": "Убедитесь, что URL Supabase и сервисный ключ заданы только в серверных настройках Netlify Functions (никогда в браузере).",
      "settings.check4": "Применяйте миграцию базы данных Super Admin только после явной проверки владельцем и создания резервной копии."
    }
  };
  const SECTIONS = ["overview","users","workspaces","subscriptions","finance","ai-costs","social-accounts","content-publishing","system-health","audit-logs","settings"];
  const state = {
    lang: ["uz","en","ru"].includes(localStorage.getItem(LANG_KEY)) ? localStorage.getItem(LANG_KEY) : "uz",
    token: null, actor: null, sessionExpiresAt: null, section: "overview", chartPeriod: "monthly",
    usersQuery: { q: "", plan: "all", status: "all", online: "all", sort: "created_at", dir: "desc", page: 1 },
    workspacesQuery: { q: "", status: "all", page: 1 },
    socialQuery: { platform: "all", status: "all", page: 1 },
    contentQuery: { status: "all", page: 1 },
    auditQuery: { action_filter: "", outcome: "all", page: 1 },
    lastFinanceData: null,
    sectionData: null, sectionError: null, gateError: "", modal: null
  };
  const $ = (id) => document.getElementById(id);
  const DASH = "—";
  const t = (key, vars) => {
    let s = (DICT[state.lang] && DICT[state.lang][key]) || (DICT.en && DICT.en[key]) || key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? DASH : String(vars[k])));
    return s;
  };
  const esc = (val) => String(val ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const locale = () => (state.lang === "ru" ? "ru-RU" : (state.lang === "uz" ? "uz-UZ" : "en-US"));
  const isNum = (val) => val !== null && val !== undefined && val !== "" && Number.isFinite(Number(val));
  const arr = (val) => (Array.isArray(val) ? val : []);
  const obj = (val) => (val && typeof val === "object" ? val : {});
  // Missing or non-numeric values render as "—" instead of "undefined"/"NaN".
  function fmtNum(val, digits) {
    if (!isNum(val)) return DASH;
    const opts = digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits };
    try { return Number(val).toLocaleString(locale(), opts); } catch { return String(val); }
  }
  function fmtUsd(val) {
    if (!isNum(val)) return t("common.unavailable");
    const n = Number(val);
    let body;
    try { body = Math.abs(n).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
    catch { body = Math.abs(n).toFixed(2); }
    return (n < 0 ? "-$" : "$") + body;
  }
  function fmtPct(val) { return isNum(val) ? fmtNum(val) + "%" : t("common.unavailable"); }
  function fmtDate(iso) {
    if (!iso) return DASH;
    // uz-UZ formats short months as "M12" in most engines, so build the Uzbek date explicitly.
    if (state.lang === "uz") {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      const p2 = (n) => String(n).padStart(2, "0");
      return p2(d.getDate()) + "-" + t("month." + (d.getMonth() + 1)) + ", " + d.getFullYear() + ", " + p2(d.getHours()) + ":" + p2(d.getMinutes());
    }
    try { return new Date(iso).toLocaleString(locale(), { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }); }
    catch { return String(iso); }
  }
  function shortId(id) { return id ? String(id).slice(0, 12) + "…" : DASH; }
  function upper(val) { return val === null || val === undefined || val === "" ? DASH : String(val).toUpperCase(); }
  function statusLabel(status) {
    const s = String(status || "").toLowerCase();
    if (!s) return DASH;
    const key = "status." + s;
    return DICT.en[key] ? t(key) : String(status);
  }
  function roleLabel(role) {
    const s = String(role || "").toLowerCase();
    if (!s) return DASH;
    return DICT.en["role." + s] ? t("role." + s) : String(role);
  }
  function scheduleText(fn) { return String(fn || "").replace(/\(hourly\)/g, "(" + t("schedule.hourly") + ")"); }
  function workspaceName(name) { return name === "No workspace" ? t("workspace.none") : (name || DASH); }
  // Server errors arrive in English; map the known ones to the selected language.
  const SERVER_ERRORS = {
    "Invalid credentials.": "err.invalidCredentials",
    "Two-factor authentication required.": "mfa.required",
    "Invalid verification code.": "mfa.invalid",
    "Two-factor authentication is unavailable.": "mfa.unavailable",
    "Audit log is unavailable.": "err.auditUnavailable",
    "The change was applied, but its audit record is incomplete.": "err.auditIncomplete",
    "Super Admin request failed.": "err.serverFailed",
    "Session expired or unauthorized.": "err.sessionExpired",
    "Unauthorized": "err.unauthorized",
    "Too many failed attempts. Please try again later.": "err.tooManyAttempts",
    "Server authentication configuration is missing.": "err.authConfig",
    "User not found.": "err.userNotFound",
    "user_id is required.": "err.userIdRequired",
    "workspace_id is required.": "err.workspaceRequired",
    "Invalid plan_id. Must match real AIVANTA plan catalog.": "err.invalidPlan",
    "Invalid subscription status.": "err.invalidSubStatus",
    "A reason (minimum 3 characters) is required for audit logging.": "err.reasonRequired",
    "Super Admin cannot suspend their own account.": "err.cannotSuspendSelf",
    "status must be 'suspended' or 'active'.": "err.invalidAccountStatus",
    "Invalid expense category.": "err.invalidExpenseCategory",
    "Provider is required.": "err.providerRequired",
    "Valid non-negative amount_usd is required.": "err.invalidAmount",
    "occurred_on must be YYYY-MM-DD.": "err.invalidDate",
    "Unsupported action.": "err.unsupportedAction",
    "Method not allowed.": "err.methodNotAllowed",
    "Invalid JSON payload.": "err.invalidPayload",
    "Invalid request payload.": "err.invalidPayload",
    "Public registration is disabled for Super Admin.": "err.registrationDisabled",
    "Unknown section.": "err.unknownSection",
    "Failed to load section.": "err.loadSection",
  };
  function errText(msg, fallbackKey) {
    const m = String(msg || "").trim();
    if (!m) return t(fallbackKey || "err.requestFailed", { status: DASH });
    if (SERVER_ERRORS[m]) return t(SERVER_ERRORS[m]);
    const rf = /^Request failed \((\d+)\)$/.exec(m);
    if (rf) return t("err.requestFailed", { status: rf[1] });
    return m;
  }
  const MISSING_SOURCES = [
    [/^Storage costs/i, "finance.missing.storage"],
    [/^Infrastructure\/hosting costs/i, "finance.missing.infrastructure"],
    [/^Verified recurring USD subscription billing/i, "finance.missing.recurring"],
    [/^UZS-to-USD exchange rate/i, "finance.missing.uzsRate"]
  ];
  function missingSourceText(s) {
    const hit = MISSING_SOURCES.find(([re]) => re.test(String(s || "")));
    return hit ? t(hit[1]) : String(s || "");
  }
  function arrReasonText(a) {
    if (a.reason) {
      if (/^No active verified recurring/i.test(a.reason)) return t("finance.arrNoPeriods");
      if (/^Live recurring payments are disabled/i.test(a.reason)) return t("finance.arrDisabled");
      return a.reason;
    }
    return a.formula ? t("finance.arrFormula") : "";
  }
  function checklistText(step, index, email) {
    const keys = ["settings.check1", "settings.check2", "settings.check3", "settings.check4"];
    return keys[index] ? t(keys[index], { email: email || DASH }) : String(step || "");
  }
  function readStoredToken() {
    try {
      const direct = sessionStorage.getItem(SESSION_KEY);
      if (direct) return direct;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && /^sb-.*-auth-token$/.test(k)) {
          const parsed = JSON.parse(localStorage.getItem(k) || "null");
          if (parsed && parsed.access_token) return parsed.access_token;
        }
      }
    } catch {}
    return null;
  }
  function saveToken(token) {
    state.token = token;
    try { if (token) sessionStorage.setItem(SESSION_KEY, token); else sessionStorage.removeItem(SESSION_KEY); } catch {}
  }
  async function apiFetch(url, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (state.token) headers.Authorization = "Bearer " + state.token;
    if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    const res = await fetch(url, Object.assign({}, options, { headers }));
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) {
      if (res.status === 403 && data.code === "MFA_REQUIRED" && state.token) {
        showMfa(data, state.token);
        const mfaErr = new Error(t("mfa.required")); mfaErr.status = res.status; mfaErr.mfaHandled = true; throw mfaErr;
      }
      if (url.includes("super-admin-api")) { saveToken(null); showAuthGate(data.error || "Session expired or unauthorized."); }
      const err = new Error(data.error || "Unauthorized"); err.status = res.status; throw err;
    }
    if (!res.ok) { const err = new Error(data.error || "Request failed (" + res.status + ")"); err.status = res.status; throw err; }
    return data;
  }
  function applyLang() {
    document.documentElement.lang = state.lang;
    document.title = t("doc.title");
    document.querySelectorAll("[data-sa-i18n]").forEach(el => { el.textContent = t(el.getAttribute("data-sa-i18n")); });
    document.querySelectorAll("[data-sa-i18n-aria]").forEach(el => { el.setAttribute("aria-label", t(el.getAttribute("data-sa-i18n-aria"))); });
    document.querySelectorAll("[data-sa-lang]").forEach(btn => {
      const on = btn.getAttribute("data-sa-lang") === state.lang;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    renderSidebarNav();
    if (state.actor) {
      $("sa-page-title").textContent = t("nav." + state.section);
      renderSessionExpiry();
      rerenderSection();
      rerenderModal();
    } else {
      renderGateError();
      renderMfa();
    }
  }
  function renderSessionExpiry() {
    $("sa-session-exp").textContent = state.sessionExpiresAt ? t("session.expires", { date: fmtDate(state.sessionExpiresAt) }) : "";
  }
  function renderSidebarNav() {
    const nav = $("sa-nav"); if (!nav) return;
    nav.innerHTML = SECTIONS.map(sec =>
      '<button type="button" role="tab" aria-selected="' + (state.section === sec ? "true" : "false") + '" class="sa-nav-item ' + (state.section === sec ? "is-active" : "") + '" data-sa-section="' + sec + '">' +
      (ICONS[sec] || "") + "<span>" + esc(t("nav." + sec)) + "</span></button>"
    ).join("");
  }
  function renderGateError() {
    const errEl = $("sa-auth-error");
    if (state.gateError) { errEl.textContent = state.gateError.startsWith("@") ? t(state.gateError.slice(1)) : errText(state.gateError, "err.invalidCredentials"); errEl.hidden = false; } else { errEl.hidden = true; }
  }
  let mfa = null;
  function clearMfa() {
    mfa = null;
    const box = $("sa-mfa");
    if (!box) return;
    box.hidden = true;
    $("sa-mfa-qr").removeAttribute("src");
    $("sa-mfa-secret").textContent = "";
    $("sa-mfa-code").value = "";
    $("sa-login-form").hidden = false;
    document.querySelectorAll("#sa-auth-gate .sa-login-copy").forEach(el => { el.hidden = false; });
  }
  function renderMfa() {
    if (!mfa) return;
    const unsupported = mfa.enrolled && !mfa.factorId;
    $("sa-mfa-desc").textContent = unsupported ? t("mfa.unsupported")
      : mfa.enrolled ? t("mfa.verifyDesc")
      : mfa.secret ? t("mfa.scan") : t("mfa.enrollDesc");
    $("sa-mfa-enroll").hidden = mfa.enrolled || Boolean(mfa.secret);
    $("sa-mfa-setup").hidden = !mfa.secret;
    $("sa-mfa-form").hidden = !mfa.factorId;
    $("sa-mfa-qr").hidden = !mfa.qr;
    $("sa-mfa-qr").alt = t("mfa.qr");
    if (mfa.qr) $("sa-mfa-qr").src = mfa.qr; else $("sa-mfa-qr").removeAttribute("src");
    $("sa-mfa-secret").textContent = mfa.secret || "";
    const err = $("sa-mfa-error");
    err.hidden = !mfa.error;
    err.textContent = mfa.error ? t(mfa.error) : "";
    for (const id of ["sa-mfa-enroll", "sa-mfa-verify", "sa-mfa-cancel"]) $(id).disabled = Boolean(mfa.busy);
  }
  function showMfa(data, token) {
    // Keep the first-factor token only in memory.
    saveToken(null);
    showAuthGate("");
    mfa = { token, enrolled: Boolean(data.mfa_enrolled), factorId: data.mfa_enrolled ? (data.factor_id || null) : null,
      secret: "", qr: "", error: "", busy: false };
    $("sa-login-form").hidden = true;
    document.querySelectorAll("#sa-auth-gate .sa-login-copy").forEach(el => { el.hidden = true; });
    $("sa-mfa").hidden = false;
    renderMfa();
  }
  async function mfaRequest(payload, token) {
    const res = await fetch("/.netlify/functions/super-admin-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(payload),
      cache: "no-store"
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  async function submitMfa(action) {
    if (!mfa || mfa.busy) return;
    const current = mfa;
    const code = $("sa-mfa-code").value.trim();
    if (action === "mfa_verify" && !/^[0-9]{6}$/.test(code)) {
      current.error = "mfa.invalid"; renderMfa(); return;
    }
    current.busy = true; current.error = ""; renderMfa();
    try {
      const payload = action === "mfa_enroll" ? { action } : { action, code, factor_id: current.factorId };
      const result = await mfaRequest(payload, current.token);
      if (mfa !== current) return;
      if (result.status === 401) {
        showAuthGate(""); state.gateError = "@err.sessionExpired"; renderGateError(); return;
      }
      if (!result.ok) {
        if (result.data.code === "MFA_ALREADY_ENROLLED") {
          showAuthGate(""); return;
        }
        current.error = result.data.code === "MFA_INVALID" ? "mfa.invalid"
          : result.status === 429 ? "err.tooManyAttempts"
          : SERVER_ERRORS[result.data.error] === "err.auditUnavailable" ? "err.auditUnavailable"
          : "mfa.unavailable";
        return;
      }
      if (action === "mfa_enroll") {
        current.factorId = result.data.factor_id;
        current.secret = result.data.secret;
        const qr = typeof result.data.qr_code === "string" ? result.data.qr_code.trim() : "";
        let rawSvg = qr;
        const dataMatch = /^data:image\/svg\+xml(?:;[^,]*)?,(.*)$/is.exec(qr);
        if (dataMatch) {
          try { rawSvg = /;base64,/i.test(qr) ? atob(dataMatch[1]) : decodeURIComponent(dataMatch[1]); } catch { rawSvg = dataMatch[1]; }
        }
        current.qr = /^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(rawSvg.trim())
          ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(rawSvg.trim()) : "";
      } else if (result.data.authorized && result.data.access_token) {
        saveToken(result.data.access_token);
        state.actor = result.data.user;
        state.sessionExpiresAt = result.data.expires_at || null;
        showAppShell();
      } else {
        current.error = "mfa.unavailable";
      }
    } catch {
      if (mfa === current) current.error = "mfa.unavailable";
    } finally {
      if (mfa === current) {
        current.busy = false;
        if (action === "mfa_verify") $("sa-mfa-code").value = "";
        renderMfa();
      }
    }
  }
  $("sa-mfa-enroll").onclick = () => submitMfa("mfa_enroll");
  $("sa-mfa-form").onsubmit = (e) => { e.preventDefault(); submitMfa("mfa_verify"); };
  $("sa-mfa-cancel").onclick = async () => {
    const token = mfa && mfa.token;
    showAuthGate("");
    if (token) { try { await mfaRequest({ action: "logout" }, token); } catch {} }
  };

  function showAuthGate(errorMsg) {
    clearMfa();
    $("sa-app").hidden = true; $("sa-auth-gate").hidden = false; state.actor = null;
    state.gateError = errorMsg || ""; state.modal = null;
    renderGateError();
  }
  function showAppShell() {
    clearMfa();
    $("sa-auth-gate").hidden = true; $("sa-app").hidden = false;
    $("sa-actor-email").textContent = (state.actor && state.actor.email) || DASH;
    renderSessionExpiry();
    renderSidebarNav(); loadSection(state.section);
  }
  function toggleDrawer(open) { $("sa-command-panel").classList.toggle("is-open", open); $("sa-drawer-backdrop").hidden = !open; }
  function showModal(html) { $("sa-modal-panel").innerHTML = html; $("sa-modal-host").hidden = false; }
  function closeModal() { state.modal = null; $("sa-modal-host").hidden = true; $("sa-modal-panel").innerHTML = ""; }
  function statusBadge(status) {
    const s = String(status || "").toLowerCase();
    const label = esc(statusLabel(status));
    if (["online","active","connected","paid","published","succeeded","operational","success","actual"].includes(s)) return '<span class="sa-badge sa-badge-ok">' + label + "</span>";
    if (["recently_active","trialing","pending","expiring","queued","processing","partial_data","unconfirmed"].includes(s)) return '<span class="sa-badge sa-badge-warn">' + label + "</span>";
    if (["suspended","failed","error","denied","cancelled","reauthorization_required","degraded"].includes(s)) return '<span class="sa-badge sa-badge-danger">' + label + "</span>";
    return '<span class="sa-badge sa-badge-muted">' + label + "</span>";
  }
  function kpiCard(label, value, meta, badgeHtml) {
    const v = (value === undefined || value === null || value === "") ? DASH : value;
    return '<div class="sa-card"><div class="sa-kpi-label"><span>' + esc(label) + "</span>" + (badgeHtml || "") + '</div><div class="sa-kpi-value">' + esc(v) + "</div>" + (meta ? '<div class="sa-kpi-meta">' + esc(meta) + "</div>" : "") + "</div>";
  }
  function renderLoading() { $("sa-content").innerHTML = '<div class="sa-kpi-grid" aria-busy="true" aria-label="' + esc(t("common.loading")) + '">' + '<div class="sa-skeleton"></div>'.repeat(4) + '</div><div class="sa-skeleton" style="height:260px"></div>'; }
  function renderError(msg) { $("sa-content").innerHTML = '<div class="sa-alert sa-alert-error">' + esc(msg) + "</div>"; }
  function renderFinanceChartSvg(series) {
    if (!Array.isArray(series) || !series.length) return '<div class="sa-empty">' + esc(t("common.noData")) + "</div>";
    const w = 720, h = 230, padL = 56, padR = 16, padT = 18, padB = 34;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const num = (v) => (isNum(v) ? Number(v) : 0);
    const values = series.flatMap(d => [num(d.revenue_usd), num(d.costs_usd), num(d.net_profit_usd)]);
    const maxVal = Math.max(10, ...values.map(v => Math.abs(v)));
    const minVal = Math.min(0, ...values);
    const span = Math.max(1, maxVal - minVal);
    const yFor = (v) => padT + ((maxVal - num(v)) / span) * plotH;
    const zeroY = yFor(0);
    const groupW = plotW / series.length;
    const barW = Math.max(6, Math.min(18, groupW * 0.28));
    const bars = series.map((d, i) => {
      const cx = padL + i * groupW + groupW / 2;
      const revY = yFor(d.revenue_usd), revH = Math.max(1, zeroY - revY);
      const costY = yFor(d.costs_usd), costH = Math.max(1, zeroY - costY);
      const label = series.length > 10 && i % 2 === 1 ? "" : String(d.label ?? "").slice(-5);
      return '<rect x="' + (cx - barW - 1).toFixed(1) + '" y="' + revY.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + revH.toFixed(1) + '" rx="3" fill="#8b5cf6"><title>' + esc(d.label) + " · " + esc(t("chart.revenue")) + ": " + fmtUsd(d.revenue_usd) + "</title></rect>" +
        '<rect x="' + (cx + 1).toFixed(1) + '" y="' + costY.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + costH.toFixed(1) + '" rx="3" fill="#f59e0b"><title>' + esc(d.label) + " · " + esc(t("chart.costs")) + ": " + fmtUsd(d.costs_usd) + "</title></rect>" +
        (label ? '<text x="' + cx.toFixed(1) + '" y="' + (h - 10) + '" text-anchor="middle" fill="#a69ec4" font-size="10">' + esc(label) + "</text>" : "");
    }).join("");
    const pts = series.map((d, i) => (padL + i * groupW + groupW / 2).toFixed(1) + "," + yFor(d.net_profit_usd).toFixed(1)).join(" ");
    return '<div class="sa-chart-box"><svg class="sa-chart-svg" viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="' + esc(t("aria.chart")) + '">' +
      '<line x1="' + padL + '" x2="' + (w - padR) + '" y1="' + zeroY.toFixed(1) + '" y2="' + zeroY.toFixed(1) + '" stroke="rgba(167,139,250,0.28)" stroke-dasharray="4 4"/>' +
      '<text x="' + (padL - 8) + '" y="' + (padT + 4) + '" text-anchor="end" fill="#a69ec4" font-size="10">' + fmtUsd(maxVal) + "</text>" +
      '<text x="' + (padL - 8) + '" y="' + (zeroY + 4) + '" text-anchor="end" fill="#a69ec4" font-size="10">$0</text>' +
      (minVal < 0 ? '<text x="' + (padL - 8) + '" y="' + (padT + plotH) + '" text-anchor="end" fill="#a69ec4" font-size="10">' + fmtUsd(minVal) + "</text>" : "") +
      bars + '<polyline fill="none" stroke="#22c55e" stroke-width="2.2" points="' + pts + '"/></svg>' +
      '<div class="sa-chart-legend"><span><span class="sa-legend-dot" style="background:#8b5cf6"></span>' + esc(t("chart.legendRevenue")) + '</span><span><span class="sa-legend-dot" style="background:#f59e0b"></span>' + esc(t("chart.legendCosts")) + '</span><span><span class="sa-legend-dot" style="background:#22c55e"></span>' + esc(t("chart.legendProfit")) + "</span></div></div>";
  }
  function dataQualityMessages(data) {
    const quality = obj(obj(data).data_quality);
    const errors = arr(quality.query_errors);
    const messages = [];
    if (quality.auth_users_complete === false) messages.push(t("quality.authIncomplete"));
    if (errors.length) messages.push(t("quality.queryErrors", { count: fmtNum(errors.length) }));
    return messages;
  }
  function dataQualityAlert(data) {
    const messages = dataQualityMessages(data);
    if (!messages.length) return "";
    return '<div class="sa-alert sa-alert-warn" role="alert"><strong>' + esc(t("quality.title")) +
      '</strong><ul>' + messages.map(message => '<li>' + esc(message) + '</li>').join("") + '</ul></div>';
  }
  function renderOverview(data) {
    const d = obj(data), k = obj(d.kpis), act = obj(d.live_activity);
    const planPills = Object.entries(obj(k.users_by_plan)).map(([p, c]) => '<span class="sa-badge sa-badge-accent">' + esc(upper(p)) + ": " + esc(fmtNum(c)) + "</span>").join(" ");
    $("sa-content").innerHTML =
      (d.presence_tracking_ready === false ? '<div class="sa-alert sa-alert-warn">' + esc(t("overview.presencePending")) + "</div>" : "") +
      dataQualityAlert(d) +
      '<div class="sa-kpi-grid">' +
        kpiCard(t("overview.totalUsers"), fmtNum(k.total_registered_users), t("overview.newUsers", { today: fmtNum(k.new_registrations_today), week: fmtNum(k.new_registrations_week) })) +
        kpiCard(t("overview.online"), fmtNum(k.currently_online_users), t("overview.recentlyActive", { count: fmtNum(k.recently_active_users) }), statusBadge("online")) +
        kpiCard(t("overview.activeUsers"), fmtNum(k.active_users_today) + " / " + fmtNum(k.active_users_week) + " / " + fmtNum(k.active_users_month), t("overview.activeUsersMeta")) +
        kpiCard(t("overview.workspaces"), fmtNum(k.active_workspaces) + " / " + fmtNum(k.inactive_workspaces), t("overview.workspacesMeta")) +
        kpiCard(t("overview.connectedSocial"), fmtNum(k.total_connected_social_accounts), t("overview.totalAccounts", { count: fmtNum(k.total_social_accounts) })) +
        kpiCard(t("overview.scheduledPosts"), fmtNum(k.total_scheduled_posts), t("overview.postsMeta", { published: fmtNum(k.successful_publications), failed: fmtNum(k.failed_publications) })) +
        kpiCard(t("overview.activeAgents"), fmtNum(k.active_ai_agents), t("overview.agentsMeta")) +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("overview.byPlan")) + '</h2></div><div style="display:flex;gap:8px;flex-wrap:wrap">' + (planPills || esc(t("common.noData"))) + "</div></div>" +
      '<div class="sa-grid-2">' +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("overview.onlineUsers")) + '</h2></div><div class="sa-list">' +
          (arr(act.online_users).length ? act.online_users.map(u => '<div class="sa-list-row"><div><strong>' + esc(u.name) + '</strong><div class="sa-mono">' + esc(u.email) + " · " + esc(u.last_path) + "</div></div><div>" + statusBadge("online") + ' <span class="sa-mono">' + fmtDate(u.last_seen_at) + "</span></div></div>").join("") : '<div class="sa-empty">' + esc(t("overview.noOnline")) + "</div>") +
        "</div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("overview.suspicious")) + '</h2></div><div class="sa-list">' +
          ((arr(act.suspicious_auth).length + arr(act.failed_jobs).length) ? [
            ...arr(act.suspicious_auth).map(s => '<div class="sa-list-row"><div><strong>' + esc(s.action) + '</strong><div class="sa-mono">' + esc(s.actor_email) + "</div></div><div>" + statusBadge("denied") + ' <span class="sa-mono">' + fmtDate(s.created_at) + "</span></div></div>"),
            ...arr(act.failed_jobs).map(j => '<div class="sa-list-row"><div><strong>' + esc(j.source) + '</strong><div class="sa-mono">' + esc(j.error) + "</div></div><div>" + statusBadge("failed") + ' <span class="sa-mono">' + fmtDate(j.created_at) + "</span></div></div>")
          ].join("") : '<div class="sa-empty">' + esc(t("overview.noSuspicious")) + "</div>") +
        "</div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("overview.recentRegistrations")) + '</h2></div><div class="sa-list">' +
          (arr(act.recent_registrations).slice(0, 5).map(r => '<div class="sa-list-row"><div><strong>' + esc(r.name) + '</strong><div class="sa-mono">' + esc(r.email) + '</div></div><span class="sa-mono">' + fmtDate(r.created_at) + "</span></div>").join("") || '<div class="sa-empty">' + esc(t("common.noData")) + "</div>") +
        "</div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("overview.recentPayments")) + '</h2></div><div class="sa-list">' +
          (arr(act.recent_payments).slice(0, 5).map(p => '<div class="sa-list-row"><div><strong>' + esc(p.order_code) + '</strong> <span class="sa-mono">' + esc(p.provider) + " · " + esc(p.plan_id) + "</span></div><div>" + statusBadge(p.status) + " <strong>" + esc(isNum(p.amount) ? fmtNum(p.amount) : DASH) + " " + esc(String(p.currency || "").toUpperCase()) + "</strong></div></div>").join("") || '<div class="sa-empty">' + esc(t("overview.noPayments")) + "</div>") +
        "</div></div>" +
      "</div>";
  }
  const opt = (value, label, current) => '<option value="' + esc(value) + '" ' + (current === value ? "selected" : "") + ">" + esc(label) + "</option>";
  function renderUsers(data) {
    const d = obj(data), q = state.usersQuery, p = Object.assign({ page: 1, total_pages: 1, total: 0 }, obj(d.pagination));
    const users = arr(d.users);
    $("sa-content").innerHTML =
      dataQualityAlert(d) +
      '<div class="sa-card"><div class="sa-toolbar">' +
        '<input id="sa-u-search" class="sa-input" type="search" value="' + esc(q.q) + '" placeholder="' + esc(t("users.searchPlaceholder")) + '" aria-label="' + esc(t("users.searchPlaceholder")) + '">' +
        '<select id="sa-u-plan" class="sa-select" aria-label="' + esc(t("users.allPlans")) + '">' + opt("all", t("users.allPlans"), q.plan) + arr(d.available_plans).map(pl => opt(pl, upper(pl), q.plan)).join("") + "</select>" +
        '<select id="sa-u-status" class="sa-select" aria-label="' + esc(t("users.allStatuses")) + '">' + opt("all", t("users.allStatuses"), q.status) + opt("active", t("users.active"), q.status) + opt("suspended", t("users.suspended"), q.status) + opt("unconfirmed", t("users.unconfirmed"), q.status) + "</select>" +
        '<select id="sa-u-online" class="sa-select" aria-label="' + esc(t("users.allPresence")) + '">' + opt("all", t("users.allPresence"), q.online) + opt("online", t("users.online5"), q.online) + opt("recently_active", t("users.recentlyActive"), q.online) + opt("offline", t("users.offline"), q.online) + "</select>" +
        '<button id="sa-u-apply" type="button" class="sa-btn sa-btn-primary">' + esc(t("common.filter")) + "</button></div>" +
      '<div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.user")) + "</th><th>" + esc(t("th.presence")) + "</th><th>" + esc(t("th.planStatus")) + "</th><th>" + esc(t("th.workspace")) + '</th><th class="sa-num">' + esc(t("th.social")) + '</th><th class="sa-num">' + esc(t("th.posts")) + '</th><th class="sa-num">' + esc(t("th.aiUsage")) + '</th><th class="sa-num">' + esc(t("th.payments")) + "</th><th>" + esc(t("th.account")) + "</th><th>" + esc(t("th.actions")) + "</th></tr></thead><tbody>" +
      (users.length ? users.map(u =>
        "<tr><td><strong>" + esc(u.name) + '</strong><div class="sa-mono">' + esc(u.email) + '</div><div class="sa-mono">' + esc(shortId(u.user_id)) + "</div></td>" +
        "<td>" + statusBadge(u.online_status) + '<div class="sa-mono">' + fmtDate(u.last_login_at) + "</div></td>" +
        '<td><span class="sa-badge sa-badge-accent">' + esc(upper(u.subscription_plan)) + "</span> " + statusBadge(u.subscription_status) + "</td>" +
        "<td>" + esc(workspaceName(u.workspace_name)) + "</td>" +
        '<td class="sa-num">' + esc(fmtNum(u.connected_social_accounts)) + "</td>" +
        '<td class="sa-num">' + esc(fmtNum(u.posts_created)) + " / " + esc(fmtNum(u.posts_published)) + "</td>" +
        '<td class="sa-num">' + fmtUsd(u.ai_usage_usd) + "</td>" +
        '<td class="sa-num">' + fmtUsd(u.total_payments_usd) + "</td>" +
        "<td>" + statusBadge(u.account_status) + "</td>" +
        '<td><div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="sa-btn sa-btn-secondary sa-btn-sm" data-sa-user-detail="' + esc(u.user_id) + '">' + esc(t("users.profile")) + "</button>" +
        (u.workspace_id ? '<button type="button" class="sa-btn sa-btn-secondary sa-btn-sm" data-sa-change-sub="' + esc(u.workspace_id) + '" data-sa-cur-plan="' + esc(u.subscription_plan) + '">' + esc(t("users.plan")) + "</button>" : "") +
        '<button type="button" class="sa-btn ' + (u.account_status === "suspended" ? "sa-btn-secondary" : "sa-btn-danger") + ' sa-btn-sm" data-sa-toggle-user="' + esc(u.user_id) + '" data-sa-next-status="' + (u.account_status === "suspended" ? "active" : "suspended") + '" data-sa-user-email="' + esc(u.email) + '">' + esc(u.account_status === "suspended" ? t("users.reactivate") : t("users.suspend")) + "</button></div></td></tr>"
      ).join("") : '<tr><td colspan="10"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      '</tbody></table></div><div class="sa-pagination"><span>' + esc(t("page.users", { page: fmtNum(p.page), pages: fmtNum(p.total_pages), total: fmtNum(p.total) })) + '</span><div class="sa-pagination-actions"><button type="button" class="sa-btn sa-btn-secondary sa-btn-sm" id="sa-u-prev" ' + (p.page <= 1 ? "disabled" : "") + ">" + esc(t("common.prev")) + '</button><button type="button" class="sa-btn sa-btn-secondary sa-btn-sm" id="sa-u-next" ' + (p.page >= p.total_pages ? "disabled" : "") + ">" + esc(t("common.next")) + "</button></div></div></div>";
    $("sa-u-apply").onclick = () => {
      state.usersQuery.q = $("sa-u-search").value.trim(); state.usersQuery.plan = $("sa-u-plan").value;
      state.usersQuery.status = $("sa-u-status").value; state.usersQuery.online = $("sa-u-online").value;
      state.usersQuery.page = 1; loadSection("users");
    };
    $("sa-u-prev").onclick = () => { state.usersQuery.page = Math.max(1, p.page - 1); loadSection("users"); };
    $("sa-u-next").onclick = () => { state.usersQuery.page = p.page + 1; loadSection("users"); };
  }
  function renderUserDetail(data) {
    const d = obj(data), u = obj(d.user);
    showModal(
      dataQualityAlert(d) +
      '<div class="sa-card-header"><div><h2 class="sa-card-title">' + esc(u.name || DASH) + '</h2><p class="sa-card-sub">' + esc(u.email) + " · " + esc(u.user_id) + '</p></div><button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-sa-close-modal>' + esc(t("common.close")) + "</button></div>" +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">' + statusBadge(u.account_status) + statusBadge(u.online_status) + '<span class="sa-badge sa-badge-muted">' + esc(t("detail.registered", { date: fmtDate(u.registered_at) })) + "</span></div>" +
      '<h3 class="sa-card-title" style="margin:14px 0 8px">' + esc(t("detail.workspaces", { count: fmtNum(arr(d.workspaces).length) })) + '</h3><div class="sa-list">' + (arr(d.workspaces).map(w => '<div class="sa-list-row"><strong>' + esc(w.name) + '</strong><span class="sa-badge sa-badge-accent">' + esc(roleLabel(w.role)) + "</span></div>").join("") || '<div class="sa-empty">' + esc(t("detail.noWorkspaces")) + "</div>") + "</div>" +
      '<h3 class="sa-card-title" style="margin:14px 0 8px">' + esc(t("detail.social", { count: fmtNum(arr(d.social_accounts).length) })) + '</h3><div class="sa-list">' + (arr(d.social_accounts).map(a => '<div class="sa-list-row"><div><strong>' + esc(a.platform) + "</strong> · " + esc(a.account_name) + "</div>" + statusBadge(a.status) + "</div>").join("") || '<div class="sa-empty">' + esc(t("common.none")) + "</div>") + "</div>" +
      '<h3 class="sa-card-title" style="margin:14px 0 8px">' + esc(t("detail.payments", { count: fmtNum(arr(d.payment_history).length) })) + '</h3><div class="sa-list">' + (arr(d.payment_history).map(p => '<div class="sa-list-row"><div><strong>' + esc(p.order_code) + "</strong> · " + esc(p.plan_id) + "</div><div>" + statusBadge(p.status) + " <strong>" + esc(isNum(p.amount) ? fmtNum(p.amount) : DASH) + " " + esc(String(p.currency || "").toUpperCase()) + "</strong></div></div>").join("") || '<div class="sa-empty">' + esc(t("detail.noPayments")) + "</div>") + "</div>"
    );
  }
  async function openUserDetailDrawer(userId) {
    state.modal = { type: "detail-loading" };
    showModal('<div class="sa-empty">' + esc(t("common.loading")) + "</div>");
    try {
      const d = await apiFetch("/.netlify/functions/super-admin-api?section=user-detail&user_id=" + encodeURIComponent(userId));
      state.modal = { type: "detail", data: d };
      renderUserDetail(d);
    } catch (err) {
      state.modal = { type: "error", message: err.message };
      renderModalError(err.message);
    }
  }
  function renderModalError(message) {
    showModal('<div class="sa-alert sa-alert-error">' + esc(errText(message, "err.loadSection")) + '</div><button type="button" class="sa-btn sa-btn-ghost" style="margin-top:12px" data-sa-close-modal>' + esc(t("common.close")) + "</button>");
  }
  function planOption(id, current) { return '<option value="' + id + '" ' + (current === id ? "selected" : "") + ">" + esc(t("plan." + id)) + "</option>"; }
  function openChangeSubscriptionModal(workspaceId, currentPlan) {
    state.modal = { type: "sub", workspaceId, currentPlan };
    showModal(
      '<div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("sub.title")) + '</h2><button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-sa-close-modal>' + esc(t("common.close")) + "</button></div>" +
      '<p class="sa-card-sub" style="margin-bottom:14px">' + esc(t("sub.desc")) + '</p><form id="sa-sub-form" class="sa-form">' +
      '<label class="sa-field"><span>' + esc(t("sub.plan")) + '</span><select id="sa-sub-plan">' + ["free", "starter", "growth", "business"].map(id => planOption(id, currentPlan)).join("") + "</select></label>" +
      '<label class="sa-field"><span>' + esc(t("sub.status")) + '</span><select id="sa-sub-status">' + ["active", "trialing", "cancelled", "inactive"].map(s => '<option value="' + s + '">' + esc(t("substatus." + s)) + "</option>").join("") + "</select></label>" +
      '<label class="sa-field"><span>' + esc(t("sub.reason")) + '</span><input id="sa-sub-reason" type="text" required minlength="3" placeholder="' + esc(t("sub.reasonPlaceholder")) + '"></label>' +
      '<div id="sa-modal-err" class="sa-alert sa-alert-error" hidden></div><button type="submit" class="sa-btn sa-btn-primary">' + esc(t("sub.confirm")) + "</button></form>"
    );
    $("sa-sub-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch("/.netlify/functions/super-admin-api", { method: "POST", body: JSON.stringify({ action: "change_subscription", workspace_id: workspaceId, plan_id: $("sa-sub-plan").value, status: $("sa-sub-status").value, reason: $("sa-sub-reason").value.trim() }) });
        closeModal(); loadSection("users");
      } catch (err) { $("sa-modal-err").textContent = errText(err.message); $("sa-modal-err").hidden = false; }
    };
  }
  function openToggleUserModal(userId, nextStatus, email) {
    state.modal = { type: "toggle", userId, nextStatus, email };
    const suspend = nextStatus === "suspended";
    showModal(
      '<div class="sa-card-header"><h2 class="sa-card-title">' + esc(suspend ? t("toggle.suspendTitle") : t("toggle.reactivateTitle")) + '</h2><button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-sa-close-modal>' + esc(t("common.close")) + "</button></div>" +
      '<p class="sa-card-sub" style="margin-bottom:14px">' + esc(t("toggle.target", { email: email || DASH })) + '</p><form id="sa-suspend-form" class="sa-form">' +
      '<label class="sa-field"><span>' + esc(t("toggle.reason")) + '</span><input id="sa-suspend-reason" type="text" required minlength="3" placeholder="' + esc(t("toggle.reasonPlaceholder")) + '"></label>' +
      '<div id="sa-modal-err" class="sa-alert sa-alert-error" hidden></div><button type="submit" class="sa-btn ' + (suspend ? "sa-btn-danger" : "sa-btn-primary") + '">' + esc(suspend ? t("toggle.confirmSuspend") : t("toggle.confirmReactivate")) + "</button></form>"
    );
    $("sa-suspend-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch("/.netlify/functions/super-admin-api", { method: "POST", body: JSON.stringify({ action: "set_account_status", user_id: userId, status: nextStatus, reason: $("sa-suspend-reason").value.trim() }) });
        closeModal(); loadSection("users");
      } catch (err) { $("sa-modal-err").textContent = errText(err.message); $("sa-modal-err").hidden = false; }
    };
  }
  function renderWorkspaces(data) {
    const d = obj(data), p = Object.assign({ page: 1, total_pages: 1, total: 0 }, obj(d.pagination));
    const list = arr(d.workspaces);
    $("sa-content").innerHTML = '<div class="sa-card"><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.workspace")) + "</th><th>" + esc(t("th.slug")) + "</th><th>" + esc(t("th.status")) + "</th><th>" + esc(t("th.plan")) + '</th><th class="sa-num">' + esc(t("th.members")) + '</th><th class="sa-num">' + esc(t("th.social")) + "</th><th>" + esc(t("th.created")) + "</th></tr></thead><tbody>" +
      (list.length ? list.map(w => "<tr><td><strong>" + esc(w.name) + '</strong><div class="sa-mono">' + esc(shortId(w.id)) + '</div></td><td class="sa-mono">' + esc(w.slug) + "</td><td>" + statusBadge(w.status) + '</td><td><span class="sa-badge sa-badge-accent">' + esc(upper(w.plan_id)) + "</span> " + statusBadge(w.subscription_status) + '</td><td class="sa-num">' + esc(fmtNum(w.members_count)) + '</td><td class="sa-num">' + esc(fmtNum(w.social_accounts_count)) + '</td><td class="sa-mono">' + fmtDate(w.created_at) + "</td></tr>").join("") : '<tr><td colspan="7"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      '</tbody></table></div><div class="sa-pagination"><span>' + esc(t("page.workspaces", { page: fmtNum(p.page), pages: fmtNum(p.total_pages), total: fmtNum(p.total) })) + "</span></div></div>";
  }
  function renderSubscriptions(data) {
    const d = obj(data), m = obj(d.metrics);
    $("sa-content").innerHTML =
      '<div class="sa-alert sa-alert-info">' + esc(t("subs.catalog", { source: d.catalog_source || DASH, live: d.live_payments_enabled ? t("common.yes") : t("common.no") })) + "</div>" +
      '<div class="sa-kpi-grid">' +
        kpiCard(t("subs.conversion"), fmtPct(m.conversion_rate_pct), t("subs.conversionMeta"), statusBadge(m.conversion_status)) +
        kpiCard(t("subs.churn"), fmtPct(m.churn_rate_pct), t("subs.churnMeta"), statusBadge(m.churn_status)) +
      "</div>" +
      '<div class="sa-card"><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.plan")) + '</th><th class="sa-num">' + esc(t("th.monthlyPrice")) + '</th><th class="sa-num">' + esc(t("th.activation")) + '</th><th class="sa-num">' + esc(t("th.subscribers")) + '</th><th class="sa-num">' + esc(t("th.active")) + '</th><th class="sa-num">' + esc(t("th.trial")) + '</th><th class="sa-num">' + esc(t("th.cancelled")) + '</th><th class="sa-num">' + esc(t("th.verifiedRevenueUsd")) + "</th></tr></thead><tbody>" +
      arr(d.plans).map(pl => "<tr><td><strong>" + esc(pl.name) + "</strong> " + (pl.defined_in_catalog === false ? '<span class="sa-badge sa-badge-warn">' + esc(t("subs.notInCatalog")) + "</span>" : "") + '</td><td class="sa-num">' + (isNum(pl.monthly_usd) ? fmtUsd(pl.monthly_usd) : t("common.unavailable")) + '</td><td class="sa-num">' + (isNum(pl.activation_usd) ? fmtUsd(pl.activation_usd) : t("common.unavailable")) + '</td><td class="sa-num">' + esc(fmtNum(pl.subscribers)) + '</td><td class="sa-num">' + esc(fmtNum(pl.active)) + '</td><td class="sa-num">' + esc(fmtNum(pl.trial)) + '</td><td class="sa-num">' + esc(fmtNum(pl.cancelled)) + '</td><td class="sa-num"><strong>' + fmtUsd(pl.verified_revenue_usd) + "</strong></td></tr>").join("") +
      "</tbody></table></div></div>";
  }
  function renderFinance(data) {
    const d = obj(data);
    state.lastFinanceData = d;
    const rev = obj(d.revenue), pay = obj(d.payments), cost = obj(d.costs), prof = obj(d.profitability), arrM = obj(rev.arr);
    const charts = obj(d.charts);
    const missing = arr(prof.missing_sources);
    const storageInfraKnown = isNum(cost.storage_usd) || isNum(cost.infrastructure_usd);
    $("sa-content").innerHTML =
      (missing.length ? '<div class="sa-alert sa-alert-warn"><strong>' + esc(t("finance.missingSources")) + '</strong><ul style="margin:6px 0 0 18px;padding:0">' + missing.map(s => "<li>" + esc(missingSourceText(s)) + "</li>").join("") + "</ul></div>" : "") +
      '<div class="sa-kpi-grid">' +
        kpiCard(t("finance.totalRevenue"), fmtUsd(rev.total_usd), t("finance.uzsSeparate", { amount: fmtNum(isNum(rev.total_uzs) ? rev.total_uzs : 0) }), statusBadge("actual")) +
        kpiCard(t("finance.mrr"), isNum(rev.mrr_usd) ? fmtUsd(rev.mrr_usd) : t("common.unavailable"), t("finance.mrrMeta"), statusBadge(rev.mrr_status)) +
        kpiCard(t("finance.arr"), isNum(arrM.value_usd) ? fmtUsd(arrM.value_usd) : t("common.unavailable"), arrReasonText(arrM), statusBadge(arrM.status)) +
        kpiCard(t("finance.revenuePeriods"), fmtUsd(rev.today_usd), t("finance.revenuePeriodsMeta", { week: fmtUsd(rev.week_usd), month: fmtUsd(rev.month_usd) })) +
        kpiCard(t("finance.aiCosts"), fmtUsd(cost.ai_usd), t("finance.aiCostsMeta", { settled: fmtUsd(cost.ai_settled_usd), uncertain: fmtUsd(cost.ai_uncertain_reserved_usd) })) +
        kpiCard(t("finance.videoCosts"), fmtUsd(cost.video_rendering_usd), t("finance.videoCostsMeta")) +
        kpiCard(t("finance.storageInfra"), storageInfraKnown ? fmtUsd((Number(cost.storage_usd) || 0) + (Number(cost.infrastructure_usd) || 0)) : t("common.unavailable"), t("finance.storageInfraMeta", { storage: fmtUsd(cost.storage_usd), infra: fmtUsd(cost.infrastructure_usd) }), statusBadge(cost.storage_status === "actual" && cost.infrastructure_status === "actual" ? "actual" : "partial_data")) +
        kpiCard(t("finance.grossProfit"), fmtUsd(prof.gross_profit_usd), t("finance.grossProfitMeta"), statusBadge(prof.completeness)) +
        kpiCard(t("finance.netProfit"), fmtUsd(prof.net_profit_usd), t("finance.netProfitMeta"), statusBadge(prof.completeness)) +
        kpiCard(t("finance.paymentsHealth"), t("finance.paidFailed", { paid: fmtNum(pay.successful_count), failed: fmtNum(pay.failed_count) }), t("finance.paymentsMeta", { refunds: fmtUsd(pay.refunded_usd), outstanding: fmtUsd(pay.outstanding_usd) })) +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><div><h2 class="sa-card-title">' + esc(t("finance.chartTitle")) + '</h2><p class="sa-card-sub">' + esc(t("finance.chartSub")) + '</p></div><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div class="sa-tabs" role="tablist">' +
      ["daily","weekly","monthly","yearly"].map(per => '<button type="button" class="sa-tab ' + (state.chartPeriod === per ? "is-active" : "") + '" data-sa-chart-period="' + per + '">' + esc(t("period." + per)) + "</button>").join("") +
      '</div><button type="button" id="sa-add-expense-btn" class="sa-btn sa-btn-primary sa-btn-sm">' + esc(t("finance.recordExpense")) + '</button></div></div><div id="sa-finance-chart-wrap">' + renderFinanceChartSvg(charts[state.chartPeriod]) + "</div></div>" +
      '<div class="sa-grid-2">' +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("finance.byPlan")) + '</h2></div><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.plan")) + '</th><th class="sa-num">' + esc(t("th.paidOrders")) + '</th><th class="sa-num">' + esc(t("th.usdRevenue")) + '</th><th class="sa-num">' + esc(t("th.uzsRevenue")) + "</th></tr></thead><tbody>" +
          (arr(rev.by_plan).length ? rev.by_plan.map(p => "<tr><td><strong>" + esc(p.plan_name) + '</strong></td><td class="sa-num">' + esc(fmtNum(p.paid_orders)) + '</td><td class="sa-num">' + fmtUsd(p.verified_revenue_usd) + '</td><td class="sa-num">' + esc(fmtNum(isNum(p.verified_revenue_uzs) ? p.verified_revenue_uzs : 0)) + "</td></tr>").join("") : '<tr><td colspan="4"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
        "</tbody></table></div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("finance.byWorkspace")) + '</h2></div><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.workspace")) + '</th><th class="sa-num">' + esc(t("th.orders")) + '</th><th class="sa-num">' + esc(t("th.usdRevenue")) + "</th></tr></thead><tbody>" +
          (arr(rev.by_workspace).length ? rev.by_workspace.slice(0, 12).map(w => "<tr><td>" + esc(w.workspace_name) + '</td><td class="sa-num">' + esc(fmtNum(w.paid_orders)) + '</td><td class="sa-num">' + fmtUsd(w.verified_revenue_usd) + "</td></tr>").join("") : '<tr><td colspan="3"><div class="sa-empty">' + esc(t("finance.noWorkspacePayments")) + "</div></td></tr>") +
        "</tbody></table></div></div>" +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("finance.formulas")) + '</h2></div><div class="sa-formula-list">' +
      Object.keys(obj(prof.formulas)).map(name => '<div class="sa-formula-item"><div class="sa-formula-name">' + esc(DICT.en["formula." + name] ? t("formula." + name) : name) + '</div><div class="sa-formula-expr">' + esc(DICT.en["formula." + name + ".expr"] ? t("formula." + name + ".expr") : prof.formulas[name]) + "</div></div>").join("") +
      "</div></div>";
    $("sa-add-expense-btn").onclick = openRecordExpenseModal;
  }
  function openRecordExpenseModal() {
    state.modal = { type: "expense" };
    showModal(
      '<div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("expense.title")) + '</h2><button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-sa-close-modal>' + esc(t("common.close")) + "</button></div>" +
      '<form id="sa-exp-form" class="sa-form"><label class="sa-field"><span>' + esc(t("expense.category")) + '</span><select id="sa-exp-cat">' + ["storage", "infrastructure", "ai_provider", "video_rendering", "payment_fees", "other"].map(c => '<option value="' + c + '">' + esc(t("expcat." + c)) + "</option>").join("") + "</select></label>" +
      '<label class="sa-field"><span>' + esc(t("expense.provider")) + '</span><input id="sa-exp-provider" required placeholder="' + esc(t("expense.providerPlaceholder")) + '"></label>' +
      '<label class="sa-field"><span>' + esc(t("expense.amount")) + '</span><input id="sa-exp-amount" type="number" step="0.01" min="0" required></label>' +
      '<label class="sa-field"><span>' + esc(t("expense.date")) + '</span><input id="sa-exp-date" type="date" value="' + new Date().toISOString().slice(0, 10) + '" required></label>' +
      '<label class="sa-field"><span>' + esc(t("expense.desc")) + '</span><input id="sa-exp-desc" placeholder="' + esc(t("expense.descPlaceholder")) + '"></label>' +
      '<div id="sa-modal-err" class="sa-alert sa-alert-error" hidden></div><button type="submit" class="sa-btn sa-btn-primary">' + esc(t("common.save")) + "</button></form>"
    );
    $("sa-exp-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch("/.netlify/functions/super-admin-api", { method: "POST", body: JSON.stringify({ action: "record_expense", category: $("sa-exp-cat").value, provider: $("sa-exp-provider").value.trim(), amount_usd: Number($("sa-exp-amount").value), occurred_on: $("sa-exp-date").value, description: $("sa-exp-desc").value.trim() }) });
        closeModal(); loadSection("finance");
      } catch (err) { $("sa-modal-err").textContent = errText(err.message); $("sa-modal-err").hidden = false; }
    };
  }
  function renderAiCosts(data) {
    const d = obj(data), tt = obj(d.totals);
    const tokens = isNum(tt.total_input_tokens) || isNum(tt.total_output_tokens) ? fmtNum((Number(tt.total_input_tokens) || 0) + (Number(tt.total_output_tokens) || 0)) : DASH;
    $("sa-content").innerHTML =
      '<div class="sa-kpi-grid">' +
        kpiCard(t("ai.settled"), fmtUsd(tt.settled_usd), t("ai.settledMeta")) +
        kpiCard(t("ai.uncertain"), fmtUsd(tt.uncertain_reserved_usd), t("ai.uncertainMeta")) +
        kpiCard(t("ai.tokens"), tokens, t("ai.tokensMeta", { input: fmtNum(tt.total_input_tokens), output: fmtNum(tt.total_output_tokens) })) +
        kpiCard(t("overview.activeAgents"), fmtNum(tt.active_agents), t("ai.agentsMeta", { count: fmtNum(tt.total_events) })) +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("ai.breakdown")) + '</h2></div><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.provider")) + "</th><th>" + esc(t("th.model")) + '</th><th class="sa-num">' + esc(t("th.events")) + '</th><th class="sa-num">' + esc(t("th.settledUsd")) + '</th><th class="sa-num">' + esc(t("th.uncertainUsd")) + '</th><th class="sa-num">' + esc(t("th.inputTokens")) + '</th><th class="sa-num">' + esc(t("th.outputTokens")) + "</th></tr></thead><tbody>" +
      (arr(d.by_provider_model).length ? d.by_provider_model.map(r => "<tr><td><strong>" + esc(r.provider) + '</strong></td><td class="sa-mono">' + esc(r.model) + '</td><td class="sa-num">' + esc(fmtNum(r.events)) + '</td><td class="sa-num">' + fmtUsd(r.settled_usd) + '</td><td class="sa-num">' + fmtUsd(r.uncertain_usd) + '</td><td class="sa-num">' + esc(fmtNum(r.input_tokens)) + '</td><td class="sa-num">' + esc(fmtNum(r.output_tokens)) + "</td></tr>").join("") : '<tr><td colspan="7"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      "</tbody></table></div></div>";
  }
  function renderSocialAccounts(data) {
    const d = obj(data);
    const badges = Object.entries(obj(d.summary_by_platform)).map(([p, c]) => '<span class="sa-badge sa-badge-accent">' + esc(p) + ": " + esc(fmtNum(c)) + "</span>").join(" ");
    $("sa-content").innerHTML =
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("social.summary")) + '</h2></div><div style="display:flex;gap:8px;flex-wrap:wrap">' + (badges || esc(t("common.noData"))) + "</div></div>" +
      '<div class="sa-card"><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.platform")) + "</th><th>" + esc(t("th.account")) + "</th><th>" + esc(t("th.client")) + "</th><th>" + esc(t("th.status")) + "</th><th>" + esc(t("th.lastVerified")) + "</th><th>" + esc(t("th.error")) + "</th></tr></thead><tbody>" +
      (arr(d.accounts).length ? d.accounts.map(a => "<tr><td><strong>" + esc(a.platform) + "</strong></td><td>" + esc(a.account_name) + ' <span class="sa-mono">' + esc(a.account_handle || "") + "</span></td><td>" + esc(a.client_name) + "</td><td>" + statusBadge(a.status) + '</td><td class="sa-mono">' + fmtDate(a.last_verified_at) + '</td><td class="sa-mono">' + esc(a.last_error_code || DASH) + "</td></tr>").join("") : '<tr><td colspan="6"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      "</tbody></table></div></div>";
  }
  function renderContentPublishing(data) {
    const d = obj(data), s = obj(d.summary);
    $("sa-content").innerHTML =
      '<div class="sa-kpi-grid">' +
        kpiCard(t("content.totalPosts"), fmtNum(s.total_posts)) + kpiCard(t("overview.scheduledPosts"), fmtNum(s.scheduled_posts)) +
        kpiCard(t("content.publishedPosts"), fmtNum(s.published_posts), "", statusBadge("published")) +
        kpiCard(t("content.failedPubs"), fmtNum(s.failed_publications), "", statusBadge(s.failed_publications > 0 ? "failed" : "ok")) +
        kpiCard(t("content.videoQueue"), fmtNum(s.video_batches_pending), t("content.totalBatches", { count: fmtNum(s.video_batches_total) })) +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("content.recent")) + '</h2></div><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.id")) + "</th><th>" + esc(t("th.status")) + "</th><th>" + esc(t("th.scheduledFor")) + "</th><th>" + esc(t("th.publishedAt")) + "</th><th>" + esc(t("th.error")) + "</th></tr></thead><tbody>" +
      (arr(d.publications).length ? d.publications.map(p => '<tr><td class="sa-mono">' + esc(shortId(p.id)) + "</td><td>" + statusBadge(p.status) + '</td><td class="sa-mono">' + fmtDate(p.scheduled_for) + '</td><td class="sa-mono">' + fmtDate(p.published_at) + '</td><td class="sa-mono">' + esc(p.error_message || DASH) + "</td></tr>").join("") : '<tr><td colspan="5"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      "</tbody></table></div></div>";
  }
  function renderSystemHealth(data) {
    const d = obj(data), api = obj(d.backend_api), db = obj(d.supabase), dep = obj(d.netlify_deploy), bw = obj(d.background_workers), vq = obj(d.video_rendering_queue), su = obj(d.storage_usage), sh = obj(d.social_integration_health), schema = obj(d.super_admin_schema);
    $("sa-content").innerHTML =
      '<div class="sa-kpi-grid">' +
        kpiCard(t("health.backend"), statusLabel(api.status), (api.runtime || DASH) + " · " + (api.node_version || DASH), statusBadge(api.status)) +
        kpiCard(t("health.database"), statusLabel(db.status), t("health.latency", { ms: fmtNum(db.latency_ms) }), statusBadge(db.status)) +
        kpiCard(t("health.deploy"), dep.context ? (dep.context === "local" ? t("common.local") : dep.context) : DASH, t("health.deployMeta", { branch: dep.branch || t("common.local"), site: dep.site_name || DASH })) +
        kpiCard(t("health.failedJobs"), fmtNum(bw.failed_automation_jobs), t("health.recentRuns", { count: fmtNum(bw.recent_agent_runs) }), statusBadge(bw.failed_automation_jobs > 0 ? "warn" : "ok")) +
        kpiCard(t("content.videoQueue"), t("health.queueActive", { count: fmtNum(vq.queued_or_processing) }), t("health.queueMeta", { failed: fmtNum(vq.failed), total: fmtNum(vq.total_batches) })) +
        kpiCard(t("health.storageAssets"), t("health.assets", { count: fmtNum(su.content_assets_count) }), t("health.byteMetering", { status: statusLabel(su.exact_bytes_status) })) +
      "</div>" +
      '<div class="sa-grid-2">' +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("health.social")) + '</h2></div><div class="sa-list">' +
          '<div class="sa-list-row"><span>' + esc(t("health.connected")) + "</span>" + statusBadge("connected") + " <strong>" + esc(fmtNum(sh.connected)) + "</strong></div>" +
          '<div class="sa-list-row"><span>' + esc(t("health.expiring")) + "</span>" + statusBadge("expiring") + " <strong>" + esc(fmtNum(sh.expiring)) + "</strong></div>" +
          '<div class="sa-list-row"><span>' + esc(t("health.reauth")) + "</span>" + statusBadge("reauthorization_required") + " <strong>" + esc(fmtNum(sh.reauth_required)) + "</strong></div>" +
          '<div class="sa-list-row"><span>' + esc(t("health.errorState")) + "</span>" + statusBadge("error") + " <strong>" + esc(fmtNum(sh.error)) + "</strong></div>" +
        "</div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("health.workers")) + '</h2></div><div class="sa-list">' +
          arr(bw.scheduled_functions).map(fn => '<div class="sa-list-row"><span class="sa-mono">' + esc(scheduleText(fn)) + "</span>" + statusBadge("operational") + "</div>").join("") +
          '<div class="sa-list-row"><span>' + esc(t("health.presenceTable")) + "</span>" + statusBadge(schema.user_presence_ready ? "operational" : "pending") + "</div>" +
          '<div class="sa-list-row"><span>' + esc(t("health.auditTable")) + "</span>" + statusBadge(schema.audit_logs_ready ? "operational" : "pending") + "</div>" +
        "</div></div>" +
      "</div>";
  }
  function renderAuditLogs(data) {
    const d = obj(data);
    $("sa-content").innerHTML =
      (d.table_ready === false ? '<div class="sa-alert sa-alert-warn">' + esc(t("audit.pending")) + "</div>" : "") +
      '<div class="sa-card"><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>' + esc(t("th.timestamp")) + "</th><th>" + esc(t("th.actor")) + "</th><th>" + esc(t("th.action")) + "</th><th>" + esc(t("th.target")) + "</th><th>" + esc(t("th.outcome")) + "</th><th>" + esc(t("th.details")) + "</th></tr></thead><tbody>" +
      (arr(d.logs).length ? d.logs.map(l => '<tr><td class="sa-mono">' + fmtDate(l.created_at) + "</td><td>" + esc(l.actor_email) + '</td><td class="sa-mono">' + esc(l.action) + '</td><td class="sa-mono">' + esc(l.target_type) + " " + esc(l.target_id || "") + "</td><td>" + statusBadge(l.outcome) + '</td><td class="sa-mono">' + esc(JSON.stringify(l.metadata || {})) + "</td></tr>").join("") : '<tr><td colspan="6"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      "</tbody></table></div></div>";
  }
  function renderSettings(data) {
    const d = obj(data), p = obj(d.security_policy);
    const hours = isNum(p.session_max_age_seconds) ? Math.round(Number(p.session_max_age_seconds) / 3600) : null;
    const canBootstrap = p.owner_bootstrap_available === true &&
      String(state.actor?.email || "").trim().toLowerCase() === String(p.authorized_super_admin_email || "").trim().toLowerCase();
    const bootstrapCard = canBootstrap
      ? '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("settings.bootstrapTitle")) + '</h2></div>' +
        '<p class="sa-muted">' + esc(t("settings.bootstrapDesc")) + '</p>' +
        '<button type="button" class="sa-btn sa-btn-primary" data-sa-bootstrap>' + esc(t("settings.bootstrapButton")) + '</button></div>'
      : "";
    $("sa-content").innerHTML =
      bootstrapCard +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("settings.policy")) + '</h2></div><div class="sa-list">' +
        '<div class="sa-list-row"><span>' + esc(t("settings.ownerEmail")) + "</span><strong>" + esc(p.authorized_super_admin_email || DASH) + "</strong></div>" +
        '<div class="sa-list-row"><span>' + esc(t("settings.publicRegistration")) + "</span>" + statusBadge("denied") + "</div>" +
        '<div class="sa-list-row"><span>' + esc(t("settings.sessionLifetime")) + "</span><strong>" + esc(t("settings.hours", { count: fmtNum(hours) })) + "</strong></div>" +
        '<div class="sa-list-row"><span>' + esc(t("settings.lockout")) + "</span><strong>" + esc(t("settings.lockoutValue", { failures: fmtNum(p.brute_force_max_failures), minutes: fmtNum(p.brute_force_window_minutes) })) + "</strong></div>" +
        '<div class="sa-list-row"><span>' + esc(t("settings.requireFlag")) + "</span><strong>" + esc(p.require_app_metadata_flag ? t("common.enabled") : t("settings.optional")) + "</strong></div>" +
        '<div class="sa-list-row"><span>' + esc(t("settings.livePayments")) + "</span><strong>" + esc(p.live_payments_enabled ? t("common.enabled") : t("common.disabled")) + "</strong></div>" +
      "</div></div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">' + esc(t("settings.checklist")) + '</h2></div><ol style="margin:0;padding-left:20px;line-height:1.7;color:var(--sa-muted);font-size:0.9rem">' +
      arr(d.provisioning_checklist).map((step, i) => "<li>" + esc(checklistText(step, i, p.authorized_super_admin_email)) + "</li>").join("") + "</ol></div>";
  }
  const RENDERERS = {
    overview: renderOverview, users: renderUsers, workspaces: renderWorkspaces, subscriptions: renderSubscriptions,
    finance: renderFinance, "ai-costs": renderAiCosts, "social-accounts": renderSocialAccounts,
    "content-publishing": renderContentPublishing, "system-health": renderSystemHealth, "audit-logs": renderAuditLogs, settings: renderSettings
  };
  function rerenderSection() {
    if (state.sectionError) { renderError(errText(state.sectionError, "err.loadSection")); return; }
    if (state.sectionData && RENDERERS[state.section]) RENDERERS[state.section](state.sectionData);
  }
  function rerenderModal() {
    const m = state.modal;
    if (!m || $("sa-modal-host").hidden) return;
    const saved = {};
    $("sa-modal-panel").querySelectorAll("input, select").forEach(el => { if (el.id) saved[el.id] = el.value; });
    const errEl = $("sa-modal-err");
    const errTextSaved = errEl && !errEl.hidden ? errEl.textContent : "";
    if (m.type === "detail") renderUserDetail(m.data);
    else if (m.type === "detail-loading") showModal('<div class="sa-empty">' + esc(t("common.loading")) + "</div>");
    else if (m.type === "error") renderModalError(m.message);
    else if (m.type === "sub") openChangeSubscriptionModal(m.workspaceId, m.currentPlan);
    else if (m.type === "toggle") openToggleUserModal(m.userId, m.nextStatus, m.email);
    else if (m.type === "expense") openRecordExpenseModal();
    Object.entries(saved).forEach(([id, v]) => { const el = $(id); if (el) el.value = v; });
    const newErr = $("sa-modal-err");
    if (newErr && errTextSaved) { newErr.textContent = errTextSaved; newErr.hidden = false; }
  }
  async function loadSection(section) {
    state.section = section; state.sectionData = null; state.sectionError = null;
    $("sa-page-title").textContent = t("nav." + section); renderSidebarNav(); renderLoading();
    let qs = "?section=" + encodeURIComponent(section);
    if (section === "users") {
      const q = state.usersQuery;
      qs += "&q=" + encodeURIComponent(q.q) + "&plan=" + encodeURIComponent(q.plan) + "&status=" + encodeURIComponent(q.status) + "&online=" + encodeURIComponent(q.online) + "&page=" + q.page;
    } else if (section === "workspaces") qs += "&page=" + state.workspacesQuery.page;
    else if (section === "social-accounts") qs += "&page=" + state.socialQuery.page;
    else if (section === "content-publishing") qs += "&page=" + state.contentQuery.page;
    else if (section === "audit-logs") qs += "&page=" + state.auditQuery.page;
    try {
      const data = await apiFetch("/.netlify/functions/super-admin-api" + qs);
      if (state.section !== section) return;
      state.sectionData = data;
      if (RENDERERS[section]) RENDERERS[section](data);
    } catch (err) {
      if (state.actor && state.section === section) { state.sectionError = err.message || "Failed to load section."; renderError(errText(state.sectionError, "err.loadSection")); }
    }
  }
  async function bootstrapOwnerSuperAdmin(button) {
    if (!state.token || !state.actor || button.disabled) return;
    if (!window.confirm(t("settings.bootstrapConfirm"))) return;
    button.disabled = true;
    try {
      const result = await apiFetch("/.netlify/functions/super-admin-api", {
        method: "POST",
        body: JSON.stringify({ action: "bootstrap_owner_super_admin" })
      });
      if (!result || result.ok !== true || result.super_admin !== true && result.already_enabled !== true) {
        throw new Error(t("settings.bootstrapError"));
      }
      try {
        await apiFetch("/.netlify/functions/super-admin-auth", {
          method: "POST",
          body: JSON.stringify({ action: "logout" })
        });
      } catch {}
      saveToken(null);
      showAuthGate("@settings.bootstrapSuccess");
    } catch (err) {
      button.disabled = false;
      const alert = document.createElement("div");
      alert.className = ["sa-alert", "sa-alert-error"].join(" ");
      alert.textContent = t("settings.bootstrapError");
      button.parentNode.insertBefore(alert, button.nextSibling);
    }
  }
  document.addEventListener("click", (e) => {
    const langBtn = e.target.closest("[data-sa-lang]");
    if (langBtn) { state.lang = langBtn.getAttribute("data-sa-lang"); try { localStorage.setItem(LANG_KEY, state.lang); } catch {} applyLang(); return; }
    const navBtn = e.target.closest("[data-sa-section]");
    if (navBtn) { toggleDrawer(false); loadSection(navBtn.getAttribute("data-sa-section")); return; }
    const chartTab = e.target.closest("[data-sa-chart-period]");
    if (chartTab && state.lastFinanceData) {
      state.chartPeriod = chartTab.getAttribute("data-sa-chart-period");
      document.querySelectorAll("[data-sa-chart-period]").forEach(el => el.classList.toggle("is-active", el === chartTab));
      const wrap = $("sa-finance-chart-wrap"); if (wrap) wrap.innerHTML = renderFinanceChartSvg(obj(state.lastFinanceData.charts)[state.chartPeriod]);
      return;
    }
    const userDetailBtn = e.target.closest("[data-sa-user-detail]");
    if (userDetailBtn) { openUserDetailDrawer(userDetailBtn.getAttribute("data-sa-user-detail")); return; }
    const subBtn = e.target.closest("[data-sa-change-sub]");
    if (subBtn) { openChangeSubscriptionModal(subBtn.getAttribute("data-sa-change-sub"), subBtn.getAttribute("data-sa-cur-plan")); return; }
    const toggleUserBtn = e.target.closest("[data-sa-toggle-user]");
    if (toggleUserBtn) { openToggleUserModal(toggleUserBtn.getAttribute("data-sa-toggle-user"), toggleUserBtn.getAttribute("data-sa-next-status"), toggleUserBtn.getAttribute("data-sa-user-email")); return; }
    const bootstrapBtn = e.target.closest("[data-sa-bootstrap]");
    if (bootstrapBtn) { bootstrapOwnerSuperAdmin(bootstrapBtn); return; }
    if (e.target.closest("[data-sa-close-modal]") || e.target.id === "sa-modal-backdrop") closeModal();
  });
  $("sa-open-drawer").onclick = () => toggleDrawer(true);
  $("sa-close-drawer").onclick = () => toggleDrawer(false);
  $("sa-drawer-backdrop").onclick = () => toggleDrawer(false);
  $("sa-refresh-btn").onclick = () => loadSection(state.section);
  $("sa-logout-btn").onclick = async () => {
    try { await apiFetch("/.netlify/functions/super-admin-auth", { method: "POST", body: JSON.stringify({ action: "logout" }) }); } catch {}
    saveToken(null); showAuthGate("");
  };
  $("sa-login-form").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("sa-login-btn"), errEl = $("sa-auth-error");
    errEl.hidden = true; btn.disabled = true;
    try {
      const data = await apiFetch("/.netlify/functions/super-admin-auth", { method: "POST", body: JSON.stringify({ action: "login", email: $("sa-email").value.trim(), password: $("sa-password").value }) });
      if (data.mfa_required && data.access_token) { $("sa-password").value = ""; showMfa(data, data.access_token); return; }
      if (!data.authorized || !data.access_token) throw new Error("Invalid credentials.");
      saveToken(data.access_token); state.actor = data.user; state.sessionExpiresAt = data.expires_at; $("sa-password").value = ""; showAppShell();
    } catch (err) { state.gateError = err.message || "Invalid credentials."; renderGateError(); }
    finally { btn.disabled = false; }
  };
  async function init() {
    applyLang();
    const existing = readStoredToken();
    if (!existing) { showAuthGate(""); return; }
    state.token = existing;
    try {
      const session = await apiFetch("/.netlify/functions/super-admin-auth", { method: "GET" });
      if (session && session.authorized && session.user) { state.actor = session.user; state.sessionExpiresAt = session.session_expires_at || null; showAppShell(); }
      else { saveToken(null); showAuthGate(""); }
    } catch (err) { if (err && err.mfaHandled) return; saveToken(null); showAuthGate(""); }
  }
  init();
})();
