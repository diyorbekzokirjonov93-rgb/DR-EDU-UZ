-- Additive schema for persistent DR Live Quiz rooms and server-validated answers.
CREATE TYPE "LiveQuizStatus" AS ENUM ('LOBBY', 'QUESTION', 'REVEAL', 'COMPLETED');

CREATE TABLE "LiveQuizRoom" (
    "id" TEXT NOT NULL,
    "pin" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "timeLimitSeconds" INTEGER NOT NULL,
    "questions" JSONB NOT NULL,
    "status" "LiveQuizStatus" NOT NULL DEFAULT 'LOBBY',
    "currentQuestionIndex" INTEGER NOT NULL DEFAULT -1,
    "questionStartedAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "revealEndsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LiveQuizRoom_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LiveQuizPlayer" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT,
    "nickname" TEXT NOT NULL,
    "nicknameKey" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "score" INTEGER NOT NULL DEFAULT 0,
    "correctCount" INTEGER NOT NULL DEFAULT 0,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LiveQuizPlayer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LiveQuizAnswer" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "questionIndex" INTEGER NOT NULL,
    "optionIndex" INTEGER NOT NULL,
    "correct" BOOLEAN NOT NULL,
    "points" INTEGER NOT NULL,
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LiveQuizAnswer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LiveQuizRoom_pin_key" ON "LiveQuizRoom"("pin");
CREATE INDEX "LiveQuizRoom_hostId_createdAt_idx" ON "LiveQuizRoom"("hostId", "createdAt");
CREATE INDEX "LiveQuizRoom_status_expiresAt_idx" ON "LiveQuizRoom"("status", "expiresAt");
CREATE UNIQUE INDEX "LiveQuizPlayer_tokenHash_key" ON "LiveQuizPlayer"("tokenHash");
CREATE UNIQUE INDEX "LiveQuizPlayer_roomId_nicknameKey_key" ON "LiveQuizPlayer"("roomId", "nicknameKey");
CREATE INDEX "LiveQuizPlayer_roomId_score_joinedAt_idx" ON "LiveQuizPlayer"("roomId", "score", "joinedAt");
CREATE INDEX "LiveQuizPlayer_userId_joinedAt_idx" ON "LiveQuizPlayer"("userId", "joinedAt");
CREATE UNIQUE INDEX "LiveQuizAnswer_playerId_questionIndex_key" ON "LiveQuizAnswer"("playerId", "questionIndex");
CREATE INDEX "LiveQuizAnswer_roomId_questionIndex_answeredAt_idx" ON "LiveQuizAnswer"("roomId", "questionIndex", "answeredAt");

ALTER TABLE "LiveQuizRoom" ADD CONSTRAINT "LiveQuizRoom_hostId_fkey"
  FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LiveQuizPlayer" ADD CONSTRAINT "LiveQuizPlayer_roomId_fkey"
  FOREIGN KEY ("roomId") REFERENCES "LiveQuizRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LiveQuizPlayer" ADD CONSTRAINT "LiveQuizPlayer_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LiveQuizAnswer" ADD CONSTRAINT "LiveQuizAnswer_roomId_fkey"
  FOREIGN KEY ("roomId") REFERENCES "LiveQuizRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LiveQuizAnswer" ADD CONSTRAINT "LiveQuizAnswer_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "LiveQuizPlayer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
