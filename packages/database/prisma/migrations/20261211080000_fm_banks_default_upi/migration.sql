-- DropForeignKey
ALTER TABLE "BankAccount" DROP CONSTRAINT "BankAccount_financialManagerId_fkey";

-- DropIndex
DROP INDEX "BankAccount_financialManagerId_idx";

-- AlterTable
ALTER TABLE "BankAccount" DROP COLUMN "financialManagerId",
ADD COLUMN     "sharedUpiId" TEXT;

-- CreateTable
CREATE TABLE "FinancialBankAccount" (
    "id" TEXT NOT NULL,
    "financialManagerId" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "accountMasked" TEXT NOT NULL,
    "ifsc" TEXT,
    "nickname" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinancialBankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FmLedgerTransaction" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "txnDate" TIMESTAMP(3) NOT NULL,
    "category" TEXT,
    "note" TEXT,
    "recipient" TEXT,
    "reference" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "reversesId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FmLedgerTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FmLedgerEntry" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "financialBankAccountId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,

    CONSTRAINT "FmLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DefaultUpi" (
    "id" TEXT NOT NULL,
    "upiId" TEXT NOT NULL,
    "label" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DefaultUpi_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinancialBankAccount_financialManagerId_idx" ON "FinancialBankAccount"("financialManagerId");

-- CreateIndex
CREATE UNIQUE INDEX "FmLedgerTransaction_code_key" ON "FmLedgerTransaction"("code");

-- CreateIndex
CREATE UNIQUE INDEX "FmLedgerTransaction_idempotencyKey_key" ON "FmLedgerTransaction"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "FmLedgerTransaction_reversesId_key" ON "FmLedgerTransaction"("reversesId");

-- CreateIndex
CREATE INDEX "FmLedgerTransaction_txnDate_idx" ON "FmLedgerTransaction"("txnDate");

-- CreateIndex
CREATE INDEX "FmLedgerEntry_financialBankAccountId_idx" ON "FmLedgerEntry"("financialBankAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "DefaultUpi_upiId_key" ON "DefaultUpi"("upiId");

-- CreateIndex
CREATE INDEX "BankAccount_sharedUpiId_idx" ON "BankAccount"("sharedUpiId");

-- AddForeignKey
ALTER TABLE "FinancialBankAccount" ADD CONSTRAINT "FinancialBankAccount_financialManagerId_fkey" FOREIGN KEY ("financialManagerId") REFERENCES "FinancialManager"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FmLedgerTransaction" ADD CONSTRAINT "FmLedgerTransaction_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "FmLedgerTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FmLedgerTransaction" ADD CONSTRAINT "FmLedgerTransaction_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FmLedgerEntry" ADD CONSTRAINT "FmLedgerEntry_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "FmLedgerTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FmLedgerEntry" ADD CONSTRAINT "FmLedgerEntry_financialBankAccountId_fkey" FOREIGN KEY ("financialBankAccountId") REFERENCES "FinancialBankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_sharedUpiId_fkey" FOREIGN KEY ("sharedUpiId") REFERENCES "DefaultUpi"("id") ON DELETE SET NULL ON UPDATE CASCADE;

