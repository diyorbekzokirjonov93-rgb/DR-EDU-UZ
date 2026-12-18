-- CreateEnum
CREATE TYPE "CertificateQuestionStatus" AS ENUM ('DRAFT', 'REVIEWED', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "CertificateAttemptStatus" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "CertificateTopic" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "passingScore" INTEGER NOT NULL DEFAULT 12,
    "durationMinutes" INTEGER NOT NULL DEFAULT 30,
    "retakeDelayMinutes" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CertificateTopic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CertificateQuestion" (
    "id" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "prompt" JSONB NOT NULL,
    "status" "CertificateQuestionStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CertificateQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CertificateOption" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "text" JSONB NOT NULL,
    "correct" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "CertificateOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CertificateAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "patronymic" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "questionOrder" JSONB NOT NULL,
    "optionOrder" JSONB NOT NULL,
    "status" "CertificateAttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "score" INTEGER,
    "passed" BOOLEAN,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CertificateAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CertificateAnswer" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,

    CONSTRAINT "CertificateAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Certificate" (
    "id" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "topicName" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 15,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revocationNote" TEXT,
    "pdfBytes" BYTEA NOT NULL,
    "pdfSha256" TEXT NOT NULL,

    CONSTRAINT "Certificate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CertificateTopic_slug_key" ON "CertificateTopic"("slug");

-- CreateIndex
CREATE INDEX "CertificateTopic_active_slug_idx" ON "CertificateTopic"("active", "slug");

-- CreateIndex
CREATE INDEX "CertificateQuestion_topicId_status_idx" ON "CertificateQuestion"("topicId", "status");

-- CreateIndex
CREATE INDEX "CertificateOption_questionId_idx" ON "CertificateOption"("questionId");

-- CreateIndex
CREATE INDEX "CertificateAttempt_userId_topicId_createdAt_idx" ON "CertificateAttempt"("userId", "topicId", "createdAt");

-- CreateIndex
CREATE INDEX "CertificateAttempt_status_expiresAt_idx" ON "CertificateAttempt"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "CertificateAnswer_attemptId_idx" ON "CertificateAnswer"("attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "CertificateAnswer_attemptId_questionId_key" ON "CertificateAnswer"("attemptId", "questionId");

-- CreateIndex
CREATE UNIQUE INDEX "Certificate_certificateId_key" ON "Certificate"("certificateId");

-- CreateIndex
CREATE UNIQUE INDEX "Certificate_attemptId_key" ON "Certificate"("attemptId");

-- CreateIndex
CREATE INDEX "Certificate_userId_issuedAt_idx" ON "Certificate"("userId", "issuedAt");

-- CreateIndex
CREATE INDEX "Certificate_topicId_issuedAt_idx" ON "Certificate"("topicId", "issuedAt");

-- CreateIndex
CREATE INDEX "Certificate_revokedAt_idx" ON "Certificate"("revokedAt");

-- AddForeignKey
ALTER TABLE "CertificateQuestion" ADD CONSTRAINT "CertificateQuestion_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "CertificateTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateOption" ADD CONSTRAINT "CertificateOption_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "CertificateQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateAttempt" ADD CONSTRAINT "CertificateAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateAttempt" ADD CONSTRAINT "CertificateAttempt_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "CertificateTopic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateAnswer" ADD CONSTRAINT "CertificateAnswer_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "CertificateAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateAnswer" ADD CONSTRAINT "CertificateAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "CertificateQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateAnswer" ADD CONSTRAINT "CertificateAnswer_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "CertificateOption"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "CertificateAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "CertificateTopic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
