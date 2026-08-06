import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';

const app = new Hono();

// Read env vars from process.env (works on Vercel)
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
const SESSION_SECRET = process.env.SESSION_SECRET || 'supersecret123';
const LLM_BASE_URL = process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1';
const LLM_API_KEY = process.env.LLM_API_KEY || '';
const LLM_MODEL = process.env.LLM_MODEL || 'llama-3.3-70b-versatile';
const LLM_MAX_TOKENS = Number(process.env.LLM_MAX_TOKENS) || 1000;
const API_ACCESS_TOKEN = process.env.API_ACCESS_TOKEN || '';
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS) || 60000;
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX) || 30;

// In-memory stores (replace with DB in production)
const orgProfiles = new Map();
const goalsStore = new Map();
const shortlistEntriesStore = new Map();
const signalsStore = new Map();
const outreachSequencesStore = new Map();
const interactionsStore = new Map();

// Middleware to check if user is logged in
const isAuthenticated = async (c, next) => {
  const session = getCookie(c, 'cia_session');
  if (session === 'loggedIn') {
    return await next();
  }
  return c.redirect('/login');
};

// Require a bearer token for API calls
const requireAuth = async (c, next) => {
  if (!API_ACCESS_TOKEN) return await next();
  
  const authHeader = c.req.header('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  
  if (token !== API_ACCESS_TOKEN) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  return await next();
};

// In-memory per-IP rate limiter (Best-effort in Workers)
const rateBuckets = new Map();
const rateLimit = async (c, next) => {
  const ip = c.req.header('cf-connecting-ip') || 'unknown';
  
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  
  if (!bucket || now >= bucket.reset) {
    rateBuckets.set(ip, { count: 1, reset: now + RATE_LIMIT_WINDOW_MS });
    return await next();
  }
  
  if (bucket.count >= RATE_LIMIT_MAX) {
    const retryAfter = Math.ceil((bucket.reset - now) / 1000);
    c.header('Retry-After', String(retryAfter));
    return c.json({ error: 'Too many requests' }, 429);
  }
  
  bucket.count += 1;
  return await next();
};

// LLM Helper
async function chatCompletion(messages) {
  const upstream = await fetch(`${LLM_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${LLM_API_KEY}`,
    },
    body: JSON.stringify({ model: LLM_MODEL, max_tokens: LLM_MAX_TOKENS, messages }),
  });

  const data = await upstream.json();
  if (!upstream.ok) return { status: upstream.status, data };
  
  const text = data.choices?.[0]?.message?.content ?? '';
  return { status: 200, data: { content: [{ type: 'text', text }] } };
}

// Auth routes
app.get('/login', (c) => {
  return c.redirect('/login.html');
});

app.post('/login', async (c) => {
  const body = await c.req.parseBody();
  const username = body.username;
  const password = body.password;

  if (username === ADMIN_USER && password === ADMIN_PASS) {
    setCookie(c, 'cia_session', 'loggedIn', {
      path: '/',
      httpOnly: true,
      maxAge: 3600,
      secure: true,
    });
    return c.redirect('/');
  }
  return c.redirect('/login.html?error=1');
});

app.get('/logout', (c) => {
  deleteCookie(c, 'cia_session');
  return c.redirect('/login');
});

// Main page
app.get('/', isAuthenticated, (c) => {
  return c.redirect('/Claude Apps and Websites.html');
});

// API routes
app.post('/api/brain', isAuthenticated, rateLimit, requireAuth, async (c) => {
  if (!LLM_API_KEY) {
    return c.json({ error: 'Server is missing LLM_API_KEY' }, 500);
  }

  const body = await c.req.json();
  const { system, messages } = body || {};

  if (!Array.isArray(messages) || messages.length === 0) {
    return c.json({ error: 'messages[] is required' }, 400);
  }

  const chatMessages = system ? [{ role: 'system', content: system }, ...messages] : messages;
  
  try {
    const { status, data } = await chatCompletion(chatMessages);
    return c.json(data, status);
  } catch (e) {
    return c.json({ error: 'Upstream request failed', detail: String(e) }, 502);
  }
});

app.post('/api/deployments', isAuthenticated, rateLimit, requireAuth, async (c) => {
  if (!LLM_API_KEY) {
    return c.json({ error: 'Server is missing LLM_API_KEY' }, 500);
  }

  const body = await c.req.json();
  const { agent, environment_id, initial_events, name } = body || {};

  if (!agent || !environment_id || !name || !Array.isArray(initial_events) || initial_events.length === 0) {
    return c.json({
      error: 'agent, environment_id, name, and a non-empty initial_events[] are required',
    }, 400);
  }

  const eventMessages = initial_events.map((ev) => ({
    role: ev.type === 'assistant.message' ? 'assistant' : 'user',
    content: Array.isArray(ev.content)
      ? ev.content.map((part) => part.text ?? '').join('')
      : String(ev.content ?? ''),
  }));

  const messages = [
    { role: 'system', content: `You are the "${name}" agent (${agent}) running in environment ${environment_id}.` },
    ...eventMessages,
  ];

  try {
    const { status, data } = await chatCompletion(messages);
    return c.json(data, status);
  } catch (e) {
    return c.json({ error: 'Upstream request failed', detail: String(e) }, 502);
  }
});

// News feed proxy - fetches Google News RSS and returns JSON
let newsCache = { items: [], fetchedAt: 0 };
const NEWS_CACHE_TTL = 300_000; // 5 min
const NEWS_SOURCES = [
  'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en',
  'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en',
];

app.get('/api/news', isAuthenticated, async (c) => {
  const now = Date.now();
  if (newsCache.items.length > 0 && now - newsCache.fetchedAt < NEWS_CACHE_TTL) {
    return c.json({ articles: newsCache.items });
  }

  for (const url of NEWS_SOURCES) {
    try {
      const res = await fetch(url);
      const xml = await res.text();
      const items = [];
      const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
      let match;
      while ((match = itemRegex.exec(xml)) !== null) {
        const item = match[1];
        const title = (item.match(/<title>(.*?)<\/title>/)?.[1] || '').replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').trim();
        const link = item.match(/<link>(.*?)<\/link>/)?.[1] || '';
        const pubDate = item.match(/<pubDate>(.*?)<\/pubDate>/)?.[1] || '';
        const source = (item.match(/<source.*?>(.*?)<\/source>/)?.[1] || 'Google News').trim();
        const description = (item.match(/<description>(.*?)<\/description>/)?.[1] || '').replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '').trim();
        if (title) {
          const age = pubDate ? Math.floor((now - new Date(pubDate).getTime()) / 3600000) : 0;
          const timeLabel = age < 1 ? 'Just now' : age < 24 ? `${age}h ago` : `${Math.floor(age/24)}d ago`;
          items.push({ title, source, time: timeLabel, link, description: description.slice(0, 200) });
        }
      }
      if (items.length > 0) {
        newsCache = { items: items.slice(0, 20), fetchedAt: now };
        return c.json({ articles: newsCache.items });
      }
    } catch (e) {
      console.error('News fetch error:', e.message);
    }
  }
// Fallback: return cache if stale or empty
if (newsCache.items.length > 0) {
  return c.json({ articles: newsCache.items, stale: true });
}
return c.json({ articles: [], error: 'Unable to fetch news' });
});

// ============================================================================
// ORG PROFILE ENDPOINTS
// ============================================================================
app.get('/api/org-profile', isAuthenticated, async (c) => {
  const userId = 'default'; // Replace with actual user ID from session
  const profile = orgProfiles.get(userId) || {
    company: '',
    industry: '',
    founded: '',
    hq: '',
    teamSize: '',
    stage: '',
    totalRaised: '',
    investors: '',
    revenue: '',
    competitors: '',
  };
  return c.json(profile);
});

app.put('/api/org-profile', isAuthenticated, async (c) => {
  const userId = 'default';
  const body = await c.req.json();
  orgProfiles.set(userId, body);
  return c.json({ success: true, profile: body });
});

// ============================================================================
// GOALS ENDPOINTS
// ============================================================================
app.get('/api/goals', isAuthenticated, async (c) => {
  const goals = Array.from(goalsStore.values());
  return c.json(goals);
});

app.get('/api/goals/:id', isAuthenticated, async (c) => {
  const id = c.req.param('id');
  const goal = goalsStore.get(id);
  if (!goal) return c.json({ error: 'Goal not found' }, 404);
  return c.json(goal);
});

app.post('/api/goals', isAuthenticated, async (c) => {
  const body = await c.req.json();
  const goal = {
    id: `g-${Date.now()}`,
    ...body,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  goalsStore.set(goal.id, goal);
  return c.json(goal, 201);
});

app.put('/api/goals/:id', isAuthenticated, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const existing = goalsStore.get(id);
  if (!existing) return c.json({ error: 'Goal not found' }, 404);
  const goal = { ...existing, ...body, updatedAt: new Date().toISOString() };
  goalsStore.set(id, goal);
  return c.json(goal);
});

app.delete('/api/goals/:id', isAuthenticated, async (c) => {
  const id = c.req.param('id');
  goalsStore.delete(id);
  return c.json({ success: true });
});

// ============================================================================
// SHORTLIST ENTRIES ENDPOINTS
// ============================================================================
app.get('/api/shortlist-entries', isAuthenticated, async (c) => {
  const entries = Array.from(shortlistEntriesStore.values());
  return c.json(entries);
});

app.post('/api/shortlist-entries', isAuthenticated, async (c) => {
  const body = await c.req.json();
  const entry = {
    id: `se-${Date.now()}`,
    ...body,
    createdAt: new Date().toISOString(),
    stageHistory: [{ stage: body.pipelineStage, enteredAt: new Date().toISOString() }],
  };
  shortlistEntriesStore.set(entry.id, entry);
  return c.json(entry, 201);
});

app.put('/api/shortlist-entries/:id', isAuthenticated, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const existing = shortlistEntriesStore.get(id);
  if (!existing) return c.json({ error: 'Entry not found' }, 404);
  const entry = { ...existing, ...body };
  if (body.pipelineStage && body.pipelineStage !== existing.pipelineStage) {
    entry.stageHistory = [
      ...(existing.stageHistory || []),
      { stage: body.pipelineStage, enteredAt: new Date().toISOString() },
    ];
  }
  shortlistEntriesStore.set(id, entry);
  return c.json(entry);
});

// ============================================================================
// SIGNALS ENDPOINTS
// ============================================================================
app.get('/api/signals', isAuthenticated, async (c) => {
  const signals = Array.from(signalsStore.values());
  return c.json(signals);
});

app.post('/api/signals', isAuthenticated, async (c) => {
  const body = await c.req.json();
  const signal = {
    id: `s-${Date.now()}`,
    ...body,
    status: 'new',
    createdAt: new Date().toISOString(),
    firstSeenAt: new Date().toISOString(),
  };
  signalsStore.set(signal.id, signal);
  return c.json(signal, 201);
});

app.put('/api/signals/:id', isAuthenticated, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const existing = signalsStore.get(id);
  if (!existing) return c.json({ error: 'Signal not found' }, 404);
  const signal = { ...existing, ...body, updatedAt: new Date().toISOString() };
  signalsStore.set(id, signal);
  return c.json(signal);
});

// ============================================================================
// INTERACTIONS ENDPOINTS (for voice capture, email, calendar, etc.)
// ============================================================================
app.get('/api/interactions', isAuthenticated, async (c) => {
  const interactions = Array.from(interactionsStore.values());
  return c.json(interactions);
});

app.post('/api/interactions', isAuthenticated, async (c) => {
  const body = await c.req.json();
  const interaction = {
    id: `i-${Date.now()}`,
    ...body,
    date: body.date || new Date().toISOString(),
    capturedVia: body.capturedVia || 'manual',
  };
  interactionsStore.set(interaction.id, interaction);
  return c.json(interaction, 201);
});

// ============================================================================
// VOICE CAPTURE ENDPOINT (transcribe and extract structure)
// ============================================================================
app.post('/api/capture/voice', isAuthenticated, rateLimit, async (c) => {
  const body = await c.req.json();
  const { audio, contactNameGuess } = body;

  if (!audio) {
    return c.json({ error: 'Audio data is required' }, 400);
  }

  try {
    const transcript = await transcribeAudio(audio);
    const extracted = extractStructureFromTranscript(transcript, contactNameGuess);
    
    const interaction = {
      id: `i-${Date.now()}`,
      type: 'voice-capture',
      capturedVia: 'voice-quick-capture',
      date: new Date().toISOString(),
      note: transcript,
      ...extracted,
    };
    interactionsStore.set(interaction.id, interaction);

    return c.json({ success: true, interaction, extracted });
  } catch (e) {
    return c.json({ error: 'Voice capture failed', detail: String(e) }, 500);
  }
});

// Helper: Mock transcription (replace with real API call)
async function transcribeAudio(audio) {
  if (!LLM_API_KEY) {
    throw new Error('Missing LLM_API_KEY for transcription');
  }
  const response = await fetch(`${LLM_BASE_URL}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${LLM_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'whisper-1',
      audio: audio,
    }),
  });
  const data = await response.json();
  return data.text || audio.toString().slice(0, 500);
}

// Helper: Extract structure from transcript (contact name, facts, next steps)
function extractStructureFromTranscript(transcript, contactNameGuess) {
  const contacts = Array.from(interactionsStore.values())
    .filter((i) => i.type === 'contact')
    .map((i) => i.contactName);

  const matchedContact = contacts.find((name) =>
    transcript.toLowerCase().includes(name.toLowerCase())
  );

  return {
    contactNameGuess: matchedContact || contactNameGuess || '',
    extractedFacts: extractFacts(transcript),
    impliedNextStep: extractNextStep(transcript),
  };
}

function extractFacts(text) {
  const facts = [];
  const patterns = [
    /(\d+ years? in \w+)/i,
    /(works at \w+)/i,
    /(based in \w+)/i,
    /(expertise in \w+)/i,
  ];
  patterns.forEach((pattern) => {
    const match = text.match(pattern);
    if (match) facts.push(match[0]);
  });
  return facts.slice(0, 3);
}

function extractNextStep(text) {
  const nextStepPatterns = [
    /(follow up|send|call|meet|connect|intro)/i,
    /(next:?\s*\w+)/i,
  ];
  for (const pattern of nextStepPatterns) {
    const match = text.match(pattern);
    if (match) return match[0];
  }
  return null;
}

export default app;
