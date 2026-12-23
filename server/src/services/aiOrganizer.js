import { renderMarkdownTranscript } from "./subtitleOrganizer.js";

const LANGUAGE_NAMES = {
  en: "English",
  hi: "Hindi",
  es: "Spanish",
  fr: "French",
  de: "German",
  ta: "Tamil",
  te: "Telugu",
  bn: "Bengali"
};

export function getLanguageLabel(code) {
  if (!code || code === "auto") return "";
  return LANGUAGE_NAMES[code.toLowerCase()] || code;
}

export function isAiConfigured(byok = null) {
  return Boolean(
    byok?.key?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.GROQ_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim()
  );
}

const STYLE_INSTRUCTIONS = {
  clean: "Format into clean, well-punctuated paragraphs preserving all spoken detail.",
  notes: "Format as detailed study notes with clear concepts, definitions, and structured explanations.",
  summary: "Condense each section into concise, high-signal bullet points.",
  actions: "Extract key takeaways, practical steps, and actionable items per section."
};

function buildPrompt(metadata, sections, targetLanguage = "en", outputStyle = "clean") {
  const sectionText = sections
    .map((s) => `[${s.startTime}${s.endTime ? ` - ${s.endTime}` : ""}] ${s.heading}\n${s.text}`)
    .join("\n\n");

  const targetLabel = getLanguageLabel(targetLanguage);
  const langInstruction = targetLabel
    ? `IMPORTANT: Write the summary, all section headings, and all section text in ${targetLabel}. If the source transcript is in another language (such as Hindi), translate it accurately into natural ${targetLabel} while preserving all meaning.`
    : "Keep the transcript in its original language.";

  const styleInstruction = STYLE_INSTRUCTIONS[outputStyle] || STYLE_INSTRUCTIONS.clean;

  return [
    "You are an expert editor and translator organizing a YouTube video transcript.",
    langInstruction,
    `Style requirement: ${styleInstruction}`,
    "Return ONLY valid JSON with this exact shape:",
    '{ "summary": "3-5 concise bullet points of key takeaways", "sections": [{ "heading": "Descriptive topic title", "startTime": "MM:SS", "endTime": "MM:SS", "text": "Formatted section content preserving all meaning without inventing facts." }] }',
    `Video title: ${metadata.title || "Unknown"}`,
    "Transcript sections:",
    sectionText.slice(0, 45000)
  ].join("\n\n");
}

function extractJson(text) {
  const cleaned = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  return JSON.parse(cleaned);
}

function resolveProvider(byok = null) {
  if (byok?.key?.trim()) {
    const p = (byok.provider || "gemini").toLowerCase();
    return { provider: p, key: byok.key.trim() };
  }
  if (process.env.GEMINI_API_KEY?.trim()) {
    return { provider: "gemini", key: process.env.GEMINI_API_KEY.trim() };
  }
  if (process.env.GROQ_API_KEY?.trim()) {
    return { provider: "groq", key: process.env.GROQ_API_KEY.trim() };
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return { provider: "openai", key: process.env.OPENAI_API_KEY.trim() };
  }
  return null;
}

async function callGemini(prompt, apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
    })
  });
  if (!res.ok) {
    throw new Error(`Gemini API error (${res.status})`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Empty Gemini response");

  const meta = data?.usageMetadata || {};
  const usage = {
    promptTokens: Number(meta.promptTokenCount || 0),
    completionTokens: Number(meta.candidatesTokenCount || 0),
    totalTokens: Number(meta.totalTokenCount || 0)
  };
  return { parsed: extractJson(text), usage };
}

async function callOpenAICompatible({ baseUrl, apiKey, model, prompt, label }) {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: prompt }]
    })
  });
  if (!res.ok) {
    throw new Error(`${label} API error (${res.status})`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error(`Empty ${label} response`);

  const u = data?.usage || {};
  const usage = {
    promptTokens: Number(u.prompt_tokens || 0),
    completionTokens: Number(u.completion_tokens || 0),
    totalTokens: Number(u.total_tokens || 0)
  };
  return { parsed: extractJson(text), usage };
}

async function invokeLlm(prompt, byok = null) {
  const resolved = resolveProvider(byok);
  if (!resolved) {
    throw new Error("No AI API key configured.");
  }
  if (resolved.provider === "gemini") {
    return callGemini(prompt, resolved.key);
  }
  if (resolved.provider === "groq") {
    return callOpenAICompatible({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: resolved.key,
      model: "llama-3.3-70b-versatile",
      prompt,
      label: "Groq"
    });
  }
  return callOpenAICompatible({
    baseUrl: "https://api.openai.com/v1",
    apiKey: resolved.key,
    model: "gpt-4o-mini",
    prompt,
    label: "OpenAI"
  });
}

/**
 * Select top-K most relevant sections across one or more videos for Q&A (RAG-lite).
 */
export function selectRelevantSections(question, items, topK = 8) {
  const terms = String(question || "")
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097f]+/)
    .filter((w) => w.length >= 3);

  const scored = [];
  for (const item of items) {
    const secs = item.sections?.length
      ? item.sections
      : [{ heading: "Transcript", startTime: "00:00", text: item.rawTranscript || "" }];

    for (const sec of secs) {
      if (!sec.text) continue;
      const hay = `${item.title || ""} ${sec.heading || ""} ${sec.text}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (hay.includes(term)) score += 1;
      }
      scored.push({
        videoTitle: item.title || "Video",
        heading: sec.heading,
        startTime: sec.startTime || "00:00",
        text: sec.text,
        score
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

/**
 * Optionally enhance sections and summary with an LLM if configured.
 * Falls back cleanly to the deterministic structured transcript on any error.
 */
export async function enhanceWithAi({
  metadata,
  sections,
  organizedTranscript,
  targetLanguage = "en",
  outputStyle = "clean",
  byok = null
}) {
  if (!isAiConfigured(byok) || !sections.length) {
    return {
      sections,
      summary: "",
      organizedTranscript,
      method: "captions",
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
    };
  }

  try {
    const prompt = buildPrompt(metadata, sections, targetLanguage, outputStyle);
    const { parsed: result, usage } = await invokeLlm(prompt, byok);

    const enhancedSections =
      Array.isArray(result.sections) && result.sections.length > 0
        ? result.sections.map((s, idx) => ({
            heading: s.heading || sections[idx]?.heading || `Section ${idx + 1}`,
            startTime: s.startTime || sections[idx]?.startTime || "00:00",
            endTime: s.endTime || sections[idx]?.endTime || "",
            startSec: sections[idx]?.startSec ?? 0,
            text: s.text || sections[idx]?.text || ""
          }))
        : sections;

    const summary = typeof result.summary === "string" ? result.summary : "";
    const markdown = renderMarkdownTranscript({
      metadata,
      sections: enhancedSections,
      summary
    });

    return {
      sections: enhancedSections,
      summary,
      organizedTranscript: markdown,
      method: "captions+ai",
      usage
    };
  } catch (err) {
    console.warn("AI organization fallback:", err.message);
    return {
      sections,
      summary: "",
      organizedTranscript,
      method: "captions",
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
    };
  }
}

export async function answerQuestionOverTranscript({
  question,
  items = [],
  byok = null
}) {
  if (!isAiConfigured(byok)) {
    throw new Error(
      "Configure GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in server/.env (or add your own key in the UI) to use Q&A."
    );
  }

  const topSections = selectRelevantSections(question, items, 8);
  const context = topSections
    .map((s) => `[${s.videoTitle} | ${s.startTime}] ${s.heading}: ${s.text}`)
    .join("\n\n");

  const prompt = [
    "Answer the user's question using ONLY the provided transcript excerpts. Cite video titles and timestamps like [MM:SS] when relevant. If the answer is not in the excerpts, say so clearly.",
    'Return ONLY valid JSON: { "answer": "your concise, helpful answer" }',
    `Excerpts:\n${context.slice(0, 35000)}`,
    `Question: ${question}`
  ].join("\n\n");

  const { parsed, usage } = await invokeLlm(prompt, byok);
  return { answer: parsed?.answer || "No answer returned.", usage };
}
