-- Keep learner-authored mock topics private to their owner.
ALTER TABLE "QuizTopic" ADD COLUMN "ownerId" TEXT;
CREATE INDEX "QuizTopic_ownerId_domain_active_idx" ON "QuizTopic"("ownerId", "domain", "active");
ALTER TABLE "QuizTopic" ADD CONSTRAINT "QuizTopic_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
