ALTER TABLE "IpoApplication" ADD COLUMN "sharedPoolId" TEXT REFERENCES "DefaultUpi"("id") ON UPDATE CASCADE ON DELETE SET NULL;
CREATE INDEX "IpoApplication_sharedPoolId_idx" ON "IpoApplication"("sharedPoolId");
ALTER TABLE "LedgerTransaction" ADD CONSTRAINT "LedgerTransaction_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "IpoApplication"("id") ON UPDATE CASCADE ON DELETE SET NULL;
