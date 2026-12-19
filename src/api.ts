import { apiUrl } from './apiUrl';
export type User = { id: string; email: string; displayName: string; role: 'LEARNER' | 'ADMIN'; profile: { interfaceLanguage: 'uz' | 'en' | 'ru'; theme: 'dark' | 'light'; dailyStudyMinutes: number } | null };
export type LocalizedText = { uz: string; en: string; ru: string };
export type LearningDomain = 'LANGUAGE' | 'PROGRAMMING' | 'DESIGN' | 'LAB';
export type LessonQuestion = { id: string; prompt: LocalizedText; options: LocalizedText[] };
export type LearningLesson = { id: string; slug: string; sortOrder: number; title: LocalizedText; content: LocalizedText; vocabulary: unknown; grammar: LocalizedText | null; assignment: LocalizedText | null; xpReward: number; questions: LessonQuestion[]; completed: boolean; score: number | null; total: number | null };
export type LearningCourse = { id: string; slug: string; domain: LearningDomain; title: LocalizedText; description: LocalizedText; targetLanguage: string | null; level: string | null; sampleContent: boolean; lessonCount: number; completedCount: number; lessons: LearningLesson[] };
export type StudyPlan = { id: string; title: string; subject: string | null; dailyGoalMinutes: number; weeklyGoalMinutes: number; tasks: { id: string; title: string; dueAt: string | null; completedAt: string | null; sortOrder: number }[] };
export type LiveQuizSnapshot = {
  room: { id: string; pin: string; title: string; topic: string; status: 'LOBBY' | 'QUESTION' | 'REVEAL' | 'COMPLETED'; questionIndex: number; questionCount: number; timeLimitSeconds: number; endsAt: string | null; playerCount: number; answerCount: number };
  role: 'host' | 'player'; selfPlayerId?: string;
  players: { id: string; nickname: string; score: number; correctCount: number; joinedAt: string }[];
  question: { prompt: string; options: [string, string, string, string]; correctIndex?: number; explanation?: string } | null;
  leaderboard: { id: string; nickname: string; score: number; correctCount: number; joinedAt: string }[];
  myAnswer: { optionIndex: number; correct?: boolean; points?: number } | null;
};

export class ApiError extends Error {
  readonly status: number;
  readonly requestId?: string;

  constructor(message: string, status: number, requestId?: string) {
    super(message);
    this.status = status;
    this.requestId = requestId;
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...options?.headers } });
  } catch (error) {
    if (error instanceof TypeError && !options?.signal?.aborted) throw new ApiError('Unable to reach the API service.', 0);
    throw error;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const payloadRequestId = typeof payload.requestId === 'string' ? payload.requestId : undefined;
    const headerRequestId = response.headers.get('X-Request-Id') ?? undefined;
    const requestId = [payloadRequestId, headerRequestId].find((value) => value && /^[\da-f-]{36}$/i.test(value));
    throw new ApiError(payload.error || 'Request failed', response.status, requestId);
  }
  return payload as T;
}

export const api = {
  me: (signal?: AbortSignal) => request<{ user: User | null }>('/api/auth/me', { signal }),
  login: (email: string, password: string) => request<{ user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (displayName: string, email: string, password: string, language: string) => request<{ user: User }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ displayName, email, password, language }) }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  dashboard: (signal?: AbortSignal) => request<{ dashboard: { dailyStudyMinutes: number; todayMinutes: number; streakDays: number; weeklyProgress: { date: string; minutes: number; lessons: number; tests: number }[]; theme: 'dark' | 'light'; interfaceLanguage: 'uz' | 'en' | 'ru'; onboardingComplete: boolean; xp: number; level: number; lessonsCompleted: number; studyHours: number; activities: { type: 'lesson' | 'quiz' | 'game'; title: LocalizedText; courseTitle?: LocalizedText; createdAt: string }[] } }>('/api/dashboard', { signal }),
  savePreferences: (preferences: { interfaceLanguage?: 'uz' | 'en' | 'ru'; theme?: 'dark' | 'light' }) => request<{ profile: User['profile'] }>('/api/profile/preferences', { method: 'PATCH', body: JSON.stringify(preferences) }),
  completeOnboarding: (data: { interests: string[]; currentLevel: 'beginner' | 'intermediate' | 'advanced'; goal: string; dailyStudyMinutes: number }) => request<{ profile: unknown }>('/api/onboarding', { method: 'POST', body: JSON.stringify(data) })
  ,
  learningCourses: (domain: LearningDomain, filters: { language?: string; level?: string } = {}, signal?: AbortSignal) => {
    const query = new URLSearchParams({ domain, ...filters });
    return request<{ courses: LearningCourse[] }>(`/api/learning/courses?${query}`, { signal });
  },
  learningCourse: (slug: string, signal?: AbortSignal) => request<{ course: LearningCourse }>(`/api/learning/courses/${encodeURIComponent(slug)}`, { signal }),
  completeLesson: (lessonId: string, answers: { questionId: string; selectedIndex: number }[], timeSpentMinutes: number) => request<{ progress: unknown; result: { score: number; total: number; explanations: { questionId: string; correctIndex: number; selectedIndex: number; correct: boolean; explanation: LocalizedText }[] }; xpAwarded: number }>(`/api/learning/lessons/${encodeURIComponent(lessonId)}/complete`, { method: 'POST', body: JSON.stringify({ answers, timeSpentMinutes }) }),
  quizzes: (domain: 'SUBJECT' | 'GAME', signal?: AbortSignal) => request<{ topics: { id: string; slug: string; domain: 'SUBJECT' | 'GAME'; subject: string; title: LocalizedText; durationSeconds: number | null; questionCount: number }[] }>(`/api/quizzes/topics?domain=${domain}`, { signal }),
  searchQuizTopic: (topic: string) => request<{ query: string; matches: { id: string; slug: string; subject: string; title: LocalizedText; questionCount: number; matchPercent: number; source: 'platform_question_bank' | 'your_question_bank' }[]; source: 'question_bank'; aiAvailable: boolean }>('/api/quizzes/topic-search', { method: 'POST', body: JSON.stringify({ topic }) }),
  createCustomQuiz: (data: { topic: string; language: 'uz' | 'en' | 'ru'; durationSeconds: number; questions: { prompt: string; options: [string, string, string, string]; correctIndex: number; explanation: string }[] }) => request<{ topic: { slug: string; questionCount: number; source: 'learner_authored' } }>('/api/quizzes/custom', { method: 'POST', body: JSON.stringify(data) }),
  startQuiz: (slug: string, game = false) => request<{ attemptId: string; expiresAt: string | null; topic: { slug: string; title: LocalizedText }; questions: LessonQuestion[] }>(`${game ? '/api/games' : '/api/quizzes'}/${encodeURIComponent(slug)}/start`, { method: 'POST' }),
  submitQuiz: (attemptId: string, answers: Record<string, number>, game = false) => request<{ result: { score: number; total: number; percentage: number; explanations: { questionId: string; correctIndex: number; selectedIndex: number | null; correct: boolean; explanation: LocalizedText }[] }; game: { xpEarned: number; level: number } | null }>(`${game ? '/api/games' : '/api/quizzes'}/attempts/${encodeURIComponent(attemptId)}/submit`, { method: 'POST', body: JSON.stringify({ answers }) }),
  quizHistory: (signal?: AbortSignal) => request<{ attempts: { id: string; score: number | null; total: number | null; submittedAt: string | null; topic: { slug: string; title: LocalizedText; subject: string } }[]; weakTopics: { slug: string; title: LocalizedText; subject: string; averagePercent: number }[] }>('/api/quizzes/history', { signal }),
  gameRecords: (signal?: AbortSignal) => request<{ bests: { gameType: string; score: number; level: number; xpEarned: number }[]; recent: { gameType: string; score: number; level: number; xpEarned: number; createdAt: string }[] }>('/api/games/records', { signal }),
  labAssignments: (signal?: AbortSignal) => request<{ assignments: (LearningLesson & { course: { slug: string; title: LocalizedText }; latestSubmission: { id: string; body: string; status: string; feedback: string | null; score: number | null; submittedAt: string } | null })[] }>('/api/lab/assignments', { signal }),
  submitLab: (lessonId: string, body: string) => request<{ submission: { id: string; status: string } }>('/api/lab/submissions', { method: 'POST', body: JSON.stringify({ lessonId, body }) }),
  labHistory: (signal?: AbortSignal) => request<{ submissions: { id: string; body: string; status: string; feedback: string | null; score: number | null; submittedAt: string; lesson: { id: string; title: LocalizedText; course: { title: LocalizedText } } }[] }>('/api/lab/history', { signal })
  ,
  skills: (signal?: AbortSignal) => request<{ skills: { domain: 'LANGUAGE' | 'PROGRAMMING' | 'DESIGN'; totalLessons: number; completedLessons: number; percent: number; courses: { slug: string; title: LocalizedText; completedLessons: number; totalLessons: number }[] }[]; strengths: { slug: string; title: LocalizedText; subject: string; averagePercent: number; attempts: number }[]; improvementAreas: { slug: string; title: LocalizedText; subject: string; averagePercent: number; attempts: number }[]; achievements: string[]; completedLessons: number; completedCourses: number }>('/api/skills', { signal })
  ,
  studyPlan: (signal?: AbortSignal) => request<{ plan: StudyPlan | null; actualWeekMinutes: number }>('/api/planner', { signal }),
  saveStudyPlan: (plan: { title: string; subject?: string | null; dailyGoalMinutes: number; weeklyGoalMinutes: number }) => request<{ plan: StudyPlan }>('/api/planner', { method: 'PUT', body: JSON.stringify(plan) }),
  addPlanTask: (task: { title: string; dueAt?: string | null }) => request<{ task: StudyPlan['tasks'][number] }>('/api/planner/tasks', { method: 'POST', body: JSON.stringify(task) }),
  completePlanTask: (taskId: string, completed: boolean) => request<{ task: StudyPlan['tasks'][number] }>(`/api/planner/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', body: JSON.stringify({ completed }) }),
  deletePlanTask: (taskId: string) => request<void>(`/api/planner/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' })
  ,
  resources: (filters: { q?: string; category?: string } = {}, signal?: AbortSignal) => {
    const query = new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])));
    return request<{ resources: { id: string; slug: string; title: LocalizedText; description: LocalizedText; content: LocalizedText; category: string; kind: string; tags: string[]; bookmarked: boolean }[] }>(`/api/resources?${query}`, { signal });
  },
  bookmarkResource: (resourceId: string, bookmarked: boolean) => request<void>(`/api/resources/${encodeURIComponent(resourceId)}/bookmark`, { method: bookmarked ? 'DELETE' : 'POST' })
  ,
  communityFeed: (signal?: AbortSignal) => request<{ posts: { id: string; authorId: string; author: { displayName: string }; body: string; createdAt: string; likeCount: number; liked: boolean; comments: { id: string; body: string; createdAt: string; author: { displayName: string } }[] }[] }>('/api/community/posts', { signal }),
  createCommunityPost: (body: string) => request<{ post: unknown }>('/api/community/posts', { method: 'POST', body: JSON.stringify({ body }) }),
  commentCommunityPost: (postId: string, body: string) => request<{ comment: unknown }>(`/api/community/posts/${encodeURIComponent(postId)}/comments`, { method: 'POST', body: JSON.stringify({ body }) }),
  likeCommunityPost: (postId: string, liked: boolean) => request<void>(`/api/community/posts/${encodeURIComponent(postId)}/like`, { method: liked ? 'DELETE' : 'POST' }),
  reportCommunityPost: (postId: string, reason: string) => request<void>('/api/community/reports', { method: 'POST', body: JSON.stringify({ postId, reason }) })
  ,
  helpArticles: (q = '', signal?: AbortSignal) => request<{ articles: { id: string; slug: string; category: string; title: LocalizedText; body: LocalizedText }[] }>(`/api/help/articles?q=${encodeURIComponent(q)}`, { signal }),
  supportRequests: (signal?: AbortSignal) => request<{ requests: { id: string; subject: string; body: string; status: string; reply: string | null; createdAt: string; resolvedAt: string | null }[] }>('/api/help/requests', { signal }),
  createSupportRequest: (subject: string, body: string) => request<{ request: { id: string; subject: string; status: string; createdAt: string } }>('/api/help/requests', { method: 'POST', body: JSON.stringify({ subject, body }) })
  ,
  pricingPlans: (signal?: AbortSignal) => request<{ plans: { id: string; slug: string; name: LocalizedText; description: LocalizedText; priceCents: number; currency: string; features: { uz: string[]; en: string[]; ru: string[] }; limits: Record<string, unknown> }[] }>('/api/pricing/plans', { signal }),
  subscription: (signal?: AbortSignal) => request<{ subscription: { id: string; status: string; startsAt: string; expiresAt: string | null; cancelledAt: string | null; plan: { slug: string; name: LocalizedText; priceCents: number; currency: string } } | null; history: { id: string; status: string; startsAt: string; expiresAt: string | null; plan: { slug: string; name: LocalizedText; priceCents: number; currency: string } }[]; payments: { id: string; amountCents: number; currency: string; status: string; paidAt: string | null; createdAt: string; plan: { name: LocalizedText } }[] }>('/api/subscription', { signal }),
  activatePlan: (planSlug: string) => request<{ subscription: unknown }>('/api/subscription/activate', { method: 'POST', body: JSON.stringify({ planSlug }) }),
  cancelSubscription: () => request<{ subscription: { id: string; status: string; cancelledAt: string | null } }>('/api/subscription/cancel', { method: 'POST' })
  ,
  createLiveQuiz: (game: { title: string; topic: string; timeLimitSeconds: number; questions: { prompt: string; options: [string, string, string, string]; correctIndex: number; explanation: string }[] }) => request<{ room: { id: string; pin: string; title: string; topic: string; status: string; questionCount: number } }>('/api/live-quiz/rooms', { method: 'POST', body: JSON.stringify(game) }),
  joinLiveQuiz: (pin: string, nickname: string) => request<{ token: string; pin: string; playerId: string }>(`/api/live-quiz/rooms/${encodeURIComponent(pin)}/join`, { method: 'POST', body: JSON.stringify({ nickname }) }),
  liveQuizRoom: (pin: string, token?: string, signal?: AbortSignal) => request<LiveQuizSnapshot>(`/api/live-quiz/rooms/${encodeURIComponent(pin)}`, { signal, headers: token ? { Authorization: `Bearer ${token}` } : undefined }),
  startLiveQuiz: (pin: string) => request<LiveQuizSnapshot>(`/api/live-quiz/rooms/${encodeURIComponent(pin)}/start`, { method: 'POST' }),
  answerLiveQuiz: (pin: string, token: string, optionIndex: number) => request<{ accepted: boolean }>(`/api/live-quiz/rooms/${encodeURIComponent(pin)}/answer`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ optionIndex }) }),
  endLiveQuiz: (pin: string) => request<LiveQuizSnapshot>(`/api/live-quiz/rooms/${encodeURIComponent(pin)}/end`, { method: 'POST' })
};
