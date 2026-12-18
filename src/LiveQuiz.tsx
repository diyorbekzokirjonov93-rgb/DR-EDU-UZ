
import { apiUrl } from './apiUrl';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, Crown, Link2, Plus, Radio, Sparkles, Users, X } from 'lucide-react';
import { api, type LiveQuizSnapshot } from './api';
import { useLocale } from './i18n/LocaleProvider';

type DraftQuestion = { prompt: string; options: [string, string, string, string]; correctIndex: number; explanation: string };
const blankQuestion = (): DraftQuestion => ({ prompt: '', options: ['', '', '', ''], correctIndex: 0, explanation: '' });

const copy = {
  en: { brand: 'DR LIVE QUIZ', tagline: 'Learn together, one question at a time.', create: 'Create a live game', join: 'Join a game', reconnect: 'Reconnect to room', title: 'Game title', topic: 'Learning topic', seconds: 'Seconds per question', build: 'Build 10 questions', provider: 'No AI question provider is configured. Add and review your own questions below before creating the room.', q: 'Question', prompt: 'Write the question', option: 'Answer', correct: 'Correct answer', why: 'Explanation shown after the answer', publish: 'Create room and get PIN', creating: 'Creating…', pin: 'Game PIN', nickname: 'Nickname', enterPin: 'Enter 8-character PIN', joinNow: 'Join lobby', joining: 'Joining…', resume: 'Reconnect', back: 'Back', waiting: 'Waiting room', players: 'Players', start: 'Start game', end: 'End game', share: 'Share join link', copied: 'Link copied', lobbyInfo: 'Players can join with the PIN or link. The room closes after three hours.', question: 'Question', next: 'Next question begins soon', reveal: 'Correct answer', yourAnswer: 'Your answer is locked in.', right: 'Correct', wrong: 'Not this time', points: 'points', leaderboard: 'Leaderboard', winner: 'Winner', complete: 'Game complete', host: 'Host view', player: 'Player view', answered: 'answered', timer: 'Time left', error: 'Something went wrong. Please try again.', live: 'Live updates connected', reconnecting: 'Connecting to live room…', score: 'Score', correctCount: 'Correct', onlyTen: 'Add exactly 10 questions to publish the game.', questionPlaceholder: 'Example: What does HTML stand for?', topicPlaceholder: 'Example: English grammar, algebra, Python…', titlePlaceholder: 'Give this quiz a name', lobbyTitle: 'Join DR Live Quiz', return: 'Leave room', aiNotice: 'AI generation is not active here; no generated content will be claimed. Your reviewed questions are saved before the room starts.' },
  uz: { brand: 'DR LIVE QUIZ', tagline: 'Birga o‘rganing, har savolda bir qadam.', create: 'Jonli o‘yin yaratish', join: 'O‘yinga qo‘shilish', reconnect: 'Xonaga qayta ulanish', title: 'O‘yin nomi', topic: 'O‘quv mavzusi', seconds: 'Har savol uchun soniya', build: '10 ta savol tuzing', provider: 'AI savol provayderi sozlanmagan. Xona yaratishdan oldin o‘z savollaringizni kiriting va tekshiring.', q: 'Savol', prompt: 'Savol matnini yozing', option: 'Javob', correct: 'To‘g‘ri javob', why: 'Javobdan keyin ko‘rsatiladigan izoh', publish: 'Xona yaratish va PIN olish', creating: 'Yaratilmoqda…', pin: 'O‘yin PIN-kodi', nickname: 'Taxallus', enterPin: '8 belgili PIN-kodni kiriting', joinNow: 'Kutish xonasiga kirish', joining: 'Ulanmoqda…', resume: 'Qayta ulanish', back: 'Orqaga', waiting: 'Kutish xonasi', players: 'O‘yinchilar', start: 'O‘yinni boshlash', end: 'O‘yinni yakunlash', share: 'Ulanish havolasini ulashish', copied: 'Havola nusxalandi', lobbyInfo: 'O‘yinchilar PIN yoki havola bilan kiradi. Xona uch soatdan keyin yopiladi.', question: 'Savol', next: 'Keyingi savol tez orada boshlanadi', reveal: 'To‘g‘ri javob', yourAnswer: 'Javobingiz qabul qilindi.', right: 'To‘g‘ri', wrong: 'Bu safar emas', points: 'ball', leaderboard: 'Reyting', winner: 'G‘olib', complete: 'O‘yin yakunlandi', host: 'Boshlovchi oynasi', player: 'O‘yinchi oynasi', answered: 'javob berdi', timer: 'Qolgan vaqt', error: 'Xatolik yuz berdi. Qayta urinib ko‘ring.', live: 'Jonli aloqa ulandi', reconnecting: 'Jonli xonaga ulanmoqda…', score: 'Ball', correctCount: 'To‘g‘ri', onlyTen: 'O‘yinni e’lon qilish uchun aynan 10 ta savol kiriting.', questionPlaceholder: 'Masalan: HTML nimani anglatadi?', topicPlaceholder: 'Masalan: ingliz tili grammatikasi, algebra, Python…', titlePlaceholder: 'Testga nom bering', lobbyTitle: 'DR Live Quiz’ga qo‘shiling', return: 'Xonadan chiqish', aiNotice: 'AI savol yaratish hozir faol emas; yaratilgan deb ko‘rsatilmaydi. Tekshirilgan savollaringiz xona boshlanishidan oldin saqlanadi.' },
  ru: { brand: 'DR LIVE QUIZ', tagline: 'Учитесь вместе, вопрос за вопросом.', create: 'Создать игру', join: 'Присоединиться к игре', reconnect: 'Переподключиться к комнате', title: 'Название игры', topic: 'Тема обучения', seconds: 'Секунд на вопрос', build: 'Создайте 10 вопросов', provider: 'Провайдер ИИ-вопросов не настроен. Добавьте и проверьте вопросы перед созданием комнаты.', q: 'Вопрос', prompt: 'Введите текст вопроса', option: 'Ответ', correct: 'Правильный ответ', why: 'Пояснение после ответа', publish: 'Создать комнату и получить PIN', creating: 'Создание…', pin: 'PIN игры', nickname: 'Псевдоним', enterPin: 'Введите PIN из 8 символов', joinNow: 'Войти в комнату ожидания', joining: 'Подключение…', resume: 'Переподключиться', back: 'Назад', waiting: 'Комната ожидания', players: 'Игроки', start: 'Начать игру', end: 'Завершить игру', share: 'Поделиться ссылкой', copied: 'Ссылка скопирована', lobbyInfo: 'Игроки могут войти по PIN или ссылке. Комната закроется через три часа.', question: 'Вопрос', next: 'Следующий вопрос скоро начнётся', reveal: 'Правильный ответ', yourAnswer: 'Ваш ответ принят.', right: 'Верно', wrong: 'В этот раз нет', points: 'баллов', leaderboard: 'Таблица лидеров', winner: 'Победитель', complete: 'Игра завершена', host: 'Окно ведущего', player: 'Окно игрока', answered: 'ответили', timer: 'Осталось', error: 'Произошла ошибка. Попробуйте ещё раз.', live: 'Связь установлена', reconnecting: 'Подключение к комнате…', score: 'Счёт', correctCount: 'Верно', onlyTen: 'Для публикации игры добавьте ровно 10 вопросов.', questionPlaceholder: 'Например: Что означает HTML?', topicPlaceholder: 'Например: грамматика английского, алгебра, Python…', titlePlaceholder: 'Название викторины', lobbyTitle: 'Присоединиться к DR Live Quiz', return: 'Покинуть комнату', aiNotice: 'ИИ-генерация вопросов не настроена. Добавьте и проверьте вопросы до начала комнаты.' }
} as const;

export function LiveQuizModule({ standalone = false }: { standalone?: boolean }) {
  const { language } = useLocale();
  const t = copy[language];
  const [mode, setMode] = useState<'home' | 'create' | 'join' | 'room'>(standalone ? 'join' : 'home');
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [seconds, setSeconds] = useState(20);
  const [questions, setQuestions] = useState<DraftQuestion[]>(() => Array.from({ length: 10 }, blankQuestion));
  const [pin, setPin] = useState('');
  const [joinPin, setJoinPin] = useState(() => new URLSearchParams(window.location.search).get('pin')?.toUpperCase() ?? '');
  const [nickname, setNickname] = useState('');
  const [token, setToken] = useState<string>();
  const [snapshot, setSnapshot] = useState<LiveQuizSnapshot | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [sentQuestion, setSentQuestion] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const roomPin = snapshot?.room.pin ?? pin;
  const remaining = snapshot?.room.endsAt ? Math.max(0, Math.ceil((new Date(snapshot.room.endsAt).getTime() - Date.now()) / 1000)) : 0;

  useEffect(() => {
    if (!roomPin || mode !== 'room') return;

    const controller = new AbortController();
    let retryDelay = 500;
    let live = true;

    const connect = async () => {
      while (live && !controller.signal.aborted) {
        try {
          const response = await fetch(
            apiUrl(`/api/live-quiz/rooms/${encodeURIComponent(roomPin)}/events`),
            {
              credentials: 'include',
              headers: token ? { Authorization: `Bearer ${token}` } : undefined,
              signal: controller.signal
            }
          );

          if (!response.ok || !response.body) throw new Error(t.error);

          setConnected(true);
          retryDelay = 500;

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (live) {
            const { value, done } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const chunks = buffer.split('\n\n');
            buffer = chunks.pop() ?? '';

            for (const chunk of chunks) {
              const line = chunk.split('\n').find((part) => part.startsWith('data:'));
              if (!line) continue;

              const data = JSON.parse(line.slice(5).trim()) as LiveQuizSnapshot | { error: string };

              if ('error' in data) {
                setError(data.error);
                live = false;
                break;
              }

              setSnapshot(data);
              if (data.room.status === 'COMPLETED') live = false;
            }
          }
        } catch {
          if (!controller.signal.aborted) setConnected(false);
        }

        if (live && !controller.signal.aborted) {
          setConnected(false);
          await new Promise((resolve) => window.setTimeout(resolve, retryDelay));
          retryDelay = Math.min(5000, retryDelay * 2);
        }
      }
    };

    void connect();
    return () => {
      live = false;
      controller.abort();
    };
  }, [roomPin, mode, token, t.error]);

  useEffect(() => {
    if (!snapshot?.room.endsAt || snapshot.room.status !== 'QUESTION') return;
    const timer = window.setInterval(() => setSnapshot((current) => current ? { ...current, room: { ...current.room } } : current), 250);
    return () => window.clearInterval(timer);
  }, [snapshot?.room.endsAt, snapshot?.room.status]);

  useEffect(() => {
    setSentQuestion(null);
  }, [snapshot?.room.questionIndex]);

  const connectToRoom = async (code: string, playerToken?: string) => {
    setError('');
    setBusy(true);
    try {
      const room = await api.liveQuizRoom(code.trim().toUpperCase(), playerToken);
      setPin(code.trim().toUpperCase());
      setToken(playerToken);
      setSnapshot(room);
      setMode('room');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.error);
    } finally {
      setBusy(false);
    }
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.createLiveQuiz({ title, topic, timeLimitSeconds: seconds, questions });
      setPin(result.room.pin);
      setToken(undefined);
      setSnapshot(null);
      setMode('room');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.error);
    } finally {
      setBusy(false);
    }
  };

  const join = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.joinLiveQuiz(joinPin.trim().toUpperCase(), nickname);
      sessionStorage.setItem(`dr-live-quiz:${result.pin}`, result.token);
      await connectToRoom(result.pin, result.token);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.error);
      setBusy(false);
    }
  };

  const resume = () => {
    const code = joinPin.trim().toUpperCase();
    const savedToken = sessionStorage.getItem(`dr-live-quiz:${code}`) ?? undefined;
    void connectToRoom(code, savedToken);
  };

  const answer = async (optionIndex: number) => {
    if (!roomPin || !token || !snapshot || sentQuestion === snapshot.room.questionIndex) return;
    setBusy(true);
    setError('');
    try {
      await api.answerLiveQuiz(roomPin, token, optionIndex);
      setSentQuestion(snapshot.room.questionIndex);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t.error);
    } finally {
      setBusy(false);
    }
  };

  const copyJoin = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/live-quiz/join?pin=${snapshot?.room.pin ?? pin}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(t.error);
    }
  };

  const leave = () => {
    setSnapshot(null);
    setPin('');
    setToken(undefined);
    setMode(standalone ? 'join' : 'home');
    setError('');
  };

  const updateQuestion = (index: number, change: Partial<DraftQuestion>) =>
    setQuestions((previous) => previous.map((question, current) => current === index ? { ...question, ...change } : question));

  return <section className={`live-quiz ${standalone ? 'live-quiz-standalone' : ''}`}>
    {mode === 'home' && <>
      <div className="live-quiz-hero">
        <div className="live-quiz-orb"><Radio size={24} /></div>
        <div><span className="eyebrow">DR · REAL-TIME LEARNING</span><h2>{t.brand}</h2><p>{t.tagline}</p></div>
        <span className="live-badge"><i /> LIVE</span>
      </div>
      <div className="live-quiz-actions">
        <button className="live-quiz-action" onClick={() => setMode('create')}><span><Plus /></span><strong>{t.create}</strong><small>{t.build}</small></button>
        <button className="live-quiz-action" onClick={() => setMode('join')}><span><Users /></span><strong>{t.join}</strong><small>{t.lobbyInfo}</small></button>
      </div>
    </>}

    {mode === 'create' && <>
      <button className="text-button" onClick={() => setMode('home')}><ArrowLeft size={15} />{t.back}</button>
      <header className="live-quiz-title"><span className="eyebrow">DR LIVE QUIZ · HOST</span><h2>{t.create}</h2><p>{t.aiNotice}</p></header>
      <form onSubmit={create} className="live-quiz-form">
        <div className="live-quiz-settings">
          <label>{t.title}<input required minLength={3} maxLength={80} value={title} placeholder={t.titlePlaceholder} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>{t.topic}<input required minLength={2} maxLength={100} value={topic} placeholder={t.topicPlaceholder} onChange={(event) => setTopic(event.target.value)} /></label>
          <label>{t.seconds}<select value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>{[10, 15, 20, 30, 45, 60, 90].map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        </div>
        <div className="live-quiz-notice"><Sparkles size={17} /><span>{t.provider}</span></div>
        <h3>{t.build}</h3>
        <div className="live-question-editor">
          {questions.map((question, questionIndex) => <fieldset className="live-question-card" key={questionIndex}>
            <legend>{t.q} {questionIndex + 1} / 10</legend>
            <label>{t.prompt}<input required minLength={5} maxLength={500} value={question.prompt} onChange={(event) => updateQuestion(questionIndex, { prompt: event.target.value })} placeholder={t.questionPlaceholder} /></label>
            <div className="live-option-grid">
              {question.options.map((option, optionIndex) => <label className={question.correctIndex === optionIndex ? 'is-correct' : ''} key={optionIndex}>
                <input type="radio" aria-label={`${t.correct} ${optionIndex + 1} (${t.q} ${questionIndex + 1})`} checked={question.correctIndex === optionIndex} onChange={() => updateQuestion(questionIndex, { correctIndex: optionIndex })} />
                <span>{t.option} {optionIndex + 1}</span>
                <input required maxLength={160} value={option} onChange={(event) => {
                  const options = [...question.options] as DraftQuestion['options'];
                  options[optionIndex] = event.target.value;
                  updateQuestion(questionIndex, { options });
                }} />
              </label>)}
            </div>
            <label>{t.why}<input required minLength={1} maxLength={800} value={question.explanation} onChange={(event) => updateQuestion(questionIndex, { explanation: event.target.value })} /></label>
          </fieldset>)}
        </div>
        {error && <p role="alert" className="alert-error">{error}</p>}
        <button className="button button-primary" disabled={busy}>{busy ? t.creating : t.publish}</button>
      </form>
    </>}

    {mode === 'join' && <>
      <button className="text-button" onClick={() => setMode(standalone ? 'join' : 'home')}><ArrowLeft size={15} />{t.back}</button>
      <header className="live-quiz-title"><span className="eyebrow">{t.brand}</span><h2>{standalone ? t.lobbyTitle : t.join}</h2></header>
      <form className="live-join-form" onSubmit={join}>
        <label>{t.pin}<input required minLength={8} maxLength={8} autoCapitalize="characters" value={joinPin} placeholder={t.enterPin} onChange={(event) => setJoinPin(event.target.value.toUpperCase())} /></label>
        <label>{t.nickname}<input required minLength={2} maxLength={24} value={nickname} placeholder={t.nickname} onChange={(event) => setNickname(event.target.value)} /></label>
        {error && <p role="alert" className="alert-error">{error}</p>}
        <button className="button button-primary" disabled={busy}>{busy ? t.joining : t.joinNow}<ArrowLeft className="live-join-arrow" size={16} /></button>
        <button type="button" className="button button-secondary" disabled={busy || joinPin.length !== 8} onClick={resume}>{t.resume}</button>
      </form>
    </>}

    {mode === 'room' && <>
      {!snapshot ? <p role="status" className="live-connecting">{connected ? t.live : t.reconnecting}</p> : <>
        <div className="live-room-head"><button className="text-button" onClick={leave}><X size={15} />{t.return}</button><span className="live-badge"><i />{connected ? t.live : t.reconnecting}</span></div>
        <div className="live-room-title">
          <div><span className="eyebrow">{snapshot.room.topic} · {snapshot.role === 'host' ? t.host : t.player}</span><h2>{snapshot.room.title}</h2></div>
          {snapshot.role === 'host' && snapshot.room.status === 'LOBBY' && <div className="live-pin"><small>{t.pin}</small><strong>{snapshot.room.pin}</strong><button className="button button-secondary" onClick={() => void copyJoin()}><Link2 size={15} />{copied ? t.copied : t.share}</button></div>}
        </div>
        {snapshot.room.status === 'LOBBY' ? <div className="live-lobby">
          <div className="live-lobby-head"><div><h3>{t.waiting}</h3><p>{t.lobbyInfo}</p></div><strong><Users size={18} />{snapshot.room.playerCount}</strong></div>
          <div className="live-player-grid">{snapshot.players.length ? snapshot.players.map((player) => <div className="live-player-chip" key={player.id}><span>{player.nickname.slice(0, 1).toUpperCase()}</span>{player.nickname}</div>) : <p>{t.players}: 0</p>}</div>
          {snapshot.role === 'host' && <button className="button button-primary" disabled={!snapshot.room.playerCount || busy} onClick={async () => {
            setBusy(true);
            try { setSnapshot(await api.startLiveQuiz(snapshot.room.pin)); }
            catch (caught) { setError(caught instanceof Error ? caught.message : t.error); }
            finally { setBusy(false); }
          }}>{t.start}<ArrowLeft className="live-join-arrow" size={16} /></button>}
        </div> : <>
          <div className="live-progress-row">
            <span>{snapshot.room.status === 'COMPLETED' ? t.complete : `${t.question} ${snapshot.room.questionIndex + 1} / 10`}</span>
            {snapshot.room.status === 'QUESTION' && <strong>{t.timer}: {remaining}s</strong>}
            {snapshot.role === 'host' && snapshot.room.status !== 'COMPLETED' && <button className="button button-secondary" onClick={() => void api.endLiveQuiz(snapshot.room.pin).then(setSnapshot).catch((caught) => setError(caught instanceof Error ? caught.message : t.error))}>{t.end}</button>}
          </div>
          {snapshot.room.status === 'QUESTION' && snapshot.question && <article className="live-current-question">
            <div className="live-big-timer">{remaining}</div>
            <span className="eyebrow">{snapshot.room.topic} · {snapshot.room.questionIndex + 1}/10</span>
            <h2>{snapshot.question.prompt}</h2>
            <div className="live-answer-grid">
              {snapshot.question.options.map((option, index) => <button key={index} className={`live-answer-card live-answer-${index}`} disabled={snapshot.role === 'host' || Boolean(snapshot.myAnswer) || sentQuestion === snapshot.room.questionIndex || remaining === 0 || busy} onClick={() => void answer(index)}>
                <span>{String.fromCharCode(65 + index)}</span>{option}{snapshot.myAnswer?.optionIndex === index && <Check size={20} />}
              </button>)}
            </div>
            {snapshot.role === 'player' && (snapshot.myAnswer || sentQuestion === snapshot.room.questionIndex) && <p className="live-answer-locked">{t.yourAnswer}</p>}
            <small>{snapshot.room.answerCount} {t.answered}</small>
          </article>}
          {snapshot.room.status === 'REVEAL' && snapshot.question && <article className="live-reveal">
            <div className="live-reveal-icon"><Check /></div><span className="eyebrow">{t.reveal}</span><h2>{snapshot.question.options[snapshot.question.correctIndex ?? 0]}</h2><p>{snapshot.question.explanation}</p>
            {snapshot.role === 'player' && snapshot.myAnswer && <strong>{snapshot.myAnswer.correct ? t.right : t.wrong} · +{snapshot.myAnswer.points} {t.points}</strong>}
            <Leaderboard title={t.leaderboard} players={snapshot.leaderboard} />
          </article>}
          {snapshot.room.status === 'COMPLETED' && <div className="live-final">
            <div className="live-reveal-icon"><Crown /></div><span className="eyebrow">{t.complete}</span>
            <h2>{snapshot.leaderboard[0] ? `${t.winner}: ${snapshot.leaderboard[0].nickname}` : t.complete}</h2>
            <Leaderboard title={t.leaderboard} players={snapshot.leaderboard} />
          </div>}
        </>}
        {error && <p role="alert" className="alert-error">{error}</p>}
      </>}
    </>}
  </section>;
}

function Leaderboard({ title, players }: { title: string; players: LiveQuizSnapshot['leaderboard'] }) {
  const { language } = useLocale();
  const t = copy[language];

  return <section className="live-leaderboard">
    <h3>{title}</h3>
    {players.length ? players.map((player, index) => <div className={`live-rank-row ${index === 0 ? 'top-rank' : ''}`} key={player.id}>
      <span className="live-rank-index">{index === 0 ? <Crown size={15} /> : index + 1}</span>
      <strong>{player.nickname}</strong>
      <span>{player.correctCount} {t.correctCount}</span>
      <b>{player.score.toLocaleString()} {t.points}</b>
    </div>) : <p>—</p>}
  </section>;
}
