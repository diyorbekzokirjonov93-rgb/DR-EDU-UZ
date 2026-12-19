// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { app, loginSchema, prisma, registrationSchema, safeEqual } from './index.js';

describe('Phase 1 API foundation', () => {
  let server: ReturnType<typeof app.listen> | null = null;
  let origin = '';

  beforeAll(async () => {
    const listeningServer = app.listen(0);
    server = listeningServer;
    await new Promise<void>((resolve) => listeningServer.once('listening', resolve));
    const address = listeningServer.address() as AddressInfo;
    origin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
  });

  it('serves liveness without exposing account data', async () => {
    const response = await fetch(`${origin}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('blocks protected dashboard access without a persisted session', async () => {
    const response = await fetch(`${origin}/api/dashboard`);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Authentication required.' });
  });

  it('rejects browser origins that do not match the configured application origin', async () => {
    const response = await fetch(`${origin}/api/health`, { headers: { origin: 'https://unexpected.example' } });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Origin not allowed' });
  });

  it('returns a safe request reference and logs only sanitized database error details', async () => {
    const privateMessage = 'private connection detail must not be logged';
    const databaseError = Object.assign(new Error(privateMessage), { code: 'P1000' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const query = vi.spyOn(prisma.user, 'findUnique').mockRejectedValueOnce(databaseError);

    try {
      const response = await fetch(`${origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'probe@example.invalid', password: 'synthetic-test-password' })
      });
      const payload = await response.json() as { error: string; requestId: string };
      const requestId = response.headers.get('x-request-id');

      expect(response.status).toBe(500);
      expect(requestId).toMatch(/^[\da-f-]{36}$/i);
      expect(payload.requestId).toBe(requestId);
      expect(log).toHaveBeenCalledOnce();
      expect(JSON.stringify(log.mock.calls)).toContain('P1000');
      expect(JSON.stringify(log.mock.calls)).toContain(requestId);
      expect(JSON.stringify(log.mock.calls)).not.toContain(privateMessage);
      expect(JSON.stringify(payload)).not.toContain(privateMessage);
    } finally {
      query.mockRestore();
      log.mockRestore();
    }
  });

  it('validates account data and normalizes email before persistence', () => {
    expect(registrationSchema.safeParse({ displayName: 'Ada Learner', email: ' ADA@example.com ', password: 'twelve-character-password', language: 'uz' }).success).toBe(true);
    expect(registrationSchema.safeParse({ displayName: 'A', email: 'bad', password: 'short', language: 'xx' }).success).toBe(false);
    expect(registrationSchema.safeParse({ displayName: 'Ada Learner', email: 'ada@example.com', password: '😀'.repeat(20), language: 'en' }).success).toBe(false);
    expect(registrationSchema.parse({ displayName: 'Ada Learner', email: ' ADA@example.com ', password: 'twelve-character-password' }).email).toBe('ada@example.com');
    expect(loginSchema.safeParse({ email: 'ada@example.com', password: '' }).success).toBe(false);
  });

  it('compares fixed length secret values safely', () => {
    expect(safeEqual('session-token', 'session-token')).toBe(true);
    expect(safeEqual('session-token', 'other-token')).toBe(false);
    expect(safeEqual('short', 'longer')).toBe(false);
  });

  it.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('persists registration, session revocation, and onboarding across a fresh login', async () => {
    const email = `phase1-${crypto.randomUUID()}@example.test`;
    const password = 'test-password-for-phase-one-92';
    let userId: string | undefined;
    try {
      const registration = await fetch(`${origin}/api/auth/register`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ displayName: 'Phase One Test', email, password, language: 'en' })
      });
      expect(registration.status).toBe(201);
      const registrationBody = await registration.json() as { user: { id: string; email: string } };
      userId = registrationBody.user.id;
      expect(registrationBody.user.email).toBe(email);
      const firstCookie = registration.headers.get('set-cookie')?.split(';')[0];
      expect(firstCookie).toMatch(/^eduvia_session=/);
      expect(registration.headers.get('set-cookie')).toContain('HttpOnly');
      expect(registration.headers.get('set-cookie')?.toLowerCase()).toContain('samesite=strict');

      const createdUser = await prisma.user.findUnique({ where: { id: userId } });
      expect(createdUser?.passwordHash).not.toBe(password);
      expect(createdUser?.emailVerifiedAt).toBeNull();
      expect(await prisma.session.count({ where: { userId } })).toBe(1);

      const profile = await fetch(`${origin}/api/onboarding`, {
        method: 'POST', headers: { 'content-type': 'application/json', cookie: firstCookie! },
        body: JSON.stringify({ interests: ['languages', 'programming'], currentLevel: 'beginner', goal: 'Prepare for an English exam', dailyStudyMinutes: 45 })
      });
      expect(profile.status).toBe(200);
      const storedProfile = await prisma.profile.findUnique({ where: { userId } });
      expect(storedProfile?.interests).toEqual(['languages', 'programming']);
      expect(storedProfile?.currentLevel).toBe('beginner');
      expect(storedProfile?.goal).toBe('Prepare for an English exam');
      expect(storedProfile?.dailyStudyMinutes).toBe(45);
      expect(storedProfile?.onboardingCompletedAt).toBeInstanceOf(Date);

      const logout = await fetch(`${origin}/api/auth/logout`, { method: 'POST', headers: { cookie: firstCookie! } });
      expect(logout.status).toBe(200);
      expect(await prisma.session.count({ where: { userId } })).toBe(0);
      const rejectedAfterLogout = await fetch(`${origin}/api/dashboard`, { headers: { cookie: firstCookie! } });
      expect(rejectedAfterLogout.status).toBe(401);

      const login = await fetch(`${origin}/api/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password })
      });
      expect(login.status).toBe(200);
      const secondCookie = login.headers.get('set-cookie')?.split(';')[0];
      expect(secondCookie).toBeTruthy();
      const persistedDashboard = await fetch(`${origin}/api/dashboard`, { headers: { cookie: secondCookie! } });
      expect(persistedDashboard.status).toBe(200);
      const persistedDashboardBody = await persistedDashboard.json() as { dashboard: { dailyStudyMinutes: number; onboardingComplete: boolean; streakDays: number; weeklyProgress: { date: string; minutes: number; lessons: number; tests: number }[] } };
      expect(persistedDashboardBody.dashboard).toMatchObject({ dailyStudyMinutes: 45, onboardingComplete: true, streakDays: 0 });
      expect(persistedDashboardBody.dashboard.weeklyProgress).toHaveLength(7);
      expect(persistedDashboardBody.dashboard.weeklyProgress.every((day) => day.minutes === 0 && day.lessons === 0 && day.tests === 0)).toBe(true);
    } finally {
      const temporaryUser = userId
        ? await prisma.user.findUnique({ where: { id: userId }, select: { id: true } })
        : await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (temporaryUser) {
        await prisma.auditLog.deleteMany({ where: { userId: temporaryUser.id } });
        await prisma.user.delete({ where: { id: temporaryUser.id } });
      }
    }
  });

  it.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('persists learning, quiz, game, and lab data per authenticated owner', async () => {
    const suffix = crypto.randomUUID();
    const emails = [`learning-a-${suffix}@example.test`, `learning-b-${suffix}@example.test`];
    const password = 'test-password-for-learning-modules-82';
    const users: { id: string; cookie: string }[] = [];
    try {
      for (const [index, email] of emails.entries()) {
        const response = await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ displayName: `Learning test ${index}`, email, password, language: 'en' }) });
        expect(response.status).toBe(201);
        const body = await response.json() as { user: { id: string } };
        users.push({ id: body.user.id, cookie: response.headers.get('set-cookie')!.split(';')[0] });
      }
      const [owner, other] = users;
      const unauthenticated = await fetch(`${origin}/api/learning/courses`);
      expect(unauthenticated.status).toBe(401);

      const courseResponse = await fetch(`${origin}/api/learning/courses?domain=LANGUAGE&language=English&level=beginner`, { headers: { cookie: owner.cookie } });
      expect(courseResponse.status).toBe(200);
      const course = (await courseResponse.json() as { courses: { slug: string; sampleContent: boolean; lessons: { id: string; completed: boolean }[] }[] }).courses[0];
      expect(course).toMatchObject({ slug: 'english-beginner', sampleContent: true, lessons: [{ completed: false }] });
      const courseDetail = await fetch(`${origin}/api/learning/courses/${course.slug}`, { headers: { cookie: owner.cookie } });
      const lesson = (await courseDetail.json() as { course: { lessons: { id: string; questions: { id: string }[] }[] } }).course.lessons[0];
      const completion = await fetch(`${origin}/api/learning/lessons/${lesson.id}/complete`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ answers: [{ questionId: lesson.questions[0].id, selectedIndex: 0 }], timeSpentMinutes: 3 }) });
      expect(completion.status).toBe(200);
      expect(await completion.json()).toMatchObject({ result: { score: 1, total: 1 }, xpAwarded: 10 });
      expect(await prisma.lessonProgress.count({ where: { userId: owner.id, lessonId: lesson.id } })).toBe(1);
      const repeated = await fetch(`${origin}/api/learning/lessons/${lesson.id}/complete`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ answers: [{ questionId: lesson.questions[0].id, selectedIndex: 0 }] }) });
      expect(await repeated.json()).toMatchObject({ xpAwarded: 0 });
      const otherProgress = await fetch(`${origin}/api/learning/progress`, { headers: { cookie: other.cookie } });
      expect((await otherProgress.json() as { progress: unknown[] }).progress).toHaveLength(0);
      const otherCourse = await fetch(`${origin}/api/learning/courses/${course.slug}`, { headers: { cookie: other.cookie } });
      expect((await otherCourse.json() as { course: { lessons: { completed: boolean }[] } }).course.lessons[0].completed).toBe(false);
      const invalidCompletion = await fetch(`${origin}/api/learning/lessons/${lesson.id}/complete`, { method: 'POST', headers: { cookie: other.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ answers: [] }) });
      expect(invalidCompletion.status).toBe(400);

      const subjectStart = await fetch(`${origin}/api/quizzes/math-fractions/start`, { method: 'POST', headers: { cookie: owner.cookie } });
      expect(subjectStart.status).toBe(201);
      const subjectAttempt = await subjectStart.json() as { attemptId: string; questions: { id: string }[] };
      const otherSubmit = await fetch(`${origin}/api/quizzes/attempts/${subjectAttempt.attemptId}/submit`, { method: 'POST', headers: { cookie: other.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ answers: {} }) });
      expect(otherSubmit.status).toBe(404);
      const quizAnswers = Object.fromEntries(subjectAttempt.questions.map((item) => [item.id, 0]));
      const subjectSubmit = await fetch(`${origin}/api/quizzes/attempts/${subjectAttempt.attemptId}/submit`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ answers: quizAnswers }) });
      expect(subjectSubmit.status).toBe(200);
      expect(await subjectSubmit.json()).toMatchObject({ result: { score: subjectAttempt.questions.length, total: subjectAttempt.questions.length } });
      expect(await prisma.quizAttempt.count({ where: { id: subjectAttempt.attemptId, userId: owner.id, submittedAt: { not: null } } })).toBe(1);

      const gameStart = await fetch(`${origin}/api/games/game-logic/start`, { method: 'POST', headers: { cookie: owner.cookie } });
      const gameAttempt = await gameStart.json() as { attemptId: string; questions: { id: string }[] };
      const gameSubmit = await fetch(`${origin}/api/games/attempts/${gameAttempt.attemptId}/submit`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ answers: Object.fromEntries(gameAttempt.questions.map((item) => [item.id, 0])) }) });
      expect(gameSubmit.status).toBe(200);
      const gameResult = await gameSubmit.json() as { result: { score: number }; game: { xpEarned: number } };
      expect(gameResult.game.xpEarned).toBe(gameResult.result.score * 5);
      expect(await prisma.gameScore.count({ where: { userId: owner.id, attemptId: gameAttempt.attemptId } })).toBe(1);

      const skillsResponse = await fetch(`${origin}/api/skills`, { headers: { cookie: owner.cookie } });
      expect(skillsResponse.status).toBe(200);
      expect(await skillsResponse.json()).toMatchObject({ completedLessons: 1, achievements: expect.arrayContaining(['first_lesson']) });

      const plannerEmpty = await fetch(`${origin}/api/planner`, { headers: { cookie: owner.cookie } });
      expect(await plannerEmpty.json()).toMatchObject({ plan: null, actualWeekMinutes: expect.any(Number) });
      const invalidPlan = await fetch(`${origin}/api/planner`, { method: 'PUT', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'x', dailyGoalMinutes: 9999, weeklyGoalMinutes: 10 }) });
      expect(invalidPlan.status).toBe(400);
      const savedPlanResponse = await fetch(`${origin}/api/planner`, { method: 'PUT', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Exam preparation', subject: 'Mathematics', dailyGoalMinutes: 45, weeklyGoalMinutes: 300 }) });
      expect(savedPlanResponse.status).toBe(200);
      const createdTask = await fetch(`${origin}/api/planner/tasks`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Review fractions' }) });
      const task = (await createdTask.json() as { task: { id: string; completedAt: string | null } }).task;
      expect(createdTask.status).toBe(201);
      const crossOwnerTask = await fetch(`${origin}/api/planner/tasks/${task.id}`, { method: 'PATCH', headers: { cookie: other.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ completed: true }) });
      expect(crossOwnerTask.status).toBe(404);
      const markedTask = await fetch(`${origin}/api/planner/tasks/${task.id}`, { method: 'PATCH', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ completed: true }) });
      expect((await markedTask.json() as { task: { completedAt: string | null } }).task.completedAt).not.toBeNull();
      expect(await prisma.studyPlan.count({ where: { userId: owner.id } })).toBe(1);

      const resourceResponse = await fetch(`${origin}/api/resources`, { headers: { cookie: owner.cookie } });
      const resources = (await resourceResponse.json() as { resources: { id: string; bookmarked: boolean }[] }).resources;
      expect(resources.length).toBeGreaterThan(0);
      const resourceId = resources[0].id;
      const bookmarkResponse = await fetch(`${origin}/api/resources/${resourceId}/bookmark`, { method: 'POST', headers: { cookie: owner.cookie } });
      expect(bookmarkResponse.status).toBe(201);
      const ownerLibrary = await fetch(`${origin}/api/resources`, { headers: { cookie: owner.cookie } });
      expect((await ownerLibrary.json() as { resources: { id: string; bookmarked: boolean }[] }).resources.find((item) => item.id === resourceId)?.bookmarked).toBe(true);
      const otherLibrary = await fetch(`${origin}/api/resources`, { headers: { cookie: other.cookie } });
      expect((await otherLibrary.json() as { resources: { id: string; bookmarked: boolean }[] }).resources.find((item) => item.id === resourceId)?.bookmarked).toBe(false);
      await fetch(`${origin}/api/resources/${resourceId}/bookmark`, { method: 'DELETE', headers: { cookie: owner.cookie } });

      const invalidPost = await fetch(`${origin}/api/community/posts`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ body: 'short' }) });
      expect(invalidPost.status).toBe(400);
      const createdPost = await fetch(`${origin}/api/community/posts`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ body: 'A useful note about studying fractions.' }) });
      const postId = (await createdPost.json() as { post: { id: string } }).post.id;
      expect(createdPost.status).toBe(201);
      const createdComment = await fetch(`${origin}/api/community/posts/${postId}/comments`, { method: 'POST', headers: { cookie: other.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ body: 'Thanks for sharing this.' }) });
      expect(createdComment.status).toBe(201);
      expect((await fetch(`${origin}/api/community/posts/${postId}/like`, { method: 'POST', headers: { cookie: other.cookie } })).status).toBe(201);
      const crossOwnerDelete = await fetch(`${origin}/api/community/posts/${postId}`, { method: 'DELETE', headers: { cookie: other.cookie } });
      expect(crossOwnerDelete.status).toBe(404);
      const reportResponse = await fetch(`${origin}/api/community/reports`, { method: 'POST', headers: { cookie: other.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ postId, reason: 'This post includes personal information.' }) });
      expect(reportResponse.status).toBe(201);
      const forbiddenModeration = await fetch(`${origin}/api/admin/community/reports` , { headers: { cookie: owner.cookie } });
      expect(forbiddenModeration.status).toBe(403);
      expect(await prisma.communityPost.count({ where: { id: postId, authorId: owner.id } })).toBe(1);

      const helpArticlesResponse = await fetch(`${origin}/api/help/articles`, { headers: { cookie: owner.cookie } });
      expect((await helpArticlesResponse.json() as { articles: unknown[] }).articles.length).toBeGreaterThan(0);
      const invalidSupport = await fetch(`${origin}/api/help/requests`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ subject: 'Help', body: 'short' }) });
      expect(invalidSupport.status).toBe(400);
      const supportCreated = await fetch(`${origin}/api/help/requests`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ subject: 'Cannot find my lesson', body: 'Please help me find the lesson from my English course.' }) });
      expect(supportCreated.status).toBe(201);
      const supportRequests = await fetch(`${origin}/api/help/requests`, { headers: { cookie: owner.cookie } });
      expect((await supportRequests.json() as { requests: { userId?: string; subject: string }[] }).requests[0].subject).toBe('Cannot find my lesson');
      const otherSupportRequests = await fetch(`${origin}/api/help/requests`, { headers: { cookie: other.cookie } });
      expect((await otherSupportRequests.json() as { requests: unknown[] }).requests).toHaveLength(0);
      const forbiddenSupportAdmin = await fetch(`${origin}/api/admin/help/requests`, { headers: { cookie: owner.cookie } });
      expect(forbiddenSupportAdmin.status).toBe(403);

      const plansResponse = await fetch(`${origin}/api/pricing/plans`, { headers: { cookie: owner.cookie } });
      const plans = (await plansResponse.json() as { plans: { slug: string; priceCents: number }[] }).plans;
      const freePlan = plans.find((plan) => plan.slug === 'free');
      expect(freePlan).toMatchObject({ slug: 'free', priceCents: 0 });
      const activated = await fetch(`${origin}/api/subscription/activate`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ planSlug: 'free' }) });
      expect(activated.status).toBe(201);
      const ownSubscription = await fetch(`${origin}/api/subscription`, { headers: { cookie: owner.cookie } });
      expect(await ownSubscription.json()).toMatchObject({ subscription: { status: 'ACTIVE', plan: { slug: 'free' } }, payments: [] });
      const otherSubscription = await fetch(`${origin}/api/subscription`, { headers: { cookie: other.cookie } });
      expect(await otherSubscription.json()).toMatchObject({ subscription: null, history: [], payments: [] });
      const canceled = await fetch(`${origin}/api/subscription/cancel`, { method: 'POST', headers: { cookie: owner.cookie } });
      expect((await canceled.json() as { subscription: { status: string } }).subscription.status).toBe('CANCELED');
      const paidSlug = `integration-paid-${Date.now()}`;
      await prisma.pricingPlan.create({ data: { slug: paidSlug, name: { uz: 'Test', en: 'Test', ru: 'Test' }, description: { uz: 'Test plan', en: 'Test plan', ru: 'Test plan' }, priceCents: 999, currency: 'USD', features: { uz: [], en: [], ru: [] }, limits: {} } });
      const unavailableCheckout = await fetch(`${origin}/api/subscription/activate`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ planSlug: paidSlug }) });
      expect(unavailableCheckout.status).toBe(503);
      await prisma.pricingPlan.delete({ where: { slug: paidSlug } });
      const forbiddenPlanAdmin = await fetch(`${origin}/api/admin/pricing/plans`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({}) });
      expect(forbiddenPlanAdmin.status).toBe(403);

      const labResponse = await fetch(`${origin}/api/lab/assignments`, { headers: { cookie: owner.cookie } });
      const assignments = (await labResponse.json() as { assignments: { id: string }[] }).assignments;
      expect(assignments.length).toBeGreaterThan(0);
      const invalidSubmission = await fetch(`${origin}/api/lab/submissions`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ lessonId: assignments[0].id, body: 'short' }) });
      expect(invalidSubmission.status).toBe(400);
      const submitted = await fetch(`${origin}/api/lab/submissions`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ lessonId: assignments[0].id, body: 'This is a safe text-only practical project submission.' }) });
      expect(submitted.status).toBe(201);
      const submission = (await submitted.json() as { submission: { id: string; status: string } }).submission;
      expect(submission.status).toBe('SUBMITTED');
      expect(await prisma.labSubmission.count({ where: { userId: owner.id, id: submission.id } })).toBe(1);
      const forbiddenReview = await fetch(`${origin}/api/admin/lab/submissions/${submission.id}`, { method: 'PATCH', headers: { cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ feedback: 'Good work, clear and complete.', score: 90, status: 'COMPLETED' }) });
      expect(forbiddenReview.status).toBe(403);
      const otherLab = await fetch(`${origin}/api/lab/history`, { headers: { cookie: other.cookie } });
      expect((await otherLab.json() as { submissions: unknown[] }).submissions).toHaveLength(0);
    } finally {
      const temporaryUsers = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: temporaryUsers.map((user) => user.id) } } });
      await prisma.user.deleteMany({ where: { id: { in: temporaryUsers.map((user) => user.id) } } });
    }
  });

  it.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('runs a server-scored live quiz with independent players and persistent results', async () => {
    const email = `live-host-${crypto.randomUUID()}@example.test`;
    let userId: string | undefined;
    let roomId: string | undefined;
    try {
      const registered = await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ displayName: 'Live Quiz Host', email, password: 'live-quiz-host-test-password-92', language: 'en' }) });
      expect(registered.status).toBe(201);
      const owner = (await registered.json() as { user: { id: string } }).user;
      userId = owner.id;
      const cookie = registered.headers.get('set-cookie')!.split(';')[0];
      const questions = Array.from({ length: 10 }, (_, index) => ({ prompt: `Question ${index + 1}: choose the correct answer?`, options: ['Correct answer', 'Wrong answer two', 'Wrong answer three', 'Wrong answer four'], correctIndex: 0, explanation: 'The first choice is correct.' }));
      const invalidCount = await fetch(`${origin}/api/live-quiz/rooms`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Test game', topic: 'Testing', timeLimitSeconds: 15, questions: questions.slice(0, 9) }) });
      expect(invalidCount.status).toBe(400);
      const created = await fetch(`${origin}/api/live-quiz/rooms`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Test game', topic: 'Testing', timeLimitSeconds: 15, questions }) });
      expect(created.status).toBe(201);
      const room = (await created.json() as { room: { id: string; pin: string } }).room;
      roomId = room.id;
      expect(room.pin).toMatch(/^[A-Z2-9]{8}$/);
      expect(await prisma.liveQuizRoom.findUnique({ where: { id: roomId }, select: { questions: true } })).not.toBeNull();

      const firstJoin = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname: 'Player One' }) });
      const secondJoin = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname: 'Player Two' }) });
      expect(firstJoin.status).toBe(201);
      expect(secondJoin.status).toBe(201);
      const firstToken = (await firstJoin.json() as { token: string }).token;
      const secondToken = (await secondJoin.json() as { token: string }).token;
      const duplicate = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname: 'player one' }) });
      expect(duplicate.status).toBe(409);

      const started = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/start`, { method: 'POST', headers: { cookie } });
      expect(started.status).toBe(200);
      const [firstView, secondView] = await Promise.all([
        fetch(`${origin}/api/live-quiz/rooms/${room.pin}`, { headers: { authorization: `Bearer ${firstToken}` } }).then((response) => response.json()),
        fetch(`${origin}/api/live-quiz/rooms/${room.pin}`, { headers: { authorization: `Bearer ${secondToken}` } }).then((response) => response.json())
      ]) as [{ room: { status: string; questionIndex: number }; question: { prompt: string; options: string[]; correctIndex?: number } }, { room: { status: string; questionIndex: number }; question: { prompt: string; options: string[]; correctIndex?: number } }];
      expect(firstView.room).toMatchObject({ status: 'QUESTION', questionIndex: 0 });
      expect(secondView.question.prompt).toBe(firstView.question.prompt);
      expect(firstView.question.options).toHaveLength(4);
      expect(firstView.question).not.toHaveProperty('correctIndex');
      const [firstStream, secondStream] = await Promise.all([
        fetch(`${origin}/api/live-quiz/rooms/${room.pin}/events`, { headers: { authorization: `Bearer ${firstToken}` } }),
        fetch(`${origin}/api/live-quiz/rooms/${room.pin}/events`, { headers: { authorization: `Bearer ${secondToken}` } })
      ]);
      expect(firstStream.headers.get('content-type')).toContain('text/event-stream');
      const streamEvent = async (response: Response) => {
        const reader = response.body!.getReader();
        const { value } = await reader.read();
        await reader.cancel();
        return JSON.parse(new TextDecoder().decode(value).replace(/^data:\s*/, '').trim()) as { room: { questionIndex: number }; question: { prompt: string } };
      };
      const [firstEvent, secondEvent] = await Promise.all([streamEvent(firstStream), streamEvent(secondStream)]);
      expect(firstEvent.room.questionIndex).toBe(0);
      expect(secondEvent.question.prompt).toBe(firstEvent.question.prompt);

      const firstAnswer = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/answer`, { method: 'POST', headers: { authorization: `Bearer ${firstToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ optionIndex: 0 }) });
      expect(await firstAnswer.json()).toEqual({ accepted: true });
      const secondAnswer = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/answer`, { method: 'POST', headers: { authorization: `Bearer ${secondToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ optionIndex: 1 }) });
      expect(await secondAnswer.json()).toEqual({ accepted: true });
      const duplicateAnswer = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/answer`, { method: 'POST', headers: { authorization: `Bearer ${firstToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ optionIndex: 1 }) });
      expect(duplicateAnswer.status).toBe(409);
      await prisma.liveQuizRoom.update({ where: { id: roomId }, data: { endsAt: new Date(Date.now() - 1000) } });
      const reveal = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}`, { headers: { authorization: `Bearer ${firstToken}` } }).then((response) => response.json()) as { room: { status: string }; question: { correctIndex?: number }; myAnswer: { correct?: boolean; points?: number } };
      expect(reveal.room.status).toBe('REVEAL');
      expect(reveal.question.correctIndex).toBe(0);
      expect(reveal.myAnswer).toMatchObject({ correct: true });
      await prisma.liveQuizRoom.update({ where: { id: roomId }, data: { revealEndsAt: new Date(Date.now() - 1000) } });
      const nextQuestion = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}`, { headers: { authorization: `Bearer ${secondToken}` } }).then((response) => response.json()) as { room: { status: string; questionIndex: number }; question: { prompt: string; correctIndex?: number } };
      expect(nextQuestion.room).toMatchObject({ status: 'QUESTION', questionIndex: 1 });
      expect(nextQuestion.question).not.toHaveProperty('correctIndex');
      const unauthorizedEnd = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/end`, { method: 'POST' });
      expect(unauthorizedEnd.status).toBe(401);
      const ended = await fetch(`${origin}/api/live-quiz/rooms/${room.pin}/end`, { method: 'POST', headers: { cookie } });
      const final = await ended.json() as { room: { status: string }; leaderboard: { nickname: string; score: number; correctCount: number }[] };
      expect(final.room.status).toBe('COMPLETED');
      expect(final.leaderboard[0]).toMatchObject({ nickname: 'Player One', correctCount: 1 });
      expect(final.leaderboard[0].score).toBeGreaterThan(0);
      expect(final.leaderboard[0].score).toBeLessThanOrEqual(1000);
      expect(final.leaderboard[1]).toMatchObject({ nickname: 'Player Two', score: 0, correctCount: 0 });
      expect(await prisma.liveQuizAnswer.count({ where: { roomId } })).toBe(2);
      expect(await prisma.liveQuizPlayer.count({ where: { roomId } })).toBe(2);
    } finally {
      if (roomId) await prisma.liveQuizRoom.deleteMany({ where: { id: roomId } });
      const user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { id: true } }) : await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (user) { await prisma.auditLog.deleteMany({ where: { userId: user.id } }); await prisma.user.delete({ where: { id: user.id } }); }
    }
  });

  it.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('finds topic-matched bank mocks and keeps learner-authored mocks private', async () => {
    const suffix = crypto.randomUUID();
    const emails = [`mock-owner-${suffix}@example.test`, `mock-other-${suffix}@example.test`];
    try {
      const sessions = await Promise.all(emails.map(async (email, index) => {
        const response = await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ displayName: `Mock user ${index}`, email, password: 'custom-mock-test-password-92', language: 'uz' }) });
        expect(response.status).toBe(201);
        return response.headers.get('set-cookie')!.split(';')[0];
      }));
      const [ownerCookie, otherCookie] = sessions;
      const matched = await fetch(`${origin}/api/quizzes/topic-search`, { method: 'POST', headers: { cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'fractions' }) });
      const matchedBody = await matched.json() as { matches: { slug: string; questionCount: number; source: string }[]; source: string; aiAvailable: boolean };
      expect(matchedBody).toMatchObject({ source: 'question_bank', aiAvailable: false });
      expect(matchedBody.matches[0]).toMatchObject({ slug: 'math-fractions', questionCount: 5, source: 'platform_question_bank' });
      const unmatched = await fetch(`${origin}/api/quizzes/topic-search`, { method: 'POST', headers: { cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'marine robotics' }) });
      expect((await unmatched.json() as { matches: unknown[] }).matches).toHaveLength(0);

      const questions = Array.from({ length: 10 }, (_, index) => ({ prompt: `Marine robotics question ${index + 1}?`, options: ['Correct', 'Wrong two', 'Wrong three', 'Wrong four'], correctIndex: 0, explanation: 'This answer is correct.' }));
      const invalid = await fetch(`${origin}/api/quizzes/custom`, { method: 'POST', headers: { cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'Marine robotics', language: 'en', questions: questions.slice(0, 9) }) });
      expect(invalid.status).toBe(400);
      const created = await fetch(`${origin}/api/quizzes/custom`, { method: 'POST', headers: { cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'Marine robotics', language: 'en', questions }) });
      expect(created.status).toBe(201);
      const privateTopic = (await created.json() as { topic: { slug: string; questionCount: number; source: string } }).topic;
      expect(privateTopic).toMatchObject({ questionCount: 10, source: 'learner_authored' });
      const ownTopics = await fetch(`${origin}/api/quizzes/topics?domain=SUBJECT`, { headers: { cookie: ownerCookie } }).then((response) => response.json()) as { topics: { slug: string }[] };
      const otherTopics = await fetch(`${origin}/api/quizzes/topics?domain=SUBJECT`, { headers: { cookie: otherCookie } }).then((response) => response.json()) as { topics: { slug: string }[] };
      expect(ownTopics.topics.some((topic) => topic.slug === privateTopic.slug)).toBe(true);
      expect(otherTopics.topics.some((topic) => topic.slug === privateTopic.slug)).toBe(false);
      const forbidden = await fetch(`${origin}/api/quizzes/${privateTopic.slug}/start`, { method: 'POST', headers: { cookie: otherCookie } });
      expect(forbidden.status).toBe(404);
      const ownAttempt = await fetch(`${origin}/api/quizzes/${privateTopic.slug}/start`, { method: 'POST', headers: { cookie: ownerCookie } });
      expect(ownAttempt.status).toBe(201);
      expect((await ownAttempt.json() as { questions: unknown[] }).questions).toHaveLength(10);
    } finally {
      const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: users.map((user) => user.id) } } });
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
    }
  });

  it.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('issues an A4 PDF certificate only after a configured 15-question pass and verifies its QR target', async () => {
    const email = `certificate-${crypto.randomUUID()}@example.test`;
    let userId: string | undefined; let topicId: string | undefined;
    try {
      const registration = await fetch(`${origin}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ displayName: 'Certificate Learner', email, password: 'certificate-test-password-92', language: 'uz' }) });
      expect(registration.status).toBe(201);
      userId = (await registration.json() as { user: { id: string } }).user.id;
      const cookie = registration.headers.get('set-cookie')!.split(';')[0];
      const topic = await prisma.certificateTopic.create({ data: { slug: `certificate-${crypto.randomUUID()}`, name: { uz: 'Matematika', en: 'Mathematics', ru: 'Математика' }, passingScore: 12, durationMinutes: 10, questions: { create: Array.from({ length: 15 }, (_, index) => ({ prompt: { uz: `Savol ${index + 1}?`, en: `Question ${index + 1}?`, ru: `Вопрос ${index + 1}?` }, status: 'PUBLISHED' as const, options: { create: [{ text: { uz: 'To‘g‘ri', en: 'Correct', ru: 'Верно' }, correct: true }, ...[1, 2, 3].map((choice) => ({ text: { uz: `Xato ${choice}`, en: `Wrong ${choice}`, ru: `Ошибка ${choice}` }, correct: false }))] } })) } } });
      topicId = topic.id;
      const started = await fetch(`${origin}/api/certificates/attempts`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ topicId, firstName: 'Amina', lastName: 'Karimova', patronymic: 'Ali qizi', phone: '+998901234567' }) });
      expect(started.status).toBe(201);
      const attempt = (await started.json() as { attempt: { id: string; expiresAt: string; questions: { id: string; options: { id: string }[] }[] } }).attempt;
      expect(attempt.questions).toHaveLength(15);
      expect(new Date(attempt.expiresAt).getTime()).toBeGreaterThan(Date.now());
      const correct = await prisma.certificateOption.findMany({ where: { question: { topicId } , correct: true }, select: { questionId: true, id: true } });
      const correctByQuestion = new Map(correct.map((option) => [option.questionId, option.id]));
      for (const question of attempt.questions) {
        const optionId = correctByQuestion.get(question.id)!;
        expect(question.options.some((option) => option.id === optionId)).toBe(true);
        const saved = await fetch(`${origin}/api/certificates/attempts/${attempt.id}/answers`, { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ questionId: question.id, optionId }) });
        expect(saved.status).toBe(200);
      }
      const submitted = await fetch(`${origin}/api/certificates/attempts/${attempt.id}/submit`, { method: 'POST', headers: { cookie } });
      const result = await submitted.json() as { result: { score: number; passed: boolean; threshold: number; certificateIssued: boolean; certificateId: string } };
      expect(result.result).toMatchObject({ score: 15, passed: true, threshold: 12, certificateIssued: true });
      expect(result.result.certificateId).toMatch(/^DR-[A-F0-9]{36}$/);
      const certificate = await prisma.certificate.findUnique({ where: { certificateId: result.result.certificateId } });
      expect(certificate?.fullName).toBe('Amina Karimova Ali qizi');
      expect(Buffer.from(certificate!.pdfBytes).subarray(0, 4).toString()).toBe('%PDF');
      expect(certificate?.pdfBytes.length).toBeGreaterThan(4000);
      expect(certificate?.pdfSha256).toHaveLength(64);
      const download = await fetch(`${origin}/api/certificates/${result.result.certificateId}/pdf`, { headers: { cookie } });
      expect(download.status).toBe(200);
      expect(download.headers.get('content-type')).toBe('application/pdf');
      expect(Buffer.from(await download.arrayBuffer()).slice(0, 4).toString()).toBe('%PDF');
      const verified = await fetch(`${origin}/api/certificates/verify/${result.result.certificateId}`).then((response) => response.json()) as { valid: boolean; status: string; certificate: Record<string, unknown> };
      expect(verified).toMatchObject({ valid: true, status: 'VALID', certificate: { fullName: 'Amina Karimova Ali qizi', topicName: 'Matematika', score: 15, total: 15 } });
      expect(verified.certificate).not.toHaveProperty('phone');
      const foreignDownload = await fetch(`${origin}/api/certificates/${result.result.certificateId}/pdf`);
      expect(foreignDownload.status).toBe(401);
    } finally {
      if (userId) { await prisma.certificate.deleteMany({ where: { userId } }); await prisma.certificateAttempt.deleteMany({ where: { userId } }); await prisma.auditLog.deleteMany({ where: { userId } }); await prisma.user.delete({ where: { id: userId } }); }
      if (topicId) await prisma.certificateTopic.delete({ where: { id: topicId } });
    }
  });
});
