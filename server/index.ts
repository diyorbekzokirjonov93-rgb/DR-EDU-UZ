
import dotenv from 'dotenv';
dotenv.config({ path: 'server/.env' });

import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { PrismaClient, type User } from '../generated/client/index.js';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { buildCertificatePdf } from './certificatePdf.js';

const prisma = new PrismaClient();
const app = express();
const port = Number(process.env.PORT || 4000);

const production = process.env.NODE_ENV === 'production';
const configuredOrigin = process.env.APP_ORIGIN?.trim();

if (production && !configuredOrigin) {
  throw new Error('APP_ORIGIN must be configured in production.');
}

const allowedOrigins = new Set(
  production
    ? [configuredOrigin!]
    : [
        configuredOrigin,
        'http://localhost:5174',
        'http://127.0.0.1:5174',
        'http://localhost:5173',
        'http://127.0.0.1:5173'
      ].filter((origin): origin is string => Boolean(origin))
);

const sessionHours = Number(process.env.SESSION_TTL_HOURS || 168);

if (!Number.isInteger(sessionHours) || sessionHours < 1 || sessionHours > 720) {
  throw new Error('SESSION_TTL_HOURS must be an integer from 1 to 720.');
}

const cookieName = 'eduvia_session';

declare global {
  namespace Express {
    interface Request {
      user?: User;
      requestId: string;
    }
  }
}

app.disable('x-powered-by');
if (production) app.set('trust proxy', 1);

app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
});

app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "img-src": ["'self'", 'data:'],
        "script-src": ["'self'"],
        "connect-src": ["'self'"]
      }
    }
  })
);

app.use(express.json({ limit: '32kb' }));

app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');

  const requestOrigin = req.headers.origin;

  if (requestOrigin && !allowedOrigins.has(requestOrigin)) {
    console.warn(
      '[DR API] origin_rejected',
      JSON.stringify({ requestId: req.requestId, method: req.method, path: req.path, receivedOrigin: requestOrigin })
    );

    return res.status(403).json({ error: 'Origin not allowed' });
  }

  next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: production ? 15 : 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    error: 'Too many unsuccessful attempts. Please wait 15 minutes and try again.'
  }
});

const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');

const shuffled = <T,>(values: T[]) => {
  const result = [...values];

  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
};

const safeEqual = (a: string, b: string) => {
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);

  return aa.length === bb.length && timingSafeEqual(aa, bb);
};

async function issueCertificateForAttempt(attemptId: string, userId: string) {
  const attempt = await prisma.certificateAttempt.findFirst({ where: { id: attemptId, userId }, include: { topic: true, user: { select: { profile: { select: { interfaceLanguage: true } } } }, certificate: true } });
  if (!attempt || attempt.status !== 'SUBMITTED' || attempt.passed !== true || attempt.score === null) throw new Error('A passed, submitted assessment is required to issue a certificate.');
  if (attempt.certificate) return attempt.certificate;
  const language = attempt.user.profile?.interfaceLanguage ?? 'en';
  const name = attempt.topic.name as Record<string, unknown>;
  const topicName = typeof name[language] === 'string' ? name[language] as string : typeof name.en === 'string' ? name.en : attempt.topic.slug;
  const fullName = [attempt.firstName, attempt.lastName, attempt.patronymic].filter(Boolean).join(' ');
  const certificateId = `DR-${randomBytes(18).toString('hex').toUpperCase()}`;
  const baseUrl = process.env.PUBLIC_APP_URL?.trim() || configuredOrigin || 'http://localhost:5174';
  const verificationUrl = new URL(`/certificates/verify/${encodeURIComponent(certificateId)}`, baseUrl).toString();
  const issuedAt = new Date();
  const pdfBytes = await buildCertificatePdf({ certificateId, fullName, topicName, score: attempt.score, total: 15, issuedAt, verificationUrl, language });
  const pdfSha256 = createHash('sha256').update(pdfBytes).digest('hex');
  const storedPdf = new Uint8Array(pdfBytes);
  try {
    return await prisma.certificate.create({ data: { certificateId, attemptId: attempt.id, userId, topicId: attempt.topicId, fullName, topicName, score: attempt.score, total: 15, issuedAt, pdfBytes: storedPdf, pdfSha256 } });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      const existing = await prisma.certificate.findUnique({ where: { attemptId: attempt.id } });
      if (existing) return existing;
    }
    throw error;
  }
}

const setSessionCookie = (res: Response, token: string, expires: Date) =>
  res.cookie(cookieName, token, {
    httpOnly: true,
    secure: production,
    sameSite: 'strict',
    path: '/',
    expires
  });

async function createSession(userId: string, res: Response) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + sessionHours * 60 * 60 * 1000);

  await prisma.session.create({
    data: {
      id: hash(token),
      userId,
      expiresAt
    }
  });

  setSessionCookie(res, token, expiresAt);
}

app.use(async (req, _res, next) => {
  const token = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);

  if (!token || token.length > 100) return next();

  try {
    const session = await prisma.session.findUnique({
      where: { id: hash(decodeURIComponent(token)) },
      include: { user: true }
    });

    if (session && session.expiresAt > new Date()) {
      req.user = session.user;
    } else if (session) {
      await prisma.session.delete({ where: { id: session.id } });
    }
  } catch (error) {
    return next(error);
  }

  next();
});

const normalizedEmail = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email())
  .transform((value) => value.toLowerCase());

const passwordSchema = z
  .string()
  .min(12)
  .max(72)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72);

export const registrationSchema = z.object({
  displayName: z.string().trim().min(2).max(60),
  email: normalizedEmail,
  password: passwordSchema,
  language: z.enum(['uz', 'en', 'ru']).default('en')
});

export const loginSchema = z.object({
  email: normalizedEmail,
  password: z
    .string()
    .min(1)
    .max(72)
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72)
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Public certificate verification
app.get('/api/certificates/verify/:certificateId', async (req, res, next) => {
  try {
    const certificate = await prisma.certificate.findUnique({
      where: { certificateId: req.params.certificateId }
    });

    if (!certificate) return res.json({ valid: false });

    return res.json({
      valid: !certificate.revokedAt,
      status: certificate.revokedAt ? 'REVOKED' : 'VALID',
      certificate: {
        certificateId: certificate.certificateId,
        fullName: certificate.fullName,
        topicName: certificate.topicName,
        score: certificate.score,
        total: certificate.total,
        issuedAt: certificate.issuedAt,
        revokedAt: certificate.revokedAt
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/auth/me', async (req, res, next) => {
  if (!req.user) return res.json({ user: null });

  try {
    const profile = await prisma.profile.findUnique({
      where: { userId: req.user.id }
    });

    return res.json({
      user: {
        id: req.user.id,
        email: req.user.email,
        displayName: req.user.displayName,
        role: req.user.role,
        profile: profile
          ? {
              interfaceLanguage: profile.interfaceLanguage,
              theme: profile.theme,
              dailyStudyMinutes: profile.dailyStudyMinutes
            }
          : null
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/register', authLimiter, async (req, res, next) => {
  const parsed = registrationSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: 'Enter a name, valid email, and password with at least 12 characters.'
    });
  }

  try {
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: parsed.data.email,
          passwordHash,
          displayName: parsed.data.displayName,
          profile: {
            create: {
              interfaceLanguage: parsed.data.language
            }
          }
        },
        include: { profile: true }
      });

      await tx.auditLog.create({
        data: {
          userId: created.id,
          action: 'account.registered',
          entityType: 'user',
          entityId: created.id
        }
      });

      return created;
    });

    await createSession(user.id, res);

    return res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        profile: user.profile
          ? {
              interfaceLanguage: user.profile.interfaceLanguage,
              theme: user.profile.theme,
              dailyStudyMinutes: user.profile.dailyStudyMinutes
            }
          : null
      }
    });
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'P2002'
    ) {
      return res.status(409).json({
        error: 'An account with this email already exists.'
      });
    }

    return next(error);
  }
});

app.post('/api/auth/login', authLimiter, async (req, res, next) => {
  const parsed = loginSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: 'Enter a valid email and password.'
    });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email },
      include: { profile: true }
    });

    const valid = user
      ? await bcrypt.compare(parsed.data.password, user.passwordHash)
      : false;

    if (!user || !valid) {
      return res.status(401).json({
        error: 'Email or password is incorrect.'
      });
    }

    await createSession(user.id, res);

    await prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'account.login',
        entityType: 'user',
        entityId: user.id
      }
    });

    return res.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        profile: user.profile
          ? {
              interfaceLanguage: user.profile.interfaceLanguage,
              theme: user.profile.theme,
              dailyStudyMinutes: user.profile.dailyStudyMinutes
            }
          : null
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/logout', async (req, res, next) => {
  try {
    const token = req.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1);

    if (token) {
      await prisma.session.deleteMany({
        where: { id: hash(decodeURIComponent(token)) }
      });
    }

    res.clearCookie(cookieName, {
      httpOnly: true,
      secure: production,
      sameSite: 'strict',
      path: '/'
    });

    return res.json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/onboarding', async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const parsed = z
    .object({
      interests: z.array(z.string().trim().min(1).max(60)).min(1).max(6),
      currentLevel: z.enum(['beginner', 'intermediate', 'advanced']),
      goal: z.string().trim().min(5).max(160),
      dailyStudyMinutes: z.number().int().min(5).max(480)
    })
    .strict()
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: 'Complete each learning plan field.'
    });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const profile = await tx.profile.upsert({
        where: { userId: req.user!.id },
        create: {
          userId: req.user!.id,
          ...parsed.data,
          onboardingCompletedAt: new Date()
        },
        update: {
          ...parsed.data,
          onboardingCompletedAt: new Date()
        }
      });

      await tx.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'onboarding.completed',
          entityType: 'profile',
          entityId: profile.id
        }
      });

      return profile;
    });

    return res.json({
      profile: {
        interests: result.interests,
        currentLevel: result.currentLevel,
        goal: result.goal,
        dailyStudyMinutes: result.dailyStudyMinutes,
        onboardingCompletedAt: result.onboardingCompletedAt
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.use('/api', (req, res, next) => {
  const publicLiveQuiz = (req.method === 'GET' && /^\/live-quiz\/rooms\/[^/]+(?:\/events)?$/.test(req.path))
    || (req.method === 'POST' && /^\/live-quiz\/rooms\/[^/]+\/(?:join|answer)$/.test(req.path));
  return req.user || publicLiveQuiz ? next() : res.status(401).json({ error: 'Authentication required.' });
});

const learningDomainSchema = z.enum(['LANGUAGE', 'PROGRAMMING', 'DESIGN', 'LAB']);
const answerMapSchema = z.record(z.string().min(1).max(80), z.number().int().min(0).max(20)).default({});

app.get('/api/skills', async (req, res, next) => {
  try {
    const [courses, attempts] = await Promise.all([
      prisma.learningCourse.findMany({ where: { active: true, domain: { in: ['LANGUAGE', 'PROGRAMMING', 'DESIGN'] } }, orderBy: { sortOrder: 'asc' }, include: { lessons: { orderBy: { sortOrder: 'asc' }, select: { id: true, title: true, xpReward: true, progress: { where: { userId: req.user!.id }, select: { completedAt: true } } } } } }),
      prisma.quizAttempt.findMany({ where: { userId: req.user!.id, submittedAt: { not: null }, score: { not: null }, total: { not: null } }, include: { topic: { select: { slug: true, title: true, subject: true } } }, orderBy: { submittedAt: 'desc' }, take: 100 })
    ]);
    const skills = (['LANGUAGE', 'PROGRAMMING', 'DESIGN'] as const).map((domain) => {
      const matching = courses.filter((course) => course.domain === domain);
      const total = matching.reduce((sum, course) => sum + course.lessons.length, 0);
      const completed = matching.reduce((sum, course) => sum + course.lessons.filter((lesson) => lesson.progress.length > 0).length, 0);
      return { domain, totalLessons: total, completedLessons: completed, percent: total ? Math.round(completed * 100 / total) : 0, courses: matching.map((course) => ({ slug: course.slug, title: course.title, completedLessons: course.lessons.filter((lesson) => lesson.progress.length > 0).length, totalLessons: course.lessons.length })) };
    });
    const byTopic = new Map<string, { topic: typeof attempts[number]['topic']; score: number; total: number; count: number }>();
    for (const attempt of attempts) {
      if (attempt.score === null || attempt.total === null || !attempt.total) continue;
      const item = byTopic.get(attempt.topicId) ?? { topic: attempt.topic, score: 0, total: 0, count: 0 };
      item.score += attempt.score; item.total += attempt.total; item.count += 1; byTopic.set(attempt.topicId, item);
    }
    const topics = [...byTopic.values()].map(({ topic, score, total, count }) => ({ ...topic, averagePercent: Math.round(score * 100 / total), attempts: count }));
    const completedLessons = skills.reduce((sum, skill) => sum + skill.completedLessons, 0);
    const achievements = [
      ...(completedLessons >= 1 ? ['first_lesson'] : []),
      ...(completedLessons >= 5 ? ['five_lessons'] : []),
      ...(attempts.some((attempt) => attempt.total && attempt.score === attempt.total) ? ['perfect_quiz'] : [])
    ];
    return res.json({ skills, strengths: topics.filter((topic) => topic.averagePercent >= 80).slice(0, 3), improvementAreas: topics.filter((topic) => topic.averagePercent < 70).slice(0, 3), achievements, completedLessons, completedCourses: courses.filter((course) => course.lessons.length > 0 && course.lessons.every((lesson) => lesson.progress.length > 0)).length });
  } catch (error) { return next(error); }
});

const planSchema = z.object({ title: z.string().trim().min(3).max(100), subject: z.string().trim().max(60).nullable().optional(), dailyGoalMinutes: z.number().int().min(5).max(360), weeklyGoalMinutes: z.number().int().min(30).max(2000) }).strict();
const planTaskSchema = z.object({ title: z.string().trim().min(3).max(160), dueAt: z.string().datetime().nullable().optional() }).strict();
app.get('/api/planner', async (req, res, next) => {
  try {
    const now = new Date(); const weekStart = new Date(now); weekStart.setUTCHours(0, 0, 0, 0); weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
    const [plan, actualWeekMinutes] = await Promise.all([
      prisma.studyPlan.findUnique({ where: { userId: req.user!.id }, include: { tasks: { orderBy: [{ completedAt: 'asc' }, { dueAt: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] } } }),
      prisma.lessonProgress.aggregate({ where: { userId: req.user!.id, completedAt: { gte: weekStart } }, _sum: { timeSpentMinutes: true } })
    ]);
    return res.json({ plan, actualWeekMinutes: actualWeekMinutes._sum.timeSpentMinutes ?? 0 });
  } catch (error) { return next(error); }
});
app.put('/api/planner', async (req, res, next) => {
  const parsed = planSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Invalid study plan.', details: parsed.error.flatten() });
  try {
    const plan = await prisma.studyPlan.upsert({ where: { userId: req.user!.id }, create: { ...parsed.data, userId: req.user!.id }, update: parsed.data, include: { tasks: true } });
    return res.json({ plan });
  } catch (error) { return next(error); }
});
app.post('/api/planner/tasks', async (req, res, next) => {
  const parsed = planTaskSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Invalid task.', details: parsed.error.flatten() });
  try {
    const plan = await prisma.studyPlan.findUnique({ where: { userId: req.user!.id }, select: { id: true } });
    if (!plan) return res.status(409).json({ error: 'Save your study goals before adding tasks.' });
    const count = await prisma.studyPlanTask.count({ where: { planId: plan.id } }); if (count >= 100) return res.status(409).json({ error: 'This plan has reached its task limit.' });
    const task = await prisma.studyPlanTask.create({ data: { planId: plan.id, title: parsed.data.title, dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null, sortOrder: count } });
    return res.status(201).json({ task });
  } catch (error) { return next(error); }
});
app.patch('/api/planner/tasks/:taskId', async (req, res, next) => {
  const parsed = z.object({ completed: z.boolean() }).strict().safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Invalid task update.' });
  try {
    const task = await prisma.studyPlanTask.findFirst({ where: { id: req.params.taskId, plan: { is: { userId: req.user!.id } } }, select: { id: true } });
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    const updated = await prisma.studyPlanTask.update({ where: { id: task.id }, data: { completedAt: parsed.data.completed ? new Date() : null } });
    return res.json({ task: updated });
  } catch (error) { return next(error); }
});
app.delete('/api/planner/tasks/:taskId', async (req, res, next) => {
  try {
    const task = await prisma.studyPlanTask.findFirst({ where: { id: req.params.taskId, plan: { is: { userId: req.user!.id } } }, select: { id: true } });
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    await prisma.studyPlanTask.delete({ where: { id: task.id } }); return res.status(204).end();
  } catch (error) { return next(error); }
});

app.get('/api/resources', async (req, res, next) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100).toLocaleLowerCase() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim().slice(0, 60) : '';
  try {
    const resources = await prisma.resource.findMany({ where: { active: true, ...(category ? { category } : {}) }, orderBy: [{ category: 'asc' }, { createdAt: 'desc' }], include: { bookmarks: { where: { userId: req.user!.id }, select: { id: true } } } });
    const filtered = query ? resources.filter((resource) => `${JSON.stringify(resource.title)} ${JSON.stringify(resource.description)} ${resource.category} ${resource.tags.join(' ')}`.toLocaleLowerCase().includes(query)) : resources;
    return res.json({ resources: filtered.map(({ bookmarks, ...resource }) => ({ ...resource, bookmarked: bookmarks.length > 0 })) });
  } catch (error) { return next(error); }
});
app.post('/api/resources/:resourceId/bookmark', async (req, res, next) => {
  try {
    const resource = await prisma.resource.findFirst({ where: { id: req.params.resourceId, active: true }, select: { id: true } });
    if (!resource) return res.status(404).json({ error: 'Resource not found.' });
    const bookmark = await prisma.resourceBookmark.upsert({ where: { userId_resourceId: { userId: req.user!.id, resourceId: resource.id } }, create: { userId: req.user!.id, resourceId: resource.id }, update: {} });
    return res.status(201).json({ bookmark: { id: bookmark.id, resourceId: bookmark.resourceId } });
  } catch (error) { return next(error); }
});
app.delete('/api/resources/:resourceId/bookmark', async (req, res, next) => {
  try {
    await prisma.resourceBookmark.deleteMany({ where: { userId: req.user!.id, resourceId: req.params.resourceId } });
    return res.status(204).end();
  } catch (error) { return next(error); }
});

const communityPostSchema = z.object({ body: z.string().trim().min(10).max(3000) }).strict();
const communityCommentSchema = z.object({ body: z.string().trim().min(2).max(1000) }).strict();
const communityReportSchema = z.object({ postId: z.string().min(1).max(80).optional(), commentId: z.string().min(1).max(80).optional(), reason: z.string().trim().min(5).max(500) }).strict().refine((value) => Boolean(value.postId) !== Boolean(value.commentId));
app.get('/api/community/posts', async (req, res, next) => {
  try {
    const posts = await prisma.communityPost.findMany({ where: { hiddenAt: null }, orderBy: { createdAt: 'desc' }, take: 50, include: { author: { select: { displayName: true } }, comments: { where: { hiddenAt: null }, orderBy: { createdAt: 'asc' }, take: 30, include: { author: { select: { displayName: true } } } }, likes: { where: { userId: req.user!.id }, select: { id: true } }, _count: { select: { likes: true } } } });
    return res.json({ posts: posts.map(({ likes, _count, ...post }) => ({ ...post, likeCount: _count.likes, liked: likes.length > 0 })) });
  } catch (error) { return next(error); }
});
app.post('/api/community/posts', async (req, res, next) => {
  const parsed = communityPostSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Post must contain 10 to 3000 characters.' });
  try { const post = await prisma.communityPost.create({ data: { authorId: req.user!.id, body: parsed.data.body }, include: { author: { select: { displayName: true } } } }); return res.status(201).json({ post: { ...post, comments: [], likeCount: 0, liked: false } }); }
  catch (error) { return next(error); }
});
app.delete('/api/community/posts/:postId', async (req, res, next) => {
  try { const result = await prisma.communityPost.deleteMany({ where: { id: req.params.postId, authorId: req.user!.id } }); return result.count ? res.status(204).end() : res.status(404).json({ error: 'Post not found.' }); }
  catch (error) { return next(error); }
});
app.post('/api/community/posts/:postId/comments', async (req, res, next) => {
  const parsed = communityCommentSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Comment must contain 2 to 1000 characters.' });
  try {
    const post = await prisma.communityPost.findFirst({ where: { id: req.params.postId, hiddenAt: null }, select: { id: true } }); if (!post) return res.status(404).json({ error: 'Post not found.' });
    const comment = await prisma.communityComment.create({ data: { postId: post.id, authorId: req.user!.id, body: parsed.data.body }, include: { author: { select: { displayName: true } } } });
    return res.status(201).json({ comment });
  } catch (error) { return next(error); }
});
app.post('/api/community/posts/:postId/like', async (req, res, next) => {
  try { const post = await prisma.communityPost.findFirst({ where: { id: req.params.postId, hiddenAt: null }, select: { id: true } }); if (!post) return res.status(404).json({ error: 'Post not found.' }); const like = await prisma.communityLike.upsert({ where: { userId_postId: { userId: req.user!.id, postId: post.id } }, create: { userId: req.user!.id, postId: post.id }, update: {} }); return res.status(201).json({ liked: true, id: like.id }); }
  catch (error) { return next(error); }
});
app.delete('/api/community/posts/:postId/like', async (req, res, next) => { try { await prisma.communityLike.deleteMany({ where: { userId: req.user!.id, postId: req.params.postId } }); return res.status(204).end(); } catch (error) { return next(error); } });
app.post('/api/community/reports', async (req, res, next) => {
  const parsed = communityReportSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Select one post or comment and provide a report reason.' });
  try {
    const { postId, commentId, reason } = parsed.data;
    const target = postId ? await prisma.communityPost.findFirst({ where: { id: postId, hiddenAt: null }, select: { id: true } }) : await prisma.communityComment.findFirst({ where: { id: commentId, hiddenAt: null, post: { is: { hiddenAt: null } } }, select: { id: true } });
    if (!target) return res.status(404).json({ error: 'Report target not found.' });
    const duplicate = await prisma.contentReport.findFirst({ where: { reporterId: req.user!.id, status: 'OPEN', ...(postId ? { postId } : { commentId }) }, select: { id: true } });
    if (duplicate) return res.status(409).json({ error: 'You have already reported this content.' });
    const report = await prisma.contentReport.create({ data: { reporterId: req.user!.id, postId: postId ? target.id : null, commentId: commentId ? target.id : null, reason } });
    return res.status(201).json({ report: { id: report.id, status: report.status } });
  } catch (error) { return next(error); }
});
app.get('/api/admin/community/reports', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
  try { const reports = await prisma.contentReport.findMany({ where: { status: 'OPEN' }, orderBy: { createdAt: 'asc' }, take: 100, include: { reporter: { select: { displayName: true } }, post: { select: { id: true, body: true } }, comment: { select: { id: true, body: true } } } }); return res.json({ reports }); }
  catch (error) { return next(error); }
});
app.patch('/api/admin/community/reports/:reportId', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
  const parsed = z.object({ action: z.enum(['HIDE', 'DISMISS']), resolution: z.string().trim().min(5).max(500) }).strict().safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Invalid moderation action.' });
  try {
    const report = await prisma.contentReport.findUnique({ where: { id: req.params.reportId }, select: { id: true, postId: true, commentId: true, status: true } }); if (!report || report.status !== 'OPEN') return res.status(404).json({ error: 'Open report not found.' });
    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.action === 'HIDE') {
        if (report.postId) await tx.communityPost.update({ where: { id: report.postId }, data: { hiddenAt: new Date() } });
        if (report.commentId) await tx.communityComment.update({ where: { id: report.commentId }, data: { hiddenAt: new Date() } });
      }
      return tx.contentReport.update({ where: { id: report.id }, data: { status: parsed.data.action === 'HIDE' ? 'RESOLVED' : 'DISMISSED', resolution: parsed.data.resolution, moderatorId: req.user!.id, resolvedAt: new Date() } });
    });
    return res.json({ report: updated });
  } catch (error) { return next(error); }
});

app.get('/api/help/articles', async (req, res, next) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100).toLocaleLowerCase() : '';
  try {
    const articles = await prisma.helpArticle.findMany({ where: { active: true }, orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }] });
    const filtered = q ? articles.filter((article) => `${JSON.stringify(article.title)} ${JSON.stringify(article.body)} ${article.category}`.toLocaleLowerCase().includes(q)) : articles;
    return res.json({ articles: filtered });
  } catch (error) { return next(error); }
});
app.get('/api/help/requests', async (req, res, next) => {
  try { const requests = await prisma.supportRequest.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, subject: true, body: true, status: true, reply: true, createdAt: true, updatedAt: true, resolvedAt: true } }); return res.json({ requests }); }
  catch (error) { return next(error); }
});
app.post('/api/help/requests', async (req, res, next) => {
  const parsed = z.object({ subject: z.string().trim().min(5).max(120), body: z.string().trim().min(10).max(2000) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a subject and a message between 10 and 2000 characters.' });
  try { const request = await prisma.supportRequest.create({ data: { ...parsed.data, userId: req.user!.id }, select: { id: true, subject: true, status: true, createdAt: true } }); return res.status(201).json({ request }); }
  catch (error) { return next(error); }
});
app.get('/api/admin/help/requests', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
  try { const requests = await prisma.supportRequest.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'asc' }], take: 100, include: { user: { select: { displayName: true } } } }); return res.json({ requests }); }
  catch (error) { return next(error); }
});
app.patch('/api/admin/help/requests/:requestId', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
  const parsed = z.object({ status: z.enum(['IN_PROGRESS', 'RESOLVED']), reply: z.string().trim().min(5).max(2000) }).strict().safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Invalid support reply.' });
  try { const request = await prisma.supportRequest.update({ where: { id: req.params.requestId }, data: { status: parsed.data.status, reply: parsed.data.reply, resolvedAt: parsed.data.status === 'RESOLVED' ? new Date() : null } }); return res.json({ request }); }
  catch (error) { return next(error); }
});

const planNameSchema = z.object({ uz: z.string().trim().min(2).max(100), en: z.string().trim().min(2).max(100), ru: z.string().trim().min(2).max(100) }).strict();
const planDescriptionSchema = z.object({ uz: z.string().trim().min(2).max(500), en: z.string().trim().min(2).max(500), ru: z.string().trim().min(2).max(500) }).strict();
const planFeaturesSchema = z.object({ uz: z.array(z.string().trim().min(1).max(120)).max(20), en: z.array(z.string().trim().min(1).max(120)).max(20), ru: z.array(z.string().trim().min(1).max(120)).max(20) }).strict();
const planAdminSchema = z.object({ slug: z.string().regex(/^[a-z0-9-]{2,60}$/), name: planNameSchema, description: planDescriptionSchema, priceCents: z.number().int().min(0).max(50000000), currency: z.string().regex(/^[A-Z]{3}$/), features: planFeaturesSchema, limits: z.record(z.string().min(1).max(60), z.union([z.string().max(100), z.number().int().nonnegative(), z.boolean()])).refine((value) => Object.keys(value).length <= 30), active: z.boolean(), sortOrder: z.number().int().min(0).max(1000) }).strict();
app.get('/api/pricing/plans', async (_req, res, next) => {
  try { const plans = await prisma.pricingPlan.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { priceCents: 'asc' }] }); return res.json({ plans }); }
  catch (error) { return next(error); }
});
app.post('/api/admin/pricing/plans', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
  const parsed = planAdminSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Invalid pricing plan.', details: parsed.error.flatten() });
  try { const plan = await prisma.pricingPlan.create({ data: parsed.data }); return res.status(201).json({ plan }); }
  catch (error) { return next(error); }
});
app.patch('/api/admin/pricing/plans/:planId', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
  const parsed = planAdminSchema.omit({ slug: true }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Invalid pricing plan.', details: parsed.error.flatten() });
  try { const plan = await prisma.pricingPlan.update({ where: { id: req.params.planId }, data: parsed.data }); return res.json({ plan }); }
  catch (error) { return next(error); }
});
app.get('/api/subscription', async (req, res, next) => {
  try {
    const [subscription, history, payments] = await Promise.all([
      prisma.subscription.findFirst({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, include: { plan: true } }),
      prisma.subscription.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 20, include: { plan: { select: { slug: true, name: true, priceCents: true, currency: true } } } }),
      prisma.payment.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, amountCents: true, currency: true, status: true, paidAt: true, createdAt: true, plan: { select: { name: true } } } })
    ]);
    return res.json({ subscription, history, payments });
  } catch (error) { return next(error); }
});
app.post('/api/subscription/activate', async (req, res, next) => {
  const parsed = z.object({ planSlug: z.string().min(2).max(60) }).strict().safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: 'Choose a valid plan.' });
  try {
    const plan = await prisma.pricingPlan.findFirst({ where: { slug: parsed.data.planSlug, active: true } }); if (!plan) return res.status(404).json({ error: 'Plan not found.' });
    if (plan.priceCents !== 0) return res.status(503).json({ error: 'Paid checkout is unavailable until a verified payment provider is configured.' });
    const active = await prisma.subscription.findFirst({ where: { userId: req.user!.id, planId: plan.id, status: 'ACTIVE' }, include: { plan: true } });
    if (active) return res.json({ subscription: active });
    const subscription = await prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({ where: { userId: req.user!.id, status: 'ACTIVE' }, data: { status: 'CANCELED', cancelledAt: new Date() } });
      return tx.subscription.create({ data: { userId: req.user!.id, planId: plan.id }, include: { plan: true } });
    });
    return res.status(201).json({ subscription });
  } catch (error) { return next(error); }
});
app.post('/api/subscription/cancel', async (req, res, next) => {
  try {
    const subscription = await prisma.subscription.findFirst({ where: { userId: req.user!.id, status: 'ACTIVE' }, include: { plan: true } });
    if (!subscription) return res.status(404).json({ error: 'No active subscription.' });
    if (subscription.plan.priceCents > 0) return res.status(503).json({ error: 'Paid subscription cancellation requires the configured payment provider.' });
    const canceled = await prisma.subscription.update({ where: { id: subscription.id }, data: { status: 'CANCELED', cancelledAt: new Date() } });
    return res.json({ subscription: canceled });
  } catch (error) { return next(error); }
});

app.get('/api/learning/courses', async (req, res, next) => {
  const domain = req.query.domain ? learningDomainSchema.safeParse(req.query.domain) : null;
  if (domain && !domain.success) return res.status(400).json({ error: 'Invalid learning domain.' });
  try {
    const courses = await prisma.learningCourse.findMany({
      where: { active: true, ...(domain?.success ? { domain: domain.data } : {}), ...(typeof req.query.language === 'string' ? { targetLanguage: req.query.language.slice(0, 40) } : {}), ...(typeof req.query.level === 'string' ? { level: req.query.level.slice(0, 30) } : {}) },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      include: { lessons: { orderBy: { sortOrder: 'asc' }, select: { id: true, slug: true, sortOrder: true, title: true, xpReward: true, progress: { where: { userId: req.user!.id }, select: { completedAt: true, score: true, total: true } } } } }
    });
    return res.json({ courses: courses.map(({ lessons, ...course }) => ({ ...course, lessonCount: lessons.length, completedCount: lessons.filter((lesson) => lesson.progress.length > 0).length, lessons: lessons.map(({ progress, ...lesson }) => ({ ...lesson, completed: progress.length > 0, score: progress[0]?.score ?? null, total: progress[0]?.total ?? null })) })) });
  } catch (error) { return next(error); }
});

app.get('/api/learning/courses/:slug', async (req, res, next) => {
  try {
    const course = await prisma.learningCourse.findFirst({ where: { slug: req.params.slug, active: true }, include: {
      lessons: { orderBy: { sortOrder: 'asc' }, include: {
        questions: { orderBy: { sortOrder: 'asc' }, select: { id: true, prompt: true, options: true, sortOrder: true } },
        progress: { where: { userId: req.user!.id }, select: { completedAt: true, score: true, total: true } }
      } }
    } });
    if (!course) return res.status(404).json({ error: 'Course not found.' });
    return res.json({ course: { ...course, lessons: course.lessons.map(({ progress, ...lesson }) => ({ ...lesson, completed: progress.length > 0, score: progress[0]?.score ?? null, total: progress[0]?.total ?? null })) } });
  } catch (error) { return next(error); }
});

app.get('/api/learning/progress', async (req, res, next) => {
  try {
    const progress = await prisma.lessonProgress.findMany({ where: { userId: req.user!.id }, orderBy: { completedAt: 'desc' }, take: 100, include: { lesson: { include: { course: { select: { slug: true, title: true, domain: true } } } } } });
    return res.json({ progress: progress.map(({ lesson, ...item }) => ({ ...item, lesson: { id: lesson.id, slug: lesson.slug, title: lesson.title, course: lesson.course } })) });
  } catch (error) { return next(error); }
});

app.post('/api/learning/lessons/:lessonId/complete', async (req, res, next) => {
  const parsed = z.object({ answers: z.array(z.object({ questionId: z.string().min(1).max(80), selectedIndex: z.number().int().min(0).max(20) }).strict()).max(30), timeSpentMinutes: z.number().int().min(0).max(240).default(0) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Submit valid lesson answers.' });
  try {
    const lesson = await prisma.learningLesson.findUnique({ where: { id: req.params.lessonId }, include: { questions: { orderBy: { sortOrder: 'asc' } } } });
    if (!lesson) return res.status(404).json({ error: 'Lesson not found.' });
    const submitted = new Map(parsed.data.answers.map((answer) => [answer.questionId, answer.selectedIndex]));
    if (submitted.size !== parsed.data.answers.length || lesson.questions.some((item) => !submitted.has(item.id) || submitted.get(item.id)! >= (item.options as unknown[]).length) || submitted.size !== lesson.questions.length) return res.status(400).json({ error: 'Answer every lesson check before completing.' });
    const score = lesson.questions.reduce((sum, item) => sum + (submitted.get(item.id) === item.correctIndex ? 1 : 0), 0);
    const previous = await prisma.lessonProgress.findUnique({ where: { userId_lessonId: { userId: req.user!.id, lessonId: lesson.id } } });
    const progress = previous ?? await prisma.lessonProgress.create({ data: { userId: req.user!.id, lessonId: lesson.id, score, total: lesson.questions.length, timeSpentMinutes: parsed.data.timeSpentMinutes } });
    const explanations = lesson.questions.map((item) => ({ questionId: item.id, correctIndex: item.correctIndex, selectedIndex: submitted.get(item.id), correct: submitted.get(item.id) === item.correctIndex, explanation: item.explanation }));
    return res.json({ progress, result: { score, total: lesson.questions.length, explanations }, xpAwarded: previous ? 0 : lesson.xpReward });
  } catch (error) { return next(error); }
});

app.get('/api/quizzes/topics', async (req, res, next) => {
  const domain = req.query.domain ? z.enum(['SUBJECT', 'GAME']).safeParse(req.query.domain) : null;
  if (domain && !domain.success) return res.status(400).json({ error: 'Invalid quiz domain.' });
  try {
    const topics = await prisma.quizTopic.findMany({ where: { active: true, OR: [{ ownerId: null }, { ownerId: req.user!.id }], ...(domain?.success ? { domain: domain.data } : {}) }, orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }], include: { _count: { select: { questions: { where: { active: true } } } } } });
    return res.json({ topics: topics.map(({ _count, ...topic }) => ({ ...topic, questionCount: _count.questions })) });
  } catch (error) { return next(error); }
});

app.post('/api/quizzes/topic-search', async (req, res, next) => {
  const parsed = z.object({ topic: z.string().trim().min(2).max(100) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a learning topic between 2 and 100 characters.' });
  try {
    const queryTerms = parsed.data.topic.normalize('NFKD').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const topics = await prisma.quizTopic.findMany({ where: { domain: 'SUBJECT', active: true, OR: [{ ownerId: null }, { ownerId: req.user!.id }] }, orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }], include: { questions: { where: { active: true }, select: { id: true }, orderBy: { sortOrder: 'asc' } } } });
    const matches = topics.map((topic) => {
      const title = topic.title as Record<string, unknown>;
      const labels = [topic.subject, topic.slug.replace(/-/g, ' '), ...Object.values(title).filter((value): value is string => typeof value === 'string')];
      const corpus = labels.join(' ').normalize('NFKD').toLocaleLowerCase();
      const matched = queryTerms.filter((term) => corpus.includes(term));
      return { topic, score: queryTerms.length ? matched.length / queryTerms.length : 0 };
    }).filter(({ score, topic }) => topic.questions.length > 0 && score >= 0.5)
      .sort((a, b) => b.score - a.score || a.topic.sortOrder - b.topic.sortOrder)
      .slice(0, 10)
      .map(({ topic, score }) => ({ id: topic.id, slug: topic.slug, subject: topic.subject, title: topic.title, questionCount: topic.questions.length, matchPercent: Math.round(score * 100), source: topic.ownerId ? 'your_question_bank' as const : 'platform_question_bank' as const }));
    return res.json({ query: parsed.data.topic, matches, source: 'question_bank' as const, aiAvailable: false });
  } catch (error) { return next(error); }
});

const customMockQuestionSchema = z.object({ prompt: z.string().trim().min(5).max(500), options: z.tuple([z.string().trim().min(1).max(200), z.string().trim().min(1).max(200), z.string().trim().min(1).max(200), z.string().trim().min(1).max(200)]), correctIndex: z.number().int().min(0).max(3), explanation: z.string().trim().min(1).max(1000) }).strict();
app.post('/api/quizzes/custom', async (req, res, next) => {
  const parsed = z.object({ topic: z.string().trim().min(2).max(100), language: z.enum(['uz', 'en', 'ru']), durationSeconds: z.number().int().min(60).max(3600).default(600), questions: z.array(customMockQuestionSchema).length(10) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Create exactly 10 questions, each with four choices, one correct answer, and an explanation.' });
  try {
    const title = { uz: parsed.data.topic, en: parsed.data.topic, ru: parsed.data.topic };
    const topic = await prisma.quizTopic.create({ data: { slug: `learner-${randomBytes(12).toString('hex')}`, domain: 'SUBJECT', subject: parsed.data.topic, title, ownerId: req.user!.id, durationSeconds: parsed.data.durationSeconds, questions: { create: parsed.data.questions.map((question, index) => ({ slug: `question-${index + 1}`, sortOrder: index, prompt: { uz: question.prompt, en: question.prompt, ru: question.prompt }, options: question.options.map((text) => ({ uz: text, en: text, ru: text })), correctIndex: question.correctIndex, explanation: { uz: question.explanation, en: question.explanation, ru: question.explanation } })) } }, select: { slug: true, title: true, subject: true, durationSeconds: true, _count: { select: { questions: true } } } });
    return res.status(201).json({ topic: { ...topic, questionCount: topic._count.questions, source: 'learner_authored' as const } });
  } catch (error) { return next(error); }
});

const startQuizAttempt = async (req: Request, res: Response, next: NextFunction, domain: 'SUBJECT' | 'GAME') => {
  try {
    const topic = await prisma.quizTopic.findFirst({ where: { slug: String(req.params.slug), active: true, domain, OR: [{ ownerId: null }, { ownerId: req.user!.id }] }, include: { questions: { where: { active: true }, orderBy: { sortOrder: 'asc' } } } });
    if (!topic) return res.status(404).json({ error: 'Quiz topic not found.' });
    if (!topic.questions.length) return res.status(409).json({ error: 'This topic has no published questions yet.' });
    const ordered = shuffled(topic.questions);
    const startedAt = new Date();
    const expiresAt = topic.durationSeconds ? new Date(startedAt.getTime() + topic.durationSeconds * 1000) : null;
    const attempt = await prisma.quizAttempt.create({ data: { userId: req.user!.id, topicId: topic.id, questionOrder: ordered.map((item) => item.id), expiresAt } });
    return res.status(201).json({ attemptId: attempt.id, startedAt, expiresAt, topic: { slug: topic.slug, title: topic.title }, questions: ordered.map(({ id, prompt, options }) => ({ id, prompt, options })) });
  } catch (error) { return next(error); }
};

app.post('/api/quizzes/:slug/start', (req, res, next) => startQuizAttempt(req, res, next, 'SUBJECT'));
app.post('/api/games/:slug/start', (req, res, next) => startQuizAttempt(req, res, next, 'GAME'));

const submitQuizAttempt = async (req: Request, res: Response, next: NextFunction, domain: 'SUBJECT' | 'GAME') => {
  const parsed = z.object({ answers: answerMapSchema }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Submit valid quiz answers.' });
  try {
    const attempt = await prisma.quizAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: req.user!.id, topic: { domain } }, include: { topic: true } });
    if (!attempt) return res.status(404).json({ error: 'Quiz attempt not found.' });
    if (attempt.submittedAt) return res.status(409).json({ error: 'This quiz has already been submitted.' });
    const questionIds = attempt.questionOrder as string[];
    const answers = parsed.data.answers;
    if (Object.keys(answers).some((id) => !questionIds.includes(id))) return res.status(400).json({ error: 'Answer contains a question outside this attempt.' });
    const questions = await prisma.quizQuestion.findMany({ where: { topicId: attempt.topicId, id: { in: questionIds }, active: true } });
    if (questions.length !== questionIds.length) return res.status(409).json({ error: 'The question set has changed; please start a new attempt.' });
    if (attempt.expiresAt && Date.now() > attempt.expiresAt.getTime()) {
      await prisma.quizAttempt.update({ where: { id: attempt.id }, data: { answers, score: 0, total: questionIds.length, submittedAt: new Date() } });
      return res.status(410).json({ error: 'The time limit has expired. This attempt was saved with no score.' });
    }
    const byId = new Map(questions.map((question) => [question.id, question]));
    const orderedQuestions = questionIds.map((id) => byId.get(id)!);
    const score = orderedQuestions.reduce((sum, question) => sum + (answers[question.id] === question.correctIndex ? 1 : 0), 0);
    const submittedAt = new Date();
    const saved = await prisma.$transaction(async (tx) => {
      const updated = await tx.quizAttempt.update({ where: { id: attempt.id }, data: { answers, score, total: orderedQuestions.length, submittedAt } });
      let game: { xpEarned: number; level: number } | null = null;
      if (domain === 'GAME') {
        const previousXp = await tx.gameScore.aggregate({ where: { userId: req.user!.id }, _sum: { xpEarned: true } });
        const xpEarned = score * 5;
        const level = Math.floor(((previousXp._sum.xpEarned ?? 0) + xpEarned) / 50) + 1;
        await tx.gameScore.create({ data: { userId: req.user!.id, attemptId: attempt.id, gameType: attempt.topic.slug, score, level, xpEarned } });
        game = { xpEarned, level };
      }
      return { updated, game };
    });
    return res.json({ result: { score, total: orderedQuestions.length, percentage: Math.round(score / orderedQuestions.length * 100), explanations: orderedQuestions.map((question) => ({ questionId: question.id, correctIndex: question.correctIndex, selectedIndex: answers[question.id] ?? null, correct: answers[question.id] === question.correctIndex, explanation: question.explanation })) }, game: saved.game });
  } catch (error) { return next(error); }
};

app.post('/api/quizzes/attempts/:attemptId/submit', (req, res, next) => submitQuizAttempt(req, res, next, 'SUBJECT'));
app.post('/api/games/attempts/:attemptId/submit', (req, res, next) => submitQuizAttempt(req, res, next, 'GAME'));

app.get('/api/quizzes/history', async (req, res, next) => {
  try {
    const attempts = await prisma.quizAttempt.findMany({ where: { userId: req.user!.id, submittedAt: { not: null }, topic: { domain: 'SUBJECT' } }, orderBy: { submittedAt: 'desc' }, take: 100, include: { topic: { select: { slug: true, title: true, subject: true } } } });
    const summaries = new Map<string, { topic: typeof attempts[number]['topic']; scores: number[]; totals: number[] }>();
    for (const attempt of attempts) {
      const item = summaries.get(attempt.topicId) ?? { topic: attempt.topic, scores: [], totals: [] };
      item.scores.push(attempt.score ?? 0); item.totals.push(attempt.total ?? 0); summaries.set(attempt.topicId, item);
    }
    const weakTopics = [...summaries.values()].map((item) => ({ ...item.topic, averagePercent: item.totals.reduce((sum, total, index) => sum + (total ? item.scores[index] / total * 100 : 0), 0) / item.totals.length })).filter((topic) => topic.averagePercent < 70).sort((a, b) => a.averagePercent - b.averagePercent);
    return res.json({ attempts, weakTopics });
  } catch (error) { return next(error); }
});

type LiveQuestion = { prompt: string; options: [string, string, string, string]; correctIndex: number; explanation: string };
const liveQuestionSchema = z.object({
  prompt: z.string().trim().min(5).max(500),
  options: z.tuple([z.string().trim().min(1).max(160), z.string().trim().min(1).max(160), z.string().trim().min(1).max(160), z.string().trim().min(1).max(160)]),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().trim().min(1).max(800)
}).strict();
const liveRoomLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many live quiz requests. Please wait and try again.' } });

async function advanceLiveQuiz(roomId: string) {
  for (let step = 0; step < 12; step += 1) {
    const room = await prisma.liveQuizRoom.findUnique({ where: { id: roomId } });
    if (!room || room.status === 'COMPLETED') return room;
    const now = new Date();
    if (room.expiresAt <= now) {
      await prisma.liveQuizRoom.updateMany({ where: { id: room.id, status: { not: 'COMPLETED' }, expiresAt: { lte: now } }, data: { status: 'COMPLETED', endsAt: null, revealEndsAt: null } });
      continue;
    }
    if (room.status === 'QUESTION' && room.endsAt && room.endsAt <= now) {
      const revealEndsAt = new Date(room.endsAt.getTime() + 2500);
      const updated = await prisma.liveQuizRoom.updateMany({ where: { id: room.id, status: 'QUESTION', currentQuestionIndex: room.currentQuestionIndex, endsAt: { lte: now } }, data: { status: 'REVEAL', revealEndsAt } });
      if (updated.count) continue;
      continue;
    }
    if (room.status === 'REVEAL' && room.revealEndsAt && room.revealEndsAt <= now) {
      if (room.currentQuestionIndex >= 9) {
        await prisma.liveQuizRoom.updateMany({ where: { id: room.id, status: 'REVEAL', currentQuestionIndex: room.currentQuestionIndex, revealEndsAt: { lte: now } }, data: { status: 'COMPLETED', endsAt: null, revealEndsAt: null } });
        continue;
      }
      const questionStartedAt = room.revealEndsAt;
      const endsAt = new Date(questionStartedAt.getTime() + room.timeLimitSeconds * 1000);
      await prisma.liveQuizRoom.updateMany({ where: { id: room.id, status: 'REVEAL', currentQuestionIndex: room.currentQuestionIndex, revealEndsAt: { lte: now } }, data: { status: 'QUESTION', currentQuestionIndex: room.currentQuestionIndex + 1, questionStartedAt, endsAt, revealEndsAt: null } });
      continue;
    }
    return room;
  }
  return prisma.liveQuizRoom.findUnique({ where: { id: roomId } });
}

async function liveQuizSnapshot(pin: string, actor: { userId?: string; token?: string }) {
  let room = await prisma.liveQuizRoom.findUnique({ where: { pin } });
  if (!room) return { error: 'Game PIN not found.' } as const;
  room = await advanceLiveQuiz(room.id) ?? room;
  const host = actor.userId === room.hostId;
  const player = actor.token ? await prisma.liveQuizPlayer.findUnique({ where: { tokenHash: hash(actor.token) } }) : null;
  if (!host && (!player || player.roomId !== room.id)) return { error: 'Room access denied.' } as const;
  const questions = room.questions as unknown as LiveQuestion[];
  const players = await prisma.liveQuizPlayer.findMany({ where: { roomId: room.id }, orderBy: [{ score: 'desc' }, { correctCount: 'desc' }, { joinedAt: 'asc' }, { id: 'asc' }], select: { id: true, nickname: true, score: true, correctCount: true, joinedAt: true } });
  const answerCount = room.currentQuestionIndex >= 0 ? await prisma.liveQuizAnswer.count({ where: { roomId: room.id, questionIndex: room.currentQuestionIndex } }) : 0;
  const current = questions[room.currentQuestionIndex];
  const reveal = room.status === 'REVEAL' || room.status === 'COMPLETED';
  const myAnswer = player && room.currentQuestionIndex >= 0 ? await prisma.liveQuizAnswer.findUnique({ where: { playerId_questionIndex: { playerId: player.id, questionIndex: room.currentQuestionIndex } }, select: { optionIndex: true, correct: true, points: true } }) : null;
  return {
    room: { id: room.id, pin: room.pin, title: room.title, topic: room.topic, status: room.status, questionIndex: room.currentQuestionIndex, questionCount: questions.length, timeLimitSeconds: room.timeLimitSeconds, endsAt: room.endsAt, playerCount: players.length, answerCount },
    role: host ? 'host' as const : 'player' as const,
    selfPlayerId: player?.id,
    players,
    question: current && room.currentQuestionIndex >= 0 ? { prompt: current.prompt, options: current.options, ...(host || reveal ? { correctIndex: current.correctIndex, explanation: current.explanation } : {}) } : null,
    leaderboard: room.status === 'REVEAL' || room.status === 'COMPLETED' ? players : [],
    myAnswer: myAnswer ? { optionIndex: myAnswer.optionIndex, ...(reveal ? { correct: myAnswer.correct, points: myAnswer.points } : {}) } : null
  };
}

app.post('/api/live-quiz/rooms', liveRoomLimiter, async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
  const parsed = z.object({ title: z.string().trim().min(3).max(80), topic: z.string().trim().min(2).max(100), timeLimitSeconds: z.number().int().min(5).max(90), questions: z.array(liveQuestionSchema).length(10) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a title, topic, 5–90 second timer, and exactly 10 valid four-choice questions.' });
  try {
    const now = new Date();
    let room;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const pin = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
      try {
        room = await prisma.liveQuizRoom.create({ data: { pin, hostId: req.user.id, ...parsed.data, expiresAt: new Date(now.getTime() + 3 * 60 * 60 * 1000) } });
        break;
      } catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'P2002')) throw error;
      }
    }
    if (!room) return res.status(503).json({ error: 'Could not allocate a game PIN. Please try again.' });
    return res.status(201).json({ room: { id: room.id, pin: room.pin, title: room.title, topic: room.topic, status: room.status, questionCount: 10 } });
  } catch (error) { return next(error); }
});

app.post('/api/live-quiz/rooms/:pin/join', liveRoomLimiter, async (req, res, next) => {
  const pin = String(req.params.pin).trim().toUpperCase();
  const parsed = z.object({ nickname: z.string().trim().min(2).max(24).regex(/^[\p{L}\p{N} _.-]+$/u) }).strict().safeParse(req.body);
  if (!parsed.success || !/^[A-Z0-9]{8}$/.test(pin)) return res.status(400).json({ error: 'Enter an 8-character PIN and a nickname with 2–24 letters or numbers.' });
  try {
    const room = await prisma.liveQuizRoom.findUnique({ where: { pin } });
    if (!room || room.expiresAt <= new Date()) return res.status(404).json({ error: 'Game PIN not found or expired.' });
    if (room.status !== 'LOBBY') return res.status(409).json({ error: 'This game has already started.' });
    const token = randomBytes(32).toString('base64url');
    const player = await prisma.liveQuizPlayer.create({ data: { roomId: room.id, userId: req.user?.id, nickname: parsed.data.nickname, nicknameKey: parsed.data.nickname.toLocaleLowerCase(), tokenHash: hash(token) } }).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return null;
      throw error;
    });
    if (!player) return res.status(409).json({ error: 'That nickname is already in use in this room.' });
    return res.status(201).json({ token, pin, playerId: player.id });
  } catch (error) { return next(error); }
});

app.get('/api/live-quiz/rooms/:pin', liveRoomLimiter, async (req, res, next) => {
  try {
    const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined;
    const snapshot = await liveQuizSnapshot(String(req.params.pin).trim().toUpperCase(), { userId: req.user?.id, token });
    if ('error' in snapshot) return res.status(snapshot.error === 'Game PIN not found.' ? 404 : 403).json({ error: snapshot.error });
    return res.json(snapshot);
  } catch (error) { return next(error); }
});

app.get('/api/live-quiz/rooms/:pin/events', liveRoomLimiter, async (req, res, next) => {
  const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined;
  const pin = String(req.params.pin).trim().toUpperCase();
  const first = await liveQuizSnapshot(pin, { userId: req.user?.id, token }).catch(next);
  if (!first) return;
  if ('error' in first) return res.status(first.error === 'Game PIN not found.' ? 404 : 403).json({ error: first.error });
  res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  let closed = false;
  let polling = false;
  const send = (value: unknown) => { if (!closed) res.write(`data: ${JSON.stringify(value)}\n\n`); };
  const poll = async () => {
    if (closed || polling) return;
    polling = true;
    try {
      const snapshot = await liveQuizSnapshot(pin, { userId: req.user?.id, token });
      if ('error' in snapshot) { send({ error: snapshot.error }); clearInterval(timer); res.end(); closed = true; return; }
      send(snapshot);
      if (snapshot.room.status === 'COMPLETED') { clearInterval(timer); res.end(); closed = true; }
    } catch { if (!closed) { send({ error: 'Live updates are temporarily unavailable.' }); clearInterval(timer); res.end(); closed = true; } }
    finally { polling = false; }
  };
  send(first);
  const timer = setInterval(() => void poll(), 750);
  req.on('close', () => { closed = true; clearInterval(timer); });
});

app.post('/api/live-quiz/rooms/:pin/start', liveRoomLimiter, async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
  try {
    const room = await prisma.liveQuizRoom.findFirst({ where: { pin: String(req.params.pin).trim().toUpperCase(), hostId: req.user.id } });
    if (!room) return res.status(404).json({ error: 'Hosted game not found.' });
    if (room.status !== 'LOBBY' || room.expiresAt <= new Date()) return res.status(409).json({ error: 'This room cannot be started.' });
    const startedAt = new Date();
    const updated = await prisma.liveQuizRoom.updateMany({ where: { id: room.id, status: 'LOBBY' }, data: { status: 'QUESTION', currentQuestionIndex: 0, questionStartedAt: startedAt, endsAt: new Date(startedAt.getTime() + room.timeLimitSeconds * 1000) } });
    if (!updated.count) return res.status(409).json({ error: 'This room has already started.' });
    return res.json(await liveQuizSnapshot(room.pin, { userId: req.user.id }));
  } catch (error) { return next(error); }
});

app.post('/api/live-quiz/rooms/:pin/answer', liveRoomLimiter, async (req, res, next) => {
  const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
  const parsed = z.object({ optionIndex: z.number().int().min(0).max(3) }).strict().safeParse(req.body);
  if (!token || token.length > 100) return res.status(401).json({ error: 'Join this game before answering.' });
  if (!parsed.success) return res.status(400).json({ error: 'Choose one of the four answer options.' });
  try {
    const room = await prisma.liveQuizRoom.findUnique({ where: { pin: String(req.params.pin).trim().toUpperCase() } });
    if (!room) return res.status(404).json({ error: 'Game PIN not found.' });
    const activeRoom = await advanceLiveQuiz(room.id) ?? room;
    const player = await prisma.liveQuizPlayer.findUnique({ where: { tokenHash: hash(token) } });
    if (!player || player.roomId !== activeRoom.id) return res.status(403).json({ error: 'Room access denied.' });
    if (activeRoom.status !== 'QUESTION' || !activeRoom.endsAt || activeRoom.endsAt <= new Date()) return res.status(409).json({ error: 'The answer window has closed.' });
    const questions = activeRoom.questions as unknown as LiveQuestion[];
    const question = questions[activeRoom.currentQuestionIndex];
    if (!question) return res.status(409).json({ error: 'There is no active question.' });
    const correct = question.correctIndex === parsed.data.optionIndex;
    const elapsed = Date.now() - (activeRoom.questionStartedAt?.getTime() ?? Date.now());
    const points = correct ? Math.max(0, Math.min(1000, Math.floor(1000 * (1 - elapsed / (activeRoom.timeLimitSeconds * 1000))))) : 0;
    await prisma.$transaction(async (tx) => {
      await tx.liveQuizAnswer.create({ data: { roomId: activeRoom.id, playerId: player.id, questionIndex: activeRoom.currentQuestionIndex, optionIndex: parsed.data.optionIndex, correct, points } });
      await tx.liveQuizPlayer.update({ where: { id: player.id }, data: { score: { increment: points }, correctCount: { increment: correct ? 1 : 0 }, lastSeenAt: new Date() } });
    });
    return res.json({ accepted: true });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return res.status(409).json({ error: 'You already answered this question.' });
    return next(error);
  }
});

app.post('/api/live-quiz/rooms/:pin/end', liveRoomLimiter, async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
  try {
    const room = await prisma.liveQuizRoom.findFirst({ where: { pin: String(req.params.pin).trim().toUpperCase(), hostId: req.user.id } });
    if (!room) return res.status(404).json({ error: 'Hosted game not found.' });
    if (room.status === 'COMPLETED') return res.json(await liveQuizSnapshot(room.pin, { userId: req.user.id }));
    await prisma.liveQuizRoom.updateMany({ where: { id: room.id, status: { not: 'COMPLETED' } }, data: { status: 'COMPLETED', endsAt: null, revealEndsAt: null } });
    return res.json(await liveQuizSnapshot(room.pin, { userId: req.user.id }));
  } catch (error) { return next(error); }
});

app.get('/api/games/records', async (req, res, next) => {
  try {
    const records = await prisma.gameScore.findMany({ where: { userId: req.user!.id }, orderBy: [{ score: 'desc' }, { createdAt: 'desc' }], include: { attempt: { include: { topic: { select: { slug: true, title: true } } } } } });
    const bests = new Map<string, typeof records[number]>();
    for (const record of records) if (!bests.has(record.gameType)) bests.set(record.gameType, record);
    return res.json({ bests: [...bests.values()], recent: records.slice(0, 20) });
  } catch (error) { return next(error); }
});

app.get('/api/lab/assignments', async (req, res, next) => {
  try {
    const lessons = (await prisma.learningLesson.findMany({ where: { course: { domain: 'LAB', active: true } }, orderBy: [{ course: { sortOrder: 'asc' } }, { sortOrder: 'asc' }], include: { course: { select: { slug: true, title: true } }, progress: { where: { userId: req.user!.id }, select: { completedAt: true } }, submissions: { where: { userId: req.user!.id }, orderBy: { submittedAt: 'desc' }, take: 1, select: { id: true, body: true, status: true, feedback: true, score: true, submittedAt: true } } } })).filter((lesson) => lesson.assignment !== null);
    return res.json({ assignments: lessons.map(({ progress, submissions, ...lesson }) => ({ ...lesson, completed: progress.length > 0, latestSubmission: submissions[0] ?? null })) });
  } catch (error) { return next(error); }
});

app.post('/api/lab/submissions', async (req, res, next) => {
  const parsed = z.object({ lessonId: z.string().min(1).max(80), body: z.string().trim().min(10).max(5000) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Write a submission between 10 and 5,000 characters.' });
  try {
    const lesson = await prisma.learningLesson.findFirst({ where: { id: parsed.data.lessonId, course: { domain: 'LAB', active: true } }, select: { id: true, assignment: true } });
    if (!lesson) return res.status(404).json({ error: 'Practical assignment not found.' });
    if (lesson.assignment === null) return res.status(404).json({ error: 'Practical assignment not found.' });
    const submission = await prisma.labSubmission.create({ data: { userId: req.user!.id, lessonId: lesson.id, body: parsed.data.body } });
    return res.status(201).json({ submission });
  } catch (error) { return next(error); }
});

app.get('/api/lab/history', async (req, res, next) => {
  try {
    const submissions = await prisma.labSubmission.findMany({ where: { userId: req.user!.id }, orderBy: { submittedAt: 'desc' }, take: 100, include: { lesson: { include: { course: { select: { title: true } } } } } });
    return res.json({ submissions: submissions.map(({ lesson, ...submission }) => ({ ...submission, lesson: { id: lesson.id, title: lesson.title, course: lesson.course } })) });
  } catch (error) { return next(error); }
});

app.patch('/api/admin/lab/submissions/:submissionId', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') return res.status(403).json({ error: 'Administrator access required.' });
  const parsed = z.object({ feedback: z.string().trim().min(5).max(2000), score: z.number().int().min(0).max(100), status: z.enum(['REVIEWED', 'COMPLETED']) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide valid evaluation feedback, score, and status.' });
  try {
    const submission = await prisma.labSubmission.update({ where: { id: String(req.params.submissionId) }, data: { ...parsed.data, reviewerId: req.user!.id, reviewedAt: new Date() } });
    return res.json({ submission });
  } catch (error) { return next(error); }
});

app.get('/api/certificates/history', async (req, res, next) => {
  try {
    const certificates = await prisma.certificate.findMany({ where: { userId: req.user!.id }, orderBy: { issuedAt: 'desc' }, take: 100, select: { certificateId: true, fullName: true, topicName: true, score: true, total: true, issuedAt: true, revokedAt: true } });
    return res.json({ certificates });
  } catch (error) { return next(error); }
});

app.get('/api/certificates/:certificateId/pdf', async (req, res, next) => {
  try {
    const certificate = await prisma.certificate.findFirst({ where: { certificateId: req.params.certificateId, userId: req.user!.id, revokedAt: null }, select: { certificateId: true, pdfBytes: true } });
    if (!certificate) return res.status(404).json({ error: 'Certificate not found.' });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${certificate.certificateId}.pdf"`, 'Content-Length': String(certificate.pdfBytes.byteLength), 'X-Content-Type-Options': 'nosniff' });
    return res.send(Buffer.from(certificate.pdfBytes));
  } catch (error) { return next(error); }
});

app.post('/api/certificates/attempts/:attemptId/issue', async (req, res) => {
  try {
    const certificate = await issueCertificateForAttempt(req.params.attemptId, req.user!.id);
    return res.json({ certificateIssued: true, certificateId: certificate.certificateId });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('A passed')) return res.status(409).json({ error: error.message });
    return res.status(503).json({ error: 'Certificate generation is temporarily unavailable. Your passed result remains saved; try issuing again later.' });
  }
});

app.get('/api/certificates/topics', async (_req, res, next) => {
  try {
    const topics = await prisma.certificateTopic.findMany({
      where: { active: true },
      orderBy: { slug: 'asc' },
      include: { _count: { select: { questions: { where: { status: 'PUBLISHED' } } } } }
    });

    return res.json({ topics: topics.map(({ _count, ...topic }) => ({ ...topic, publishedQuestionCount: _count.questions })) });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/certificates/topics', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({
      error: 'Administrator access required.'
    });
  }

  try {
    return res.json({
      topics: await prisma.certificateTopic.findMany({
        orderBy: { slug: 'asc' }
      })
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/admin/certificates/topics', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({
      error: 'Administrator access required.'
    });
  }

  const parsed = z
    .object({
      slug: z.string().regex(/^[a-z0-9-]{2,50}$/),
      name: z.object({
        uz: z.string().trim().min(2).max(100),
        en: z.string().trim().min(2).max(100),
        ru: z.string().trim().min(2).max(100)
      }),
      passingScore: z.number().int().min(1).max(15).default(12),
      durationMinutes: z.number().int().min(5).max(180).default(30),
      retakeDelayMinutes: z.number().int().min(0).max(525600).default(0),
      maxAttempts: z.number().int().min(1).max(100).nullable().default(null),
      active: z.boolean().default(true)
    })
    .strict()
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid topic configuration.'
    });
  }

  try {
    return res.status(201).json({
      topic: await prisma.certificateTopic.create({
        data: parsed.data
      })
    });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/admin/certificates/topics/:topicId', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({
      error: 'Administrator access required.'
    });
  }

  const translated = z.object({
    uz: z.string().trim().min(2).max(100),
    en: z.string().trim().min(2).max(100),
    ru: z.string().trim().min(2).max(100)
  });

  const parsed = z
    .object({
      name: translated.optional(),
      active: z.boolean().optional(),
      passingScore: z.number().int().min(1).max(15).optional(),
      durationMinutes: z.number().int().min(5).max(180).optional(),
      retakeDelayMinutes: z.number().int().min(0).max(525600).optional(),
      maxAttempts: z.number().int().min(1).max(100).nullable().optional()
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0)
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid topic configuration.'
    });
  }

  try {
    return res.json({
      topic: await prisma.certificateTopic.update({
        where: { id: req.params.topicId },
        data: parsed.data
      })
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/admin/certificates/questions', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({
      error: 'Administrator access required.'
    });
  }

  const translated = z.object({
    uz: z.string().trim().min(5).max(2000),
    en: z.string().trim().min(5).max(2000),
    ru: z.string().trim().min(5).max(2000)
  });

  const parsed = z
    .object({
      topicId: z.string().min(1),
      prompt: translated,
      options: z
        .array(
          z
            .object({
              text: translated,
              correct: z.boolean()
            })
            .strict()
        )
        .length(4)
        .refine(
          (options) => options.filter((option) => option.correct).length === 1
        )
    })
    .strict()
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error:
        'Each question needs translated text and exactly four options with one correct answer.'
    });
  }

  try {
    const question = await prisma.certificateQuestion.create({
      data: {
        topicId: parsed.data.topicId,
        prompt: parsed.data.prompt,
        status: 'DRAFT',
        options: {
          create: parsed.data.options
        }
      },
      include: { options: true }
    });

    return res.status(201).json({ question });
  } catch (error) {
    return next(error);
  }
});

app.patch(
  '/api/admin/certificates/questions/:questionId/review',
  async (req, res, next) => {
    if (req.user!.role !== 'ADMIN') {
      return res.status(403).json({
        error: 'Administrator access required.'
      });
    }

    const parsed = z
      .object({
        status: z.enum(['DRAFT', 'REVIEWED', 'PUBLISHED'])
      })
      .strict()
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid question status.'
      });
    }

    try {
      const question = await prisma.certificateQuestion.findUnique({
        where: { id: req.params.questionId },
        include: { options: true }
      });

      if (!question) {
        return res.status(404).json({
          error: 'Question not found.'
        });
      }

      if (
        parsed.data.status === 'PUBLISHED' &&
        (question.status !== 'REVIEWED' ||
          question.options.length !== 4 ||
          question.options.filter((option) => option.correct).length !== 1)
      ) {
        return res.status(400).json({
          error: 'Only a reviewed, valid question can be published.'
        });
      }

      const updated = await prisma.certificateQuestion.update({
        where: { id: question.id },
        data: { status: parsed.data.status }
      });

      return res.json({ question: updated });
    } catch (error) {
      return next(error);
    }
  }
);

app.get('/api/admin/certificates/issued', async (req, res, next) => {
  if (req.user!.role !== 'ADMIN') {
    return res.status(403).json({
      error: 'Administrator access required.'
    });
  }

  try {
    return res.json({
      certificates: await prisma.certificate.findMany({
        select: {
          certificateId: true,
          fullName: true,
          topicName: true,
          score: true,
          total: true,
          issuedAt: true,
          revokedAt: true,
          revocationNote: true
        },
        orderBy: { issuedAt: 'desc' },
        take: 200
      })
    });
  } catch (error) {
    return next(error);
  }
});

app.post(
  '/api/admin/certificates/:certificateId/revoke',
  async (req, res, next) => {
    if (req.user!.role !== 'ADMIN') {
      return res.status(403).json({
        error: 'Administrator access required.'
      });
    }

    const parsed = z
      .object({
        note: z.string().trim().min(5).max(500)
      })
      .strict()
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'A revocation reason is required.'
      });
    }

    try {
      const certificate = await prisma.certificate.update({
        where: { certificateId: req.params.certificateId },
        data: {
          revokedAt: new Date(),
          revocationNote: parsed.data.note
        },
        select: {
          certificateId: true,
          revokedAt: true
        }
      });

      return res.json({ certificate });
    } catch (error) {
      return next(error);
    }
  }
);

app.post('/api/certificates/attempts', async (req, res, next) => {
  const parsed = z
    .object({
      topicId: z.string().min(1),
      firstName: z.string().trim().min(1).max(80),
      lastName: z.string().trim().min(1).max(80),
      patronymic: z.string().trim().min(1).max(80),
      phone: z.string().trim().min(7).max(30)
    })
    .strict()
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: 'Complete your name, phone number, and topic.'
    });
  }

  try {
    const topic = await prisma.certificateTopic.findFirst({
      where: {
        id: parsed.data.topicId,
        active: true
      }
    });

    if (!topic) {
      return res.status(404).json({
        error: 'Topic is unavailable.'
      });
    }

    const questions = await prisma.certificateQuestion.findMany({
      where: {
        topicId: topic.id,
        status: 'PUBLISHED'
      },
      include: {
        options: {
          select: {
            id: true,
            text: true
          }
        }
      }
    });

    const validQuestions = questions.filter(
      (question) => question.options.length === 4
    );

    if (validQuestions.length < 15) {
      return res.status(409).json({
        error:
          'This topic is not accepting attempts until at least 15 reviewed questions are published.'
      });
    }

    const prior = await prisma.certificateAttempt.count({
      where: {
        userId: req.user!.id,
        topicId: topic.id,
        status: 'SUBMITTED'
      }
    });

    if (topic.maxAttempts !== null && prior >= topic.maxAttempts) {
      return res.status(409).json({
        error: 'The attempt limit for this topic has been reached.'
      });
    }

    const latest = await prisma.certificateAttempt.findFirst({
      where: {
        userId: req.user!.id,
        topicId: topic.id,
        status: 'SUBMITTED'
      },
      orderBy: {
        submittedAt: 'desc'
      }
    });

    if (
      latest &&
      Date.now() <
        latest.submittedAt!.getTime() + topic.retakeDelayMinutes * 60000
    ) {
      return res.status(409).json({
        error: 'The retake waiting period has not ended.'
      });
    }

    const selected = shuffled(validQuestions).slice(0, 15);

    const optionOrder = Object.fromEntries(
      selected.map((question) => [
        question.id,
        shuffled(question.options).map((option) => option.id)
      ])
    );

    const normalizedPhone = parsed.data.phone.replace(/[\s().-]/g, '');

    if (!/^\+?[0-9]{7,15}$/.test(normalizedPhone)) {
      return res.status(400).json({
        error: 'Enter a valid international phone number.'
      });
    }

    const attempt = await prisma.certificateAttempt.create({
      data: {
        ...parsed.data,
        phone: normalizedPhone,
        userId: req.user!.id,
        topicId: topic.id,
        questionOrder: selected.map((question) => question.id),
        optionOrder,
        expiresAt: new Date(Date.now() + topic.durationMinutes * 60000)
      }
    });

    return res.status(201).json({
      attempt: {
        id: attempt.id,
        expiresAt: attempt.expiresAt,
        questions: selected.map((question) => ({
          id: question.id,
          prompt: question.prompt,
          options: optionOrder[question.id].map((id) =>
            question.options.find((option) => option.id === id)!
          )
        }))
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.put(
  '/api/certificates/attempts/:attemptId/answers',
  async (req, res, next) => {
    const parsed = z
      .object({
        questionId: z.string().min(1),
        optionId: z.string().min(1)
      })
      .strict()
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid answer.'
      });
    }

    try {
      const attempt = await prisma.certificateAttempt.findFirst({
        where: {
          id: req.params.attemptId,
          userId: req.user!.id
        }
      });

      if (!attempt || attempt.status !== 'IN_PROGRESS') {
        return res.status(404).json({
          error: 'Attempt is unavailable.'
        });
      }

      if (attempt.expiresAt <= new Date()) {
        await prisma.certificateAttempt.updateMany({
          where: {
            id: attempt.id,
            status: 'IN_PROGRESS'
          },
          data: {
            status: 'EXPIRED'
          }
        });

        return res.status(409).json({
          error: 'Attempt has expired.'
        });
      }

      const qOrder = attempt.questionOrder as string[];
      const optOrder = attempt.optionOrder as Record<string, string[]>;

      if (
        !qOrder.includes(parsed.data.questionId) ||
        !optOrder[parsed.data.questionId]?.includes(parsed.data.optionId)
      ) {
        return res.status(400).json({
          error: 'Answer is not part of this attempt.'
        });
      }

      await prisma.certificateAnswer.upsert({
        where: {
          attemptId_questionId: {
            attemptId: attempt.id,
            questionId: parsed.data.questionId
          }
        },
        create: {
          attemptId: attempt.id,
          questionId: parsed.data.questionId,
          optionId: parsed.data.optionId
        },
        update: {
          optionId: parsed.data.optionId
        }
      });

      return res.json({ saved: true });
    } catch (error) {
      return next(error);
    }
  }
);

app.post(
  '/api/certificates/attempts/:attemptId/submit',
  async (req, res, next) => {
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        const attempt = await tx.certificateAttempt.findFirst({
          where: {
            id: req.params.attemptId,
            userId: req.user!.id
          },
          include: {
            topic: true,
            answers: {
              include: {
                option: true
              }
            }
          }
        });

        if (!attempt || attempt.status !== 'IN_PROGRESS') {
          throw Object.assign(
            new Error('Attempt is unavailable or already submitted.'),
            { status: 409 }
          );
        }

        if (attempt.expiresAt <= new Date()) {
          await tx.certificateAttempt.updateMany({
            where: {
              id: attempt.id,
              status: 'IN_PROGRESS'
            },
            data: {
              status: 'EXPIRED'
            }
          });

          throw Object.assign(new Error('Attempt has expired.'), {
            status: 409
          });
        }

        const questionOrder = attempt.questionOrder as string[];
        if (questionOrder.length !== 15 || new Set(questionOrder).size !== 15 || attempt.answers.length !== 15 || questionOrder.some((questionId) => !attempt.answers.some((answer) => answer.questionId === questionId))) {
          throw Object.assign(new Error('Answer all 15 assessment questions before submitting.'), { status: 400 });
        }

        const score = attempt.answers.filter(
          (answer) =>
            answer.option.questionId === answer.questionId &&
            answer.option.correct
        ).length;

        const claimed = await tx.certificateAttempt.updateMany({
          where: {
            id: attempt.id,
            status: 'IN_PROGRESS'
          },
          data: {
            status: 'SUBMITTED',
            score,
            passed: score >= attempt.topic.passingScore,
            submittedAt: new Date()
          }
        });

        if (claimed.count !== 1) {
          throw Object.assign(
            new Error('Attempt has already been submitted.'),
            { status: 409 }
          );
        }

        return {
          score,
          passed: score >= attempt.topic.passingScore,
          threshold: attempt.topic.passingScore
        };
      });

      let certificate: Awaited<ReturnType<typeof issueCertificateForAttempt>> | null = null;
      let certificateMessage: string | undefined;
      if (outcome.passed) {
        try { certificate = await issueCertificateForAttempt(req.params.attemptId, req.user!.id); }
        catch (error) {
          certificateMessage = 'Your passing score is saved. Certificate generation is temporarily unavailable; use the retry option later.';
          console.warn('[DR API] certificate_generation_failed', JSON.stringify({ attemptId: req.params.attemptId, errorName: error instanceof Error ? error.name : 'UnknownError' }));
        }
      }
      return res.json({ result: { ...outcome, attemptId: req.params.attemptId, certificateIssued: Boolean(certificate), certificateId: certificate?.certificateId }, certificateMessage });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'status' in error
      ) {
        return res.status(Number(error.status)).json({
          error: error instanceof Error ? error.message : 'Attempt failed.'
        });
      }

      return next(error);
    }
  }
);

app.get('/api/dashboard', async (req, res, next) => {
  try {
    const activitySince = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const [profile, lessonProgress, gameAggregate, recentQuizzes] = await Promise.all([
      prisma.profile.findUnique({ where: { userId: req.user!.id } }),
      prisma.lessonProgress.findMany({ where: { userId: req.user!.id }, orderBy: { completedAt: 'desc' }, include: { lesson: { select: { xpReward: true, title: true, course: { select: { title: true } } } } } }),
      prisma.gameScore.aggregate({ where: { userId: req.user!.id }, _sum: { xpEarned: true } }),
      prisma.quizAttempt.findMany({ where: { userId: req.user!.id, submittedAt: { not: null, gte: activitySince } }, orderBy: { submittedAt: 'desc' }, take: 200, include: { topic: { select: { title: true, domain: true } } } })
    ]);
    const lessonCount = await prisma.lessonProgress.count({ where: { userId: req.user!.id } });
    const studyMinutes = await prisma.lessonProgress.aggregate({ where: { userId: req.user!.id }, _sum: { timeSpentMinutes: true } });
    const xp = lessonProgress.reduce((sum, item) => sum + item.lesson.xpReward, 0) + (gameAggregate._sum.xpEarned ?? 0);
    const activities = [
      ...lessonProgress.map((item) => ({ type: 'lesson' as const, title: item.lesson.title, courseTitle: item.lesson.course.title, createdAt: item.completedAt })),
      ...recentQuizzes.map((item) => ({ type: item.topic.domain === 'GAME' ? 'game' as const : 'quiz' as const, title: item.topic.title, createdAt: item.submittedAt! }))
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 6);
    const now = new Date(); const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const weekStart = new Date(today); weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
    const weeklyProgress = Array.from({ length: 7 }, (_, index) => { const date = new Date(weekStart); date.setUTCDate(date.getUTCDate() + index); return { date: date.toISOString().slice(0, 10), minutes: 0, lessons: 0, tests: 0 }; });
    const weekByDate = new Map(weeklyProgress.map((day) => [day.date, day]));
    const activeDates = new Set<string>();
    for (const progress of lessonProgress) {
      const date = progress.completedAt.toISOString().slice(0, 10); activeDates.add(date);
      const item = weekByDate.get(date); if (item) { item.minutes += progress.timeSpentMinutes; item.lessons += 1; }
    }
    for (const attempt of recentQuizzes) {
      if (!attempt.submittedAt) continue;
      const date = attempt.submittedAt.toISOString().slice(0, 10); activeDates.add(date);
      const item = weekByDate.get(date); if (item) item.tests += 1;
    }
    let streakDays = 0; const cursor = new Date(today);
    if (!activeDates.has(cursor.toISOString().slice(0, 10))) cursor.setUTCDate(cursor.getUTCDate() - 1);
    while (activeDates.has(cursor.toISOString().slice(0, 10))) { streakDays += 1; cursor.setUTCDate(cursor.getUTCDate() - 1); }

    return res.json({
      dashboard: {
        dailyStudyMinutes: profile?.dailyStudyMinutes ?? 30,
        theme: profile?.theme ?? 'dark',
        interfaceLanguage: profile?.interfaceLanguage ?? 'en',
        onboardingComplete: Boolean(profile?.onboardingCompletedAt),
        xp,
        level: Math.floor(xp / 100) + 1,
        lessonsCompleted: lessonCount,
        studyHours: Math.round(((studyMinutes._sum.timeSpentMinutes ?? 0) / 60) * 10) / 10,
        todayMinutes: weekByDate.get(today.toISOString().slice(0, 10))?.minutes ?? 0,
        streakDays,
        weeklyProgress,
        activities
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/profile/preferences', async (req, res, next) => {
  const parsed = z
    .object({
      interfaceLanguage: z.enum(['uz', 'en', 'ru']).optional(),
      theme: z.enum(['dark', 'light']).optional(),
      dailyStudyMinutes: z.number().int().min(5).max(480).optional()
    })
    .strict()
    .safeParse(req.body);

  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return res.status(400).json({
      error: 'Provide valid profile preferences.'
    });
  }

  try {
    const profile = await prisma.profile.upsert({
      where: {
        userId: req.user!.id
      },
      create: {
        userId: req.user!.id,
        ...parsed.data
      },
      update: parsed.data
    });

    return res.json({
      profile: {
        interfaceLanguage: profile.interfaceLanguage,
        theme: profile.theme,
        dailyStudyMinutes: profile.dailyStudyMinutes
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.use(
  (error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const details =
      error && typeof error === 'object'
        ? {
            name:
              'name' in error && typeof error.name === 'string'
                ? error.name
                : 'Error',
            code:
              'code' in error && typeof error.code === 'string'
                ? error.code
                : undefined
          }
        : { name: 'UnknownError' };

    console.error(
      '[DR API] request_failed',
      JSON.stringify({
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        ...details
      })
    );

    res.status(500).json({
      error: 'An unexpected server error occurred.',
      requestId: req.requestId
    });
  }
);

if (process.env.NODE_ENV !== 'test') {
  app.listen(port, '0.0.0.0', () => {
    console.log(`DR API listening on port ${port}`);
  });
}

process.on('beforeExit', async () => {
  await prisma.$disconnect();
});

export { app, prisma, safeEqual };
