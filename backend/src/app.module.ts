import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, DiscoveryModule } from '@nestjs/core';
import { AcademicsService } from './modules/academics/application/academics.service.js';
import { CalendarService } from './modules/academics/application/calendar.service.js';
import { CustomDomainService } from './modules/academics/application/custom-domain.service.js';
import { PromotionsService } from './modules/academics/application/promotions.service.js';
import { TimetableService } from './modules/academics/application/timetable.service.js';
import { AcademicsController } from './modules/academics/http/academics.controller.js';
import { BrandingController } from './modules/academics/http/branding.controller.js';
import { CalendarController } from './modules/academics/http/calendar.controller.js';
import {
  CustomDomainController,
  HostLookupController,
} from './modules/academics/http/custom-domain.controller.js';
import { PromotionsController } from './modules/academics/http/promotions.controller.js';
import { RolloverInterceptor } from './modules/academics/http/rollover.interceptor.js';
import { TimetableController } from './modules/academics/http/timetable.controller.js';
import { GenerationService } from './modules/academics/timetable-gen/application/generation.service.js'; // os-s7
import { SchedulingService } from './modules/academics/timetable-gen/application/scheduling.service.js'; // os-s7
import { VersionsService } from './modules/academics/timetable-gen/application/versions.service.js'; // os-s7
import { TimetableGenController } from './modules/academics/timetable-gen/http/timetable-gen.controller.js'; // os-s7
import { AdmissionDecisionService } from './modules/admissions/application/decision.service.js'; // os-s5
import { EnquiriesService } from './modules/admissions/application/enquiries.service.js'; // os-s5
import { AdmissionEnrolService } from './modules/admissions/application/enrol.service.js'; // os-s5
import { AdmissionExtrasService } from './modules/admissions/application/extras.service.js'; // os-s5
import { AdmissionFamilyService } from './modules/admissions/application/family.service.js'; // os-s5
import { PublicEnquiryService } from './modules/admissions/application/public.service.js'; // os-s5
import { AdmissionReportsService } from './modules/admissions/application/reports.service.js'; // os-s5
import { AdmissionSettingsService } from './modules/admissions/application/settings.service.js'; // os-s5
import { AdmissionsController } from './modules/admissions/http/admissions.controller.js'; // os-s5
import {
  AdmissionFamilyController,
  PublicEnquiryController,
} from './modules/admissions/http/public-enquiry.controller.js'; // os-s5
import { ExamBuilderService } from './modules/ai-tools/application/exam-builder.service.js'; // os-s9
import { GenerationService as AiGenerationService } from './modules/ai-tools/application/generation.service.js'; // os-s9
import { AiSettingsService } from './modules/ai-tools/application/settings.service.js'; // os-s9
import { TemplatesService as AiTemplatesService } from './modules/ai-tools/application/templates.service.js'; // os-s9
import { UsageService } from './modules/ai-tools/application/usage.service.js'; // os-s9
import { AiToolsController } from './modules/ai-tools/http/ai-tools.controller.js'; // os-s9
import { ExamBuilderController } from './modules/ai-tools/http/exam-builder.controller.js'; // os-s9
import { AssessmentsService } from './modules/assessments/application/assessments.service.js';
import { AssessmentsController } from './modules/assessments/http/assessments.controller.js';
import { RahbarAgent } from './modules/assistant/agent.js';
import { AssistantController } from './modules/assistant/assistant.controller.js';
import { AssistantService } from './modules/assistant/assistant.service.js';
import { AttendanceService } from './modules/attendance/application/attendance.service.js';
import { DailyAttendanceService } from './modules/attendance/application/daily-attendance.service.js';
import { FaceCheckInService } from './modules/attendance/application/face-check-in.service.js';
import { PhoneAlertsService } from './modules/attendance/application/phone-alerts.service.js';
import { AttendanceController } from './modules/attendance/http/attendance.controller.js';
import { DailyAttendanceController } from './modules/attendance/http/daily-attendance.controller.js';
import {
  PhoneSightingInterceptor,
  PhonesController,
} from './modules/attendance/http/phones.controller.js';
import { BillingService } from './modules/billing/application/billing.service.js';
import { BillingController } from './modules/billing/http/billing.controller.js';
import { CertificatesService } from './modules/certificates/application/certificates.service.js';
import { CertificatesController } from './modules/certificates/http/certificates.controller.js';
import { AutomationsService } from './modules/communications/application/automations.js'; // os-s6
import { CampaignsService } from './modules/communications/application/campaigns.service.js'; // os-s6
import { CommunicationsService } from './modules/communications/application/communications.service.js';
import { PlatformSecrets } from './modules/communications/application/ports.js'; // os-s6
import { PreferencesService } from './modules/communications/application/preferences.service.js'; // os-s6
import { ProvidersService } from './modules/communications/application/providers.service.js'; // os-s6
import { setCommsRuntime } from './modules/communications/application/runtime.js'; // os-s6
import { TemplatesService } from './modules/communications/application/templates.service.js'; // os-s6
import { COMMS_SECRETS } from './modules/communications/application/tokens.js'; // os-s6
import { CommsHubController } from './modules/communications/http/comms-hub.controller.js'; // os-s6
import { CommsWebhooksController } from './modules/communications/http/comms-webhooks.controller.js'; // os-s6
import { CommunicationsController } from './modules/communications/http/communications.controller.js';
import { ContentService } from './modules/content/application/content.service.js';
import { ContentController } from './modules/content/http/content.controller.js';
import { CoursesService } from './modules/courses/application/courses.service.js';
import { CoursesController } from './modules/courses/http/courses.controller.js';
import { DashboardService } from './modules/dashboard/application/dashboard.service.js';
import { DashboardController } from './modules/dashboard/http/dashboard.controller.js';
import { DiscussionsService } from './modules/discussions/application/discussions.service.js';
import { DiscussionsController } from './modules/discussions/http/discussions.controller.js';
import { APPROVALS, EngineApprovals } from './modules/fees/application/approvals-port.js'; // os-s2
import { CollectionsService } from './modules/fees/application/collections.service.js'; // os-s2
import { ConcessionsService } from './modules/fees/application/concessions.service.js'; // os-s2
import { FeeHeadsService } from './modules/fees/application/fee-heads.service.js'; // os-s2
import { FeeReportsService } from './modules/fees/application/fee-reports.service.js'; // os-s2
import { FeesService } from './modules/fees/application/fees.service.js';
import { OnlinePaymentsService } from './modules/fees/application/online-payments.service.js'; // os-s2
import { ReceiptsService } from './modules/fees/application/receipts.service.js'; // os-s2
import { ReconciliationService } from './modules/fees/application/reconciliation.service.js'; // os-s2
import { RequestsService } from './modules/fees/application/requests.service.js'; // os-s2
import { CollectionsController } from './modules/fees/http/collections.controller.js'; // os-s2
import { FeesController } from './modules/fees/http/fees.controller.js';
import { FeeReportsController } from './modules/fees/http/reports.controller.js'; // os-s2
import { FilesService } from './modules/files/application/files.service.js';
import { FilesController } from './modules/files/http/files.controller.js';
import { FinanceService } from './modules/finance/application/finance.service.js';
import { FinanceController } from './modules/finance/http/finance.controller.js';
import { GamesService } from './modules/games/application/games.service.js';
import { GamesController } from './modules/games/http/games.controller.js';
import { HomeworkService } from './modules/homework/application/homework.service.js';
import { HomeworkController } from './modules/homework/http/homework.controller.js';
// os-s3
import { AppraisalsService } from './modules/hr/application/appraisals.service.js';
import { HrService } from './modules/hr/application/hr.service.js';
import { LeaveService } from './modules/hr/application/leave.service.js';
import {
  AppraisalsController,
  MyAppraisalsController,
} from './modules/hr/http/appraisals.controller.js';
import { HrController, MyHrController } from './modules/hr/http/hr.controller.js';
import { LeaveController, MyLeaveController } from './modules/hr/http/leave.controller.js';
import { AccountService } from './modules/identity/application/account.service.js';
import { AuthService } from './modules/identity/application/auth.service.js';
import { ContactEmailService } from './modules/identity/application/contact-email.service.js';
import { ContactPhoneService } from './modules/identity/application/contact-phone.service.js';
import { ContactStateService } from './modules/identity/application/contact-state.service.js';
import { MfaService } from './modules/identity/application/mfa.service.js';
import { OtpService } from './modules/identity/application/otp.service.js';
import { AccessCache, SessionService } from './modules/identity/application/sessions.service.js';
import { AuthController } from './modules/identity/http/auth.controller.js';
import { IncidentsService } from './modules/incidents/application/incidents.service.js';
import { IncidentsController } from './modules/incidents/http/incidents.controller.js';
import { IntegrationsService } from './modules/integrations/application/integrations.service.js';
import { WebhookWorker } from './modules/integrations/application/webhook-worker.js';
import { IntegrationsController } from './modules/integrations/http/integrations.controller.js';
import { PublicApiController } from './modules/integrations/http/public-api.controller.js';
// os-s8: inventory and assets
import { AssetsService } from './modules/inventory/application/assets.service.js';
import { CatalogService } from './modules/inventory/application/catalog.service.js';
import { PurchasingService } from './modules/inventory/application/purchasing.service.js';
import { InventoryReportsService } from './modules/inventory/application/reports.service.js';
import { StockService } from './modules/inventory/application/stock.service.js';
import { AssetsController } from './modules/inventory/http/assets.controller.js';
import { CatalogController } from './modules/inventory/http/catalog.controller.js';
import { PurchasingController } from './modules/inventory/http/purchasing.controller.js';
import { InventoryReportsController } from './modules/inventory/http/reports.controller.js';
import { StockController } from './modules/inventory/http/stock.controller.js';
import { AnalyticsService } from './modules/learning/application/analytics.service.js';
import { LearningService } from './modules/learning/application/learning.service.js';
import { LearningController } from './modules/learning/http/learning.controller.js';
import { LettersService } from './modules/letters/application/letters.service.js';
import { LettersController } from './modules/letters/http/letters.controller.js';
import { LibraryService } from './modules/library/application/library.service.js';
import { LibraryController } from './modules/library/http/library.controller.js';
import { MCP_CONTROLLERS, MCP_PROVIDERS } from './modules/mcp/mcp.module.js';
import { MeController } from './modules/me/http/me.controller.js';
import { MeetingsService } from './modules/meetings/application/meetings.service.js';
import { RecordingsService } from './modules/meetings/application/recordings.service.js';
import { Sfu } from './modules/meetings/application/sfu.js';
import { MeetingsController } from './modules/meetings/http/meetings.controller.js';
import { MessageEvents } from './modules/messages/application/live.js';
import { MessagesService } from './modules/messages/application/messages.service.js';
import { MessagesController } from './modules/messages/http/messages.controller.js';
import { FranchiseService } from './modules/organizations/application/franchise.service.js'; // os-s10
import { OrgReportsService } from './modules/organizations/application/org-reports.service.js'; // os-s10
import { OrgSettingsService } from './modules/organizations/application/org-settings.service.js'; // os-s10
import { PoliciesService } from './modules/organizations/application/policies.service.js';
import { SharedLibraryService } from './modules/organizations/application/shared-library.service.js'; // os-s10
import {
  FranchiseController, // os-s10
  HeadOfficeController, // os-s10
  PoliciesController, // os-s10
} from './modules/organizations/http/head-office.controller.js';
import { OrganizationsController } from './modules/organizations/organizations.controller.js';
import { OrganizationsService } from './modules/organizations/organizations.service.js';
import { PathwaysService } from './modules/pathways/application/pathways.service.js';
import { PathwaysController } from './modules/pathways/http/pathways.controller.js';
// os-s4: payroll
import { PayrollConfigService } from './modules/payroll/application/config.service.js';
import { PayrollLoansService } from './modules/payroll/application/loans.service.js';
import { PayrollPorts } from './modules/payroll/application/ports.js';
import { PayrollReportsService } from './modules/payroll/application/reports.service.js';
import { PayrollRunsService } from './modules/payroll/application/runs.service.js';
import { PayrollController } from './modules/payroll/http/payroll.controller.js';
import { PayslipsController } from './modules/payroll/http/payslips.controller.js';
import { ContactChangesService } from './modules/people/application/contact-changes.service.js';
import { ContactRecordsService } from './modules/people/application/contact-records.service.js';
import { MembersService } from './modules/people/application/members.service.js';
import { PeopleService } from './modules/people/application/people.service.js';
import { PeopleToolsService } from './modules/people/application/people-tools.service.js';
import { SignInService } from './modules/people/application/sign-in.service.js';
import { ContactChangesController } from './modules/people/http/contact-changes.controller.js';
import { CustomFieldsController } from './modules/people/http/custom-fields.controller.js';
import { MembersController } from './modules/people/http/members.controller.js';
import { PeopleController } from './modules/people/http/people.controller.js';
import { PeopleToolsController } from './modules/people/http/people-tools.controller.js';
import { QuizTakingService } from './modules/quizzes/application/quiz-taking.service.js';
import { QuizzesService } from './modules/quizzes/application/quizzes.service.js';
import { QuizzesController } from './modules/quizzes/http/quizzes.controller.js';
import { QuotesService } from './modules/quotes/application/quotes.service.js';
import { QuotesController } from './modules/quotes/http/quotes.controller.js';
import { ReportsService } from './modules/reports/application/reports.service.js'; // os-s10
import { ReportsController } from './modules/reports/http/reports.controller.js'; // os-s10
import { RequisitionsService } from './modules/requisitions/application/requisitions.service.js';
import { RequisitionsController } from './modules/requisitions/http/requisitions.controller.js';
import { LeaderboardService } from './modules/results/application/leaderboard.service.js';
import { PapersService } from './modules/results/application/papers.service.js';
import { RemarksService } from './modules/results/application/remarks.service.js';
import { ResultsService } from './modules/results/application/results.service.js';
import { ExamScheduleService } from './modules/results/application/schedule.service.js';
import { LeaderboardController } from './modules/results/http/leaderboard.controller.js';
import { PapersController } from './modules/results/http/papers.controller.js';
import { ResultsController } from './modules/results/http/results.controller.js';
import { CampusesService } from './modules/tenancy/application/campuses.service.js';
import { TenancyService } from './modules/tenancy/application/tenancy.service.js';
import { CampusesController } from './modules/tenancy/http/campuses.controller.js';
import { SignupController } from './modules/tenancy/http/signup.controller.js';
import { AiService } from './platform/ai/ai.service.js';
import { ApprovalsController } from './platform/approvals/approvals.controller.js'; // os-s1
import { ApprovalsService } from './platform/approvals/approvals.service.js'; // os-s1
import { AuditController } from './platform/audit/audit.controller.js';
import { AuthGuard, SESSION_RESOLVER } from './platform/authz/access.js';
import { AccessCheck } from './platform/authz/access-check.js';
import { RolesController } from './platform/authz/roles.controller.js';
import { SharedCache } from './platform/cache/shared-cache.js';
import type { Env } from './platform/config/env.js';
import { EMAIL, ENV, WHATSAPP_CODES } from './platform/config/tokens.js';
import { SecretBox } from './platform/crypto/secretbox.js';
import { createDb, Db } from './platform/db/db.js';
import { DnsResolver } from './platform/dns/dns-resolver.js';
import { canSendEmail, createEmail } from './platform/email/email.js';
import { FACE_ENGINE } from './platform/faces/engine.js';
import { FakeFaceEngine } from './platform/faces/fake-engine.js';
import { OnnxFaceEngine } from './platform/faces/onnx-engine.js';
import { HealthController } from './platform/http/health.controller.js';
import { RateLimits } from './platform/http/rate-limits.js';
import { JobsController } from './platform/jobs/jobs.controller.js'; // os-s1
import { JobsService, JobsWorker } from './platform/jobs/jobs.service.js'; // os-s1
import { GATEWAYS, GatewayRegistry } from './platform/payments/gateways.js'; // os-s2
import { ProviderSecrets } from './platform/secrets/provider-secrets.js'; // os-s1
import { HoneypotController } from './platform/security/honeypot.controller.js';
import { SecurityService } from './platform/security/security.service.js';
import {
  createRecordingStore,
  createStore,
  FILE_STORE,
  RECORDING_STORE,
} from './platform/storage/storage.js';
import { createWhatsAppCodes } from './platform/whatsapp/codes.js';

@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: NestJS dynamic modules are classes with a static forRoot
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [DiscoveryModule],
      controllers: [
        HealthController,
        AuthController,
        SignupController,
        PeopleController,
        ContactChangesController,
        CoursesController,
        AttendanceController,
        AssessmentsController,
        FeesController,
        CollectionsController, // os-s2
        FeeReportsController, // os-s2
        MeController,
        RolesController,
        AcademicsController,
        BrandingController,
        CustomDomainController,
        HostLookupController,
        TimetableController,
        TimetableGenController, // os-s7
        CalendarController,
        PromotionsController,
        DailyAttendanceController,
        PhonesController,
        MembersController,
        DashboardController,
        FinanceController,
        ResultsController,
        PapersController,
        AiToolsController, // os-s9
        ExamBuilderController, // os-s9
        HomeworkController,
        LibraryController,
        CommunicationsController,
        CommsHubController, // os-s6
        CommsWebhooksController, // os-s6
        RequisitionsController,
        IncidentsController,
        BillingController,
        AuditController,
        AssistantController,
        CampusesController,
        OrganizationsController,
        QuotesController,
        QuizzesController,
        FilesController,
        ContentController,
        PathwaysController,
        CertificatesController,
        LeaderboardController,
        LearningController,
        PeopleToolsController,
        CustomFieldsController,
        DiscussionsController,
        MessagesController,
        MeetingsController,
        GamesController,
        IntegrationsController,
        PublicApiController,
        LettersController,
        ApprovalsController, // os-s1
        JobsController, // os-s1
        // os-s3
        HrController,
        MyHrController,
        LeaveController,
        MyLeaveController,
        AppraisalsController,
        MyAppraisalsController,
        PayrollController, // os-s4
        PayslipsController, // os-s4
        AdmissionsController, // os-s5
        PublicEnquiryController, // os-s5
        AdmissionFamilyController, // os-s5
        // os-s8
        CatalogController,
        StockController,
        PurchasingController,
        AssetsController,
        InventoryReportsController,
        HeadOfficeController, // os-s10
        FranchiseController, // os-s10
        PoliciesController, // os-s10
        ReportsController, // os-s10
        HoneypotController,
        ...MCP_CONTROLLERS,
      ],
      providers: [
        { provide: ENV, useValue: env },
        {
          provide: Db,
          useFactory: () => createDb(env.DATABASE_URL, undefined, env.DATABASE_SSL),
        },
        RateLimits,
        SecurityService,
        TenancyService,
        CampusesService,
        OrganizationsService,
        PeopleService,
        QuotesService,
        CoursesService,
        AttendanceService,
        AssessmentsService,
        QuizzesService,
        QuizTakingService,
        FilesService,
        ContentService,
        PathwaysService,
        CertificatesService,
        LeaderboardService,
        LearningService,
        AnalyticsService,
        PeopleToolsService,
        DiscussionsService,
        MessagesService,
        MessageEvents,
        MeetingsService,
        Sfu,
        RecordingsService,
        GamesService,
        LettersService,
        // os-s3
        HrService,
        LeaveService,
        AppraisalsService,
        PayrollPorts, // os-s4
        PayrollConfigService, // os-s4
        PayrollRunsService, // os-s4
        PayrollLoansService, // os-s4
        PayrollReportsService, // os-s4
        EnquiriesService, // os-s5
        AdmissionSettingsService, // os-s5
        AdmissionExtrasService, // os-s5
        AdmissionDecisionService, // os-s5
        AdmissionEnrolService, // os-s5
        AdmissionReportsService, // os-s5
        PublicEnquiryService, // os-s5
        AdmissionFamilyService, // os-s5
        // os-s8
        CatalogService,
        StockService,
        PurchasingService,
        AssetsService,
        InventoryReportsService,
        OrgReportsService, // os-s10
        SharedLibraryService, // os-s10
        PoliciesService,
        OrgSettingsService, // os-s10
        FranchiseService, // os-s10
        ReportsService, // os-s10
        { provide: FILE_STORE, useFactory: () => createStore(env) },
        { provide: RECORDING_STORE, useFactory: () => createRecordingStore(env) },
        {
          provide: FACE_ENGINE,
          useFactory: () =>
            env.FACE_ENGINE === 'fake'
              ? new FakeFaceEngine()
              : new OnnxFaceEngine(env.FACE_MODELS_DIR),
        },
        FeesService,
        // os-s2: fees and collections
        CollectionsService,
        ConcessionsService,
        FeeHeadsService,
        FeeReportsService,
        OnlinePaymentsService,
        ReceiptsService,
        ReconciliationService,
        RequestsService,
        { provide: APPROVALS, useClass: EngineApprovals },
        { provide: GATEWAYS, useFactory: () => new GatewayRegistry(env) },
        AcademicsService,
        CustomDomainService,
        DnsResolver,
        TimetableService,
        // os-s7: timetable generator
        SchedulingService,
        GenerationService,
        VersionsService,
        CalendarService,
        PromotionsService,
        DailyAttendanceService,
        FaceCheckInService,
        PhoneAlertsService,
        MembersService,
        DashboardService,
        FinanceService,
        ResultsService,
        ExamScheduleService,
        PapersService,
        AiSettingsService, // os-s9
        AiGenerationService, // os-s9
        AiTemplatesService, // os-s9
        UsageService, // os-s9
        ExamBuilderService, // os-s9
        RemarksService,
        HomeworkService,
        LibraryService,
        CommunicationsService,
        CampaignsService, // os-s6
        TemplatesService, // os-s6
        ProvidersService, // os-s6
        PreferencesService, // os-s6
        AutomationsService, // os-s6
        {
          // os-s6: the hub's credentials are platform/secrets; background jobs get the same objects.
          provide: COMMS_SECRETS,
          inject: [ProviderSecrets, SecretBox],
          useFactory: (ps: ProviderSecrets, box: SecretBox) => {
            const secrets = new PlatformSecrets(ps);
            setCommsRuntime({ box, secrets, nodeEnv: env.NODE_ENV });
            return secrets;
          },
        },
        RequisitionsService,
        IncidentsService,
        BillingService,
        SessionService,
        { provide: SharedCache, useFactory: () => SharedCache.from(env).ready() },
        AccessCache,
        AiService,
        AssistantService,
        RahbarAgent,
        AuthService,
        MfaService,
        OtpService,
        ContactEmailService,
        AccountService,
        // Contact-email codes (spec 2026-12-15 §2.3); null when the gate is off, so nothing is sent.
        { provide: EMAIL, useValue: canSendEmail(env) ? createEmail(env) : null },
        ContactPhoneService,
        ContactRecordsService,
        ContactStateService,
        ContactChangesService,
        SignInService,
        // The same step on WhatsApp; null when not set up, so the option is not offered.
        { provide: WHATSAPP_CODES, useValue: createWhatsAppCodes(env) },
        { provide: SecretBox, useFactory: () => new SecretBox(env.APP_ENCRYPTION_KEY) },
        { provide: SESSION_RESOLVER, useExisting: SessionService },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_INTERCEPTOR, useClass: RolloverInterceptor },
        { provide: APP_INTERCEPTOR, useClass: PhoneSightingInterceptor },
        AccessCheck,
        IntegrationsService,
        WebhookWorker,
        ApprovalsService, // os-s1
        JobsService, // os-s1
        JobsWorker, // os-s1
        { provide: ProviderSecrets, useFactory: () => new ProviderSecrets(env) }, // os-s1
        ...MCP_PROVIDERS,
      ],
      exports: [Db, TenancyService, SessionService, ProviderSecrets], // os-s1
    };
  }
}
