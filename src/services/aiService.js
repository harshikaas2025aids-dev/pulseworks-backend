import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

function isConfiguredKey(key) {
  return Boolean(key && !key.startsWith('your_') && key.trim().length > 10);
}

function getActiveProvider() {
  const hasGemini = isConfiguredKey(env.ai.geminiApiKey);
  const hasOpenAI = isConfiguredKey(env.ai.openaiApiKey);

  if (env.ai.provider === 'openai' && hasOpenAI) return 'openai';
  if (env.ai.provider === 'gemini' && hasGemini) return 'gemini';
  if (hasGemini) return 'gemini';
  if (hasOpenAI) return 'openai';

  throw new AppError(
    'AI provider is not configured. Set GEMINI_API_KEY or OPENAI_API_KEY in backend/.env.',
    503
  );
}

async function callGemini(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    env.ai.geminiModel
  )}:generateContent?key=${encodeURIComponent(env.ai.geminiApiKey)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 450,
      },
    }),
    signal: AbortSignal.timeout(20000),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errMsg = data?.error?.message || `Gemini API returned status ${response.status}`;
    throw new AppError(`AI summary error: ${errMsg}`, 502);
  }

  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || '')
    .join('')
    .trim();

  if (!text) {
    throw new AppError('AI service returned an empty response.', 502);
  }

  return { text, provider: 'gemini', model: env.ai.geminiModel };
}

async function callOpenAI(prompt) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.ai.openaiApiKey}`,
    },
    body: JSON.stringify({
      model: env.ai.openaiModel,
      temperature: 0.2,
      max_tokens: 450,
      messages: [
        {
          role: 'system',
          content:
            'You are PulseWorks AI, a concise and accurate enterprise project assistant. Never fabricate facts.',
        },
        { role: 'user', content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(20000),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errMsg = data?.error?.message || `OpenAI API returned status ${response.status}`;
    throw new AppError(`AI service error: ${errMsg}`, 502);
  }

  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new AppError('AI service returned an empty response.', 502);
  }

  return { text, provider: 'openai', model: env.ai.openaiModel };
}

async function generateText(prompt) {
  const provider = getActiveProvider();
  return provider === 'openai' ? callOpenAI(prompt) : callGemini(prompt);
}

export async function summarizeTaskContent({ title, description, priority, status, dueDate }) {
  if (!description || description.trim().length < 10) {
    throw new AppError('Task description is too short to summarize. Add at least 10 characters.', 400);
  }

  const prompt = [
    'Summarize the following enterprise task into 2-3 clear sentences plus up to 3 concise action bullets.',
    'Stay strictly grounded in the provided task text without inventing details.',
    '',
    `Title: ${title}`,
    `Priority: ${priority}`,
    `Status: ${status}`,
    `Due Date: ${dueDate ? new Date(dueDate).toISOString().split('T')[0] : 'Not set'}`,
    `Description: ${description}`,
  ].join('\n');

  return generateText(prompt);
}

export async function answerFromAuthorizedDocuments({ taskTitle, documents, question }) {
  if (!documents || documents.length === 0) {
    return {
      answer:
        'No attachments are uploaded on this task yet. Upload a PDF document first to ask document-grounded questions.',
      sources: [],
      provider: 'system',
      model: 'none',
    };
  }

  const usableDocs = documents.filter(
    (doc) => doc.extractedText && doc.extractedText.trim().length > 0 && !doc.extractedText.startsWith('[Image file attached:')
  );

  if (usableDocs.length === 0) {
    return {
      answer:
        'The attached files do not contain extractable text (for example, image-only uploads or scanned PDFs without embedded text). Please upload a text-based PDF to query document contents without fabrication.',
      sources: documents.map((d) => ({
        name: d.originalName,
        url: d.url,
        excerpt: 'No extractable text available.',
      })),
      provider: 'system',
      model: 'none',
    };
  }

  const docContext = usableDocs
    .map(
      (doc, idx) =>
        `[Document ${idx + 1}: ${doc.originalName}]\n${doc.extractedText.slice(0, 6000)}`
    )
    .join('\n\n---\n\n');

  const prompt = [
    'You are answering a question strictly from the authorized task documents below.',
    'RULES:',
    '1. ONLY use facts explicitly present in the provided documents.',
    '2. NEVER fabricate, guess, or extrapolate missing facts.',
    '3. If the documents do not contain the answer, reply clearly: "The uploaded documents do not contain information to answer this question."',
    '4. Reference the document name(s) you used.',
    '',
    `Task: ${taskTitle}`,
    `Question: ${question}`,
    '',
    'Authorized Documents:',
    docContext,
  ].join('\n');

  const result = await generateText(prompt);

  const sources = usableDocs.map((doc) => ({
    name: doc.originalName,
    url: doc.url,
    excerpt: `${doc.extractedText.slice(0, 180)}${doc.extractedText.length > 180 ? '...' : ''}`,
  }));

  return {
    answer: result.text,
    sources,
    provider: result.provider,
    model: result.model,
  };
}
