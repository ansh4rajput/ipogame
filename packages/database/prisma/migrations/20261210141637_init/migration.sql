-- CreateEnum
CREATE TYPE "Role" AS ENUM ('SUPER_ADMIN', 'ACCOUNT_MANAGER');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('INVITED', 'ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "IpoStatus" AS ENUM ('UPCOMING', 'OPEN', 'CLOSED', 'LISTED');

-- CreateEnum
CREATE TYPE "BoardType" AS ENUM ('MAINBOARD', 'SME');

-- CreateEnum
CREATE TYPE "BidStatus" AS ENUM ('DRAFT', 'PREPARED', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXTERNAL_UNKNOWN');

-- CreateEnum
CREATE TYPE "MandateStatus" AS ENUM ('NOT_REQUESTED', 'PENDING_APPROVAL', 'APPROVED', 'BLOCK_CONFIRMED', 'FAILED', 'RELEASE_EXPECTED', 'RELEASED', 'DEBITED');

-- CreateEnum
CREATE TYPE "AllotmentStatus" AS ENUM ('AWAITING_RESULT', 'ALLOTTED', 'PARTIALLY_ALLOTTED', 'NOT_ALLOTTED', 'RECONCILIATION_PENDING', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "StatusKind" AS ENUM ('BID', 'MANDATE', 'ALLOTMENT');

-- CreateEnum
CREATE TYPE "LedgerTxnType" AS ENUM ('OPENING_BALANCE', 'ADD_MONEY', 'DEBIT_MONEY', 'INTERNAL_TRANSFER', 'ALLOTMENT_DEBIT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "FundBlockStatus" AS ENUM ('PENDING', 'CONFIRMED', 'RELEASE_EXPECTED', 'RELEASED', 'CONVERTED', 'FAILED');

-- CreateEnum
CREATE TYPE "CorrectionStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "TicketCategory" AS ENUM ('BANK_ISSUE', 'DEMAT_LOGIN', 'PAN_KYC', 'UPI_MANDATE', 'IPO_APPLICATION', 'ALLOTMENT', 'SHARE_TRANSFER', 'FINANCIAL_MISMATCH', 'OTHER');

-- CreateEnum
CREATE TYPE "TicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'CLOSED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'ACCOUNT_MANAGER',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "mfaSecret" TEXT,
    "tokenVersion" INTEGER NOT NULL DEFAULT 0,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "canViewFinance" BOOLEAN NOT NULL DEFAULT false,
    "canEnterFinance" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Investor" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "dateOfBirth" TIMESTAMP(3),
    "mobile" TEXT NOT NULL,
    "email" TEXT,
    "address" TEXT,
    "accountType" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
    "panHash" TEXT NOT NULL,
    "panMasked" TEXT NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "consentScope" TEXT,
    "consentDate" TIMESTAMP(3),
    "assignedManagerId" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Investor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DematAccount" (
    "id" TEXT NOT NULL,
    "investorId" TEXT NOT NULL,
    "broker" TEXT NOT NULL DEFAULT 'Angel One',
    "clientId" TEXT NOT NULL,
    "boIdMasked" TEXT,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DematAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinancialManager" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinancialManager_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankAccount" (
    "id" TEXT NOT NULL,
    "investorId" TEXT NOT NULL,
    "financialManagerId" TEXT,
    "bankName" TEXT NOT NULL,
    "accountMasked" TEXT NOT NULL,
    "ifsc" TEXT NOT NULL,
    "upiId" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerTransaction" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" "LedgerTxnType" NOT NULL,
    "txnDate" TIMESTAMP(3) NOT NULL,
    "category" TEXT,
    "note" TEXT,
    "recipient" TEXT,
    "reference" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "reversesId" TEXT,
    "applicationId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerEntry" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FundBlock" (
    "id" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "status" "FundBlockStatus" NOT NULL DEFAULT 'PENDING',
    "confirmedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundBlock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reconciliation" (
    "id" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "statementBalancePaise" BIGINT NOT NULL,
    "ledgerBalancePaise" BIGINT NOT NULL,
    "differencePaise" BIGINT NOT NULL,
    "statementDate" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Reconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorrectionRequest" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "CorrectionStatus" NOT NULL DEFAULT 'REQUESTED',
    "requestedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "CorrectionRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IpoIssue" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "sector" TEXT,
    "description" TEXT,
    "board" "BoardType" NOT NULL DEFAULT 'MAINBOARD',
    "status" "IpoStatus" NOT NULL DEFAULT 'UPCOMING',
    "priceBandLowPaise" BIGINT NOT NULL,
    "priceBandHighPaise" BIGINT NOT NULL,
    "lotSize" INTEGER NOT NULL,
    "issueSizeCrore" DECIMAL(14,2),
    "freshIssueCrore" DECIMAL(14,2),
    "ofsCrore" DECIMAL(14,2),
    "retailReservationPct" DECIMAL(5,2),
    "openDate" TIMESTAMP(3),
    "closeDate" TIMESTAMP(3),
    "allotmentDate" TIMESTAMP(3),
    "listingDate" TIMESTAMP(3),
    "listingPricePaise" BIGINT,
    "isin" TEXT,
    "registrar" TEXT,
    "leadManagers" TEXT,
    "financials" JSONB,
    "peers" JSONB,
    "sourceName" TEXT,
    "sourceUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IpoIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IpoSubscriptionSnapshot" (
    "id" TEXT NOT NULL,
    "ipoId" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "retailX" DECIMAL(8,2) NOT NULL,
    "niiX" DECIMAL(8,2) NOT NULL,
    "qibX" DECIMAL(8,2) NOT NULL,
    "totalX" DECIMAL(8,2) NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT,

    CONSTRAINT "IpoSubscriptionSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GmpSnapshot" (
    "id" TEXT NOT NULL,
    "ipoId" TEXT NOT NULL,
    "gmpPaise" BIGINT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT,

    CONSTRAINT "GmpSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoringModel" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "criteria" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoringModel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IpoResearchScore" (
    "id" TEXT NOT NULL,
    "ipoId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "inputs" JSONB NOT NULL,
    "breakdown" JSONB NOT NULL,
    "missing" JSONB NOT NULL,
    "score" DECIMAL(5,2) NOT NULL,
    "calculatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IpoResearchScore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationBatch" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "ipoId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IpoApplication" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "investorId" TEXT NOT NULL,
    "ipoId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "batchId" TEXT,
    "category" TEXT NOT NULL DEFAULT 'RETAIL',
    "lots" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "bidPricePaise" BIGINT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "upiId" TEXT,
    "bidStatus" "BidStatus" NOT NULL DEFAULT 'DRAFT',
    "mandateStatus" "MandateStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
    "allotmentStatus" "AllotmentStatus" NOT NULL DEFAULT 'AWAITING_RESULT',
    "externalRef" TEXT,
    "validationNotes" JSONB,
    "preparedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IpoApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationStatusEvent" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "kind" "StatusKind" NOT NULL,
    "fromStatus" TEXT NOT NULL,
    "toStatus" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalRef" TEXT,
    "note" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationStatusEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Allotment" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "appliedQty" INTEGER NOT NULL,
    "allottedQty" INTEGER NOT NULL,
    "issuePricePaise" BIGINT NOT NULL,
    "costPaise" BIGINT NOT NULL,
    "status" "AllotmentStatus" NOT NULL,
    "creditedQty" INTEGER NOT NULL DEFAULT 0,
    "importRunId" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Allotment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holding" (
    "id" TEXT NOT NULL,
    "investorId" TEXT NOT NULL,
    "ipoId" TEXT,
    "isin" TEXT,
    "symbol" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "avgCostPaise" BIGINT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'ALLOTMENT',
    "verifiedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Holding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRun" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT,
    "totalRows" INTEGER NOT NULL,
    "okRows" INTEGER NOT NULL,
    "failedRows" INTEGER NOT NULL,
    "errors" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "TicketCategory" NOT NULL,
    "priority" "TicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "investorId" TEXT,
    "assignedToId" TEXT,
    "createdById" TEXT NOT NULL,
    "resolution" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketComment" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketStatusHistory" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "fromStatus" "TicketStatus",
    "toStatus" "TicketStatus" NOT NULL,
    "changedById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountNote" (
    "id" TEXT NOT NULL,
    "investorId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isAdminOnly" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "requestId" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Counter" (
    "name" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Investor_code_key" ON "Investor"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Investor_panHash_key" ON "Investor"("panHash");

-- CreateIndex
CREATE INDEX "Investor_assignedManagerId_idx" ON "Investor"("assignedManagerId");

-- CreateIndex
CREATE INDEX "Investor_fullName_idx" ON "Investor"("fullName");

-- CreateIndex
CREATE INDEX "Investor_status_idx" ON "Investor"("status");

-- CreateIndex
CREATE UNIQUE INDEX "DematAccount_investorId_key" ON "DematAccount"("investorId");

-- CreateIndex
CREATE UNIQUE INDEX "DematAccount_broker_clientId_key" ON "DematAccount"("broker", "clientId");

-- CreateIndex
CREATE INDEX "BankAccount_financialManagerId_idx" ON "BankAccount"("financialManagerId");

-- CreateIndex
CREATE INDEX "BankAccount_investorId_idx" ON "BankAccount"("investorId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerTransaction_code_key" ON "LedgerTransaction"("code");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerTransaction_idempotencyKey_key" ON "LedgerTransaction"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerTransaction_reversesId_key" ON "LedgerTransaction"("reversesId");

-- CreateIndex
CREATE INDEX "LedgerTransaction_txnDate_idx" ON "LedgerTransaction"("txnDate");

-- CreateIndex
CREATE INDEX "LedgerTransaction_type_idx" ON "LedgerTransaction"("type");

-- CreateIndex
CREATE INDEX "LedgerEntry_bankAccountId_idx" ON "LedgerEntry"("bankAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "FundBlock_applicationId_key" ON "FundBlock"("applicationId");

-- CreateIndex
CREATE INDEX "FundBlock_bankAccountId_status_idx" ON "FundBlock"("bankAccountId", "status");

-- CreateIndex
CREATE INDEX "Reconciliation_bankAccountId_statementDate_idx" ON "Reconciliation"("bankAccountId", "statementDate");

-- CreateIndex
CREATE UNIQUE INDEX "IpoIssue_slug_key" ON "IpoIssue"("slug");

-- CreateIndex
CREATE INDEX "IpoIssue_status_idx" ON "IpoIssue"("status");

-- CreateIndex
CREATE INDEX "IpoSubscriptionSnapshot_ipoId_capturedAt_idx" ON "IpoSubscriptionSnapshot"("ipoId", "capturedAt");

-- CreateIndex
CREATE INDEX "GmpSnapshot_ipoId_capturedAt_idx" ON "GmpSnapshot"("ipoId", "capturedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ScoringModel_version_key" ON "ScoringModel"("version");

-- CreateIndex
CREATE INDEX "IpoResearchScore_ipoId_calculatedAt_idx" ON "IpoResearchScore"("ipoId", "calculatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationBatch_code_key" ON "ApplicationBatch"("code");

-- CreateIndex
CREATE UNIQUE INDEX "IpoApplication_code_key" ON "IpoApplication"("code");

-- CreateIndex
CREATE INDEX "IpoApplication_bidStatus_idx" ON "IpoApplication"("bidStatus");

-- CreateIndex
CREATE INDEX "IpoApplication_mandateStatus_idx" ON "IpoApplication"("mandateStatus");

-- CreateIndex
CREATE UNIQUE INDEX "IpoApplication_ipoId_investorId_key" ON "IpoApplication"("ipoId", "investorId");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationStatusEvent_idempotencyKey_key" ON "ApplicationStatusEvent"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ApplicationStatusEvent_applicationId_createdAt_idx" ON "ApplicationStatusEvent"("applicationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Allotment_applicationId_key" ON "Allotment"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "Holding_investorId_symbol_key" ON "Holding"("investorId", "symbol");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_code_key" ON "Ticket"("code");

-- CreateIndex
CREATE INDEX "Ticket_status_idx" ON "Ticket"("status");

-- CreateIndex
CREATE INDEX "Ticket_investorId_idx" ON "Ticket"("investorId");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");

-- CreateIndex
CREATE INDEX "AuditEvent_entityType_entityId_idx" ON "AuditEvent"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditEvent_actorId_createdAt_idx" ON "AuditEvent"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_createdAt_idx" ON "AuditEvent"("createdAt");

-- AddForeignKey
ALTER TABLE "Investor" ADD CONSTRAINT "Investor_assignedManagerId_fkey" FOREIGN KEY ("assignedManagerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DematAccount" ADD CONSTRAINT "DematAccount_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_financialManagerId_fkey" FOREIGN KEY ("financialManagerId") REFERENCES "FinancialManager"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTransaction" ADD CONSTRAINT "LedgerTransaction_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "LedgerTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTransaction" ADD CONSTRAINT "LedgerTransaction_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "LedgerTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundBlock" ADD CONSTRAINT "FundBlock_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundBlock" ADD CONSTRAINT "FundBlock_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "IpoApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reconciliation" ADD CONSTRAINT "Reconciliation_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reconciliation" ADD CONSTRAINT "Reconciliation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorrectionRequest" ADD CONSTRAINT "CorrectionRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorrectionRequest" ADD CONSTRAINT "CorrectionRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IpoSubscriptionSnapshot" ADD CONSTRAINT "IpoSubscriptionSnapshot_ipoId_fkey" FOREIGN KEY ("ipoId") REFERENCES "IpoIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GmpSnapshot" ADD CONSTRAINT "GmpSnapshot_ipoId_fkey" FOREIGN KEY ("ipoId") REFERENCES "IpoIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IpoResearchScore" ADD CONSTRAINT "IpoResearchScore_ipoId_fkey" FOREIGN KEY ("ipoId") REFERENCES "IpoIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IpoResearchScore" ADD CONSTRAINT "IpoResearchScore_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "ScoringModel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationBatch" ADD CONSTRAINT "ApplicationBatch_ipoId_fkey" FOREIGN KEY ("ipoId") REFERENCES "IpoIssue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IpoApplication" ADD CONSTRAINT "IpoApplication_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IpoApplication" ADD CONSTRAINT "IpoApplication_ipoId_fkey" FOREIGN KEY ("ipoId") REFERENCES "IpoIssue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IpoApplication" ADD CONSTRAINT "IpoApplication_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IpoApplication" ADD CONSTRAINT "IpoApplication_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ApplicationBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IpoApplication" ADD CONSTRAINT "IpoApplication_preparedById_fkey" FOREIGN KEY ("preparedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationStatusEvent" ADD CONSTRAINT "ApplicationStatusEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "IpoApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationStatusEvent" ADD CONSTRAINT "ApplicationStatusEvent_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allotment" ADD CONSTRAINT "Allotment_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "IpoApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allotment" ADD CONSTRAINT "Allotment_importRunId_fkey" FOREIGN KEY ("importRunId") REFERENCES "ImportRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holding" ADD CONSTRAINT "Holding_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holding" ADD CONSTRAINT "Holding_ipoId_fkey" FOREIGN KEY ("ipoId") REFERENCES "IpoIssue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportRun" ADD CONSTRAINT "ImportRun_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketComment" ADD CONSTRAINT "TicketComment_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketComment" ADD CONSTRAINT "TicketComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketStatusHistory" ADD CONSTRAINT "TicketStatusHistory_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountNote" ADD CONSTRAINT "AccountNote_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountNote" ADD CONSTRAINT "AccountNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
