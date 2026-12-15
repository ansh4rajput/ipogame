ALTER TABLE "DefaultUpi" ADD COLUMN "financialBankAccountId" TEXT REFERENCES "FinancialBankAccount"("id") ON UPDATE CASCADE,
ADD COLUMN "approvalStatus" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "IpoApplication" ADD COLUMN "fundingBankId" TEXT REFERENCES "FinancialBankAccount"("id") ON UPDATE CASCADE;
CREATE INDEX "IpoApplication_fundingBankId_idx" ON "IpoApplication"("fundingBankId");
