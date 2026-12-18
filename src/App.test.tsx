import { StrictMode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { LocaleProvider } from './i18n/LocaleProvider';

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function RoutedApp({ path }: { path: string }) {
  return <StrictMode><LocaleProvider><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></LocaleProvider></StrictMode>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('dashboard reload state', () => {
  it('loads a platform language lesson, grades its knowledge check, and records completion', async () => {
    const lesson = {
      id: 'lesson-1', slug: 'first-phrases', sortOrder: 1,
      title: { uz: 'Salomlashish va tanishish', en: 'Greetings and introductions', ru: 'Приветствия и знакомство' },
      content: { uz: 'Tanishuv.', en: 'Introduce yourself.', ru: 'Представьтесь.' },
      vocabulary: [{ term: 'Hello', meaning: { uz: 'Salom', en: 'Hello', ru: 'Привет' } }],
      grammar: { uz: 'Salomlashish.', en: 'Greetings.', ru: 'Приветствия.' }, assignment: null, xpReward: 10,
      questions: [{ id: 'q-1', prompt: { uz: 'Tarjima?', en: 'Which word means hello?', ru: 'Перевод?' }, options: [{ uz: 'Salom', en: 'Hello', ru: 'Привет' }, { uz: 'Xayr', en: 'Goodbye', ru: 'Пока' }] }],
      completed: false, score: null, total: null
    };
    const course = { id: 'course-1', slug: 'english-beginner', domain: 'LANGUAGE', title: { uz: 'Ingliz tili: Boshlang‘ich', en: 'English: Beginner', ru: 'Английский: начальный' }, description: { uz: 'Kundalik iboralar', en: 'Everyday phrases', ru: 'Повседневные фразы' }, targetLanguage: 'English', level: 'beginner', sampleContent: true, lessonCount: 1, completedCount: 0, lessons: [lesson] };
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.includes('/api/learning/courses?')) return Promise.resolve(response({ courses: [course] }));
      if (path.endsWith('/api/learning/courses/english-beginner')) return Promise.resolve(response({ course }));
      if (path.endsWith('/api/learning/lessons/lesson-1/complete')) return Promise.resolve(response({ progress: {}, result: { score: 1, total: 1, explanations: [{ questionId: 'q-1', correctIndex: 0, selectedIndex: 0, correct: true, explanation: { uz: 'To‘g‘ri', en: 'Hello is a greeting.', ru: 'Это приветствие.' } }] }, xpAwarded: 10 }));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    }));
    const user = userEvent.setup();
    render(<RoutedApp path="/languages" />);
    await user.click(await screen.findByRole('button', { name: /English: Beginner/ }, { timeout: 5000 }));
    await user.click(await screen.findByRole('button', { name: /Greetings and introductions/ }));
    await screen.findByRole('heading', { name: 'Greetings and introductions' });
    await user.click(screen.getByLabelText('Hello'));
    await user.click(screen.getByRole('button', { name: 'Complete lesson' }));
    expect(await screen.findByText('Result: 1/1')).toBeInTheDocument();
    expect(screen.getByText('+10 XP')).toBeInTheDocument();
    expect(screen.getByText(/Hello is a greeting/)).toBeInTheDocument();
  });

  it('runs a subject MOCK attempt and shows saved explanations', async () => {
    const localized = { uz: 'Savol', en: 'What is 1 + 1?', ru: 'Сколько будет 1 + 1?' };
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.includes('/api/quizzes/topics?domain=SUBJECT')) return Promise.resolve(response({ topics: [{ id: 'topic-1', slug: 'math-fractions', domain: 'SUBJECT', subject: 'Mathematics', title: { uz: 'Kasrlar', en: 'Fractions', ru: 'Дроби' }, durationSeconds: 300, questionCount: 1 }] }));
      if (path.endsWith('/api/quizzes/history')) return Promise.resolve(response({ attempts: [], weakTopics: [] }));
      if (path.endsWith('/api/quizzes/math-fractions/start')) return Promise.resolve(response({ attemptId: 'attempt-1', expiresAt: null, topic: { slug: 'math-fractions', title: { uz: 'Kasrlar', en: 'Fractions', ru: 'Дроби' } }, questions: [{ id: 'question-1', prompt: localized, options: [{ uz: '2', en: '2', ru: '2' }, { uz: '3', en: '3', ru: '3' }] }] }, 201));
      if (path.endsWith('/api/quizzes/attempts/attempt-1/submit')) return Promise.resolve(response({ result: { score: 1, total: 1, percentage: 100, explanations: [{ questionId: 'question-1', correctIndex: 0, selectedIndex: 0, correct: true, explanation: { uz: 'Javob 2.', en: 'Add the two ones to get 2.', ru: 'Сложите единицы, получится 2.' } }] }, game: null }));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    }));
    const user = userEvent.setup(); render(<RoutedApp path="/subjects" />);
    await user.click(await screen.findByRole('button', { name: 'Start test' }));
    await user.click(await screen.findByLabelText('2'));
    await user.click(within(document.querySelector('.quiz-play') as HTMLElement).getByRole('button', { name: 'Submit test' }));
    expect(await screen.findByText('Result: 1/1 · 100%')).toBeInTheDocument();
    expect(screen.getByText(/Add the two ones/)).toBeInTheDocument();
  });

  it('searches a learner topic and offers an honest authoring fallback when the bank is empty', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.includes('/api/quizzes/topics?domain=SUBJECT')) return Promise.resolve(response({ topics: [] }));
      if (path.endsWith('/api/quizzes/history')) return Promise.resolve(response({ attempts: [], weakTopics: [] }));
      if (path.endsWith('/api/quizzes/topic-search')) return Promise.resolve(response({ query: 'Marine robotics', matches: [], source: 'question_bank', aiAvailable: false }));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    }));
    const user = userEvent.setup(); render(<RoutedApp path="/subjects" />);
    await user.type(await screen.findByLabelText('Topic or subject'), 'Marine robotics');
    await user.click(screen.getByRole('button', { name: 'Find a mock' }));
    expect(await screen.findByText('No matching published test was found for this topic.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Build a 10-question mock/ }));
    expect(screen.getAllByRole('group')).toHaveLength(10);
    expect(screen.getByText(/AI generation is not configured/)).toBeInTheDocument();
  });

  it('lists programming and design learning paths', async () => {
    const pathCourse = (slug: string, domain: string, name: string) => ({ id: slug, slug, domain, title: { uz: name, en: name, ru: name }, description: { uz: 'Yo‘l', en: 'Learning path', ru: 'Путь' }, targetLanguage: null, level: null, sampleContent: true, lessonCount: 1, completedCount: 0, lessons: [] });
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.includes('/api/learning/courses?')) {
        const domain = new URL(path, 'http://localhost').searchParams.get('domain');
        return Promise.resolve(response({ courses: domain === 'PROGRAMMING' ? [pathCourse('html-basics', 'PROGRAMMING', 'HTML')] : [pathCourse('ui-ux-basics', 'DESIGN', 'UI/UX design')] }));
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    }));
    render(<RoutedApp path="/programming" />);
    expect(await screen.findByRole('button', { name: /HTML/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /UI\/UX design/ })).toBeInTheDocument();
  });

  it('shows skills derived from persisted lessons and test history', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 10, level: 1, lessonsCompleted: 1, studyHours: 0, activities: [] } }));
      if (path.endsWith('/api/skills')) return Promise.resolve(response({ skills: [{ domain: 'LANGUAGE', totalLessons: 2, completedLessons: 1, percent: 50, courses: [{ slug: 'english', title: { en: 'English', uz: 'Ingliz tili', ru: 'Английский' }, completedLessons: 1, totalLessons: 2 }] }, { domain: 'PROGRAMMING', totalLessons: 0, completedLessons: 0, percent: 0, courses: [] }, { domain: 'DESIGN', totalLessons: 0, completedLessons: 0, percent: 0, courses: [] }], strengths: [], improvementAreas: [], achievements: ['first_lesson'], completedLessons: 1, completedCourses: 0 }));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    }));
    render(<RoutedApp path="/skills" />);
    expect(await screen.findByRole('heading', { name: 'My skills' })).toBeInTheDocument();
    expect(screen.getByText('English — 1/2')).toBeInTheDocument();
    expect(screen.getByText('First lesson')).toBeInTheDocument();
  });

  it('saves study goals and task completion to the planner API', async () => {
    const plan = { id: 'plan-1', title: 'Weekly plan', subject: 'Math', dailyGoalMinutes: 30, weeklyGoalMinutes: 210, tasks: [] };
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input); const method = init?.method ?? 'GET';
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.endsWith('/api/planner') && method === 'GET') return Promise.resolve(response({ plan: null, actualWeekMinutes: 0 }));
      if (path.endsWith('/api/planner') && method === 'PUT') return Promise.resolve(response({ plan }));
      if (path.endsWith('/api/planner/tasks') && method === 'POST') return Promise.resolve(response({ task: { id: 'task-1', title: 'Review Algebra', dueAt: null, completedAt: null, sortOrder: 0 } }, 201));
      if (path.endsWith('/api/planner/tasks/task-1') && method === 'PATCH') return Promise.resolve(response({ task: { id: 'task-1', title: 'Review Algebra', dueAt: null, completedAt: '2026-12-19T00:00:00.000Z', sortOrder: 0 } }));
      return Promise.reject(new Error(`Unexpected request: ${method} ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup(); render(<RoutedApp path="/planner" />);
    await user.type(await screen.findByLabelText('Plan name'), 'Weekly plan');
    await user.click(await screen.findByRole('button', { name: 'Save goals' }));
    await user.type(await screen.findByLabelText('New task'), 'Review Algebra');
    await user.click(screen.getByRole('button', { name: 'Add task' }));
    const task = await screen.findByLabelText('Review Algebra');
    await user.click(task);
    expect((task as HTMLInputElement).checked).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/api/planner/tasks/task-1', expect.objectContaining({ method: 'PATCH' }));
  });

  it('searches existing resources and saves a personal bookmark', async () => {
    const resource = { id: 'resource-1', slug: 'fractions', title: { en: 'Fraction notes', uz: 'Kasrlar', ru: 'Дроби' }, description: { en: 'A real study note.', uz: 'O‘quv qaydi.', ru: 'Конспект.' }, content: { en: 'Add like denominators.', uz: 'Bir xil maxrajlarni qo‘shing.', ru: 'Складывайте одинаковые знаменатели.' }, category: 'Mathematics', kind: 'ARTICLE', tags: ['math'], bookmarked: false };
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.startsWith('/api/resources?')) return Promise.resolve(response({ resources: [resource] }));
      if (path.endsWith('/api/resources/resource-1/bookmark') && init?.method === 'POST') return Promise.resolve(response({ bookmark: { id: 'saved-1', resourceId: 'resource-1' } }, 201));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup(); render(<RoutedApp path="/library" />);
    expect(await screen.findByRole('heading', { name: 'Fraction notes' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Saved' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/resources/resource-1/bookmark', expect.objectContaining({ method: 'POST' }));
  });

  it('publishes a community discussion through the authenticated API', async () => {
    let published = false;
    const post = { id: 'post-1', authorId: 'user-1', author: { displayName: 'Learner' }, body: 'How do you practice fractions?', createdAt: '2026-12-19T00:00:00.000Z', likeCount: 0, liked: false, comments: [] };
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.endsWith('/api/community/posts') && !init?.method) return Promise.resolve(response({ posts: published ? [post] : [] }));
      if (path.endsWith('/api/community/posts') && init?.method === 'POST') { published = true; return Promise.resolve(response({ post }, 201)); }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup(); render(<RoutedApp path="/community" />);
    expect(await screen.findByText('No discussions yet. Start a respectful learning conversation.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Share a learning question or note'), 'How do you practice fractions?');
    await user.click(screen.getByRole('button', { name: 'Publish post' }));
    expect(await screen.findByText('How do you practice fractions?')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/community/posts', expect.objectContaining({ method: 'POST' }));
  });

  it('searches help articles and stores a support request', async () => {
    let created = false;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.startsWith('/api/help/articles')) return Promise.resolve(response({ articles: [{ id: 'article-1', slug: 'progress', category: 'Learning', title: { en: 'How progress is saved', uz: 'Progress', ru: 'Прогресс' }, body: { en: 'Lessons are saved to your account.', uz: 'Darslar hisobga yoziladi.', ru: 'Уроки сохраняются в аккаунте.' } }] }));
      if (path.endsWith('/api/help/requests') && init?.method === 'POST') { created = true; return Promise.resolve(response({ request: { id: 'support-1', subject: 'Lesson access', status: 'OPEN', createdAt: '2026-12-19T00:00:00.000Z' } }, 201)); }
      if (path.endsWith('/api/help/requests')) return Promise.resolve(response({ requests: created ? [{ id: 'support-1', subject: 'Lesson access', body: 'I cannot access an English lesson.', status: 'OPEN', reply: null, createdAt: '2026-12-19T00:00:00.000Z', resolvedAt: null }] : [] }));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup(); render(<RoutedApp path="/help" />);
    expect(await screen.findByText('How progress is saved')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Subject'), 'Lesson access');
    await user.type(screen.getByLabelText('Describe your request'), 'I cannot access an English lesson.');
    await user.click(screen.getByRole('button', { name: 'Submit request' }));
    expect(await screen.findByText('Lesson access')).toBeInTheDocument();
    expect(screen.getAllByText(/Email delivery is not configured/)).toHaveLength(2);
  });

  it('loads configured prices and activates only the real free plan', async () => {
    const localized = { en: 'Free', uz: 'Bepul', ru: 'Бесплатно' };
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.endsWith('/api/pricing/plans')) return Promise.resolve(response({ plans: [{ id: 'plan-free', slug: 'free', name: localized, description: { en: 'Core study tools', uz: 'Asosiy vositalar', ru: 'Основные инструменты' }, priceCents: 0, currency: 'USD', features: { en: ['Study planner'], uz: ['O‘quv reja'], ru: ['Учебный план'] }, limits: { activePlans: 1 } }] }));
      if (path.endsWith('/api/subscription')) return Promise.resolve(response({ subscription: null, history: [], payments: [] }));
      if (path.endsWith('/api/subscription/activate') && init?.method === 'POST') return Promise.resolve(response({ subscription: { id: 'subscription-1' } }, 201));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup(); render(<RoutedApp path="/pricing" />);
    expect(await screen.findByRole('heading', { name: 'Free' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Choose Free plan' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Current plan');
    expect(fetchMock).toHaveBeenCalledWith('/api/subscription/activate', expect.objectContaining({ method: 'POST' }));
  });

  it('shows a real subscription and cancels the free plan', async () => {
    let canceled = false;
    const plan = { slug: 'free', name: { en: 'Free', uz: 'Bepul', ru: 'Бесплатно' }, priceCents: 0, currency: 'USD' };
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.endsWith('/api/subscription/cancel')) { canceled = true; return Promise.resolve(response({ subscription: { id: 'subscription-1', status: 'CANCELED', cancelledAt: '2026-12-19T00:00:00.000Z' } })); }
      if (path.endsWith('/api/subscription')) return Promise.resolve(response({ subscription: { id: 'subscription-1', status: canceled ? 'CANCELED' : 'ACTIVE', startsAt: '2026-12-18T00:00:00.000Z', expiresAt: null, cancelledAt: canceled ? '2026-12-19T00:00:00.000Z' : null, plan }, history: canceled ? [{ id: 'subscription-1', status: 'CANCELED', startsAt: '2026-12-18T00:00:00.000Z', expiresAt: null, plan }] : [], payments: [] }));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup(); render(<RoutedApp path="/subscription" />);
    expect(await screen.findByRole('heading', { name: 'Free' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel Free plan' }));
    expect(await screen.findByText(/CANCELED/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/subscription/cancel', expect.objectContaining({ method: 'POST' }));
  });

  it('plays an educational game and displays its calculated XP and level', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.includes('/api/quizzes/topics?domain=GAME')) return Promise.resolve(response({ topics: [{ id: 'game-1', slug: 'game-vocabulary', domain: 'GAME', subject: 'vocabulary', title: { uz: 'So‘z', en: 'Vocabulary sprint', ru: 'Слова' }, durationSeconds: 180, questionCount: 1 }] }));
      if (path.endsWith('/api/games/records')) return Promise.resolve(response({ bests: [], recent: [] }));
      if (path.endsWith('/api/games/game-vocabulary/start')) return Promise.resolve(response({ attemptId: 'game-attempt', expiresAt: null, topic: { slug: 'game-vocabulary', title: { uz: 'So‘z', en: 'Vocabulary sprint', ru: 'Слова' } }, questions: [{ id: 'q-1', prompt: { uz: 'Olma?', en: 'What does apple mean?', ru: 'Яблоко?' }, options: [{ uz: 'Olma', en: 'Apple', ru: 'Яблоко' }] }] }, 201));
      if (path.endsWith('/api/games/attempts/game-attempt/submit')) return Promise.resolve(response({ result: { score: 1, total: 1, percentage: 100, explanations: [{ questionId: 'q-1', correctIndex: 0, selectedIndex: 0, correct: true, explanation: { uz: 'To‘g‘ri', en: 'Apple means olma.', ru: 'Верно' } }] }, game: { xpEarned: 5, level: 2 } }));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    }));
    const user = userEvent.setup(); render(<RoutedApp path="/games" />);
    await user.click(await screen.findByRole('button', { name: 'Start learning' }));
    await user.click(await screen.findByLabelText('Apple'));
    await user.click(within(document.querySelector('.quiz-play') as HTMLElement).getByRole('button', { name: 'Submit test' }));
    const gameResult = await within(document.querySelector('.quiz-play') as HTMLElement).findByRole('status');
    expect(gameResult).toHaveTextContent('Level reached: 2');
    expect(gameResult).toHaveTextContent('+5 XP');
  });

  it('accepts safe text submissions for practical assignments', async () => {
    const assignment = { id: 'lab-1', slug: 'weekly-learning-plan', sortOrder: 1, title: { uz: 'Reja', en: 'Weekly study plan', ru: 'План' }, content: { uz: 'Maqsad', en: 'Goal', ru: 'Цель' }, assignment: { uz: 'Reja yozing.', en: 'Write a weekly plan.', ru: 'Составьте план.' }, vocabulary: null, grammar: null, xpReward: 15, questions: [], completed: false, score: null, total: null, course: { slug: 'lab-practice', title: { uz: 'Laboratoriya', en: 'Practical laboratory', ru: 'Лаборатория' } }, latestSubmission: null };
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith('/api/auth/me')) return Promise.resolve(response({ user: { id: 'user-1', email: 'learner@example.test', displayName: 'Learner', role: 'LEARNER', profile: { interfaceLanguage: 'en', theme: 'dark', dailyStudyMinutes: 30 } } }));
      if (path.endsWith('/api/dashboard')) return Promise.resolve(response({ dashboard: { dailyStudyMinutes: 30, theme: 'dark', interfaceLanguage: 'en', onboardingComplete: true, xp: 0, level: 1, lessonsCompleted: 0, studyHours: 0, activities: [] } }));
      if (path.endsWith('/api/lab/assignments')) return Promise.resolve(response({ assignments: [assignment] }));
      if (path.endsWith('/api/lab/history')) return Promise.resolve(response({ submissions: [] }));
      if (path.endsWith('/api/lab/submissions')) return Promise.resolve(response({ submission: { id: 'submission-1', status: 'SUBMITTED' } }, 201));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    }));
    const user = userEvent.setup(); render(<RoutedApp path="/lab" />);
    const field = await screen.findByLabelText('Practical assignment');
    await user.type(field, 'Goal: finish two lessons this week.');
    await user.click(screen.getByRole('button', { name: 'Submit work' }));
    expect(await screen.findByText('Submission received for review.')).toBeInTheDocument();
  });
});
